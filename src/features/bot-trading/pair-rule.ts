/**
 * Smart buys below a recovery price and sells the whole lot once the pool reaches the exit level and the sale pays
 * for the round trip. Smart Classic uses the 48-hour average for both levels. Smart also uses recent quartiles.
 *
 * All versions use each pool's own reserves for price impact and its completed closes to estimate a recovery.
 * Nothing is tuned to one token.
 *
 * Sizing. Take a pool with `x` XOR, let `r` be the square root of recovery price / current price, and `f` the pool
 * fee. Buying with a net input `n` and selling the tokens in the same pool at the recovery price returns
 * `r² · x · n / (x + (1 + r) · n)` XOR before the second pool fee. The profit is largest at
 *
 *     n = x · (r · (1 − f) − 1) / (1 + r)
 *
 * This is the original pair-v1 size before slippage. A smaller purchase can still meet the margin when this
 * one misses it. Only then do new reviews compare the net gain of smaller sizes at both minimum outputs.
 *
 * Amounts are integers in token base units and prices have 36 decimals. Every rounding goes against the bot. Nothing
 * here reads a clock, a wallet or the network.
 */

/** Completed hourly closes behind the average. */
export const PAIR_WINDOW = 48;
/** A sharp break from a quiet plateau can need five full days to recover. */
export const PAIR_PLATEAU_HOURS = 5 * 24;
/** Restrict an initial volatile pullback to the opening day of a two-week session. */
export const PAIR_OPENING_HOURS = 13 * 24;
/** Time needed for a sharp drop to qualify for an extended recovery. */
export const PAIR_RECOVERY_HOURS = 6 * 24;
/** V6 stops buying retests with four days left and tightens the ordinary premium in the last week. */
export const PAIR_RETEST_HOURS = 4 * 24;
export const PAIR_FADE_HOURS = 7 * 24;
/** No new positions in the final two days. V7 also stops waiting for a pullback to reverse. */
export const PAIR_EXIT_ONLY_HOURS = 2 * 24;
/** V14 can use the penultimate day for a first purchase on a confirmed discount. */
export const PAIR_FIRST_ENTRY_HOURS = 24;
/** Keep a week plus a full day to exit after an initial break below a stable floor. */
export const PAIR_FLOOR_HOURS = PAIR_FADE_HOURS + PAIR_FIRST_ENTRY_HOURS;
/** A late first order using a prior high needs half a day longer than a discount to the mean. */
export const PAIR_HIGH_ENTRY_HOURS = 36;
/** Give a repeat recovery six complete hours in a quiet market with a rising daily mean. */
export const PAIR_REPEAT_HOLD_HOURS = 6;
/** A flat repeat must have a week to recover before the final exit-only period. */
export const PAIR_EARLY_REPEAT_HOURS = PAIR_FADE_HOURS + PAIR_EXIT_ONLY_HOURS;
/** Reassess an active repeat after one full day, even if the market stays volatile. */
export const PAIR_ACTIVE_HOLD_HOURS = 24;
/** End a quiet-market premium at least half a day before expiry. */
export const PAIR_PREMIUM_HOURS = 12;
/** Pool fee of a SORA XYK swap, in basis points. It is always taken on the XOR side. */
export const PAIR_POOL_FEE_BPS = 60n;
/** Gain that the worst accepted fills must leave on the XOR spent, in basis points. */
export const PAIR_MARGIN_BPS = 300n;
/** No order may exceed this share of the pool's XOR side, in basis points. */
export const PAIR_POOL_SHARE_BPS = 1_200n;
/** No sale may move the pool by more than this, in basis points. It stays below the SDK's critical 15%. */
export const PAIR_IMPACT_BPS = 1_400n;
/** Estimated sale impact at the recovery price. The extra room up to `PAIR_IMPACT_BPS` accommodates a higher
 * exit price or liquidity that leaves the pool before the sale. */
export const PAIR_EXIT_BPS = 1_200n;
/** Smallest order, and the step that sizes are rounded down to. */
export const PAIR_MIN_ORDER = 10n ** 18n;
export const PAIR_ORDER_STEP = 10n ** 16n;
/** Hard bound on the sizing search, even when previous trades have grown the balance. */
export const PAIR_MAX_ORDER_XOR = '8';
const MAX_ORDER = BigInt(PAIR_MAX_ORDER_XOR) * 10n ** 18n;

/** Saved sessions keep their reviewed sizing rule. */
export type PairPolicy =
  | 'pair-v1'
  | 'pair-v2'
  | 'pair-v3'
  | 'pair-v4'
  | 'pair-v5'
  | 'pair-v6'
  | 'pair-v7'
  | 'pair-v8'
  | 'pair-v9'
  | 'pair-v10'
  | 'pair-v10-slow'
  | 'pair-v11'
  | 'pair-v12'
  | 'pair-v13'
  | 'pair-v14'
  | 'pair-v15'
  | 'pair-v16'
  | 'pair-v17'
  | 'pair-v18'
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28';
export const PAIR_POLICY = 'pair-v2' satisfies PairPolicy;
export const PAIR_ACTIVE_POLICY = 'pair-v28' satisfies PairPolicy;
export const PAIR_SLOW_POLICY = 'pair-v10-slow' satisfies PairPolicy;
/** Allow at least three days for a recovery after two rising closes in a volatile decline. */
export const PAIR_BOUNCE_HOURS = 72;
/** Reserve two full days and a further half day for a confirmed first recovery. */
export const PAIR_TURN_HOURS = 60;

/** Only v9 and newer approvals include an enforceable quote deadline. */
export function usesPairDeadline(
  policy?: string
): policy is
  | 'pair-v9'
  | 'pair-v10'
  | 'pair-v10-slow'
  | 'pair-v11'
  | 'pair-v12'
  | 'pair-v13'
  | 'pair-v14'
  | 'pair-v15'
  | 'pair-v16'
  | 'pair-v17'
  | 'pair-v18'
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28' {
  return policy === 'pair-v9' || policy === 'pair-v10' || usesSaleWatch(policy) || policy === PAIR_SLOW_POLICY;
}

/** Only explicit, reviewed versions use the pair ledger and live order path. */
export function isPairPolicy(policy?: string): policy is PairPolicy {
  return (
    policy === 'pair-v1' ||
    policy === PAIR_POLICY ||
    policy === 'pair-v3' ||
    policy === 'pair-v4' ||
    policy === 'pair-v5' ||
    policy === 'pair-v6' ||
    policy === 'pair-v7' ||
    policy === 'pair-v8' ||
    usesPairDeadline(policy)
  );
}

/** Delay the first executable quote by one valuation tick in a flat market after a sharp drop. */
export const PAIR_CONFIRM_MS = 2 * 60_000;

/** The sale ceiling applies to the expected tokens before slippage, with room for a better fill. */
export interface PairSizing {
  policy: PairPolicy;
  /** The original Active reviews apply their fee-based cap whenever the recovery exceeds the mean. */
  raisedRecovery?: boolean;
  /** Smart and recent Active reviews limit extra exposure above the size justified by the ordinary 48-hour average. */
  basePrice?: bigint;
  /** Limit a partial recovery or a sharp slow-fill purchase to the fee-balanced size. */
  partialRecovery?: boolean;
  /** Entry limits from v8 onward frozen at the decision close and used again with the quoted pool. */
  quoteCheck?: {
    close: bigint;
    limitRise: boolean;
    supportedDip: boolean;
    /** The smaller discount on a balanced range leaves half the usual room for network fees. */
    tightFees?: true;
    /** Require projected proceeds to recover previous failed purchases on this retry. */
    coverRetry?: true;
    /** A shallow pullback uses a smaller sizing allowance than a discounted retest. */
    shallowPullback?: true;
    /** A first recovery attempt after paying a failed buy fee. */
    retry?: true;
    /** A delayed, minimum-size retry after a single failed first order. */
    controlledRetry?: true;
    /** A first recovery signalled by two advances must be confirmed again in minute two. */
    confirmedTurn?: true;
    /** Two unchanged closes after a dip in a rising range, checked before the third minute. */
    flatRetest?: true;
    /** Risk only the fee-adjusted minimum below the low of a volatile range. */
    minimumOnly?: true;
    /** Cap an early rebound in a declining market below the stable range allowance. */
    rebound?: true;
    /** A repeat holding above the breakout floor or retesting the low at a discount. */
    supportedPullback?: true;
    /** A live retest close to the low, distinct from a pullback after a breakout. */
    discountedRetest?: true;
    supportedRange?: boolean;
    /** Let an initial two-hour drop try the fee minimum within all independent caps. */
    tryFeeMinimum?: boolean;
    extended: boolean;
    lifetime?: number;
    /** Earliest executable quote after a fall from a largely flat range. */
    waitForMs?: number;
    /** Keep the recovery window intact while the wallet prepares the purchase. */
    minimumHours?: number;
  };
  /** Paid fees before an initial purchase. Supplied by the ledger, never cached with the close. */
  failedBuyFees?: bigint;
  maxTokens?: bigint;
}

const BPS = 10_000n;

/** Check the pool-share limit at the ordinary minimum or a higher fee-adjusted floor. */
export function fitsPairMinimum(pool: PairPool, minimum = PAIR_MIN_ORDER): boolean {
  return minimum >= PAIR_MIN_ORDER && minimum <= MAX_ORDER && pool.xor * PAIR_POOL_SHARE_BPS >= minimum * BPS;
}
/** Half a percent of the close, separate from the minimum receipt on each swap. */
const QUOTE_DRIFT_BPS = 50n;
export const PAIR_HOUR_MS = 3_600_000;
/** A slow quote needs stronger evidence. Even the strongest purchase expires after ten minutes. */
export const PAIR_SLOW_QUOTE_MS = 3 * 60_000;
export const PAIR_MAX_QUOTE_MS = 10 * 60_000;
/** A purchase included from minute five onward enables extra sale checks in subsequent hours. */
export const PAIR_WATCH_MS = 5 * 60_000;
/** Leave time for the ordinary same-hour wallet checks. A later signature is still rejected. */
export const PAIR_WATCH_END_MS = PAIR_HOUR_MS - 5_000;

/** A freshly checked monitored sale can be signed across the hour only within this lifetime. */
export const PAIR_SALE_LIFETIME_MS = 30_000;

/** V27 extended the first confirmation window and accepted flat retests. */
export function usesPairFlatRetest(policy?: string): policy is 'pair-v27' | 'pair-v28' {
  return policy === 'pair-v27' || policy === PAIR_ACTIVE_POLICY;
}

/** V26 introduced confirmed turns and the order cap for a supported breakout. */
export function usesPairTurn(policy?: string): policy is 'pair-v26' | 'pair-v27' | 'pair-v28' {
  return policy === 'pair-v26' || usesPairFlatRetest(policy);
}

/** V25 introduced the shorter narrow-dip window and the confirmed minimum retry. */
export function usesPairNarrowWatch(policy?: string): policy is 'pair-v25' | 'pair-v26' | 'pair-v27' | 'pair-v28' {
  return policy === 'pair-v25' || usesPairTurn(policy);
}

/** V24 added entries after a floor break, with separate first-order and retry checks. */
export function usesPairFloorBreak(
  policy?: string
): policy is 'pair-v24' | 'pair-v25' | 'pair-v26' | 'pair-v27' | 'pair-v28' {
  return policy === 'pair-v24' || usesPairNarrowWatch(policy);
}

/** V23 introduced first rebounds and rising retests, including the two-day retry window. */
export function usesPairRebound(
  policy?: string
): policy is 'pair-v23' | 'pair-v24' | 'pair-v25' | 'pair-v26' | 'pair-v27' | 'pair-v28' {
  return policy === 'pair-v23' || usesPairFloorBreak(policy);
}

/** V22 introduced confirmed entries and retests after failed orders. */
export function usesPairConfirmedEntry(
  policy?: string
): policy is 'pair-v22' | 'pair-v23' | 'pair-v24' | 'pair-v25' | 'pair-v26' | 'pair-v27' | 'pair-v28' {
  return policy === 'pair-v22' || usesPairRebound(policy);
}

/** V21 added quiet recoveries and separate sale checks following a verified gap. */
export function usesPairQuietRecovery(
  policy?: string
): policy is 'pair-v21' | 'pair-v22' | 'pair-v23' | 'pair-v24' | 'pair-v25' | 'pair-v26' | 'pair-v27' | 'pair-v28' {
  return policy === 'pair-v21' || usesPairConfirmedEntry(policy);
}

/** V20 introduced balanced discounts, multi-day repeat entries and recovery of failed order fees. */
export function usesPairBalancedDip(
  policy?: string
): policy is
  'pair-v20' | 'pair-v21' | 'pair-v22' | 'pair-v23' | 'pair-v24' | 'pair-v25' | 'pair-v26' | 'pair-v27' | 'pair-v28' {
  return policy === 'pair-v20' || usesPairQuietRecovery(policy);
}

/** V19 added reduced entries at flat closes and watches quiet advances for a second day. */
export function usesPairQuietAdvance(
  policy?: string
): policy is
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28' {
  return policy === 'pair-v19' || usesPairBalancedDip(policy);
}

/**
 * V18 introduced the intrahour retest after a break from a plateau. Keep its
 * existing approvals on their original sizing, recovery and retry rules.
 */
export function usesPairHighRetest(
  policy?: string
): policy is
  | 'pair-v18'
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28' {
  return policy === 'pair-v18' || usesPairQuietAdvance(policy);
}

/** V17 introduced additional quote confirmation and uses finalized sale times on reentry. */
export function usesPairConfirmation(
  policy?: string
): policy is
  | 'pair-v17'
  | 'pair-v18'
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28' {
  return policy === 'pair-v17' || usesPairHighRetest(policy);
}

/** V16 introduced support checks and a fee-limited test of the range low. */
export function usesPairSupport(
  policy?: string
): policy is
  | 'pair-v16'
  | 'pair-v17'
  | 'pair-v18'
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28' {
  return policy === 'pair-v16' || usesPairConfirmation(policy);
}

/** V15 introduced the failed-order guard and shorter repeat window. */
export function usesPairRetryChecks(
  policy?: string
): policy is
  | 'pair-v15'
  | 'pair-v16'
  | 'pair-v17'
  | 'pair-v18'
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28' {
  return policy === 'pair-v15' || usesPairSupport(policy);
}

/** V14 added early intrahour retests and the conditional one-day cutoff. */
export function usesPairRetest(
  policy?: string
): policy is
  | 'pair-v14'
  | 'pair-v15'
  | 'pair-v16'
  | 'pair-v17'
  | 'pair-v18'
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28' {
  return policy === 'pair-v14' || usesPairRetryChecks(policy);
}

/** V13 and later bind the signature to a fresh sale quote and share the depth checks. */
export function usesFreshPairSale(
  policy?: string
): policy is
  | 'pair-v13'
  | 'pair-v14'
  | 'pair-v15'
  | 'pair-v16'
  | 'pair-v17'
  | 'pair-v18'
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28' {
  return policy === 'pair-v13' || usesPairRetest(policy);
}

/** Only approvals that include checking for intrahour dips can make those purchases. */
export function watchesPairDip(
  policy?: string
): policy is
  | 'pair-v12'
  | 'pair-v13'
  | 'pair-v14'
  | 'pair-v15'
  | 'pair-v16'
  | 'pair-v17'
  | 'pair-v18'
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28' {
  return policy === 'pair-v12' || usesFreshPairSale(policy);
}

/** After a sharp rise, take one more valuation tick before quoting a watched sale. */
export function pairSaleConfirmMs(
  policy: PairPolicy | undefined,
  heldHours: number,
  close: bigint,
  previous?: bigint
): number {
  // A flat hourly price after a week in the position needs a fresh valuation before selling.
  if (usesPairFloorBreak(policy) && heldHours >= PAIR_FADE_HOURS && close > 0n && previous === close)
    return PAIR_CONFIRM_MS;
  // Recheck a modest advance on the second day before approaching the wallet.
  if (
    usesPairQuietAdvance(policy) &&
    heldHours >= 24 &&
    heldHours < PAIR_EXIT_ONLY_HOURS &&
    previous !== undefined &&
    previous > 0n &&
    close * 100n >= previous * 102n &&
    close * 100n <= previous * 105n
  )
    return PAIR_WATCH_MS;
  return usesPairConfirmation(policy) &&
    heldHours >= PAIR_EXIT_ONLY_HOURS &&
    previous !== undefined &&
    close * 100n >= previous * 120n
    ? PAIR_CONFIRM_MS
    : 0;
}

/** Give the regular close-based sale the first ten minutes on new approvals. */
export function pairWatchStartMs(policy: PairPolicy | undefined, boughtAt?: number): number {
  // An inclusion in the first minute may have crossed the hour. Allow a late recheck only.
  if (usesPairConfirmation(policy) && boughtAt !== undefined && boughtAt % PAIR_HOUR_MS < 60_000)
    return PAIR_DIP_START_MS;
  return watchesPairDip(policy) ? 10 * 60_000 : PAIR_WATCH_MS;
}

/** V13 still requires a signal in the current hour. The monitored sale has its own signing deadline. */
export function pairWatchEndMs(policy: PairPolicy | undefined): number {
  if (usesFreshPairSale(policy)) return PAIR_HOUR_MS;
  return policy === 'pair-v12' ? PAIR_HOUR_MS - 10_000 : PAIR_WATCH_END_MS;
}

