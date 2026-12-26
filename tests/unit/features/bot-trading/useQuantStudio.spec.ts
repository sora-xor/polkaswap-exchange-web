import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import archiveText from '../../../../public/bot-history/sora-mainnet-hourly-2026-03-01.json?raw';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { parseQuantArchive } from '@/features/bot-trading/quant-loop';
import {
  createStudioEngine,
  defaultStudioState,
  encodeStudioLink,
  normalizeStudioState,
  studioReplay,
} from '@/features/bot-trading/quant-studio';
import type { StudioWorkerRequest } from '@/features/bot-trading/quant-studio.worker';
import { useQuantStudio, type QuantStudioDependencies } from '@/features/bot-trading/useQuantStudio';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';
import type { BotAsset } from '@/features/bot-trading/types';

// Match the verified archive's exact XOR and DAI identifiers instead of the wallet stubs.
vi.unmock('@/lib/substrate/sdk/assets/consts');

const archive = parseQuantArchive(JSON.parse(archiveText));
const FEES = {
  genesisHash: archive.genesisHash,
  denominator: archive.denominator,
  networkFeeXor: '0.100020612589707326',
  swapFeePercent: '0.6',
} as ResearchFeeSnapshot;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ASSETS: BotAsset[] = [
  { address: XOR.address, symbol: 'XOR', decimals: 18 },
  ...archive.markets.map((market) => market.asset),
];

type Studio = ReturnType<typeof useQuantStudio>;
const mounted: { unmount(): void }[] = [];

/** Run the composable inside a component so its unmount cleanup is exercised. */
function setup(overrides: Partial<QuantStudioDependencies> = {}) {
  let studio!: Studio;
  const assets = ref(ASSETS);
  const deps: QuantStudioDependencies = {
    loadFees: vi.fn(async () => FEES),
    fetchArchive: vi.fn(async () => archiveText),
    workerFactory: null,
    wait: vi.fn(async () => undefined),
    now: () => archive.endAt + 30 * MINUTE,
    ...overrides,
  };
  const wrapper = mount(
    defineComponent({
      setup() {
        studio = useQuantStudio(assets, deps);
        return () => h('div');
      },
    })
  );
  mounted.push(wrapper);
  return { studio, deps, wrapper, assets };
}

/**
 * Wait for all views, including the complete in-thread grid replay. Under
 * concurrent load one Smart case can take more than 150 seconds.
 */
async function settle(studio: Studio): Promise<void> {
  await vi.waitFor(
    () => {
      expect(studio.status.value).toBe('ready');
      expect(Object.values(studio.pending).some(Boolean)).toBe(false);
      expect(studio.replay.value).not.toBeNull();
      expect(studio.grid.value?.recipe).toBe(studio.state.value.recipe);
    },
    { timeout: 360_000, interval: 20 }
  );
}

afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount());
  vi.useRealTimers();
});

