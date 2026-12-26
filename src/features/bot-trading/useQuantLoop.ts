/**
 * Runs the Quant Loop for the bots command center.
 *
 * Order: load current verified hourly reserves, observe the
 * current SORA v2 network and pool fees from a finalized quote, search in a module worker
 * (or in this thread with paint yields), then evaluate each selected rule on the latest
 * completed closes exactly as a running bot would. Results are cached for the session
 * because they depend only on the archive and the observed fee rates.
 *
 * Markets the archive found too thin are checked again against the live pool: one that is
 * deep now (XOR-ETH since October 2026) becomes a live-only offer with its recent closes,
 * so users can run an untested dip bot without waiting for history to accumulate.
 */
import { onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue';
import { api } from '@/lib/soraneo-wallet/src/api';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { warmStudyMetadata } from '@/lib/substrate/connection/metadata';
import { fromCodec } from './amounts';
import { PLAYGROUND_DEFAULT_SETTINGS, type PlaygroundSettings } from './playground';
import {
  QUANT_LIVE_HISTORY_HOURS,
  QUANT_LIVE_MAX_CLOSE_AGE_MS,
  quantLiveDeepEnough,
  type QuantLiveMarket,
  type QuantPoolDepth,
} from './quant-live';
import {
  QUANT_CAPITAL_XOR,
  QUANT_FEE_BUDGET_XOR,
  parseQuantArchive,
  runQuantLoop,
  type QuantArchive,
  type QuantCosts,
  type QuantLoopResult,
  type QuantMarket,
  type QuantProgress,
} from './quant-loop';
import { evaluateQuantSignal, quantArchiveCandles, quantSignalWindow, type QuantSignal } from './quant-deploy';
import { fetchQuantArchiveText } from './quant-history';
import { createQuantRefresh, quantCloseAt } from './quant-refresh';
import { createResearchBot } from './research';
import type { QuantWorkerRequest, QuantWorkerResponse } from './quant-loop.worker';
import type { ResearchFeeSnapshot, StudyFeeRead } from './research-fees';
import type { BotAsset, BotDefinition, BotHistory } from './types';

export type QuantLoopStatus = 'idle' | 'loading' | 'fees' | 'running' | 'done' | 'error';

export interface QuantLoopDependencies {
  loadFees: StudyFeeRead;
  prepareStudyFees?: () => StudyFeeRead;
  loadHistory: (bot: BotDefinition, settings: PlaygroundSettings) => Promise<BotHistory>;
  fetchArchive?: () => Promise<string>;
  /** Current direct XOR pool reserves; omitted reads the connected node. */
  loadDepth?: (asset: BotAsset) => Promise<QuantPoolDepth>;
  /** `null` forces the in-thread evaluator; omitted uses a module worker when available. */
  workerFactory?: (() => Worker) | null;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

const HOUR = 3_600_000;
/** About two minutes of patience while a public node reconnects. */
const FEE_ATTEMPTS = 30;
const FEE_RETRY_MS = 4_000;
const SLIPPAGE_PERCENT = '0.5';
// One exact input and cost pair per session, even if the page runs for weeks.
let cache: { text: string; costs: string; result: QuantLoopResult } | undefined;

/** Read a direct XOR pool's current reserves from the connected node, as natural amounts. */
export async function readQuantPoolDepth(asset: BotAsset): Promise<QuantPoolDepth> {
  const [xor, token] = await api.poolXyk.getReserves(XOR.address, asset.address);
  return { xor: fromCodec(xor, XOR.decimals), token: fromCodec(token, asset.decimals) };
}

/** A plain XOR→token template; only its pair and order size are used for quotes and history. */
export function quantProbeBot(asset: BotAsset, assets: BotAsset[], now: number): BotDefinition {
  return createResearchBot(
    {
      ...PLAYGROUND_DEFAULT_SETTINGS,
      preset: 'dca',
      capital: QUANT_CAPITAL_XOR,
      tradePercent: 20,
      intervalHours: 1,
      intervalBlocks: 1,
      assetInAddress: XOR.address,
      assetOutAddress: asset.address,
      feeBudgetXor: QUANT_FEE_BUDGET_XOR,
      networkFeeXor: '',
      swapFeePercent: '',
      validation: 'walk-forward',
      trainPercent: 50,
      folds: 4,
      optimize: false,
      slippagePercent: SLIPPAGE_PERCENT,
    },
    assets,
    now
  );
}

const paint = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function useQuantLoop(assets: Ref<BotAsset[]>, deps: QuantLoopDependencies) {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const status = ref<QuantLoopStatus>('idle');
  const progress = shallowRef<QuantProgress | null>(null);
  const result = shallowRef<QuantLoopResult | null>(null);
  const fees = shallowRef<ResearchFeeSnapshot | null>(null);
  const signals = ref<Record<string, QuantSignal>>({});
  /** Archive-thin markets that are deep now, keyed by symbol, with their recent live closes. */
  const live = shallowRef<Record<string, QuantLiveMarket>>({});
  /** Current reserves of every archive-thin market that was checked, keyed by symbol. */
  const depths = shallowRef<Record<string, QuantPoolDepth>>({});
  const error = ref('');
  let archive: QuantArchive | null = null;
  let generation = 0;
  let worker: Worker | null = null;
  const clock = createQuantRefresh(now, start);
  let disposed = false;
  let refreshing: Promise<void> | null = null;

  const stale = (version: number) => version !== generation;

  /** Borrow the current study's exact reserves for paper simulations only. Callers must not mutate them. */
  function practiceMarket(address: string): QuantMarket | null {
    const current = result.value;
    if (disposed || status.value !== 'done' || !current || !archive) return null;
    const study = current.archive;
    if (
      study.endAt !== quantCloseAt(now()) ||
      study.endAt !== archive.endAt ||
      study.startAt !== archive.startAt ||
      study.hours !== archive.hours ||
      study.generatedAt !== archive.generatedAt ||
      study.genesisHash !== archive.genesisHash ||
      study.denominator !== archive.denominator
    )
      return null;
    const tested = current.markets.find((market) => market.asset.address === address);
    if (!tested || (tested.status !== 'watch' && tested.status !== 'deploy')) return null;
    const source = archive.markets.find((market) => market.asset.address === address);
    if (!source || source.asset.symbol !== tested.asset.symbol || source.asset.decimals !== tested.asset.decimals)
      return null;
    return source;
  }

  let cancelAssetWait: VoidFunction | undefined;

  /** Wake on an eligible pair instead of waiting for the next one-second poll. */
  async function waitForAsset(version: number, parsed: QuantArchive): Promise<BotAsset> {
    const ranked = [...parsed.markets].sort((a, b) => b.medianXorDepth - a.medianXorDepth);
    const eligible = () => {
      if (!assets.value.some((item) => item.address === XOR.address)) return;
      return ranked.map((market) => assets.value.find((item) => item.address === market.asset.address)).find(Boolean);
    };
    if (stale(version)) throw new Error('bots.errors.stale');
    const ready = eligible();
    if (ready) return ready;
    return new Promise<BotAsset>((resolve, reject) => {
      const stop = watch(eligible, (asset) => {
        if (asset) finish(asset);
      });
      const timer = setTimeout(() => finish(), FEE_ATTEMPTS * 4_000);
      cancelAssetWait = () => finish();

      /** Release the watcher on success, deadline or unmount. */
      function finish(asset?: BotAsset): void {
        clearTimeout(timer);
        stop();
        cancelAssetWait = undefined;
        if (stale(version)) reject(new Error('bots.errors.stale'));
        else if (!asset) reject(new Error('bots.errors.config'));
        else resolve(asset);
      }
    });
  }

  /** Observe current fees from a finalized quote; the node may still be connecting. */
  async function observeFees(version: number, asset: BotAsset, prepared?: StudyFeeRead): Promise<ResearchFeeSnapshot> {
    let failure: unknown = new Error('bots.errors.quote');
    for (let attempt = 0; attempt < FEE_ATTEMPTS; attempt++) {
      if (stale(version)) throw new Error('bots.errors.stale');
      try {
        const load = attempt === 0 && prepared ? prepared : deps.loadFees;
        return await load(quantProbeBot(asset, assets.value, now()), { slippagePercent: SLIPPAGE_PERCENT });
      } catch (reason) {
        failure = reason;
        // If the speculative read expired, try a fresh observation immediately.
        if (attempt > 0 || !prepared) await wait(FEE_RETRY_MS);
      }
    }
    throw failure;
  }

  /** Run in a module worker when possible; any worker failure falls back to identical in-thread code. */
  async function compute(
    version: number,
    text: string,
    parsed: QuantArchive,
    costs: QuantCosts
  ): Promise<QuantLoopResult> {
    const fallback = () =>
      runQuantLoop(parsed, costs, {
        now: now(),
        onProgress: (value) => {
          if (!stale(version)) progress.value = value;
        },
        yieldControl: paint,
      });
    if (deps.workerFactory === null || (deps.workerFactory === undefined && typeof Worker === 'undefined'))
      return fallback();
    try {
      worker = deps.workerFactory
        ? deps.workerFactory()
        : new Worker(new URL('./quant-loop.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return fallback();
    }
    const id = `quant-${version}`;
    const active = worker;
    try {
      return await new Promise<QuantLoopResult>((resolve, reject) => {
        active.onmessage = (event: MessageEvent<QuantWorkerResponse>) => {
          const message = event.data;
          if (!message || message.id !== id) return;
          if (message.type === 'progress') {
            if (!stale(version)) progress.value = message.progress;
          } else if (message.type === 'complete') resolve(message.result);
          else reject(new Error(message.error));
        };
        active.onerror = () => reject(new Error('worker'));
        active.postMessage({ id, archive: text, costs, now: now() } satisfies QuantWorkerRequest);
      });
    } catch (reason) {
      if (reason instanceof Error && reason.message === 'worker') return fallback();
      throw reason;
    } finally {
      active.terminate();
      if (worker === active) worker = null;
    }
  }

  /** Evaluate each selected rule on the latest closes; archived closes are a labelled fallback. */
  function refreshSignals(version = generation): Promise<void> {
    // Never overlap requests: a slow node must not stack refreshes during a long session.
    refreshing ??= evaluateSignals(version).finally(() => {
      if (!stale(version)) refreshing = null;
    });
    return refreshing;
  }

  /** Only consecutive closes through the requested hour can produce a live signal. */
  async function evaluateSignals(version: number): Promise<void> {
    const current = result.value;
    const study = archive;
    if (!current || !study) return;
    const next: Record<string, QuantSignal> = {};
    await Promise.all([
      ...current.markets.map(async (market) => {
        if (!market.final) return;
        const candidate = market.final.candidate;
        const asset = assets.value.find((item) => item.address === market.asset.address);
        if (asset) {
          try {
            const window = quantSignalWindow(candidate, now());
            const history = await deps.loadHistory(quantProbeBot(asset, assets.value, now()), {
              ...PLAYGROUND_DEFAULT_SETTINGS,
              assetInAddress: XOR.address,
              assetOutAddress: asset.address,
              historyStartAt: window.startAt,
              historyEndAt: window.endAt,
            });
            if (
              history.denominationVerified &&
              !history.missing &&
              history.candles.length &&
              (!history.identity ||
                (history.identity.genesisHash === study.genesisHash &&
                  history.identity.denominator === study.denominator)) &&
              history.candles.every(
                (candle, index, all) => candle.timestamp === window.endAt - (all.length - index - 1) * HOUR
              )
            ) {
              next[market.asset.symbol] = evaluateQuantSignal(candidate, history.candles, 'live');
              return;
            }
          } catch {
            // Fall through to the dated archive evaluation below.
          }
        }
        const source = study.markets.find((item) => item.asset.address === market.asset.address);
        next[market.asset.symbol] = source
          ? evaluateQuantSignal(candidate, quantArchiveCandles(source.closeUnits, source.timestamps), 'archive')
          : { state: 'unavailable', observedAt: null, deviation: null, source: 'archive' };
      }),
      evaluateLive(version, current),
    ]);
    if (!stale(version)) signals.value = next;
  }

  /**
   * Read one pool's current depth and, when it is deep enough, its recent closes from the exact
   * pool reserves. The offer is marked stale when its closes fail to load or the latest close is
   * older than two hours, the same limit a running bot applies before acting.
   */
  async function readLiveMarket(
    asset: BotAsset,
    previous?: QuantLiveMarket
  ): Promise<{ depth: QuantPoolDepth; market: QuantLiveMarket | null }> {
    const depth = await (deps.loadDepth ?? readQuantPoolDepth)(asset);
    if (!quantLiveDeepEnough(depth)) return { depth, market: null };
    const at = now();
    const endAt = Math.floor(at / HOUR) * HOUR;
    try {
      const history = await deps.loadHistory(quantProbeBot(asset, assets.value, at), {
        ...PLAYGROUND_DEFAULT_SETTINGS,
        assetInAddress: XOR.address,
        assetOutAddress: asset.address,
        historyStartAt: endAt - QUANT_LIVE_HISTORY_HOURS * HOUR,
        historyEndAt: endAt,
      });
      const last = history.candles.at(-1)?.timestamp;
      if (!history.denominationVerified || last === undefined) throw new Error('bots.errors.history');
      return {
        depth,
        market: {
          asset,
          depth,
          candles: history.candles,
          identity: history.identity ?? null,
          observedAt: at,
          stale: at - last > QUANT_LIVE_MAX_CLOSE_AGE_MS,
        },
      };
    } catch {
      // The card still shows the pool; trading waits for fresh closes, which the next refresh retries.
      return {
        depth,
        market: {
          asset,
          depth,
          candles: previous?.candles ?? [],
          identity: previous?.identity ?? null,
          observedAt: at,
          stale: true,
        },
      };
    }
  }

  /**
   * Check archive-thin markets against the live pool. A deep pool gets its recent closes from
   * the exact pool reserves; a failed depth read keeps the previous offer, marked stale.
   */
  async function evaluateLive(version: number, current: QuantLoopResult): Promise<void> {
    const nextLive: Record<string, QuantLiveMarket> = {};
    const nextDepths: Record<string, QuantPoolDepth> = {};
    await Promise.all(
      current.markets
        .filter((market) => market.status === 'thin')
        .map(async (market) => {
          const symbol = market.asset.symbol;
          const asset = assets.value.find((item) => item.address === market.asset.address);
          if (!asset) return;
          try {
            const read = await readLiveMarket(asset, live.value[symbol]);
            nextDepths[symbol] = read.depth;
            if (read.market) nextLive[symbol] = read.market;
          } catch {
            if (live.value[symbol]) nextLive[symbol] = { ...live.value[symbol], stale: true };
            if (depths.value[symbol]) nextDepths[symbol] = depths.value[symbol];
          }
        })
    );
    if (!stale(version)) {
      live.value = nextLive;
      depths.value = nextDepths;
    }
  }

  /**
   * Re-read one live-only market right before a review, so a bot is never prepared from an old
   * depth or close. Throws when the pool is no longer deep enough or its closes are stale.
   */
  async function refreshLiveMarket(symbol: string): Promise<QuantLiveMarket> {
    const previous = live.value[symbol];
    const asset = previous && assets.value.find((item) => item.address === previous.asset.address);
    if (!asset) throw new Error('bots.errors.config');
    const read = await readLiveMarket(asset, previous);
    depths.value = { ...depths.value, [symbol]: read.depth };
    if (!read.market) {
      const { [symbol]: _gone, ...rest } = live.value;
      live.value = rest;
      throw new Error('bots.errors.amount');
    }
    live.value = { ...live.value, [symbol]: read.market };
    if (read.market.stale) throw new Error('bots.errors.stale');
    return read.market;
  }

  /** Run the latest complete study. Discard results and recommendations from the preceding period together. */
  async function start(): Promise<void> {
    if (disposed || ['loading', 'fees', 'running'].includes(status.value)) return;
    const version = ++generation;
    error.value = '';
    progress.value = null;
    result.value = null;
    archive = null;
    fees.value = null;
    refreshing = null;
    signals.value = {};
    live.value = {};
    depths.value = {};
    try {
      status.value = 'loading';
      const prepared = version === 1 ? deps.prepareStudyFees?.() : undefined;
      const release = !deps.fetchArchive && !api.connection?.api ? warmStudyMetadata() : undefined;
      const text = await (deps.fetchArchive ? deps.fetchArchive() : fetchQuantArchiveText('dashboard')).finally(
        release
      );
      if (stale(version)) return;
      const parsed = parseQuantArchive(JSON.parse(text) as unknown);
      archive = parsed;
      status.value = 'fees';
      const asset = await waitForAsset(version, parsed);
      const observed = await observeFees(version, asset, prepared);
      if (stale(version)) return;
      if (observed.genesisHash !== parsed.genesisHash) throw new Error('bots.errors.network');
      if (observed.denominator !== parsed.denominator) throw new Error('bots.errors.denomination');
      fees.value = observed;
      const costs: QuantCosts = {
        networkFeeXor: observed.networkFeeXor,
        swapFeePercent: observed.swapFeePercent,
        slippagePercent: SLIPPAGE_PERCENT,
      };
      const key = JSON.stringify(costs);
      let computed = cache?.text === text && cache.costs === key ? cache.result : undefined;
      if (!computed) {
        status.value = 'running';
        computed = await compute(version, text, parsed, costs);
        if (stale(version)) return;
        cache = { text, costs: key, result: computed };
      }
      if (computed.archive.endAt !== quantCloseAt(now())) throw new Error('bots.errors.stale');
      result.value = computed;
      status.value = 'done';
      clock.schedule(true);
      await refreshSignals(version);
    } catch (reason) {
      if (stale(version)) return;
      result.value = null;
      fees.value = null;
      status.value = 'error';
      clock.schedule(false);
      error.value =
        reason instanceof Error && /^bots\.errors\.[\w-]+$/.test(reason.message)
          ? reason.message
          : 'bots.errors.history';
    }
  }

  /** Cancel pending work without discarding a completed, cached result. */
  function dispose(): void {
    disposed = true;
    generation++;
    cancelAssetWait?.();
    worker?.terminate();
    worker = null;
    clock.dispose();
  }

  // Newly eligible assets can enable live signals for markets that fell back to the archive.
  watch(
    () => assets.value.length,
    (length, previous) => {
      if (status.value === 'done' && length > previous) void refreshSignals();
    }
  );
  onBeforeUnmount(dispose);

  return {
    status,
    progress,
    result,
    fees,
    signals,
    live,
    depths,
    error,
    practiceMarket,
    start,
    refreshSignals,
    refreshLiveMarket,
    dispose,
  };
}

/** Clear cached results; tests use this to isolate runs. */
export function resetQuantLoopCache(): void {
  cache = undefined;
}
