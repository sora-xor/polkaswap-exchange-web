/**
 * Runs the Strategy Studio.
 *
 * Order: fetch verified hourly history, load it into a module worker (or this thread
 * when workers are unavailable), observe the current network
 * and pool fees from a finalized quote, then keep four views in step with the user's choice:
 * - `landscape`: a Tier 1 slice over the recipe's two axes, for the 3D landscape;
 * - `grid`: Tier 1 rows of the recipe's parameter grid, for the parallel view;
 * - `series`: chart lines plus a Tier 1 preview of the fills;
 * - `replay`: the exact replay behind every printed number.
 *
 * Each view keeps at most one job in flight and always answers the latest choice, so dragging
 * a threshold never queues stale work. Nothing here signs, saves or starts a bot.
 */
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch, type Ref } from 'vue';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { parseQuantArchive, type QuantCosts } from './quant-loop';
import { createQuantRefresh, quantCloseAt } from './quant-refresh';
import { isPracticeDai, isSmartPolicy } from './quote-target';
import {
  createStudioEngine,
  decodeStudioLink,
  defaultStudioState,
  normalizeStudioState,
  studioGridValues,
  studioRecipe,
  STUDIO_SMART_RECIPE,
  type StudioArchiveInfo,
  type StudioEngine,
  type StudioGrid,
  type StudioJob,
  type StudioJobResult,
  type StudioJobType,
  type StudioLandscape,
  type StudioRecipeId,
  type StudioReplay,
  type StudioSeries,
  type StudioState,
} from './quant-studio';
import { fetchQuantArchiveText } from './quant-history';
import { quantProbeBot } from './useQuantLoop';
import type { StudioWorkerRequest, StudioWorkerResponse } from './quant-studio.worker';
import type { ResearchFeeSnapshot } from './research-fees';
import type { BotAsset, BotDefinition } from './types';

export type QuantStudioStatus = 'idle' | 'loading' | 'fees' | 'ready' | 'error';