/** Do not chase a last-minute jump when the wallet has little time to confirm the price. */
export function allowsWatchedSale(policy: PairPolicy | undefined, age: number, close: bigint, pool: PairPool): boolean {
  return (
    age >= 0 &&
    age < pairWatchEndMs(policy) &&
    (!watchesPairDip(policy) ||
      age < PAIR_HOUR_MS - 60_000 ||
      pairPrice(pool) * 100n <= close * (usesFreshPairSale(policy) ? 130n : 110n))
  );
}

/** Monitored approvals use v11's entry checks and late-inclusion rule. */
function usesSaleWatch(
  policy?: string
): policy is
  | 'pair-v11'
  | 'pair-v12'
  | 'pair-v13'
  | 'pair-v14'
  | 'pair-v15'
  | 'pair-v16'
  | 'pair-v17'
  | 'pair-v18'
  | 'pair-v19'
  | 'pair-v20'
  | 'pair-v21'
  | 'pair-v22'
  | 'pair-v23'
  | 'pair-v24'
  | 'pair-v25'
  | 'pair-v26'
  | 'pair-v27'
  | 'pair-v28' {
  return policy === 'pair-v11' || watchesPairDip(policy);
}

/** Only the recorded inclusion time of an existing purchase can enable live sale checks. */
export function watchesPairSale(policy: string | undefined, boughtAt: number | undefined): boolean {
  return (
    usesSaleWatch(policy) &&
    boughtAt !== undefined &&
    Number.isSafeInteger(boughtAt) &&
    boughtAt > 0 &&
    (boughtAt % PAIR_HOUR_MS >= PAIR_WATCH_MS || (usesPairConfirmation(policy) && boughtAt % PAIR_HOUR_MS < 60_000))
  );
}

const PRICE = 10n ** 36n;
const ROOT = 10n ** 18n;

/** Reserves of one direct XOR pool, in base units. */
export interface PairPool {
  xor: bigint;
  token: bigint;
}

/** Value twice the session budget at the review price to set the largest approved whole-position sale. */
export function pairSaleLimit(pool: PairPool, budget: bigint): bigint {
  checkPool(pool);
  return (2n * budget * pool.token) / pool.xor;
}

/** Keep 2% of the sale allowance free for a better purchase fill. */
export function pairPurchaseLimit(saleLimit: bigint): bigint {
  return (saleLimit * 98n) / 100n;
}

/** What one round trip costs besides price impact. Network fees are in XOR base units. */
export interface PairCosts {
  buyFee: bigint;
  sellFee: bigint;
  slippageBps: bigint;
}

/** A sized purchase and its projected proceeds at the selected recovery price. */
export interface PairEntry {
  order: bigint;
  /** Fewest tokens that the purchase may deliver. */
  minimumTokens: bigint;
  /** XOR from selling those tokens at the recovery price, after both fees of the sale. */
  recovered: bigint;
}

/** Integer square root, rounded down. */
export function pairRoot(value: bigint): bigint {
  if (value < 0n) throw new Error('bots.errors.amount');
  if (value < 2n) return value;
  let x = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
  for (;;) {
    const y = (x + value / x) / 2n;
    if (y >= x) return x;
    x = y;
  }
}

function checkPool({ xor, token }: PairPool): void {
  if (typeof xor !== 'bigint' || typeof token !== 'bigint' || xor <= 0n || token <= 0n)
    throw new Error('bots.errors.quote');
}

/** XOR base units per token base unit, with 36 decimals. */
export function pairPrice(pool: PairPool): bigint {
  checkPool(pool);
  return (pool.xor * PRICE) / pool.token;
}

/** Mean of the last `PAIR_WINDOW` closes, or undefined until that many exist. */
export function pairAverage(closes: readonly bigint[]): bigint | undefined {
  if (closes.length < PAIR_WINDOW) return undefined;
  const last = closes.slice(-PAIR_WINDOW);
  if (last.some((close) => typeof close !== 'bigint' || close <= 0n)) throw new Error('bots.errors.history');
  return last.reduce((sum, close) => sum + close, 0n) / BigInt(PAIR_WINDOW);
}

/** Start checking volatile advances after the first twenty minutes. */
export const PAIR_RETRACE_START_MS = 20 * 60_000;
export const PAIR_DIP_START_MS = 50 * 60_000;
export const PAIR_DIP_END_MS = PAIR_HOUR_MS - 60_000;
export const PAIR_DIP_LIFETIME_MS = 30_000;

/** A completed range eligible for a live dip check. */
export interface PairDipRange {
  kind: 'narrow' | 'pullback' | 'breakout' | 'plateau' | 'retest' | 'support' | 'high' | 'balanced';
  /** The previous close supplies the support floor after an unusually large advance. */
  previous?: bigint;
  /** A two-step decline near the mean can retest a deeper low. */
  falling?: true;
  /** After a fast recovery, let the quote settle for five minutes. */
  rebound?: true;
  /** Verify a failed first order against the current ledger before watching this rebound. */
  retryOnly?: true;
  /** The rising daily mean permits only a small bounce after a two-step fall. */
  risingRetry?: true;
  /** An extended rise needs a second discount before a first order. */
  reversal?: true;
  /** Wait for an initial rebound from a break below all 47 prior closes. */
  firstBounce?: true;
  /** Freeze the rising-range target before waiting for a repeat quote. */
  risingTarget?: bigint;
  /** Require proof of an earlier sale in this session. */
  repeatOnly?: true;
  /** A first visit above the daily mean inherits the lower repeat projection. */
  quietSupport?: true;
  close: bigint;
  low: bigint;
  high: bigint;
  average: bigint;
}

/** After two falls through a volatile floor, require an intrahour recovery before a first order. */
function firstBounce(window: readonly bigint[], average: bigint): boolean {
  const close = window.at(-1)!;
  if (average * 100n > close * 150n || average * 100n < close * 120n || window.at(-2)! >= window.at(-3)!) return false;
  const prior = window.slice(0, -1);
  if (!prior.every((p) => p * 100n >= 120n * close) || priorMoves(prior) < 8) return false;
  const day = recentMean(window, 24),
    halfDay = recentMean(window, 12);
  return day > average && recentMean(window, 6) < halfDay && halfDay < day;
}

/** Two equal closes before a sharp decline in a range with large moves in both directions. */
function fellFromPlateau(prior: readonly bigint[], close: bigint, low: bigint, high: bigint): boolean {
  const previous = prior.at(-1)!;
  return (
    previous === prior.at(-2) &&
    previous * 100n >= close * 110n &&
    low * 100n <= close * 80n &&
    high * 100n >= close * 130n &&
    priorMoves(prior) >= 12
  );
}

/** After two declines near the mean in a volatile range, require another live discount above the low. */
function fallingRetest(window: readonly bigint[], average: bigint): boolean {
  const close = window.at(-1)!;
  const previous = window.at(-2)!;
  const prior = window.slice(0, -1);
  return (
    close < average &&
    average * 100n < close * 105n &&
    close < previous &&
    previous < window.at(-3)! &&
    priorMoves(prior) >= 18 &&
    prior.some((price) => price * 100n <= close * 90n)
  );
}

/** After two declines in a weakening, mostly flat range, wait for a live discount before re-entering. */
function quietDecline(window: readonly bigint[], average: bigint): boolean {
  const close = window.at(-1)!;
  const previous = window.at(-2)!;
  const before = window.at(-3)!;
  const prior = window.slice(0, -1);
  const day = recentMean(window, 24);
  return (
    close < previous &&
    previous * 110n <= before * 100n &&
    average * 100n >= close * 115n &&
    day < average &&
    recentMean(window, 12) < day &&
    priorMoves(prior) <= 4 &&
    prior.every((p) => p >= close) &&
    prior.slice(1).filter((p, i) => p === prior[i]).length >= 32
  );
}

/**
 * Identify a completed range worth monitoring. A first quiet support check needs a close
 * below both averages. The quote and time checks use only subsequent pool observations.
 */
export function pairDipRange(
  closes: readonly bigint[],
  policy: PairPolicy = PAIR_ACTIVE_POLICY
): PairDipRange | undefined {
  const average = pairAverage(closes);
  if (!average) return undefined;
  const window = closes.slice(-PAIR_WINDOW);
  const close = window.at(-1)!;
  const low = window.reduce((a, b) => (a < b ? a : b));
  const high = window.reduce((a, b) => (a > b ? a : b));
  if (usesPairRebound(policy) && firstBounce(window, average))
    return { kind: 'retest', close, average, high, low, firstBounce: true };
  if (usesPairFloorBreak(policy)) {
    const prior = window.slice(0, -1);
    const previous = prior.at(-1)!;
    const day = recentMean(window, 24);
    const halfDay = recentMean(window, 12);
    const recent = recentMean(window, 6);
    if (
      close === low &&
      average * 100n >= close * 115n &&
      previous < prior.at(-2)! &&
      previous * 100n >= 110n * close &&
      recent < halfDay &&
      halfDay > day &&
      day > average &&
      priorMoves(prior) >= 12 &&
      high * 100n >= 150n * close
    )
      return { kind: 'retest', close, average, high, low, retryOnly: true, risingRetry: true };
    if (
      close > average &&
      previous * 100n >= close * 110n &&
      low * 100n <= close * 75n &&
      recent > close &&
      halfDay < close &&
      day < halfDay &&
      prior.slice(-6).every((price, i, prices) => !i || price > prices[i - 1])
    )
      return { kind: 'retest', reversal: true, close, average, low, high };
  }
  // A volatile plunge far below the prior low needs a fresh rebound before a retry.
  if (
    usesPairConfirmedEntry(policy) &&
    average * 100n >= close * 150n &&
    window.at(-2)! * 100n >= close * 120n &&
    recentMean(window, 24) < average
  ) {
    const prior = window.slice(0, -1);
    if (priorMoves(prior) >= 14 && prior.every((p) => p * 100n >= close * 110n))
      return { kind: 'retest', close, average, high, low, retryOnly: true };
  }
  if (usesPairQuietRecovery(policy) && quietDecline(window, average))
    return { kind: 'pullback', low, high, average, close, repeatOnly: true };
  if (
    usesPairHighRetest(policy) &&
    close < average &&
    recentMean(window, 24) < close &&
    close < recentMean(window, 12) &&
    fellFromPlateau(window.slice(0, -1), close, low, high)
  )
    return { kind: 'high', close, high, low, average };
  if (usesPairRetryChecks(policy) && fallingRetest(window, average))
    return { kind: 'retest', close, low, high, average, falling: true };
  if (usesPairRetest(policy) && close < average) {
    const previous = window.at(-2)!;
    const prior = window.slice(0, -1);
    // A quiet low has started to recover. Wait for a small pullback late in the hour.
    if (
      previous < close &&
      average * 100n >= close * 110n &&
      prior.slice(1).filter((p, i) => p === prior[i]).length >= 32
    )
      return { kind: 'pullback', close, low, high, average };
    // After a sell-off from a volatile high, require a second discount above prior support.
    if (
      previous * 100n >= close * 110n &&
      high * 100n <= previous * 105n &&
      low * 100n <= close * 90n &&
      priorMoves(prior) >= 18
    )
      return { kind: 'retest', close, low, high, average };
  }
  const day = recentMean(window, 24);
  if (usesPairSupport(policy) && close < average && day < average) {
    const previous = window.at(-2)!;
    const moves = priorMoves(window.slice(0, -1));
    // A flat close above the daily mean can wait for the same discount as a high plateau.
    if (
      usesPairQuietAdvance(policy) &&
      moves <= 6 &&
      previous === close &&
      day < close &&
      high * 100n >= close * 110n &&
      low * 100n <= close * 85n &&
      recentMean(window, 6) > day
    )
      return { kind: 'plateau', close, low, high, average };
    // A modest rebound in a volatile range still needs a live test of the low.
    if (
      moves >= 18 &&
      previous < close &&
      previous * 102n >= close * 100n &&
      average * 100n >= close * 110n &&
      low * 100n >= close * 90n &&
      low * 100n <= close * 95n &&
      high * 100n >= close * 130n &&
      day > close
    )
      return { kind: 'narrow', close, low, high, average };
    if (moves >= 12 && previous * 110n <= close * 100n && average * 100n <= close * 105n)
      return { kind: 'retest', close, low, high, average, rebound: true };
    if (
      moves <= 6 &&
      previous * 100n >= close * 99n &&
      previous * 100n <= close * 101n &&
      high * 100n >= close * 110n &&
      low * 100n <= close * 95n
    ) {
      const quietSupport = usesPairRebound(policy) && day < close && recentMean(window, 6) >= close;
      return {
        kind: 'support',
        close,
        low,
        high,
        average,
        ...(quietSupport ? { quietSupport: true as const } : day < close && { repeatOnly: true as const }),
      };
    }
  }
  if (close * 100n < average * 98n) return undefined;
  if (close >= average && average * 102n >= low * 110n && high * 100n <= low * 110n)
    return { kind: 'narrow', close, low, high, average };
  if (usesFreshPairSale(policy) && close >= average) {
    const previous = window.at(-2)!;
    const prior = window.slice(0, -1);
    // A soft close near the mean with short-term strength can wait for a live discount.
    if (
      usesPairBalancedDip(policy) &&
      previous > close &&
      day > close &&
      close * 100n <= average * 102n &&
      low * 100n <= close * 90n &&
      high * 100n >= close * 105n &&
      recentMean(window, 6) > recentMean(window, 12)
    )
      return { kind: 'balanced', close, low, high, average };
    // Two different kinds of highs: a volatile advance or a sustained plateau.
    if (
      previous * 100n <= close * 98n &&
      low * 100n <= close * 80n &&
      high * 100n <= close * 101n &&
      priorMoves(prior) >= 18
    )
      return { kind: 'breakout', close, low, high, average, previous };
    if (
      previous === close &&
      high === close &&
      low * 100n <= close * 85n &&
      recentMean(window, 6) > recentMean(window, 12) &&
      recentMean(window, 12) > recentMean(window, 24) &&
      recentMean(window, 24) > average &&
      prior.slice(1).filter((p, i) => p === prior[i]).length >= 32
    )
      return { kind: 'plateau', close, low, high, average };
  }
  if (close <= average && low * 100n <= close * 90n && high * 100n >= close * 110n) {
    const recent = recentMean(window, 6);
    if (recentMean(window, 12) > recent && recent > day && day > average)
      return { kind: 'pullback', close, low, high, average };
  }
  return undefined;
}

/** Keep the live watcher and historical replay on the same first, retry and repeat windows. */
export function canWatchPairDip(
  policy: PairPolicy | undefined,
  range: PairDipRange,
  repeat: boolean,
  retry: boolean
): boolean {
  if (range.risingRetry)
    return usesPairFloorBreak(policy) && range.kind === 'retest' && range.retryOnly === true && retry && !repeat;
  if (range.reversal) return usesPairFloorBreak(policy) && range.kind === 'retest' && !repeat && !retry;
  if (range.firstBounce) return usesPairRebound(policy) && range.kind === 'retest' && !repeat && !retry;
  if (range.risingTarget !== undefined) return usesPairRebound(policy) && range.kind === 'retest' && repeat && !retry;
  if (range.quietSupport && (!usesPairRebound(policy) || range.kind !== 'support')) return false;
  if (range.retryOnly) return usesPairConfirmedEntry(policy) && range.kind === 'retest' && retry && !repeat;
  if (!repeat) return !range.repeatOnly;
  return (
    range.kind !== 'narrow' && range.kind !== 'high' && (range.kind !== 'balanced' || usesPairConfirmedEntry(policy))
  );
}

/** A completed sale permits another supported dip up to the ordinary two-day entry cutoff. */
export function pairDipHours(policy: PairPolicy | undefined, range: PairDipRange, repeat: boolean): number {
  if (usesPairNarrowWatch(policy) && range.retryOnly && !range.risingRetry) return PAIR_HIGH_ENTRY_HOURS;
  if (usesPairRebound(policy) && range.retryOnly) return PAIR_EXIT_ONLY_HOURS;
  if (usesPairRebound(policy) && range.firstBounce) return PAIR_FADE_HOURS;
  if (usesPairNarrowWatch(policy) && !repeat && range.kind === 'narrow' && range.close >= range.average)
    return PAIR_EXIT_ONLY_HOURS;
  if (range.kind === 'high') return PAIR_HIGH_ENTRY_HOURS;
  if (!usesPairRetryChecks(policy) || !repeat || range.kind === 'narrow') return PAIR_BOUNCE_HOURS;
  if (range.kind === 'pullback' && range.average * 100n < range.close * 110n) return PAIR_BOUNCE_HOURS;
  return PAIR_EXIT_ONLY_HOURS;
}

/** Leave a full signing window before the next hour for a late support check. */
export function pairDipEndMs(kind: PairDipRange['kind']): number {
  if (kind === 'retest' || kind === 'high') return PAIR_MAX_QUOTE_MS;
  return kind === 'support' ? PAIR_HOUR_MS - PAIR_DIP_LIFETIME_MS : PAIR_DIP_END_MS;
}

