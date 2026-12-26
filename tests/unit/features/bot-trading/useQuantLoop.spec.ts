import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, watch } from 'vue';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { resetQuantLoopCache, useQuantLoop, type QuantLoopDependencies } from '@/features/bot-trading/useQuantLoop';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';
import type { BotAsset, BotDefinition } from '@/features/bot-trading/types';

const BASE = '0x0200000000000000000000000000000000000000000000000000000000000000';
const TOKEN = '0x0200050000000000000000000000000000000000000000000000000000000000';
const HOUR = 3_600_000;
const START = Date.UTC(2026, 2, 1, 1);
const E18 = 10n ** 18n;
const ASSETS: BotAsset[] = [
  { address: XOR.address, symbol: 'XOR', decimals: 18 },
  { address: TOKEN, symbol: 'PSWAP', decimals: 18 },
];

/** Periodic thin-pool dislocations: a robust reversion edge the loop should find. */
function archiveText(end = 1700): string {
  const prices = Array.from({ length: 1600 }, (_value, index) =>
    index % 97 >= 80 && index % 97 < 88 ? 690 : index % 97 >= 88 && index % 97 < 96 ? 1120 : 1000
  );
  const depth = 60n * E18;
  return JSON.stringify({
    version: 1,
    kind: 'sora-pool-reserves-hourly',
    genesisHash: `0x${'7e'.repeat(32)}`,
    baseAsset: BASE,
    generatedAt: START + prices.length * HOUR,
    assets: [
      { address: BASE, symbol: 'XOR' },
      { address: TOKEN, symbol: 'PSWAP' },
    ],
    rows: prices.map((milli, index) => ({
      timestamp: START + (end - prices.length + 1 + index) * HOUR,
      denominator: '1',
      pools: { [TOKEN]: [depth.toString(), ((depth * 1000n) / BigInt(milli)).toString()] },
      metadata: { [BASE]: { symbol: 'XOR', decimals: 18 }, [TOKEN]: { symbol: 'PSWAP', decimals: 18 } },
    })),
  });
}

const fees = {
  genesisHash: `0x${'7e'.repeat(32)}`,
  denominator: '1',
  networkFeeXor: '0.100020612589707326',
  swapFeePercent: '0.6',
} as ResearchFeeSnapshot;

function harness(deps: Partial<QuantLoopDependencies>, assets: BotAsset[] = ASSETS) {
  const statuses: string[] = [];
  const eligible = ref(assets);
  let api!: ReturnType<typeof useQuantLoop>;
  const component = defineComponent({
    setup() {
      api = useQuantLoop(eligible, {
        fetchArchive: async () => archiveText(),
        loadFees: vi.fn(async () => fees),
        loadHistory: vi.fn(async () => {
          throw new Error('bots.errors.history');
        }),
        workerFactory: null,
        wait: async () => undefined,
        now: () => START + 1700 * HOUR + 10 * 60_000,
        ...deps,
      });
      watch(api.status, (status) => statuses.push(status), { immediate: true });
      return () => h('div');
    },
  });
  const wrapper = mount(component);
  return { wrapper, api: () => api, statuses, eligible };
}

afterEach(() => resetQuantLoopCache());