describe('useQuantStudio', () => {
  it('loads the archive, observes fees and fills every view for the default choice', async () => {
    const { studio, deps } = setup();
    expect(studio.status.value).toBe('idle');
    await studio.start();
    await settle(studio);
    expect(studio.market.value).toBe('DAI');
    expect(studio.info.value?.markets.find((item) => item.symbol === 'ETH')?.tradable).toBe(false);
    expect(studio.costs.value).toEqual({
      networkFeeXor: FEES.networkFeeXor,
      swapFeePercent: FEES.swapFeePercent,
      slippagePercent: '0.5',
    });
    expect(studio.smartMarket.value).toBe(true);
    expect(studio.landscape.value?.recipe).toBe('super-smart-flex');
    expect(studio.series.value?.recipe).toBe('super-smart-flex');
    expect(studio.replay.value?.candidate.id).toBe('studio:super-smart-flex:168/50:2');
    expect(deps.loadFees).toHaveBeenCalledTimes(1);
    // Starting again is a no-op once ready.
    await studio.start();
    expect(deps.fetchArchive).toHaveBeenCalledTimes(1);
  }, 360_000);

  it('replays directional Smart quotes independently of the original cost estimate', async () => {
    const { studio } = setup();
    await studio.start();
    studio.setRecipe('super-smart-flex');
    await settle(studio);
    const original = studio.replay.value!;
    const rates = { sellNetworkFeeXor: '0.15', sellSwapFeePercent: '0.7' };
    const result = await studio.reviewReplay({ ...FEES, ...rates });
    expect(result).toEqual(
      studioReplay(
        archive.markets.find(({ asset }) => asset.address === DAI.address)!,
        studio.state.value,
        { ...studio.costs.value!, ...rates }
      )
    );
    expect(result.second.trades).not.toBe(original.second.trades);
    expect(studio.replay.value).toBe(original);
    await expect(studio.reviewReplay(FEES)).rejects.toThrow('bots.errors.quote');
    await expect(studio.reviewReplay({ ...FEES, ...rates, sellNetworkFeeXor: '2.000000000000000001' })).rejects.toThrow(
      'bots.errors.config'
    );
    await expect(studio.reviewReplay({ ...FEES, ...rates, sellSwapFeePercent: '100' })).rejects.toThrow(
      'bots.errors.config'
    );
    studio.setRecipe('dip');
    await expect(studio.reviewReplay({ ...FEES, ...rates })).rejects.toThrow('bots.errors.stale');
  }, 360_000);

  it.each(['smart', 'super-smart', 'super-smart-flex'] as const)(
    'restores linked %s settings on DAI and respects a later explicit fallback selection',
    async (id) => {
      const { studio } = setup();
      const smart = normalizeStudioState({ recipe: id, values: { window: 120, amount: 1, ceiling: 25 } });
      expect(studio.applyLink(encodeStudioLink('PSWAP', smart))).toBe(false);
      expect(studio.applyLink(encodeStudioLink('DAI', smart))).toBe(true);
      await studio.start();
      expect(studio.state.value).toEqual({ ...smart, recipe: 'super-smart-flex' });
      studio.setValues({ window: 144 });
      studio.setMarket('PSWAP');
      expect(studio.smartMarket.value).toBe(false);
      expect(studio.state.value).toMatchObject({ recipe: 'dip', values: { amount: 1 } });
      studio.setRecipe(id);
      expect(studio.state.value.recipe).toBe('dip');
      studio.probe(smart);
      expect(studio.pending.probe).toBe(false);
      studio.setMarket('DAI');
      expect(studio.state.value).toEqual({ recipe: 'super-smart-flex', values: { ...smart.values, window: 144 } });
      studio.setMarket('PSWAP');
      studio.setRecipe('dip');
      studio.setMarket('DAI');
      await settle(studio);
      expect(studio.replay.value?.candidate.id).toBe('studio:dip:48/15/10:1');
    },
    360_000
  );

  it('requires the exact eligible DAI asset and rechecks it when the asset list changes', async () => {
    const { studio, assets } = setup();
    assets.value = ASSETS.map((item) => (item.address === DAI.address ? { ...item, decimals: 6 } : item));
    await studio.start();
    expect(studio.market.value).toBe('DAI');
    expect(studio.smartMarket.value).toBe(false);
    expect(studio.state.value).toEqual(defaultStudioState('dip'));
    expect(studio.applyLink(encodeStudioLink('DAI', defaultStudioState('smart')))).toBe(false);
    assets.value = ASSETS;
    await settle(studio);
    expect(studio.state.value).toEqual(defaultStudioState('super-smart-flex'));
    expect(studio.replay.value?.candidate.quotePolicy).toBe('smart-v22');
    assets.value = ASSETS.filter((item) => item.address !== XOR.address);
    expect(studio.state.value).toEqual(defaultStudioState('dip'));
  }, 360_000);

  it('rejects Smart for an archived DAI lookalike even when genuine DAI is in the wallet', async () => {
    const lookalike = archiveText.replaceAll(DAI.address, '0x' + 'cd'.repeat(32));
    const { studio } = setup({ fetchArchive: async () => lookalike });
    await studio.start();
    expect(studio.status.value).toBe('ready');
    expect(studio.market.value).toBe('DAI');
    expect(studio.smartMarket.value).toBe(false);
    expect(studio.applyLink(encodeStudioLink('DAI', defaultStudioState('smart')))).toBe(false);
    expect(studio.applyLink(encodeStudioLink('DAI', defaultStudioState('super-smart')))).toBe(false);
    expect(studio.state.value).toEqual(defaultStudioState('dip'));
  }, 30_000);

  it('follows recipe, value and market changes, keeping the order size and ignoring thin markets', async () => {
    const { studio } = setup();
    await studio.start();
    await settle(studio);
    studio.setRecipe('oversold');
    expect(studio.state.value.recipe).toBe('oversold');
    expect(studio.state.value.values.amount).toBe(2);
    studio.setValues({ level: 23 });
    expect(studio.state.value.values.level).toBe(25);
    studio.setMarket('ETH');
    expect(studio.market.value).toBe('DAI');
    studio.setMarket('PSWAP');
    await settle(studio);
    expect(studio.market.value).toBe('PSWAP');
    expect(studio.replay.value?.candidate.id).toBe('studio:oversold:12/25/48/5:2');
  }, 360_000);

  it('refreshes every view after an hourly close while retaining the market and strategy settings', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(archive.endAt - 30 * MINUTE);
    const source = JSON.parse(archiveText);
    const earlier = JSON.stringify({ ...source, endAt: archive.endAt - HOUR, rows: source.rows.slice(0, -1) });
    let release!: (text: string) => void;
    const fetchArchive = vi
      .fn()
      .mockResolvedValueOnce(earlier)
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            release = resolve;
          })
      );
    const { studio, deps } = setup({ fetchArchive, now: Date.now });
    const choice = normalizeStudioState({ recipe: 'oversold', values: { level: 25 } });
    studio.applyLink(encodeStudioLink('DAI', choice));
    await studio.start();
    await vi.advanceTimersByTimeAsync(34 * MINUTE - 1);
    expect(fetchArchive).toHaveBeenCalledTimes(1);
    expect(studio.replay.value?.second.endAt).toBe(archive.endAt - HOUR);
    studio.probe(choice);
    await flushPromises();
    expect(studio.probeResult.value?.replay.second.endAt).toBe(archive.endAt - HOUR);

    await vi.advanceTimersByTimeAsync(1);
    expect(studio.status.value).toBe('loading');
    expect(studio.info.value).toBeNull();
    expect(studio.fees.value).toBeNull();
    expect(studio.probeResult.value).toBeNull();
    expect(studio.replay.value).toBeNull();
    expect(studio.grid.value).toBeNull();
    expect(studio.series.value).toBeNull();
    expect(studio.landscape.value).toBeNull();
    await studio.start();
    expect(fetchArchive).toHaveBeenCalledTimes(2);
    release(archiveText);
    await vi.advanceTimersByTimeAsync(1_000);
    await settle(studio);
    expect(deps.loadFees).toHaveBeenCalledTimes(2);
    expect(studio.market.value).toBe('DAI');
    expect(studio.state.value).toEqual(choice);
    expect(studio.info.value?.endAt).toBe(archive.endAt);
    expect(studio.replay.value?.second.endAt).toBe(archive.endAt);
    expect(studio.series.value?.price).toHaveLength(archive.hours);
    expect(studio.landscape.value?.recipe).toBe('oversold');
  }, 30_000);

  it('cancels old worker jobs, retries unavailable history and stops refreshing after unmount', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(archive.endAt - 30 * MINUTE);
    const info = createStudioEngine(archive).info;
    class PendingWorker {
      constructor(readonly endAt: number) {}
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate = vi.fn();
      postMessage(message: StudioWorkerRequest) {
        if (message.type === 'load') {
          const data = { id: message.id, type: 'loaded', info: { ...info, endAt: this.endAt } };
          this.onmessage?.(new MessageEvent('message', { data }));
        }
      }
    }
    const old = new PendingWorker(archive.endAt - HOUR);
    const replacement = new PendingWorker(archive.endAt);
    const workerFactory = vi.fn().mockReturnValueOnce(old).mockReturnValueOnce(replacement);
    const fetchArchive = vi
      .fn()
      .mockResolvedValueOnce(archiveText)
      .mockRejectedValueOnce(new Error('bots.errors.history'))
      .mockResolvedValue(archiveText);
    const { studio, wrapper } = setup({ fetchArchive, workerFactory, now: Date.now });
    await studio.start();
    expect(studio.pending.replay).toBe(true);
    await vi.advanceTimersByTimeAsync(34 * MINUTE);
    expect(old.terminate).toHaveBeenCalledOnce();
    expect(studio.status.value).toBe('error');
    expect(studio.info.value).toBeNull();
    expect(Object.values(studio.pending).some(Boolean)).toBe(false);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(fetchArchive).toHaveBeenCalledTimes(3);
    expect(studio.status.value).toBe('ready');
    old.onerror?.();
    expect(replacement.terminate).not.toHaveBeenCalled();
    expect(studio.pending.replay).toBe(true);
    wrapper.unmount();
    mounted.pop();
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(replacement.terminate).toHaveBeenCalledOnce();
    expect(fetchArchive).toHaveBeenCalledTimes(3);
    expect(studio.status.value).toBe('idle');
  });

  it('withdraws a study superseded while waiting for a fee observation', async () => {
    let now = archive.endAt + 30 * MINUTE;
    const { studio } = setup({
      now: () => now,
      loadFees: async () => {
        now += HOUR;
        return FEES;
      },
    });
    await studio.start();
    expect(studio.status.value).toBe('error');
    expect(studio.error.value).toBe('bots.errors.stale');
    expect(studio.info.value).toBeNull();
    expect(studio.replay.value).toBeNull();
  });

  it('answers only the latest choice when values change faster than jobs finish', async () => {
    const { studio } = setup();
    studio.setRecipe('dip');
    await studio.start();
    await settle(studio);
    for (const buy of [10, 12.5, 20, 25, 30]) studio.setValues({ buy });
    await settle(studio);
    expect(studio.state.value.values.buy).toBe(30);
    expect(studio.replay.value?.candidate.id).toBe('studio:dip:48/30/10:3');
    expect(studio.landscape.value?.recipe).toBe('dip');
  }, 30_000);

  it('replays hovered choices exactly for tooltips without changing the current choice', async () => {
    const { studio } = setup();
    studio.setRecipe('dip');
    await studio.start();
    await settle(studio);
    const hovered = normalizeStudioState({ recipe: 'dip', values: { ...studio.state.value.values, window: 96 } });
    studio.probe(hovered);
    await vi.waitFor(() => expect(studio.probeResult.value?.key).toBe(studio.probeKey(hovered)), { timeout: 10_000 });
    expect(studio.probeResult.value?.replay.candidate.id).toBe('studio:dip:96/15/10:3');
    expect(studio.state.value.values.window).toBe(48);
    studio.probe(null);
  }, 30_000);

  it('opens deep links and ignores malformed ones', async () => {
    const { studio } = setup();
    const state = normalizeStudioState({ recipe: 'peak', values: { fall: 40 } });
    expect(studio.applyLink('nonsense')).toBe(false);
    expect(studio.applyLink(encodeStudioLink('DAI', state))).toBe(true);
    await studio.start();
    await settle(studio);
    expect(studio.market.value).toBe('DAI');
    expect(studio.state.value).toEqual(state);
  }, 30_000);

  it.each([
    ['genesisHash', 'bots.errors.network'],
    ['denominator', 'bots.errors.denomination'],
  ])('withdraws the study when the fee quote changes %s', async (field, error) => {
    const { studio } = setup({ loadFees: async () => ({ ...FEES, [field]: '1' }) });
    await studio.start();
    expect(studio.status.value).toBe('error');
    expect(studio.error.value).toBe(error);
    expect(studio.info.value).toBeNull();
    expect(studio.replay.value).toBeNull();
  });

  it('retries fees while the node connects and reports a lasting failure', async () => {
    const loadFees = vi
      .fn()
      .mockRejectedValueOnce(new Error('bots.errors.quote'))
      .mockRejectedValueOnce(new Error('bots.errors.quote'))
      .mockResolvedValue(FEES);
    const { studio } = setup({ loadFees });
    await studio.start();
    expect(studio.status.value).toBe('ready');
    expect(loadFees).toHaveBeenCalledTimes(3);

    const failing = setup({ loadFees: vi.fn().mockRejectedValue(new Error('bots.errors.quote')) });
    await failing.studio.start();
    expect(failing.studio.status.value).toBe('error');
    expect(failing.studio.error.value).toBe('bots.errors.quote');
    failing.studio.retry();
    await flushPromises();
    expect(failing.deps.loadFees).toHaveBeenCalledTimes(60);
  }, 360_000);

  it('moves to the identical in-thread engine when the worker fails', async () => {
    const terminate = vi.fn();
    class BrokenWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage() {
        setTimeout(() => this.onerror?.(), 0);
      }
      terminate = terminate;
    }
    const { studio, deps } = setup({ workerFactory: () => new BrokenWorker() as unknown as Worker });
    await studio.start();
    await settle(studio);
    expect(terminate).toHaveBeenCalled();
    expect(studio.replay.value?.candidate.id).toBe('studio:super-smart-flex:168/50:2');
    expect(deps.fetchArchive).toHaveBeenCalledTimes(1);
  }, 360_000);

  it('releases the worker and pending work on unmount', async () => {
    const terminate = vi.fn();
    class SilentWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage() {}
      terminate = terminate;
    }
    const { studio, wrapper } = setup({ workerFactory: () => new SilentWorker() as unknown as Worker });
    const starting = studio.start();
    await flushPromises();
    wrapper.unmount();
    mounted.pop();
    await starting;
    expect(terminate).toHaveBeenCalled();
    expect(studio.status.value).toBe('idle');
  });
});
