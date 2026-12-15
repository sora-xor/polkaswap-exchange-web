import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQuantHistoryLoader, QUANT_HISTORY_HOURS } from '@/features/bot-trading/quant-history';
import { parseQuantArchive } from '@/features/bot-trading/quant-loop';
import { DAI, ETH, PSWAP, VAL, XOR, XST, XSTUSD } from '@/lib/substrate/sdk/assets/consts';

const mocks = vi.hoisted(() => ({ getCurrentIndexer: vi.fn(), readHistoryIdentity: vi.fn() }));
vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({ getCurrentIndexer: mocks.getCurrentIndexer }));
vi.mock('@/features/bot-trading/playground-history', () => ({ readHistoryIdentity: mocks.readHistoryIdentity }));
vi.unmock('@/lib/substrate/sdk/assets/consts');

const ASSETS = [XOR, VAL, PSWAP, DAI, ETH, XSTUSD, XST];
const GENESIS = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';
const DENOMINATOR = '100000000000000000000000000000000000000';
const HOUR = 3_600_000;
const END = Date.UTC(2026, 11, 14, 10);
const START = END - QUANT_HISTORY_HOURS * HOUR;
const PAGES = Math.ceil(QUANT_HISTORY_HOURS / 100);

type Filters = Record<
  string,
  {
    assetId: { equalTo: string };
    type: { equalTo: string };
    timestamp: { greaterThanOrEqualTo: number; lessThanOrEqualTo: number };
  }
>;

/** Generate exact finalized pool evidence from each alias's requested Unix-second interval. */
function snapshots(filters: Filters) {
  return Object.fromEntries(
    ASSETS.map(({ address, decimals, symbol }) => {
      const { greaterThanOrEqualTo: start, lessThanOrEqualTo: last } = filters[symbol].timestamp;
      const edges = Array.from({ length: (last + 1 - start) / 3600 }, (_, index) => {
        const completedAt = start + (index + 1) * 3600;
        const timestamp = completedAt - 6;
        const blockHeight = completedAt / 6;
        const closeEvidence = {
          kind: 'finalized-hour-close',
          genesisHash: GENESIS,
          completedAt,
          timestamp,
          symbol,
          requestedSymbol: symbol,
          decimals,
          blockHeight,
          blockHash: '0x' + blockHeight.toString(16).padStart(64, '0'),
          nextBlockHeight: blockHeight + 1,
          nextBlockHash: '0x' + (blockHeight + 1).toString(16).padStart(64, '0'),
          nextTimestamp: completedAt,
          xorPool:
            address === XOR.address
              ? null
              : {
                  baseAssetId: XOR.address,
                  baseDecimals: XOR.decimals,
                  targetAssetId: address,
                  targetDecimals: decimals,
                  baseAssetReserves: '40000000000000000001',
                  targetAssetReserves: '20000000000000000003',
                },
        };
        return { node: { timestamp, denominator: DENOMINATOR, closeEvidence } };
      });
      return [symbol, { edges, pageInfo: { hasNextPage: false } }];
    })
  );
}