export interface QuantStudioDependencies {
  loadFees: (bot: BotDefinition, settings: { slippagePercent: string }) => Promise<ResearchFeeSnapshot>;
  fetchArchive?: () => Promise<string>;
  /** `null` forces the in-thread engine; omitted uses a module worker when available. */
  workerFactory?: (() => Worker) | null;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

const SLIPPAGE_PERCENT = '0.5';
/** About two minutes of patience while a public node reconnects. */
const FEE_ATTEMPTS = 30;
const FEE_RETRY_MS = 4_000;
/** Exact numbers first, then the chart, then the slower Tier 1 views. Probes run separately. */
const JOB_ORDER: readonly Exclude<StudioJobType, 'probe'>[] = ['replay', 'series', 'landscape', 'grid'];
const PREFERRED_MARKET = 'DAI';
/** Rows per in-thread grid step before yielding a paint. */
const FALLBACK_GRID_CHUNK = 120;

const paint = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const errorCode = (reason: unknown) =>
  reason instanceof Error && /^bots\.errors\.[\w-]+$/.test(reason.message) ? reason.message : 'bots.errors.history';

export function useQuantStudio(assets: Ref<BotAsset[]>, deps: QuantStudioDependencies) {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const status = ref<QuantStudioStatus>('idle');
  const error = ref('');
  /** Last failed job, if any; earlier views stay visible. */
  const jobError = ref('');
  const info = shallowRef<StudioArchiveInfo | null>(null);
  const fees = shallowRef<ResearchFeeSnapshot | null>(null);
  const market = ref('');
  const smartAvailable = computed(() => {
    const archive = info.value;
    if (archive?.baseAsset !== XOR.address) return false;
    const dai = archive.markets.filter((item) => item.symbol === PREFERRED_MARKET);
    return (
      dai.length === 1 &&
      dai[0].tradable &&
      isPracticeDai(dai[0]) &&
      assets.value.some(isPracticeDai) &&
      assets.value.some(
        (asset) => asset.address === XOR.address && asset.symbol === XOR.symbol && asset.decimals === XOR.decimals
      )
    );
  });
  const smartMarket = computed(() => market.value === PREFERRED_MARKET && smartAvailable.value);
  // Keep a linked or edited Smart preset while another market temporarily needs a compatible fallback.
  const choice = shallowRef<StudioState | null>(null);
  const state = computed(() => {
    const selected = choice.value;
    if (!selected) return defaultStudioState(smartMarket.value ? STUDIO_SMART_RECIPE : 'dip');
    if (!isSmartPolicy(selected.recipe)) return selected;
    if (!smartMarket.value) return normalizeStudioState({ recipe: 'dip', values: { amount: selected.values.amount } });
    // Restore old links as new Smart drafts, keeping their grid choices. Saved bot policies never pass through here.
    return selected.recipe === STUDIO_SMART_RECIPE
      ? selected
      : normalizeStudioState({ recipe: STUDIO_SMART_RECIPE, values: selected.values });
  });
  const landscape = shallowRef<StudioLandscape | null>(null);
  const grid = shallowRef<StudioGrid | null>(null);
  const series = shallowRef<StudioSeries | null>(null);
  const replay = shallowRef<StudioReplay | null>(null);
  const pending = reactive<Record<StudioJobType, boolean>>({
    landscape: false,
    grid: false,
    series: false,
    replay: false,
    probe: false,
  });
  /** Exact replay of a hovered choice, keyed by `probeKey`. */
  const probeResult = shallowRef<{ key: string; replay: StudioReplay } | null>(null);
  const costs = computed<QuantCosts | null>(() =>
    fees.value
      ? {
          networkFeeXor: fees.value.networkFeeXor,
          swapFeePercent: fees.value.swapFeePercent,
          slippagePercent: SLIPPAGE_PERCENT,
        }
      : null
  );

  const clock = createQuantRefresh(now, reload);
  let disposed = false;
  let generation = 0;
  let worker: Worker | null = null;
  let engine: StudioEngine | null = null;
  /** Keep the worker's exact input for fallback, even if the hour changes mid-job. */
  let workerArchive: string | null = null;
  let nextId = 0;
  const waiting = new Map<number, { resolve: (value: StudioWorkerResponse) => void; reject: (error: Error) => void }>();
  /** Key of the job currently in flight per view. */
  const inflight = new Map<StudioJobType, string>();
  /** Key of the result currently shown per view. */
  const applied = new Map<StudioJobType, string>();

  const stale = (version: number) => version !== generation;

  // The eligible asset list can arrive or change independently of the archive.
  watch(smartMarket, refresh);

  /** The job each view needs for the current choice, with a key that ignores irrelevant changes. */
  function desired(type: StudioJobType): { key: string; job: StudioJob } | null {
    if (status.value !== 'ready' || !costs.value || !market.value) return null;
    const current = state.value;
    const job: StudioJob = { type, market: market.value, state: current, costs: costs.value };
    let identity: unknown = current;
    if (type === 'landscape') {
      const [x, y] = studioRecipe(current.recipe).axes;
      identity = [current.recipe, { ...current.values, [x]: 0, [y]: 0 }];
    } else if (type === 'grid') identity = [current.recipe, studioGridValues(current)];
    return { key: JSON.stringify([type, market.value, identity, costs.value]), job };
  }

  function apply(result: StudioJobResult): void {
    if (result.type === 'landscape') landscape.value = result.landscape;
    else if (result.type === 'grid') grid.value = result.grid;
    else if (result.type === 'series') series.value = result.series;
    else if (result.type === 'replay') replay.value = result.replay;
  }

  /** Send any view whose shown or in-flight result is not for the current choice. */
  function refresh(): void {
    for (const type of JOB_ORDER) {
      const next = desired(type);
      if (!next || inflight.has(type) || applied.get(type) === next.key) continue;
      inflight.set(type, next.key);
      pending[type] = true;
      const version = generation;
      void execute(next.job).then(
        (result) => {
          if (stale(version)) return;
          inflight.delete(type);
          pending[type] = false;
          // Apply only answers that still match the choice; newer work is sent below.
          if (desired(type)?.key === next.key) {
            apply(result);
            applied.set(type, next.key);
            jobError.value = '';
          }
          refresh();
        },
        (reason) => {
          if (stale(version)) return;
          inflight.delete(type);
          pending[type] = false;
          applied.set(type, next.key);
          jobError.value = errorCode(reason);
          refresh();
        }
      );
    }
  }

  /** Run one job in the worker, or in this thread after a worker failure. */
  async function execute(job: StudioJob): Promise<StudioJobResult> {
    const version = generation;
    if (worker) {
      try {
        const response = await post({ id: ++nextId, type: 'job', job });
        if (response.type === 'result') return response.result;
        throw new Error(response.type === 'error' ? response.error : 'bots.errors.history');
      } catch (reason) {
        if (stale(version) || !(reason instanceof Error) || reason.message !== 'worker') throw reason;
      }
    }
    const active = engine ?? useFallback();
    if (job.type !== 'grid') return active.run(job);
    const builder = active.grid(job);
    let result = builder.step(FALLBACK_GRID_CHUNK);
    while (!result) {
      await paint();
      if (stale(version)) throw new Error('bots.errors.stale');
      result = builder.step(FALLBACK_GRID_CHUNK);
    }
    return { type: 'grid', grid: result };
  }

  /** Reprice both halves at the reviewed directional rates without changing the exploration grid. */
  async function reviewReplay(observed: ResearchFeeSnapshot): Promise<StudioReplay> {
    const next = desired('replay');
    const version = generation;
    if (!next || !smartMarket.value || !isSmartPolicy(next.job.state.recipe)) throw new Error('bots.errors.stale');
    const { networkFeeXor, swapFeePercent, sellNetworkFeeXor, sellSwapFeePercent } = observed;
    if (typeof sellNetworkFeeXor !== 'string' || typeof sellSwapFeePercent !== 'string')
      throw new Error('bots.errors.quote');
    const result = await execute({
      ...next.job,
      type: 'replay',
      costs: {
        networkFeeXor,
        swapFeePercent,
        sellNetworkFeeXor,
        sellSwapFeePercent,
        slippagePercent: SLIPPAGE_PERCENT,
      },
    });
    if (stale(version) || desired('replay')?.key !== next.key || result.type !== 'replay')
      throw new Error('bots.errors.stale');
    return result.replay;
  }

  function post(message: StudioWorkerRequest): Promise<StudioWorkerResponse> {
    const active = worker;
    if (!active) return Promise.reject(new Error('worker'));
    return new Promise((resolve, reject) => {
      waiting.set(message.id, { resolve, reject });
      try {
        active.postMessage(message);
      } catch {
        waiting.delete(message.id);
        reject(new Error('worker'));
      }
    });
  }

  /** Reject outstanding requests so a failed worker can fall back and a superseded one cannot. */
  function stopWorker(reason: 'worker' | 'bots.errors.stale'): void {
    worker?.terminate();
    worker = null;
    for (const entry of waiting.values()) entry.reject(new Error(reason));
    waiting.clear();
  }

  /** Use the same hour and reserves for every view when workers are unavailable. */
  function useFallback(): StudioEngine {
    if (!workerArchive) throw new Error('bots.errors.history');
    stopWorker('worker');
    engine = createStudioEngine(parseQuantArchive(JSON.parse(workerArchive) as unknown));
    workerArchive = null;
    return engine;
  }

  async function load(text: string): Promise<StudioArchiveInfo> {
    workerArchive = text;
    if (deps.workerFactory === null || (deps.workerFactory === undefined && typeof Worker === 'undefined'))
      return useFallback().info;
    try {
      worker = deps.workerFactory
        ? deps.workerFactory()
        : new Worker(new URL('./quant-studio.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return useFallback().info;
    }
    const active = worker;
    worker.onmessage = (event: MessageEvent<StudioWorkerResponse>) => {
      if (worker !== active) return;
      const message = event.data;
      const entry = message && waiting.get(message.id);
      if (!entry) return;
      waiting.delete(message.id);
      entry.resolve(message);
    };
    worker.onerror = () => {
      if (worker === active) stopWorker('worker');
    };
    try {
      const response = await post({ id: ++nextId, type: 'load', archive: text });
      if (response.type === 'loaded') return response.info;
      throw new Error(response.type === 'error' ? response.error : 'bots.errors.history');
    } catch (reason) {
      if (!(reason instanceof Error) || reason.message !== 'worker') throw reason;
      return useFallback().info;
    }
  }

  /** Wait until the eligible token list contains a studied market to quote. */
  async function waitForAsset(version: number, archive: StudioArchiveInfo): Promise<BotAsset> {
    for (let attempt = 0; attempt < FEE_ATTEMPTS * 4; attempt++) {
      if (stale(version)) throw new Error('bots.errors.stale');
      const ranked = archive.markets
        .filter((item) => item.tradable)
        .sort((a, b) => b.medianXorDepth - a.medianXorDepth);
      const asset = ranked.map((item) => assets.value.find((entry) => entry.address === item.address)).find(Boolean);
      if (asset && assets.value.some((entry) => entry.address === XOR.address)) return asset;
      await wait(1_000);
    }
    throw new Error('bots.errors.config');
  }

  /** Observe current fees from a finalized quote; the node may still be connecting. */
  async function observeFees(version: number, asset: BotAsset): Promise<ResearchFeeSnapshot> {
    let failure: unknown = new Error('bots.errors.quote');
    for (let attempt = 0; attempt < FEE_ATTEMPTS; attempt++) {
      if (stale(version)) throw new Error('bots.errors.stale');
      try {
        return await deps.loadFees(quantProbeBot(asset, assets.value, now()), { slippagePercent: SLIPPAGE_PERCENT });
      } catch (reason) {
        failure = reason;
        await wait(FEE_RETRY_MS);
      }
    }
    throw failure;
  }

  /** Replace the whole study together, keeping the user's recipe, settings and eligible market. */
  async function reload(): Promise<void> {
    if (disposed || status.value === 'loading' || status.value === 'fees') return;
    const version = ++generation;
    status.value = 'loading';
    clearStudy();
    error.value = '';
    try {
      const text = await (deps.fetchArchive ?? fetchQuantArchiveText)();
      if (stale(version)) return;
      const loaded = await load(text);
      if (stale(version)) return;
      info.value = loaded;
      const tradable = loaded.markets.filter((item) => item.tradable);
      if (!tradable.length) throw new Error('bots.errors.history');
      if (!tradable.some((item) => item.symbol === market.value))
        market.value = (tradable.find((item) => item.symbol === PREFERRED_MARKET) ?? tradable[0]).symbol;
      status.value = 'fees';
      const observed = await observeFees(version, await waitForAsset(version, loaded));
      if (stale(version)) return;
      // Node readiness and fee retries can cross the next publication boundary.
      if (loaded.endAt !== quantCloseAt(now())) throw new Error('bots.errors.stale');
      if (observed.genesisHash !== loaded.genesisHash) throw new Error('bots.errors.network');
      if (observed.denominator !== loaded.denominator) throw new Error('bots.errors.denomination');
      fees.value = observed;
      status.value = 'ready';
      refresh();
    } catch (reason) {
      if (stale(version)) return;
      status.value = 'error';
      error.value = errorCode(reason);
      clearStudy();
    } finally {
      if (!stale(version)) clock.schedule(status.value === 'ready');
    }
  }

  /** The studio starts lazily when first shown. Only the clock replaces a ready study. */
  async function start(): Promise<void> {
    if (status.value !== 'ready') await reload();
  }

  /** Retry immediately without waiting for the automatic retry. */
  function retry(): void {
    if (status.value === 'error') void reload();
  }

  function setMarket(symbol: string): void {
    if (!info.value?.markets.some((item) => item.symbol === symbol && item.tradable) || market.value === symbol) return;
    market.value = symbol;
    refresh();
  }

  /** Switch recipe at its defaults, keeping the chosen order size. */
  function setRecipe(id: StudioRecipeId): void {
    if (isSmartPolicy(id) && !smartMarket.value) return;
    if (state.value.recipe === id) {
      choice.value = state.value;
      return;
    }
    const next = defaultStudioState(id);
    choice.value = normalizeStudioState({ recipe: id, values: { ...next.values, amount: state.value.values.amount } });
    refresh();
  }

  /** Change parameters; values snap to their grid and the views follow. */
  function setValues(values: Record<string, number>): void {
    const next = normalizeStudioState({ recipe: state.value.recipe, values: { ...state.value.values, ...values } });
    if (JSON.stringify(next) === JSON.stringify(state.value)) return;
    choice.value = next;
    refresh();
  }

  /** Apply a deep link (for example from the strategy map); invalid links are ignored. */
  function applyLink(value: unknown): boolean {
    const decoded = decodeStudioLink(value);
    if (!decoded) return false;
    if (isSmartPolicy(decoded.state.recipe) && status.value === 'ready' && !smartAvailable.value) return false;
    choice.value = decoded.state;
    if (!info.value || info.value.markets.some((item) => item.symbol === decoded.market && item.tradable))
      market.value = decoded.market;
    refresh();
    return true;
  }

  let probeInflight = false;
  let probeWanted: { key: string; job: StudioJob } | null = null;

  /** Key identifying a hovered choice's exact replay. */
  function probeKey(target: StudioState): string {
    return JSON.stringify([market.value, normalizeStudioState(target), costs.value]);
  }

  /** Replay any choice exactly for a tooltip; only the latest request is answered. */
  function probe(target: StudioState | null): void {
    if (
      !target ||
      status.value !== 'ready' ||
      !costs.value ||
      !market.value ||
      (isSmartPolicy(target.recipe) && !smartMarket.value)
    ) {
      probeWanted = null;
      return;
    }
    const state = normalizeStudioState(target);
    const key = probeKey(state);
    if (probeResult.value?.key === key) return;
    probeWanted = { key, job: { type: 'probe', market: market.value, state, costs: costs.value } };
    void pumpProbe();
  }

  async function pumpProbe(): Promise<void> {
    if (probeInflight) return;
    while (probeWanted) {
      const next = probeWanted;
      probeWanted = null;
      probeInflight = true;
      pending.probe = true;
      const version = generation;
      let result: StudioJobResult | null = null;
      try {
        result = await execute(next.job);
      } catch {
        result = null;
      }
      if (stale(version)) return;
      probeInflight = false;
      pending.probe = false;
      if (result?.type === 'probe') probeResult.value = { key: next.key, replay: result.replay };
    }
  }

  /** Invalidate all results and jobs tied to the previous hourly data, including hover replays. */
  function clearStudy(): void {
    stopWorker('bots.errors.stale');
    workerArchive = null;
    engine = null;
    inflight.clear();
    applied.clear();
    probeInflight = false;
    probeWanted = null;
    probeResult.value = null;
    info.value = null;
    fees.value = null;
    jobError.value = '';
    landscape.value = null;
    grid.value = null;
    series.value = null;
    replay.value = null;
    (Object.keys(pending) as StudioJobType[]).forEach((type) => (pending[type] = false));
  }

  /** Stop the refresh clock and prevent late reads from restarting the studio. */
  function dispose(): void {
    disposed = true;
    generation++;
    clock.dispose();
    status.value = 'idle';
    clearStudy();
  }
  onBeforeUnmount(dispose);

  return {
    status,
    error,
    jobError,
    info,
    fees,
    costs,
    market,
    smartMarket,
    state,
    landscape,
    grid,
    series,
    replay,
    pending,
    probeResult,
    probeKey,
    reviewReplay,
    probe,
    start,
    retry,
    setMarket,
    setRecipe,
    setValues,
    applyLink,
    dispose,
  };
}