/** Check a fresh quote against the range and reject a deeper break through support. */
export function pairDipLevel(
  range: PairDipRange,
  pool: PairPool,
  age: number,
  policy: PairPolicy = PAIR_ACTIVE_POLICY,
  repeat = false,
  retry = false
): { price: bigint; sizing: PairSizing } | undefined {
  const start =
    range.kind === 'retest' || range.kind === 'high'
      ? PAIR_SLOW_QUOTE_MS
      : range.kind === 'breakout'
        ? PAIR_RETRACE_START_MS
        : PAIR_DIP_START_MS;
  if (range.kind === 'pullback' && range.repeatOnly && !usesPairQuietRecovery(policy)) return undefined;
  if (
    !canWatchPairDip(policy, range, repeat, retry) ||
    !watchesPairDip(policy) ||
    !Number.isSafeInteger(age) ||
    age < start ||
    age >= pairDipEndMs(range.kind)
  )
    return undefined;
  const close = pairPrice(pool);
  const { average, low, high } = range;
  if (range.firstBounce) {
    if (close * 100n < range.close * 110n || close * 100n > range.close * 115n) return undefined;
    const entry = priorHighEntry(policy, close, average, high, PAIR_BOUNCE_HOURS);
    // Do not increase risk to dilute high fees after a break through support.
    entry.sizing.partialRecovery = true;
    return entry;
  }
  if (range.risingTarget !== undefined) {
    if (close * BPS < range.close * (BPS - QUOTE_DRIFT_BPS) || close * BPS > range.close * (BPS + QUOTE_DRIFT_BPS))
      return undefined;
    return {
      price: range.risingTarget,
      sizing: {
        policy,
        basePrice: average,
        quoteCheck: {
          close,
          limitRise: true,
          extended: true,
          supportedDip: true,
          supportedRange: true,
          // A fresh quote near the close confirms the rebound inside a rising range.
          ...(policy === PAIR_ACTIVE_POLICY && { rebound: true as const }),
        },
      },
    };
  }
  if (range.risingRetry) {
    if (close * 100n < range.close * 101n || close * 100n > range.close * 103n) return undefined;
    const ceiling = (average * 130n) / 100n;
    return {
      price: high < ceiling ? high : ceiling,
      sizing: {
        policy,
        basePrice: average,
        quoteCheck: { close, limitRise: true, extended: true, coverRetry: true, supportedDip: true },
      },
    };
  }
  if (range.retryOnly) {
    // Require a turn, but do not chase a jump. Recover the paid fees at the ordinary mean.
    if (close * 100n < range.close * 102n || close * 100n > range.close * 105n) return undefined;
    return {
      price: average,
      sizing: {
        policy,
        quoteCheck: {
          close,
          limitRise: true,
          extended: true,
          supportedDip: false,
          minimumOnly: true,
          coverRetry: true,
          ...(usesPairNarrowWatch(policy) && { minimumHours: PAIR_HIGH_ENTRY_HOURS }),
        },
      },
    };
  }
  if (range.kind === 'high') {
    if (repeat || !usesPairHighRetest(policy) || close * 100n > range.close * 95n || close * 100n < range.close * 90n)
      return undefined;
    return priorHighEntry(policy, close, average, high, PAIR_HIGH_ENTRY_HOURS);
  }
  if (range.kind === 'balanced' && !usesPairBalancedDip(policy)) return undefined;
  if (range.kind === 'support') {
    if (
      !usesPairSupport(policy) ||
      close * 100n < low * 98n ||
      close * 100n > low * 102n ||
      close * 100n > range.close * 95n
    )
      return undefined;
  } else if (range.kind === 'retest') {
    if (
      !usesPairRetest(policy) ||
      (range.rebound && (!usesPairSupport(policy) || age < PAIR_WATCH_MS)) ||
      close < low ||
      close * 100n < range.close * (usesPairRetryChecks(policy) && (range.falling || range.rebound) ? 85n : 90n) ||
      close * 100n > range.close * (range.reversal ? 95n : 98n)
    )
      return undefined;
  } else if (range.kind === 'breakout' || range.kind === 'plateau' || range.kind === 'balanced') {
    const deep = usesPairRetest(policy) && range.previous !== undefined && range.previous * 100n <= range.close * 85n;
    const floor = range.kind === 'breakout' && !deep ? 90n : 85n;
    if (
      !usesFreshPairSale(policy) ||
      close >= average ||
      close * 100n < range.close * floor ||
      close * 100n > range.close * 95n
    )
      return undefined;
  } else if (range.kind === 'narrow') {
    if (close > low || close * 102n < low * 100n || close * 110n > average * 100n) return undefined;
  } else if (close * 100n < range.close * 95n || close * 100n > range.close * 98n) {
    return undefined;
  }
  // A repeat above the breakout level can project from the previous close.
  const floor =
    usesPairFloorBreak(policy) &&
    repeat &&
    range.kind === 'breakout' &&
    range.previous !== undefined &&
    range.previous > 0n &&
    range.previous * 100n <= range.close * 85n &&
    close * 100n >= range.previous * 105n
      ? range.previous
      : undefined;
  const discounted =
    usesPairFloorBreak(policy) &&
    repeat &&
    range.kind === 'retest' &&
    low * 110n >= close * 100n &&
    average * 100n >= close * 110n;
  // On a second visit to quiet support, allow only two quote tolerances above the observed high.
  const projection =
    (repeat || range.quietSupport) && range.kind === 'support'
      ? (high * (BPS + 2n * QUOTE_DRIFT_BPS)) / BPS
      : (high * high) / (floor ?? close);
  const ceiling = (average * 130n) / 100n;
  return {
    price: projection < ceiling ? projection : ceiling,
    sizing: {
      policy,
      basePrice: average,
      quoteCheck: {
        close,
        limitRise: true,
        extended: true,
        ...(range.reversal && { minimumOnly: true as const }),
        ...(range.kind === 'balanced' && { tightFees: true as const }),
        ...(usesPairNarrowWatch(policy) && discounted && { discountedRetest: true as const }),
        ...((floor !== undefined || discounted) && { supportedPullback: true as const }),
        // A pullback at a deeper discount can use the same allowance as a confirmed repeat.
        ...(usesPairRebound(policy) &&
          range.kind === 'pullback' &&
          ((range.repeatOnly && average * 100n >= close * (usesPairNarrowWatch(policy) ? 115n : 120n)) ||
            (usesPairFlatRetest(policy) && average * 100n >= close * 120n)) && { supportedRange: true }),
        // Keep the smaller fee allowance on a plateau still below the two-day mean.
        supportedDip:
          usesPairRetest(policy) &&
          (range.kind !== 'narrow' || (usesPairBalancedDip(policy) && range.close >= average)) &&
          !(usesPairQuietAdvance(policy) && range.kind === 'plateau' && range.close < average),
        ...(usesPairRetryChecks(policy) &&
          (range.kind === 'pullback' || range.kind === 'support') && { shallowPullback: true as const }),
        ...(usesPairSupport(policy) &&
          range.kind === 'narrow' &&
          range.close < average && { minimumOnly: true as const }),
        minimumHours: PAIR_BOUNCE_HOURS,
      },
    },
  };
}

/** Estimate a rebound from the last 48 validated hourly closes. Saved v4 sessions omit the time adjustment. */
function pullbackPrice(
  window: readonly bigint[],
  average: bigint,
  day: bigint,
  remainingHours?: number
): bigint | undefined {
  const close = window.at(-1)!;
  const previous = window.at(-2)!;
  if (close >= average || close * 100n >= previous * 98n) return undefined;
  const mean = (hours: number, prices = window) =>
    prices.slice(-hours).reduce((sum, price) => sum + price, 0n) / BigInt(hours);
  if (day * 100n > average * 105n) return undefined;
  const recent = mean(6);
  if (close > recent) return close * 100n < previous * 95n ? undefined : average;

  const min = (a: bigint, b: bigint) => (a < b ? a : b);
  const max = (a: bigint, b: bigint) => (a > b ? a : b);
  const halfDay = mean(12);
  // Mirror the dip around the lower of the previous close and the recent mean. In a slide the old mean
  // can be far out of reach, so the mirror only lowers the projection and can rule out a purchase entirely.
  const rebound = 2n * min(previous, halfDay) - close;
  if (day * 100n < average * 90n) return min(average, rebound);
  const sharp = close * 100n <= previous * 90n;
  // Only extend a sharp dip from near the high if the market has already traded near this low.
  // Mirror the price ratio about the pre-dip close and cap the projection, even for an extreme drop.
  if (
    remainingHours !== undefined &&
    remainingHours > PAIR_RECOVERY_HOURS &&
    sharp &&
    halfDay >= recent &&
    previous * 100n >= window.reduce(max) * 95n &&
    window.slice(0, -1).reduce(min) * 100n <= close * 102n
  ) {
    return min((previous * previous) / close, (average * 130n) / 100n);
  }
  // A rising day can leave the mean out of reach even on a smaller dip.
  if ((close * 100n < recent * 85n || (remainingHours !== undefined && day > average)) && rebound < average)
    return rebound;
  // A short rally has already reversed if the six-hour mean fell through the day mean
  // and even the pre-dip price was below the elevated twelve-hour mean.
  const reversed = recent < day && day < halfDay && previous < halfDay;
  if (reversed || !sharp) return average;
  // A modest bounce above the half-day mean that did not reach the two-day mean has already faded.
  if (
    remainingHours !== undefined &&
    remainingHours <= PAIR_RECOVERY_HOURS &&
    halfDay < previous &&
    previous < average &&
    close * 100n > previous * 85n
  )
    return average;

  // Only a sharp pullback can justify a premium. Bound both estimates before comparing them.
  const sorted = [...window].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const upper = min(mean(12, sorted), (average * 110n) / 100n);
  const recovery = min((halfDay * 105n) / 100n, (average * 115n) / 100n);
  return max(average, min(rebound, max(upper, recovery)));
}

/** Mean of a shorter interval inside an already validated price window. */
function recentMean(window: readonly bigint[], hours: number): bigint {
  return window.slice(-hours).reduce((sum, value) => sum + value, 0n) / BigInt(hours);
}

/**
 * V6 can enter on a return to a prior low or a pause after a sharp dip. Count volatility only
 * before this close so a single plunge cannot establish a history of large moves by itself.
 */
function retestPrice(
  window: readonly bigint[],
  average: bigint,
  day: bigint,
  remaining: number,
  repeat: boolean,
  flatHours = PAIR_RETEST_HOURS
): bigint | undefined {
  const close = window.at(-1)!;
  const previous = window.at(-2)!;
  if (close >= average || day * 100n > average * 105n) return undefined;
  const flat = close === previous;
  if (!flat && close * 100n >= previous * 98n) return undefined;
  const recent = recentMean(window, 6);
  const halfDay = recentMean(window, 12);
  const falling = day * 100n < average * 90n;
  const sharp = close * 100n <= previous * 90n;
  const min = (a: bigint, b: bigint) => (a < b ? a : b);
  const max = (a: bigint, b: bigint) => (a > b ? a : b);
  const prior = window.slice(0, -1);
  const high = prior.reduce(max);
  const low = prior.reduce(min);
  const moves = priorMoves(prior);
  const ceiling = (average * 130n) / 100n;
  const mirror = (peak: bigint) => min(ceiling, (peak * peak) / close);
  const supported = low * 100n <= close * 102n;

  // Do not spend the proceeds of a sale chasing a short bounce or a late, stretched rally.
  const bounce = previous < average && recent > halfDay && halfDay < day && day < average;
  const rally = recent > halfDay && halfDay > day && day > average;
  if (repeat && (bounce || (remaining <= PAIR_RECOVERY_HOURS && rally))) return undefined;
  if (remaining <= PAIR_RETEST_HOURS && falling && moves > 12) return undefined;

  // One flat hour is too little evidence of a floor after a drop of 15% or more.
  if (flat) {
    const peak = prior.slice(-3).reduce(max);
    if (
      remaining > flatHours &&
      supported &&
      halfDay >= recent &&
      recent > average &&
      halfDay > day &&
      day > average &&
      peak * 100n >= high * 95n &&
      close * 100n > peak * 85n &&
      close * 100n <= peak * 90n
    )
      return mirror(peak);
    return undefined;
  }

  // For a first purchase only, allow a dip after accelerating demand or a break below a stable range.
  if (!repeat && remaining > PAIR_RECOVERY_HOURS && sharp && close <= recent) {
    const accelerating = recent > halfDay && halfDay > day && high * 100n > previous * 110n;
    const stable = moves <= 2 && prior.filter((price) => price * 100n >= close * 115n).length >= 45;
    if (accelerating || stable) return mirror(previous);
  }
  // Avoid a second plunge after the prior price was already far below the high.
  if (
    close * 100n <= previous * 85n &&
    previous < recent &&
    day > halfDay &&
    halfDay > average &&
    previous * 100n < high * 90n
  )
    return undefined;
  const nearHigh =
    sharp && previous * 100n >= high * 95n && supported && halfDay >= recent && recent >= close && !falling;
  if (nearHigh && moves > 18) return undefined;
  if (nearHigh && remaining > PAIR_RECOVERY_HOURS && (day >= average || moves >= 5)) return mirror(previous);

  let price = pullbackPrice(window, average, day);
  if (price === undefined) return undefined;
  if (day > average && close <= recent) price = min(price, 2n * min(previous, halfDay) - close);
  if (remaining <= PAIR_FADE_HOURS && halfDay < previous && previous < average && close * 100n > previous * 85n)
    price = min(price, average);
  // A shallow retest of the low in a slowing market needs time to return to the upper end of the range.
  if (
    remaining > PAIR_RETEST_HOURS &&
    !falling &&
    close * 100n > previous * 97n &&
    close <= low &&
    low * 100n <= close * 103n &&
    previous <= recent &&
    recent <= halfDay &&
    halfDay <= day &&
    day <= average
  )
    return max(price, min(ceiling, (high * average) / close));
  return price;
}

/** Count moves strictly larger than 5% before the decision hour. */
function priorMoves(prior: readonly bigint[]): number {
  return prior.slice(1).filter((price, i) => price * 100n > prior[i] * 105n || price * 100n < prior[i] * 95n).length;
}

/**
 * A sale settled five to fifteen minutes into the hour may reflect a slow hourly fill.
 * Later settlements can come from a monitored quote taken well after the close.
 */
export function waitForPairReentry(
  closes: readonly bigint[],
  settledAt: number,
  netCash: bigint,
  budget: bigint,
  remainingHours: number,
  policy?: PairPolicy
): boolean {
  if (!Number.isSafeInteger(settledAt) || settledAt <= 0) return false;
  const age = settledAt % PAIR_HOUR_MS;
  if (age < PAIR_WATCH_MS || age >= PAIR_MAX_QUOTE_MS + PAIR_WATCH_MS) return false;
  const average = pairAverage(closes);
  if (!average || budget <= 0n) return true;
  const window = closes.slice(-PAIR_WINDOW);
  const close = window.at(-1)!;
  if (close >= window.at(-2)! || average * 100n < close * 120n || recentMean(window, 24) >= average) return false;
  // A slow sale followed by another steep fall needs more than five days for a repeat.
  if (
    usesPairRebound(policy) &&
    remainingHours <= PAIR_PLATEAU_HOURS &&
    average * 100n >= close * 150n &&
    window.at(-2)! * 100n >= close * 120n
  )
    return true;
  // Keep the existing crash-recovery rule only where there is time for the recovery.
  if (remainingHours > PAIR_RETEST_HOURS && average * 100n >= close * 150n) return false;
  const prior = window.slice(0, -1);
  return priorMoves(prior) <= 12 || (netCash * BPS < budget * PAIR_MARGIN_BPS && prior.every((p) => p < 2n * close));
}

/** After a failed first purchase, avoid chasing a bounce in a volatile downtrend. */
export function waitForPairRetry(
  closes: readonly bigint[],
  failedFees: bigint,
  buyFee: bigint,
  level?: PairLevel
): boolean {
  if (failedFees <= 0n) return false;
  const average = pairAverage(closes);
  if (average === undefined) return true;
  if (usesPairNarrowWatch(level?.sizing.policy) && level?.sizing.quoteCheck?.controlledRetry)
    return failedFees >= buyFee * 2n;
  const last = closes.slice(-PAIR_WINDOW);
  const prior = last.slice(0, -1);
  const close = last.at(-1)!;
  if (recentMean(last, 24) >= average || priorMoves(prior) < 12 || !prior.some((p) => p * 100n >= close * 150n))
    return false;
  return failedFees >= buyFee * 2n || prior.some((p) => p * 100n <= close * 90n);
}

/**
 * V7 keeps the v6 price unless a slide rules out entry or a first purchase has a week to recover.
 * A small, repeatedly traded range can qualify after a sustained pause. All comparisons end at the
 * decision close, including when the live order is checked again against the execution pool.
 */
