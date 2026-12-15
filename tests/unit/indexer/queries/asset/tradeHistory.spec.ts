import { print } from 'graphql';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { averageTradePrice, fetchChartHistory } from '@/indexer/queries/asset/tradeHistory';
import { FPNumber } from '@/lib/substrate/sdk';

const indexer = vi.hoisted(() => {
  const request = vi.fn();
  return { request, captureNetworkOnly: vi.fn(() => ({ request })) };
});

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => ({ services: { explorer: { captureNetworkOnly: indexer.captureNetworkOnly } } }),
}));

const owner = 'alice';
const base = { address: 'asset-a', decimals: 18 };
const quote = { address: 'asset-b', decimals: 6 };

/** Build a direct swap with the indexer's input and output legs in natural units. */
function swap(id: string, timestamp: number, side: 'buy' | 'sell', amount: string, cost: string) {
  const buy = side === 'buy';
  return {
    id,
    timestamp,
    address: owner,
    module: 'liquidityProxy',
    method: 'swap',
    execution: { success: true },
    data: {
      baseAssetId: buy ? quote.address : base.address,
      targetAssetId: buy ? base.address : quote.address,
      baseAssetAmount: buy ? cost : amount,
      targetAssetAmount: buy ? amount : cost,
    },
  };
}

/** Mock the bounded GraphQL connection without starting a wallet or requesting a node. */
function respondWith(...nodes: unknown[]) {
  indexer.request.mockResolvedValue({ historyElements: { edges: nodes.map((node) => ({ node })) } });
}

describe('averageTradePrice', () => {
  it('divides summed quote by summed base once, preserving precision beyond safe integers', () => {
    const trade = { timestamp: 1, side: 'buy' as const, amount: FPNumber.ONE };
    const first = new FPNumber('9007199254740993.000000000000000001');
    const second = new FPNumber('0.000000000000000003');
    const average = averageTradePrice([
      { ...trade, quote: first, price: first },
      { ...trade, amount: FPNumber.THREE, quote: second, price: second.div(FPNumber.THREE) },
    ]);
    expect(average?.toString()).toBe('2251799813685248.250000000000000001');
    expect(averageTradePrice([])).toBeNull();
  });
});

