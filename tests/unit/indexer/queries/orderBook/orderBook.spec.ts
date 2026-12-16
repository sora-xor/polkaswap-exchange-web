import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { subscribeOnOrderBookUpdates } from '@/indexer/queries/orderBook/orderBook';
import { StatsCoreNotReadyError } from '@/lib/soraneo-wallet/src/services/indexer/coreRefresh';

const indexerMocks = vi.hoisted(() => ({
  currentIndexer: undefined as any,
  request: vi.fn(),
  createEntitySubscription: vi.fn(),
}));

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => indexerMocks.currentIndexer,
  PolkaswapIndexer: class PolkaswapIndexer {},
}));

describe('order book update subscription query', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    indexerMocks.currentIndexer = undefined;
  });

  it('withholds live updates during a price refresh without requesting a legacy quote', async () => {
    const indexer = createIndexer('polkaswap');
    indexerMocks.currentIndexer = indexer;
    indexer.services.explorer.supportsExactPrices.mockRejectedValueOnce(new StatsCoreNotReadyError());
    const handler = vi.fn();
    await expect(subscribeOnOrderBookUpdates('0-base-quote', handler, vi.fn())).resolves.toBeNull();
    expect(indexerMocks.request).not.toHaveBeenCalled();
    expect(indexerMocks.createEntitySubscription).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it('keeps unexpected subscription failures observable', async () => {
    const indexer = createIndexer('polkaswap');
    indexerMocks.currentIndexer = indexer;
    indexer.services.explorer.supportsExactPrices.mockRejectedValueOnce(new Error('Unexpected failure'));
    await expect(subscribeOnOrderBookUpdates('0-base-quote', vi.fn(), vi.fn())).rejects.toThrow('Unexpected failure');
  });

  it('requests the current Polkaswap order book state before subscribing to mutations', async () => {
    const unsubscribe = vi.fn();
    const handler = vi.fn();
    const errorHandler = vi.fn();

    indexerMocks.request.mockResolvedValue({
      data: createOrderBookEntity({
        lastDeals: JSON.stringify([{ price: '2', amount: '3', isBuy: true, timestamp: 1_700 }]),
      }),
    });
    indexerMocks.createEntitySubscription.mockReturnValue(unsubscribe);
    indexerMocks.currentIndexer = createIndexer('polkaswap');

    const result = await subscribeOnOrderBookUpdates('0-base-quote', handler, errorHandler);

    expect(result).toBe(unsubscribe);
    expect(indexerMocks.request).toHaveBeenCalledWith(expect.any(Object), {
      id: '0-base-quote',
    });
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({
        id: {
          dexId: 0,
          base: 'base',
          quote: 'quote',
        },
        stats: expect.objectContaining({
          status: 'Trade',
        }),
      })
    );
    expect(handler.mock.calls[0]?.[0].stats.price.toString()).toBe('1.5');
    expect(handler.mock.calls[0]?.[0].deals[0].side).toBe(PriceVariant.Buy);
    expect(handler.mock.calls[0]?.[0].deals[0].timestamp).toBe(1_700_000);
    expect(indexerMocks.createEntitySubscription).toHaveBeenCalledWith(
      expect.any(Object),
      {
        id: ['0-base-quote'],
      },
      expect.any(Function),
      handler,
      errorHandler
    );

    const parseMutation = indexerMocks.createEntitySubscription.mock.calls[0]?.[2] as Fn;
    const update = parseMutation({
      price: '3.5',
      price_change_day: -0.25,
      volume_day_u_s_d: '90',
      status: 'OnlyCancel',
      last_deals: JSON.stringify([{ isBuy: false, timestamp: 1_701 }]),
    });

    expect(update.stats.price.toString()).toBe('3.5');
    expect(update.stats.priceChange.toString()).toBe('-0.25');
    expect(update.stats.volume.toString()).toBe('90');
    expect(update.deals[0].price.toString()).toBe('0');
    expect(update.deals[0].amount.toString()).toBe('0');
    expect(update.deals[0].side).toBe(PriceVariant.Sell);
    expect(update.deals[0].timestamp).toBe(1_701_000);

    expect(parseMutation({ price_exact: null, price: '7' }).stats.price).toBeNull();
    expect(parseMutation({ priceExact: '0', price: '7' }).stats.price.toString()).toBe('0');
    expect(parseMutation({ price_exact: '0.000000000340941693', price: '0' }).stats.price.toString()).toBe(
      '0.000000000340941693'
    );
    const emptyUpdate = parseMutation({
      price: null,
      price_change_day: null,
      volume_day_u_s_d: null,
      status: 'Trade',
      last_deals: undefined,
    } as any);

    expect(emptyUpdate.stats.price).toBeNull();
    expect(emptyUpdate.stats.priceChange.toString()).toBe('0');
    expect(emptyUpdate.stats.volume.toString()).toBe('0');
    expect(emptyUpdate.deals).toEqual([]);
  });

  it('does not subscribe when the Polkaswap initial request returns no data', async () => {
    indexerMocks.request.mockResolvedValue(null);
    indexerMocks.currentIndexer = createIndexer('polkaswap');

    await expect(subscribeOnOrderBookUpdates('0-base-quote', vi.fn(), vi.fn())).resolves.toBeNull();
    expect(indexerMocks.createEntitySubscription).not.toHaveBeenCalled();
  });

  it.each([
    ['malformed JSON', 'not-json'],
    ['object instead of an array', '{}'],
    ['invalid array entries', '[null,"bad"]'],
  ])('keeps order-book stats available when recent deals contain %s', async (_case, lastDeals) => {
    const unsubscribe = vi.fn();
    const handler = vi.fn();
    indexerMocks.request.mockResolvedValue({ data: createOrderBookEntity({ lastDeals }) });
    indexerMocks.createEntitySubscription.mockReturnValue(unsubscribe);
    indexerMocks.currentIndexer = createIndexer('polkaswap');

    await expect(subscribeOnOrderBookUpdates('0-base-quote', handler, vi.fn())).resolves.toBe(unsubscribe);

    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ deals: [] }));
    expect(indexerMocks.createEntitySubscription).toHaveBeenCalledTimes(1);
  });

  it('normalizes invalid financial values and drops deals with unsafe timestamps', async () => {
    const handler = vi.fn();
    indexerMocks.request.mockResolvedValue({
      data: createOrderBookEntity({
        price: '-1',
        priceChangeDay: Number.POSITIVE_INFINITY,
        volumeDayUSD: 'NaN',
        lastDeals: JSON.stringify([
          { price: '2', amount: '3', isBuy: true, timestamp: -1 },
          { price: 'Infinity', amount: '-4', isBuy: false, timestamp: 1_700 },
          { price: '5', amount: '6', isBuy: true, timestamp: Number.MAX_SAFE_INTEGER },
        ]),
      }),
    });
    indexerMocks.createEntitySubscription.mockReturnValue(vi.fn());
    indexerMocks.currentIndexer = createIndexer('polkaswap');

    await subscribeOnOrderBookUpdates('0-base-quote', handler, vi.fn());

    const update = handler.mock.calls[0]?.[0];
    expect(update.stats.price).toBeNull();
    expect(update.stats.priceChange.toString()).toBe('0');
    expect(update.stats.volume.toString()).toBe('0');
    expect(update.deals).toHaveLength(1);
    expect(update.deals[0].price.toString()).toBe('0');
    expect(update.deals[0].amount.toString()).toBe('0');
    expect(update.deals[0].timestamp).toBe(1_700_000);
  });
});

const createIndexer = (type: unknown) => ({
  type,
  services: {
    explorer: {
      supportsExactPrices: vi.fn().mockResolvedValue(false),
      request: indexerMocks.request,
      createEntitySubscription: indexerMocks.createEntitySubscription,
    },
  },
});

const createOrderBookEntity = (overrides: Record<string, unknown> = {}) => ({
  price: '1.5',
  priceChangeDay: '0.1',
  volumeDayUSD: '42',
  status: 'Trade',
  lastDeals: undefined,
  ...overrides,
});
