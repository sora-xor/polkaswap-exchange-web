/**
 * Self-improving liquidity-shock research loop ("Quant Loop").
 *
 * SORA XYK pools are thin: a single large swap can push a pool far from its recent
 * mean, and the price often stays dislocated until other traders return. The loop
 * searches rule strategies that supply liquidity into those dislocations, using the
 * verified hourly pool reserves for every simulated fill.
 *
 * Two tiers keep speed and money arithmetic separate:
 * - Tier 1 ranks every candidate with Float64 arithmetic. Floating-point values only
 *   order hypotheses; they never become a displayed result, bot amount or transaction.
 * - Tier 2 replays each selected candidate with exact integer XYK fills, codec fees
 *   and the live rule engine's decision semantics. Every reported metric comes from it.
 *
 * Selection is walk-forward: each fold selects only from earlier hours, then trades the
 * following hours blind. A market is deployable only when the latest selection passes
 * the robustness gates and the chained out-of-sample folds made money after all costs.
 * Results are hypothetical research on historical pool states, never a profit promise.
 */
import { usesWideRange, usesReboundRoom, usesFineGrid } from './drawdown-budget';
import { frontierQuoteFits, usesFrontierRules } from './frontier-order';
import { retainsCash } from './resilient-order';
import { fitsCrowdedExit } from './crowd-risk';
import { fitsGuardedBudget, guardedFeesFit, impactBps } from './guarded-order';
import { liquidationMark, liquidationSnapshot } from './liquidation';
import {
  usesDepthExits,
  usesStagedExits,
  usesTimingRules,
  stagedSaleFees,
  stagedSaleInput,
  stagedSaleMinimum,
  smartPartialMinimum,
  saleImpactLimit,
  stressedExitFloor,
  salePortion,
  usesGuardedRules,
  usesPulseRules,
  bidImpactLimit,
  isPracticeDai,
  isMomentumPolicy,
  acceptsRecoveryBid,
  isRecoveryPolicy,
  isReboundPolicy,
  isReservePolicy,
  isSessionPolicy,
  isDynamicPolicy,
  isSmartPolicy,
  isSuperSmartPolicy,
  superSmartBase,
  superSmartOrder,
  smartRepeatReference,
  minimumEntryOutput,
  minimumExitOutput,
  repeatExitMinimum,
  quotePhase,
  quoteReference,
  quoteTargetWindow,
  requiresLowImpact,
  smartEntryQuote,
  superSmartExitTrend,
  recoveredSmartDip,
  hasReboundRoom,
  hasWideDay,
  usesRecoveryRules,
  usesDipRules,
  usesCrowdRules,
  usesLiquidityRules,
  adaptiveRepeats,
  validOpeningIncrease,
  xorTargetReached,
  type SmartBid,
  type QuotePolicy,
  type QuoteReference,
} from './quote-target';
import { roundTripBand, type StrategyRules } from './strategy-rules';
import type { BotAsset } from './types';

/** Hypothetical research capital per market, in XOR, including the protected fee reserve. */
export const QUANT_CAPITAL_XOR = '10';
/** Protected network-fee reserve inside the research capital, in XOR. */
export const QUANT_FEE_BUDGET_XOR = '2';
/** Order sizes tested per buy, in XOR. Larger orders move these pools too far. */
export const QUANT_AMOUNTS = ['2', '3'] as const;
/** Initial training share and number of expanding walk-forward folds. */
export const QUANT_TRAIN_PERCENT = 50;
export const QUANT_FOLDS = 4;
/** A market needs this median XOR depth (in XOR) before a 2 XOR order is worth testing. */
export const QUANT_MIN_MEDIAN_XOR_DEPTH = 20;
/** Maximum price impact a Quant review can approve, in percent. */
export const MAX_IMPACT_CEILING = 20;
/**
 * Training gates: enough activity and profit in most independent quarters. Drawdown is
 * penalised in the score rather than capped: buying deep dislocations is inherently
 * drawdown-tolerant, so the observed walk-forward drawdown is disclosed before deployment.
 */
export const QUANT_MIN_TRAIN_TRADES = 8;
/** Equal segments of each training window, independent of the number of test folds. */
export const QUANT_TRAIN_SEGMENTS = 4;
export const QUANT_MIN_POSITIVE_QUARTERS = 3;
/** Deployment gate on chained out-of-sample folds. */
export const QUANT_MIN_OOS_TRADES = 6;

const SCALE = 10n ** 36n;
const HUNDRED = 100n;
const MAX_ROWS = 20_000;
const HASH = /^0x[0-9a-f]{64}$/;
const U128_MAX = (1n << 128n) - 1n;
const DECIMAL = /^(0|[1-9]\d*)(\.\d{1,36})?$/;

export type QuantFamily = 'reversion' | 'guarded' | 'shock' | 'trend' | 'breakout';
export const QUANT_FAMILIES: readonly QuantFamily[] = ['reversion', 'guarded', 'shock', 'trend', 'breakout'];

/** One XOR-paired market reconstructed from exact archived reserves. */
export interface QuantMarket {
  asset: BotAsset;
  timestamps: number[];
  /** Exact pool reserves in base units, from the same finalized historical state. */
  xorReserves: bigint[];
  tokenReserves: bigint[];
  /** Token price in XOR at 36 decimal places, floored exactly like the archive history loader. */
  closeUnits: bigint[];
  /** Ranking-only floating-point closes; never used for a reported amount. */
  closes: Float64Array;
  /** Median XOR-side depth in whole XOR, used only for the liquidity gate. */
  medianXorDepth: number;
}

export interface QuantArchive {
  genesisHash: string;
  denominator: string;
  generatedAt: number;
  startAt: number;
  endAt: number;
  hours: number;
  xor: BotAsset;
  markets: QuantMarket[];
}

/** One rule candidate with an exact order size in the input token (XOR for the ready-made loop). */
export interface QuantCandidate {
  id: string;
  family: QuantFamily;
  amount: string;
  rules: StrategyRules;
  /** XOR-funded only. Open one position and return the whole lot to XOR on exit. */
  positionMode?: 'round-trip';
  /** Check sale proceeds against this purchase, even when earlier trades made money. */
  exitFloor?: 'lot-cost' | 'quote-target';
  /** The bid reference and sale target for a paper-only range strategy. */
  quotePolicy?: QuotePolicy;
}

/** Current chain costs applied to historical states. Strings keep exact decimal values. */
export interface QuantCosts {
  networkFeeXor: string;
  swapFeePercent: string;
  /** Charged as a full cost on every fill, matching the workspace's conservative research convention. */
  slippagePercent: string;
}

/** Exact replay can use a separate exit quote. Each omitted sell rate defaults to its buy rate. */
export interface QuantReplayCosts extends QuantCosts {
  sellNetworkFeeXor?: string;
  sellSwapFeePercent?: string;
}

/** Offline Smart scenario. Each override is keyed by the completed signal hour (UTC milliseconds). */
export interface QuantDecisionStress {
  /** No signal was processed, or the observation was already stale at signing. Neither spends a fee. */
  skip?: boolean;
  stale?: boolean;
  /** Force a submitted swap to fail and debit its network fee. */
  failed?: boolean;
  /** Fresh per-direction quotes, in XOR base units. The original sizing review stays frozen. */
  feeCodec?: bigint;
  sellFeeCodec?: bigint;
  /** Additional elapsed time from quote to chain inclusion. */
  inclusionMinutes?: 0 | 15 | 30 | 45 | 60;
  /** Equal-size, same-direction orders already visible on the refreshed quote. */
  preQuoteCompetitors?: number;
  /** Further equal-size orders included after signing and before our swap. */
  competitors?: number;
  /** Haircut against the inclusion pool. Breaching the signed minimum costs a network fee. */
  fillSlippageBps?: bigint;
}

/** Replay a live-style grant without changing its expiry when scoring only its first few days. */
export interface QuantProductionClock {
  grantHours: number;
  quoteMinute: 0 | 15 | 30 | 45;
  /** Optional recorded quarter-hour reserves. Hour boundaries always come from the main market. */
  pools?: ReadonlyMap<number, readonly [bigint, bigint]>;
  inclusionMinutes?: QuantDecisionStress['inclusionMinutes'];
  preQuoteCompetitors?: number;
  competitors?: number;
  byClose?: ReadonlyMap<number, QuantDecisionStress>;
}

/** Optional paper checks. A two-hour quote cannot reuse a proposal made before a fill. */
export interface QuantExecutionScenario {
  /** Mutually exclusive with the historical next-close and intrahour delay experiments. */
  production?: QuantProductionClock;
  lagHours?: 1 | 2;
  /** Offline Smart execution between hourly signals. Include all four pool observations per hour. */
  intrahour?: {
    delayMinutes: 15 | 30 | 45;
    pools: ReadonlyMap<number, readonly [bigint, bigint]>;
  };
  /** Integer percent, bounded by the global review limit. */
  impactLimit?: bigint;
  /** Stress liquidity only when selling. Prices and entry quotes are unchanged. */
  exitDepthPercent?: bigint;
  /** Offline sensitivity only. Keep admission and marks at the reviewed haircut, vary settled output. */
  fillSlippageBps?: bigint;
  /** For matched research, give older controls the same hard-limit marks without changing their orders. */
  conservativeMarks?: boolean;
}

export interface QuantFill {
  timestamp: number;
  /** Production replay only. The main timestamp is the receipt, not the quote. */
  decisionAt?: number;
  quotedAt?: number;
  side: 'buy' | 'sell';
  /** The bid that admitted this Smart purchase, without retrospectively picking a winner. */
  smartBid?: SmartBid;
  /** Natural decimal strings, derived from exact base units. */
  input: string;
  output: string;
  /** Network fee in XOR, paid from the protected reserve. */
  fee: string;
  /** Pool fee in XOR already deducted from the swap, excluding slippage. Absent on older fills. */
  swapFeeXor?: string;
  /** Decision close used for sizing, in input units per output token. */
  price: string;
  /** Realized change of this fill against its cost basis, for sells; buys report 0. */
  pnlPercent: string;
  /** Partial sales keep the cycle open until a later close fills the remainder. */
  partial?: true;
  /** All proceeds less the purchase and all network fees, reported once on a completed cycle. */
  roundTripNetXor?: string;
  impactPercent: string;
}

export interface QuantEquityPoint {
  /** Guarded paper inventory, including proceeds excluded by a hard limit. */
  liquidation?: ReturnType<typeof liquidationSnapshot>;
  timestamp: number;
  /** Portfolio value in the input token, including the estimated proceeds of liquidating inventory. */
  value: string;
  /** Exact token close in XOR at the same hour; present on chained walk-forward points. */
  price?: string;
}

/** Exact replay metrics. Percentages are decimal strings with two places. */
export interface QuantReplay {
  /** Production replay keeps charged failures outside successful trade and round-trip counts. */
  failedSwaps?: number;
  failedFeesXor?: string;
  failedFills?: QuantFailedFill[];
  missedCloses?: number;
  /** Stop at the first submitted order for which a receipt is still unobserved. */
  pendingSwap?: boolean;
  /** Paper quote checks declined before filling, without charging a fee. */
  skippedQuotes?: number;
  /** Initial minimum gross XOR output, before any holding-time or session adjustments. */
  saleMinimum?: string;
  /** Remaining XOR before any hypothetical sale of open inventory, including partial lots. */
  xorBalance?: string;
  returnPercent: string;
  drawdownPercent: string;
  trades: number;
  fills: QuantFill[];
  equity: QuantEquityPoint[];
  maxImpactPercent: string;
}

/** A submitted swap whose fee was paid but whose input stayed in the wallet. */
export interface QuantFailedFill {
  timestamp: number;
  decisionAt: number;
  quotedAt: number;
  side: 'buy' | 'sell';
  fee: string;
  reason: 'failed' | 'slippage';
}

/** Training counts before a test period. Each strategy is counted at its first failed check only. */
export interface QuantFoldRejections {
  tested: number;
  insufficientTrades: number;
  unprofitable: number;
  inconsistent: number;
}

export interface QuantFold {
  startAt: number;
  endAt: number;
  candidateId: string | null;
  family: QuantFamily | null;
  robust: number;
  /** Older study results have no breakdown. The three rejection counts plus robust equal tested. */
  rejections?: QuantFoldRejections;
  returnPercent: string;
  trades: number;
  /** Token price change over the same hours, from exact spot closes. */
  priceChangePercent: string;
}

/**
 * A trading episode starts with a buy while flat (after a sell or at the start) and ends
 * with the last fill before the next episode. Durations are whole hours between fills.
 */
export interface QuantCadence {
  episodes: number;
  /** Blind days per episode; null when no episode occurred. */
  daysPerEpisode: number | null;
  holdHours: { min: number; max: number } | null;
  lastEntryAt: number | null;
}

/** Summarise trading episodes from chronological fills over a span of blind days. */
export function quantCadence(
  fills: readonly Pick<QuantFill, 'side' | 'timestamp'>[],
  startAt: number,
  endAt: number
): QuantCadence {
  const episodes: { start: number; end: number }[] = [];
  let previous: QuantFill['side'] = 'sell';
  for (const fill of fills) {
    if (fill.side === 'buy' && previous === 'sell') episodes.push({ start: fill.timestamp, end: fill.timestamp });
    else if (episodes.length) episodes[episodes.length - 1].end = fill.timestamp;
    previous = fill.side;
  }
  const days = Math.max(0, endAt - startAt) / 86_400_000;
  const holds = episodes.map((episode) => Math.round((episode.end - episode.start) / 3_600_000));
  return {
    episodes: episodes.length,
    daysPerEpisode: episodes.length ? Math.round((days / episodes.length) * 10) / 10 : null,
    holdHours: holds.length ? { min: Math.min(...holds), max: Math.max(...holds) } : null,
    lastEntryAt: episodes.length ? episodes[episodes.length - 1].start : null,
  };
}

export interface QuantMarketResult {
  asset: BotAsset;
  status: 'deploy' | 'watch' | 'thin';
  medianXorDepth: number;
  folds: QuantFold[];
  /** Chained exact out-of-sample performance across every fold. */
  walkForward: {
    startAt: number;
    endAt: number;
    returnPercent: string;
    drawdownPercent: string;
    trades: number;
    priceChangePercent: string;
    equity: QuantEquityPoint[];
    fills: QuantFill[];
    /** How often the strategy traded and how long positions stayed open, from the blind folds. */
    cadence: QuantCadence;
  } | null;
  /** Latest selection over all hours; deployable only when status is `deploy`. */
  final: {
    candidate: QuantCandidate;
    robust: number;
    train: Omit<QuantReplay, 'fills' | 'equity'>;
  } | null;
}