describe('fetchChartHistory', () => {
  const buy = swap('b', 20, 'buy', '1', '2');
  const sell = swap('a', 10, 'sell', '2', '10');

  beforeEach(() => {
    vi.clearAllMocks();
    indexer.request.mockReset();
  });

  it('requests up to 100 direct swaps for exactly the owner and both assets on the captured endpoint', async () => {
    respondWith(buy);
    const history = await fetchChartHistory(owner, base, quote);
    expect(indexer.captureNetworkOnly).toHaveBeenCalledOnce();
    expect(indexer.request).toHaveBeenCalledOnce();
    const [document, variables] = indexer.request.mock.calls[0];
    expect(print(document)).toContain('orderBy: [TIMESTAMP_DESC, ID_DESC]');
    expect(variables).toEqual({
      first: 100,
      filter: {
        address: { equalTo: owner },
        module: { equalTo: 'liquidityProxy' },
        method: { equalTo: 'swap' },
        dataAssets: { contains: [base.address, quote.address] },
      },
    });
    expect(history?.avgSell).toBeNull();
  });

  it('orders markers by time and ID, deduplicates swaps and weights each side independently', async () => {
    respondWith(swap('d', 30, 'sell', '6', '42'), swap('c', 20, 'buy', '3', '12'), buy, buy, sell);
    const history = await fetchChartHistory(owner, base, quote);
    expect(history?.trades.map(({ timestamp, side, price }) => [timestamp, side, price.toString()])).toEqual([
      [10_000, 'sell', '5'],
      [20_000, 'buy', '2'],
      [20_000, 'buy', '4'],
      [30_000, 'sell', '7'],
    ]);
    expect(history?.entry?.toString()).toBe('2');
    expect(history?.avgBuy?.toString()).toBe('3.5');
    expect(history?.avgSell?.toString()).toBe('6.5');

    const reversed = await fetchChartHistory(owner, quote, base);
    expect(reversed?.entry?.toString()).toBe('0.2');
    expect(reversed?.avgBuy?.toFixed(18)).toBe('0.153846153846153846');
    expect(reversed?.avgSell?.toFixed(18)).toBe('0.285714285714285714');
    expect(reversed?.trades[0].amount.toString()).toBe('10');
    expect(reversed?.trades[0].quote.toString()).toBe('2');
  });

  it('retains tiny natural prices and skips legs exceeding the respective token precision', async () => {
    respondWith(
      swap('ok', 40, 'sell', '1000000000000', '0.000001'),
      swap('sub-unit', 30, 'sell', '10000000000000', '0.000001'),
      swap('bad-input', 20, 'buy', '1', '1.0000001'),
      swap('bad-output', 10, 'sell', '1', '1.0000001')
    );
    const history = await fetchChartHistory(owner, base, quote);
    expect(history?.trades).toHaveLength(2);
    expect(history?.trades[0].price.toString()).toBe('0.0000000000000000001');
    expect(history?.avgSell?.toFixed(22)).toBe('0.0000000000000000001818');
    expect(history?.entry).toBeNull();
    expect(history?.avgBuy).toBeNull();
  });

  it('enforces the u128 codec bound for each asset without rounding off a single unit', async () => {
    const maximumBase = '340282366920938463463.374607431768211455';
    const maximumQuote = '340282366920938463463374607431768.211455';
    respondWith(
      swap('ok', 30, 'buy', maximumBase, maximumQuote),
      swap('overflow-a', 20, 'sell', '340282366920938463463.374607431768211456', maximumQuote),
      swap('overflow-b', 10, 'buy', maximumBase, '340282366920938463463374607431768.211456')
    );
    const history = await fetchChartHistory(owner, base, quote);
    expect(history?.trades).toHaveLength(1);
    expect(history?.trades[0].amount.toString()).toBe(maximumBase);
    expect(history?.trades[0].quote.toString()).toBe(maximumQuote);
    expect(history?.entry?.toString()).toBe('1000000000000');
  });

  it('ignores unrelated, failed and malformed rows without suppressing a later valid swap with the same ID', async () => {
    respondWith(
      null,
      ...[
        { address: 'bob' },
        { module: 'poolXYK' },
        { method: 'swapTransfer' },
        { execution: { success: false } },
        { execution: { success: 'true' } },
        { execution: { success: true, error: {} } },
        { execution: null },
        { data: null },
        { data: { ...buy.data, targetAssetId: 'asset-c' } },
        { id: '' },
        { id: ' b ' },
        ...[0, -1, 1.1, '1', 0x80000000].map((timestamp) => ({ timestamp })),
        ...[0, '0', '-1', '1e3', 'NaN', '1,000', '9'.repeat(40), '1.0000000000000000001'].map((targetAssetAmount) => ({
          data: { ...buy.data, targetAssetAmount },
        })),
      ].map((overrides, index) => ({ ...buy, id: String(index), ...overrides })),
      { ...buy, execution: { success: false } },
      buy
    );
    const history = await fetchChartHistory(owner, base, quote);
    expect(history?.trades).toHaveLength(1);
    expect(history?.entry?.toString()).toBe('2');
  });

  it('avoids a query for missing account or token addresses and identical assets', async () => {
    const blank = { ...base, address: '  ' };
    for (const [address, a, b] of [
      ['', base, quote],
      ['  ', base, quote],
      [owner, blank, quote],
      [owner, base, blank],
      [owner, base, base],
    ] as const) {
      await expect(fetchChartHistory(address, a, b)).resolves.toBeNull();
    }
    expect(indexer.captureNetworkOnly).not.toHaveBeenCalled();
  });

  it('withholds history on empty, malformed or oversized responses and unsupported precisions', async () => {
    for (const result of [null, {}, { historyElements: { edges: {} } }]) {
      indexer.request.mockResolvedValue(result);
      await expect(fetchChartHistory(owner, base, quote)).resolves.toBeNull();
    }
    respondWith();
    await expect(fetchChartHistory(owner, base, quote)).resolves.toBeNull();
    respondWith(...Array(101).fill(buy));
    await expect(fetchChartHistory(owner, base, quote)).resolves.toBeNull();
    respondWith(buy);
    for (const decimals of [-1, 1.5, 19]) {
      await expect(fetchChartHistory(owner, { ...base, decimals }, quote)).resolves.toBeNull();
    }
  });
});