function patientPrice(
  window: readonly bigint[],
  average: bigint,
  day: bigint,
  remaining: number,
  repeat: boolean
): bigint | undefined {
  const close = window.at(-1)!;
  if (close >= average || day * 100n > average * 105n) return undefined;
  const previous = window.at(-2)!;
  const recent = recentMean(window, 6);
  const halfDay = recentMean(window, 12);
  const prior = window.slice(0, -1);
  const low = prior.reduce((a, b) => (a < b ? a : b));

  // Reject a crash through a weak bounce and avoid re-entering a fading rally in the final four days.
  if (day < average) {
    if (previous > recent && previous < day && close * 100n <= previous * 80n && low * 100n < close * 110n)
      return undefined;
    if (repeat && remaining <= PAIR_RETEST_HOURS && previous > halfDay && halfDay > day) return undefined;
  }

  const price = retestPrice(window, average, day, remaining, repeat);
  if (repeat || remaining <= PAIR_FADE_HOURS) {
    // Do not rely on an above-average recovery while every shorter average is falling.
    if (
      price !== undefined &&
      price > average &&
      close * 100n < average * 90n &&
      previous < recent &&
      recent < halfDay &&
      halfDay < day &&
      day < average &&
      priorMoves(prior) <= 12
    )
      return undefined;
    return price;
  }

  const high = prior.reduce((a, b) => (a > b ? a : b));
  const ceiling = (average * 130n) / 100n;
  const project = (distance: bigint) => {
    const projection = average + 2n * distance;
    const capped = projection < ceiling ? projection : ceiling;
    return price !== undefined && price > capped ? price : capped;
  };

  // After two drops in a narrow range, wait for twelve non-declining hours and a close above the day mean.
  if (
    close > day &&
    high * 100n <= low * 115n &&
    window.slice(-12).every((value, i) => value >= window[window.length - 13 + i]) &&
    prior.slice(1).filter((value, i) => value * 100n <= prior[i] * 90n).length >= 2
  )
    return project(high - low);

  // Require swings or support when the previous close is 10–12% above the current close.
  if (
    previous > recent &&
    close <= recent &&
    close * 100n >= average * 85n &&
    previous * 100n >= close * 110n &&
    previous * 100n <= close * 112n
  ) {
    const swings = recent < day && day < average && priorMoves(prior) >= 3;
    const retest = day > average && previous === high && close <= low && low * 100n <= close * 102n;
    if (swings || retest) return project(previous - close);
  }
  return price;
}

/**
 * An old close leaves less time to react to a reversal. Only accept a late quote with
 * more than four days to exit, and either a confined range or evidence of a recovery.
 * Use only observations available at the close. The live pool is checked separately.
 */
function timedRecovery(
  policy:
    | 'pair-v9'
    | 'pair-v10'
    | 'pair-v10-slow'
    | 'pair-v11'
    | 'pair-v12'
    | 'pair-v13'
    | 'pair-v14'
    | 'pair-v15'
    | 'pair-v16'
    | 'pair-v17'
    | 'pair-v18'
    | 'pair-v19'
    | 'pair-v20'
    | 'pair-v21'
    | 'pair-v22'
    | 'pair-v23'
    | 'pair-v24'
    | 'pair-v25'
    | 'pair-v26'
    | 'pair-v27'
    | 'pair-v28',
  history: {
    prior: readonly bigint[];
    close: bigint;
    average: bigint;
    day: bigint;
    halfDay: bigint;
    recent: bigint;
    high: bigint;
    low: bigint;
  },
  remaining: number,
  repeat: boolean,
  price: bigint
): { price: bigint; lifetime: number; minimumHours?: number; prompt?: boolean; rebound?: boolean } {
  const { prior, close, average, day, halfDay, recent, high, low } = history;
  const previous = prior.at(-1)!;
  const before = prior.at(-2)!;
  const moves = priorMoves(prior);
  const narrow = high * 100n <= low * 120n;
  const sharp = close * 100n <= previous * 90n;
  const sliding = recent < halfDay && halfDay < day;
  const supported = low * 100n <= close * 102n;
  const ceiling = (average * 130n) / 100n;
  let projection = 0n;
  let urgent = false;

  // A single move followed by a stable upper range can qualify again after a sale.
  if (day > average && moves === 1 && close * 100n >= low * 110n && high * 100n <= close * 102n && halfDay <= close)
    projection = (close * high * high) / (low * low);
  // Re-enter a narrow decline only on a rising close with room back to the previous high.
  else if (
    usesPairHighRetest(policy) &&
    repeat &&
    remaining > PAIR_RETEST_HOURS &&
    narrow &&
    sliding &&
    day > average &&
    close > previous &&
    high * 100n >= close * 115n
  ) {
    const rebound = (high * high) / close;
    if (rebound > price && ceiling > price)
      return {
        price: rebound < ceiling ? rebound : ceiling,
        lifetime: PAIR_MAX_QUOTE_MS + 1,
        minimumHours: PAIR_RETEST_HOURS,
        rebound: true,
      };
  } else if (!repeat && day > average) {
    // A second fall onto support or a reversal after large swings needs a prompt quote.
    const second = sharp && previous > recent && before * 100n >= previous * 110n && low <= close;
    const swing = moves >= 8 && halfDay > day && halfDay > recent && low * 100n <= close * 80n;
    const newLow = moves <= 2 && low === previous && close < previous && narrow && sliding;
    if (second) projection = (previous * previous) / close;
    else if (swing || newLow) projection = (high * high) / close;
    urgent = second || swing;
  } else if (!repeat && day < average) {
    // Require a recent peak or a first uptick after six quiet hours near the new low.
    const pullback =
      remaining > PAIR_FADE_HOURS &&
      moves >= 4 &&
      close <= previous &&
      sliding &&
      prior.slice(-3).includes(high) &&
      low * 100n >= close * 95n;
    const uptick =
      moves === 1 &&
      narrow &&
      average * 100n >= close * 110n &&
      close > previous &&
      prior.slice(-6).every((value) => value * 100n >= close * 99n && value * 100n <= close * 101n);
    if (pullback || uptick) projection = (high * high) / close;
    else if (
      remaining > PAIR_RETEST_HOURS &&
      moves <= 1 &&
      sharp &&
      halfDay > day &&
      halfDay > recent &&
      low * 100n >= close * 105n
    ) {
      projection = (previous * previous) / close;
      urgent = true;
    }
  }
  if (projection > ceiling) projection = ceiling;
  if (projection > price) {
    price = projection;
    if (urgent) return { price, lifetime: 2 * 60_000 };
  }

  if (watchesPairDip(policy)) {
    // A retest has to stay inside a previously traded rising range. A late rebound
    // after a volatile slide needs two successive rises and a substantial discount.
    const retest = repeat && sharp && narrow && low <= close && halfDay > recent && recent > day && day > average;
    const rebound =
      remaining <= PAIR_BOUNCE_HOURS &&
      moves >= 18 &&
      sliding &&
      day < average &&
      close < day &&
      average * 100n >= close * 120n &&
      close > previous &&
      previous > before;
    if (retest || rebound) {
      const projected = (high * high) / close;
      const capped = projected > ceiling ? ceiling : projected;
      if (capped > price) return { price: capped, lifetime: 2 * 60_000, prompt: true };
    }
  }

  if (usesSaleWatch(policy) && !repeat) {
    // Either a two-hour drop in a volatile market or a sustained pause after a quiet slide.
    const falling =
      moves >= 18 &&
      close < previous &&
      previous < before &&
      average * 100n >= close * 120n &&
      (recent > halfDay || before * 100n >= previous * 110n);
    const paused =
      remaining <= PAIR_RETEST_HOURS &&
      moves <= 2 &&
      narrow &&
      sliding &&
      day < average &&
      close === previous &&
      previous === before &&
      high * 100n >= close * 115n;
    if (falling || paused) {
      const projected = (high * high) / close;
      const capped = projected > ceiling ? ceiling : projected;
      if (capped > price) return { price: capped, lifetime: 2 * 60_000, prompt: true };
    }
  }

  if (policy === 'pair-v10' || usesSaleWatch(policy)) {
    // These extra rebounds require a prompt quote. The slow profile never uses them.
    const quietBreak =
      moves <= 4 &&
      day < average &&
      recent > halfDay &&
      recent < day &&
      previous * 100n >= close * 108n &&
      low * 100n >= close * 105n;
    const rebound =
      remaining > PAIR_BOUNCE_HOURS &&
      moves >= 18 &&
      day < average &&
      sliding &&
      close < day &&
      close > previous &&
      previous > before;
    const flush = moves >= 18 && low === previous && close < previous && recent > halfDay && recent < day;
    const rollover =
      !repeat &&
      day > average &&
      halfDay > recent &&
      ((moves >= 8 && sharp && recent > day) ||
        (moves <= 4 && halfDay > day && close === previous && close === before && high * 100n >= close * 115n));
    if ((!repeat || remaining > PAIR_BOUNCE_HOURS) && (quietBreak || rebound || flush || rollover)) {
      const projected = (high * high) / close;
      const capped = projected > ceiling ? ceiling : projected;
      if (capped > price)
        return {
          price: capped,
          lifetime: 2 * 60_000,
          ...((repeat || rebound) && { minimumHours: PAIR_BOUNCE_HOURS }),
        };
    }
  }

  const range = narrow && average * 100n <= close * 120n && recent !== halfDay && (supported || moves >= 3);
  const reversal = low <= close && halfDay > recent && recent > day && day > average;
  const momentum = moves >= 10 && low * 100n <= close * 90n && recent > halfDay;
  const discount = moves >= 3 && average * 100n >= close * 150n && previous * 100n >= close * 120n;
  const bounce = moves >= 2 && before <= previous && previous < recent && sliding;
  const active = moves >= 12 && recent >= halfDay && supported;
  const retest = moves >= 15 && low * 100n >= close * 95n && low * 100n <= close * 110n;
  const durable = range || reversal || momentum || (day < average && (discount || bounce || active || retest));
  // The slow profile assumes delayed execution even on a fresh quote. A falling market
  // must have shown both repeated moves and a variety of prices, not just two alternating levels.
  const late =
    remaining > PAIR_RETEST_HOURS &&
    durable &&
    (policy !== PAIR_SLOW_POLICY || close >= previous || (moves >= 6 && new Set(prior).size >= 30));
  // The archive admits quotes at exactly ten minutes. The signing deadline is exclusive.
  return { price, lifetime: late ? PAIR_MAX_QUOTE_MS + 1 : PAIR_SLOW_QUOTE_MS };
}

/** Exclusive age limit for this purchase, measured from the completed UTC hour to the quote. */
export function pairBuyLifetimeMs(sizing: PairSizing, pool: PairPool): number {
  if (!usesPairDeadline(sizing.policy)) return PAIR_HOUR_MS;
  const check = sizing.quoteCheck;
  if (!check || !check.lifetime) return 0;
  // On late quotes, apply the existing drift limit in both directions.
  return pairPrice(pool) * BPS > check.close * (BPS + QUOTE_DRIFT_BPS)
    ? Math.min(check.lifetime, PAIR_SLOW_QUOTE_MS)
    : check.lifetime;
}

/** Cap a prior high at 130% of the mean. Intrahour observations have their own shorter signing window. */
function priorHighEntry(
  policy: PairPolicy,
  close: bigint,
  average: bigint,
  high: bigint,
  minimumHours: number
): { price: bigint; sizing: PairSizing } {
  const minimumOnly = usesPairQuietAdvance(policy) && minimumHours === PAIR_FADE_HOURS;
  const ceiling = (average * 130n) / 100n;
  return {
    price: high < ceiling ? high : ceiling,
    sizing: {
      policy,
      basePrice: average,
      quoteCheck: {
        close,
        lifetime: minimumOnly ? PAIR_SLOW_QUOTE_MS : PAIR_CONFIRM_MS,
        ...(minimumOnly && { minimumOnly: true as const, tryFeeMinimum: true }),
        minimumHours,
        extended: true,
        limitRise: true,
        supportedDip: true,
      },
    },
  };
}

/**
 * From v8, use the same price at the close and the quote. Carry the close separately to reject
 * a moving quote before submission. Nothing here uses a fill price to decide whether to trade.
 */