/**
 * One tested strategy for the strategy map, from fixed-parameter simulations of each half of
 * the archive. Values are Tier 1 estimates in percent, rounded to 0.01, used only to position
 * marks; every number shown as text comes from an exact replay.
 */
export interface QuantAtlasEntry {
  /** Candidate id within its market. */
  id: string;
  family: QuantFamily;
  amount: string;
  /** Result with the same rules over the first and second half. */
  first: number;
  second: number;
  /** Largest fall from a peak in either half. */
  drop: number;
  /** Share of hours spent holding the token, over both halves. */
  holding: number;
  trades: number;
  /** Passed every training check at the final selection. */
  robust: boolean;
  /** The final selection, used by a ready-made bot when the market is live-ready. */
  selected: boolean;
}

export interface QuantAtlasMarket {
  market: string;
  /** First hour of the second half; the first half ends one hour earlier. */
  splitAt: number;
  entries: QuantAtlasEntry[];
}

export interface QuantLoopResult {
  version: 1;
  testedAt: number;
  archive: Pick<QuantArchive, 'genesisHash' | 'denominator' | 'generatedAt' | 'startAt' | 'endAt' | 'hours'>;
  costs: QuantCosts;
  counts: {
    candidates: number;
    markets: number;
    backtests: number;
    killed: number;
    robust: number;
    deployable: number;
  };
  markets: QuantMarketResult[];
  /** Exact per-family totals across every simulated market at the final selection. */
  families: { family: QuantFamily; tested: number; robust: number }[];
  /** Every candidate per simulated market, for the strategy map; absent in older results. */
  atlas?: QuantAtlasMarket[];
}

export type QuantPhase = 'data' | 'generate' | 'backtest' | 'robustness' | 'walkforward' | 'verify' | 'done';

export interface QuantProgress {
  phase: QuantPhase;
  market: string;
  fold: number;
  folds: number;
  backtests: number;
  killed: number;
  robust: number;
  candidates: number;
  /** Completed selection steps out of the total, for real progress display. */
  completed: number;
  total: number;
}

export interface QuantLoopOptions {
  now?: number;
  signal?: AbortSignal;
  onProgress?: (progress: QuantProgress) => void;
  /** Lets a main-thread fallback paint between markets; workers may omit it. */
  yieldControl?: () => Promise<void>;
}

/* ------------------------------------------------------------------------------------------------
 * Exact decimal helpers
 * ---------------------------------------------------------------------------------------------- */

const pow10 = (exponent: number) => 10n ** BigInt(exponent);

/** Parse a nonnegative decimal into units at `decimals` places, rejecting extra precision. */
function units(value: string, decimals: number): bigint {
  if (typeof value !== 'string' || value.length > 100 || !DECIMAL.test(value)) throw new Error('bots.errors.amount');
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > decimals) throw new Error('bots.errors.amount');
  return BigInt(whole) * pow10(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0');
}

/** Render base units as a natural decimal string without trailing zeros. */
function natural(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = decimals ? digits.slice(-decimals).replace(/0+$/, '') : '';
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** Format numerator/denominator as a percentage with two decimals, truncated toward zero. */
export function percentOf(numerator: bigint, denominator: bigint, roundUp = false): string {
  if (denominator <= 0n) throw new Error('bots.errors.history');
  const scaled = numerator * HUNDRED * 100n;
  let hundredths = scaled / denominator;
  if (roundUp && scaled % denominator !== 0n && scaled > 0n) hundredths += 1n;
  const negative = hundredths < 0n;
  const magnitude = negative ? -hundredths : hundredths;
  const text = `${magnitude / 100n}.${(magnitude % 100n).toString().padStart(2, '0')}`;
  return negative && magnitude !== 0n ? `-${text}` : text;
}

/** Parse a percentage string such as "0.6" into a rational with a power-of-ten denominator. */
function percentRational(value: string): { numerator: bigint; denominator: bigint } {
  const fraction = value.split('.')[1] ?? '';
  const denominator = pow10(fraction.length) * HUNDRED;
  const numerator = units(value, fraction.length);
  if (numerator >= denominator) throw new Error('bots.errors.policy');
  return { numerator, denominator };
}

/* ------------------------------------------------------------------------------------------------
 * Archive parsing
 * ---------------------------------------------------------------------------------------------- */

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
};

function reserve(value: unknown): bigint {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,38})$/.test(value)) throw new Error('bots.errors.history');
  const parsed = BigInt(value);
  if (parsed > U128_MAX) throw new Error('bots.errors.history');
  return parsed;
}

/**
 * Validate the hourly archive and rebuild every XOR-paired market. Rows must be hourly,
 * ascending and share one denominator; a market is kept only when its pool exists in
 * every row, so simulated bars never bridge a gap.
 */
export function parseQuantArchive(value: unknown): QuantArchive {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    value.kind !== 'sora-pool-reserves-hourly' ||
    typeof value.genesisHash !== 'string' ||
    !HASH.test(value.genesisHash) ||
    typeof value.baseAsset !== 'string' ||
    !Array.isArray(value.assets) ||
    !Array.isArray(value.rows) ||
    value.rows.length < 2 ||
    value.rows.length > MAX_ROWS ||
    !Number.isSafeInteger(value.generatedAt)
  )
    throw new Error('bots.errors.history');
  const base = value.baseAsset;
  const rows = value.rows as unknown[];
  const first = rows[0];
  if (!isRecord(first) || !isRecord(first.metadata) || typeof first.denominator !== 'string')
    throw new Error('bots.errors.history');
  const denominator = first.denominator;
  if (!/^[1-9]\d{0,119}$/.test(denominator)) throw new Error('bots.errors.history');
  const baseMeta = first.metadata[base];
  if (!isRecord(baseMeta) || baseMeta.symbol !== 'XOR' || baseMeta.decimals !== 18)
    throw new Error('bots.errors.history');
  const xor: BotAsset = { address: base, symbol: 'XOR', decimals: 18 };
  const candidates = (value.assets as unknown[])
    .filter(
      (asset): asset is { address: string; symbol: string } => isRecord(asset) && typeof asset.address === 'string'
    )
    .filter((asset) => asset.address !== base);
  const timestamps: number[] = [];
  const series = new Map<string, { asset: BotAsset; xor: bigint[]; token: bigint[] } | null>();
  let previous = -1;
  for (const row of rows) {
    if (
      !isRecord(row) ||
      !Number.isSafeInteger(row.timestamp) ||
      (row.timestamp as number) <= previous ||
      ((previous >= 0 && (row.timestamp as number) - previous !== 3_600_000) as boolean) ||
      row.denominator !== denominator ||
      !isRecord(row.pools) ||
      !isRecord(row.metadata)
    )
      throw new Error('bots.errors.history');
    previous = row.timestamp as number;
    timestamps.push(previous);
    for (const asset of candidates) {
      const entry = series.get(asset.address);
      if (entry === null) continue;
      const pool = row.pools[asset.address];
      const metadata = row.metadata[asset.address];
      if (
        !Array.isArray(pool) ||
        pool.length !== 2 ||
        !isRecord(metadata) ||
        typeof metadata.symbol !== 'string' ||
        !Number.isInteger(metadata.decimals) ||
        (metadata.decimals as number) < 0 ||
        (metadata.decimals as number) > 36
      ) {
        series.set(asset.address, null);
        continue;
      }
      const x = reserve(pool[0]);
      const t = reserve(pool[1]);
      if (x === 0n || t === 0n) {
        series.set(asset.address, null);
        continue;
      }
      const current = entry ?? {
        asset: { address: asset.address, symbol: metadata.symbol, decimals: metadata.decimals as number },
        xor: [],
        token: [],
      };
      if (current.asset.symbol !== metadata.symbol || current.asset.decimals !== metadata.decimals)
        throw new Error('bots.errors.history');
      current.xor.push(x);
      current.token.push(t);
      series.set(asset.address, current);
    }
  }
  const markets: QuantMarket[] = [];
  for (const entry of series.values()) {
    if (!entry || entry.xor.length !== timestamps.length) continue;
    const exponent = 36 + entry.asset.decimals - xor.decimals;
    if (exponent < 0) continue;
    const scale = pow10(exponent);
    const closeUnits = entry.xor.map((x, index) => (x * scale) / entry.token[index]);
    if (closeUnits.some((close) => close <= 0n)) continue;
    const depth = entry.xor.map((x) => Number(x / pow10(xor.decimals - 2)) / 100).sort((a, b) => a - b);
    markets.push({
      asset: entry.asset,
      timestamps,
      xorReserves: entry.xor,
      tokenReserves: entry.token,
      closeUnits,
      closes: Float64Array.from(closeUnits, (close) => Number(close / 10n ** 18n) / 1e18),
      medianXorDepth: depth[Math.floor(depth.length / 2)],
    });
  }
  return {
    genesisHash: value.genesisHash,
    denominator,
    generatedAt: value.generatedAt as number,
    startAt: timestamps[0],
    endAt: timestamps[timestamps.length - 1],
    hours: timestamps.length,
    xor,
    markets,
  };
}

/* ------------------------------------------------------------------------------------------------
 * Candidate generation
 * ---------------------------------------------------------------------------------------------- */

type Leaf = StrategyRules['entry']['conditions'][number];

const deviation = (window: number, direction: 'above' | 'below', threshold: number): Leaf => ({
  kind: 'deviation',
  window,
  direction,
  threshold: String(threshold),
});
const momentum = (window: number, direction: 'above' | 'below', threshold: number): Leaf => ({
  kind: 'momentum',
  window,
  direction,
  threshold: String(threshold),
});
const breakout = (window: number, direction: 'above' | 'below'): Leaf => ({ kind: 'breakout', window, direction });
const rules = (entry: Leaf[], exit: Leaf[]): StrategyRules => ({
  version: 1,
  entry: { operator: 'all', conditions: entry },
  exit: { operator: 'all', conditions: exit },
});

/**
 * Deterministic candidate grid. Reversion families buy deep dislocations and sell the
 * recovery; trend and breakout families are challengers that must beat the same costs.
 */
export function generateQuantCandidates(): QuantCandidate[] {
  const list: QuantCandidate[] = [];
  const add = (family: QuantFamily, key: string, rule: StrategyRules) => {
    for (const amount of QUANT_AMOUNTS) list.push({ id: `${family}:${key}:${amount}`, family, amount, rules: rule });
  };
  for (const window of [24, 48, 96, 168])
    for (const depth of [15, 20, 25, 30, 40])
      for (const recovery of [-5, 0, 5, 10]) {
        const exit = [deviation(window, 'above', recovery)];
        add('reversion', `${window}/${depth}/${recovery}`, rules([deviation(window, 'below', -depth)], exit));
        for (const guard of [-15, -30])
          add(
            'guarded',
            `${window}/${depth}/${recovery}/${guard}`,
            rules([deviation(window, 'below', -depth), momentum(168, 'above', guard)], exit)
          );
      }
  for (const lookback of [2, 3, 6])
    for (const drop of [12, 18, 25, 35])
      for (const window of [24, 48])
        for (const recovery of [-5, 0, 5])
          add(
            'shock',
            `${lookback}/${drop}/${window}/${recovery}`,
            rules([momentum(lookback, 'below', -drop)], [deviation(window, 'above', recovery)])
          );
  for (const window of [24, 48, 96, 168])
    for (const lead of [2, 5, 10, 20])
      add('trend', `${window}/${lead}`, rules([deviation(window, 'above', lead)], [deviation(window, 'below', 0)]));
  for (const window of [24, 48, 96, 168])
    for (const exitWindow of [24, 48])
      add('breakout', `${window}/${exitWindow}`, rules([breakout(window, 'above')], [breakout(exitWindow, 'below')]));
  return list;
}

/**
 * Leaf kinds the loop can screen and replay exactly. `mad` needs nested rolling medians and
 * is left to the rule engine; every other live condition is supported.
 */
export const QUANT_LEAF_KINDS: readonly Leaf['kind'][] = [
  'deviation',
  'trend',
  'momentum',
  'breakout',
  'rsi',
  'efficiency',
  'drawdown',
  'return-quantile',
  'restoring',
];

/* ------------------------------------------------------------------------------------------------
 * Shared helpers
 * ---------------------------------------------------------------------------------------------- */

/** Insert into an insertion-ordered map, evicting the oldest entry once `limit` is reached. */
function remember<V>(map: Map<string, V>, key: string, value: V, limit: number): V {
  if (map.size >= limit && !map.has(key)) map.delete(map.keys().next().value as string);
  map.set(key, value);
  return value;
}

function leafKey(leaf: Leaf): string {
  return JSON.stringify(leaf);
}