/** Keep a stable explorer and client while exercising the production parser and cache. */
function harness() {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(END + 10 * 60_000);
  const identity = {
    key: 'rpc-1',
    genesisHash: GENESIS,
    currentDenominator: DENOMINATOR,
    finalizedAt: END + 2 * HOUR,
    assertCurrent: vi.fn(),
  };
  mocks.readHistoryIdentity.mockResolvedValue(identity);
  let active = 0;
  let peak = 0;
  const request = vi.fn(async (_query: unknown, filters: Filters) => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    return snapshots(filters);
  });
  const session = { client: {}, request, captureNetworkOnly: vi.fn() };
  session.captureNetworkOnly.mockReturnValue(session);
  const explorer = { initClient: vi.fn(() => true), captureNetworkOnly: vi.fn(() => session) };
  mocks.getCurrentIndexer.mockReturnValue({ services: { explorer } });
  return { load: createQuantHistoryLoader(), clock, request, identity, explorer, session, peak: () => peak };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('rolling Quant history', () => {
  it('shares one cold load and builds six exact markets through the latest published hour', async () => {
    const { load, request, peak } = harness();
    const [readyMade, studio] = await Promise.all([load(), load()]);
    expect(readyMade).toBe(studio);
    expect(peak()).toBe(3);
    expect(request).toHaveBeenCalledTimes(PAGES);
    for (const [index, [, filters]] of request.mock.calls.entries()) {
      expect(Object.keys(filters)).toEqual(ASSETS.map(({ symbol }) => symbol));
      for (const { symbol, address } of ASSETS) {
        expect(filters[symbol]).toEqual({
          assetId: { equalTo: address },
          type: { equalTo: 'HOUR' },
          timestamp: {
            greaterThanOrEqualTo: (START + index * 100 * HOUR) / 1000,
            lessThanOrEqualTo: Math.min(END, START + (index + 1) * 100 * HOUR) / 1000 - 1,
          },
        });
      }
    }
    const parsed = parseQuantArchive(JSON.parse(readyMade));
    expect(parsed).toMatchObject({
      genesisHash: GENESIS,
      denominator: DENOMINATOR,
      hours: 42 * 24,
      startAt: START + HOUR,
      endAt: END,
    });
    expect(parsed.markets.map(({ asset }) => asset.symbol)).toEqual(['VAL', 'PSWAP', 'DAI', 'ETH', 'XSTUSD', 'XST']);
    expect(parsed.markets[0].xorReserves.at(-1)).toBe(40000000000000000001n);
    expect(parsed.markets[0].tokenReserves.at(-1)).toBe(20000000000000000003n);
  });

  it('rechecks the overlapping close and adds exactly one new hour in a single read', async () => {
    const { load, clock, request } = harness();
    await load();
    request.mockClear();
    clock.mockReturnValue(END + HOUR + 4 * 60_000);
    const parsed = parseQuantArchive(JSON.parse(await load()));
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1].XOR.timestamp).toEqual({
      greaterThanOrEqualTo: (END - HOUR) / 1000,
      lessThanOrEqualTo: (END + HOUR) / 1000 - 1,
    });
    expect(parsed).toMatchObject({ startAt: START + 2 * HOUR, endAt: END + HOUR, hours: QUANT_HISTORY_HOURS });
  });

  it('drops a conflicting overlap and fetches all pages again on retry', async () => {
    const { load, request, clock } = harness();
    await load();
    clock.mockReturnValue(END + HOUR + 10 * 60_000);
    request.mockImplementationOnce(async (_, filters) => {
      const page = snapshots(filters);
      page.PSWAP.edges[0].node.closeEvidence.xorPool!.targetAssetReserves = '20000000000000000004';
      return page;
    });
    await expect(load()).rejects.toThrow('bots.errors.stale');
    request.mockClear();
    expect(parseQuantArchive(JSON.parse(await load())).endAt).toBe(END + HOUR);
    expect(request).toHaveBeenCalledTimes(PAGES);
  });

  it.each(['RPC', 'indexer'])('discards retained hours when the %s changes', async (source) => {
    const { load, identity, session, request } = harness();
    await load();
    request.mockClear();
    if (source === 'RPC') identity.key = 'rpc-2';
    else session.client = {};
    await load();
    expect(request).toHaveBeenCalledTimes(PAGES);
  });

  it.each(['RPC', 'indexer', 'hour'])('rejects a change of %s while a page is being read', async (source) => {
    const { load, request, identity, clock } = harness();
    request.mockImplementationOnce(async (_, filters) => {
      if (source === 'RPC')
        identity.assertCurrent.mockImplementation(() => {
          throw new Error('bots.errors.stale');
        });
      if (source === 'indexer') mocks.getCurrentIndexer.mockReturnValue({ services: { explorer: {} } });
      if (source === 'hour') clock.mockReturnValue(END + HOUR + 4 * 60_000);
      return snapshots(filters);
    });
    await expect(load()).rejects.toThrow('bots.errors.stale');
  });

  it.each(['missing row', 'truncated page', 'disagreeing close'])('rejects a %s in any one market', async (fault) => {
    const { load, request } = harness();
    request.mockImplementationOnce(async (_, filters) => {
      const page = snapshots(filters);
      if (fault === 'missing row') page.DAI.edges.pop();
      if (fault === 'truncated page') page.ETH.pageInfo.hasNextPage = true;
      if (fault === 'disagreeing close') page.VAL.edges[0].node.closeEvidence.nextBlockHash = '0x' + 'f'.repeat(64);
      return page;
    });
    await expect(load()).rejects.toThrow('bots.errors.history');
  });

  it('rejects two individually valid pages when the second regresses to an earlier block height', async () => {
    const { load, request } = harness();
    request.mockImplementationOnce(async (_, filters) => snapshots(filters));
    request.mockImplementationOnce(async (_, filters) => {
      const page = snapshots(filters);
      for (const { symbol } of ASSETS) {
        const proof = page[symbol].edges[0].node.closeEvidence;
        proof.blockHeight -= 600;
        proof.nextBlockHeight -= 600;
      }
      return page;
    });
    await expect(load()).rejects.toThrow('bots.errors.history');
  });

  it('withholds the previous window until the latest hour is complete and retries that same hour', async () => {
    const { load, request, clock } = harness();
    await load();
    clock.mockReturnValue(END + HOUR + 4 * 60_000);
    request.mockImplementationOnce(async (_, filters) => {
      const page = snapshots(filters);
      page.XOR.edges.pop();
      return page;
    });
    await expect(load()).rejects.toThrow('bots.errors.history');
    expect(parseQuantArchive(JSON.parse(await load())).endAt).toBe(END + HOUR);
  });

  it('clears a failed shared load so another request in the same hour can succeed', async () => {
    const { load, request } = harness();
    request.mockRejectedValueOnce(new Error('offline'));
    const results = await Promise.allSettled([load(), load()]);
    expect(results.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    request.mockClear();
    expect(parseQuantArchive(JSON.parse(await load())).endAt).toBe(END);
    expect(request).toHaveBeenCalledTimes(PAGES);
  });

  it('recovers from a stalled indexer instead of locking the session on a pending request', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { load, request } = harness();
      request.mockImplementationOnce(() => new Promise(() => {}));
      const pending = expect(load()).rejects.toThrow('bots.errors.history');
      await vi.advanceTimersByTimeAsync(30_000);
      await pending;
      expect(parseQuantArchive(JSON.parse(await load())).endAt).toBe(END);
    } finally {
      vi.useRealTimers();
    }
  });

  it('requests no pages for a different network, unfinalized hour or unavailable indexer', async () => {
    const { load, identity, explorer, request } = harness();
    identity.genesisHash = '0x' + 'f'.repeat(64);
    await expect(load()).rejects.toThrow('bots.errors.stale');
    identity.genesisHash = GENESIS;
    identity.finalizedAt = END - 1;
    await expect(load()).rejects.toThrow('bots.errors.stale');
    identity.finalizedAt = END;
    explorer.initClient.mockReturnValue(false);
    await expect(load()).rejects.toThrow('bots.errors.history');
    expect(request).not.toHaveBeenCalled();
  });
});