function checkedEntry(
  policy:
    | 'pair-v8'
    | 'pair-v9'
    | 'pair-v10'
    | 'pair-v10-slow'
    | 'pair-v11'
    | 'pair-v12'
    | 'pair-v13'
    | 'pair-v14'
    | 'pair-v15'
    | 'pair-v16'
    | 'pair-v17'
    | 'pair-v18'
    | 'pair-v19'
    | 'pair-v20'
    | 'pair-v21'
    | 'pair-v22'
    | 'pair-v23'
    | 'pair-v24'
    | 'pair-v25'
    | 'pair-v26'
    | 'pair-v27'
    | 'pair-v28',
  window: readonly bigint[],
  average: bigint,
  day: bigint,
  remaining: number,
  repeat: boolean,
  pool?: PairPool
): { price: bigint; sizing: PairSizing } | undefined {
  const close = window.at(-1)!;
  const previous = window.at(-2)!;
  const before = window.at(-3)!;
  const late = remaining <= PAIR_EXIT_ONLY_HOURS;
  if (usesPairRetryChecks(policy) && fallingRetest(window, average)) return undefined;
  if (
    close >= average ||
    day * 100n > average * 105n ||
    (late && (!usesPairRetest(policy) || repeat || remaining <= PAIR_FIRST_ENTRY_HOURS))
  )
    return undefined;
  // A second decline after a 10% fall can take the two-hour loss to 35% or more.
  if (close < previous && previous * 100n <= before * 90n && close * 100n <= before * 65n) return undefined;

  const prior = window.slice(0, -1);
  const high = prior.reduce((a, b) => (a > b ? a : b));
  const low = prior.reduce((a, b) => (a < b ? a : b));
  const recent = recentMean(window, 6);
  const halfDay = recentMean(window, 12);
  if (usesPairRetryChecks(policy) && priorMoves(prior) >= 6) {
    // Two consecutive large drops offer little cushion when the mean is still close.
    const sliding = close * 110n <= previous * 100n && previous * 110n <= before * 100n;
    if (sliding && average * 100n < close * 110n) return undefined;
    // A new low after a flat quote is less reliable when most closes were unchanged.
    if (
      previous === before &&
      low > close &&
      day < average &&
      average * 100n >= close * 120n &&
      prior.slice(1).filter((price, i) => price === prior[i]).length >= 24
    )
      return undefined;
  }
  // Avoid buying a sharp break below a half-day plateau close to expiry.
  if (
    usesPairConfirmedEntry(policy) &&
    !repeat &&
    remaining <= PAIR_PLATEAU_HOURS &&
    close < low &&
    previous * 100n >= close * 120n &&
    prior.slice(-12).every((p) => p === previous) &&
    priorMoves(prior) <= 4
  )
    return undefined;
  const repeatedHigh = usesPairRetest(policy) && fellFromPlateau(prior, close, low, high);
  // Require the additional discount on the live pool before committing the first order.
  if (usesPairHighRetest(policy) && !repeat && repeatedHigh && day < close && close < halfDay) return undefined;
  // A late two-step drop below a quiet range can target the mean only.
  if (
    late &&
    usesPairFloorBreak(policy) &&
    previous < before &&
    day * 100n <= average * 101n &&
    day * 100n >= average * 95n &&
    low * 100n >= close * 110n &&
    average * 100n >= close * 120n &&
    high * 100n <= low * 120n &&
    priorMoves(prior) <= 3
  )
    return {
      price: average,
      sizing: {
        policy,
        partialRecovery: true,
        quoteCheck: {
          close,
          lifetime: PAIR_SLOW_QUOTE_MS,
          extended: false,
          limitRise: true,
          supportedDip: false,
          minimumHours: PAIR_FIRST_ENTRY_HOURS,
        },
      },
    };
  // Give a first order less recovery time only below the entire previous range in a quiet market.
  if (
    late &&
    (day >= average ||
      low * 100n < close * 110n ||
      average * 100n < close * 120n ||
      high * 100n > low * 130n ||
      priorMoves(prior) > 4)
  )
    return undefined;
  if (watchesPairDip(policy) && day < average) {
    // Avoid projecting a rebound from an immobile low or a crash below a declining range.
    const stalled =
      previous === close &&
      halfDay === close &&
      low === close &&
      day * 100n <= close * 101n &&
      average * 100n <= close * 105n;
    const breakdown =
      recent < halfDay &&
      halfDay < day &&
      low * 100n >= close * 120n &&
      high * 100n > low * 120n &&
      priorMoves(prior) <= 4;
    // After three rising closes in a volatile decline, require the same discount as a late rebound.
    const chase =
      recent < halfDay &&
      halfDay < day &&
      average * 100n < close * 120n &&
      close > previous &&
      previous > before &&
      before > window.at(-4)! &&
      priorMoves(prior) >= 18;
    if (stalled || breakdown || chase) return undefined;
  }
  // A break from a flat top while momentum fades can still be far above recent support.
  if (
    usesFreshPairSale(policy) &&
    !repeat &&
    previous === before &&
    low * 100n <= close * 90n &&
    previous * 100n > close * 110n &&
    halfDay > recent &&
    recent > day &&
    day > average
  )
    return undefined;
  // A new low below a quiet rising range offers little evidence for another recovery near expiry.
  if (
    (policy === 'pair-v10' || usesSaleWatch(policy)) &&
    repeat &&
    remaining <= PAIR_RETEST_HOURS &&
    day > average &&
    low * 100n >= close * 105n &&
    priorMoves(prior) <= 2
  )
    return undefined;
  const tight = high * 100n <= low * 110n;
  const sharp = close * 100n <= previous * 90n;
  const supported = low * 100n <= close * 102n;
  // After a sale, avoid buying another sharp drop from a mostly unchanged plateau near expiry.
  if (
    usesSaleWatch(policy) &&
    repeat &&
    remaining <= (day < average ? PAIR_RECOVERY_HOURS : PAIR_BOUNCE_HOURS) &&
    sharp &&
    previous === before &&
    halfDay > recent &&
    recent > day &&
    prior.slice(1).filter((value, i) => value === prior[i]).length >= 32
  )
    return undefined;
  // With limited depth, require two observed closes at or above the target and
  // at least four days to recover. Never extrapolate past the second high.
  const capacity = pool ? pool.xor * PAIR_POOL_SHARE_BPS : 0n;
  if (
    usesSaleWatch(policy) &&
    !repeat &&
    pool &&
    capacity < (usesFreshPairSale(policy) ? 3n : 2n) * PAIR_MIN_ORDER * BPS &&
    remaining > PAIR_RETEST_HOURS
  ) {
    const moves = priorMoves(prior);
    const modestRise = close > previous && close * 100n <= previous * 110n;
    const original =
      capacity < 2n * PAIR_MIN_ORDER * BPS && modestRise && average * 100n >= close * 115n && moves >= 12;
    const plateau = previous === high && before === high && low * 100n >= close * 110n && day > average;
    const bounce =
      previous === low &&
      modestRise &&
      average * 100n >= close * 120n &&
      moves >= 6 &&
      recent < halfDay &&
      halfDay < day;
    const retest =
      moves >= 5 &&
      recent < halfDay &&
      halfDay > day &&
      day < average &&
      close * 100n <= previous * 85n &&
      low * 100n >= close * 105n &&
      previous > before;
    if (original || (usesFreshPairSale(policy) && (plateau || bounce || retest))) {
      const secondHigh = [...prior].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))[1];
      const ceiling = (average * 130n) / 100n;
      let price = secondHigh < ceiling ? secondHigh : ceiling;
      if (usesFreshPairSale(policy)) {
        // A higher recovery price leaves fewer tokens in the pool. Limit the estimate
        // to one where even the minimum order can still exit within the planned impact.
        const tokens = pairBuy(pool, PAIR_MIN_ORDER) + 1n;
        const depth = (tokens * (BPS - PAIR_EXIT_BPS) + PAIR_EXIT_BPS - 1n) / PAIR_EXIT_BPS;
        const limit = (pairPrice(pool) * pool.token * pool.token) / (depth * depth);
        if (price > limit) price = limit;
        if (price <= close) return undefined;
      }
      return {
        price,
        sizing: {
          policy,
          basePrice: average,
          quoteCheck: {
            close,
            lifetime: 2 * 60_000,
            minimumHours: PAIR_RETEST_HOURS,
            limitRise: true,
            extended: false,
            supportedDip: false,
          },
        },
      };
    }
  }
  const rising = usesPairRetryChecks(policy) && repeatedHigh && !repeat && !late && halfDay > day && day < average;
  // A small uptick at the range low after a sharp drop needs at least six days to recover.
  if (
    usesPairRetryChecks(policy) &&
    remaining > PAIR_RECOVERY_HOURS &&
    previous === low &&
    previous < close &&
    previous * 110n <= before * 100n &&
    close * 100n <= low * 102n &&
    high * 100n <= low * 120n &&
    average * 100n >= close * 110n &&
    day < average &&
    priorMoves(prior) >= 4
  ) {
    const projection = (high * high) / close;
    const ceiling = (average * 130n) / 100n;
    const supported =
      usesPairNarrowWatch(policy) &&
      remaining > PAIR_FADE_HOURS &&
      prior.slice(-24).some((p) => p * 100n >= high * 98n);
    return {
      price: supported || projection >= ceiling ? ceiling : projection,
      sizing: {
        policy,
        basePrice: average,
        quoteCheck: {
          close,
          lifetime: PAIR_SLOW_QUOTE_MS,
          minimumHours: PAIR_RECOVERY_HOURS,
          ...(supported && { supportedRange: true }),
          extended: true,
          limitRise: true,
          supportedDip: true,
        },
      },
    };
  }
  // After six equal highs, cap the recovery at one prior range above the mean.
  if (
    usesPairNarrowWatch(policy) &&
    !repeat &&
    remaining > PAIR_RETEST_HOURS &&
    remaining <= PAIR_EARLY_REPEAT_HOURS &&
    day < average &&
    low < average &&
    day * 100n >= average * 99n &&
    high * 100n <= low * 110n &&
    high * 100n >= close * 115n &&
    low * 100n >= close * 105n &&
    prior.slice(-6).every((p) => p === high) &&
    priorMoves(prior) <= 3
  ) {
    const price = average + high - low;
    return {
      price,
      sizing: {
        policy,
        basePrice: average,
        partialRecovery: true,
        quoteCheck: {
          close,
          lifetime: PAIR_SLOW_QUOTE_MS,
          extended: true,
          limitRise: false,
          supportedDip: false,
          minimumHours: PAIR_RETEST_HOURS,
        },
      },
    };
  }
  const patient = patientPrice(window, average, day, remaining, repeat) ?? 0n;
  let price = patient;
  let extendedRepeat = false;
  const earlyRepeat =
    usesPairBalancedDip(policy) && repeat && remaining > PAIR_EARLY_REPEAT_HOURS && close === previous && day > average;
  if ((!repeat && (sharp || close === previous)) || earlyRepeat) {
    const early = remaining > PAIR_FADE_HOURS;
    const lastSix = prior.slice(-6);
    const peak = lastSix.reduce((a, b) => (a > b ? a : b));
    let extension = 0n;
    if (day >= average) {
      // Require several observations near this low, or a break from the high with a week to recover.
      if (
        high * 100n <= low * 120n &&
        peak * 100n >= close * 110n &&
        peak * 100n <= close * 115n &&
        prior.filter((value) => value * 100n <= close * 102n).length >= 5
      )
        extension = (peak * peak) / close;
      else if (early && previous === high && close * 100n <= previous * 85n && !supported)
        extension = (high * high) / close;
    } else {
      const moves = priorMoves(prior);
      // A flat price alone cannot confirm a recovery after a larger crash.
      const settled =
        high * 100n >= close * 110n &&
        high * 100n <= close * 120n &&
        moves <= 2 &&
        prior.slice(-12).every((value) => value === close);
      const rangeBreak =
        sharp &&
        close * 100n >= previous * 85n &&
        high * 100n <= low * 101n &&
        lastSix.every((value) => value === previous);
      // A long pause after a drop or a new break from a flat range can use the earlier high.
      if (day * 100n >= average * 90n && (settled || rangeBreak)) extension = (high * high) / close;
      else if (sharp) {
        const pullback =
          early &&
          tight &&
          previous > recent &&
          previous < average &&
          previous * 100n <= close * 120n &&
          low * 100n >= close * 105n;
        const rebound = supported && halfDay > day && moves <= 4 && previous * 100n <= close * 115n;
        if (pullback || rebound) extension = average + 2n * (previous - close);
      }
    }
    const ceiling = (average * 130n) / 100n;
    if (extension > ceiling) extension = ceiling;
    if (extension > price) {
      price = extension;
      extendedRepeat = earlyRepeat;
    }
  }
  const timed = usesPairDeadline(policy)
    ? timedRecovery(policy, { prior, close, average, day, halfDay, recent, high, low }, remaining, repeat, price)
    : undefined;
  if (policy === PAIR_SLOW_POLICY && (!timed || timed.lifetime <= PAIR_SLOW_QUOTE_MS)) return undefined;
  if (timed) price = timed.price;
  if (late && (price > average || price > patient)) return undefined;
  // After two identical highs break, use only a recovery already seen in this volatile range.
  if (rising || (repeatedHigh && remaining > PAIR_BOUNCE_HOURS && price > close && price <= average))
    return priorHighEntry(policy, close, average, high, rising ? PAIR_EXIT_ONLY_HOURS : PAIR_BOUNCE_HOURS);
  if (usesPairQuietAdvance(policy) && !late && previous * 100n >= close * 120n && low * 100n <= close * 90n) {
    // A sharp drop in a volatile but rising market gets one fee-minimum order size.
    if (
      !repeat &&
      remaining > PAIR_FADE_HOURS &&
      price > close &&
      recent < day &&
      halfDay > day &&
      day > average &&
      priorMoves(prior) >= 18
    )
      return priorHighEntry(policy, close, average, high, PAIR_FADE_HOURS);
    // After a sale, a deep discount and a recovering six-hour mean can justify a return to the ordinary mean.
    if (
      repeat &&
      price <= close &&
      average * 100n >= close * 140n &&
      day < average &&
      recent > halfDay &&
      priorMoves(prior) >= 8
    )
      return {
        price: average,
        sizing: {
          policy,
          quoteCheck: { close, lifetime: PAIR_SLOW_QUOTE_MS, extended: false, limitRise: true, supportedDip: false },
        },
      };
  }
  // In a volatile decline, test only the fee minimum after a repeated close gives way near support.
  if (
    usesPairBalancedDip(policy) &&
    !repeat &&
    remaining > PAIR_FADE_HOURS &&
    price > close &&
    previous === before &&
    previous * 100n >= close * 110n &&
    low * 100n >= close * 95n &&
    day < average &&
    recent < halfDay &&
    halfDay > day &&
    priorMoves(prior) >= 18
  )
    return priorHighEntry(policy, close, average, high, PAIR_FADE_HOURS);
  // Recheck a break below two equal closes inside a quiet range, or a sharp drop below the old low.
  const confirmCrash =
    usesPairBalancedDip(policy) &&
    remaining > (repeat ? PAIR_RETEST_HOURS : PAIR_FADE_HOURS) &&
    previous === low &&
    previous * 100n >= close * 120n &&
    day < average &&
    average * 100n >= close * 150n &&
    priorMoves(prior) >= 10;
  const confirmRange =
    usesPairBalancedDip(policy) &&
    remaining > PAIR_RETEST_HOURS &&
    previous === before &&
    previous * 100n >= close * 110n &&
    low < close &&
    previous > average &&
    previous > day &&
    previous > recent &&
    previous < high &&
    day > close &&
    priorMoves(prior) <= 6;
  // A new low after two equal closes above the mean needs an additional valuation tick.
  const confirmLow =
    usesPairQuietAdvance(policy) &&
    remaining > PAIR_RETEST_HOURS &&
    day < average &&
    previous === before &&
    previous > average &&
    previous * 100n >= close * 110n &&
    low > close &&
    recent > halfDay;
  // A steep pullback against a weakening day needs one more valuation tick near support.
  const confirmPullback =
    usesPairHighRetest(policy) &&
    remaining > PAIR_RETEST_HOURS &&
    close * 100n <= previous * 80n &&
    recent > average &&
    day < average &&
    low * 100n >= close * 90n;
  if (price <= close) return undefined;
  const confirmPlateau =
    usesPairConfirmation(policy) &&
    timed &&
    timed.lifetime > PAIR_SLOW_QUOTE_MS &&
    previous * 100n >= close * 110n &&
    day > average &&
    previous < day &&
    prior.slice(1).filter((p, i) => p === prior[i]).length >= 30;
  // On a break from a stable plateau, give the quote another minute to confirm a still orderly range.
  const confirmFlatBreak =
    usesPairQuietRecovery(policy) &&
    remaining > PAIR_FADE_HOURS &&
    low * 100n >= close * 115n &&
    previous > average &&
    day < average &&
    prior.slice(-12).every((price) => price * 100n >= previous * 99n && price * 100n <= previous * 101n) &&
    priorMoves(prior) <= 4;
  const confirmFirst = !repeat && (confirmFlatBreak || confirmRange || confirmLow || confirmPullback || confirmPlateau);
  const sizing: PairSizing = {
    policy,
    quoteCheck: {
      close,
      ...(timed && { lifetime: timed.lifetime }),
      ...(timed &&
        timed.lifetime > PAIR_CONFIRM_MS &&
        (confirmCrash || confirmFirst) && { waitForMs: PAIR_CONFIRM_MS }),
      ...(timed?.minimumHours && { minimumHours: timed.minimumHours }),
      ...(extendedRepeat && { minimumHours: PAIR_EARLY_REPEAT_HOURS }),
      ...(late && { minimumHours: PAIR_FIRST_ENTRY_HOURS, lifetime: PAIR_SLOW_QUOTE_MS }),
      extended: price > patient || (!repeat && confirmFlatBreak && price > average),
      ...(!repeat && timed?.prompt && close < previous && { tryFeeMinimum: true }),
      limitRise:
        late ||
        timed?.prompt === true ||
        timed?.rebound === true ||
        (watchesPairDip(policy) && price < average && day * 100n < average * 90n && sharp && low > close) ||
        policy === PAIR_SLOW_POLICY ||
        (recent <= halfDay && close * 100n >= average * 75n && !tight),
      ...((policy === 'pair-v10' || usesSaleWatch(policy) || policy === PAIR_SLOW_POLICY) &&
        day > average &&
        low <= close &&
        (!timed?.rebound ||
          (usesPairConfirmedEntry(policy) &&
            low * 100n >= close * 98n &&
            prior.slice(-6).every((p) => p * 100n >= close * 99n && p * 100n <= close * 101n))) &&
        high * 100n <= low * 120n && { supportedRange: true }),
      ...(timed?.rebound && { rebound: true as const }),
      // A quiet plateau can support a return inside the range. Keep the smaller order after a drop of 20% or more.
      supportedDip:
        (sharp && supported && previous * 100n >= high * 95n) ||
        (usesPairFlatRetest(policy) &&
          sharp &&
          close * 100n > previous * 80n &&
          day > average &&
          average * 100n >= close * 115n &&
          price <= high &&
          price <= patient &&
          priorMoves(prior) <= 4 &&
          prior
            .slice(-6)
            .every(
              (p) => p * BPS >= previous * (BPS - QUOTE_DRIFT_BPS) && p * BPS <= previous * (BPS + QUOTE_DRIFT_BPS)
            )),
    },
  };
  if (price > average) sizing.basePrice = average;
  if (
    (price < average && day * 100n < average * 90n) ||
    (policy === PAIR_SLOW_POLICY && close * 100n <= previous * 70n)
  )
    sizing.partialRecovery = true;
  return { price, sizing };
}

/**
 * A jump out of six quiet hours can sell immediately. In a volatile window, let a second
 * rising hour at a new high run, with a shorter wait near expiry. All sales still need the
 * usual level, fee coverage and impact checks.
 */
function breakoutAction(window: readonly bigint[], remaining: number): 'sell' | 'wait' | undefined {
  const close = window.at(-1)!;
  const previous = window.at(-2)!;
  if (close * 100n >= previous * 120n) {
    const six = window.slice(-7, -1);
    const low = six.reduce((a, b) => (a < b ? a : b));
    if (six.every((value) => value * 100n <= low * 101n)) return 'sell';
  }
  if (
    remaining > PAIR_EXIT_ONLY_HOURS &&
    (remaining > PAIR_RETEST_HOURS || close * 100n >= previous * 105n) &&
    previous > window.at(-3)! &&
    close > previous
  ) {
    const prior = window.slice(0, -1);
    if (prior.every((value) => value < close) && priorMoves(prior) >= 18) return 'wait';
  }
  return undefined;
}

/** V6 also lets a two-hour recovery in a declining market or a second breakout run for another hour. */
function continuingRecovery(window: readonly bigint[], average: bigint): boolean {
  const close = window.at(-1)!;
  const previous = window.at(-2)!;
  const before = window.at(-3)!;
  if (close <= previous) return false;
  if (close * 100n >= previous * 120n && window.slice(0, -2).every((price) => price <= previous)) return true;
  const day = recentMean(window, 24);
  return previous > before && close * 100n >= before * 115n && recentMean(window, 12) < day && day < average;
}

/**
 * Additional v22 entries use only closed prices. A shallow decline can veto the
 * hourly order (null). Otherwise undefined leaves the ordinary decision intact.
 */