describe('useQuantLoop', () => {
  it('prepares the first study during history and quotes only the verified market, refreshing normally later', async () => {
    let finish!: (text: string) => void;
    const history = new Promise<string>((resolve) => (finish = resolve));
    const prepared = vi.fn(async (_bot: BotDefinition) => fees);
    const prepareStudyFees = vi.fn(() => prepared);
    const loadFees = vi.fn(async () => fees);
    const { api, wrapper } = harness({ fetchArchive: () => history, prepareStudyFees, loadFees });
    const opening = api().start();
    expect(prepareStudyFees).toHaveBeenCalledTimes(1);
    expect(prepared).not.toHaveBeenCalled();
    finish(archiveText());
    await opening;
    expect(prepared.mock.calls[0][0].assetOut.address).toBe(TOKEN);
    expect(loadFees).not.toHaveBeenCalled();
    await api().start();
    expect(prepareStudyFees).toHaveBeenCalledTimes(1);
    expect(prepared).toHaveBeenCalledTimes(1);
    expect(loadFees).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('retries a discarded preparation promptly using the ordinary strict loader', async () => {
    const prepared = vi.fn().mockRejectedValueOnce(new Error('bots.errors.stale'));
    const loadFees = vi.fn(async () => fees);
    const wait = vi.fn(async () => undefined);
    const { api, wrapper } = harness({ prepareStudyFees: () => prepared, loadFees, wait });
    await api().start();
    expect(api().status.value).toBe('done');
    expect(prepared).toHaveBeenCalledTimes(1);
    expect(loadFees).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('loads the archive, observes fees, researches and evaluates live signals', async () => {
    const loadFees = vi.fn(async (_bot: BotDefinition) => fees);
    const loadHistory = vi.fn(async () => ({
      candles: Array.from({ length: 120 }, (_value, index) => ({
        timestamp: START + (1581 + index) * HOUR,
        close: index === 119 ? '0.69' : '1',
      })),
      missing: 0,
      denominationVerified: true,
    }));
    const { api, statuses } = harness({ loadFees, loadHistory });
    await api().start();
    await flushPromises();
    expect(statuses).toEqual(['idle', 'loading', 'fees', 'running', 'done']);
    expect(api().fees.value).toBe(fees);
    const result = api().result.value!;
    expect(result.costs).toEqual({ networkFeeXor: fees.networkFeeXor, swapFeePercent: '0.6', slippagePercent: '0.5' });
    const market = result.markets.find((item) => item.asset.symbol === 'PSWAP')!;
    expect(market.final).not.toBeNull();
    // The fee probe quotes XOR → token with the researched 2 XOR order size.
    expect(loadFees.mock.calls[0][0]).toMatchObject({ assetIn: { address: XOR.address }, strategy: { amount: '2' } });
    expect(api().signals.value.PSWAP).toMatchObject({ source: 'live', observedAt: START + 1700 * HOUR });
    expect(api().progress.value?.phase).toBe('done');
  });

  it('retries fee observation while the node connects, then reuses the session cache', async () => {
    let attempts = 0;
    const loadFees = vi.fn(async () => {
      attempts++;
      if (attempts < 3) throw new Error('bots.errors.quote');
      return fees;
    });
    const first = harness({ loadFees });
    await first.api().start();
    expect(first.api().status.value).toBe('done');
    expect(loadFees).toHaveBeenCalledTimes(3);
    // Same archive and fee rates: a second mount reuses the result without another search.
    const second = harness({});
    await second.api().start();
    expect(second.statuses).toEqual(['idle', 'loading', 'fees', 'done']);
    expect(second.api().result.value?.markets).toEqual(first.api().result.value?.markets);
  });

  it('falls back to dated archive closes when live history is unavailable', async () => {
    const { api } = harness({});
    await api().start();
    await flushPromises();
    const signal = api().signals.value.PSWAP;
    expect(signal.source).toBe('archive');
    expect(signal.observedAt).toBe(START + 1700 * HOUR);
  });

  it('rejects an expired study, changed chain or denomination', async () => {
    for (const [end, quote, key] of [
      [1699, fees, 'stale'],
      [1700, { ...fees, genesisHash: 'changed' }, 'network'],
      [1700, { ...fees, denominator: '2' }, 'denomination'],
    ] as const) {
      const { api, wrapper } = harness({ fetchArchive: async () => archiveText(end), loadFees: async () => quote });
      await api().start();
      expect(api().error.value).toBe('bots.errors.' + key);
      expect(api().result.value).toBeNull();
      wrapper.unmount();
    }
  });

  it('never labels a partial or future signal as live', async () => {
    for (const offset of [-1, 1]) {
      const { api, wrapper } = harness({
        loadHistory: async () => ({
          denominationVerified: true,
          missing: 0,
          candles: [{ timestamp: START + (1700 + offset) * HOUR, close: '1' }],
        }),
      });
      await api().start();
      expect(api().signals.value.PSWAP.source).toBe('archive');
      wrapper.unmount();
    }
  });

  it('reports archive failures without inventing a result', async () => {
    const { api } = harness({
      fetchArchive: async () => {
        throw new TypeError('offline');
      },
    });
    await api().start();
    expect(api().status.value).toBe('error');
    expect(api().error.value).toBe('bots.errors.history');
    expect(api().result.value).toBeNull();
  });

  it('starts the quote as soon as both assets arrive without polling', async () => {
    const wait = vi.fn(async () => undefined);
    const loadFees = vi.fn(async () => fees);
    const { api, wrapper, eligible } = harness({ wait, loadFees }, []);
    const study = api().start();
    await flushPromises();
    expect(api().status.value).toBe('fees');
    eligible.value = [ASSETS[1]];
    await flushPromises();
    expect(loadFees).not.toHaveBeenCalled();
    eligible.value = ASSETS;
    await study;
    expect(loadFees).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
    expect(api().status.value).toBe('done');
    wrapper.unmount();
  });

  it('releases the asset wait when the dashboard is closed', async () => {
    const loadFees = vi.fn(async () => fees);
    const { api, wrapper, eligible } = harness({ loadFees }, []);
    const study = api().start();
    await flushPromises();
    wrapper.unmount();
    await study;
    eligible.value = ASSETS;
    await flushPromises();
    expect(loadFees).not.toHaveBeenCalled();
  });

  it('stops pending work when the component unmounts', async () => {
    let release!: () => void;
    const { wrapper, api } = harness({
      loadFees: () =>
        new Promise((resolve) => {
          release = () => resolve(fees);
        }),
    });
    const pending = api().start();
    await flushPromises();
    expect(api().status.value).toBe('fees');
    wrapper.unmount();
    release();
    await pending;
    expect(api().result.value).toBeNull();
  });
});

describe('useQuantLoop practice markets', () => {
  it('shares the completed study reserves without extra reads and withdraws them during reload and on disposal', async () => {
    const fetchArchive = vi.fn(async () => archiveText());
    const { api, wrapper } = harness({ fetchArchive });
    const loop = api();
    expect(loop.practiceMarket(TOKEN)).toBeNull();
    await loop.start();
    expect(loop.result.value?.markets[0].status).toBe('deploy');
    const market = loop.practiceMarket(TOKEN);
    expect(market?.asset.address).toBe(TOKEN);
    expect(market?.xorReserves[0]).toBe(60n * E18);
    expect(market?.timestamps.at(-1)).toBe(START + 1700 * HOUR);
    expect(loop.practiceMarket(TOKEN)).toBe(market);
    expect(loop.practiceMarket(BASE)).toBeNull();
    expect(fetchArchive).toHaveBeenCalledTimes(1);

    const reload = loop.start();
    expect(loop.practiceMarket(TOKEN)).toBeNull();
    await reload;
    expect(loop.practiceMarket(TOKEN)).not.toBeNull();
    expect(loop.practiceMarket(TOKEN)).not.toBe(market);
    wrapper.unmount();
    expect(loop.practiceMarket(TOKEN)).toBeNull();
  });

  it('allows watch markets without a selected strategy only through the publication deadline', async () => {
    const flat = JSON.parse(archiveText());
    for (const row of flat.rows) row.pools[TOKEN] = [(60n * E18).toString(), (60n * E18).toString()];
    const now = vi.fn(() => START + 1701 * HOUR + 4 * 60_000 - 1);
    const { api } = harness({ fetchArchive: async () => JSON.stringify(flat), now });
    await api().start();
    expect(api().result.value?.markets[0]).toMatchObject({ status: 'watch', final: null });
    expect(api().practiceMarket(TOKEN)?.tokenReserves.at(-1)).toBe(60n * E18);
    now.mockReturnValue(START + 1701 * HOUR + 4 * 60_000);
    expect(api().practiceMarket(TOKEN)).toBeNull();
  });

  it('refuses a result from another archive or without a matching tested asset', async () => {
    const { api } = harness({});
    await api().start();
    const loop = api();
    const current = loop.result.value!;
    const { archive } = current;
    for (const change of [
      { genesisHash: 'other' },
      { denominator: '2' },
      { generatedAt: archive.generatedAt + 1 },
      { startAt: archive.startAt - HOUR },
      { hours: archive.hours - 1 },
      { endAt: archive.endAt - HOUR },
    ]) {
      loop.result.value = { ...current, archive: { ...archive, ...change } };
      expect(loop.practiceMarket(TOKEN)).toBeNull();
    }
    const [market] = current.markets;
    loop.result.value = { ...current, markets: [{ ...market, asset: { ...market.asset, decimals: 6 } }] };
    expect(loop.practiceMarket(TOKEN)).toBeNull();
    loop.result.value = { ...current, markets: [] };
    expect(loop.practiceMarket(TOKEN)).toBeNull();
  });
});

describe('useQuantLoop live signal refresh', () => {
  it('re-evaluates after each completed hour without overlapping requests, and stops on unmount', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      vi.setSystemTime(START + 1700 * HOUR + 10 * 60_000);
      let release: (() => void) | undefined;
      const loadHistory = vi.fn(
        () =>
          new Promise<never>((_resolve, reject) => {
            release = () => reject(new Error('bots.errors.history'));
          })
      );
      const fetchArchive = vi.fn().mockResolvedValueOnce(archiveText()).mockResolvedValue(archiveText(1701));
      const { wrapper, api } = harness({ loadHistory, fetchArchive, now: () => Date.now() });
      const started = api().start();
      await vi.waitFor(() => expect(loadHistory).toHaveBeenCalledTimes(1));
      release!();
      await started;
      expect(api().signals.value.PSWAP.source).toBe('archive');
      // A second call while a refresh is in flight shares it instead of stacking requests.
      const first = api().refreshSignals();
      const second = api().refreshSignals();
      expect(second).toBe(first);
      release!();
      await first;
      expect(api().result.value?.markets[0].walkForward?.endAt).toBe(START + 1700 * HOUR);
      const calls = loadHistory.mock.calls.length;
      // The next refresh runs after the next completed hour plus the indexer delay.
      await vi.advanceTimersByTimeAsync(55 * 60_000);
      await vi.waitFor(() => expect(loadHistory.mock.calls.length).toBeGreaterThan(calls));
      expect(fetchArchive).toHaveBeenCalledTimes(2);
      expect(api().result.value?.markets[0].walkForward?.endAt).toBe(START + 1701 * HOUR);
      release!();
      await vi.advanceTimersByTimeAsync(0);
      wrapper.unmount();
      const afterUnmount = loadHistory.mock.calls.length;
      await vi.advanceTimersByTimeAsync(3 * HOUR);
      expect(loadHistory.mock.calls.length).toBe(afterUnmount);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('useQuantLoop live-only markets', () => {
  const ETH = '0x0200070000000000000000000000000000000000000000000000000000000000';
  const XST = '0x0200090000000000000000000000000000000000000000000000000000000000';
  const LIVE_ASSETS: BotAsset[] = [
    ...ASSETS,
    { address: ETH, symbol: 'ETH', decimals: 18 },
    { address: XST, symbol: 'XST', decimals: 18 },
  ];

  /** PSWAP is deep throughout; ETH and XST held under 1 XOR for the whole archive, as before October 2026. */
  function liveArchive(): string {
    const archive = JSON.parse(archiveText());
    archive.assets.push({ address: ETH, symbol: 'ETH' }, { address: XST, symbol: 'XST' });
    for (const row of archive.rows) {
      row.pools[ETH] = [((83n * E18) / 100n).toString(), ((2n * E18) / 1000n).toString()];
      row.pools[XST] = [((9n * E18) / 10n).toString(), (300n * E18).toString()];
      row.metadata[ETH] = { symbol: 'ETH', decimals: 18 };
      row.metadata[XST] = { symbol: 'XST', decimals: 18 };
    }
    return JSON.stringify(archive);
  }

  it('offers an archive-thin market that is deep now, with its recent closes and chain identity', async () => {
    const loadDepth = vi.fn(async (asset: BotAsset) =>
      asset.address === ETH ? { xor: '103.861388', token: '0.24634' } : { xor: '14.15', token: '2327502370' }
    );
    const identity = { genesisHash: `0x${'7e'.repeat(32)}`, denominator: '1' };
    const loadHistory = vi.fn(async (bot: { assetOut: { address: string } }, _settings: unknown) => {
      if (bot.assetOut.address !== ETH) throw new Error('bots.errors.history');
      return {
        candles: Array.from({ length: 48 }, (_value, index) => ({
          timestamp: START + (1652 + index) * HOUR,
          close: index === 47 ? '346' : '421.6',
        })),
        missing: 0,
        denominationVerified: true,
        identity,
      };
    });
    const { api } = harness({ fetchArchive: async () => liveArchive(), loadDepth, loadHistory }, LIVE_ASSETS);
    await api().start();
    await flushPromises();
    const markets = api().result.value!.markets;
    expect(markets.find((market) => market.asset.symbol === 'ETH')?.status).toBe('thin');
    expect(Object.keys(api().live.value)).toEqual(['ETH']);
    expect(api().practiceMarket(ETH)).toBeNull();
    expect(api().practiceMarket(XST)).toBeNull();
    expect(api().live.value.ETH).toMatchObject({
      asset: { address: ETH, symbol: 'ETH' },
      depth: { xor: '103.861388', token: '0.24634' },
      identity,
    });
    expect(api().live.value.ETH.candles).toHaveLength(48);
    // The live window ends at the last completed hour and covers the 24-hour rule twice over.
    const settings = loadHistory.mock.calls.find(([bot]) => bot.assetOut.address === ETH)![1] as {
      historyStartAt: number;
      historyEndAt: number;
    };
    expect(settings.historyEndAt - settings.historyStartAt).toBe(48 * HOUR);
    // A pool still under the gate is only reported with its current depth.
    expect(api().depths.value).toMatchObject({ ETH: { xor: '103.861388' }, XST: { xor: '14.15' } });
    expect(loadDepth).toHaveBeenCalledTimes(2);
  });

  it('keeps the previous live offer when a later depth read fails, marked stale', async () => {
    let fail = false;
    const loadDepth = vi.fn(async () => {
      if (fail) throw new Error('offline');
      return { xor: '103.861388', token: '0.24634' };
    });
    const loadHistory = vi.fn(async () => ({
      candles: [{ timestamp: START + 1699 * HOUR, close: '421.6' }],
      missing: 0,
      denominationVerified: true,
    }));
    const { api } = harness({ fetchArchive: async () => liveArchive(), loadDepth, loadHistory }, LIVE_ASSETS);
    await api().start();
    await flushPromises();
    expect(api().live.value.ETH).toMatchObject({ stale: false, observedAt: START + 1700 * HOUR + 10 * 60_000 });
    expect(api().live.value.ETH.candles).toHaveLength(1);
    fail = true;
    await api().refreshSignals();
    expect(api().live.value.ETH).toMatchObject({ stale: true, depth: { xor: '103.861388' } });
    expect(api().depths.value.XST).toEqual({ xor: '103.861388', token: '0.24634' });
  });

  it('marks closes older than two hours stale and re-reads one market before a review', async () => {
    let lastClose = START + 1697 * HOUR;
    const loadDepth = vi.fn(async () => ({ xor: '103.861388', token: '0.24634' }));
    const loadHistory = vi.fn(async () => ({
      candles: [{ timestamp: lastClose, close: '421.6' }],
      missing: 0,
      denominationVerified: true,
    }));
    const { api } = harness({ fetchArchive: async () => liveArchive(), loadDepth, loadHistory }, LIVE_ASSETS);
    await api().start();
    await flushPromises();
    // The harness clock is START + 1700 h: a close from three hours ago is too old to trade on.
    expect(api().live.value.ETH.stale).toBe(true);
    await expect(api().refreshLiveMarket('ETH')).rejects.toThrow('bots.errors.stale');
    lastClose = START + 1699 * HOUR;
    const reads = loadDepth.mock.calls.length;
    const fresh = await api().refreshLiveMarket('ETH');
    expect(loadDepth.mock.calls.length).toBe(reads + 1);
    expect(fresh).toMatchObject({ stale: false, candles: [{ timestamp: START + 1699 * HOUR }] });
    expect(api().live.value.ETH).toEqual(fresh);
    // A pool that fell under the gate is withdrawn rather than prepared.
    loadDepth.mockResolvedValueOnce({ xor: '12', token: '0.03' });
    await expect(api().refreshLiveMarket('ETH')).rejects.toThrow('bots.errors.amount');
    expect(api().live.value.ETH).toBeUndefined();
    await expect(api().refreshLiveMarket('ETH')).rejects.toThrow('bots.errors.config');
  });
});