/** Combine leaf pass arrays like the rule engine: exit wins, any unready leaf blocks both sides. */
function combineSignals(rules: StrategyRules, entry: Int8Array[], exit: Int8Array[], length: number): Int8Array {
  const entryAny = rules.entry.operator === 'any';
  const exitAny = rules.exit?.operator === 'any';
  const out = new Int8Array(length);
  for (let i = 0; i < length; i++) {
    let ready = true;
    let entryPass = !entryAny;
    let exitPass = exit.length > 0 && !exitAny;
    for (const leaf of entry) {
      if (leaf[i] < 0) ready = false;
      else if (entryAny) entryPass ||= leaf[i] === 1;
      else if (leaf[i] === 0) entryPass = false;
    }
    for (const leaf of exit) {
      if (leaf[i] < 0) ready = false;
      else if (exitAny) exitPass ||= leaf[i] === 1;
      else if (leaf[i] === 0) exitPass = false;
    }
    out[i] = !ready ? -1 : exitPass ? 2 : entryPass ? 1 : 0;
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * Tier 1: ranking-only screening
 * ---------------------------------------------------------------------------------------------- */

/**
 * Ranking-only values of one indicator for every bar (NaN while it is not ready). Leaves that
 * compare against the data rather than a fixed threshold (trend, breakout, return quantile)
 * carry that per-bar bound too. One series serves every threshold of the same indicator.
 */
export interface QuantScreenSeries {
  value: Float64Array;
  bound?: Float64Array;
}

/**
 * Per-market Tier 1 memo: indicator series, leaf pass arrays (-1 not ready, 0 failed,
 * 1 passed) and combined signals. Interactive callers explore many thresholds, so each map
 * is bounded; eviction only costs recomputation and never changes a result.
 */
export interface QuantScreenCache {
  /** The market the memo belongs to; handing it another market clears it first. */
  market: QuantMarket | null;
  series: Map<string, QuantScreenSeries>;
  leaves: Map<string, Int8Array>;
  signals: Map<string, Int8Array>;
}

const SCREEN_SERIES_LIMIT = 256;
const SCREEN_LEAF_LIMIT = 2_048;

/** Create an empty Tier 1 memo for one market. */
export function createQuantScreenCache(): QuantScreenCache {
  return { market: null, series: new Map(), leaves: new Map(), signals: new Map() };
}

/** Bind a memo to one market so values computed for another market can never leak into it. */
function bindScreenCache(cache: QuantScreenCache, market: QuantMarket): void {
  if (cache.market === market) return;
  cache.series.clear();
  cache.leaves.clear();
  cache.signals.clear();
  cache.market = market;
}

/** Type-7 quantile of ascending values with the rule engine's integer rank and weight. */
function screenQuantile(sorted: Float64Array, percentile: number): number {
  const scaled = (sorted.length - 1) * percentile;
  const lower = Math.floor(scaled / 100);
  const weight = scaled % 100;
  return weight === 0 ? sorted[lower] : (sorted[lower] * (100 - weight) + sorted[lower + 1] * weight) / 100;
}

/**
 * Compute one indicator for every bar with the rule engine's definitions, in Float64. The
 * deviation, momentum and breakout expressions are unchanged from the original screen, so
 * the ready-made selection ranks candidates exactly as before.
 */
export function screenQuantSeries(market: QuantMarket, leaf: Leaf, cache: QuantScreenCache): QuantScreenSeries {
  bindScreenCache(cache, market);
  const window = leaf.window;
  const key =
    leaf.kind === 'return-quantile'
      ? `${leaf.kind}:${window}:${leaf.percentile}`
      : leaf.kind === 'breakout'
        ? `${leaf.kind}:${window}:${leaf.direction}`
        : `${leaf.kind}:${window}`;
  const cached = cache.series.get(key);
  if (cached) return cached;
  const p = market.closes;
  const n = p.length;
  const value = new Float64Array(n).fill(NaN);
  let bound: Float64Array | undefined;
  if (leaf.kind === 'deviation' || leaf.kind === 'trend') {
    // Trend compares close × window with the window sum, exactly like the engine's mean test.
    if (leaf.kind === 'trend') bound = new Float64Array(n).fill(NaN);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += p[i];
      if (i >= window) sum -= p[i - window];
      if (i < window - 1) continue;
      if (bound) {
        value[i] = p[i] * window;
        bound[i] = sum;
      } else value[i] = ((p[i] * window - sum) * 100) / sum;
    }
  } else if (leaf.kind === 'momentum') {
    for (let i = window; i < n; i++) value[i] = ((p[i] - p[i - window]) * 100) / p[i - window];
  } else if (leaf.kind === 'breakout') {
    bound = new Float64Array(n).fill(NaN);
    const below = leaf.direction === 'below';
    for (let i = window; i < n; i++) {
      let extreme = p[i - window];
      for (let j = i - window + 1; j < i; j++) extreme = below ? Math.min(extreme, p[j]) : Math.max(extreme, p[j]);
      value[i] = p[i];
      bound[i] = extreme;
    }
  } else if (leaf.kind === 'rsi' || leaf.kind === 'efficiency') {
    // Recomputed per bar rather than rolled, so flat stretches stay exactly flat.
    for (let i = window; i < n; i++) {
      let gains = 0;
      let losses = 0;
      for (let j = i - window + 1; j <= i; j++) {
        const change = p[j] - p[j - 1];
        if (change > 0) gains += change;
        else losses -= change;
      }
      const distance = gains + losses;
      if (distance === 0) value[i] = leaf.kind === 'rsi' ? 50 : 0;
      else value[i] = ((leaf.kind === 'rsi' ? gains : Math.abs(p[i] - p[i - window])) * 100) / distance;
    }
  } else if (leaf.kind === 'drawdown') {
    for (let i = window - 1; i < n; i++) {
      let peak = p[i - window + 1];
      for (let j = i - window + 2; j <= i; j++) if (p[j] > peak) peak = p[j];
      value[i] = ((p[i] - peak) * 100) / peak;
    }
  } else if (leaf.kind === 'return-quantile') {
    bound = new Float64Array(n).fill(NaN);
    const returns = new Float64Array(window);
    for (let i = window + 1; i < n; i++) {
      // The previous `window` hourly returns; the current return is compared, never included.
      for (let k = 0; k < window; k++) {
        const j = i - window + k;
        returns[k] = ((p[j] - p[j - 1]) * 100) / p[j - 1];
      }
      returns.sort();
      value[i] = ((p[i] - p[i - 1]) * 100) / p[i - 1];
      bound[i] = screenQuantile(returns, leaf.percentile);
    }
  } else if (leaf.kind === 'restoring') {
    for (let i = window + 1; i < n; i++) {
      // Regress each prior close's next change on that close: x = p[k], y = p[k + 1] - p[k].
      let low = Infinity;
      let high = -Infinity;
      let meanX = 0;
      let meanY = 0;
      for (let k = i - window - 1; k <= i - 2; k++) {
        low = Math.min(low, p[k]);
        high = Math.max(high, p[k]);
        meanX += p[k];
        meanY += p[k + 1] - p[k];
      }
      // A flat window has no variance; the engine reports it as not ready.
      if (low === high) continue;
      meanX /= window;
      meanY /= window;
      let covariance = 0;
      let variance = 0;
      for (let k = i - window - 1; k <= i - 2; k++) {
        const dx = p[k] - meanX;
        covariance += dx * (p[k + 1] - p[k] - meanY);
        variance += dx * dx;
      }
      value[i] = (-100 * covariance) / variance;
    }
  } else throw new Error('bots.errors.strategy');
  return remember(cache.series, key, bound ? { value, bound } : { value }, SCREEN_SERIES_LIMIT);
}

/** Leaf pass array for every bar in Float64: -1 not ready, 0 failed, 1 passed. */
function screenLeaf(market: QuantMarket, leaf: Leaf, cache: QuantScreenCache): Int8Array {
  const key = leafKey(leaf);
  const cached = cache.leaves.get(key);
  if (cached) return cached;
  const series = screenQuantSeries(market, leaf, cache);
  const below = leaf.direction === 'below';
  const threshold = 'threshold' in leaf ? Number(leaf.threshold) : 0;
  const out = new Int8Array(series.value.length).fill(-1);
  for (let i = 0; i < out.length; i++) {
    const value = series.value[i];
    const bound = series.bound ? series.bound[i] : threshold;
    if (Number.isNaN(value) || Number.isNaN(bound)) continue;
    out[i] = (below ? value < bound : value > bound) ? 1 : 0;
  }
  return remember(cache.leaves, key, out, SCREEN_LEAF_LIMIT);
}

/** Ranking-only signal per bar: 1 buy, 2 sell, 0 hold, -1 warm-up. */
export function screenQuantSignals(market: QuantMarket, candidate: QuantCandidate, cache: QuantScreenCache): Int8Array {
  bindScreenCache(cache, market);
  const key = JSON.stringify(candidate.rules);
  const cached = cache.signals.get(key);
  if (cached) return cached;
  const entry = candidate.rules.entry.conditions.map((leaf) => screenLeaf(market, leaf, cache));
  const exit = (candidate.rules.exit?.conditions ?? []).map((leaf) => screenLeaf(market, leaf, cache));
  return remember(
    cache.signals,
    key,
    combineSignals(candidate.rules, entry, exit, market.closes.length),
    SCREEN_LEAF_LIMIT
  );
}

/** Ranking-only costs as plain numbers; they never produce a displayed amount. */
export interface QuantScreenCosts {
  /** Keep exact rates for the same entry check in the Studio chart and the ledger. */
  rates: QuantCosts;
  fee: number;
  swap: number;
  slippage: number;
  capital: number;
  budget: number;
}

/** Ranking-only screen result: fractional return and drawdown, fills, and share of hours holding. */
export interface QuantScreenResult {
  ret: number;
  trades: number;
  mdd: number;
  holding: number;
}

/**
 * Optional drawing trace of a screen: the bars where buys and sells filled and the marked
 * value per bar from `from`. It positions chart marks while an exact replay is pending.
 */
export interface QuantScreenTrace {
  buys: number[];
  sells: number[];
  value: Float64Array;
}

/**
 * Optional running state for chaining consecutive screens that each restart from the research
 * capital: the compounded multiplier so far (1 at the start) and the chained peak and fall.
 */
export interface QuantScreenChain {
  multiplier: number;
  peak: number;
  mdd: number;
}

/** Plain-number view of chain costs for Tier 1 ranking. */
export function quantScreenCosts(costs: QuantCosts): QuantScreenCosts {
  return {
    rates: costs,
    fee: Number(costs.networkFeeXor),
    swap: Number(costs.swapFeePercent) / 100,
    slippage: Number(costs.slippagePercent) / 100,
    capital: Number(QUANT_CAPITAL_XOR),
    budget: Number(QUANT_FEE_BUDGET_XOR),
  };
}

/** Ranking-only pool depths per bar, converted from exact reserves once per market. */
const screenDepths = new WeakMap<QuantMarket, { xor: Float64Array; token: Float64Array }>();
function depthsOf(market: QuantMarket): { xor: Float64Array; token: Float64Array } {
  let depths = screenDepths.get(market);
  if (!depths) {
    const scale = 10 ** market.asset.decimals;
    depths = {
      xor: Float64Array.from(market.xorReserves, (value) => Number(value) / 1e18),
      token: Float64Array.from(market.tokenReserves, (value) => Number(value) / scale),
    };
    screenDepths.set(market, depths);
  }
  return depths;
}

/** Ranking-only replay with the engine's fill semantics; returns approximate metrics. */
export function screenQuantReplay(
  market: QuantMarket,
  signals: Int8Array,
  amount: number,
  from: number,
  to: number,
  costs: QuantScreenCosts,
  trace?: QuantScreenTrace,
  chained?: QuantScreenChain,
  candidate?: QuantCandidate
): QuantScreenResult {
  // A one-unit difference can change every subsequent quote. Use the same integer
  // ledger for these previews, converting only the chart coordinates.
  if (candidate?.exitFloor === 'quote-target') {
    const screen: QuantScreenResult = { ret: 0, trades: 0, mdd: 0, holding: 0 };
    runQuantLedger(market, candidate, from, to, costs.rates, exactState(market).prefix, {
      screen,
      trace,
      chained,
    });
    return screen;
  }
  const single = candidate?.positionMode === 'round-trip';
  const canEnter = single ? roundTripCheck(market, candidate, exactCosts(costs.rates)) : null;
  const p = market.closes;
  const depths = depthsOf(market);
  const keep = (1 - costs.swap) * (1 - costs.slippage);
  let xor = costs.capital;
  let tokens = 0;
  let fees = 0;
  let trades = 0;
  let peak = xor;
  let mdd = 0;
  let pending = 0;
  let decision = 0;
  let held = 0;
  for (let i = from; i < to; i++) {
    if (pending && fees + costs.fee <= costs.budget + 1e-12) {
      const x = depths.xor[i];
      const t = depths.token[i];
      if (
        pending === 1 &&
        (!single || (tokens === 0 && fees + 2 * costs.fee <= costs.budget + 1e-12)) &&
        xor - (costs.budget - fees) >= amount - 1e-12
      ) {
        const net = amount * (1 - costs.swap);
        tokens += ((net * t) / (x + net)) * (1 - costs.slippage);
        xor -= amount + costs.fee;
        fees += costs.fee;
        trades++;
        trace?.buys.push(i);
      } else if (pending === 2 && tokens > 0) {
        const lot = single ? tokens : Math.min(amount / decision, tokens);
        xor += ((lot * x) / (t + lot)) * keep - costs.fee;
        tokens -= lot;
        fees += costs.fee;
        trades++;
        trace?.sells.push(i);
      }
    }
    pending = 0;
    // Liquidation mark: thin pools cannot absorb an inventory at its spot value.
    let value = xor;
    if (tokens > 0) {
      held++;
      const x = depths.xor[i];
      const t = depths.token[i];
      value += Math.max(0, ((tokens * x) / (t + tokens)) * keep - costs.fee);
    }
    if (trace) trace.value[i - from] = value;
    if (chained) track(chained, (chained.multiplier * value) / costs.capital);
    if (value > peak) peak = value;
    else if (peak > 0 && 1 - value / peak > mdd) mdd = 1 - value / peak;
    if (i === to - 1 || signals[i] <= 0) continue;
    if (signals[i] === 1 && canEnter && (tokens || !canEnter(i))) continue;
    // Chart estimates only. The exact ledger compares integer proceeds with this lot's actual outlay.
    if (signals[i] === 2 && candidate?.exitFloor === 'lot-cost' && value - xor < amount + costs.fee) continue;
    pending = signals[i];
    decision = p[i];
  }
  if (tokens > 0 && to > 0) {
    const x = depths.xor[to - 1];
    const t = depths.token[to - 1];
    xor += ((tokens * x) / (t + tokens)) * keep - costs.fee;
  }
  if (chained) {
    // The liquidated close of a period is part of the chained curve, as in the exact chain.
    chained.multiplier *= xor / costs.capital;
    track(chained, chained.multiplier);
  }
  return { ret: xor / costs.capital - 1, trades, mdd, holding: to > from ? held / (to - from) : 0 };
}

/** Update a chained peak and largest fall with one relative value. */
function track(chained: QuantScreenChain, value: number): void {
  if (value > chained.peak) chained.peak = value;
  else if (chained.peak > 0 && 1 - value / chained.peak > chained.mdd) chained.mdd = 1 - value / chained.peak;
}

interface Selection {
  candidate: QuantCandidate | null;
  robust: number;
  rejections: QuantFoldRejections;
  robustIds: Set<string>;
  /** Ranking-only training return per candidate, used for visual ordering. */
  scores: Map<string, number>;
  killed: number;
  backtests: number;
}

/** Select the most robust candidate using only hours before `cutoff`. */
function select(
  market: QuantMarket,
  candidates: QuantCandidate[],
  cutoff: number,
  costs: QuantScreenCosts,
  cache: QuantScreenCache
): Selection {
  const quarter = Math.floor(cutoff / QUANT_TRAIN_SEGMENTS);
  let best: { candidate: QuantCandidate; score: number } | null = null;
  let backtests = 0;
  const robustIds = new Set<string>();
  const rejections = { tested: candidates.length, insufficientTrades: 0, unprofitable: 0, inconsistent: 0 };
  const scores = new Map<string, number>();
  for (const candidate of candidates) {
    const signals = screenQuantSignals(market, candidate, cache);
    const amount = Number(candidate.amount);
    const full = screenQuantReplay(market, signals, amount, 0, cutoff, costs);
    backtests++;
    scores.set(candidate.id, full.ret);
    if (full.trades < QUANT_MIN_TRAIN_TRADES) {
      rejections.insufficientTrades++;
      continue;
    }
    if (full.ret <= 0) {
      rejections.unprofitable++;
      continue;
    }
    let positive = 0;
    let worst = Infinity;
    for (let part = 0; part < QUANT_TRAIN_SEGMENTS; part++) {
      const result = screenQuantReplay(market, signals, amount, part * quarter, (part + 1) * quarter, costs);
      backtests++;
      if (result.ret > 0) positive++;
      worst = Math.min(worst, result.ret);
    }
    if (positive < QUANT_MIN_POSITIVE_QUARTERS) {
      rejections.inconsistent++;
      continue;
    }
    robustIds.add(candidate.id);
    const score = full.ret - 0.5 * full.mdd + worst;
    if (!best || score > best.score) best = { candidate, score };
  }
  return {
    candidate: best?.candidate ?? null,
    robust: robustIds.size,
    rejections,
    robustIds,
    scores,
    killed: candidates.length - robustIds.size,
    backtests,
  };
}

/* ------------------------------------------------------------------------------------------------
 * Tier 2: exact replay
 * ---------------------------------------------------------------------------------------------- */

interface ExactCosts {
  feeCodec: bigint;
  sellFeeCodec: bigint;
  swap: { numerator: bigint; denominator: bigint };
  sellSwap: { numerator: bigint; denominator: bigint };
  slippage: { numerator: bigint; denominator: bigint };
}

function exactCosts(costs: QuantReplayCosts): ExactCosts {
  const feeCodec = units(costs.networkFeeXor, 18);
  const swap = percentRational(costs.swapFeePercent);
  return {
    feeCodec,
    sellFeeCodec: costs.sellNetworkFeeXor === undefined ? feeCodec : units(costs.sellNetworkFeeXor, 18),
    swap,
    sellSwap: costs.sellSwapFeePercent === undefined ? swap : percentRational(costs.sellSwapFeePercent),
    slippage: percentRational(costs.slippagePercent),
  };
}

/**
 * Exact per-market memo. Pass a new market object when its price history changes.
 * Entries live as long as the immutable market and all per-market caches are bounded.
 */
interface ExactState {
  prefix: bigint[];
  leaves: Map<string, Int8Array>;
  signals: Map<string, Int8Array>;
  references: Map<string, QuoteReference[]>;
  rejections?: { signals: Int8Array; key: string; hours: RejectedQuote[] };
}

/** Last opening calculation for a frozen price reference. Never cache a pool quote or a fill. */
interface OpeningBid {
  reference: QuoteReference;
  maximum: bigint;
  costs: ExactCosts;
  amount: bigint;
  bid?: {
    remainingMs: number;
    decimals: number;
    fee: bigint;
    result: ReturnType<typeof smartEntryQuote>;
  };
}

const openingBids = new WeakMap<QuoteReference, OpeningBid>();

/** Repeated stress paths can share the same opening budget before their first receipt. */
function openingBid(
  price: QuoteReference,
  budget: NonNullable<QuoteReference['budget']>,
  maximum: bigint,
  costs: ExactCosts
): OpeningBid {
  const last = openingBids.get(price);
  const prior = last?.reference.budget;
  if (
    last &&
    prior &&
    last.maximum === maximum &&
    last.costs.feeCodec === costs.feeCodec &&
    last.costs.sellFeeCodec === costs.sellFeeCodec &&
    last.costs.slippage.numerator === costs.slippage.numerator &&
    last.costs.slippage.denominator === costs.slippage.denominator &&
    prior.cash === budget.cash &&
    prior.peak === budget.peak &&
    prior.costBps === budget.costBps &&
    prior.limitBps === budget.limitBps &&
    prior.impactBps === budget.impactBps
  )
    return last;
  const reference = { ...price, budget };
  const amount = superSmartOrder(maximum, reference, undefined, costs.feeCodec + costs.sellFeeCodec, costs.feeCodec);
  const opening = { reference, amount, maximum, costs };
  openingBids.set(price, opening);
  return opening;
}

/** Only the bid floor is deterministic. Reprice the actual reserves and verify every limit on every path. */
function openingFloor(opening: OpeningBid, remainingMs: number, decimals: number, fee: bigint) {
  const { bid, reference, amount, maximum, costs } = opening;
  if (bid && bid.remainingMs === remainingMs && bid.decimals === decimals && bid.fee === fee) return bid.result;
  const result = smartEntryQuote(
    reference,
    remainingMs,
    decimals,
    amount,
    fee,
    costs.sellFeeCodec,
    undefined,
    costs.slippage,
    maximum
  );
  opening.bid = { remainingMs, decimals, fee, result };
  return result;
}

/** One unchanged whole-lot position at a rejected historical quote. No fills or balances are restored. */
interface RejectedQuote {
  band: number;
  close: number;
  xor: bigint;
  tokens: bigint;
  fees: bigint;
  trades: number;
  basis: bigint;
  openedAt: number;
  x: bigint;
  t: bigint;
  proceeds: bigint;
}

/**
 * Overlapping starts often see the very same unsuccessful bid or sale for days.
 * Keep just the most recent rejection per close for one fixed replay configuration.
 * Only these historical Dynamic versions have whole-lot, next-hour execution with
 * no running peak, partial receipts, stress, or production clock in their decisions.
 */
function historicalRejections(
  state: ExactState,
  signals: Int8Array,
  policy: QuotePolicy | undefined,
  maximum: bigint,
  decimals: number,
  costs: ExactCosts
): RejectedQuote[] | undefined {
  if (
    policy !== 'super-smart-flex' &&
    policy !== 'super-smart-adaptive' &&
    policy !== 'super-smart-shield' &&
    policy !== 'super-smart-edge' &&
    policy !== 'super-smart-pulse'
  )
    return;
  const { feeCodec, sellFeeCodec, swap, sellSwap, slippage } = costs;
  const key = [
    policy,
    maximum,
    decimals,
    feeCodec,
    sellFeeCodec,
    swap.numerator,
    swap.denominator,
    sellSwap.numerator,
    sellSwap.denominator,
    slippage.numerator,
    slippage.denominator,
  ].join('/');
  if (state.rejections?.signals !== signals || state.rejections.key !== key)
    state.rejections = { signals, key, hours: [] };
  return state.rejections.hours;
}

const HOUR_MS = 3_600_000;
const BID_CUTOFFS = [6, 12, 24, 26, 48, 54, 72, 96, 120, 126, 144].map((hours) => hours * HOUR_MS);
const SALE_CUTOFFS = [2, 6, 12, 24, 36, 96].map((hours) => hours * HOUR_MS);

/**
 * Inclusive cutoffs in quotePhase, smartEntryQuote, acceptsRecoveryBid and
 * minimumExitOutput for the five fixed versions above. Pulse also tests the time
 * available at purchase. Exact age is checked independently via openedAt.
 */
function historicalBand(left: number, age: number | undefined): number {
  if (!Number.isSafeInteger(left) || left <= 0) return NaN;
  const cutoffs = age === undefined ? BID_CUTOFFS : SALE_CUTOFFS;
  let band = 0;
  while (band < cutoffs.length && left > cutoffs[band]) band++;
  return age !== undefined && left <= 96 * HOUR_MS - age ? -(band + 1) : band;
}

const EXACT_CACHE_LIMIT = 512;
/** Exact rule evaluation only needs ordered prices, including prices across two indexed pools. */
type QuantPrices = Pick<QuantMarket, 'closeUnits'>;
const exactMemo = new WeakMap<QuantPrices, ExactState>();

function exactState(market: QuantPrices, prefix?: bigint[]): ExactState {
  let state = exactMemo.get(market);
  if (!state) {
    state = { prefix: prefix ?? prefixSums(market), leaves: new Map(), signals: new Map(), references: new Map() };
    exactMemo.set(market, state);
  }
  return state;
}

/** Signed 36-decimal units of a canonical rule threshold. */
function thresholdUnits(threshold: string): bigint {
  const negative = threshold.startsWith('-');
  const magnitude = units(negative ? threshold.slice(1) : threshold, 36);
  return negative ? -magnitude : magnitude;
}

/** Index of the first sorted fraction not below `numerator / denominator`; denominators are positive. */
function lowerBound(numerators: bigint[], denominators: bigint[], numerator: bigint, denominator: bigint): number {
  let low = 0;
  let high = numerators.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (numerators[middle] * denominator < numerator * denominators[middle]) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Exact pass array for one leaf with the rule engine's integer comparisons: -1 not ready,
 * 0 failed, 1 passed. Rolling windows keep exact bigint sums, so they never drift, and every
 * comparison cross-multiplies positive denominators exactly as `evaluateStrategyRules` does.
 */
function exactLeafPasses(market: QuantPrices, leaf: Leaf, state: ExactState): Int8Array {
  const key = leafKey(leaf);
  const cached = state.leaves.get(key);
  if (cached) return cached;
  const p = market.closeUnits;
  const n = p.length;
  const out = new Int8Array(n).fill(-1);
  const below = leaf.direction === 'below';
  const window = leaf.window;
  const size = BigInt(window);
  const pass = (left: bigint, right: bigint) => ((below ? left < right : left > right) ? 1 : 0);
  if (leaf.kind === 'deviation') {
    // value = (current * window - sum) * 100 / sum, compared with threshold / SCALE.
    const threshold = thresholdUnits(leaf.threshold);
    for (let i = window - 1; i < n; i++) {
      const sum = state.prefix[i + 1] - state.prefix[i + 1 - window];
      out[i] = pass((p[i] * size - sum) * HUNDRED * SCALE, threshold * sum);
    }
  } else if (leaf.kind === 'trend') {
    // current versus the window mean: current * window against the window sum.
    for (let i = window - 1; i < n; i++) out[i] = pass(p[i] * size, state.prefix[i + 1] - state.prefix[i + 1 - window]);
  } else if (leaf.kind === 'momentum') {
    const threshold = thresholdUnits(leaf.threshold);
    for (let i = window; i < n; i++) {
      const previous = p[i - window];
      out[i] = pass((p[i] - previous) * HUNDRED * SCALE, threshold * previous);
    }
  } else if (leaf.kind === 'breakout') {
    for (let i = window; i < n; i++) {
      let extreme = p[i - window];
      for (let j = i - window + 1; j < i; j++)
        extreme = below ? (p[j] < extreme ? p[j] : extreme) : p[j] > extreme ? p[j] : extreme;
      out[i] = pass(p[i], extreme);
    }
  } else if (leaf.kind === 'rsi' || leaf.kind === 'efficiency') {
    // Gains and losses over the `window` changes ending at bar i; a flat path is 50 RSI or 0 efficiency.
    const threshold = thresholdUnits(leaf.threshold);
    let gains = 0n;
    let losses = 0n;
    for (let i = 1; i < n; i++) {
      const change = p[i] - p[i - 1];
      if (change > 0n) gains += change;
      else losses -= change;
      if (i > window) {
        const old = p[i - window] - p[i - window - 1];
        if (old > 0n) gains -= old;
        else losses += old;
      }
      if (i < window) continue;
      const distance = gains + losses;
      if (distance === 0n) out[i] = pass((leaf.kind === 'rsi' ? 50n : 0n) * SCALE, threshold);
      else {
        const displacement = p[i] - p[i - window];
        const numerator = leaf.kind === 'rsi' ? gains : displacement < 0n ? -displacement : displacement;
        out[i] = pass(numerator * HUNDRED * SCALE, threshold * distance);
      }
    }
  } else if (leaf.kind === 'drawdown') {
    // A monotonic deque keeps the window peak at its head.
    const threshold = thresholdUnits(leaf.threshold);
    const deque = new Int32Array(n);
    let head = 0;
    let tail = 0;
    for (let i = 0; i < n; i++) {
      while (tail > head && p[deque[tail - 1]] <= p[i]) tail--;
      deque[tail++] = i;
      if (deque[head] <= i - window) head++;
      if (i < window - 1) continue;
      const peak = p[deque[head]];
      out[i] = pass((p[i] - peak) * HUNDRED * SCALE, threshold * peak);
    }
  } else if (leaf.kind === 'return-quantile') {
    // The previous `window` hourly returns stay sorted as exact fractions (return * 100 over the prior close).
    const scaled = (window - 1) * leaf.percentile;
    const lower = Math.floor(scaled / 100);
    const weight = BigInt(scaled % 100);
    const numerators: bigint[] = [];
    const denominators: bigint[] = [];
    const insert = (numerator: bigint, denominator: bigint) => {
      const at = lowerBound(numerators, denominators, numerator, denominator);
      numerators.splice(at, 0, numerator);
      denominators.splice(at, 0, denominator);
    };
    const remove = (numerator: bigint, denominator: bigint) => {
      const at = lowerBound(numerators, denominators, numerator, denominator);
      numerators.splice(at, 1);
      denominators.splice(at, 1);
    };
    for (let i = 2; i < n; i++) {
      insert((p[i - 1] - p[i - 2]) * HUNDRED, p[i - 2]);
      const old = i - 1 - window;
      if (old >= 1) remove((p[old] - p[old - 1]) * HUNDRED, p[old - 1]);
      if (i < window + 1) continue;
      const numerator = (p[i] - p[i - 1]) * HUNDRED;
      const denominator = p[i - 1];
      let left: bigint;
      let right: bigint;
      if (weight === 0n) {
        left = numerator * denominators[lower];
        right = numerators[lower] * denominator;
      } else {
        // value * 100 against (100 - weight) * lower + weight * upper, scaled by every denominator.
        left = numerator * HUNDRED * denominators[lower] * denominators[lower + 1];
        right =
          (HUNDRED - weight) * numerators[lower] * denominator * denominators[lower + 1] +
          weight * numerators[lower + 1] * denominator * denominators[lower];
      }
      out[i] = pass(left, right);
    }
  } else if (leaf.kind === 'restoring') {
    // OLS slope of y = p[k + 1] - p[k] on x = p[k] for k in [i - window - 1, i - 2]; value = -100 * slope.
    const threshold = thresholdUnits(leaf.threshold);
    let sumX = 0n;
    let sumY = 0n;
    let sumXX = 0n;
    let sumXY = 0n;
    for (let i = 2; i < n; i++) {
      const x = p[i - 2];
      const y = p[i - 1] - x;
      sumX += x;
      sumY += y;
      sumXX += x * x;
      sumXY += x * y;
      const old = i - 2 - window;
      if (old >= 0) {
        const ox = p[old];
        const oy = p[old + 1] - ox;
        sumX -= ox;
        sumY -= oy;
        sumXX -= ox * ox;
        sumXY -= ox * oy;
      }
      if (i < window + 1) continue;
      const variance = size * sumXX - sumX * sumX;
      // A flat window has no variance; the engine reports it as not ready.
      if (variance === 0n) continue;
      const covariance = size * sumXY - sumX * sumY;
      out[i] = pass(-HUNDRED * covariance * SCALE, threshold * variance);
    }
  } else throw new Error('bots.errors.strategy');
  return remember(state.leaves, key, out, EXACT_CACHE_LIMIT);
}

/** Exact engine signal for every bar: 1 buy, 2 sell (exit wins), 0 hold, -1 not ready. */
export function exactSignals(market: QuantPrices, candidate: QuantCandidate, prefix?: bigint[]): Int8Array {
  const state = exactState(market, prefix);
  const key = JSON.stringify(candidate.rules);
  const cached = state.signals.get(key);
  if (cached) return cached;
  const entry = candidate.rules.entry.conditions.map((leaf) => exactLeafPasses(market, leaf, state));
  const exit = (candidate.rules.exit?.conditions ?? []).map((leaf) => exactLeafPasses(market, leaf, state));
  return remember(
    state.signals,
    key,
    combineSignals(candidate.rules, entry, exit, market.closeUnits.length),
    EXACT_CACHE_LIMIT
  );
}

/**
 * Exact engine signal at bar `i`: 'sell' when exit matches, else 'buy' on entry; null while
 * any leaf is still warming up. Mirrors `evaluateStrategyRules` on the same exact closes.
 */
export function quantSignalAt(
  market: QuantMarket,
  prefix: bigint[],
  candidate: QuantCandidate,
  i: number
): 'buy' | 'sell' | null {
  const signal = exactSignals(market, candidate, prefix)[i];
  return signal === 2 ? 'sell' : signal === 1 ? 'buy' : null;
}

/** Floor `value * (1 - rate)` for an exact percentage rate. */
const keep = (value: bigint, rate: { numerator: bigint; denominator: bigint }) =>
  (value * (rate.denominator - rate.numerator)) / rate.denominator;

/**
 * Test the configured recovery against both swaps at the decision hour's reserves.
 * Freeze proportional impact for this estimate. The next close still prices the real
 * simulated order, including adverse moves, and a momentum exit can trigger earlier.
 */
function roundTripCheck(market: QuantMarket, candidate: QuantCandidate, costs: ExactCosts) {
  const band = roundTripBand(candidate.rules);
  if (!band) return null;
  const amount = units(candidate.amount, 18);
  const outlay = amount + costs.feeCodec + costs.sellFeeCodec;
  const net = keep(amount, costs.swap);
  return (i: number) => {
    const x = market.xorReserves[i];
    const t = market.tokenReserves[i];
    const lot = keep((net * t) / (x + net), costs.slippage);
    const proceeds = keep(keep((lot * x) / (t + lot), costs.sellSwap), costs.slippage);
    return proceeds * band.sell > outlay * band.buy;
  };
}

/** XOR an exact XYK pool would pay for the whole inventory after pool fee, slippage and network fee. */
function liquidation(tokens: bigint, x: bigint, t: bigint, exact: ExactCosts): bigint {
  if (tokens <= 0n) return 0n;
  const out = keep(keep((tokens * x) / (t + tokens), exact.sellSwap), exact.slippage);
  return out > exact.sellFeeCodec ? out - exact.sellFeeCodec : 0n;
}

/**
 * Replay one candidate over `[from, to)` with exact XYK fills at the selected execution delay.
 * Within a live Smart v11 grant, an unspecified scenario means a current-close quote
 * and a fourteen-day expiry. A shorter scored prefix preserves that same expiry.
 * Explicit scenarios and historical policies retain their original clocks.
 * Open inventory is valued at the pool's actual exit proceeds at the end, not at spot.
 */
export function replayQuantCandidate(
  market: QuantMarket,
  candidate: QuantCandidate,
  from: number,
  to: number,
  costs: QuantReplayCosts,
  prefix = prefixSums(market),
  scenario?: QuantExecutionScenario
): QuantReplay {
  return runQuantLedger(market, candidate, from, to, costs, prefix, undefined, scenario);
}

/** Retain net realized cash, allocated cost and original inventory until the last sale. */
interface PartialExit {
  /** Only an initial sale below half can leave two exits. */
  canSplitAgain: boolean;
  firstInput: bigint;
  original: bigint;
  proceeds: bigint;
  basis: bigint;
}

const MINUTE_MS = 60_000;
type HistoricalPool = { x: bigint; t: bigint };

/** Refuse malformed stress settings rather than silently falling back to a cheaper replay. */
function validateDecisionStress(stress: QuantDecisionStress): void {
  if (!stress || typeof stress !== 'object' || Array.isArray(stress)) throw new Error('bots.errors.policy');
  for (const flag of [stress.skip, stress.stale, stress.failed]) {
    if (flag !== undefined && typeof flag !== 'boolean') throw new Error('bots.errors.policy');
  }
  for (const fee of [stress.feeCodec, stress.sellFeeCodec]) {
    if (fee !== undefined && (typeof fee !== 'bigint' || fee <= 0n || fee > U128_MAX))
      throw new Error('bots.errors.amount');
  }
  for (const count of [stress.competitors, stress.preQuoteCompetitors]) {
    if (count !== undefined && (!Number.isSafeInteger(count) || count < 0 || count > 1000))
      throw new Error('bots.errors.policy');
  }
  const { inclusionMinutes, fillSlippageBps } = stress;
  if (inclusionMinutes !== undefined && ![0, 15, 30, 45, 60].includes(inclusionMinutes))
    throw new Error('bots.errors.policy');
  if (
    fillSlippageBps !== undefined &&
    (typeof fillSlippageBps !== 'bigint' || fillSlippageBps < 0n || fillSlippageBps > 10000n)
  )
    throw new Error('bots.errors.policy');
}

/** Bind the clock to the scored interval. The grant can extend past the last available close. */
function productionExpiry(clock: QuantProductionClock, market: QuantMarket, from: number, to: number): number {
  const { grantHours, quoteMinute, pools, byClose } = clock;
  const expiresAt = market.timestamps[from] + grantHours * HOUR_MS;
  if (
    !Number.isSafeInteger(grantHours) ||
    grantHours < to - from ||
    grantHours > 336 ||
    !Number.isSafeInteger(expiresAt) ||
    ![0, 15, 30, 45].includes(quoteMinute) ||
    (pools !== undefined && typeof pools?.get !== 'function') ||
    (byClose !== undefined && typeof byClose?.get !== 'function')
  )
    throw new Error('bots.errors.policy');
  validateDecisionStress(clock);
  for (let i = from; i < to; i++) {
    const at = market.timestamps[i];
    const x = market.xorReserves[i],
      t = market.tokenReserves[i];
    if (
      !Number.isSafeInteger(at) ||
      at <= 0 ||
      at % HOUR_MS ||
      (i > from && at - market.timestamps[i - 1] !== HOUR_MS) ||
      typeof x !== 'bigint' ||
      typeof t !== 'bigint' ||
      x <= 0n ||
      t <= 0n ||
      x > U128_MAX ||
      t > U128_MAX ||
      (x * SCALE) / t !== market.closeUnits[i]
    )
      throw new Error('bots.errors.history');
    const anchor = pools?.get(at);
    if (anchor !== undefined && (!Array.isArray(anchor) || anchor.length !== 2 || anchor[0] !== x || anchor[1] !== t))
      throw new Error('bots.errors.history');
    const stress = byClose?.get(at);
    if (stress !== undefined) validateDecisionStress(stress);
  }
  return expiresAt;
}

/** Never substitute a later quote for a missing sample or observe a receipt beyond the cutoff. */
function productionPool(
  clock: QuantProductionClock,
  market: QuantMarket,
  i: number,
  to: number,
  at: number
): HistoricalPool | undefined {
  if (at > market.timestamps[to - 1]) return;
  if (at % HOUR_MS === 0) {
    const index = i + (at - market.timestamps[i]) / HOUR_MS;
    return { x: market.xorReserves[index], t: market.tokenReserves[index] };
  }
  const pair = clock.pools?.get(at);
  if (pair === undefined) return;
  if (
    !Array.isArray(pair) ||
    pair.length !== 2 ||
    [pair[0], pair[1]].some((value) => typeof value !== 'bigint' || value <= 0n || value > U128_MAX)
  )
    throw new Error('bots.errors.history');
  return { x: pair[0], t: pair[1] };
}

/**
 * Insert same-direction orders into one recorded XYK snapshot. Input is net of any
 * buy-side pool fee. Round each competing swap independently in token base units.
 */
function competingPool(pool: HistoricalPool, side: QuantFill['side'], input: bigint, count: number): HistoricalPool {
  let { x, t } = pool;
  for (let n = 0; n < count; n++) {
    if (side === 'buy') {
      t -= (input * t) / (x + input);
      x += input;
    } else {
      x -= (input * x) / (t + input);
      t += input;
    }
    if (x > U128_MAX || t > U128_MAX) throw new Error('bots.errors.amount');
  }
  return { x, t };
}

/** Apply a sale-only exit-depth shock while preserving the observed price ratio. */
function exitPool({ x, t }: HistoricalPool, depth: bigint): HistoricalPool {
  const pool = { x: (x * depth) / 100n, t: (t * depth) / 100n };
  if (pool.x <= 0n || pool.t <= 0n) throw new Error('bots.errors.history');
  return pool;
}

/** Use identical depletion for the quoted sale and the later on-chain receipt. */
function depletedPool(pool: HistoricalPool, sold: bigint): HistoricalPool {
  return sold ? { x: (pool.x * pool.t) / (pool.t + sold), t: pool.t + sold } : pool;
}

/**
 * Validate the entire replay interval, including hours with no order. Bind each hour to the
 * signal archive and select only the requested later quote. Never substitute the next close.
 */
function intrahourQuotes(
  market: QuantMarket,
  from: number,
  to: number,
  series: NonNullable<QuantExecutionScenario['intrahour']>
) {
  const quarter = 900_000;
  const hour = 4 * quarter;
  if (!series || ![15, 30, 45].includes(series.delayMinutes)) throw new Error('bots.errors.policy');
  if (typeof series.pools?.get !== 'function' || to - from < 2) throw new Error('bots.errors.history');
  const quotes: { timestamp: number; x: bigint; t: bigint }[] = [];
  for (let i = from; i < to; i++) {
    const close = market.timestamps[i];
    if (
      !Number.isSafeInteger(close) ||
      close <= 0 ||
      close % hour !== 0 ||
      (i > from && close - market.timestamps[i - 1] !== hour)
    )
      throw new Error('bots.errors.history');
    for (let step = 0; step < (i === to - 1 ? 1 : 4); step++) {
      const timestamp = close + step * quarter;
      const pair = series.pools.get(timestamp);
      if (!Array.isArray(pair) || pair.length !== 2) throw new Error('bots.errors.history');
      const [x, t] = pair;
      if (typeof x !== 'bigint' || typeof t !== 'bigint' || x <= 0n || x > U128_MAX || t <= 0n || t > U128_MAX)
        throw new Error('bots.errors.history');
      if (
        step === 0 &&
        (x !== market.xorReserves[i] || t !== market.tokenReserves[i] || (x * SCALE) / t !== market.closeUnits[i])
      )
        throw new Error('bots.errors.history');
      if (step * 15 === series.delayMinutes) quotes.push({ timestamp, x, t });
    }
  }
  return quotes;
}

/**
 * Quote the executable amount at this close, independently of the voluntary profit target.
 * Historical snapshots omit our own sales. Until the remainder clears, place the sold DAI
 * ahead of it on each observed XYK curve. Never reuse the original depth for successive sales.
 */
function quantSale(
  x: bigint,
  t: bigint,
  held: bigint,
  requested: bigint,
  split: PartialExit | undefined,
  basis: bigint,
  reserve: bigint,
  exact: ExactCosts,
  policy: QuotePolicy | undefined,
  first: boolean,
  saleOpportunities: number,
  ordinaryBps: bigint,
  saleBps: bigint,
  buyFee = exact.feeCodec,
  fee = exact.sellFeeCodec,
  failed = 0n
) {
  if (split) {
    const sold = split.original - held;
    ({ x, t } = depletedPool({ x, t }, sold));
  }
  const smart = usesStagedExits(policy);
  const blocked = held * 10000n > saleBps * (t + held);
  const piece =
    smart && blocked && (first || split?.canSplitAgain)
      ? policy === 'smart-v3'
        ? held / 2n
        : stagedSaleInput(policy, held, impactBps(held, held + t), first ? 0 : 1)
      : 0n;
  const partial = piece > 0n;
  const lot = partial ? piece : requested;
  const gross = (lot * x) / (t + lot);
  const net = keep(gross, exact.sellSwap);
  const out = keep(net, exact.slippage);
  const stressed = smart && (partial || !!split || lot * 10000n > ordinaryBps * (t + lot));
  const original = split?.original ?? held;
  const count = partial ? stagedSaleFees(policy, held, lot, split ? 1 : 0) : 1n;
  const nextFee = fee > exact.sellFeeCodec ? fee : exact.sellFeeCodec;
  const funded =
    reserve >= fee + (count - 1n) * nextFee &&
    (!usesDepthExits(policy) || !partial || BigInt(saleOpportunities) >= count);
  const covered =
    !stressed || out >= salePortion(stressedExitFloor(basis - buyFee, buyFee), lot, original) + fee + failed;
  return { lot, gross, net, out, partial, stressed, original, denominator: t + lot, allowed: funded && covered };
}

/** Chart previews reuse exact admission and ledger arithmetic, skipping fill and curve serialization. */
function runQuantLedger(
  market: QuantMarket,
  candidate: QuantCandidate,
  from: number,
  to: number,
  costs: QuantReplayCosts,
  prefix: bigint[],
  preview?: { screen: QuantScreenResult; trace?: QuantScreenTrace; chained?: QuantScreenChain },
  scenario?: QuantExecutionScenario
): QuantReplay {
  const lag = scenario?.lagHours ?? 1;
  const requestedLimit = scenario?.impactLimit ?? BigInt(MAX_IMPACT_CEILING);
  const depth = scenario?.exitDepthPercent ?? 100n;
  if (
    (lag !== 1 && lag !== 2) ||
    typeof requestedLimit !== 'bigint' ||
    requestedLimit <= 0n ||
    requestedLimit > BigInt(MAX_IMPACT_CEILING) ||
    typeof depth !== 'bigint' ||
    depth <= 0n ||
    depth > 100n
  )
    throw new Error('bots.errors.policy');
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to > market.closeUnits.length ||
    from >= to
  )
    throw new Error('bots.errors.history');
  const exact = exactCosts(costs);
  // The exact replay and its chart preview share the same launch horizon by default.
  const clock: QuantProductionClock | undefined =
    scenario === undefined && usesCrowdRules(candidate.quotePolicy) && to - from <= 336
      ? { grantHours: 336, quoteMinute: 0 }
      : scenario?.production;
  const fill = scenario?.fillSlippageBps;
  if (
    fill !== undefined &&
    (typeof fill !== 'bigint' ||
      fill < 0n ||
      (clock ? fill > 10000n : fill * exact.slippage.denominator > exact.slippage.numerator * 10000n))
  )
    throw new Error('bots.errors.policy');
  const settlement = fill === undefined ? exact.slippage : { numerator: fill, denominator: 10000n };
  const single = candidate.positionMode === 'round-trip';
  const policy = candidate.quotePolicy;
  const risk = usesStagedExits(policy);
  const limit = risk && requestedLimit > 5n ? 5n : requestedLimit;
  const saleLimitBps = saleImpactLimit(policy, limit * 100n);
  if (isSmartPolicy(policy) && !isPracticeDai(market.asset)) throw new Error('bots.errors.strategy');
  const series = scenario?.intrahour;
  if (
    clock !== undefined &&
    (!clock ||
      series !== undefined ||
      scenario?.lagHours !== undefined ||
      !usesTimingRules(policy) ||
      !single ||
      candidate.exitFloor !== 'quote-target' ||
      !exact.feeCodec ||
      !exact.sellFeeCodec)
  )
    throw new Error('bots.errors.policy');
  if (
    series !== undefined &&
    ((scenario?.lagHours !== undefined && scenario.lagHours !== 1) ||
      !usesDepthExits(policy) ||
      !single ||
      candidate.exitFloor !== 'quote-target')
  )
    throw new Error('bots.errors.policy');
  const quotes = series === undefined ? undefined : intrahourQuotes(market, from, to, series);
  const signals = exactSignals(market, candidate, prefix);
  const rebound = isReboundPolicy(policy);
  const window = candidate.exitFloor === 'quote-target' ? quoteTargetWindow(candidate.rules, policy) : 0;
  if ((window && !single) || (policy !== undefined && !window)) throw new Error('bots.errors.strategy');
  // Grid cells with different sizes or ceilings share the same completed-hour references.
  const state = exactState(market, prefix);
  const references = state.references;
  // These revisions share the same adaptive price evidence. Only the outer
  // rebound policy changes. Flex lacks the adaptive pullback observation.
  const sharedPrices =
    scenario === undefined &&
    (policy === 'super-smart-adaptive' ||
      policy === 'super-smart-shield' ||
      policy === 'super-smart-edge' ||
      policy === 'super-smart-pulse');
  const key = `${sharedPrices ? 'adaptive-history' : policy}/${window}`;
  const prices = policy ? (references.get(key) ?? remember<QuoteReference[]>(references, key, [], 12)) : null;
  // The same close can be a first purchase in one replay and a later purchase in another.
  const firstKey = key + '/first';
  const firstPrices =
    policy === 'session-pulse' || isReservePolicy(policy)
      ? (references.get(firstKey) ?? remember<QuoteReference[]>(references, firstKey, [], 12))
      : prices;
  const canEnter = single && !window ? roundTripCheck(market, candidate, exact) : null;
  const xorDecimals = 18;
  const capital = units(QUANT_CAPITAL_XOR, xorDecimals);
  const budget = units(QUANT_FEE_BUDGET_XOR, xorDecimals);
  const maximum = units(candidate.amount, xorDecimals);
  const rejections =
    scenario === undefined && single && window && !candidate.rules.exit
      ? historicalRejections(state, signals, policy, maximum, market.asset.decimals, exact)
      : undefined;
  const dynamic = isDynamicPolicy(policy);
  const guarded = usesGuardedRules(policy);
  const guardedMarks = guarded || (dynamic && scenario?.conservativeMarks === true);
  const maxNet = keep(maximum, exact.swap);
  const costBps = guarded
    ? impactBps(exact.swap.numerator, exact.swap.denominator) +
      impactBps(exact.sellSwap.numerator, exact.sellSwap.denominator) +
      2n * impactBps(exact.slippage.numerator, exact.slippage.denominator)
    : 0n;
  const initialOrder = dynamic ? superSmartBase(maximum) : maximum;
  const amount36 = units(candidate.amount, 36);
  let saleMinimum = window ? minimumExitOutput(initialOrder, exact.feeCodec, exact.sellFeeCodec, policy) : 0n;
  // The tested period is fixed before replay. Each verified market row represents exactly one hour.
  const session = isSessionPolicy(policy);
  const expiresAt = clock ? productionExpiry(clock, market, from, to) : market.timestamps[to - 1] + HOUR_MS;
  let openedAt = 0;
  // Mirror the paper sale cap set when creating a bot. A quote that buys more
  // tokens than the whole-lot policy can sell would strand the position.
  const lotScale = pow10(36 - market.asset.decimals);
  const lotCap = window
    ? ((units(QUANT_CAPITAL_XOR, 36) * SCALE) / market.closeUnits[from] + lotScale - 1n) / lotScale
    : 0n;
  let skippedQuotes = 0;
  let held = 0;
  let heldAt = -1;
  let xor = capital;
  let tokens = 0n;
  let costBasis = 0n;
  let buyFee = exact.feeCodec;
  let saleFee = exact.sellFeeCodec;
  let failedSinceSale = 0n;
  let failedFees = 0n;
  let missedCloses = 0;
  let lastReceipt = 0;
  let lastSuccess = 0;
  let pendingSwap = false;
  let receiptPool: HistoricalPool | undefined;
  const failedFills: QuantFailedFill[] = [];
  // A partial sale never creates an extra cycle, changes the first purchase's age or funds a new buy.
  let split: PartialExit | undefined;
  let stopBuying = false;
  let fees = 0n;
  let trades = 0;
  type PendingOrder = {
    side: 'buy' | 'sell';
    amount: bigint;
    price: bigint;
    reference?: QuoteReference;
    opening?: OpeningBid;
    saleTrend: boolean;
    recoveredDip: boolean;
    reboundRoom: boolean;
    openingDayWide?: boolean;
  };
  let next: PendingOrder | undefined;
  let delayed: PendingOrder | undefined;
  let final = capital;
  let finalMark: ReturnType<typeof liquidationSnapshot> | undefined;
  let peak = capital;
  let worst = { numerator: 0n, denominator: 1n };
  let maxImpact = { numerator: 0n, denominator: 1n };
  const fills: QuantFill[] = [];
  const equity: QuantEquityPoint[] = [];
  let lastValue: bigint | undefined;
  let lastText = '';
  // Chained drawdown must see each intra-period trough, even if it lasted one hour.
  const stride = single ? 1 : Math.max(1, Math.ceil((to - from) / 240));

  /** Value only executable inventory at the observed pool, including immediate resale risk on a fill. */
  function markEquity(
    i: number,
    timestamp: number,
    sellX: bigint,
    sellT: bigint,
    opportunities: number,
    knownProceeds?: bigint
  ) {
    let mark: ReturnType<typeof liquidationMark> | undefined;
    if (guardedMarks && tokens > 0n) {
      const { lot, out, denominator, allowed } = quantSale(
        sellX,
        sellT,
        tokens,
        tokens,
        split,
        costBasis,
        budget - fees,
        exact,
        policy,
        trades === 1,
        opportunities,
        limit * 100n,
        saleLimitBps,
        buyFee,
        saleFee,
        failedSinceSale
      );
      const within =
        tokens <= lotCap &&
        allowed &&
        lot * 10000n <= saleLimitBps * denominator &&
        lot * 10000n <= 1499n * denominator;
      mark = liquidationMark(tokens, out, saleFee, within, lot);
    }
    const proceeds = mark?.creditedXor ?? knownProceeds ?? liquidation(tokens, sellX, sellT, exact);
    const value = xor + proceeds;
    final = value;
    finalMark = !preview && mark ? liquidationSnapshot(mark) : undefined;
    if (value > peak) peak = value;
    else if ((peak - value) * worst.denominator > worst.numerator * peak)
      worst = { numerator: peak - value, denominator: peak };
    if (preview) {
      // For immediate fills the post-trade mark replaces the pre-trade holding at this close.
      if (heldAt === i) held--;
      heldAt = tokens ? i : -1;
      if (tokens) held++;
      if (preview.trace) preview.trace.value[i - from] = Number(value) / 1e18;
      if (preview.chained) track(preview.chained, preview.chained.multiplier * (Number(value) / Number(capital)));
    } else if ((i - from) % stride === 0) {
      // A close and its immediate fill can share one timestamp.
      if (clock && equity.at(-1)?.timestamp === timestamp) equity.pop();
      if (lastValue !== value) {
        lastText = natural(value, xorDecimals);
        lastValue = value;
      }
      equity.push({
        timestamp,
        value: lastText,
        ...(finalMark ? { liquidation: finalMark } : {}),
      });
    }
    return proceeds;
  }

  /**
   * Settle an admitted order once. The minimum is fixed at signing. A later pool
   * can only change the receipt or cause a paid failure, never resize the order.
   */
  function settleProduction(
    i: number,
    timing: QuantProductionClock,
    stress: QuantDecisionStress | undefined,
    side: QuantFill['side'],
    input: bigint,
    fee: bigint,
    minimum: bigint,
    preInput: bigint
  ) {
    const decisionAt = market.timestamps[i];
    const quotedAt = decisionAt + timing.quoteMinute * MINUTE_MS;
    const timestamp = quotedAt + (stress?.inclusionMinutes ?? timing.inclusionMinutes ?? 0) * MINUTE_MS;
    const pool = productionPool(timing, market, i, to, timestamp);
    if (!pool) {
      pendingSwap = true;
      return;
    }
    // A pending receipt can straddle one hourly mark. Value that close using the
    // pre-receipt holdings, exactly as a prefix ending at that close would do.
    if (timestamp > decisionAt + HOUR_MS) {
      const at = decisionAt + HOUR_MS;
      const open = exitPool({ x: market.xorReserves[i + 1], t: market.tokenReserves[i + 1] }, depth);
      saleFee = timing.byClose?.get(at)?.sellFeeCodec ?? exact.sellFeeCodec;
      markEquity(i + 1, at, open.x, open.t, (expiresAt - at) / HOUR_MS);
    }
    const before = stress?.preQuoteCompetitors ?? timing.preQuoteCompetitors ?? 0;
    const after = stress?.competitors ?? timing.competitors ?? 0;
    const initial = side === 'buy' ? pool : exitPool(pool, depth);
    const refreshed = competingPool(initial, side, preInput, before);
    const submitted = competingPool(refreshed, side, input, after);
    const { x, t } = side === 'buy' ? submitted : depletedPool(submitted, split ? split.original - tokens : 0n);
    const denominator = (side === 'buy' ? x : t) + input;
    const gross = (input * (side === 'buy' ? t : x)) / denominator;
    const net = side === 'buy' ? gross : keep(gross, exact.sellSwap);
    const slip = stress?.fillSlippageBps;
    const received = keep(net, slip === undefined ? settlement : { numerator: slip, denominator: 10000n });
    lastReceipt = timestamp;
    receiptPool = side === 'buy' ? exitPool(submitted, depth) : submitted;
    if (stress?.failed || received < minimum) {
      xor -= fee;
      fees += fee;
      failedFees += fee;
      if (side === 'sell') failedSinceSale += fee;
      failedFills.push({
        timestamp,
        decisionAt,
        quotedAt,
        side,
        fee: natural(fee, xorDecimals),
        reason: stress?.failed ? 'failed' : 'slippage',
      });
      return;
    }
    lastSuccess = timestamp;
    return { timestamp, decisionAt, quotedAt, received, denominator, gross, net };
  }

  /** Mark the actual post-receipt ledger at inclusion time, including paid failures. */
  function markReceipt(i: number) {
    if (!receiptPool) return;
    const hoursLeft = (expiresAt - Math.floor(lastReceipt / HOUR_MS) * HOUR_MS) / HOUR_MS;
    markEquity(i, lastReceipt, receiptPool.x, receiptPool.t, hoursLeft);
    receiptPool = undefined;
  }

  /** Use only closed observations and the signal-time maximum-order quote. */
  function propose(i: number, x: bigint, proceeds: bigint): PendingOrder | undefined {
    if (signals[i] < 0) return;
    const signal = window && !candidate.rules.exit && tokens > 0n ? 2 : signals[i];
    if ((stopBuying && signal === 1) || !signal || (signal === 1 && single && (tokens || (canEnter && !canEnter(i)))))
      return;
    if (signal === 2 && candidate.exitFloor === 'lot-cost' && proceeds < costBasis) return;

    // Freeze the reference before observing the next pool.
    let reference: QuoteReference | undefined;
    let opening: OpeningBid | undefined;
    if (window && signal === 1) {
      if (usesCrowdRules(policy) && failedFees > 0n && xor < capital) return;
      if (xorTargetReached(policy, capital, xor)) return;
      const cache = trades === 0 ? firstPrices : prices;
      reference = cache
        ? (cache[i] ??= quoteReference(
            market.closeUnits.slice(i + 1 - window, i + 1),
            candidate.rules,
            policy,
            trades === 0
          ))
        : { price36: (prefix[i + 1] - prefix[i + 1 - window]) / BigInt(window), bufferPercent: 10n };
      if (sharedPrices && cache && reference.momentum && reference.momentum.rebound !== policy) {
        reference = cache[i] = { ...reference, momentum: { ...reference.momentum, rebound: policy } };
      }
      if (reference.momentum?.blocked) return;
    }
    const saleTrend =
      signal === 2 &&
      isSuperSmartPolicy(policy) &&
      (trades > 1 || usesPulseRules(policy)) &&
      superSmartExitTrend(market.closeUnits.slice(i - 24, i + 1), trades === 1 || !!split, policy);
    // At the signal, freeze a buy before the next pool arrives. For a whole-lot sale,
    // recover the actual purchase principal from its cost rather than the approved cap.
    let amount = maximum;
    if (dynamic) {
      if (signal === 2) amount = costBasis - buyFee;
      else {
        if (!reference) throw new Error('bots.errors.strategy');
        if (guarded) {
          const budget = {
            cash: xor,
            peak,
            costBps,
            limitBps: limit * 100n,
            impactBps: impactBps(maxNet, x + maxNet),
          };
          if (clock && trades === 0 && isSmartPolicy(policy)) opening = openingBid(reference, budget, maximum, exact);
          reference = opening?.reference ?? { ...reference, budget };
        }
        if (usesTimingRules(policy) && trades && prices && i >= window) {
          reference = smartRepeatReference(
            reference,
            market.closeUnits[i - 1],
            xor - capital,
            maximum,
            () =>
              (prices[i - 1] ??= quoteReference(market.closeUnits.slice(i - window, i), candidate.rules, policy, false))
          );
        }
        amount =
          opening?.amount ??
          superSmartOrder(
            maximum,
            reference,
            trades ? xor - capital : undefined,
            exact.feeCodec + exact.sellFeeCodec,
            exact.feeCodec
          );
      }
    }
    if (guarded && amount <= 0n) return;
    const recoveredDip =
      usesDipRules(policy) && signal === 2 && trades === 1 && recoveredSmartDip(market.closeUnits.slice(i - 23, i + 1));
    return {
      side: signal === 2 ? 'sell' : 'buy',
      amount,
      price: market.closeUnits[i],
      reference,
      opening,
      saleTrend,
      recoveredDip,
      openingDayWide:
        usesWideRange(policy) && signal === 2 && trades === 1
          ? hasWideDay(market.closeUnits.slice(i - 23, i + 1))
          : undefined,
      reboundRoom:
        usesReboundRoom(policy) &&
        signal === 2 &&
        trades === 1 &&
        hasReboundRoom(market.closeUnits.slice(i - 47, i + 1)),
    };
  }

  for (let i = from; i < to; i++) {
    const x = market.xorReserves[i];
    const t = market.tokenReserves[i];
    const sellX = depth === 100n ? x : (x * depth) / 100n;
    const sellT = depth === 100n ? t : (t * depth) / 100n;
    const close = market.timestamps[i];
    const opportunities = clock ? (expiresAt - close) / HOUR_MS : 1 + Math.floor((to - i - 1) / lag);
    const priorSkips = skippedQuotes;
    let band = 0;
    let capped = false;
    if (rejections && i > from) {
      const prior = rejections[i];
      band = historicalBand(expiresAt - close, tokens ? close - openedAt : undefined);
      if (
        prior &&
        prior.band === band &&
        prior.close === close &&
        prior.x === x &&
        prior.t === t &&
        prior.xor === xor &&
        prior.tokens === tokens &&
        prior.fees === fees &&
        prior.trades === trades &&
        prior.basis === costBasis &&
        (!tokens || prior.openedAt === openedAt)
      ) {
        skippedQuotes++;
        markEquity(i, close, x, t, opportunities, prior.proceeds);
        continue;
      }
      // The decision still uses only the preceding close. Quote-target entries
      // and whole-lot sales never consult the lot-cost proceeds argument.
      next = propose(i - 1, market.xorReserves[i - 1], 0n);
    }
    const stress = clock?.byClose?.get(close);
    saleFee = stress?.sellFeeCodec ?? exact.sellFeeCodec;
    const quoteTime = clock ? close + clock.quoteMinute * MINUTE_MS : close;
    const fresh = clock ? productionPool(clock, market, i, to, quoteTime) : undefined;
    if (clock) {
      if (close > lastReceipt) markEquity(i, close, sellX, sellT, opportunities);
      if (pendingSwap || quoteTime > market.timestamps[to - 1]) continue;
      if (
        !fresh ||
        stress?.skip ||
        stress?.stale ||
        (lastReceipt && lastReceipt >= quoteTime) ||
        (lastSuccess && quoteTime - lastSuccess < 6000) ||
        (split && lastSuccess >= close)
      ) {
        missedCloses++;
        continue;
      }
    }
    const pending: PendingOrder | undefined = fresh ? propose(i, fresh.x, 0n) : lag === 2 ? delayed : next;
    delayed = next;
    next = undefined;
    const fee = pending?.side === 'sell' ? saleFee : (stress?.feeCodec ?? exact.feeCodec);
    if (pending && fees + fee <= budget) {
      const quote = quotes?.[i - from - 1];
      if (quotes && !quote) throw new Error('bots.errors.history');
      const timestamp = quote?.timestamp ?? quoteTime;
      const before = stress?.preQuoteCompetitors ?? clock?.preQuoteCompetitors ?? 0;
      const observed = fresh ?? quote ?? { x, t };
      const candidatePool =
        before && pending.side === 'buy'
          ? competingPool(observed, 'buy', keep(pending.amount, exact.swap), before)
          : observed;
      const poolX = candidatePool.x;
      const poolT = candidatePool.t;
      const executionSellX = quote || fresh ? (poolX * depth) / 100n : sellX;
      const executionSellT = quote || fresh ? (poolT * depth) / 100n : sellT;
      const priorTrades = trades;
      const amount = pending.amount;
      if (
        pending.side === 'buy' &&
        (!single || (tokens === 0n && fees + fee + exact.sellFeeCodec <= budget)) &&
        xor - (budget - fees) >= amount
      ) {
        const net = keep(amount, exact.swap);
        const quoted = (net * poolT) / (poolX + net);
        const out = keep(quoted, exact.slippage);
        const received = fill === undefined ? out : keep(quoted, settlement);
        // A cap-only rejection depends on the session's starting price.
        capped = received > lotCap;
        const remainingMs = expiresAt - timestamp;
        // The price comes from the signal. The clock and settled XOR come from the execution hour.
        const settledGain = trades ? xor - capital : undefined;
        const smart =
          pending.opening && settledGain === undefined
            ? openingFloor(pending.opening, remainingMs, market.asset.decimals, fee)
            : isSmartPolicy(policy) && pending.reference
              ? smartEntryQuote(
                  pending.reference,
                  remainingMs,
                  market.asset.decimals,
                  amount,
                  fee,
                  exact.sellFeeCodec,
                  settledGain,
                  exact.slippage,
                  maximum
                )
              : undefined;
        const minimum =
          smart?.minimum ??
          (pending.reference
            ? minimumEntryOutput(
                pending.reference.price36,
                market.asset.decimals,
                amount,
                fee,
                exact.sellFeeCodec,
                pending.reference.bufferPercent,
                trades && isReservePolicy(policy) ? { policy, remainingMs, settledGain: xor - capital } : undefined,
                isMomentumPolicy(policy) ? { reference: pending.reference, remainingMs } : undefined
              )
            : 0n);
        // The actual review may set a lower cap. Reject fills even the widest review cannot admit.
        const exceedsImpact =
          rebound &&
          net * 10_000n >
            limit * BigInt(bidImpactLimit(policy, amount, fee + exact.sellFeeCodec, settledGain)) * (poolX + net);
        const totalFees = fee + exact.sellFeeCodec;
        const reviewedFees = exact.feeCodec + exact.sellFeeCodec;
        const largerOpening = requiresLowImpact(policy, maximum, amount, trades === 0);
        const changedSize =
          clock &&
          fee !== exact.feeCodec &&
          ((!usesFrontierRules(policy) && !guardedFeesFit(amount, initialOrder, totalFees)) ||
            !pending.reference ||
            superSmartOrder(maximum, pending.reference, settledGain, totalFees, fee) !== amount ||
            (largerOpening && !validOpeningIncrease(amount, maximum, totalFees, policy)) ||
            (!largerOpening &&
              amount > initialOrder &&
              adaptiveRepeats(policy, maximum, reviewedFees) !== adaptiveRepeats(policy, maximum, totalFees)));
        if (
          exceedsImpact ||
          changedSize ||
          (usesFrontierRules(policy) &&
            !frontierQuoteFits(
              amount,
              fee,
              exact.sellFeeCodec,
              pending.reference?.budget,
              pending.reference?.regime,
              impactBps(net, poolX + net),
              policy,
              trades === 0
            )) ||
          (policy === 'smart-v12' && !retainsCash(amount, fee, pending.reference?.budget)) ||
          (usesCrowdRules(policy) &&
            !fitsCrowdedExit(
              amount,
              fee,
              exact.sellFeeCodec,
              pending.reference?.budget,
              pending.reference?.regime,
              impactBps(net, poolX + net),
              trades === 0,
              budget - fees
            )) ||
          (guarded &&
            (!pending.reference?.budget ||
              !pending.reference.regime ||
              !fitsGuardedBudget(
                amount,
                fee + exact.sellFeeCodec,
                pending.reference.budget,
                pending.reference.regime,
                impactBps(net, poolX + net)
              ))) ||
          (largerOpening && net * 40n > poolX + net) ||
          out < minimum ||
          (isRecoveryPolicy(policy) &&
            (!pending.reference ||
              !acceptsRecoveryBid(
                pending.reference,
                remainingMs,
                market.asset.decimals,
                amount,
                fee,
                exact.sellFeeCodec,
                out,
                settledGain,
                maximum
              ))) ||
          (window && (capped || (usesTimingRules(policy) && quoted > lotCap))) ||
          quotePhase(policy, remainingMs, trades === 0) !== 'regular'
        )
          skippedQuotes++;
        else if (out > 0n) {
          const result = clock ? settleProduction(i, clock, stress, 'buy', net, fee, out, net) : undefined;
          if (!clock || result) {
            const credited = result?.received ?? received;
            const denominator = result?.denominator ?? poolX + net;
            delayed = undefined;
            preview?.trace?.buys.push(i);
            if (!trades && dynamic && (amount !== initialOrder || fee !== exact.feeCodec))
              saleMinimum = minimumExitOutput(amount, fee, exact.sellFeeCodec, policy);
            xor -= amount + fee;
            fees += fee;
            tokens += credited;
            openedAt = result?.timestamp ?? timestamp;
            buyFee = fee;
            costBasis += amount + fee;
            trades++;
            if (net * maxImpact.denominator > maxImpact.numerator * denominator)
              maxImpact = { numerator: net, denominator };
            if (!preview)
              fills.push({
                timestamp: openedAt,
                ...(result && { decisionAt: result.decisionAt, quotedAt: result.quotedAt }),
                side: 'buy',
                ...(smart ? { smartBid: out >= smart.recovery ? smart.primary : 'confirmed' } : {}),
                input: natural(amount, xorDecimals),
                output: natural(credited, market.asset.decimals),
                fee: natural(fee, xorDecimals),
                swapFeeXor: natural(amount - net, xorDecimals),
                price: natural(pending.price, 36),
                pnlPercent: '0.00',
                impactPercent: percentOf(net, denominator, true),
              });
          }
        }
      } else if (pending.side === 'sell' && tokens > 0n) {
        // The engine sizes a sell at the decision close, floored to token base units.
        const desired = single ? tokens : (amount36 * SCALE) / pending.price / lotScale;
        const requested = desired >= tokens ? tokens : desired;
        /** A visible earlier sale may require a smaller fresh quote before signing. */
        const quoteSale = (book: HistoricalPool) =>
          quantSale(
            book.x,
            book.t,
            tokens,
            requested,
            split,
            costBasis,
            budget - fees,
            exact,
            policy,
            trades === 1,
            opportunities,
            limit * 100n,
            saleLimitBps,
            buyFee,
            fee,
            failedSinceSale
          );
        const salePool = { x: executionSellX, t: executionSellT };
        const initial = quoteSale(salePool);
        const { lot, gross, net, out, partial, stressed, original, denominator, allowed } = before
          ? quoteSale(competingPool(salePool, 'sell', initial.lot, before))
          : initial;
        const timed = session
          ? minimumExitOutput(
              amount,
              buyFee,
              fee,
              policy,
              expiresAt - timestamp,
              timestamp - openedAt,
              trades === 1 || !!split,
              clock && (trades === 1 || split)
                ? 0n
                : xor - (split?.proceeds ?? 0n) + amount + buyFee + failedSinceSale - capital,
              pending.saleTrend,
              maximum,
              !partial && !split && pending.recoveredDip,
              !partial && !split && pending.reboundRoom,
              !partial && !split ? pending.openingDayWide : undefined
            )
          : saleMinimum;
        const wholeMinimum =
          usesFineGrid(policy) && trades > 1 && !split && lot === tokens && denominator > 0n
            ? repeatExitMinimum(timed, amount, buyFee, fee, impactBps(lot, denominator), policy)
            : timed;
        const exceedsImpact =
          rebound && (lot * 10000n > saleLimitBps * denominator || (guarded && lot * 10000n > 1499n * denominator));
        const minimum =
          usesRecoveryRules(policy) && partial && trades === 1
            ? smartPartialMinimum(
                wholeMinimum,
                amount,
                maximum,
                buyFee,
                fee,
                lot,
                original,
                timestamp - openedAt,
                policy
              )
            : usesDepthExits(policy) && split
              ? stagedSaleMinimum(
                  wholeMinimum - fee,
                  tokens,
                  lot,
                  original,
                  split.proceeds,
                  usesLiquidityRules(policy) ? costBasis : undefined,
                  policy,
                  usesFrontierRules(policy)
                    ? { first: split.firstInput, buyFee, ageMs: timestamp - openedAt }
                    : undefined
                ) + fee
              : stressed
                ? salePortion(wholeMinimum - fee, lot, original) + fee
                : wholeMinimum;
        if (exceedsImpact || !allowed || out < minimum + failedSinceSale || (clock && tokens > lotCap)) skippedQuotes++;
        else if (lot > 0n) {
          const result = clock ? settleProduction(i, clock, stress, 'sell', lot, fee, out, initial.lot) : undefined;
          if (!clock || result) {
            delayed = undefined;
            preview?.trace?.sells.push(i);
            const basis = split && !partial ? costBasis - split.basis : (costBasis * lot) / original;
            const received = result?.received ?? (fill === undefined ? out : keep(net, settlement));
            const paid = fee + failedSinceSale;
            const receiptDenominator = result?.denominator ?? denominator;
            const roundTrip = (split?.proceeds ?? 0n) + received - paid - costBasis;
            failedSinceSale = 0n;
            if (stressed) stopBuying = true;
            if (partial)
              split = {
                original,
                proceeds: (split?.proceeds ?? 0n) + received - paid,
                basis: (split?.basis ?? 0n) + basis,
                firstInput: split?.firstInput ?? lot,
                canSplitAgain: usesDepthExits(policy) && !split && lot < tokens / 2n,
              };
            else split = undefined;
            xor += received - fee;
            fees += fee;
            tokens -= lot;
            if (!partial) costBasis = single ? 0n : costBasis - basis;
            trades++;
            if (lot * maxImpact.denominator > maxImpact.numerator * receiptDenominator)
              maxImpact = { numerator: lot, denominator: receiptDenominator };
            if (!preview)
              fills.push({
                timestamp: result?.timestamp ?? timestamp,
                ...(result && { decisionAt: result.decisionAt, quotedAt: result.quotedAt }),
                side: 'sell',
                input: natural(lot, market.asset.decimals),
                output: natural(received, xorDecimals),
                ...(partial
                  ? { partial: true as const }
                  : single
                    ? { roundTripNetXor: natural(roundTrip, xorDecimals) }
                    : {}),
                fee: natural(fee, xorDecimals),
                swapFeeXor: natural(result ? result.gross - result.net : gross - net, xorDecimals),
                price: natural(pending.price, 36),
                pnlPercent: basis > 0n ? percentOf(received - paid - basis, basis) : '0.00',
                impactPercent: percentOf(lot, receiptDenominator, true),
              });
          }
        }
      }
      if (quote && trades !== priorTrades) markEquity(i, timestamp, executionSellX, executionSellT, opportunities);
    }
    if (clock) {
      markReceipt(i);
      continue;
    }
    const proceeds = markEquity(i, market.timestamps[i], sellX, sellT, opportunities);

    if (rejections) {
      if (!capped && skippedQuotes > priorSkips)
        rejections[i] = { band, close, xor, tokens, fees, trades, basis: costBasis, openedAt, x, t, proceeds };
    } else if (i < to - 1) next = propose(i, x, proceeds);
  }
  if (!clock)
    equity.push({
      timestamp: market.timestamps[to - 1],
      value: natural(final, xorDecimals),
      ...(finalMark ? { liquidation: finalMark } : {}),
    });
  if (preview) {
    preview.screen.ret = Number(final - capital) / Number(capital);
    preview.screen.trades = trades;
    preview.screen.mdd = Number(worst.numerator) / Number(worst.denominator);
    preview.screen.holding = held / (to - from);
    if (preview.chained) preview.chained.multiplier *= Number(final) / Number(capital);
  }
  return {
    ...(clock
      ? {
          missedCloses,
          failedFills,
          failedSwaps: failedFills.length,
          failedFeesXor: natural(failedFees, xorDecimals),
          pendingSwap,
        }
      : {}),
    ...(tokens ? { xorBalance: natural(xor, xorDecimals) } : {}),
    ...(window ? { skippedQuotes, saleMinimum: natural(saleMinimum, xorDecimals) } : {}),
    returnPercent: percentOf(final - capital, capital),
    drawdownPercent: percentOf(worst.numerator, worst.denominator, true),
    trades,
    fills,
    equity,
    maxImpactPercent: percentOf(maxImpact.numerator, maxImpact.denominator, true),
  };
}

/** Cumulative close sums: prefix[i] is the sum of the first i closes. */
export function prefixSums(market: QuantPrices): bigint[] {
  const prefix: bigint[] = [0n];
  for (const close of market.closeUnits) prefix.push(prefix[prefix.length - 1] + close);
  return prefix;
}

/* ------------------------------------------------------------------------------------------------
 * Walk-forward loop
 * ---------------------------------------------------------------------------------------------- */

/** Exact price change between two bars as a percentage string. */
export function quantPriceChange(market: QuantPrices, from: number, to: number): string {
  const start = market.closeUnits[from];
  return percentOf(market.closeUnits[to - 1] - start, start);
}

/** Compound fold returns exactly; each fold restarts from the same research capital. */
function chain(folds: { equity: QuantEquityPoint[]; returnPercent: string }[], capital: bigint) {
  let multiplier = { numerator: 1n, denominator: 1n };
  let peak = { numerator: 0n, denominator: 1n };
  let worst = { numerator: 0n, denominator: 1n };
  const equity: QuantEquityPoint[] = [];
  for (const fold of folds) {
    for (const point of fold.equity) {
      // Value relative to this fold's capital, scaled by the chained multiplier so far.
      const value = {
        numerator: units(point.value, 18) * multiplier.numerator,
        denominator: capital * multiplier.denominator,
      };
      if (value.numerator * peak.denominator > peak.numerator * value.denominator) peak = value;
      else {
        const drop = {
          numerator: peak.numerator * value.denominator - value.numerator * peak.denominator,
          denominator: peak.numerator * value.denominator,
        };
        if (drop.numerator * worst.denominator > worst.numerator * drop.denominator) worst = drop;
      }
      equity.push({
        timestamp: point.timestamp,
        value: natural((value.numerator * capital) / value.denominator, 18),
      });
    }
    const last = fold.equity[fold.equity.length - 1];
    multiplier = {
      numerator: multiplier.numerator * units(last.value, 18),
      denominator: multiplier.denominator * capital,
    };
  }
  return {
    returnPercent: percentOf(multiplier.numerator - multiplier.denominator, multiplier.denominator),
    drawdownPercent: worst.numerator === 0n ? '0.00' : percentOf(worst.numerator, worst.denominator, true),
    equity,
  };
}

/**
 * Chain exact replays of consecutive periods, each restarting from the research capital, into
 * one compounded return, drawdown and equity curve, exactly as the walk-forward folds are chained.
 */
export function chainQuantReplays(replays: Pick<QuantReplay, 'equity' | 'returnPercent'>[]) {
  return chain(replays, units(QUANT_CAPITAL_XOR, 18));
}

const round2 = (value: number) => Math.round(value * 10_000) / 100;

/** Fixed-parameter Tier 1 screens of both halves for the strategy map; drawing positions only. */
function atlasEntry(
  market: QuantMarket,
  candidate: QuantCandidate,
  split: number,
  costs: QuantScreenCosts,
  cache: QuantScreenCache,
  robustIds: Set<string>,
  selectedId?: string
): QuantAtlasEntry {
  const signals = screenQuantSignals(market, candidate, cache);
  const amount = Number(candidate.amount);
  const first = screenQuantReplay(market, signals, amount, 0, split, costs);
  const second = screenQuantReplay(market, signals, amount, split, market.closes.length, costs);
  const hours = market.closes.length;
  return {
    id: candidate.id,
    family: candidate.family,
    amount: candidate.amount,
    first: round2(first.ret),
    second: round2(second.ret),
    drop: round2(Math.max(first.mdd, second.mdd)),
    holding: round2((first.holding * split + second.holding * (hours - split)) / hours),
    trades: first.trades + second.trades,
    robust: robustIds.has(candidate.id),
    selected: candidate.id === selectedId,
  };
}

const cancelled = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new Error('bots.errors.stale');
};