function confirmedPairEntry(
  policy: 'pair-v22' | 'pair-v23' | 'pair-v24' | 'pair-v25' | 'pair-v26' | 'pair-v27' | 'pair-v28',
  window: readonly bigint[],
  average: bigint,
  day: bigint,
  remaining: number,
  repeat: boolean,
  retry: boolean,
  hasEntry: boolean
): PairLevel | null | undefined {
  const close = window.at(-1)!;
  if (close >= average) return undefined;
  const previous = window.at(-2)!;
  const before = window.at(-3)!;
  const prior = window.slice(0, -1);
  const recent = recentMean(window, 6);
  const halfDay = recentMean(window, 12);
  if (usesPairRebound(policy) && !repeat && !retry && remaining > PAIR_FADE_HOURS && firstBounce(window, average))
    return null;
  if (usesPairFloorBreak(policy) && retry && pairDipRange(window, policy)?.risingRetry) return null;
  // Retry a pullback at the fee minimum only after a fresh quote confirms support.
  if (
    usesPairNarrowWatch(policy) &&
    !repeat &&
    retry &&
    remaining > PAIR_EXIT_ONLY_HOURS &&
    previous * 100n >= close * 105n &&
    previous * 100n <= close * 115n &&
    prior.every((p) => p * 100n >= close * 85n) &&
    prior.some((p) => p * 100n <= close * 90n) &&
    average * 100n >= close * 130n &&
    close < halfDay &&
    halfDay < recent &&
    recent < day &&
    day < average &&
    priorMoves(prior) >= 18
  ) {
    const high = prior.reduce((a, b) => (a > b ? a : b));
    const entry = priorHighEntry(policy, close, average, high, PAIR_EXIT_ONLY_HOURS);
    return {
      ...entry,
      sizing: {
        ...entry.sizing,
        quoteCheck: {
          ...entry.sizing.quoteCheck!,
          lifetime: PAIR_SLOW_QUOTE_MS,
          waitForMs: PAIR_CONFIRM_MS,
          minimumOnly: true,
          retry: true,
          coverRetry: true,
          tryFeeMinimum: true,
          controlledRetry: true,
        },
      },
    };
  }
  // Skip a sudden break below every close of a gradually declining market late in the session.
  if (
    usesPairTurn(policy) &&
    !retry &&
    !repeat &&
    remaining <= PAIR_RECOVERY_HOURS &&
    prior.every((p) => p * 100n >= close * 150n) &&
    day < average &&
    priorMoves(prior) <= 4 &&
    new Set(prior).size > 24
  )
    return null;

  // A first flat retest in an active, rising range gets a small order and a short quote window.
  if (
    usesPairFlatRetest(policy) &&
    !repeat &&
    !retry &&
    !hasEntry &&
    remaining > PAIR_TURN_HOURS &&
    remaining <= PAIR_RETEST_HOURS &&
    close === previous &&
    priorMoves(prior) >= 18
  ) {
    const price = retestPrice(window, average, day, remaining, false, PAIR_TURN_HOURS);
    if (price)
      return {
        price,
        sizing: {
          policy,
          basePrice: average,
          partialRecovery: true,
          quoteCheck: {
            close,
            lifetime: PAIR_SLOW_QUOTE_MS,
            minimumHours: PAIR_TURN_HOURS,
            limitRise: true,
            extended: false,
            supportedDip: false,
            flatRetest: true,
          },
        },
      };
  }
  // Once a volatile sell-off has put in two higher closes, risk only the ordinary depth-adjusted amount.
  const turnHours = usesPairFlatRetest(policy) ? PAIR_TURN_HOURS : PAIR_BOUNCE_HOURS;
  if (
    usesPairTurn(policy) &&
    !retry &&
    !repeat &&
    remaining > turnHours &&
    remaining <= PAIR_RETEST_HOURS &&
    prior.every((p) => p >= before) &&
    before < previous &&
    previous < close &&
    before * 100n >= close * 95n &&
    prior.at(-3)! * 100n >= before * 120n &&
    average * 100n >= close * 140n &&
    close < recent &&
    recent < halfDay &&
    halfDay < day &&
    day < average &&
    priorMoves(prior) >= 12
  ) {
    return {
      price: day,
      sizing: {
        policy,
        partialRecovery: true,
        quoteCheck: {
          close,
          lifetime: PAIR_SLOW_QUOTE_MS,
          minimumHours: turnHours,
          limitRise: true,
          confirmedTurn: true,
          waitForMs: PAIR_CONFIRM_MS,
          extended: false,
          supportedDip: false,
        },
      },
    };
  }
  // Preserve the delayed quote and the longer recovery window on existing approvals.
  const floorHours = policy === PAIR_ACTIVE_POLICY ? PAIR_FLOOR_HOURS : PAIR_EARLY_REPEAT_HOURS;
  if (
    usesPairFloorBreak(policy) &&
    !repeat &&
    !retry &&
    remaining > floorHours &&
    day < average &&
    recent < halfDay &&
    halfDay < day &&
    priorMoves(prior) >= 6 &&
    previous * 100n <= close * 110n &&
    prior.every((p) => p * 100n >= close * 105n) &&
    prior.some((p) => p * 100n >= close * 120n) &&
    prior
      .slice(-4)
      .every((p) => p * BPS >= previous * (BPS - QUOTE_DRIFT_BPS) && p * BPS <= previous * (BPS + QUOTE_DRIFT_BPS))
  ) {
    const high = prior.reduce((a, b) => (a > b ? a : b));
    const ceiling = (average * 130n) / 100n;
    const price = (high * high) / close;
    return {
      price: price < ceiling ? price : ceiling,
      sizing: {
        policy,
        basePrice: average,
        quoteCheck: {
          close,
          lifetime: PAIR_SLOW_QUOTE_MS,
          minimumHours: floorHours,
          waitForMs: PAIR_CONFIRM_MS,
          limitRise: true,
          extended: true,
          supportedDip: true,
        },
      },
    };
  }
  // With little room back to a falling mean, wait for support instead of buying a second decline.
  if (
    close < previous &&
    previous < before &&
    average * 100n > close * 105n &&
    average * 100n < close * 110n &&
    recent < halfDay &&
    halfDay < day &&
    day < average &&
    prior.every((p) => p >= close) &&
    priorMoves(prior) <= 6
  )
    return null;
  if (day <= average || remaining <= PAIR_EXIT_ONLY_HOURS) return undefined;

  // When a quiet floor breaks, confirm that the live quote held for five minutes.
  if (
    repeat &&
    remaining > PAIR_RETEST_HOURS &&
    previous === before &&
    previous * 100n >= close * 120n &&
    previous * 100n <= close * 130n &&
    prior.every((p) => p >= previous) &&
    priorMoves(prior) <= 4
  ) {
    const high = prior.reduce((a, b) => (a > b ? a : b));
    const entry = priorHighEntry(policy, close, average, high, PAIR_BOUNCE_HOURS);
    entry.sizing.quoteCheck!.lifetime = PAIR_MAX_QUOTE_MS + 1;
    entry.sizing.quoteCheck!.waitForMs = PAIR_WATCH_MS;
    return entry;
  }

  const ceiling = (average * 130n) / 100n;
  if (repeat) {
    // A small bounce in a rising range needs repeated observations near both ends.
    if (
      hasEntry ||
      remaining > PAIR_RECOVERY_HOURS ||
      close * 100n < previous * 101n ||
      close * 100n > previous * 102n ||
      before * 100n < previous * 110n ||
      halfDay <= day ||
      prior.some((p) => p * 100n < close * 95n || p * 100n > close * 120n) ||
      prior.filter((p) => p * 100n <= close * 102n).length < 6
    )
      return undefined;
    const high = [...prior].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).at(-6)!;
    if (high * 100n < close * 110n) return undefined;
    const projection = (high * high) / close;
    const price = projection < ceiling ? projection : ceiling;
    // With two to four days left, require a fresh retest rather than extending an hourly quote.
    const watch: PairDipRange | undefined =
      usesPairRebound(policy) && remaining <= PAIR_RETEST_HOURS
        ? {
            kind: 'retest',
            close,
            high,
            low: prior.reduce((a, b) => (a < b ? a : b)),
            average,
            risingTarget: price,
            repeatOnly: true,
          }
        : undefined;
    return {
      price,
      ...(watch && { watch }),
      sizing: {
        policy,
        basePrice: average,
        quoteCheck: {
          close,
          extended: true,
          limitRise: true,
          supportedDip: true,
          supportedRange: true,
          lifetime: remaining > PAIR_RETEST_HOURS ? PAIR_MAX_QUOTE_MS : PAIR_SLOW_QUOTE_MS,
          minimumHours: PAIR_EXIT_ONLY_HOURS,
        },
      },
    };
  }

  // First order only. Require a recent upswing, then a reversal inside the prior range.
  if (
    retry ||
    remaining <= PAIR_FADE_HOURS ||
    previous <= before ||
    previous * 100n < close * 110n ||
    !prior.some((p) => p * 100n <= close * 85n)
  )
    return undefined;
  const high = prior.reduce((a, b) => (a > b ? a : b));
  if (high * 100n < close * 120n) return undefined;
  const moves = priorMoves(prior);
  const rising = remaining > PAIR_OPENING_HOURS && day < halfDay && halfDay < recent && moves >= 18;
  const fading =
    recent < halfDay && halfDay < day && moves <= 12 && close * 115n <= average * 100n && high * 100n <= close * 150n;
  if (!rising && !fading) return undefined;
  const projection = (high * high) / close;
  return {
    price: projection < ceiling ? projection : ceiling,
    sizing: {
      policy,
      basePrice: average,
      quoteCheck: {
        close,
        lifetime: fading ? PAIR_WATCH_MS : PAIR_SLOW_QUOTE_MS,
        ...(fading && { waitForMs: PAIR_SLOW_QUOTE_MS }),
        minimumHours: rising ? PAIR_OPENING_HOURS : PAIR_FADE_HOURS,
        limitRise: true,
        extended: true,
        supportedDip: !fading,
        minimumOnly: true,
      },
    },
  };
}

/** A watched retest is a cue to obtain a fresh quote. A close alone must never execute it. */
interface PairLevel {
  price: bigint;
  sizing: PairSizing;
  watch?: PairDipRange;
}

/**
 * Freeze the recovery or sale level at the last completed hour. An absent level means wait for more
 * history or a qualifying price. Count the current decision hour in remainingHours. Without a known
 * horizon, do not extend a recovery or defer a sale. Only a successful prior sale makes a buy a repeat.
 * Set retry only for a first buy after a paid failure in this session.
 */
export function pairLevel(
  closes: readonly bigint[],
  policy: PairPolicy,
  holding: boolean,
  remainingHours = 0,
  repeat = false,
  heldHours = 0,
  pool?: PairPool,
  retry = false
): PairLevel | undefined {
  if (!isPairPolicy(policy)) throw new Error('bots.errors.policy');
  const average = pairAverage(closes);
  if (average === undefined) return undefined;
  const standard = { price: average, sizing: { policy } };
  if (policy === 'pair-v1' || policy === PAIR_POLICY) return standard;
  const window = closes.slice(-PAIR_WINDOW);
  const checked = policy === 'pair-v8' || usesPairDeadline(policy);
  const patient = policy === 'pair-v7' || checked;
  const retests = policy === 'pair-v6' || patient;
  const ascending = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);
  if (!holding && policy !== 'pair-v3') {
    const day = recentMean(window, 24);
    if (checked) {
      if (usesPairQuietRecovery(policy) && repeat && quietDecline(window, average)) return undefined;
      const last = window.at(-1)!;
      const preceding = window.at(-2)!;
      // Avoid chasing a volatile decline when the pool only supports three to four minimum orders.
      if (
        usesPairTurn(policy) &&
        !repeat &&
        !retry &&
        remainingHours > PAIR_FADE_HOURS &&
        day < average &&
        average * 100n < last * 150n &&
        last < preceding &&
        recentMean(window, 6) < recentMean(window, 12) &&
        pool &&
        fitsPairMinimum(pool, 3n * PAIR_MIN_ORDER) &&
        !fitsPairMinimum(pool, 4n * PAIR_MIN_ORDER)
      ) {
        const prior = window.slice(0, -1);
        if (
          priorMoves(prior) >= 12 &&
          prior.some((p) => p * 100n >= last * 175n) &&
          (day * 100n <= average * 95n || remainingHours <= PAIR_OPENING_HOURS)
        )
          return undefined;
      }

      // A second reversal well above a recent low can use the ordinary entry test again.
      const reset =
        usesPairRebound(policy) &&
        repeat &&
        remainingHours > PAIR_FADE_HOURS &&
        day < average &&
        preceding > window.at(-3)! &&
        preceding * 100n >= 110n * last &&
        average * 100n >= last * 110n &&
        average * 100n <= last * 120n &&
        recentMean(window, 6) > recentMean(window, 12) &&
        recentMean(window, 12) < day &&
        window.slice(-13, -1).some((p) => p * 100n <= last * 90n) &&
        priorMoves(window.slice(0, -1)) >= 8;
      const entry = checkedEntry(policy, window, average, day, remainingHours, repeat && !reset, pool);
      // Two flat closes immediately after a steep fall need more recovery time.
      if (
        usesPairRebound(policy) &&
        repeat &&
        remainingHours <= PAIR_PLATEAU_HOURS &&
        entry?.sizing.quoteCheck?.supportedRange &&
        preceding === last &&
        window.at(-3)! * 100n >= last * 110n
      )
        return undefined;
      if (usesPairConfirmedEntry(policy)) {
        const active = confirmedPairEntry(policy, window, average, day, remainingHours, repeat, retry, !!entry);
        if (active === null) return undefined;
        if (active) return active;
      }
      // Require the first bounce off a fresh low to hold within 2%, then risk only the fee minimum.
      if (
        usesPairQuietRecovery(policy) &&
        !entry &&
        !repeat &&
        remainingHours > PAIR_RETEST_HOURS &&
        remainingHours <= PAIR_EARLY_REPEAT_HOURS
      ) {
        const prior = window.slice(0, -1),
          close = window.at(-1)!,
          previous = window.at(-2)!,
          before = window.at(-3)!;
        if (
          close > previous &&
          close * 100n <= previous * 102n &&
          prior.every((q) => q >= previous) &&
          before * 100n >= close * 115n &&
          average * 100n >= close * 120n &&
          average > day &&
          recentMean(window, 12) > day &&
          priorMoves(prior) >= 8
        ) {
          const high = prior.reduce((a, b) => (a > b ? a : b));
          return {
            price: high < (average * 130n) / 100n ? high : (average * 130n) / 100n,
            sizing: {
              policy,
              basePrice: average,
              quoteCheck: {
                close,
                extended: true,
                limitRise: true,
                supportedDip: false,
                lifetime: PAIR_SLOW_QUOTE_MS,
                minimumOnly: true,
                minimumHours: PAIR_RETEST_HOURS,
              },
            },
          };
        }
      }
      // For a second drop to a new low, require six closes supporting a modest recovery above the mean.
      if (
        usesPairBalancedDip(policy) &&
        repeat &&
        remainingHours > PAIR_BOUNCE_HOURS &&
        entry?.sizing.quoteCheck &&
        !entry.sizing.quoteCheck.extended &&
        entry.price === average
      ) {
        const close = window.at(-1)!,
          previous = window.at(-2)!,
          before = window.at(-3)!,
          prior = window.slice(0, -1);
        if (
          close < previous &&
          previous * 110n <= before * 100n &&
          average * 100n >= close * 115n &&
          priorMoves(prior) <= 4 &&
          prior.every((x) => x >= close)
        ) {
          const support = [...window].sort(ascending).at(-6)!;
          if (support > average && support * 100n <= average * 110n) {
            entry.price = support;
            entry.sizing.basePrice = average;
            entry.sizing.quoteCheck.extended = true;
            entry.sizing.quoteCheck.minimumHours = PAIR_BOUNCE_HOURS;
          }
        }
      }
      if (usesPairHighRetest(policy) && !repeat && entry?.sizing.quoteCheck) {
        const close = window.at(-1)!;
        const previous = window.at(-2)!;
        const check = entry.sizing.quoteCheck;
        // After the first break of a quiet plateau, confirm the discount again before signing.
        if (
          usesPairNarrowWatch(policy) &&
          !retry &&
          remainingHours > PAIR_EARLY_REPEAT_HOURS &&
          previous * 100n >= close * 150n &&
          day > average &&
          recentMean(window, 6) < day &&
          window
            .slice(-7, -1)
            .every(
              (p) => p * BPS >= previous * (BPS - QUOTE_DRIFT_BPS) && p * BPS <= previous * (BPS + QUOTE_DRIFT_BPS)
            ) &&
          priorMoves(window.slice(0, -1)) <= 4
        ) {
          check.waitForMs = PAIR_CONFIRM_MS;
          check.limitRise = true;
        }
        // Avoid a break below a plateau when both short averages are weakening amid wide swings.
        if (
          (usesPairTurn(policy) || remainingHours > PAIR_RETEST_HOURS) &&
          previous === window.at(-3)! &&
          previous * 100n >= close * 110n &&
          recentMean(window, 6) < day &&
          day < average &&
          window.some((p) => p * 100n < close * 90n) &&
          priorMoves(window.slice(0, -1)) >= 18
        )
          return undefined;
        // A failed order in a volatile plunge is evidence against another attempt at this level.
        if (
          previous * 100n >= close * 120n &&
          average * 100n >= close * 140n &&
          priorMoves(window.slice(0, -1)) >= 14
        ) {
          if (retry) return undefined;
          if (check.lifetime && check.lifetime > PAIR_SLOW_QUOTE_MS && check.limitRise && day * 100n < average * 90n)
            check.waitForMs = PAIR_CONFIRM_MS;
        }
        // Recovering short-term prices against a strong day permit an initial retry.
        if (
          usesPairBalancedDip(policy) &&
          retry &&
          !check.extended &&
          remainingHours > PAIR_RETEST_HOURS &&
          previous * 100n >= close * 110n &&
          day > average &&
          close < average &&
          window.some((p) => p * 100n < close * 90n)
        ) {
          const recent = recentMean(window, 6);
          const prior = window.slice(0, -1);
          if (recent > recentMean(window, 12) && day > recent && priorMoves(prior) >= 8) {
            const high = prior.reduce((a, b) => (a > b ? a : b));
            const projection = (high * high) / close;
            const ceiling = (average * 130n) / 100n;
            const deep = average * 100n >= close * 120n;
            return {
              price: projection < ceiling ? projection : ceiling,
              sizing: {
                policy,
                basePrice: average,
                quoteCheck: {
                  close,
                  extended: true,
                  limitRise: true,
                  retry: true,
                  coverRetry: true,
                  supportedDip: deep,
                  ...(!deep && { minimumOnly: true as const }),
                  lifetime: PAIR_SLOW_QUOTE_MS,
                  minimumHours: PAIR_RETEST_HOURS,
                },
              },
            };
          }
        }
        // Retry an extended recovery in a tight range only at the smallest order that pays for itself.
        if (
          retry &&
          remainingHours > PAIR_RECOVERY_HOURS &&
          check.extended &&
          close < average &&
          pairDipRange(window, policy)?.kind === 'narrow'
        ) {
          check.lifetime = PAIR_SLOW_QUOTE_MS;
          check.tryFeeMinimum = true;
          check.minimumOnly = true;
          check.limitRise = true;
          check.minimumHours = PAIR_RECOVERY_HOURS;
        }
      }
      if (entry || !usesPairRetryChecks(policy) || repeat || remainingHours <= PAIR_RETEST_HOURS) return entry;
      const close = window.at(-1)!;
      const previous = window.at(-2)!;
      const prior = window.slice(0, -1);
      // Retry only after a sharp drop to support turns up against a stronger day.
      if (
        usesPairSupport(policy) &&
        retry &&
        day > average &&
        average * 100n >= close * 115n &&
        previous < close &&
        close * 100n <= previous * 110n &&
        window.at(-3)! * 100n >= previous * 115n &&
        prior.every((p) => p >= previous)
      ) {
        const high = prior.reduce((a, b) => (a > b ? a : b));
        const projection = (high * high) / close;
        const ceiling = (average * 130n) / 100n;
        return {
          price: projection < ceiling ? projection : ceiling,
          sizing: {
            policy,
            basePrice: average,
            quoteCheck: {
              close,
              extended: true,
              retry: true,
              limitRise: true,
              supportedDip: true,
              lifetime: PAIR_SLOW_QUOTE_MS,
              minimumHours: PAIR_RETEST_HOURS,
            },
          },
        };
      }
      if (
        remainingHours <= PAIR_RECOVERY_HOURS ||
        close <= previous ||
        day >= average ||
        average * 100n < close * 110n ||
        priorMoves(prior) > 4
      )
        return undefined;
      // Six non-decreasing intervals can confirm a gradual recovery within 1% of the low.
      const gradual =
        usesPairSupport(policy) &&
        average * 100n >= close * 115n &&
        day > close &&
        prior.at(-6)! * 1000n <= close * 995n &&
        prior.every((p) => p * 101n >= close * 100n) &&
        window.slice(-6).every((p, i) => p >= prior.at(i - 6)!);
      if (!gradual) {
        if (previous !== window.at(-3)! || close * 100n > previous * 110n || prior.some((p) => p < previous))
          return undefined;
        const halfDay = recentMean(window, 12);
        if (recentMean(window, 6) >= halfDay || halfDay >= day) return undefined;
      }
      const high = prior.reduce((a, b) => (a > b ? a : b));
      const ceiling = (average * 130n) / 100n;
      return {
        price: high < ceiling ? high : ceiling,
        sizing: {
          policy,
          basePrice: average,
          quoteCheck: {
            close,
            extended: true,
            limitRise: true,
            supportedDip: false,
            lifetime: PAIR_SLOW_QUOTE_MS,
            minimumHours: PAIR_RECOVERY_HOURS,
          },
        },
      };
    }
    const price =
      policy === 'pair-v7'
        ? patientPrice(window, average, day, remainingHours, repeat)
        : policy === 'pair-v6'
          ? retestPrice(window, average, day, remainingHours, repeat)
          : pullbackPrice(window, average, day, policy === 'pair-v5' ? remainingHours : undefined);
    if (price === undefined || price <= window.at(-1)!) return undefined;
    if (policy !== 'pair-v4' && day * 100n < average * 90n && price < average)
      return { price, sizing: { policy, partialRecovery: true } };
    return price > average ? { price, sizing: { policy, basePrice: average } } : { price, sizing: { policy } };
  }
  if (holding && usesPairDeadline(policy) && remainingHours > 0) {
    const prior = window.slice(0, -1);
    const moves = priorMoves(prior);
    if (usesPairTurn(policy) && !repeat) {
      const close = window.at(-1)!;
      // Reassess a fresh rebound at the next close when it breaks a three-hour plateau on rising averages.
      if (
        usesPairFlatRetest(policy) &&
        heldHours < PAIR_REPEAT_HOLD_HOURS &&
        remainingHours > PAIR_EXIT_ONLY_HOURS &&
        moves >= 18 &&
        prior.at(-1) === prior.at(-2) &&
        prior.at(-1) === prior.at(-3) &&
        prior.at(-1)! < close &&
        recentMean(window, 6) > recentMean(window, 12) &&
        recentMean(window, 12) > recentMean(window, 24) &&
        prior.slice(-PAIR_REPEAT_HOLD_HOURS).some((price) => price * 120n <= close * 100n)
      )
        return undefined;
      // With time running out, take a third rising close near the mean on an older first lot.
      if (
        heldHours >= PAIR_EXIT_ONLY_HOURS &&
        remainingHours <= PAIR_EXIT_ONLY_HOURS &&
        moves >= 12 &&
        close > average &&
        close * 100n <= average * 105n &&
        prior.at(-1)! < close &&
        prior.at(-2)! < prior.at(-1)! &&
        prior.at(-3)! < prior.at(-2)!
      )
        return { price: close, sizing: { policy } };
      // A mature first lot can wait for a modest premium in an orderly advance.
      // Resume ordinary exits on a fast breakout rather than chasing it higher.
      if (
        heldHours >= PAIR_FADE_HOURS &&
        remainingHours > PAIR_PREMIUM_HOURS &&
        moves <= 4 &&
        prior.slice(1).filter((p, i) => p === prior[i]).length < 24 &&
        recentMean(window, 24) * 101n >= average * 100n
      ) {
        const high = prior.reduce((a, b) => (a > b ? a : b));
        const breakout = close >= high && prior.slice(-PAIR_REPEAT_HOLD_HOURS).some((p) => p * 105n <= close * 100n);
        if (!breakout && high * 100n <= close * 115n && close * 100n < high * 105n)
          return { price: (high * 101n + 99n) / 100n, sizing: { policy } };
      }
      // Let an active but contained first recovery develop during its second day.
      if (
        remainingHours > PAIR_EXIT_ONLY_HOURS &&
        heldHours >= PAIR_ACTIVE_HOLD_HOURS &&
        heldHours < PAIR_EXIT_ONLY_HOURS &&
        moves >= 18 &&
        recentMean(window, 24) > average &&
        close >= average
      ) {
        const low = prior.reduce((a, b) => (a < b ? a : b));
        if (prior.every((p) => p * 100n <= low * 130n)) return undefined;
      }
    }
    // Take a sharp reversal below the mean on a young first lot when recovery time is short.
    if (
      usesPairConfirmedEntry(policy) &&
      !repeat &&
      remainingHours <= PAIR_RETEST_HOURS &&
      heldHours < PAIR_REPEAT_HOLD_HOURS &&
      moves >= 12
    ) {
      const close = window.at(-1)!;
      if (
        close < average &&
        close * 100n >= recentMean(window, 12) * 110n &&
        close * 100n >= prior.at(-1)! * 110n &&
        prior.slice(-PAIR_REPEAT_HOLD_HOURS).some((p) => p * 140n <= close * 100n)
      )
        return { price: close, sizing: { policy } };
    }
    if (usesPairFloorBreak(policy)) {
      const close = window.at(-1)!;
      const previous = prior.at(-1)!;
      // On the last day, protect an early gain when a volatile recovery retreats twice.
      if (
        !repeat &&
        heldHours < PAIR_ACTIVE_HOLD_HOURS &&
        remainingHours <= PAIR_FIRST_ENTRY_HOURS &&
        moves >= 12 &&
        close < average &&
        close < previous &&
        previous < prior.at(-2)! &&
        prior.some((p) => p * 100n < close * 60n)
      )
        return { price: close, sizing: { policy } };
      // Wait through a pullback in a rising market. Resume ordinary exits as soon as the price advances.
      if (
        repeat &&
        heldHours < PAIR_ACTIVE_HOLD_HOURS &&
        remainingHours > PAIR_FIRST_ENTRY_HOURS &&
        moves >= 6 &&
        moves <= 12 &&
        close <= previous &&
        close * 100n > average * 125n &&
        prior.slice(-PAIR_REPEAT_HOLD_HOURS).some((p) => p > close) &&
        recentMean(window, 6) > recentMean(window, 12) &&
        recentMean(window, 12) > recentMean(window, 24)
      )
        return undefined;
    }
    // During the first six hours of a volatile recovery, look for a retest of the lower daily high.
    if (
      usesPairNarrowWatch(policy) &&
      moves >= 18 &&
      heldHours < PAIR_REPEAT_HOLD_HOURS &&
      remainingHours > PAIR_EXIT_ONLY_HOURS &&
      recentMean(window, 24) < average
    ) {
      const day = prior.slice(-24);
      const top = day.reduce((a, b) => (a > b ? a : b));
      if (
        prior.some((p) => p > top) &&
        top > average &&
        top * 100n <= average * 110n &&
        day.every((p) => p * 130n >= top * 100n)
      )
        return { price: top, sizing: { policy } };
    }
    // A first recovery can stall immediately or retreat after several days.
    if (usesPairRebound(policy) && !repeat) {
      const close = window.at(-1)!;
      const previous = prior.at(-1)!;
      const retreat =
        heldHours >= PAIR_RETEST_HOURS &&
        moves <= 4 &&
        previous * 100n >= close * 110n &&
        previous * 100n >= prior.at(-2)! * 120n &&
        prior.every((p) => p <= previous);
      const stalled =
        remainingHours > PAIR_EARLY_REPEAT_HOURS &&
        heldHours < PAIR_REPEAT_HOLD_HOURS &&
        moves >= 8 &&
        close === previous &&
        prior.slice(-PAIR_REPEAT_HOLD_HOURS).some((p) => p * 120n <= average * 100n);
      if (close > average && (retreat || stalled)) return { price: close, sizing: { policy } };
    }
    // On the second identical high of a quiet breakout, give a young repeat one more close.
    if (
      usesPairConfirmedEntry(policy) &&
      repeat &&
      heldHours < PAIR_ACTIVE_HOLD_HOURS &&
      remainingHours <= PAIR_RECOVERY_HOURS &&
      remainingHours > 1 &&
      moves <= 6
    ) {
      const close = window.at(-1)!;
      if (
        close === prior.at(-1) &&
        close * 100n >= prior.at(-2)! * 110n &&
        close * 100n >= average * 110n &&
        prior.every((p) => p <= close) &&
        prior.slice(1).filter((p, i) => p === prior[i]).length >= 24
      )
        return undefined;
    }
    // A week-old first position can sell into a quiet recovery just below the mean.
    if (usesPairQuietRecovery(policy) && !repeat && heldHours >= PAIR_FADE_HOURS && moves <= 4) {
      const close = window.at(-1)!;
      if (close < average && close * 105n >= average * 100n && close >= recentMean(window, 12))
        return { price: close, sizing: { policy } };
    }
    // Wait through the first day of an active repeat recovery, always leaving the last day for exits.
    if (
      remainingHours > (usesPairFlatRetest(policy) ? PAIR_FIRST_ENTRY_HOURS : PAIR_EXIT_ONLY_HOURS) &&
      usesPairBalancedDip(policy) &&
      moves >= 18 &&
      heldHours < PAIR_ACTIVE_HOLD_HOURS &&
      repeat &&
      window.at(-1)! >= average &&
      (recentMean(window, 24) > average || recentMean(window, 12) > average)
    ) {
      const low = prior.reduce((a, b) => (a < b ? a : b));
      if (prior.every((p) => p * 100n <= low * 150n)) return undefined;
    }
    // In the final two days, retain only the quiet repeat and established high premiums.
    const latePremium =
      usesPairRebound(policy) &&
      remainingHours > PAIR_PREMIUM_HOURS &&
      remainingHours <= PAIR_EXIT_ONLY_HOURS &&
      moves <= 4;
    if (usesPairHighRetest(policy) && (remainingHours > PAIR_EXIT_ONLY_HOURS || latePremium) && moves > 0) {
      const close = window.at(-1)!;
      const day = recentMean(window, 24);
      const active = usesPairQuietAdvance(policy);
      // In a quiet market, wait for another test of the mean on days three and four.
      if (
        !latePremium &&
        usesPairQuietRecovery(policy) &&
        repeat &&
        heldHours >= PAIR_EXIT_ONLY_HOURS &&
        heldHours < PAIR_RETEST_HOURS &&
        moves <= 6 &&
        close < average &&
        prior.slice(1).filter((p, i) => p === prior[i]).length >= 32
      )
        return undefined;
      // Reassess repeat lots at each completed hour. Never delay this way in the last two days.
      if (
        !latePremium &&
        active &&
        repeat &&
        heldHours < PAIR_REPEAT_HOLD_HOURS &&
        moves <= 6 &&
        close > average &&
        day > average
      )
        return undefined;
      const quietAdvance =
        (!latePremium || repeat) &&
        active &&
        heldHours < PAIR_EXIT_ONLY_HOURS &&
        moves <= 4 &&
        // Require at least as much strength above the mean as the extra price we ask.
        close * 100n >= average * 101n &&
        close * 100n <= average * 110n &&
        close > day &&
        prior.slice(1).filter((p, i) => p === prior[i]).length >= 32;
      const stableHigh =
        (!latePremium || (heldHours >= PAIR_RETEST_HOURS && remainingHours > PAIR_FIRST_ENTRY_HOURS)) &&
        day > average &&
        prior.every((p) => p <= close) &&
        prior.slice(-12).every((p) => p * 100n >= close * 99n);
      // A mature, broad advance can ask for the same premium unless the market has gone flat.
      const matureAdvance =
        usesPairBalancedDip(policy) &&
        moves <= 2 &&
        heldHours >= PAIR_RETEST_HOURS &&
        day > average &&
        close * 100n >= average * 110n &&
        prior.some((p) => p * 100n <= close * 80n) &&
        prior.slice(1).filter((p, i) => p === prior[i]).length < 32;
      // In a quiet advance, recheck a repeat position if the new high holds for a second hour.
      const sustainedRepeat =
        usesPairQuietRecovery(policy) &&
        repeat &&
        heldHours < PAIR_RETEST_HOURS &&
        moves <= 6 &&
        close === prior.at(-1) &&
        day > average &&
        close * 100n >= average * 105n &&
        prior.slice(1).filter((p, i) => p === prior[i]).length >= 32;
      if (quietAdvance || stableHigh || (!latePremium && (matureAdvance || sustainedRepeat)))
        return { price: (close * 101n + 99n) / 100n, sizing: { policy } };
    }
    if (usesPairRetryChecks(policy)) {
      const close = window.at(-1)!;
      const previous = prior.at(-1)!;
      const before = prior.at(-2)!;
      // A stalled rebound or a fading rally can clear the full margin before the ordinary target.
      const stalled =
        close === previous && previous === before && average * 100n >= close * 120n && close > recentMean(window, 12);
      const fading =
        moves >= 6 &&
        close * 100n <= previous * 95n &&
        previous >= before &&
        close >= average &&
        close * 100n <= average * 105n &&
        close < recentMean(window, 12) &&
        prior.some((p) => p * 100n <= close * 75n);
      if (stalled || fading) return { price: close, sizing: { policy } };
    }
    if (usesSaleWatch(policy) && moves >= 18) {
      const close = window.at(-1)!;
      const low = prior.reduce((a, b) => (a < b ? a : b));
      if (usesPairRetest(policy)) {
        const previous = prior.at(-1)!;
        const before = prior.at(-2)!;
        // After three advances off a double bottom, keep the mean as the target for the first six hours.
        if (
          usesPairTurn(policy) &&
          !repeat &&
          heldHours < PAIR_REPEAT_HOLD_HOURS &&
          remainingHours > PAIR_FADE_HOURS &&
          close < average &&
          close > previous &&
          previous > before &&
          before > low &&
          prior.at(-3) === low &&
          prior.at(-4) === low
        )
          return standard;
        // A rapid reversal inside a contained range can invalidate the quote before inclusion.
        const reversal =
          (usesPairRetryChecks(policy) && previous > before && close * 100n <= previous * 95n && close < average) ||
          (previous * 100n >= before * 120n && close * 100n <= previous * 90n) ||
          (previous * 100n <= before * 80n && close * 100n >= previous * 110n);
        if (remainingHours > PAIR_EXIT_ONLY_HOURS && reversal && prior.every((p) => p * 100n <= low * 150n))
          return undefined;
        if (close > previous && previous > before && close > recentMean(window, 12) && average * 100n >= close * 110n)
          return { price: close, sizing: { policy } };
      }
      // A sharp rally in a wide range can clear the full margin before reaching the mean.
      if (close > prior.at(-1)! && close * 100n >= recentMean(window, 12) * 115n && prior.some((p) => p > 2n * low))
        return { price: close, sizing: { policy } };
    }
    if (policy !== 'pair-v9' && remainingHours <= PAIR_RETEST_HOURS) {
      const close = window.at(-1)!;
      // For a mature position, allow a profitable exit below the mean or into a strong rally near expiry.
      if (
        heldHours >= PAIR_RETEST_HOURS &&
        (close < average ||
          (usesFreshPairSale(policy) &&
            pool &&
            pool.xor * PAIR_POOL_SHARE_BPS < 2n * PAIR_MIN_ORDER * BPS &&
            close * 100n >= average * 120n))
      )
        return { price: close, sizing: { policy } };
      const halfDay = recentMean(window, 12);
      const day = recentMean(window, 24);
      if (recentMean(window, 6) < halfDay && halfDay < day && day < average) return standard;
    }
    // Near expiry, use the mean without an extra wait. The net margin still applies.
    if ((moves <= 4 && remainingHours <= PAIR_RETEST_HOURS) || (moves >= 18 && remainingHours <= PAIR_EXIT_ONLY_HOURS))
      return standard;
    if (moves >= 18) {
      const halfDay = recentMean(window, 12);
      const day = recentMean(window, 24);
      if (recentMean(window, 6) >= halfDay && halfDay >= day && day > average) return undefined;
    }
  }
  if (holding && (policy === 'pair-v5' || retests) && remainingHours > 1) {
    const close = window.at(-1)!;
    const previous = window.at(-2)!;
    const action = checked ? breakoutAction(window, remainingHours) : undefined;
    if (action === 'wait') return undefined;
    // Wait one hour on a breakout from below average. A repeat at the same price is eligible to sell.
    if (action !== 'sell') {
      if (previous < average && close * 100n >= previous * 115n && window.slice(0, -1).every((price) => price < close))
        return undefined;
      if (retests && continuingRecovery(window, average)) return undefined;
    }
  }
  if (!holding) {
    const low = window.slice(0, -3).reduce((a, b) => (a < b ? a : b));
    const day = window.slice(-24).reduce((sum, close) => sum + close, 0n) / 24n;
    if (window.at(-1)! * 100n < low * 95n || day < average) return standard;
  }
  const upper = [...window].sort(ascending)[35];
  // Defer only the first downtick in the top quartile. Another decline can sell immediately.
  if (holding && patient && remainingHours > PAIR_EXIT_ONLY_HOURS) {
    const close = window.at(-1)!;
    const previous = window.at(-2)!;
    if (close >= upper && close < previous && previous >= window.at(-3)!) return undefined;
  }
  if (upper <= average) return standard;
  if (!holding) return { price: upper, sizing: { policy, raisedRecovery: true } };
  const cap = (average * 110n) / 100n;
  return { price: (average + (upper < cap ? upper : cap)) / 2n, sizing: { policy } };
}