/**
 * Run the full self-improving loop: liquidity gate, candidate generation, robust
 * selection on expanding training windows, exact blind replay of each following fold,
 * and a final selection over every hour for deployment.
 */
export async function runQuantLoop(
  archive: QuantArchive,
  costs: QuantCosts,
  options: QuantLoopOptions = {}
): Promise<QuantLoopResult> {
  exactCosts(costs);
  const candidates = generateQuantCandidates();
  const screenCosts = quantScreenCosts(costs);
  const capital = units(QUANT_CAPITAL_XOR, 18);
  const hours = archive.hours;
  const initial = Math.floor((hours * QUANT_TRAIN_PERCENT) / 100);
  const foldSize = Math.ceil((hours - initial) / QUANT_FOLDS);
  const counts = {
    candidates: candidates.length,
    markets: archive.markets.length,
    backtests: 0,
    killed: 0,
    robust: 0,
    deployable: 0,
  };
  const markets: QuantMarketResult[] = [];
  const atlas: QuantAtlasMarket[] = [];
  const familyTotals = new Map(QUANT_FAMILIES.map((family) => [family, { tested: 0, robust: 0 }]));
  const total = archive.markets.reduce(
    (sum, market) => sum + (market.medianXorDepth < QUANT_MIN_MEDIAN_XOR_DEPTH ? 1 : QUANT_FOLDS + 1),
    0
  );
  let completed = 0;
  const report = (phase: QuantPhase, market: string, fold: number) =>
    options.onProgress?.({
      phase,
      market,
      fold,
      folds: QUANT_FOLDS,
      backtests: counts.backtests,
      killed: counts.killed,
      robust: counts.robust,
      candidates: candidates.length * archive.markets.length,
      completed,
      total,
    });
  report('generate', '', 0);
  for (const market of archive.markets) {
    cancelled(options.signal);
    if (market.medianXorDepth < QUANT_MIN_MEDIAN_XOR_DEPTH) {
      counts.killed += candidates.length;
      markets.push({
        asset: market.asset,
        status: 'thin',
        medianXorDepth: market.medianXorDepth,
        folds: [],
        walkForward: null,
        final: null,
      });
      completed++;
      report('robustness', market.asset.symbol, 0);
      await options.yieldControl?.();
      continue;
    }
    const cache = createQuantScreenCache();
    const prefix = prefixSums(market);
    const folds: QuantFold[] = [];
    const foldReplays: QuantReplay[] = [];
    for (let fold = 0; fold < QUANT_FOLDS; fold++) {
      cancelled(options.signal);
      const start = initial + fold * foldSize;
      const end = Math.min(hours, start + foldSize);
      if (start >= end) break;
      report('backtest', market.asset.symbol, fold + 1);
      const chosen = select(market, candidates, start, screenCosts, cache);
      counts.backtests += chosen.backtests;
      completed++;
      report('walkforward', market.asset.symbol, fold + 1);
      const replay = chosen.candidate
        ? replayQuantCandidate(market, chosen.candidate, start, end, costs, prefix)
        : {
            returnPercent: '0.00',
            drawdownPercent: '0.00',
            trades: 0,
            fills: [],
            equity: [
              { timestamp: market.timestamps[start], value: QUANT_CAPITAL_XOR },
              { timestamp: market.timestamps[end - 1], value: QUANT_CAPITAL_XOR },
            ],
            maxImpactPercent: '0.00',
          };
      foldReplays.push(replay);
      folds.push({
        startAt: market.timestamps[start],
        endAt: market.timestamps[end - 1],
        candidateId: chosen.candidate?.id ?? null,
        family: chosen.candidate?.family ?? null,
        robust: chosen.robust,
        rejections: chosen.rejections,
        returnPercent: replay.returnPercent,
        trades: replay.trades,
        priceChangePercent: quantPriceChange(market, start, end),
      });
      await options.yieldControl?.();
    }
    report('robustness', market.asset.symbol, QUANT_FOLDS);
    const latest = select(market, candidates, hours, screenCosts, cache);
    counts.backtests += latest.backtests;
    counts.killed += latest.killed;
    counts.robust += latest.robust;
    completed++;
    report('verify', market.asset.symbol, QUANT_FOLDS);
    const chained = chain(foldReplays, capital);
    const fills = foldReplays.flatMap((replay) => replay.fills);
    const oosTrades = foldReplays.reduce((total, replay) => total + replay.trades, 0);
    const firstHour = market.timestamps[0];
    const walkForward = {
      startAt: market.timestamps[initial],
      endAt: market.timestamps[hours - 1],
      returnPercent: chained.returnPercent,
      drawdownPercent: chained.drawdownPercent,
      trades: oosTrades,
      priceChangePercent: quantPriceChange(market, initial, hours),
      // Archive hours are contiguous, so a timestamp maps directly to its close.
      equity: chained.equity.map((point) => ({
        ...point,
        price: natural(market.closeUnits[(point.timestamp - firstHour) / 3_600_000], 36),
      })),
      fills,
      cadence: quantCadence(fills, market.timestamps[initial], market.timestamps[hours - 1]),
    };
    let final: QuantMarketResult['final'] = null;
    if (latest.candidate) {
      const train = replayQuantCandidate(market, latest.candidate, 0, hours, costs, prefix);
      final = {
        candidate: latest.candidate,
        robust: latest.robust,
        train: {
          returnPercent: train.returnPercent,
          drawdownPercent: train.drawdownPercent,
          trades: train.trades,
          maxImpactPercent: train.maxImpactPercent,
        },
      };
    }
    const profitable = !chained.returnPercent.startsWith('-') && chained.returnPercent !== '0.00';
    const status: QuantMarketResult['status'] =
      final && profitable && oosTrades >= QUANT_MIN_OOS_TRADES ? 'deploy' : 'watch';
    if (status === 'deploy') counts.deployable++;
    markets.push({ asset: market.asset, status, medianXorDepth: market.medianXorDepth, folds, walkForward, final });
    atlas.push({
      market: market.asset.symbol,
      splitAt: market.timestamps[initial],
      entries: candidates.map((candidate) =>
        atlasEntry(market, candidate, initial, screenCosts, cache, latest.robustIds, latest.candidate?.id)
      ),
    });
    // Exact per-family totals at the final selection.
    for (const candidate of candidates) {
      const tally = familyTotals.get(candidate.family)!;
      tally.tested++;
      if (latest.robustIds.has(candidate.id)) tally.robust++;
    }
    await options.yieldControl?.();
  }
  report('done', '', QUANT_FOLDS);
  return {
    version: 1,
    testedAt: options.now ?? Date.now(),
    archive: {
      genesisHash: archive.genesisHash,
      denominator: archive.denominator,
      generatedAt: archive.generatedAt,
      startAt: archive.startAt,
      endAt: archive.endAt,
      hours: archive.hours,
    },
    costs: { ...costs },
    counts,
    markets,
    families: QUANT_FAMILIES.map((family) => ({ family, ...familyTotals.get(family)! })),
    atlas,
  };
}