/** Tokens for `input` XOR. The pool fee comes off the input first. */
export function pairBuy(pool: PairPool, input: bigint): bigint {
  checkPool(pool);
  if (input <= 0n) return 0n;
  const net = (input * (BPS - PAIR_POOL_FEE_BPS)) / BPS;
  return (pool.token * net) / (pool.xor + net);
}

/** XOR for `input` tokens. The pool fee comes off the output. */
export function pairSell(pool: PairPool, input: bigint): bigint {
  checkPool(pool);
  if (input <= 0n) return 0n;
  return (((pool.xor * input) / (pool.token + input)) * (BPS - PAIR_POOL_FEE_BPS)) / BPS;
}

/** The same pool after other traders have moved it to `price`, with the liquidity unchanged. */
export function pairPoolAt(pool: PairPool, price: bigint): PairPool {
  const current = pairPrice(pool);
  if (current <= 0n || price <= 0n) throw new Error('bots.errors.history');
  const ratio = pairRoot((price * ROOT * ROOT) / current);
  if (ratio <= 0n) throw new Error('bots.errors.history');
  return { xor: (pool.xor * ratio) / ROOT, token: (pool.token * ROOT) / ratio };
}

/** The order with the largest expected profit, before any limit. Zero when the dip does not cover both pool fees. */
export function pairOrder(pool: PairPool, average: bigint): bigint {
  const current = pairPrice(pool);
  if (current <= 0n || average <= current) return 0n;
  const ratio = pairRoot((average * ROOT * ROOT) / current);
  const kept = (ratio * (BPS - PAIR_POOL_FEE_BPS)) / BPS;
  if (kept <= ROOT) return 0n;
  const net = (pool.xor * (kept - ROOT)) / (ROOT + ratio);
  return (net * BPS) / (BPS - PAIR_POOL_FEE_BPS);
}

/** Largest order the pool takes back at the projected recovery price within `PAIR_EXIT_BPS`. */
export function pairExitCap(pool: PairPool, average: bigint): bigint {
  const tokens = (pairPoolAt(pool, average).token * PAIR_EXIT_BPS) / (BPS - PAIR_EXIT_BPS);
  if (tokens >= pool.token) throw new Error('bots.errors.quote');
  return (((pool.xor * tokens) / (pool.token - tokens)) * BPS) / (BPS - PAIR_POOL_FEE_BPS);
}

/** Network fees that the reserve must still hold: for a purchase also those of its sale and of one failed sale. */
export function pairFeesAhead(costs: Pick<PairCosts, 'buyFee' | 'sellFee'>, holding: boolean): bigint {
  return holding ? costs.sellFee : costs.buyFee + 2n * costs.sellFee;
}

/**
 * For the extra recovery projections, the network fees' contribution to the required sale
 * (including the margin on the purchase fee) must fit within 10% of principal.
 * Round the minimum eligible purchase up to the next whole order step.
 */
export function pairExtensionMinimum(buyFee: bigint, sellFee: bigint): bigint {
  if (buyFee < 0n || sellFee < 0n) throw new Error('bots.errors.policy');
  const cost = buyFee * (BPS + PAIR_MARGIN_BPS) + sellFee * BPS;
  const perStep = 1_000n * PAIR_ORDER_STEP;
  const floor = ((cost + perStep - 1n) / perStep) * PAIR_ORDER_STEP;
  return floor > PAIR_MIN_ORDER ? floor : PAIR_MIN_ORDER;
}

/** Smallest XOR result after the sale's network fee that a round trip accepts. */
export function pairTarget(principal: bigint, buyFee: bigint, failedFees = 0n): bigint {
  if (principal <= 0n || buyFee < 0n || failedFees < 0n) throw new Error('bots.errors.amount');
  const paid = principal + buyFee + failedFees;
  return (paid * (BPS + PAIR_MARGIN_BPS) + BPS - 1n) / BPS;
}

/** XOR left after sale slippage and the network fee, using a pool already moved to the recovery price. */
function netSale(pool: PairPool, tokens: bigint, costs: PairCosts): bigint {
  const least = (pairSell(pool, tokens) * (BPS - costs.slippageBps)) / BPS;
  return least > costs.sellFee ? least - costs.sellFee : 0n;
}

/** A purchase worth making now with at most `spendable` XOR, or null. */
export function planPairEntry(
  pool: PairPool,
  average: bigint | undefined,
  spendable: bigint,
  costs: PairCosts,
  sizing: PairSizing = { policy: PAIR_POLICY }
): PairEntry | null {
  checkPool(pool);
  if (costs.buyFee < 0n || costs.sellFee < 0n || costs.slippageBps < 0n || costs.slippageBps >= BPS)
    throw new Error('bots.errors.policy');
  if (average === undefined) return null;
  const legacy = sizing.policy === 'pair-v1';
  if (!isPairPolicy(sizing.policy)) throw new Error('bots.errors.policy');
  const checked = sizing.policy === 'pair-v8' || usesPairDeadline(sizing.policy);
  if (checked) {
    const check = sizing.quoteCheck;
    if (!check || check.close <= 0n || typeof check.extended !== 'boolean') return null;
    const quoted = pairPrice(pool) * BPS;
    if (quoted < check.close * (BPS - QUOTE_DRIFT_BPS)) return null;
    if (check.limitRise && quoted > check.close * (BPS + QUOTE_DRIFT_BPS)) return null;
  }
  const ideal = pairOrder(pool, average);
  if (ideal < PAIR_MIN_ORDER) return null;
  const caps = [ideal, MAX_ORDER, spendable, (pool.xor * PAIR_POOL_SHARE_BPS) / BPS, pairExitCap(pool, average)];
  const minimumOrder =
    checked && sizing.quoteCheck?.extended
      ? pairExtensionMinimum(costs.buyFee, costs.sellFee) * (sizing.quoteCheck.tightFees ? 2n : 1n)
      : PAIR_MIN_ORDER;
  if (usesPairSupport(sizing.policy) && sizing.quoteCheck?.minimumOnly) caps.push(minimumOrder);
  // Balance fixed fees / order against approximate two-way impact (2 × order / pool) on the more speculative buys.
  if (
    (sizing.policy === 'pair-v3' && sizing.raisedRecovery) ||
    ((sizing.policy === 'pair-v5' || sizing.policy === 'pair-v6' || sizing.policy === 'pair-v7' || checked) &&
      sizing.partialRecovery)
  )
    caps.push(pairRoot((pool.xor * (costs.buyFee + costs.sellFee)) / 2n));
  if (
    (sizing.policy === 'pair-v4' ||
      sizing.policy === 'pair-v5' ||
      sizing.policy === 'pair-v6' ||
      sizing.policy === 'pair-v7' ||
      checked) &&
    sizing.basePrice !== undefined
  ) {
    const ordinary = pairOrder(pool, sizing.basePrice);
    const balanced = pairRoot((pool.xor * (costs.buyFee + costs.sellFee)) / 2n);
    // In supported ranges the fee allowance can rise. The ordinary maximum,
    // sale headroom and price impact constraints still apply independently.
    const supportedRange =
      (sizing.policy === 'pair-v10' || usesSaleWatch(sizing.policy) || sizing.policy === PAIR_SLOW_POLICY) &&
      sizing.quoteCheck?.supportedRange;
    const supported = checked && sizing.quoteCheck?.supportedDip;
    const confirmed =
      usesPairRetryChecks(sizing.policy) &&
      supported &&
      !sizing.quoteCheck?.shallowPullback &&
      ((usesPairBalancedDip(sizing.policy) &&
        sizing.quoteCheck?.extended &&
        sizing.quoteCheck?.minimumHours === PAIR_RECOVERY_HOURS) ||
        sizing.quoteCheck?.minimumHours === PAIR_BOUNCE_HOURS ||
        (usesPairSupport(sizing.policy) && sizing.quoteCheck?.retry));
    const check = sizing.quoteCheck;
    const strongerRetest =
      usesPairNarrowWatch(sizing.policy) &&
      (check?.discountedRetest || (check?.minimumHours === PAIR_HIGH_ENTRY_HOURS && !check.coverRetry));
    // A repeat holding above the breakout floor can use the supported range allowance.
    const supportedBreakout = usesPairTurn(sizing.policy) && check?.supportedPullback && !check.discountedRetest;
    const multiplier =
      usesPairNarrowWatch(sizing.policy) && supportedRange && check?.rebound
        ? 225n
        : strongerRetest
          ? 175n
          : supportedBreakout || supportedRange
            ? 200n
            : usesPairFloorBreak(sizing.policy) && check?.supportedPullback
              ? 160n
              : confirmed ||
                  (usesPairHighRetest(sizing.policy) &&
                    (sizing.quoteCheck?.rebound || sizing.quoteCheck?.minimumHours === PAIR_HIGH_ENTRY_HOURS))
                ? 150n
                : supported
                  ? 125n
                  : 110n;
    const feeSize = sizing.policy === 'pair-v4' ? balanced : (balanced * multiplier) / 100n;
    // Require room back to the mean before increasing the allowance. Limit
    // the increase to 5% of reserves on pullbacks and 6% on other retests.
    let cap = ordinary > feeSize ? ordinary : feeSize;
    if (
      sizing.policy === PAIR_ACTIVE_POLICY &&
      check?.supportedDip &&
      check.minimumHours === PAIR_BOUNCE_HOURS &&
      !check.supportedPullback &&
      !check.tightFees &&
      !check.retry &&
      sizing.basePrice * 100n >= check.close * 110n
    ) {
      const depth = (pool.xor * (check.shallowPullback ? 500n : PAIR_POOL_SHARE_BPS / 2n)) / BPS;
      const allowance = (balanced * (check.shallowPullback ? 150n : 175n)) / 100n;
      const extra = depth < allowance ? depth : allowance;
      if (extra > cap) cap = extra;
    }
    const floor = usesSaleWatch(sizing.policy) && sizing.quoteCheck?.tryFeeMinimum ? minimumOrder : PAIR_MIN_ORDER;
    caps.push(sizing.policy !== 'pair-v4' && cap < floor ? floor : cap);
  }
  const maximum = (caps.reduce((least, cap) => (cap < least ? cap : least)) / PAIR_ORDER_STEP) * PAIR_ORDER_STEP;
  if (maximum < minimumOrder) return null;
  const failed = sizing.quoteCheck?.coverRetry ? sizing.failedBuyFees : 0n;
  if (failed === undefined || failed < 0n || (sizing.quoteCheck?.coverRetry && failed === 0n)) return null;
  const exit = pairPoolAt(pool, average);
  const minimum = (tokens: bigint) => (tokens * (BPS - costs.slippageBps)) / BPS;
  const planned = pairBuy(pool, maximum);
  if (sizing.maxTokens === undefined || planned <= sizing.maxTokens) {
    const minimumTokens = minimum(planned);
    const recovered = netSale(exit, minimumTokens, costs);
    if (recovered >= pairTarget(maximum, costs.buyFee, failed)) return { order: maximum, minimumTokens, recovered };
  }
  if (legacy || maximum === minimumOrder) return null;
  // Even without price impact, a smaller trade cannot dilute the fixed fees more than the maximum.
  // Skip the grid for quiet hours. Keep both rates as fractions until after the comparison.
  const keep = (BPS - PAIR_POOL_FEE_BPS) * (BPS - costs.slippageBps);
  const required = (maximum + costs.buyFee + failed) * (BPS + PAIR_MARGIN_BPS) + costs.sellFee * BPS;
  if (maximum * pool.token * exit.xor * keep * keep < required * pool.xor * exit.token * BPS ** 3n) return null;
  let best: PairEntry | null = null;
  // At most 700 smaller sizes. Ascending order keeps the smaller exposure on an exact tie.
  for (let order = minimumOrder; order < maximum; order += PAIR_ORDER_STEP) {
    const tokens = pairBuy(pool, order);
    if (sizing.maxTokens !== undefined && tokens > sizing.maxTokens) break;
    const minimumTokens = minimum(tokens);
    const recovered = netSale(exit, minimumTokens, costs);
    if (recovered < pairTarget(order, costs.buyFee, failed)) continue;
    if (!best || recovered - order > best.recovered - best.order) best = { order, minimumTokens, recovered };
  }
  return best;
}

/** XOR left from selling `tokens` at the recovery price, at the lowest accepted output. */
export function pairRecovery(pool: PairPool, average: bigint, tokens: bigint, costs: PairCosts): bigint {
  return netSale(pairPoolAt(pool, average), tokens, costs);
}

/** The open position: what it holds and everything that was paid for it. */
export interface PairLot {
  tokens: bigint;
  principal: bigint;
  buyFee: bigint;
  /** Network fees of sales of this position that failed on chain. */
  failedFees?: bigint;
}

/** Whether a sale that delivers at least `minimumOutput` XOR before its network fee pays for the round trip. */
export function paysForLot(lot: Omit<PairLot, 'tokens'>, minimumOutput: bigint, sellFee: bigint): boolean {
  return minimumOutput - sellFee >= pairTarget(lot.principal, lot.buyFee, lot.failedFees);
}

/** Price impact of selling `tokens` in one swap, in basis points and rounded up. */
export function pairSaleImpact(pool: PairPool, tokens: bigint): bigint {
  checkPool(pool);
  const total = pool.token + tokens;
  return (tokens * BPS + total - 1n) / total;
}

/** What the rule wants at one pool state: a sized purchase, a sale of the whole position, or nothing. */
export type PairDecision = { side: 'buy'; entry: PairEntry } | { side: 'sell'; minimum: bigint };

/**
 * At a single pool state, use the price from `pairLevel` (historically the average) for the current side.
 * Without a position, plan a purchase from `spendable`. Otherwise require the exit price, sufficient depth
 * and a minimum sale output that pays for the whole round trip.
 */
export function decidePair(
  pool: PairPool,
  average: bigint | undefined,
  lot: PairLot | null,
  spendable: bigint,
  costs: PairCosts,
  sizing?: PairSizing
): PairDecision | null {
  checkPool(pool);
  if (average === undefined) return null;
  if (!lot) {
    const entry = spendable > 0n ? planPairEntry(pool, average, spendable, costs, sizing) : null;
    return entry && { side: 'buy', entry };
  }
  if (lot.tokens <= 0n) throw new Error('bots.errors.amount');
  if (pairPrice(pool) < average || pairSaleImpact(pool, lot.tokens) > PAIR_IMPACT_BPS) return null;
  const minimum = (pairSell(pool, lot.tokens) * (BPS - costs.slippageBps)) / BPS;
  return paysForLot(lot, minimum, costs.sellFee) ? { side: 'sell', minimum } : null;
}

/**
 * An existing position can close after a history interruption only if both new hourly prices
 * support a profitable sale at current depth. The executable quote still has to pass independently.
 */
export function pairResumedSale(
  policy: PairPolicy | undefined,
  previous: bigint,
  close: bigint,
  pool: PairPool,
  lot: PairLot,
  costs: PairCosts
): { price: bigint; sizing: PairSizing } | undefined {
  if (!usesPairQuietRecovery(policy) || previous <= 0n || close <= 0n) return undefined;
  const price = previous < close ? previous : close;
  const high = previous > close ? previous : close;
  if (high * 100n > price * 110n) return undefined;
  const floor = pairPoolAt(pool, price);
  if (!decidePair(floor, pairPrice(floor), lot, 0n, costs)) return undefined;
  return { price, sizing: { policy } };
}
