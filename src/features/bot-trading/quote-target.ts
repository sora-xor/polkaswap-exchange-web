/** Minimum outputs for XOR strategies. Prices have 36 decimals. Amounts use token base units. */
import {
  usesWideRange,
  usesReboundRoom,
  usesTightRecovery,
  usesFineGrid,
  coveredPullback,
  usesImpactBudget,
} from './drawdown-budget';
import { recoveryContext, usesLiquidityBudget } from './impact-budget';
import { backedPullback, liquiditySalePercent, pullbackRange, usesAdaptiveRules } from './liquidity-budget';
import { rangeExpansion, adaptiveSalePercent, fundedRepeat } from './adaptive-entry';
import { usesFrontierRules, frontierSignal, stagedRiskTarget } from './frontier-order';
import { resilientOrder, resilientBid } from './resilient-order';
import { crowdedOrder } from './crowd-risk';
import { DAI } from '@/lib/substrate/sdk/assets/consts';
import {
  curveExpansionFits,
  guardedFeesFit,
  fitsGuardedBudget,
  impactBps,
  guardedRegime,
  guardedRoute,
  guardedOrder,
  type GuardedBudget,
  type GuardedRegime,
} from './guarded-order';
import { percent } from './amounts';
import {
  PAIR_ACTIVE_POLICY,
  PAIR_SLOW_POLICY,
  PAIR_WINDOW,
  isPairPolicy,
  usesPairConfirmation,
  type PairPolicy,
} from './pair-rule';
import type { PairReference } from './pair-policy';
import type { StrategyRules } from './strategy-rules';
import type { BotAsset } from './types';

type OrbitPolicy =
  | 'super-smart-orbit'
  | 'smart-v2'
  | 'smart-v3'
  | 'smart-v4'
  | 'smart-v5'
  | 'smart-v6'
  | 'smart-v7'
  | 'smart-v8'
  | 'smart-v9'
  | 'smart-v10'
  | 'smart-v11'
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22';
type AdaptivePolicy =
  | 'super-smart-adaptive'
  | 'super-smart-shield'
  | 'super-smart-edge'
  | 'super-smart-pulse'
  | 'super-smart-guarded'
  | 'super-smart-curve'
  | OrbitPolicy;
type DynamicPolicy = 'super-smart-flex' | AdaptivePolicy;
type SuperSmartPolicy = 'super-smart' | DynamicPolicy;
type SmartPolicy = 'smart' | SuperSmartPolicy;
type RecoveryPolicy = 'recovery-range' | 'recovery-swing' | SmartPolicy;
type QuietPolicy = 'quiet-range' | 'quiet-swing' | RecoveryPolicy;
type ReboundPolicy = 'rebound-range' | 'rebound-swing' | QuietPolicy;

/** Missing on the original fixed 10% entry / 5% exit strategies. */
export type QuotePolicy =
  | 'range-switch'
  | 'active-range'
  | 'swing-return'
  | 'swing-premium'
  | 'session-swing'
  | 'session-pulse'
  | 'reserve-range'
  | 'reserve-swing'
  | ReboundPolicy
  | 'momentum-range'
  | 'momentum-swing'
  | PairPolicy;

const HOUR = 3_600_000;

/** Initial net sale gain as a percentage of the first order. */
const SALE_TARGETS: Record<QuotePolicy, bigint> = {
  // Smart for pairs sets its own target in `pair-rule.ts` and never reads this one.
  'pair-v1': 3n,
  'pair-v2': 3n,
  'pair-v3': 3n,
  'pair-v4': 3n,
  'pair-v5': 3n,
  'pair-v6': 3n,
  'pair-v7': 3n,
  'pair-v8': 3n,
  'pair-v9': 3n,
  'pair-v10': 3n,
  'pair-v11': 3n,
  'pair-v12': 3n,
  'pair-v13': 3n,
  'pair-v14': 3n,
  'pair-v15': 3n,
  'pair-v16': 3n,
  'pair-v17': 3n,
  'pair-v18': 3n,
  'pair-v19': 3n,
  'pair-v20': 3n,
  'pair-v21': 3n,
  'pair-v22': 3n,
  'pair-v23': 3n,
  'pair-v24': 3n,
  'pair-v25': 3n,
  'pair-v26': 3n,
  'pair-v27': 3n,
  [PAIR_ACTIVE_POLICY]: 3n,
  [PAIR_SLOW_POLICY]: 3n,
  smart: 25n,
  'super-smart': 25n,
  'super-smart-flex': 25n,
  'super-smart-adaptive': 25n,
  'super-smart-shield': 25n,
  'super-smart-edge': 25n,
  'super-smart-pulse': 25n,
  'super-smart-guarded': 25n,
  'super-smart-curve': 25n,
  'super-smart-orbit': 25n,
  'smart-v2': 25n,
  'smart-v3': 25n,
  'smart-v4': 25n,
  'smart-v5': 25n,
  'smart-v6': 25n,
  'smart-v7': 25n,
  'smart-v8': 25n,
  'smart-v9': 25n,
  'smart-v10': 25n,
  'smart-v11': 25n,
  'smart-v12': 25n,
  'smart-v13': 25n,
  'smart-v14': 25n,
  'smart-v15': 25n,
  'smart-v16': 25n,
  'smart-v17': 25n,
  'smart-v18': 25n,
  'smart-v19': 25n,
  'smart-v20': 25n,
  'smart-v21': 25n,
  'smart-v22': 25n,
  'active-range': 5n,
  'range-switch': 10n,
  'swing-return': 2n,
  'swing-premium': 8n,
  'session-swing': 12n,
  'session-pulse': 12n,
  'reserve-range': 10n,
  'reserve-swing': 10n,
  'rebound-range': 10n,
  'rebound-swing': 10n,
  'recovery-range': 25n,
  'recovery-swing': 25n,
  'quiet-range': 10n,
  'quiet-swing': 10n,
  'momentum-range': 10n,
  'momentum-swing': 10n,
};

/** Share the exact DAI identity check across the picker, historical replay and paper engine. */
export function isPracticeDai(asset: BotAsset): boolean {
  return asset.address === DAI.address && asset.decimals === DAI.decimals && asset.symbol === DAI.symbol;
}

export { isPairPolicy };

/** Policies that may run live with a quote target. Each one is pinned to the exact terms of its review. */
export function isLivePolicy(policy?: string): policy is PairPolicy | OrbitPolicy {
  return isPairPolicy(policy) || usesOrbitRules(policy);
}

/** Policies whose ledger keeps the block time of a live purchase and binds the position to that receipt. */
export function recordsPurchase(policy?: string): boolean {
  return isPairPolicy(policy) || usesTimingRules(policy);
}

/** V17 checks the sale's inclusion minute before reentry, independently of local receipt latency. */
export function recordsTradeTime(policy: string | undefined, buying: boolean): boolean {
  return buying ? recordsPurchase(policy) : usesPairConfirmation(policy);
}

/** All Smart revisions retain Orbit's guarded orders, review terms and session checks. */
export function usesOrbitRules(policy?: string): policy is OrbitPolicy {
  return policy === 'super-smart-orbit' || policy === 'smart-v2' || usesStagedExits(policy);
}

/** Preserve the Curve recovery checks for later reviews. */
export function usesCurveRules(policy?: string): policy is 'super-smart-curve' | OrbitPolicy {
  return policy === 'super-smart-curve' || usesOrbitRules(policy);
}

/** Versioned paper strategies with whole-lot marks and a persistent peak-equity budget. */
export function usesGuardedRules(policy?: string): policy is 'super-smart-guarded' | 'super-smart-curve' | OrbitPolicy {
  return policy === 'super-smart-guarded' || usesCurveRules(policy);
}

/** Retain Pulse's common entry and exit checks for subsequent reviews. */
export function usesPulseRules(policy?: string): boolean {
  return policy === 'super-smart-pulse' || usesGuardedRules(policy);
}

/**
 * Only these review versions may risk additional opening capital.
 * Older paper sessions must always open at their reviewed base.
 */
export function hasVariableOpening(policy?: string): boolean {
  return policy === 'super-smart-edge' || usesPulseRules(policy);
}

/** Fee-dependent policies require the original directional fee review on each new bid. */
export function isAdaptivePolicy(policy?: string): policy is AdaptivePolicy {
  return policy === 'super-smart-adaptive' || policy === 'super-smart-shield' || hasVariableOpening(policy);
}

/** Previously reviewed paper bots keep their original sizing and sale policy. */
export function isDynamicPolicy(policy?: string): policy is DynamicPolicy {
  return policy === 'super-smart-flex' || isAdaptivePolicy(policy);
}

/** All Super Smart variants require continuous history and frozen price evidence. */
export function isSuperSmartPolicy(policy?: string): policy is SuperSmartPolicy {
  return policy === 'super-smart' || isDynamicPolicy(policy);
}

/** All automatic presets require the verified XOR to DAI pair. */
export function isSmartPolicy(policy?: string): policy is SmartPolicy {
  return policy === 'smart' || isSuperSmartPolicy(policy);
}

/** Recovery applies an extra execution-time check to the full lookback before buying. */
export function isRecoveryPolicy(policy?: QuotePolicy): policy is RecoveryPolicy {
  return policy === 'recovery-range' || policy === 'recovery-swing' || isSmartPolicy(policy);
}

/** Quiet presets also consider discounts during periods of low price movement. */
export function isQuietPolicy(policy?: QuotePolicy): policy is QuietPolicy {
  return policy === 'quiet-range' || policy === 'quiet-swing' || isRecoveryPolicy(policy);
}

/** These paper policies reserve impact headroom and use an entry cost allowance. */
export function isReboundPolicy(policy?: QuotePolicy): policy is ReboundPolicy {
  return policy === 'rebound-range' || policy === 'rebound-swing' || isQuietPolicy(policy);
}

/** Percentage of the reviewed impact limit available to a Rebound purchase. */
export const REBOUND_BID_LIMIT_PERCENT = 95;
/** Review prices the maximum lot, so even a smaller Dynamic bid keeps additional headroom. */
export const DYNAMIC_BID_LIMIT_PERCENT = 85;

/** Leave more room for the reverse swap on costly repeats or when little profit has been banked. */
export function bidImpactLimit(
  policy: QuotePolicy | undefined,
  order: bigint,
  fees: bigint,
  settledGain?: bigint
): 85 | 90 | 95 {
  if (isDynamicPolicy(policy)) return DYNAMIC_BID_LIMIT_PERCENT;
  return isSmartPolicy(policy) && settledGain !== undefined && (settledGain * 10n < order || fees * 100n > order * 12n)
    ? 90
    : REBOUND_BID_LIMIT_PERCENT;
}

/** Apply a percentage of the reviewed ceiling without rounding the quoted impact. */
export function withinReboundBidImpact(
  absoluteImpact: string,
  ceiling: string,
  limit: 85 | 90 | 95 = REBOUND_BID_LIMIT_PERCENT
): boolean {
  return percent(absoluteImpact).mul(100).lte(percent(ceiling).mul(limit));
}

/** Momentum entries use only prices already observed when the quote was requested. */
export function isMomentumPolicy(policy?: QuotePolicy): boolean {
  return policy === 'momentum-range' || policy === 'momentum-swing' || isReboundPolicy(policy);
}

/** These policies tighten late re-entry when earlier sales have earned little XOR. */
export function isReservePolicy(policy?: QuotePolicy): boolean {
  return policy === 'reserve-range' || policy === 'reserve-swing' || isMomentumPolicy(policy);
}

/** These paper policies can accept a loss during the last six hours of a fixed session. */
export function isSessionPolicy(policy?: QuotePolicy): boolean {
  return policy === 'session-swing' || policy === 'session-pulse' || isReservePolicy(policy);
}

/** Use the time left at execution. An omitted clock supplies only the initial display target. */
export function quotePhase(
  policy: QuotePolicy | undefined,
  remainingMs: number | undefined,
  firstPurchase = false
): 'regular' | 'exit-only' | 'settle' {
  if (!isSessionPolicy(policy) || remainingMs === undefined) return 'regular';
  if (!Number.isSafeInteger(remainingMs) || remainingMs <= 0) throw new Error('bots.errors.session');
  if (remainingMs <= 6 * HOUR) return 'settle';
  if (firstPurchase && (policy === 'quiet-range' || usesFrontierRules(policy)) && remainingMs <= 24 * HOUR)
    return 'exit-only';
  return remainingMs <= 12 * HOUR ? 'exit-only' : 'regular';
}

/** Stored JSON can contain arrays or inherited property names. Never coerce them to a policy. */
function isQuotePolicy(value: unknown): value is QuotePolicy {
  return typeof value === 'string' && Object.hasOwn(SALE_TARGETS, value);
}

/** A frozen price and the extra percentage of principal required above the two fees. */
export interface QuoteReference {
  /** Calculated from completed closes, shared across sessions without mutable portfolio state. */
  regime?: GuardedRegime;
  /** Recent peak for an eligible first-purchase pullback. Frozen with the completed closes. */
  pullbackHigh?: bigint;
  /** Session-specific evidence, attached to a copy when freezing a guarded bid. */
  budget?: GuardedBudget;
  price36: bigint;
  bufferPercent: bigint;
  /** The complete frozen decision of a pair policy, which reads none of the other fields. */
  pair?: PairReference;
  /** Independent bids calculated from the same completed observation, never the next pool. */
  smart?: { firstPurchase: boolean; quiet: QuoteReference; momentum: QuoteReference; support?: DailySupport };
  momentum?: {
    quiet: boolean;
    high36: bigint;
    firstHigh?: bigint;
    quartile?: bigint;
    rebound?: ReboundPolicy;
    recovery?: RecoverySignal;
    blocked?: boolean;
    breakEven?: boolean;
    rising?: boolean;
    /** Additional first-purchase prices on quiet days. The regular price is the full-window upper quartile. */
    tightHigh?: bigint;
    high48?: bigint;
    peak?: bigint;
    /** Frozen close after a decline, available only when buying again. */
    pullback?: bigint;
  };
}

/** Size the reviewed cap from the selected starting principal. Round down to a base unit. */
export function superSmartMaximum(base: bigint): bigint {
  if (typeof base !== 'bigint' || base <= 0n || (base * 3n) / 2n >= 1n << 128n) throw new Error('bots.errors.amount');
  return (base * 3n) / 2n;
}

/** Recover the exact starting principal from the reviewed cap. Reject a noncanonical amount. */
export function superSmartBase(maximum: bigint): bigint {
  if (typeof maximum !== 'bigint' || maximum <= 0n) throw new Error('bots.errors.amount');
  const base = (maximum * 2n + 2n) / 3n;
  if (superSmartMaximum(base) !== maximum) throw new Error('bots.errors.amount');
  return base;
}

/**
 * Keep the reviewed ceiling within 30% of the 10 XOR paper balance for faster repeats.
 * The fee comparison uses the starting order so a larger proposed trade cannot qualify itself.
 */
export function adaptiveRepeats(policy: QuotePolicy | undefined, maximum: bigint, fees?: bigint): boolean {
  if (!isAdaptivePolicy(policy)) return false;
  if (typeof fees !== 'bigint' || fees < 0n) throw new Error('bots.errors.quote');
  return maximum <= 3n * 10n ** 18n && fees * 100n <= superSmartBase(maximum) * 12n;
}

/** Fixed price impact ceiling for a sale under a staged Smart review, in basis points. */
export const SMART_SALE_LIMIT_BPS = 500n;

/** Policies using a fixed-point size grid and cumulative partial sale costs. */
export function usesResilientRules(
  policy?: string
): policy is
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v12' || usesFrontierRules(policy);
}

/** Policies requiring room for one more buyer and one paid failure. */
export function usesCrowdRules(
  policy?: string
): policy is
  | 'smart-v11'
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v11' || usesResilientRules(policy);
}

/** Smart revisions with a depth-dependent opening and aggregate final remainder. */
export function usesLiquidityRules(
  policy?: string
): policy is
  | 'smart-v10'
  | 'smart-v11'
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v10' || usesCrowdRules(policy);
}

/** Policies that count realized gains toward the delayed base-repeat target. */
export function usesCreditRules(
  policy?: string
): policy is
  | 'smart-v9'
  | 'smart-v10'
  | 'smart-v11'
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v9' || usesLiquidityRules(policy);
}

/** Policies with independent entry floors and confirmation of a recovered dip. */
export function usesDipRules(
  policy?: string
): policy is
  | 'smart-v8'
  | 'smart-v9'
  | 'smart-v10'
  | 'smart-v11'
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v8' || usesCreditRules(policy);
}

/** Versions with an early recovery opening and a variable proceeds-funded repeat. */
export function usesRecoveryRules(
  policy?: string
): policy is
  | 'smart-v7'
  | 'smart-v8'
  | 'smart-v9'
  | 'smart-v10'
  | 'smart-v11'
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v7' || usesDipRules(policy);
}

/** Smart versions using stressed opening sizes and fee-backed late rebounds. */
export function usesReboundRules(
  policy?: string
): policy is
  | 'smart-v6'
  | 'smart-v7'
  | 'smart-v8'
  | 'smart-v9'
  | 'smart-v10'
  | 'smart-v11'
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v6' || usesRecoveryRules(policy);
}

/** Reviews with two-window repeat signals, verified purchase age and capacity-based exits. */
export function usesTimingRules(
  policy?: string
): policy is
  | 'smart-v5'
  | 'smart-v6'
  | 'smart-v7'
  | 'smart-v8'
  | 'smart-v9'
  | 'smart-v10'
  | 'smart-v11'
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v5' || usesReboundRules(policy);
}

/** Smart reviews with capacity-based sizing, cumulative proceeds and up to three sales. */
export function usesDepthExits(
  policy?: string
): policy is
  | 'smart-v4'
  | 'smart-v5'
  | 'smart-v6'
  | 'smart-v7'
  | 'smart-v8'
  | 'smart-v9'
  | 'smart-v10'
  | 'smart-v11'
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v4' || usesTimingRules(policy);
}

/** Only explicitly reviewed strategies may use the 5% exit ceiling and sell part of the opening. */
export function usesStagedExits(
  policy?: string
): policy is
  | 'smart-v3'
  | 'smart-v4'
  | 'smart-v5'
  | 'smart-v6'
  | 'smart-v7'
  | 'smart-v8'
  | 'smart-v9'
  | 'smart-v10'
  | 'smart-v11'
  | 'smart-v12'
  | 'smart-v13'
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v3' || usesDepthExits(policy);
}

/**
 * A full-position XYK impact i gives the odds held/reserve = i/(1-i).
 * To keep impact at or below 5%, sell at most reserve/19. Round the full
 * quote's impact up before sizing and independently verify the smaller quote.
 * Zero means no partial is authorized. Always try a full sale first.
 */
export function stagedSaleInput(
  policy: QuotePolicy | undefined,
  held: bigint,
  fullImpactBps: bigint,
  partsSold: number
): bigint {
  if (
    !usesStagedExits(policy) ||
    held < 2n ||
    fullImpactBps <= SMART_SALE_LIMIT_BPS ||
    fullImpactBps >= 1500n ||
    (partsSold !== 0 && partsSold !== 1)
  )
    return 0n;
  if (policy === 'smart-v3') return partsSold === 0 ? held / 2n : 0n;
  // At this impact 55% of inventory fits comfortably under 5%.
  // Leave a substantial second portion to absorb its fixed network fee.
  if (usesAdaptiveRules(policy) && partsSold === 0 && held >= 3n && fullImpactBps <= 600n) return (held * 55n) / 100n;
  const capacity =
    (held * (10000n - fullImpactBps) * SMART_SALE_LIMIT_BPS) / ((10000n - SMART_SALE_LIMIT_BPS) * fullImpactBps);
  if (partsSold === 1) {
    if (!usesTimingRules(policy)) return capacity >= held / 2n ? held / 2n : 0n;
    // Infer a lower bound on the reserve from rounded-up impact. The final
    // remainder must fit at 5% on the post-sale curve, including integer dust.
    // At the next close a new executable quote must independently fit.
    // Leave a larger final slice to cover its fee. With impact i, require
    // 19 i (held - middle) <= (10000 - i) held + i middle after this sale.
    // Keep the prior split if rounding would leave dust or an oversized remainder.
    if (usesTightRecovery(policy) && fullImpactBps <= 800n) {
      // V20 budgets an extra half of the observed impact for depletion
      // before the last sale. Use one division to avoid double rounding.
      const denominator = usesReboundRoom(policy) ? 20000n + fullImpactBps : 20000n;
      const middle = (held * (10000n - fullImpactBps)) / denominator;
      if (middle > 0n && middle <= capacity && 20n * fullImpactBps * (held - middle) <= 10000n * held) return middle;
    }
    const piece = capacity < held / 2n ? capacity : held / 2n;
    const reserveAfter = (10000n - fullImpactBps) * held + fullImpactBps * piece;
    return 19n * fullImpactBps * (held - piece) <= reserveAfter ? piece : 0n;
  }
  if (held < 3n || (!usesTimingRules(policy) && capacity < (held + 2n) / 3n)) return 0n;
  // Allow for a further 5% decline in sale capacity before selecting
  // the larger split. The live quote still has to fit the impact ceiling.
  const maximum = usesFineGrid(policy) ? (held * (95n * capacity >= 60n * held ? 60n : 55n)) / 100n : (2n * held) / 3n;
  return capacity < maximum ? capacity : maximum;
}

/** The second partial always leaves exactly one more sale, even when smaller than half. */
export function stagedSaleFees(policy: QuotePolicy | undefined, held: bigint, input: bigint, partsSold = 0): bigint {
  if (input <= 0n || input > held) throw new Error('bots.errors.amount');
  if (input === held) return 1n;
  return usesDepthExits(policy) && partsSold === 0 && input < held / 2n ? 3n : 2n;
}

/**
 * Require the original target on the cumulative sold share, less only realized net proceeds.
 * From v10 the final remainder can settle at cost. V12 also applies that
 * target to the cumulative sold share on a second partial sale.
 * The caller adds this sale's fee and any failed attempts since the previous receipt.
 * A separate per-sale floor always applies, even when earlier proceeds cover the target.
 */
export function stagedSaleMinimum(
  whole: bigint,
  held: bigint,
  input: bigint,
  original: bigint,
  received: bigint,
  finalCost?: bigint,
  policy?: QuotePolicy,
  split?: { first: bigint; buyFee: bigint; ageMs?: number }
): bigint {
  if (finalCost !== undefined && finalCost <= 0n) throw new Error('bots.errors.amount');
  if (held > original || input <= 0n || input > held || (held === original && received !== 0n))
    throw new Error('bots.errors.amount');
  const settle = held < original && (input === held || usesResilientRules(policy));
  if (usesFrontierRules(policy) && settle && split && finalCost !== undefined && split.first <= original - held)
    finalCost =
      stagedRiskTarget(
        finalCost - split.buyFee,
        split.buyFee,
        original,
        split.first,
        split.ageMs,
        input === held ? 'last' : 'middle',
        policy
      ) ?? finalCost;
  const amount = settle && finalCost !== undefined && finalCost < whole ? finalCost : whole;
  const required = salePortion(amount, original - held + input, original);
  return required > received ? required - received : 0n;
}

/** Keep the earlier impact grant for saved bots. New Smart reviews cap every sale at 5%. */
export function saleImpactLimit(policy: QuotePolicy | undefined, ordinaryBps: bigint): bigint {
  if (ordinaryBps <= 0n || ordinaryBps > 10000n) throw new Error('bots.errors.policy');
  return usesStagedExits(policy) ? SMART_SALE_LIMIT_BPS : ordinaryBps;
}

/** Minimum gross proceeds for a stressed exit. The ordinary sale target still applies. */
export function stressedExitFloor(order: bigint, fees: bigint): bigint {
  if (order <= 0n || fees < 0n) throw new Error('bots.errors.amount');
  return (3n * order + 3n) / 4n + fees;
}

/** Allocate a whole-position minimum upwards. Charge the actual sale fee separately on every leg. */
export function salePortion(whole: bigint, input: bigint, original: bigint): bigint {
  if (whole < 0n || input <= 0n || input > original) throw new Error('bots.errors.amount');
  return (whole * input + original - 1n) / original;
}

/** Reserve both fees before using profits. Avoid crossing the base into a different bid schedule. */
function proceedsOrder(base: bigint, gain: bigint, fees: bigint, policy?: QuotePolicy): bigint {
  const minimum = (7n * base) / 8n;
  const available = gain - fees;
  return usesRecoveryRules(policy) && available >= minimum && available < base ? available : minimum;
}

/** An extra small repeat may put at most the proceeds of completed cycles at risk. */
export function validProceedsOrder(
  order: bigint,
  base: bigint,
  gain: bigint,
  fees: bigint,
  policy?: QuotePolicy
): boolean {
  return order === proceedsOrder(base, gain, fees, policy) && guardedFeesFit(order, base, fees) && gain >= order + fees;
}

/** A short recovery order is a distinct, integer-rounded opening step. */
function recoveryOpening(base: bigint, policy?: QuotePolicy): bigint {
  if (usesCreditRules(policy)) return (7n * base) / 6n;
  return usesDipRules(policy) ? (43n * base) / 40n : (21n * base) / 20n;
}

/**
 * A blocked recovery opening can reduce exposure on its first partial sale.
 * Recover the allocated principal and purchase fee. Cap the shortfall after
 * the sale fee at both one fee and one eighth of that portion's principal.
 * Callers still enforce the per-sale minimum, expiry, fees and impact limit.
 */
export function smartPartialMinimum(
  whole: bigint,
  order: bigint,
  maximum: bigint,
  buyFee: bigint,
  sellFee: bigint,
  input: bigint,
  original: bigint,
  ageMs: number | undefined,
  policy: QuotePolicy = 'smart-v7'
): bigint {
  if (order <= 0n || buyFee < 0n || sellFee < 0n || whole < sellFee || input >= original)
    throw new Error('bots.errors.amount');
  const normal = salePortion(whole - sellFee, input, original) + sellFee;
  if (ageMs === undefined || !Number.isSafeInteger(ageMs) || !usesRecoveryRules(policy)) return normal;
  const base = superSmartBase(maximum);
  const early = ageMs >= HOUR && ageMs <= 6 * HOUR && order === recoveryOpening(base, policy);
  // Only the 77/80 opening may use a second-day recovery. No additional split is permitted.
  const delayed = usesCreditRules(policy) && ageMs >= 24 * HOUR && ageMs <= 36 * HOUR && order === (77n * base) / 80n;
  if (usesResilientRules(policy) && !delayed && ageMs >= HOUR) {
    const cost = usesFrontierRules(policy)
      ? stagedRiskTarget(order, buyFee, original, input, ageMs, 'first', policy)
      : undefined;
    // A three-part sale still has two network fees ahead. Seek up to
    // 2.5% net on the first slice without raising a lower ordinary target.
    const cushion = usesReboundRoom(policy) && input < original / 2n && ageMs < 24 * HOUR ? (order + 39n) / 40n : 0n;
    const partial = salePortion(cost ?? order + buyFee + cushion, input, original) + sellFee;
    return partial < normal ? partial : normal;
  }
  if (!early && !delayed) return normal;
  const allowance = (order * input) / (8n * original);
  const cost = salePortion(order + buyFee, input, original);
  const protectedMinimum = cost + sellFee - (sellFee < allowance ? sellFee : allowance);
  // A near-expiry whole-sale allowance must not weaken the approved first-split limit.
  if (usesLiquidityRules(policy)) return protectedMinimum;
  return protectedMinimum < normal ? protectedMinimum : normal;
}

/**
 * Verify the exact 77/80, 8/9 or 15/16 opening under its reviewed policy. Require the same fee
 * coverage as at the signal, except when validating a legacy paper snapshot.
 */
export function validBudgetOpening(
  order: bigint,
  base: bigint,
  fees?: bigint,
  policy: QuotePolicy = 'smart-v8'
): boolean {
  return (
    base > 0n &&
    base <= 2n * 10n ** 18n &&
    order > 0n &&
    (order === (77n * base) / 80n ||
      (usesCreditRules(policy) && order === (8n * base) / 9n) ||
      (usesLiquidityRules(policy) && order === (15n * base) / 16n)) &&
    (fees === undefined || (fees >= 0n && fees * 100n <= 12n * base))
  );
}

/**
 * Translate the reduced order's minimum into the original base order's units.
 * XYK output is proportional to z/(R+z). Recover R in input units from the
 * estimated impact of the maximum size. This only normalizes the signal.
 * Actual fees, impact, guard budget and all exit costs use the real principal.
 */
function openingScale(
  reference: QuoteReference,
  order: bigint,
  maximum: bigint | undefined,
  fees: bigint,
  gain?: bigint
) {
  if (!usesDipRules(reference.momentum?.rebound) || gain !== undefined || maximum === undefined) return;
  const base = superSmartBase(maximum);
  const policy = reference.momentum.rebound;
  if (!validBudgetOpening(order, base, fees, policy) || !adaptiveRepeats(policy, maximum, fees)) return;
  // On an 8/9 pullback use the standard bid for the actual principal.
  if (usesCreditRules(policy) && reference.pullbackHigh && order === (8n * base) / 9n) return;
  const i = reference.budget?.impactBps;
  if (!i || i < 0n || i >= 10000n) throw new Error('bots.errors.quote');
  const reserve = maximum * (10000n - i);
  return { base, numerator: order * (reserve + base * i), denominator: base * (reserve + order * i) };
}

/** Maximum opening before any gains. Round down and stay within the reviewed ceiling. */
export function openingLimit(maximum: bigint, fees: bigint, policy?: QuotePolicy): bigint {
  const base = superSmartBase(maximum);
  if (usesCrowdRules(policy) || !adaptiveRepeats('super-smart-edge', maximum, fees)) return base;
  if (usesOrbitRules(policy)) return (base * 6n) / 5n;
  return usesCurveRules(policy) ? (base * 47n) / 40n : (base * 115n) / 100n;
}

/** Verify an exact enlarged principal on restore. Live admission also recomputes the frozen choice. */
export function validOpeningIncrease(order: bigint, maximum: bigint, fees: bigint, policy?: QuotePolicy): boolean {
  if (!hasVariableOpening(policy)) return false;
  const base = superSmartBase(maximum);
  const cap = openingLimit(maximum, fees, policy);
  if (order <= base || order > cap) return false;
  return (
    (usesRecoveryRules(policy) && order === recoveryOpening(base, policy)) ||
    (policy === 'smart-v6' && order === (11n * base) / 10n) ||
    order === cap ||
    (usesOrbitRules(policy) && (order === (base * 47n) / 40n || order === (base * 23n) / 20n))
  );
}

/** Only the first lot may use the smaller pullback or falling-market steps. */
export function orbitReducedOpening(order: bigint, base: bigint, policy?: QuotePolicy): boolean {
  return (
    order > 0n &&
    (order === (7n * base) / 8n ||
      order === (39n * base) / 40n ||
      (usesDepthExits(policy) && order === (9n * base) / 10n))
  );
}

/** An enlarged opening risks initial capital. It must also fit the absolute 2.5% impact budget. */
export function requiresLowImpact(
  policy: QuotePolicy | undefined,
  maximum: bigint,
  order: bigint,
  firstLot: boolean
): boolean {
  return hasVariableOpening(policy) && firstLot && order > superSmartBase(maximum);
}

/**
 * A new low can move the recovery benchmark just as the offer becomes affordable.
 * For a funded repeat in a liquid pool, compare a material one-hour dip to the
 * preceding complete window. Never search further back or borrow an old budget.
 * Both windows must be valid. Carry the larger delay loss into sizing and execution.
 */
export function smartRepeatReference(
  current: QuoteReference,
  previousClose: bigint,
  gain: bigint,
  maximum: bigint,
  previous: () => QuoteReference
): QuoteReference {
  const { budget, regime, smart, momentum } = current;
  const support = smart?.support;
  if (
    !usesTimingRules(momentum?.rebound) ||
    momentum.blocked ||
    smart?.firstPurchase !== false ||
    !budget ||
    !regime ||
    !support ||
    support.sustained.crash ||
    regime.tailBps >= 1500n ||
    budget.impactBps <= 0n ||
    budget.impactBps > 300n ||
    budget.costBps <= 0n ||
    previousClose <= support.close
  )
    return current;
  const drop = (previousClose - support.close) * 10000n;
  if (drop < budget.costBps * previousClose || drop >= 1500n * previousClose) return current;
  const base = superSmartBase(maximum);
  // Align the previous-window test with the liquid repeat schedule. Even
  // after a 25% settlement loss, the expanded amount leaves a gain cushion.
  const light = usesLiquidityRules(momentum.rebound) ? gain * 5n < 2n * base : gain * 2n < base;
  // Below the funded threshold, a borrowed signal needs a positive
  // cushion and a 10–15% dip. Never borrow through a current volatility veto.
  if (
    light &&
    (!usesReboundRules(momentum.rebound) ||
      gain <= 0n ||
      gain * 10n >= base ||
      drop < 1000n * previousClose ||
      current.bufferPercent === 25n ||
      regime.tailBps > 1000n ||
      regime.delayBps > 250n ||
      budget.costBps > 250n)
  )
    return current;
  const prior = previous();
  if (
    prior.momentum?.rebound !== momentum.rebound ||
    prior.momentum.blocked ||
    prior.smart?.firstPurchase !== false ||
    prior.smart.support?.close !== previousClose ||
    prior.smart.support.sustained.crash ||
    !prior.regime ||
    prior.regime.tailBps >= 1500n
  )
    return current;
  if (
    light &&
    (!prior.smart.support.sustained.recovered ||
      prior.smart.support.events?.falling !== false ||
      prior.bufferPercent === 25n ||
      prior.regime.tailBps > 1000n ||
      prior.regime.delayBps > 250n)
  )
    return current;
  return {
    ...prior,
    budget,
    regime: {
      ...prior.regime,
      tailBps:
        (light || usesResilientRules(momentum.rebound)) && regime.tailBps > prior.regime.tailBps
          ? regime.tailBps
          : prior.regime.tailBps,
      delayBps: regime.delayBps > prior.regime.delayBps ? regime.delayBps : prior.regime.delayBps,
    },
  };
}

/**
 * Check the actual 7/6 candidate against both reserve contractions before
 * allowing a short recovery. At quarter depth, a half sale must still fit
 * after a 25% jump in impact odds. At 15% depth, allow a third sale only
 * when three 5% sales can absorb the lot after a move to the lower quartile
 * estimate and an extra delay haircut. Every sale still needs a fresh quote.
 */
function recoveryFitsDepth(maximum: bigint, proposed: bigint, reference: QuoteReference, stressed: boolean): boolean {
  const { budget, regime, momentum, smart } = reference;
  const support = smart?.support;
  if (!budget || !regime || !momentum?.recovery || !support?.events || support.close <= 0n) return false;
  const i = budget.impactBps;
  if (i <= 0n || i >= 10000n || regime.delayBps < 0n || regime.delayBps >= 10000n) return false;
  const impact = impactBps(proposed * i, maximum * (10000n - i) + proposed * i);
  if (5n * impact * 9500n > 2n * SMART_SALE_LIMIT_BPS * 10000n) return false;
  if (!stressed) return true;
  const hourly = momentum.recovery.quartile;
  const runs = support.events.quartile;
  const anchor = hourly < runs ? hourly : runs;
  return (
    anchor >= support.close && 19n * impact * anchor * 10000n <= 4500n * support.close * (10000n - regime.delayBps)
  );
}

/**
 * A recovered repeat may use a fixed 1.25% increment fully covered by
 * settled gains. A fixed step also makes the principal verifiable on restore.
 */
export function isSmallRepeat(policy: QuotePolicy | undefined, order: bigint, base: bigint, gain?: bigint): boolean {
  const extra = base / 80n;
  return (
    usesLiquidityRules(policy) &&
    extra > 0n &&
    gain !== undefined &&
    gain >= extra &&
    20n * gain < base &&
    order === base + extra
  );
}

/** Require the two price distributions and the second sustained high to cover the reviewed fees. */
function smallRepeatSupported(reference: QuoteReference, base: bigint, fees: bigint): boolean {
  const { regime, budget, momentum } = reference;
  const support = reference.smart?.support;
  if (!regime || !budget || !momentum?.recovery || !support?.events) return false;
  const { sustained, events, close } = support;
  return (
    budget.impactBps > 0n &&
    budget.impactBps <= 300n &&
    budget.costBps > 0n &&
    budget.costBps <= 250n &&
    regime.tailBps <= 1000n &&
    regime.delayBps <= 100n &&
    regime.trendBps > 0n &&
    reference.bufferPercent <= 5n &&
    sustained.recovered &&
    !events.falling &&
    !sustained.crash &&
    sustained.day >= close &&
    momentum.recovery.high < 2n * close &&
    [sustained.second, events.quartile, momentum.recovery.quartile].every(
      (price) => (price - close) * base >= fees * close
    )
  );
}

/**
 * A calm recovery can use the whole base. Reserve a sixteenth for moderate
 * volatility and a ninth when depth or the estimated loss tail worsens.
 * The earlier order and the ordinary budget both remain upper bounds.
 */
function depthOpening(base: bigint, reference: QuoteReference): bigint {
  const { regime, budget, momentum } = reference;
  const support = reference.smart?.support;
  const reduced = (8n * base) / 9n;
  if (
    !regime ||
    !budget ||
    budget.impactBps > 400n ||
    // The v11 stress budget prices the measured tail and queue together.
    // Keep the earlier tail cap in thin pools and without two corroborating prices.
    (regime.tailBps >= 1000n &&
      !(
        usesCrowdRules(momentum?.rebound) &&
        budget.impactBps <= 300n &&
        support?.events &&
        momentum.recovery &&
        100n * support.events.quartile >= 115n * support.close &&
        100n * momentum.recovery.quartile >= 115n * support.close
      )) ||
    regime.delayBps > 150n ||
    (budget.impactBps > 300n && (regime.delayBps > 100n || (support?.events?.falling && regime.tailBps > 500n))) ||
    (support?.events && support.events.quartile < support.close && regime.tailBps > 500n)
  )
    return reduced;
  if (
    momentum?.quiet &&
    support?.events &&
    !support.events.falling &&
    support.sustained.recovered &&
    !support.sustained.crash &&
    regime.trendBps >= 0n &&
    reference.bufferPercent > 0n &&
    regime.tailBps <= budget.costBps &&
    4n * regime.delayBps <= budget.costBps &&
    support.sustained.day >= support.close
  )
    return base;
  return (15n * base) / 16n;
}

/**
 * At 14% remaining token depth, allow at most three pieces of reserve/19.
 * Stress token depletion by the larger sustained recovery ratio. This is
 * only a sizing projection. Each sale still needs a fresh executable bid.
 */
function fitsRecoverySales(reference: QuoteReference, order: bigint, maximum: bigint): boolean {
  const support = reference.smart?.support;
  const i = reference.budget?.impactBps;
  if (!support || !i || i <= 0n || i >= 10000n || support.close <= 0n) return false;
  const j = impactBps(order * i, maximum * (10000n - i) + order * i);
  const { second, day } = support.sustained;
  const high = second > day ? second : day;
  const stress = high > support.close ? high : support.close;
  return 19n * j * stress <= 4200n * support.close;
}

/**
 * Freeze one input from settled proceeds, reviewed directional fees and completed closes.
 * Recompute from the same evidence on admission, before charging either fee.
 */
export function superSmartOrder(
  maximum: bigint,
  reference: QuoteReference,
  settledGain?: bigint,
  reviewedFees?: bigint,
  reviewedBuyFee?: bigint
): bigint {
  if (usesResilientRules(reference.momentum?.rebound)) {
    if (reviewedFees === undefined || reference.momentum.blocked) return 0n;
    if (
      usesFrontierRules(reference.momentum.rebound) &&
      settledGain === undefined &&
      reference.smart?.support?.frontier?.chasing !== false
    )
      return 0n;
    const base = superSmartBase(maximum);
    const best = resilientOrder(
      base,
      maximum,
      reviewedFees,
      reference.budget,
      reference.regime,
      settledGain === undefined,
      reference.momentum.rebound,
      reviewedBuyFee
    );
    if (
      usesLiquidityBudget(reference.momentum.rebound) &&
      settledGain !== undefined &&
      (backedPullback(reference, best, reviewedFees, settledGain) ||
        coveredPullback(reference, best, reviewedFees, settledGain))
    )
      return best;
    return usesAdaptiveRules(reference.momentum.rebound) && settledGain !== undefined && reference.regime
      ? fundedRepeat(best, base, reviewedFees, settledGain, reference.regime.tailBps)
      : best;
  }
  const preferred = signalOrder(maximum, reference, settledGain, reviewedFees);
  if (!usesCrowdRules(reference.momentum?.rebound)) return preferred;
  if (reviewedFees === undefined) return 0n;
  return crowdedOrder(
    preferred,
    superSmartBase(maximum),
    maximum,
    reviewedFees,
    reference.budget,
    reference.regime,
    settledGain === undefined
  );
}

/** Determine the signal's size before any additional queue and inventory checks. */
function signalOrder(maximum: bigint, reference: QuoteReference, settledGain?: bigint, reviewedFees?: bigint): bigint {
  let desired = proposedPrincipal(maximum, reference, settledGain, reviewedFees);
  if (!usesGuardedRules(reference.momentum?.rebound)) return desired;
  if (reviewedFees === undefined) return 0n;
  const base = superSmartBase(maximum);
  const smallRepeat = base + base / 80n;
  if (
    desired === base &&
    isSmallRepeat(reference.momentum.rebound, smallRepeat, base, settledGain) &&
    adaptiveRepeats(reference.momentum.rebound, maximum, reviewedFees) &&
    smallRepeatSupported(reference, base, reviewedFees)
  )
    desired = smallRepeat;
  if (
    usesCurveRules(reference.momentum.rebound) &&
    settledGain !== undefined &&
    desired > base &&
    reference.budget &&
    // The extra reversal hurdle applies to the faster reinvestment schedule.
    // Costlier repeats retain their original support and peak-loss constraints.
    adaptiveRepeats(reference.momentum.rebound, maximum, reviewedFees) &&
    !curveExpansionFits(desired, maximum, reviewedFees, reference.budget)
  )
    desired = base;
  const { budget, regime } = reference;
  const support = reference.smart?.support;
  const policy = reference.momentum.rebound;
  const short = recoveryOpening(base, policy);
  if (
    usesStagedExits(policy) &&
    budget &&
    settledGain === undefined &&
    desired > base &&
    budget.impactBps > 0n &&
    budget.impactBps < 10000n
  ) {
    // A half lot at quarter depth has impact odds 2i, where i is buy impact.
    // Allow another 25% increase in those odds as the token reserve contracts.
    const i = impactBps(desired * budget.impactBps, maximum * (10000n - budget.impactBps) + desired * budget.impactBps);
    if (5n * i * 9500n > 2n * 500n * 10000n) desired = (23n * base) / 20n;
    // At 15% of signal depth each 5%-impact sale can absorb 1500/19
    // basis points of the original token reserve. Reduce the opening increase
    // when a decline with material delay risk would need more than two sales.
    if (
      usesReboundRules(policy) &&
      19n * i > 3000n &&
      budget.costBps > 0n &&
      regime &&
      regime.trendBps <= -2n * budget.costBps &&
      3n * regime.delayBps >= budget.costBps
    )
      desired = usesRecoveryRules(policy) ? base : (11n * base) / 10n;
    // For a milder decline, require agreement between equally weighted
    // price runs and hourly prices before trying a short recovery.
    const hourly = reference.momentum.recovery?.quartile;
    const runs = support?.events?.quartile;
    if (
      usesRecoveryRules(policy) &&
      desired > base &&
      regime &&
      regime.tailBps > 500n &&
      regime.trendBps < 0n &&
      reference.momentum.quiet &&
      hourly &&
      runs &&
      alignedQuartiles(hourly, runs) &&
      (!usesCreditRules(policy) || (short <= desired && recoveryFitsDepth(maximum, short, reference, false)))
    )
      desired = short;
  }
  const smaller = (7n * base) / 8n;
  // On thin, volatile markets insert the existing 7/8 step ahead of the 3/4 risk fallback.
  if (
    usesStagedExits(policy) &&
    settledGain === undefined &&
    budget &&
    budget.impactBps > 500n &&
    regime &&
    regime.tailBps > 1000n &&
    desired > smaller
  )
    desired = smaller;
  // When a two-hour downside shock plus the maximum-order impact exhausts
  // the expiry loss allowance, leave additional room to resell the entire lot.
  if (
    usesReboundRules(policy) &&
    settledGain !== undefined &&
    desired === base &&
    budget &&
    regime &&
    reference.bufferPercent === 25n &&
    budget.impactBps >= 400n &&
    regime.tailBps >= 1500n &&
    regime.trendBps <= -1000n &&
    regime.tailBps + budget.impactBps >= 2500n
  )
    desired = (39n * base) / 40n;
  if (
    usesDipRules(policy) &&
    settledGain === undefined &&
    budget &&
    regime &&
    support &&
    adaptiveRepeats(policy, maximum, reviewedFees)
  ) {
    // Avoid the first weak bounce after a large fall in a liquid pool.
    if (
      support.events?.falling &&
      regime.trendBps <= -1500n &&
      budget.impactBps <= 300n &&
      regime.tailBps >= 500n &&
      regime.tailBps <= 1000n &&
      reference.bufferPercent < 10n &&
      regime.delayBps <= 100n
    )
      return 0n;
    // A stable recovery must cover one round trip at the hourly upper quartile
    // and two at the distinct-run upper quartile, with independent two-day support.
    const step = (23n * base) / 20n;
    // Flat clusters can lose the two-close recovery flag as old data roll off.
    // Require both half-day and daily levels to stay inside the estimated
    // one-hour delay allowance, and keep all independent cost tests below.
    const stable =
      usesCreditRules(policy) &&
      regime.trendBps <= regime.delayBps &&
      support.sustained.halfDay >= support.close &&
      (support.sustained.day - support.close) * 10000n <= regime.delayBps * support.close;
    if (
      desired === base &&
      reference.momentum.quiet &&
      !support.sustained.crash &&
      (support.sustained.recovered || stable) &&
      budget.impactBps > 0n &&
      regime.trendBps >= 0n &&
      reference.bufferPercent === 0n &&
      regime.tailBps <= 500n &&
      regime.delayBps <= 100n &&
      budget.impactBps <= 300n &&
      support.events &&
      support.events.median >= support.close &&
      support.sustained.second * 5n >= support.close * 6n &&
      (support.events.quartile - support.close) * step >= 2n * support.close * reviewedFees &&
      reference.momentum.recovery &&
      reference.momentum.recovery.high < 2n * support.close &&
      (reference.momentum.recovery.quartile - support.close) * step >= support.close * reviewedFees
    )
      desired = step;
    const cap = (77n * base) / 80n;
    const opening = usesLiquidityRules(policy) ? depthOpening(base, reference) : cap;
    if (desired <= base && desired > cap && opening < base) desired = cap;
    if (usesCreditRules(policy) && desired <= base) {
      const recovery = reference.momentum.recovery;
      const events = support.events;
      // An hourly decline may already have stabilized before the full-day trend
      // does. Both upper quartiles must confirm the same 15% discount.
      if (
        desired === cap &&
        recovery &&
        events?.falling &&
        reference.momentum.quiet &&
        reference.bufferPercent === 15n &&
        !support.sustained.crash &&
        recovery.high < 2n * support.close &&
        budget.impactBps > 0n &&
        budget.impactBps <= 300n &&
        regime.tailBps > 500n &&
        regime.tailBps <= 1000n &&
        regime.delayBps <= 100n &&
        regime.trendBps < 0n &&
        support.sustained.day * 100n >= support.close * 105n &&
        support.sustained.second * 5n >= support.close * 6n &&
        recovery.quartile * 100n >= support.close * 115n &&
        events.quartile * 100n >= support.close * 115n &&
        alignedQuartiles(recovery.quartile, events.quartile) &&
        recoveryFitsDepth(maximum, short, reference, true)
      )
        desired = short;
      else {
        // A rebound in a liquid market with falling run prices retains the 77/80 ceiling.
        // Apply the remaining cap without undoing a smaller risk order.
        const rebound =
          budget.impactBps <= 300n &&
          regime.tailBps >= 1000n &&
          events?.falling &&
          !support.sustained.recovered &&
          regime.trendBps >= 0n;
        const reduced = usesLiquidityRules(policy) ? opening : (8n * base) / 9n;
        if (!rebound && desired > reduced) {
          const prior = guardedOrder(desired, base, maximum, reviewedFees, budget, regime);
          desired = prior < reduced ? prior : reduced;
        }
      }
    }
  }
  if (
    usesLiquidityRules(policy) &&
    settledGain === undefined &&
    desired === (23n * base) / 20n &&
    adaptiveRepeats(policy, maximum, reviewedFees) &&
    !fitsRecoverySales(reference, desired, maximum)
  )
    desired = (15n * base) / 16n;
  const sized = guardedOrder(desired, base, maximum, reviewedFees, budget, regime);
  // In a thin pool fixed fees take a larger share of smaller orders. Admit a 90% step
  // only when it independently passes the same impact and stress checks as the 7/8 step.
  if (
    usesDepthExits(policy) &&
    settledGain === undefined &&
    sized === smaller &&
    (!usesCreditRules(policy) || !adaptiveRepeats(policy, maximum, reviewedFees)) &&
    budget &&
    regime &&
    budget.impactBps > 500n &&
    regime.tailBps > 1000n &&
    8n * reviewedFees <= base
  ) {
    const proposed = (9n * base) / 10n;
    const i = budget.impactBps;
    const estimate = impactBps(proposed * i, maximum * (10000n - i) + proposed * i);
    if (
      guardedFeesFit(proposed, base, reviewedFees) &&
      fitsGuardedBudget(proposed, reviewedFees, budget, regime, estimate)
    )
      return proposed;
  }
  if (
    usesStagedExits(policy) &&
    sized > base &&
    settledGain !== undefined &&
    validProceedsOrder(smaller, base, settledGain, reviewedFees) &&
    regime &&
    regime.tailBps <= 500n &&
    regime.delayBps <= 100n &&
    regime.trendBps > 0n &&
    support?.sustained &&
    !support.sustained.crash &&
    support.events &&
    !support.events.falling &&
    support.sustained.day >= support.close &&
    reference.bufferPercent !== 25n
  ) {
    // Keep the full repeat only when settled gains and both price histories support the rebound.
    if (
      usesCreditRules(policy) &&
      sized === maximum &&
      reference.bufferPercent <= 5n &&
      budget &&
      budget.impactBps > 0n &&
      budget.impactBps <= 300n &&
      budget.costBps > 0n &&
      budget.costBps <= 250n &&
      adaptiveRepeats(policy, maximum, reviewedFees) &&
      reference.momentum.recovery &&
      support.sustained.recovered &&
      (support.sustained.second - support.close) * maximum >= 2n * reviewedFees * support.close &&
      reference.momentum.recovery.high < support.close * 2n &&
      [support.events.quartile, reference.momentum.recovery.quartile, support.sustained.day].every(
        (price) => (price - support.close) * maximum >= reviewedFees * support.close
      )
    )
      return sized;
    return guardedOrder(
      proceedsOrder(base, settledGain, reviewedFees, policy),
      base,
      maximum,
      reviewedFees,
      budget,
      regime
    );
  }
  return sized;
}

/** Upper bound from the original signal and settled proceeds, before execution risk. */
function proposedPrincipal(
  maximum: bigint,
  reference: QuoteReference,
  settledGain?: bigint,
  reviewedFees?: bigint
): bigint {
  const base = superSmartBase(maximum);
  const support = reference.smart?.support;
  const recovery = reference.momentum?.recovery;
  const policy = reference.momentum?.rebound;
  if (
    !isDynamicPolicy(policy) ||
    !support?.sustained ||
    !recovery ||
    reference.smart?.firstPurchase !== (settledGain === undefined) ||
    (settledGain !== undefined && typeof settledGain !== 'bigint')
  )
    throw new Error('bots.errors.strategy');
  if (support.sustained.crash || recovery.high >= support.close * 2n) return base;
  if (settledGain === undefined) {
    // Require a discount in both elapsed time and distinct price observations.
    if (
      hasVariableOpening(policy) &&
      reviewedFees !== undefined &&
      reference.momentum?.quiet &&
      support.events &&
      support.events.median >= support.close &&
      // A few expiring observations can move the hourly quartile abruptly.
      // Accept a smaller hourly discount only with corroboration from distinct prices.
      (recovery.quartile * 100n >= support.close * 115n ||
        ((policy === 'smart-v2' || usesStagedExits(policy)) &&
          recovery.quartile * 100n >= support.close * 110n &&
          support.events.quartile * 100n >= support.close * 120n)) &&
      support.sustained.second * 100n >= support.close * 120n
    ) {
      const limit = openingLimit(maximum, reviewedFees, policy);
      if (!usesOrbitRules(policy) || limit === base || !reference.regime) return limit;
      // Require a sustained 5% recovery before tilting the middle step up or down.
      if (support.sustained.day * 100n < support.close * 105n) return (47n * base) / 40n;
      // A moderate delay can still support a short recovery when the delay
      // estimate fits inside one leg of the proportional cost allowance.
      // Size before applying the depth cuts so a later veto remains binding.
      const { delayBps, tailBps, trendBps } = reference.regime;
      if (
        usesCreditRules(policy) &&
        delayBps > 100n &&
        reference.budget &&
        2n * delayBps <= reference.budget.costBps &&
        tailBps > 500n &&
        trendBps < 0n &&
        alignedQuartiles(recovery.quartile, support.events.quartile)
      )
        return recoveryOpening(base, policy);
      return delayBps > 100n ? (23n * base) / 20n : limit;
    }
    if (
      usesOrbitRules(policy) &&
      reference.regime &&
      reviewedFees !== undefined &&
      adaptiveRepeats(policy, maximum, reviewedFees)
    ) {
      // When repeated closes depress the hourly quartile, require it to cover both
      // network fees at the smallest increase. Distinct prices and sustained highs
      // must independently support the discount. The full quote test follows sizing.
      const smallIncrease = (23n * base) / 20n;
      if (
        usesTimingRules(policy) &&
        reference.momentum?.quiet &&
        support.sustained.recovered &&
        support.events &&
        support.events.median >= support.close &&
        support.events.quartile * 5n >= support.close * 6n &&
        support.sustained.second * 5n >= support.close * 6n &&
        reference.regime.tailBps <= 500n &&
        reference.regime.delayBps <= 100n &&
        reference.budget &&
        reference.budget.impactBps > 0n &&
        reference.budget.impactBps <= 300n &&
        (recovery.quartile - support.close) * smallIncrease >= support.close * reviewedFees
      )
        return smallIncrease;
      if (reference.pullbackHigh) return (7n * base) / 8n;
      // Two widths of intraday travel can yield a 2% entry cushion even while
      // prices are falling. Remove one sizing step in that conflicting regime.
      if (
        !reference.momentum?.quiet &&
        reference.bufferPercent === 2n &&
        reference.regime.trendBps < 0n &&
        reference.regime.tailBps <= 1000n &&
        2n * recovery.high < 3n * support.close
      )
        return (39n * base) / 40n;
    }
    return base;
  }
  if (settledGain <= 0n) return base;
  const order = superSmartExpandedOrder(maximum, settledGain, policy, reviewedFees, reference.budget?.impactBps);
  if (adaptiveRepeats(policy, maximum, reviewedFees)) {
    // A one-hour jump alone cannot justify spending the additional reserve.
    if (usesPulseRules(policy) && order > base + (3n * settledGain) / 5n && support.sustained.day < support.close)
      return base;
    // On a volatile day, require either a larger profit buffer or sustained recovery room.
    if (
      !reference.momentum?.quiet &&
      settledGain * 100n < order * 45n &&
      support.sustained.day * 100n < support.close * 115n
    )
      return base;
  } else if (
    support.sustained.day * 5n < support.close * 6n ||
    (reference.bufferPercent === 25n && settledGain * 2n >= base)
  ) {
    // Below the daily support requirement, only a well funded repeat with
    // support on two days and low reversal cost may still grow.
    if (
      usesOrbitRules(policy) &&
      reviewedFees !== undefined &&
      withinRepeatBudget(maximum, reviewedFees) &&
      reference.momentum?.quiet &&
      reference.bufferPercent !== 25n &&
      support.sustained.second * 100n >= support.close * 115n &&
      reference.regime &&
      reference.regime.delayBps <= 200n &&
      reference.regime.tailBps <= 1000n &&
      reference.budget &&
      reference.budget.impactBps <= 300n
    ) {
      if (
        2n * settledGain >= order &&
        order > base &&
        order <= maximum &&
        curveExpansionFits(order, maximum, reviewedFees, reference.budget)
      )
        return order;
    }
    return base;
  }
  return order;
}

/**
 * Reinvest two thirds of settled gains up to 40% of the starting order. Beyond that
 * point retain at least the same absolute cushion. Limit further exposure to 40%
 * of the starting order plus one sixteenth of gains. Both limits round down.
 */
function repeatIncrease(base: bigint, gain: bigint): bigint {
  const retained = (2n * base + 14n) / 15n;
  const available = gain * 5n <= base * 2n ? (2n * gain) / 3n : gain - retained;
  const limit = (2n * base) / 5n + gain / 16n;
  return available < limit ? available : limit;
}

/**
 * Increase the marginal release only while the bank is smaller than the base.
 * Flatten the schedule from 7/8 of the base to the base, then resume the original slope.
 */
function orbitRepeatCap(base: bigint, gain: bigint, policy: OrbitPolicy): bigint {
  const fixed = (9n * base) / 20n;
  if (policy === 'super-smart-orbit' || gain >= base) return fixed + gain / 32n;
  const release = gain / 28n;
  return fixed + (release < base / 32n ? release : base / 32n);
}

/** A repeat must match the exact release for its signal. Restore accepts only a possible reviewed step. */
export function superSmartExpandedOrder(
  maximum: bigint,
  settledGain: bigint,
  policy: QuotePolicy = 'super-smart-flex',
  reviewedFees?: bigint,
  signalImpactBps?: bigint
): bigint {
  const base = superSmartBase(maximum);
  if (typeof settledGain !== 'bigint') throw new Error('bots.errors.strategy');
  if (settledGain <= 0n) return base;
  const adaptive = adaptiveRepeats(policy, maximum, reviewedFees);
  let increase = (settledGain * 3n) / 4n;
  let limit = maximum;
  // Release three quarters after banking half the base (two fifths in v10) and observing
  // <=3% impact for the entire approved amount. Reversal and peak-equity limits still bind.
  const liquid =
    usesStagedExits(policy) &&
    signalImpactBps !== undefined &&
    signalImpactBps > 0n &&
    signalImpactBps <= 300n &&
    (usesLiquidityRules(policy) ? 5n * settledGain >= 2n * base : 2n * settledGain >= base);
  if (adaptive && !liquid) {
    if (hasVariableOpening(policy)) {
      // Begin with 60% of settled net gains.
      let available = (3n * settledGain) / 5n;
      if (usesCurveRules(policy)) {
        // Release the retained 3/16 cushion gradually above half the base.
        // The two-thirds cap and expiry allowance still apply.
        const release =
          (policy === 'smart-v2' || usesStagedExits(policy)) && 2n * settledGain > base
            ? (2n * settledGain - base) / 64n
            : 0n;
        const excess = settledGain + release - (3n * base + 15n) / 16n;
        if (excess > available) available = excess;
        const upper = (2n * settledGain) / 3n;
        if (available > upper) available = upper;
        if (usesOrbitRules(policy)) {
          // Beyond 9/16 of base, taper the marginal release from 2/3 to 2/5.
          const taper = (3n * base + 8n * settledGain) / 20n;
          if (available > taper) available = taper;
        }
      } else if (policy === 'super-smart-guarded' && settledGain * 2n >= base) available = (2n * settledGain) / 3n;
      else if (usesPulseRules(policy)) {
        // Between half and three fifths of the base, the faster release is
        // bounded by the retained fifth and then by the 10% marginal schedule.
        const room = settledGain - (base + 4n) / 5n;
        const slow = (3n * base) / 10n + settledGain / 10n;
        const release = room < slow ? room : slow;
        if (release > available) available = release;
      }
      const cap = usesOrbitRules(policy)
        ? orbitRepeatCap(base, settledGain, policy)
        : (2n * base) / 5n + settledGain / (usesCurveRules(policy) ? 12n : 16n);
      increase = available < cap ? available : cap;
    } else if (policy === 'super-smart-shield') increase = repeatIncrease(base, settledGain);
    else {
      increase = (settledGain * 7n) / 10n;
      limit = (base * 145n) / 100n;
    }
  }
  if (usesOrbitRules(policy) && !adaptive && reviewedFees !== undefined && withinRepeatBudget(maximum, reviewedFees)) {
    // Beyond 40% of base, halve the marginal reinvestment rate for costlier repeats.
    const cap = (3n * base) / 20n + (3n * settledGain) / 8n;
    if (increase > cap) increase = cap;
  }
  const expanded = base + increase;
  const order = expanded < limit ? expanded : limit;
  // Sized so the 25% expiry loss allowance fits inside the bank. An unsold lot can lose more.
  return settledGain * 4n >= order ? order : base;
}

/** Keep the displayed terms in sync with the policy saved in a paper bot. */
export function quoteTermsKey(policy?: QuotePolicy): string {
  if (usesPairConfirmation(policy) || policy === 'pair-v16' || policy === 'pair-v15' || policy === 'pair-v14')
    return 'bots.smartPair.dayBuys';
  if (policy === 'pair-v13' || policy === 'pair-v12') return 'bots.smartPair.dipBuys';
  if (policy === 'pair-v11') return 'bots.smartPair.watchBuys';
  if (policy === 'pair-v10') return 'bots.smartPair.flexBuys';
  if (policy === PAIR_SLOW_POLICY) return 'bots.smartPair.slowBuys';
  if (policy === 'pair-v9') return 'bots.smartPair.timedBuys';
  if (policy === 'pair-v8') return 'bots.smartPair.checkedBuys';
  if (policy === 'pair-v7') return 'bots.smartPair.patientBuys';
  if (policy === 'pair-v6') return 'bots.smartPair.retestBuys';
  if (policy === 'pair-v5') return 'bots.smartPair.recoveryBuys';
  if (policy === 'pair-v4') return 'bots.smartPair.pullbackBuys';
  if (policy === 'pair-v3') return 'bots.smartPair.activeBuys';
  if (isPairPolicy(policy)) return 'bots.smartPair.buys';
  if (policy === 'smart-v22') return 'bots.studio.smartTwentyTwoSales';
  if (usesReboundRoom(policy)) return 'bots.studio.smartTwentySales';
  if (policy === 'smart-v19') return 'bots.studio.smartNineteenSales';
  if (policy === 'smart-v18') return 'bots.studio.smartEighteenSales';
  if (usesImpactBudget(policy)) return 'bots.studio.smartSixteenSales';
  if (policy === 'smart-v15') return 'bots.studio.smartFifteenSales';
  if (policy === 'smart-v14') return 'bots.studio.smartFourteenSales';
  if (usesFrontierRules(policy)) return 'bots.studio.smartThirteenSales';
  if (policy === 'smart-v12') return 'bots.studio.smartTwelveSales';
  if (usesTimingRules(policy)) return 'bots.studio.smartLiquidTarget';
  if (policy === 'smart-v4') return 'bots.studio.smartDepthTarget';
  if (policy === 'smart-v3') return 'bots.studio.smartRiskTarget';
  if (usesOrbitRules(policy)) return 'bots.studio.orbitTarget';
  if (usesCurveRules(policy)) return 'bots.studio.curveTarget';
  if (hasVariableOpening(policy)) return 'bots.studio.edgeTarget';
  if (policy === 'super-smart-shield') return 'bots.studio.shieldTarget';
  if (policy === 'super-smart-adaptive') return 'bots.studio.adaptiveTarget';
  if (policy === 'super-smart-flex') return 'bots.studio.dynamicTarget';
  if (isSuperSmartPolicy(policy)) return 'bots.studio.superSmartTarget';
  if (policy === 'smart') return 'bots.studio.smartTarget';
  if (isRecoveryPolicy(policy)) return 'bots.studio.recoveryTarget';
  if (isReboundPolicy(policy)) return 'bots.studio.reboundTarget';
  if (isMomentumPolicy(policy)) return 'bots.studio.momentumTarget';
  if (isReservePolicy(policy)) return 'bots.studio.reserveTarget';
  if (isSessionPolicy(policy)) return 'bots.studio.sessionTarget';
  if (policy === 'swing-return') return 'bots.studio.swingReturnTarget';
  if (policy === 'swing-premium') return 'bots.studio.swingPremiumTarget';
  if (policy === 'range-switch') return 'bots.studio.rangeSwitchTarget';
  if (policy === 'active-range') return 'bots.studio.activeRangeTarget';
  return 'bots.studio.quoteTarget';
}

/** Keep entry, routing and settlement terms separate for long strategy reviews. */
export function quoteTermKeys(policy?: QuotePolicy): string[] {
  if (
    usesPairConfirmation(policy) ||
    policy === 'pair-v16' ||
    policy === 'pair-v15' ||
    policy === 'pair-v14' ||
    policy === 'pair-v13'
  )
    return [quoteTermsKey(policy), 'bots.smartPair.freshSells'];
  if (policy === 'pair-v12' || policy === 'pair-v11') return [quoteTermsKey(policy), 'bots.smartPair.watchSells'];
  if (policy === 'pair-v10' || policy === PAIR_SLOW_POLICY) return [quoteTermsKey(policy), 'bots.smartPair.flexSells'];
  if (policy === 'pair-v9') return [quoteTermsKey(policy), 'bots.smartPair.timedSells'];
  if (policy === 'pair-v8') return [quoteTermsKey(policy), 'bots.smartPair.checkedSells'];
  if (policy === 'pair-v7') return [quoteTermsKey(policy), 'bots.smartPair.patientSells'];
  if (policy === 'pair-v6') return [quoteTermsKey(policy), 'bots.smartPair.retestSells'];
  if (policy === 'pair-v5') return [quoteTermsKey(policy), 'bots.smartPair.recoverySells'];
  if (policy === 'pair-v3' || policy === 'pair-v4') return [quoteTermsKey(policy), 'bots.smartPair.activeSells'];
  if (isPairPolicy(policy)) return [quoteTermsKey(policy), 'bots.smartPair.sells'];
  if (usesResilientRules(policy))
    return [
      quoteTermsKey(policy),
      policy === 'smart-v22'
        ? 'bots.studio.smartTwentyTwoTarget'
        : policy === 'smart-v21'
          ? 'bots.studio.smartTwentyOneTarget'
          : policy === 'smart-v20'
            ? 'bots.studio.smartTwentyTarget'
            : policy === 'smart-v19'
              ? 'bots.studio.smartNineteenTarget'
              : policy === 'smart-v18'
                ? 'bots.studio.smartEighteenTarget'
                : policy === 'smart-v17'
                  ? 'bots.studio.smartSeventeenTarget'
                  : policy === 'smart-v16'
                    ? 'bots.studio.smartSixteenTarget'
                    : policy === 'smart-v15'
                      ? 'bots.studio.smartFifteenTarget'
                      : policy === 'smart-v14'
                        ? 'bots.studio.smartFourteenTarget'
                        : usesFrontierRules(policy)
                          ? 'bots.studio.smartThirteenTarget'
                          : 'bots.studio.smartTwelveTarget',
      'bots.studio.smartTenLiquidity',
      'bots.studio.smartElevenRisk',
      'bots.studio.smartTimingTarget',
      'bots.studio.smartTwelveRisk',
      'bots.studio.superSmartTarget',
      'bots.studio.smartTarget',
      ...(usesAdaptiveRules(policy) ? [] : ['bots.studio.orbitRecoveryTarget']),
    ];
  const keys = [quoteTermsKey(policy)];
  if (usesCrowdRules(policy)) keys.push('bots.studio.smartElevenTarget');
  else if (usesCreditRules(policy)) keys.push('bots.studio.smartNineTarget');
  else if (policy === 'smart-v8') keys.push('bots.studio.smartEightTarget');
  else if (policy === 'smart-v7') keys.push('bots.studio.smartSevenTarget');
  if (usesLiquidityRules(policy)) keys.push('bots.studio.smartTenLiquidity');
  if (usesCrowdRules(policy)) keys.push('bots.studio.smartElevenRisk');
  if (usesReboundRules(policy)) keys.push('bots.studio.smartReboundTarget');
  if (usesTimingRules(policy)) keys.push('bots.studio.smartTimingTarget');
  if (!usesCrowdRules(policy) && usesStagedExits(policy))
    keys.push(
      usesCreditRules(policy)
        ? 'bots.studio.smartNineOpeningTarget'
        : policy === 'smart-v8'
          ? 'bots.studio.smartEightOpeningTarget'
          : policy === 'smart-v7'
            ? 'bots.studio.smartSevenOpeningTarget'
            : usesReboundRules(policy)
              ? 'bots.studio.smartOpeningTarget'
              : 'bots.studio.orbitTarget'
    );
  if (usesLiquidityRules(policy)) keys.push('bots.studio.smartTenRisk');
  else if (usesStagedExits(policy)) keys.push('bots.studio.smartRisk');
  else if (usesGuardedRules(policy))
    keys.push(usesOrbitRules(policy) ? 'bots.studio.orbitRisk' : 'bots.studio.guardedTarget');
  if (isDynamicPolicy(policy)) keys.push('bots.studio.superSmartTarget');
  if (isSuperSmartPolicy(policy)) keys.push('bots.studio.smartTarget');
  if (usesOrbitRules(policy)) keys.push('bots.studio.orbitRecoveryTarget');
  else if (isSmartPolicy(policy))
    keys.push(isDynamicPolicy(policy) ? 'bots.studio.dynamicRecoveryTarget' : 'bots.studio.recoveryTarget');
  return keys;
}

/** The warning that a review and the settings show for a live Smart bot. Older policies can sell at a loss. */
export function smartRiskKey(policy?: QuotePolicy): string {
  return isPairPolicy(policy) ? 'bots.smartPair.risk' : 'bots.smartLaunch.risk';
}

/** Compact reviews and the editor use the same terms as the full overview. */
export function quoteTerms(t: (key: string) => string, policy?: QuotePolicy): string {
  return quoteTermKeys(policy)
    .map((key) => t(key))
    .join(' ');
}

/**
 * Stop taking new exposure after a settled 10% gain in Active range. The initial
 * allocation includes the fee reserve. Unsold tokens and hypothetical proceeds never count.
 */
export function xorTargetReached(policy: QuotePolicy | undefined, initial: bigint, balance: bigint): boolean {
  return policy === 'active-range' && balance * 10n >= initial * 11n;
}

/** The first mandatory condition supplies the lookback. A range policy checks every exit offer. */
export function quoteTargetWindow(rules: StrategyRules, policy?: QuotePolicy): number {
  const first = rules.entry.conditions[0];
  if (
    rules.entry.operator !== 'all' ||
    first?.kind !== 'deviation' ||
    first.direction !== 'below' ||
    !Number.isInteger(first.window) ||
    first.window < 2 ||
    first.window > 200
  )
    throw new Error('bots.errors.strategy');
  if (policy === undefined) {
    if (!first.threshold.startsWith('-')) throw new Error('bots.errors.strategy');
  } else if (isPairPolicy(policy)) {
    if (first.window !== PAIR_WINDOW || first.threshold !== '0' || rules.entry.conditions.length !== 1 || rules.exit)
      throw new Error('bots.errors.strategy');
  } else if (
    !isQuotePolicy(policy) ||
    first.window < 96 ||
    first.window > 192 ||
    rules.entry.conditions.length !== 1 ||
    rules.exit !== null ||
    !/^(0|[1-9]\d?|100)$/.test(first.threshold)
  )
    throw new Error('bots.errors.strategy');
  return first.window;
}

/**
 * Select the lower order statistic on a copy of the bounded quote window. Quickselect
 * discards the side that cannot contain the rank, without sorting every other close.
 */
function rankedClose(prices: readonly bigint[], quartile: 1 | 2 | 3): bigint {
  const values = [...prices];
  const rank = Math.floor(((values.length - 1) * quartile) / 4);
  let low = 0;
  let high = values.length - 1;
  while (low < high) {
    const pivot = values[(low + high) >>> 1];
    let left = low;
    let right = high;
    while (left <= right) {
      while (values[left] < pivot) left++;
      while (values[right] > pivot) right--;
      if (left <= right) {
        const swap = values[left];
        values[left++] = values[right];
        values[right--] = swap;
      }
    }
    if (rank <= right) high = right;
    else if (rank >= left) low = left;
    else break;
  }
  return values[rank];
}

/** A flat path or an up-move share of 40% or less keeps the additional entry cushion. */
function weakRecovery(prices: readonly bigint[]): boolean {
  let up = 0n;
  let down = 0n;
  for (let i = prices.length - 72; i < prices.length; i++) {
    const change = prices[i] - prices[i - 1];
    if (change > 0n) up += change;
    else down -= change;
  }
  return up * 5n <= (up + down) * 2n;
}

/**
 * A narrow day alone says little about the direction of a move. Waive the extra
 * cushion only after a bounce or when the older peak has stayed out of reach
 * for half a window. Wider days are handled separately.
 */
function narrowReference(prices: readonly bigint[]): QuoteReference {
  const recent = prices.slice(Math.floor(prices.length / 2));
  const recentLow = recent.reduce((a, b) => (a < b ? a : b));
  const recentHigh = recent.reduce((a, b) => (a > b ? a : b));
  const peak = prices.reduce((a, b) => (a > b ? a : b));
  const bounced = prices[prices.length - 1] * 100n >= recentLow * 110n;
  const lowerHigh = recentHigh * 100n <= peak * 85n;
  return { price36: rankedClose(prices, 3), bufferPercent: bounced || lowerHigh ? 0n : 15n };
}

/** A smaller first bid cushion requires at least two range widths of travel within these 24 closes. */
function reserveCushion(day: readonly bigint[], high: bigint, low: bigint, firstPurchase: boolean): bigint {
  if (firstPurchase) {
    let distance = 0n;
    for (let i = 1; i < day.length; i++) {
      const change = day[i] - day[i - 1];
      distance += change < 0n ? -change : change;
    }
    if (distance >= 2n * (high - low)) return 2n;
  }
  return rankedClose(day, 3) === high ? 4n : 5n;
}

/** Freeze the extra bid at the signal close. The clock and fee checks belong to the fill. */
function momentumReference(
  prices: readonly bigint[],
  policy: QuotePolicy,
  firstPurchase: boolean
): NonNullable<QuoteReference['momentum']> {
  const day = prices.slice(-24);
  const high = day.reduce((a, b) => (a > b ? a : b));
  const low = day.reduce((a, b) => (a < b ? a : b));
  const quiet = high * 100n < low * 112n;
  const high36 = prices.slice(-36).reduce((a, b) => (a > b ? a : b));
  const close = day[23];
  const base = { quiet, high36 };
  if (!firstPurchase || high === low || (quiet && (close - low) * 4n < high - low)) return base;
  const threeDays = prices[prices.length - 72];
  if (policy === 'momentum-range') {
    if (high * 10n >= low * 14n || close * 10n >= prices[0] * 11n) return base;
    const rising = close * 100n >= (quiet ? day[0] * 102n : threeDays * 105n);
    return rising ? { ...base, firstHigh: high } : base;
  }
  if (high * 2n >= low * 3n || close * 100n < threeDays * 103n) return base;
  const twoDays = prices.slice(-48);
  const bottom = twoDays.reduce((a, b) => (a < b ? a : b));
  const top = twoDays.reduce((a, b) => (a > b ? a : b));
  if (!quiet && (close - bottom) * 4n < (top - bottom) * 3n) return base;
  return { ...base, firstHigh: high, quartile: rankedClose(prices, 3) };
}

/** Immutable price tests for a Recovery decision. No execution-hour prices enter these comparisons. */
interface RecoverySignal {
  quartile: bigint;
  high: bigint;
  day: bigint;
  steady: boolean;
  surge: boolean;
  rising: boolean;
  compact: boolean;
  dip: boolean;
}

/** Track both the recent and full-window peaks so a stale quartile alone cannot justify a late purchase. */
function recoverySignal(
  prices: readonly bigint[],
  regular: QuoteReference,
  day: readonly bigint[],
  high: bigint,
  low: bigint
): RecoverySignal {
  const close = day[23];
  const quiet = high * 100n < low * 112n;
  const two = prices.slice(-48);
  const top = two.reduce((a, b) => (a > b ? a : b));
  const bottom = two.reduce((a, b) => (a < b ? a : b));
  const peak = prices.reduce((a, b) => (a > b ? a : b));
  const trough = prices.reduce((a, b) => (a < b ? a : b));
  const nearHigh = high > low && (close - low) * 4n >= (high - low) * 3n;
  return {
    quartile: quiet ? regular.price36 : rankedClose(prices, 3),
    high: peak,
    day: high,
    steady: quiet && regular.bufferPercent === 0n && close >= day[0] && close >= two[0],
    surge: high * 100n < low * 105n && nearHigh,
    rising:
      quiet &&
      nearHigh &&
      (close - bottom) * 4n >= (top - bottom) * 3n &&
      close * 100n >= day[0] * 101n &&
      close * 100n >= two[0] * 101n,
    compact: top * 100n < bottom * 112n && close >= prices[prices.length - 72],
    dip:
      peak >= 2n * trough &&
      high * 100n > low * 120n &&
      high * 2n < low * 3n &&
      close * 100n <= two[0] * 85n &&
      (close - low) * 4n <= high - low,
  };
}

/**
 * A moderate daily move needs a wider backdrop. On quiet days require the recovery
 * to hold across both the 24 and 48 completed closes before allowing an extra bid.
 * Repeat entries use their own signal and never inherit a first-purchase exception.
 */
function reboundReference(
  prices: readonly bigint[],
  policy: ReboundPolicy,
  firstPurchase: boolean,
  regular: QuoteReference
): QuoteReference {
  const day = prices.slice(-24);
  const high = day.reduce((a, b) => (a > b ? a : b));
  const low = day.reduce((a, b) => (a < b ? a : b));
  const quiet = high * 100n < low * 112n;
  const close = day[23];
  const threeDays = prices[prices.length - 72];
  const rising = close * 100n >= threeDays * 103n;
  const useQuiet = isQuietPolicy(policy);
  const high36 = prices.slice(-36).reduce((a, b) => (a > b ? a : b));
  const signal: NonNullable<QuoteReference['momentum']> = { quiet, high36, rebound: policy };
  if (isRecoveryPolicy(policy)) signal.recovery = recoverySignal(prices, regular, day, high, low);
  const base = { ...regular, momentum: signal };
  if (!firstPurchase) {
    signal.rising = quiet && rising;
    if (useQuiet && close * 100n <= threeDays * 90n) signal.pullback = close;
    return base;
  }
  if (high * 100n >= low * 136n) return base;

  const twoDays = prices.slice(-48);
  const bottom = twoDays.reduce((a, b) => (a < b ? a : b));
  const top = twoDays.reduce((a, b) => (a > b ? a : b));
  if (!quiet && high * 100n <= low * 120n) {
    const peak = prices.reduce((a, b) => (a > b ? a : b));
    const trough = prices.reduce((a, b) => (a < b ? a : b));
    if (peak * 100n < trough * 136n) return { ...regular, momentum: { ...signal, blocked: true } };
    if (top * 100n >= bottom * 140n) return { ...regular, momentum: { ...signal, firstHigh: high, breakEven: true } };
    if (high * 100n < low * 115n) base.bufferPercent = 6n;
  }
  if (quiet) {
    if (useQuiet) {
      if (high * 100n < low * 105n && top * 100n < bottom * 112n) signal.tightHigh = high;
      if (close * 100n >= threeDays * 105n) signal.high48 = top;
      if (regular.bufferPercent === 0n && close * 100n <= threeDays * 95n)
        signal.peak = prices.reduce((a, b) => (a > b ? a : b));
    }
    if (
      high === low ||
      close < day[0] ||
      close * 100n < twoDays[0] * 101n ||
      (close - low) * 4n < high - low ||
      (close - bottom) * 4n < top - bottom
    )
      return base;
  } else if ((useQuiet ? close < threeDays : !rising) || (close - bottom) * 4n < (top - bottom) * 3n) return base;
  return { ...base, momentum: { ...signal, firstHigh: high, quartile: rankedClose(prices, 3) } };
}

/** Frozen hourly and price-change statistics. All prices have 36 decimals. */
interface DailySupport {
  frontier?: ReturnType<typeof frontierSignal>;
  expansion?: bigint;
  pullback?: ReturnType<typeof pullbackRange>;
  context?: ReturnType<typeof recoveryContext>;
  start: bigint;
  end: bigint;
  close: bigint;
  median: bigint;
  lowerQuartile: bigint;
  sustained: { halfDay: bigint; day: bigint; second: bigint; recovered: boolean; crash: boolean; pullback?: boolean };
  events?: { median: bigint; quartile: bigint; falling: boolean };
}

/** Highest level reached by both closes of an adjacent pair inside [start, end). */
function sustainedHigh(prices: readonly bigint[], start: number, end: number): bigint {
  let best = 0n;
  for (let i = start + 1; i < end; i++) {
    const lower = prices[i] < prices[i - 1] ? prices[i] : prices[i - 1];
    if (lower > best) best = lower;
  }
  return best;
}

/**
 * Anchor complete days at the signal close. Count each day once, including tied peaks.
 * Super Smart lookbacks contain at least four complete days. Ignore any older partial day.
 */
function sustainedSupport(prices: readonly bigint[], adaptive: boolean): DailySupport['sustained'] {
  const end = prices.length;
  const close = prices[end - 1];
  const previous = prices[end - 49];
  const day = sustainedHigh(prices, end - 24, end);
  let best = day;
  let second = 0n;
  for (let stop = end - 24; stop >= 24; stop -= 24) {
    const peak = sustainedHigh(prices, stop - 24, stop);
    if (peak > best) {
      second = best;
      best = peak;
    } else if (peak > second) second = peak;
  }
  return {
    halfDay: sustainedHigh(prices, end - 12, end),
    day,
    second,
    recovered: close >= prices[end - 25] && close >= previous,
    crash: close * 10n <= previous * 7n,
    ...(adaptive ? { pullback: close * 100n <= prices[end - 25] * 94n || close * 100n <= previous * 94n } : {}),
  };
}

/**
 * Keep only the strongest tenth of 24-hour moves. Insert after equal ratios to preserve
 * the original stable order, even when tied moves have different endpoint prices.
 */
function dailyHurdle(prices: readonly bigint[]): Pick<DailySupport, 'start' | 'end'> {
  const count = Math.ceil((prices.length - 24) / 10);
  const top: number[] = [];
  for (let i = 0; i + 24 < prices.length; i++) {
    const end = prices[i + 24];
    const start = prices[i];
    const last = top[count - 1];
    if (last !== undefined && end * prices[last] <= prices[last + 24] * start) continue;
    // Cross products compare the exact ratios, including sub-basis-point differences.
    let lower = 0;
    let upper = top.length;
    while (lower < upper) {
      const mid = (lower + upper) >>> 1;
      const prior = top[mid];
      if (end * prices[prior] > prices[prior + 24] * start) upper = mid;
      else lower = mid + 1;
    }
    top.splice(lower, 0, i);
    if (top.length > count) top.pop();
  }
  const at = top[count - 1];
  return { start: prices[at], end: prices[at + 24] };
}

/** Freeze the trailing 24-hour hurdle and supporting evidence at the signal close. */
function dailySupport(prices: readonly bigint[], adaptive: boolean, policy?: QuotePolicy): DailySupport {
  // Give each contiguous run one vote. Returning to a previous price is a new observation.
  const runs = prices.filter((price, i) => i === 0 || price !== prices[i - 1]);
  const close = prices[prices.length - 1];
  const events =
    runs.length >= 24
      ? {
          median: rankedClose(runs, 2),
          quartile: rankedClose(runs, 3),
          falling: close < prices[prices.length - 49],
        }
      : undefined;
  const sustained = sustainedSupport(prices, adaptive);
  return {
    ...dailyHurdle(prices),
    close,
    median: rankedClose(prices.slice(-24), 2),
    lowerQuartile: rankedClose(prices, 1),
    sustained,
    ...(usesImpactBudget(policy) && { context: recoveryContext(prices) }),
    ...(usesLiquidityBudget(policy) && { pullback: pullbackRange(prices) }),
    ...(usesAdaptiveRules(policy) && { expansion: rangeExpansion(prices) }),
    ...(usesFrontierRules(policy) && { frontier: frontierSignal(prices, sustained.day) }),
    ...(events && { events }),
  };
}

/**
 * Screen a quiet pullback using distinct prices as well as elapsed time.
 * Require a preceding downtick and a recent high 6% to under 24% above the close.
 * A thin sample needs a narrow range. A deeper dislocation needs two days of
 * support and a close in the bottom quartile with a recent full-window peak.
 */
function orbitPullbackHigh(prices: readonly bigint[], reference: QuoteReference): bigint | undefined {
  const support = reference.smart?.support;
  const signal = reference.momentum;
  const recovery = signal?.recovery;
  if (
    !support ||
    !signal?.quiet ||
    !recovery ||
    !reference.regime ||
    reference.regime.tailBps > 1000n ||
    support.sustained.crash ||
    recovery.high >= 2n * support.close
  )
    return;
  const { close } = support;
  let prior = prices.length - 2;
  while (prior >= 0 && prices[prior] === close) prior--;
  if (prior < 0 || prices[prior] <= close) return;
  const high = prices.slice(-48).reduce((a, b) => (a > b ? a : b));
  if (100n * high < 106n * close || 100n * high >= 124n * close) return;
  let changes = 0;
  for (let i = prices.length - 23; i < prices.length; i++) if (prices[i] !== prices[i - 1]) changes++;
  const quiet =
    (!support.events || changes <= 2) &&
    recovery.quartile * 100n >= close * 102n &&
    recovery.high * 100n < close * 112n;
  const deep =
    recovery.quartile * 100n >= close * 106n &&
    support.sustained.second * 10n >= close * 11n &&
    high === recovery.high &&
    close <= support.lowerQuartile;
  return quiet || deep ? high : undefined;
}

/**
 * Freeze a bid from completed closes, including the signal close. In a wide daily range,
 * an older average may be stale. Shorten the lookback and demand more room for a recovery.
 */
export function quoteReference(
  closes: readonly bigint[],
  rules: StrategyRules,
  policy?: QuotePolicy,
  firstPurchase = false
): QuoteReference {
  const window = quoteTargetWindow(rules, policy);
  const prices = closes.slice(-window);
  if (prices.length !== window || prices.some((p) => p <= 0n)) throw new Error('bots.errors.history');
  if (isSmartPolicy(policy)) {
    const condition = rules.entry.conditions[0];
    if (condition.kind !== 'deviation') throw new Error('bots.errors.strategy');
    /** A custom Studio lookback is an upper bound on every member's history. */
    const member = (id: 'quiet-range' | 'momentum-range', hours: number) =>
      quoteReference(
        prices,
        {
          ...rules,
          entry: { operator: 'all', conditions: [{ ...condition, window: Math.min(window, hours) }] },
        },
        id,
        firstPurchase
      );
    const regular = quoteReference(prices, rules, 'reserve-range', firstPurchase);
    const recovery = reboundReference(prices, policy, firstPurchase, regular);
    const reference: QuoteReference = {
      ...recovery,
      ...(usesGuardedRules(policy) ? { regime: guardedRegime(prices) } : {}),
      smart: {
        firstPurchase,
        quiet: member('quiet-range', 120),
        momentum: member('momentum-range', 144),
        ...(isSuperSmartPolicy(policy) ? { support: dailySupport(prices, isAdaptivePolicy(policy), policy) } : {}),
      },
    };
    if (usesOrbitRules(policy) && firstPurchase) reference.pullbackHigh = orbitPullbackHigh(prices, reference);
    return reference;
  }
  if (policy && isMomentumPolicy(policy)) {
    const regular = quoteReference(prices, rules, 'reserve-range', firstPurchase);
    if (isReboundPolicy(policy)) return reboundReference(prices, policy, firstPurchase, regular);
    return {
      ...regular,
      momentum: momentumReference(prices, policy, firstPurchase),
    };
  }
  if (policy) {
    const day = prices.slice(-24);
    const high = day.reduce((a, b) => (a > b ? a : b));
    const low = day.reduce((a, b) => (a < b ? a : b));
    if (isSessionPolicy(policy)) {
      if (high * 100n < low * 112n) return narrowReference(prices);
      if (high * 100n >= low * 150n) return { price36: rankedClose(day, 3), bufferPercent: 25n };
      if (high * 100n <= low * 120n) {
        if (isReservePolicy(policy))
          return { price36: high, bufferPercent: reserveCushion(day, high, low, firstPurchase) };
        return { price36: high, bufferPercent: policy === 'session-pulse' && firstPurchase ? 2n : 5n };
      }
      // Reserve swing can use a recent peak only before the first fill of this session.
      const allowPeak = policy === 'session-swing' || (policy === 'reserve-swing' && firstPurchase);
      if (allowPeak && day.slice(-12).includes(high) && prices.every((p) => p <= high)) {
        return { price36: high, bufferPercent: policy === 'reserve-swing' ? 8n : 5n };
      }
      return { price36: rankedClose(day, 3), bufferPercent: 10n };
    }
    if (policy === 'swing-return' || policy === 'swing-premium') {
      if (high * 100n < low * 112n) return narrowReference(prices);
      const extra = policy === 'swing-premium' && high * 100n >= low * 150n;
      return { price36: rankedClose(day, 3), bufferPercent: extra ? 20n : 15n };
    }
    const active = policy === 'active-range';
    if (high * 100n >= low * 115n) {
      const rising = day[23] > day[18];
      return { price36: rankedClose(day, active || rising ? 3 : 2), bufferPercent: 15n };
    }
    if (active) return { price36: rankedClose(prices, 3), bufferPercent: 0n };
  }
  return {
    price36: prices.reduce((a, b) => a + b) / BigInt(window),
    bufferPercent: policy === undefined ? 10n : weakRecovery(prices) ? 5n : 0n,
  };
}

/** Round up so one fractional base unit never weakens the target. */
function target(order: bigint, buyFee: bigint, sellFee: bigint, percent: bigint): bigint {
  if (order <= 0n || buyFee < 0n || sellFee < 0n || percent < 0n || percent > 100n)
    throw new Error('bots.errors.amount');
  return order + buyFee + sellFee + (order * percent + 99n) / 100n;
}

/** Round a quoted minimum up to whole base units of the output token. */
function quotedMinimum(xor: bigint, scale: bigint, price: bigint): bigint {
  if (typeof price !== 'bigint' || price <= 0n) throw new Error('bots.errors.history');
  return (xor * scale + price - 1n) / price;
}

/** Require the two upper quartiles to differ by no more than 1% of the lower. */
function alignedQuartiles(hourly: bigint, runs: bigint): boolean {
  const [low, high] = hourly < runs ? [hourly, runs] : [runs, hourly];
  return low > 0n && 100n * high <= 101n * low;
}

/**
 * A short recovery needs four simultaneous cost checks. Compare the two
 * upper quartiles, sustained prices on separate days and a full-window high.
 * A repeat must also recover both fees at the recent sustained daily price.
 */
function shortRecoveryBid(
  reference: QuoteReference,
  remaining: number,
  decimals: number,
  order: bigint,
  fees: bigint,
  base: bigint,
  gain?: bigint
): bigint | undefined {
  const { smart, momentum, regime, budget } = reference;
  const support = smart?.support;
  const recovery = momentum?.recovery;
  if (
    !smart ||
    !support?.events ||
    !recovery ||
    !regime ||
    !budget ||
    !usesRecoveryRules(momentum?.rebound) ||
    momentum.blocked ||
    smart.firstPurchase !== (gain === undefined) ||
    support.sustained.crash ||
    budget.impactBps <= 0n ||
    budget.impactBps > 300n ||
    budget.costBps <= 0n ||
    budget.costBps > 250n ||
    regime.tailBps > 1200n ||
    regime.delayBps > 300n ||
    fees * 100n > order * 12n ||
    remaining <= 72 * HOUR ||
    remaining > 120 * HOUR ||
    recovery.high >= 2n * support.close ||
    !alignedQuartiles(recovery.quartile, support.events.quartile)
  )
    return;
  const { close, sustained, events } = support;
  const opening = gain === undefined;
  if (opening) {
    if (order !== recoveryOpening(base, momentum.rebound) || remaining <= 96 * HOUR || !momentum.quiet) return;
  } else if (
    order !== base ||
    gain <= 0n ||
    gain * 10n >= order ||
    remaining > 96 * HOUR ||
    reference.bufferPercent > 5n ||
    regime.trendBps <= -500n ||
    sustained.day < close
  )
    return;
  const scale = 10n ** BigInt(18 + decimals);
  // Stress the opening fee by a full estimated round trip (at least 1%).
  // The repeat has a separate, longer settlement schedule.
  const profit = opening ? (order + 399n) / 400n : 0n;
  const stress = usesDipRules(momentum.rebound) && budget.costBps > 100n ? budget.costBps : 100n;
  const feeRisk = usesCreditRules(momentum.rebound) ? stress + regime.delayBps : stress;
  const stressedFees = opening ? fees + (fees * feeRisk + 9999n) / 10000n : fees;
  const cost = entryCost(order, stressedFees, 0n) + profit;
  const lower = recovery.quartile < events.quartile ? recovery.quartile : events.quartile;
  const required = (price: bigint, bps: bigint) =>
    quotedMinimum(cost * 10000n + bps * (order + profit), scale, price * 10000n);
  return [
    required(lower, budget.costBps + budget.impactBps + regime.delayBps),
    required(sustained.second, 1000n),
    required(recovery.high, 2000n),
    required(sustained.day, opening ? -500n : 200n),
  ].reduce((a, b) => (a > b ? a : b));
}

/**
 * Additional v6 bid from two views of recovery prices. Elapsed hours weight
 * persistent levels, while distinct runs count a stale price once. Require both
 * to support costs. Use the lower sustained price for a late repeat.
 */
function supportedRebound(
  reference: QuoteReference,
  remaining: number,
  decimals: number,
  order: bigint,
  fees: bigint,
  gain?: bigint,
  funded = false
) {
  const { smart, momentum, regime, budget } = reference;
  const support = smart?.support;
  const recovery = momentum?.recovery;
  const protectedLot = usesCrowdRules(momentum?.rebound) && !funded;
  if (
    !smart ||
    !support?.events ||
    !recovery ||
    !regime ||
    !budget ||
    !usesReboundRules(momentum?.rebound) ||
    momentum.blocked ||
    smart.firstPurchase ||
    gain === undefined ||
    gain <= 0n ||
    (!funded && !protectedLot && gain * 10n >= order) ||
    !support.sustained.recovered ||
    support.events.falling ||
    reference.bufferPercent === 25n ||
    support.sustained.crash ||
    budget.impactBps <= 0n ||
    budget.impactBps > 300n ||
    budget.costBps <= 0n ||
    budget.costBps > 250n ||
    regime.tailBps > 1000n ||
    regime.delayBps > 250n ||
    fees * 100n > order * 12n ||
    remaining <= 24 * HOUR ||
    (!protectedLot && remaining > 48 * HOUR) ||
    recovery.high >= 2n * support.close
  )
    return;
  const { close, sustained, events } = support;
  const { quartile } = recovery;
  const scale = 10n ** BigInt(36 + decimals - 18);
  const cost = entryCost(order, fees, 0n);
  const anchor = [sustained.day, sustained.second, events.quartile, quartile].reduce((x, y) => (x < y ? x : y));
  if (anchor <= close) return;
  const cut = budget.costBps + 2n * budget.impactBps + regime.delayBps;
  const stressed = quotedMinimum(cost * 10000n, scale, anchor * (10000n - cut));
  const near = quotedMinimum(cost, scale, close);
  const minimum = near > stressed ? near : stressed;
  if (!funded) return { minimum, anchor };
  // A late funded repeat must also clear the 10% and 20% cost buffers.
  const floor = [
    minimum,
    quotedMinimum(cost + (order + 9n) / 10n, scale, anchor),
    quotedMinimum(cost + (order + 4n) / 5n, scale, sustained.second),
    quotedMinimum((order + fees) * 10000n, scale, close * (10000n - budget.impactBps - regime.delayBps)),
  ].reduce((a, b) => (a > b ? a : b));
  return { minimum: floor, anchor };
}

/**
 * Check the actual offer as well as the minimum output. When little time remains, a large
 * discount to the upper quartile without enough room at the peak can follow a sudden drop.
 * A missing settled gain identifies the first purchase. A zero settled gain is a repeat.
 */
export function acceptsRecoveryBid(
  reference: QuoteReference,
  remainingMs: number,
  decimals: number,
  order: bigint,
  buyFee: bigint,
  sellFee: bigint,
  output: bigint,
  settledGain?: bigint,
  maximum?: bigint
): boolean {
  const signal = reference.momentum;
  const evidence = signal?.recovery;
  if (
    !isRecoveryPolicy(signal?.rebound) ||
    signal?.blocked ||
    !evidence ||
    !Number.isSafeInteger(remainingMs) ||
    remainingMs <= 0 ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 36 ||
    typeof order !== 'bigint' ||
    order <= 0n ||
    typeof output !== 'bigint' ||
    output <= 0n ||
    typeof buyFee !== 'bigint' ||
    buyFee < 0n ||
    typeof sellFee !== 'bigint' ||
    sellFee < 0n ||
    (settledGain !== undefined && typeof settledGain !== 'bigint')
  )
    return false;
  // A late first purchase in a falling market needs an executable recovery
  // scenario at the sustained daily high. Allow for another quarter of entry
  // impact on the way out and half of the estimated round-trip cost.
  const support = reference.smart?.support;
  const budget = reference.budget;
  if (usesCreditRules(signal.rebound)) {
    const regime = reference.regime;
    if (!regime || !budget || !support?.sustained || !maximum) return false;
    const { sustained, events, close } = support;
    const cost = (order + buyFee + sellFee) * 10n ** BigInt(18 + decimals);
    // Only gains already realized before the repeat may cover a shortfall
    // at either upper quartile. Count the same gain once per scenario.
    if (usesCrowdRules(signal.rebound) && settledGain !== undefined && 4n * settledGain < order) {
      if (!events) return false;
      const current = usesTightRecovery(signal.rebound);
      if (current && remainingMs <= 48 * HOUR && regime.trendBps < 0n && regime.tailBps >= 500n) return false;
      const funded =
        usesFineGrid(signal.rebound) &&
        remainingMs > 168 * HOUR &&
        5n * settledGain >= order &&
        settledGain >= buyFee + sellFee &&
        budget.impactBps > 0n &&
        budget.impactBps <= 250n &&
        regime.tailBps >= 0n &&
        regime.tailBps <= 1000n;
      const lower = events.quartile < evidence.quartile ? events.quartile : evidence.quartile;
      const upper = events.quartile > evidence.quartile ? events.quartile : evidence.quartile;
      const aligned =
        current &&
        remainingMs > 120 * HOUR &&
        budget.impactBps > 0n &&
        budget.impactBps <= 350n &&
        regime.delayBps >= 0n &&
        regime.delayBps <= 400n &&
        regime.tailBps >= 0n &&
        regime.tailBps <= 1750n &&
        regime.trendBps < 0n &&
        lower > 0n &&
        100n * lower >= 99n * upper &&
        output * sustained.day >= cost &&
        output * sustained.second >= cost;
      const credit = funded ? settledGain : aligned ? settledGain / 8n : 0n;
      // Compare at the worse quartile. A weakening daily high needs an
      // additional 4% haircut on projected proceeds, never on paid fees.
      const weak = current && credit > 0n && 100n * sustained.day < 115n * close && budget.impactBps <= 250n;
      const uncovered = cost - credit * 10n ** BigInt(18 + decimals);
      if (output * lower * (weak ? 96n : 100n) < uncovered * 100n) return false;
    }
    // When a spike dominates the downside tail, demand actual cost coverage
    // even after a reversal to the lower sustained daily price.
    if (
      regime.delayBps > regime.tailBps &&
      regime.delayBps >= 1000n &&
      sustained.day < close &&
      output * sustained.day < cost
    )
      return false;
    // A late expansion in a sharply falling market needs coverage at the
    // last close. A distant high alone cannot fund another round trip.
    if (
      settledGain !== undefined &&
      remainingMs <= 72 * HOUR &&
      order > superSmartBase(maximum) &&
      regime.trendBps <= -1000n &&
      regime.tailBps >= 1000n &&
      events?.falling &&
      output * close < cost
    )
      return false;
    if (settledGain === undefined && order < superSmartBase(maximum)) {
      // If neither quartile nor sustained prices support even one fee's worth
      // of rebound, do not rely on a future jump to make the smaller lot pay.
      const hurdle = (order + (buyFee + sellFee + 1n) / 2n) * close;
      if (
        2n * regime.delayBps <= regime.tailBps &&
        events &&
        events.quartile < close &&
        evidence.quartile < close &&
        sustained.day * order < hurdle &&
        sustained.second * order < hurdle &&
        output * close < cost
      )
        return false;
      // Few distinct prices give little evidence for recovery after a flat
      // market or a crash. Also avoid chasing a bounce near expiry.
      if (
        remainingMs <= 126 * HOUR &&
        !events &&
        ((regime.tailBps <= 100n && reference.bufferPercent === 0n) ||
          regime.trendBps <= -2000n ||
          (remainingMs <= 36 * HOUR && regime.trendBps > 0n))
      )
        return false;
    }
  }
  if (
    usesDipRules(signal.rebound) &&
    settledGain === undefined &&
    maximum !== undefined &&
    remainingMs <= 96 * HOUR &&
    support?.events?.falling &&
    !support.sustained.recovered &&
    budget &&
    budget.impactBps <= 300n &&
    order < superSmartBase(maximum)
  ) {
    const i = budget.impactBps;
    if (i <= 0n || budget.costBps < 0n || budget.costBps >= 10000n) return false;
    const impact = impactBps(order * i, maximum * (10000n - i) + order * i);
    const haircut = (budget.costBps + 1n) / 2n + (5n * impact + 3n) / 4n;
    // A constrained recovery can use the lowest of three observed levels
    // when the sustained daily high has already rolled off. Require the
    // entire round trip, including estimated depletion and delay, to fit.
    const regime = reference.regime;
    const constrained =
      usesLiquidityRules(signal.rebound) &&
      order === (15n * superSmartBase(maximum)) / 16n &&
      remainingMs > 36 * HOUR &&
      signal.quiet &&
      !support.sustained.crash &&
      reference.bufferPercent === 0n &&
      regime &&
      regime.tailBps <= 1000n &&
      regime.delayBps <= 150n &&
      support.sustained.halfDay >= support.close &&
      support.events.median >= support.close &&
      evidence.high < 2n * support.close &&
      [support.sustained.second, support.events.quartile, evidence.quartile].every(
        (price) =>
          output * price * (10000n - haircut - regime.delayBps) >=
          (order + buyFee + sellFee) * 10000n * 10n ** BigInt(18 + decimals)
      );
    if (
      !constrained &&
      output * support.sustained.day * (10000n - haircut) <
        (order + buyFee + sellFee) * 10000n * 10n ** BigInt(18 + decimals)
    )
      return false;
  }
  const { high, quartile, day, steady, surge, rising, compact, dip } = evidence;
  if (
    typeof high !== 'bigint' ||
    typeof quartile !== 'bigint' ||
    typeof day !== 'bigint' ||
    quartile <= 0n ||
    day <= 0n ||
    high < quartile ||
    high < day ||
    [steady, surge, rising, compact, dip].some((flag) => typeof flag !== 'boolean')
  )
    return false;
  if (
    remainingMs <= 48 * HOUR &&
    settledGain !== undefined &&
    reference.bufferPercent === 25n &&
    (settledGain * 100n < order * 10n || (isSuperSmartPolicy(signal.rebound) && remainingMs <= 24 * HOUR))
  )
    return false;
  // In the last day a price already above both prior closes leaves little time for another recovery.
  if (
    isDynamicPolicy(signal.rebound) &&
    remainingMs <= 24 * HOUR &&
    settledGain !== undefined &&
    reference.smart?.support?.sustained?.recovered !== false
  )
    return false;
  const repeat = hasVariableOpening(signal.rebound) && settledGain !== undefined;
  if (repeat && remainingMs <= 26 * HOUR && reference.bufferPercent === 25n) {
    // A stale peak twice the sustained daily price cannot support a volatile late entry.
    const sustained = reference.smart?.support?.sustained?.day;
    if (typeof sustained !== 'bigint' || high >= 2n * sustained) return false;
  }
  // Leave room to settle before budgeting five full recovery days.
  const unprotected = repeat && settledGain * 4n < order;
  const opening = usesCurveRules(signal.rebound) && settledGain === undefined;
  if (opening && remainingMs <= 126 * HOUR) {
    // A daily rebound below the two-day close needs cost coverage at the
    // second-highest sustained daily price, independent of an isolated spike.
    const sustained = reference.smart?.support?.sustained;
    if (!reference.regime || !sustained || typeof sustained.second !== 'bigint' || sustained.second <= 0n) return false;
    if (reference.regime.trendBps > 0n && !sustained.recovered) {
      const scale = 10n ** BigInt(36 + decimals - 18);
      if (output * sustained.second < (order + buyFee + sellFee) * scale) return false;
    }
  }
  // The final relative-price band can reject a smaller lot even when
  // the sustained high pays both fees. Keep every cost veto above.
  if (
    usesLiquidityBudget(signal.rebound) &&
    opening &&
    remainingMs > 24 * HOUR &&
    reference.regime &&
    reference.regime.tailBps >= 1000n &&
    support &&
    support.close > 0n &&
    support.close * 5n <= support.sustained.day * 4n &&
    output * support.sustained.day >= (order + buyFee + sellFee) * 10n ** BigInt(18 + decimals)
  )
    return true;
  if (remainingMs > (unprotected ? 126 : opening ? 122 : 120) * HOUR) return true;
  // Only compare the relative signal band at the base size. All cost vetoes use actual amounts.
  const adjustment = openingScale(reference, order, maximum, buyFee + sellFee, settledGain);
  if (adjustment) {
    output = (output * adjustment.denominator) / adjustment.numerator;
    order = adjustment.base;
  }
  const scale = 10n ** BigInt(36 + decimals - 18);
  const covered = entryCost(order, buyFee, sellFee);
  // A short-lived high can put an otherwise covered late repeat in the
  // exclusion band. Check the same band at the lower of all four prices.
  if (
    usesReboundRules(signal.rebound) &&
    remainingMs <= 48 * HOUR &&
    maximum !== undefined &&
    adaptiveRepeats(signal.rebound, maximum, buyFee + sellFee)
  ) {
    const funded =
      usesCreditRules(signal.rebound) &&
      order === maximum &&
      settledGain !== undefined &&
      settledGain * 2n >= order &&
      reference.bufferPercent <= 5n &&
      reference.regime &&
      reference.regime.tailBps <= 500n &&
      reference.regime.delayBps <= 100n &&
      reference.regime.trendBps > 0n;
    const alternative =
      order === superSmartBase(maximum) ||
      (usesCrowdRules(signal.rebound) && order < superSmartBase(maximum)) ||
      isSmallRepeat(signal.rebound, order, superSmartBase(maximum), settledGain) ||
      funded
        ? supportedRebound(reference, remainingMs, decimals, order, buyFee + sellFee, settledGain, funded)
        : undefined;
    if (
      alternative?.anchor &&
      output >= alternative.minimum &&
      output < quotedMinimum(covered + (order * 15n + 99n) / 100n, scale, alternative.anchor)
    )
      return true;
  }
  return (
    output < quotedMinimum(covered + (order * 15n + 99n) / 100n, scale, quartile) ||
    output >= quotedMinimum(covered + (order * 40n + 99n) / 100n, scale, high)
  );
}

/** Include the minimum network allowance only when screening an entry. */
function entryCost(order: bigint, buyFee: bigint, sellFee: bigint): bigint {
  const full = target(order, buyFee, sellFee, 0n);
  const provision = target(order, 0n, 0n, 9n);
  return provision > full ? provision : full;
}

/**
 * Each extra first bid must clear its own reference AND its applicable quartile floor.
 * Compare the qualifying bids only after converting both legs to output base units.
 */
function openingMinimum(
  signal: NonNullable<QuoteReference['momentum']>,
  remainingMs: number,
  price36: bigint,
  order: bigint,
  covered: bigint,
  scale: bigint,
  regular: bigint
): bigint {
  const { rebound, quiet, firstHigh, quartile } = signal;
  const cutoff = rebound === 'rebound-range' ? 72 : rebound ? 48 : 96;
  const recovery = isRecoveryPolicy(rebound) ? signal.recovery : undefined;
  if (recovery && remainingMs <= 24 * HOUR) {
    const floor = quotedMinimum(covered + (order * 10n + 99n) / 100n, scale, price36);
    return floor > regular ? floor : regular;
  }
  if (!recovery && remainingMs <= cutoff * HOUR) return regular;
  const affordable = (covered - order) * 100n <= order * 12n;
  let minimum = regular;
  /** Positive cushions round up and allowed shortfalls round down. */
  function consider(price: bigint, cushion: bigint, floorPrice?: bigint, shortfall = 15n) {
    const value = covered + (order * cushion + (cushion > 0n ? 99n : 0n)) / 100n;
    let bid = quotedMinimum(value, scale, price);
    if (floorPrice !== undefined) {
      const floor = quotedMinimum(covered - (order * shortfall) / 100n, scale, floorPrice);
      if (floor > bid) bid = floor;
    }
    if (bid < minimum) minimum = bid;
  }
  if (recovery) {
    const { day, high, quartile: upper } = recovery;
    if (affordable && (recovery.rising || (remainingMs > 48 * HOUR && recovery.compact))) consider(day, -6n, upper);
    if (remainingMs > 120 * HOUR) {
      if (recovery.surge) consider(high, 50n, upper);
      if (recovery.steady) consider(high, 10n, upper, 5n);
      if (affordable && recovery.dip) consider(day, 20n, upper, 0n);
    }
    if (remainingMs <= cutoff * HOUR) return minimum;
  }
  if (firstHigh !== undefined && (!quiet || affordable))
    consider(firstHigh, quiet ? -6n : rebound && signal.breakEven ? 0n : 6n, quartile);
  if (isQuietPolicy(rebound) && quiet) {
    if (affordable && signal.tightHigh !== undefined) consider(signal.tightHigh, -6n, price36, 10n);
    if (signal.high48 !== undefined) consider(signal.high48, 6n, price36);
    if (remainingMs > 96 * HOUR && signal.peak !== undefined) consider(signal.peak, 10n, price36, 5n);
  }
  return minimum;
}

/** Which bid admitted a Smart purchase. A confirmed bid needs both short-window strategies. */
export type SmartBid = 'recovery-range' | 'recovery-swing' | 'confirmed';

/**
 * Screen expensive Super Smart openings and repeats without
 * enough settled gains to absorb a 25% settlement loss. Historical marks are scenarios,
 * never executable prices. The extra 1% allowance is not debited from the wallet.
 */
function superSmartMinimum(
  support: DailySupport,
  { high, day, quartile }: RecoverySignal,
  quiet: boolean,
  scale: bigint,
  order: bigint,
  fees: bigint,
  settledGain?: bigint
): bigint {
  if (
    !support.sustained ||
    [
      support.start,
      support.end,
      support.close,
      support.median,
      support.lowerQuartile,
      day,
      high,
      quartile,
      support.sustained.halfDay,
      support.sustained.day,
      support.sustained.second,
    ].some((price) => typeof price !== 'bigint' || price <= 0n || price > high) ||
    support.sustained.halfDay > support.sustained.day ||
    support.sustained.day > day ||
    typeof support.sustained.recovered !== 'boolean' ||
    typeof support.sustained.crash !== 'boolean' ||
    (support.sustained.recovered && support.sustained.crash) ||
    support.close > day ||
    support.median > day ||
    support.lowerQuartile > quartile ||
    (support.events !== undefined &&
      (!support.events ||
        typeof support.events.falling !== 'boolean' ||
        typeof support.events.median !== 'bigint' ||
        typeof support.events.quartile !== 'bigint' ||
        support.events.median <= 0n ||
        support.events.median > support.events.quartile ||
        support.events.quartile > high))
  )
    throw new Error('bots.errors.strategy');
  if (settledGain === undefined ? fees * 100n <= order * 12n : settledGain * 4n >= order) return 0n;

  const cost = order + fees;
  const hurdle = entryCost(order, fees, 0n) - order + (order + 99n) / 100n;
  const supported = support.end * order >= support.start * (order + hurdle);
  const discount = supported ? 0n : quotedMinimum(cost + 3n * hurdle, scale, high);
  // In a narrow daily range, the full lookback's upper quartile can independently cover costs.
  const quietFloor = quiet ? quotedMinimum(cost, scale, quartile) : undefined;
  let minimum = discount;
  if (settledGain !== undefined) {
    // Either cover the session at the signal close or clear another hurdle at the daily high.
    const atClose = quotedMinimum(cost - settledGain, scale, support.close);
    const atHigh = quotedMinimum(cost + hurdle, scale, day);
    const repeat = atClose < atHigh ? atClose : atHigh;
    if (repeat > minimum) minimum = repeat;
  }
  return quietFloor !== undefined && quietFloor < minimum ? quietFloor : minimum;
}

/** Fraction of a quote withheld on each leg, expressed as a ratio rather than a percentage. */
type Slippage = { numerator: bigint; denominator: bigint };

/**
 * Budget for the network allowance and the two compounded slippage haircuts.
 * This is a screen on principal only. Fills still pay the actual fees and pool costs.
 */
function withinQuietBudget(order: bigint, covered: bigint, slippage?: Slippage, limit = 11n): boolean {
  if (!slippage) return false;
  const { numerator: s, denominator: d } = slippage;
  if (typeof s !== 'bigint' || typeof d !== 'bigint' || s < 0n || s >= d) return false;
  const haircut = s * (2n * d - s);
  return 100n * ((covered - order) * d * d + order * haircut) <= limit * order * d * d;
}

/**
 * Reuse only settled gains as evidence for a smaller Recovery discount. In the final
 * two days the daily high and the full-window quartile must both support every bid.
 * All prices are frozen at the signal. Round each hurdle up before comparing bids.
 */
function superSmartRepeat(
  reference: QuoteReference,
  remainingMs: number,
  scale: bigint,
  order: bigint,
  fees: bigint,
  gain: bigint,
  recovery: bigint,
  slippage?: Slippage
): bigint {
  const support = reference.smart?.support;
  const signal = reference.momentum;
  if (!support || !signal?.recovery) throw new Error('bots.errors.strategy');
  const { quartile, day } = signal.recovery;
  const { events } = support;
  const covered = entryCost(order, fees, 0n);
  const atQuartile = quotedMinimum(covered, scale, quartile);
  if (remainingMs <= 48 * HOUR) {
    if (events?.falling) {
      const atChanges = quotedMinimum(covered + (order * 5n + 99n) / 100n, scale, events.quartile);
      if (atChanges > recovery) recovery = atChanges;
    }
    const atHigh = quotedMinimum(covered + (order * 10n + 99n) / 100n, scale, day);
    if (atQuartile > recovery) recovery = atQuartile;
    return atHigh > recovery ? atHigh : recovery;
  }
  if (fees * 100n > order * 12n || gain * 4n < order) return recovery;
  // An established gain allows a repeat supported by both the hourly and price-change distributions.
  if (events && gain * 100n >= order * 60n && reference.bufferPercent !== 25n) {
    const median = quotedMinimum(covered + (order * 10n + 99n) / 100n, scale, events.median);
    const bid = median > atQuartile ? median : atQuartile;
    if (bid < recovery) recovery = bid;
  }
  // A spike in the latest close alone cannot justify a repeat.
  const price = support.close < support.lowerQuartile ? support.close : support.lowerQuartile;
  const supported = quotedMinimum(covered + (order * 5n + 99n) / 100n, scale, price);
  if (supported < recovery) recovery = supported;
  if (remainingMs > 96 * HOUR) {
    const median = quotedMinimum(covered + (order * 15n + 99n) / 100n, scale, support.median);
    if (median < recovery) recovery = median;
  } else if (
    gain * 100n >= order * 60n &&
    signal.quiet &&
    reference.bufferPercent === 15n &&
    withinQuietBudget(order, covered, slippage)
  ) {
    const quiet = quotedMinimum(covered + (order * 6n + 99n) / 100n, scale, quartile);
    if (quiet < recovery) recovery = quiet;
  }
  return recovery;
}

/** Only add new opportunities when the reviewed ceiling and both fees fit the risk budget. */
function withinRepeatBudget(maximum: bigint, fees: bigint): boolean {
  return maximum <= 3n * 10n ** 18n && fees * 100n <= superSmartBase(maximum) * 15n;
}

/**
 * Estimate recovery at several prices from the signal. Alternative bids may reduce
 * the Recovery minimum. A late risk floor binds every competing strategy.
 */
function guardedBid(
  support: DailySupport,
  signal: NonNullable<QuoteReference['momentum']>,
  buffer: bigint,
  remaining: number,
  maximum: bigint,
  order: bigint,
  fees: bigint,
  gain: bigint | undefined,
  scale: bigint,
  recovery: bigint,
  floor: bigint
): { recovery: bigint; floor: bigint } {
  const { close, sustained } = support;
  const { high, quartile } = signal.recovery!;
  const base = superSmartBase(maximum);
  const cost = order + fees;
  const eligible = !sustained.crash && high < 2n * close && withinRepeatBudget(maximum, fees);

  // Two separate days must each sustain the recovery price for an unexpanded order.
  if (eligible && remaining > 72 * HOUR && signal.quiet && order === base && fees * 100n <= base * 12n) {
    const days = quotedMinimum(cost * 110n, scale, sustained.second * 100n);
    const peak = quotedMinimum(cost * 140n, scale, high * 100n);
    const bid = days > peak ? days : peak;
    if (bid < recovery) recovery = bid;
  }
  /** Round once, directly into output units, including the full cost and a margin in basis points. */
  const required = (price: bigint, margin: bigint) =>
    quotedMinimum(cost * 10_000n + order * margin, scale, price * 10_000n);
  const pulse = usesPulseRules(signal.rebound) && adaptiveRepeats(signal.rebound, maximum, fees);
  if (
    usesCurveRules(signal.rebound) &&
    eligible &&
    !pulse &&
    gain !== undefined &&
    gain * 2n >= order &&
    signal.quiet &&
    (order === base || (usesOrbitRules(signal.rebound) && order > base)) &&
    remaining > 120 * HOUR
  ) {
    // Costlier repeats can ease the recovery minimum by 2% (3% if enlarged) when two
    // days support the exit target and the peak leaves a larger margin.
    const bid = [
      required(sustained.second, 300n),
      required(high, 2000n),
      ((order > base ? 97n : 98n) * recovery + 99n) / 100n,
    ].reduce((a, b) => (a > b ? a : b));
    if (bid < recovery) recovery = bid;
  }
  if (pulse && eligible) {
    // Every historical mark must cover the same executable quote. An opening
    // requires two quartiles. A repeat requires a prior gain covering expiry risk.
    const events = support.events;
    const opening = gain === undefined;
    if (
      usesCurveRules(signal.rebound) &&
      opening &&
      order === base &&
      remaining > 126 * HOUR &&
      buffer !== 25n &&
      sustained.recovered
    ) {
      // Require two sustained prices to cover the full cost and a peak with
      // a 40% surplus before allowing a 6% shortfall at the last close.
      const near = required(close, -600n);
      const days = required(sustained.day < sustained.second ? sustained.day : sustained.second, 0n);
      const peak = quotedMinimum(cost * 140n, scale, high * 100n);
      const supported = days > peak ? days : peak;
      const bid = near > supported ? near : supported;
      if (bid < recovery) recovery = bid;
    }
    const backed = opening
      ? signal.quiet && events && remaining <= 24 * HOUR
      : remaining > 24 * HOUR && 4n * gain >= order;
    if (backed) {
      const normal = support.median < sustained.day ? support.median : sustained.day;
      const near = opening ? required(close, 0n) : quotedMinimum(cost - (order * 2n) / 100n, scale, close);
      const levels = [
        near,
        required(normal, 500n),
        required(quartile, opening ? 500n : 1000n),
        required(sustained.second, 1500n),
        required(high, 2500n),
      ];
      if (opening && events) levels.push(required(events.quartile, 1000n));
      const bid = levels.reduce((x, y) => (x > y ? x : y));
      if (bid < recovery) recovery = bid;
    }
    // During a recovery, price changes can overstate the time spent near a high.
    // Require a second source of support when the two quartiles diverge.
    if (
      opening &&
      signal.quiet &&
      sustained.recovered &&
      events &&
      remaining <= 144 * HOUR &&
      events.quartile * 100n > quartile * 103n
    ) {
      const stable = required(sustained.day > quartile ? sustained.day : quartile, 0n);
      const changes = required(events.quartile, 500n);
      const minimum = stable < changes ? stable : changes;
      if (minimum > floor) floor = minimum;
    }
  }
  if (gain === undefined) return { recovery, floor };
  if (eligible && close <= sustained.day) {
    const reference = sustained.day < quartile ? sustained.day : quartile;
    const supported = required(reference, 1000n);
    const current = required(close, 400n);
    const bid = supported > current ? supported : current;
    if (bid < recovery) recovery = bid;
  }
  if (hasVariableOpening(signal.rebound)) {
    // A single jump can qualify only inside half the quiet-day band and
    // with confirmation from both price distributions.
    if (
      eligible &&
      remaining > 48 * HOUR &&
      close > sustained.day &&
      close * 100n <= sustained.day * 106n &&
      support.events
    ) {
      const reference = support.events.quartile < quartile ? support.events.quartile : quartile;
      const confirmed = required(reference, 1000n);
      const current = required(close, 500n);
      const peak = required(high, 3000n);
      const bid = confirmed > current ? confirmed : current;
      const minimum = bid > peak ? bid : peak;
      if (minimum < recovery) recovery = minimum;
    }
    // Preserve a day for recovery before the last two hours of settlement.
    if (remaining <= 26 * HOUR) {
      if (buffer >= 10n) {
        const days = required(sustained.second, 1500n);
        if (days > floor) floor = days;
      }
      if (order > base) {
        const late = required(quartile, 1500n);
        if (late > floor) floor = late;
      }
    }
  }
  if (remaining <= 72 * HOUR) {
    if (remaining <= 24 * HOUR || buffer === 25n) {
      const late = required(quartile, remaining <= 24 * HOUR ? 1200n : 0n);
      if (late > floor) floor = late;
    }
    if (pulse && signal.quiet && gain * 4n < order) {
      const today = required(sustained.day, 0n);
      const twoDays = required(sustained.second, 1000n);
      const supportFloor = today < twoDays ? today : twoDays;
      if (supportFloor > floor) floor = supportFloor;
      if (remaining <= 54 * HOUR && sustained.recovered) {
        const rebound = required(sustained.day, 500n);
        if (rebound > floor) floor = rebound;
      }
    }
    if (order > base && gain * 100n < 45n * order) {
      const current = required(close, 150n);
      const peak = required(high, pulse ? 4000n : 3000n);
      const margin = current < peak ? current : peak;
      if (margin > floor) floor = margin;
    }
  }
  return { recovery, floor };
}

/**
 * Tighten the minimum for every bid after a crash or on an expensive late opening.
 * The supplemental Recovery swing bid needs a quiet pullback, an enlarged order and
 * coverage at both the decision close and the full-window high. Compare exact products
 * before rounding to DAI units. A mark here is only a screen, never a fill.
 */
function adaptiveBid(
  signal: NonNullable<QuoteReference['momentum']>,
  support: DailySupport,
  buffer: bigint,
  maximum: bigint | undefined,
  remainingMs: number,
  order: bigint,
  fees: bigint,
  gain: bigint | undefined,
  scale: bigint,
  recovery: bigint,
  floor: bigint
): { recovery: bigint; floor: bigint } {
  if (!maximum || !signal.recovery || order > maximum) throw new Error('bots.errors.strategy');
  const base = superSmartBase(maximum);
  const cost = order + fees;
  const { sustained, close } = support;
  const { high } = signal.recovery;
  if (sustained.crash) {
    const recent = quotedMinimum(cost * 120n, scale, sustained.halfDay * 100n);
    if (recent > floor) floor = recent;
  }
  // More than a quarter of the initial 10 XOR balance on a single opening.
  if (gain === undefined && order * 4n > 10n ** 19n && remainingMs <= 72 * HOUR && fees * 100n > order * 8n) {
    const late = quotedMinimum(cost * 115n, scale, sustained.day * 100n);
    if (late > floor) floor = late;
  }
  if (gain !== undefined && order > base && adaptiveRepeats(signal.rebound, maximum, fees)) {
    const atClose = quotedMinimum(order * 98n, scale, close * 100n);
    const atPeak = quotedMinimum(order * 120n + fees * 100n, scale, high * 100n);
    if (atClose > floor) floor = atClose;
    if (atPeak > floor) floor = atPeak;
    if (
      gain * 4n >= order &&
      remainingMs > 48 * HOUR &&
      fees * 100n <= order * 8n &&
      signal.quiet &&
      sustained.pullback === true &&
      !sustained.recovered &&
      !sustained.crash &&
      high < close * 2n
    ) {
      const swing = quotedMinimum(cost * 120n, scale, high * 100n);
      if (swing < recovery) recovery = swing;
    }
  }
  if (signal.rebound === 'super-smart-shield' || hasVariableOpening(signal.rebound))
    return guardedBid(support, signal, buffer, remainingMs, maximum, order, fees, gain, scale, recovery, floor);
  return { recovery, floor };
}

/**
 * All members compete for one lot. Use the stricter of the two confirming minimums, then
 * compare it with Recovery in output base units. The full-window Recovery veto still applies.
 */
export function smartEntryQuote(
  reference: QuoteReference,
  remainingMs: number,
  decimals: number,
  order: bigint,
  buyFee: bigint,
  sellFee: bigint,
  settledGain?: bigint,
  slippage?: Slippage,
  maximum?: bigint
) {
  const quote = (size: bigint) =>
    smartEntryBid(reference, remainingMs, decimals, size, buyFee, sellFee, settledGain, slippage, maximum);
  if (usesResilientRules(reference.momentum?.rebound)) {
    if (maximum === undefined) throw new Error('bots.errors.strategy');
    const base = superSmartBase(maximum);
    const signal = quote(base);
    const price = resilientBid(
      reference,
      remainingMs,
      decimals,
      order,
      base,
      maximum,
      buyFee + sellFee,
      signal,
      settledGain
    );
    return { ...price, primary: signal.primary };
  }
  const actual = quote(order);
  const adjustment = openingScale(reference, order, maximum, buyFee + sellFee, settledGain);
  let { minimum, recovery } = actual;
  if (adjustment) {
    // Only translate competing signals. Fixed network fees in each binding
    // floor must be charged in full, even when the principal is smaller.
    const signal = quote(adjustment.base);
    minimum = salePortion(signal.minimum, adjustment.numerator, adjustment.denominator);
    recovery = salePortion(signal.recovery, adjustment.numerator, adjustment.denominator);
  }
  if (actual.floor > minimum) minimum = actual.floor;
  return { minimum, recovery, primary: actual.primary };
}

/** Keep the best signal separate from risk floors denominated in actual output units. */
function smartEntryBid(
  reference: QuoteReference,
  remainingMs: number,
  decimals: number,
  order: bigint,
  buyFee: bigint,
  sellFee: bigint,
  settledGain?: bigint,
  slippage?: Slippage,
  maximum?: bigint
) {
  const { smart, momentum } = reference;
  if (
    !smart ||
    smart.firstPurchase !== (settledGain === undefined) ||
    !isSmartPolicy(momentum?.rebound) ||
    !momentum.recovery ||
    momentum.blocked ||
    smart.quiet?.momentum?.rebound !== 'quiet-range' ||
    !smart.momentum?.momentum ||
    smart.momentum.momentum.rebound !== undefined
  )
    throw new Error('bots.errors.strategy');

  /** Use the same order, network quotes, session clock and settled balance for all bids. */
  const bid = (policy: QuotePolicy, signal: QuoteReference) =>
    minimumEntryOutput(
      signal.price36,
      decimals,
      order,
      buyFee,
      sellFee,
      signal.bufferPercent,
      settledGain === undefined ? undefined : { policy, remainingMs, settledGain },
      { reference: signal, remainingMs }
    );
  // Leave at least one percentage point inside the 9% allowance before reducing the repeat cushion.
  const primary: SmartBid =
    settledGain !== undefined && (buyFee + sellFee) * 100n <= order * 8n ? 'recovery-swing' : 'recovery-range';
  let recovery = bid(primary, {
    price36: reference.price36,
    bufferPercent: reference.bufferPercent,
    momentum: { ...momentum, rebound: primary },
  });
  let floor = 0n;
  if (isSuperSmartPolicy(momentum.rebound)) {
    const scale = 10n ** BigInt(36 + decimals - 18);
    const fees = buyFee + sellFee;
    const support = smart.support;
    if (!support) throw new Error('bots.errors.strategy');
    floor = superSmartMinimum(support, momentum.recovery, momentum.quiet, scale, order, fees, settledGain);
    // The old peak-based sizing test assumes a full base. A smaller v11
    // repeat may use the stressed four-price bid instead. All independent
    // fee, route, crash, and execution checks below still apply.
    if (
      usesCrowdRules(momentum.rebound) &&
      settledGain !== undefined &&
      maximum !== undefined &&
      order < superSmartBase(maximum) &&
      adaptiveRepeats(momentum.rebound, maximum, fees)
    ) {
      const supported = supportedRebound(reference, remainingMs, decimals, order, fees, settledGain);
      if (supported && supported.minimum < floor) floor = supported.minimum;
    }
    const { sustained, events } = support;
    const covered = entryCost(order, buyFee, sellFee);
    if (settledGain !== undefined) {
      recovery = superSmartRepeat(reference, remainingMs, scale, order, fees, settledGain, recovery, slippage);
    } else if (events && remainingMs > 120 * HOUR && fees * 100n > order * 9n && fees * 4n < order) {
      const hourly = momentum.recovery.quartile;
      if (momentum.quiet && reference.bufferPercent === 0n) {
        // The event quartile covers all fees. The hourly mark may fall short by 5%.
        const atChanges = quotedMinimum(covered, scale, events.quartile);
        const atHours = quotedMinimum(covered - (order * 5n) / 100n, scale, hourly);
        const opening = atChanges > atHours ? atChanges : atHours;
        if (opening < recovery) recovery = opening;
        if (opening < floor) floor = opening;
      }
      if (sustained.recovered && reference.bufferPercent !== 25n) {
        // Two distinct days must support the extra margin. Keep the ordinary screening floor.
        const atDays = quotedMinimum(covered + (order * 15n + 99n) / 100n, scale, sustained.second);
        const atHours = quotedMinimum(covered, scale, hourly);
        const opening = atDays > atHours ? atDays : atHours;
        if (opening < recovery) recovery = opening;
      }
    }
    if (
      usesRecoveryRules(momentum.rebound) &&
      maximum !== undefined &&
      adaptiveRepeats(momentum.rebound, maximum, fees)
    ) {
      const supported = shortRecoveryBid(
        reference,
        remainingMs,
        decimals,
        order,
        fees,
        superSmartBase(maximum),
        settledGain
      );
      if (supported !== undefined) {
        if (supported < recovery) recovery = supported;
        // On a lightly funded base repeat, the joint test can replace the peak
        // and close-or-day screen. All subsequent risk floors remain binding.
        if (settledGain !== undefined && supported < floor) floor = supported;
      }
    }
    // These floors bind both the Recovery bid and the alternative confirmed by two strategies.
    const wideOpening = settledGain === undefined && !momentum.quiet && fees * 100n < order * 9n;
    if (wideOpening) {
      const daily = quotedMinimum(covered - (order * 5n) / 100n, scale, sustained.day);
      if (daily > floor) floor = daily;
    }
    // After a steep decline tighten repeat bids and openings already subject to extra cost checks.
    if (sustained.crash && (settledGain !== undefined || wideOpening || fees * 100n > order * 12n)) {
      const recent = quotedMinimum(covered + (order * 10n + 99n) / 100n, scale, sustained.halfDay);
      if (recent > floor) floor = recent;
    }
    if (isAdaptivePolicy(momentum.rebound)) {
      ({ recovery, floor } = adaptiveBid(
        momentum,
        support,
        reference.bufferPercent,
        maximum,
        remainingMs,
        order,
        fees,
        settledGain,
        scale,
        recovery,
        floor
      ));
      // If fees plus compounded slippage consume the normal 9% allowance, a
      // larger quiet repeat needs break-even support today or a two-day margin.
      if (
        hasVariableOpening(momentum.rebound) &&
        settledGain !== undefined &&
        maximum !== undefined &&
        momentum.quiet &&
        remainingMs <= 96 * HOUR &&
        order > superSmartBase(maximum) &&
        !withinQuietBudget(order, order + fees, slippage, 9n)
      ) {
        const today = quotedMinimum(order + fees, scale, sustained.day);
        const twoDays = quotedMinimum(6n * order + 5n * fees, scale, 5n * sustained.second);
        const supported = today < twoDays ? today : twoDays;
        if (supported > floor) floor = supported;
      }
    }
  }
  const guarded = usesGuardedRules(momentum.rebound);
  if (guarded && (!reference.budget || !reference.regime)) throw new Error('bots.errors.quote');
  const route = guarded ? guardedRoute(reference.regime!, reference.budget!.impactBps) : undefined;
  if (
    usesCurveRules(momentum.rebound) &&
    settledGain === undefined &&
    maximum !== undefined &&
    remainingMs > (usesOrbitRules(momentum.rebound) ? 138 : 144) * HOUR &&
    momentum.quiet &&
    reference.regime!.tailBps <= 100n &&
    adaptiveRepeats(momentum.rebound, maximum, buyFee + sellFee) &&
    order === superSmartBase(maximum)
  ) {
    const { close, sustained } = smart.support!;
    const high = momentum.recovery.high;
    if (!sustained.crash && high < 2n * close) {
      // With a small tail, Orbit also allows the six hours before the six-day cutoff.
      // Bound shortfalls at the close,
      // both sustained levels and the peak. The defensive floor still applies.
      const cost = order + buyFee + sellFee;
      const scale = 10n ** BigInt(36 + decimals - 18);
      const daily = sustained.day < sustained.second ? sustained.day : sustained.second;
      const bid = [
        quotedMinimum(cost * 100n - 12n * order, scale, 100n * close),
        quotedMinimum(cost * 100n - 10n * order, scale, 100n * daily),
        quotedMinimum(cost * 100n - 6n * order, scale, 100n * high),
      ].reduce((a, b) => (a > b ? a : b));
      if (bid < recovery) recovery = bid;
    }
  }
  if (
    usesOrbitRules(momentum.rebound) &&
    reference.pullbackHigh &&
    settledGain === undefined &&
    maximum !== undefined &&
    order === (7n * superSmartBase(maximum)) / 8n &&
    remainingMs > 144 * HOUR &&
    adaptiveRepeats(momentum.rebound, maximum, buyFee + sellFee)
  ) {
    // Limit shortfalls at the decision close and the two-day peak. Neither
    // this bid nor a competing strategy can waive the ordinary entry floors.
    const scale = 10n ** BigInt(36 + decimals - 18);
    const cost = order + buyFee + sellFee;
    const near = quotedMinimum(100n * cost - 15n * order, scale, 100n * smart.support!.close);
    const peak = quotedMinimum(100n * cost - 9n * order, scale, 100n * reference.pullbackHigh);
    const bid = near > peak ? near : peak;
    if (bid < recovery) recovery = bid;
  }
  let minimum = recovery;
  // In an orderly rebound both short-window strategies may jointly admit a bid
  // until three days remain. A quiet decline under stress needs independent support.
  if (
    remainingMs > (route === 'rebound' ? 72 : 120) * HOUR &&
    !smart.quiet.momentum.blocked &&
    !smart.momentum.momentum.blocked
  ) {
    const quiet = bid('quiet-range', smart.quiet);
    const trend = bid('momentum-range', smart.momentum);
    const confirmed = quiet > trend ? quiet : trend;
    if (confirmed < minimum) minimum = confirmed;
  }
  if (route === 'defensive' && momentum.quiet && reference.regime!.trendBps < 0n && settledGain === undefined) {
    // In a falling or disorderly market a single high is insufficient.
    // Require a fee-covering recovery at a high sustained on two separate days.
    const sustainable = quotedMinimum(
      order + buyFee + sellFee,
      10n ** BigInt(36 + decimals - 18),
      smart.support!.sustained.second
    );
    if (sustainable > floor) floor = sustainable;
  }
  if (usesReboundRules(momentum.rebound)) {
    const risk = reference.regime!;
    const liquidity = reference.budget!;
    // A one-hour jump larger than the downside tail can reverse before the
    // next fill. Limit the deficit at the sustained high to the measured tail.
    if (
      settledGain === undefined &&
      risk.delayBps >= 1000n &&
      risk.delayBps > risk.tailBps &&
      liquidity.impactBps >= 400n
    ) {
      const supported = quotedMinimum(
        order + buyFee + sellFee - (order * risk.tailBps) / 10000n,
        10n ** BigInt(36 + decimals - 18),
        smart.support!.sustained.day
      );
      if (supported > floor) floor = supported;
    }
    if (maximum === undefined) throw new Error('bots.errors.strategy');
    const base = superSmartBase(maximum);
    const alternative =
      adaptiveRepeats(momentum.rebound, maximum, buyFee + sellFee) &&
      settledGain !== undefined &&
      (order === base ||
        (usesCrowdRules(momentum.rebound) && order < base) ||
        isSmallRepeat(momentum.rebound, order, base, settledGain))
        ? supportedRebound(reference, remainingMs, decimals, order, buyFee + sellFee, settledGain)
        : undefined;
    if (alternative && alternative.minimum < recovery) recovery = alternative.minimum;
  }
  // Record a supplemental recovery as such even when the two range signals cannot confirm it.
  if (recovery < minimum) minimum = recovery;
  return { minimum, recovery, primary, floor };
}

/**
 * Require the offered tokens at the signal reference to cover both fees and the entry cushion.
 * In the final four days, a reserve re-entry also needs 30% of the order in combined settled
 * gain and prospective gain at that reference. Prior losses raise the required output.
 */
export function minimumEntryOutput(
  price36: bigint,
  tokenDecimals: number,
  order: bigint,
  buyFee: bigint,
  sellFee: bigint,
  bufferPercent = 10n,
  reentry?: { policy?: QuotePolicy; remainingMs: number; settledGain: bigint },
  momentum?: { reference: QuoteReference; remainingMs: number; slippage?: Slippage; maximum?: bigint }
): bigint {
  if (price36 <= 0n || !Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 36)
    throw new Error('bots.errors.amount');
  if (reentry?.policy !== undefined && !isQuotePolicy(reentry.policy)) throw new Error('bots.errors.strategy');
  if (reentry && isReservePolicy(reentry.policy)) {
    if (!Number.isSafeInteger(reentry.remainingMs) || reentry.remainingMs <= 0) throw new Error('bots.errors.session');
    if (typeof reentry.settledGain !== 'bigint') throw new Error('bots.errors.amount');
  }
  const signal = momentum?.reference.momentum;
  const rebound = signal?.rebound;
  if (rebound !== undefined || isReboundPolicy(reentry?.policy)) {
    if (!isReboundPolicy(rebound) || (reentry && reentry.policy !== rebound) || signal?.blocked)
      throw new Error('bots.errors.strategy');
  }
  // The 9% entry allowance never changes actual expenses or the sale cost basis.
  const full = target(order, buyFee, sellFee, 0n);
  const margin = rebound ? entryCost(order, buyFee, sellFee) - full : 0n;
  let required = target(order, buyFee, sellFee, bufferPercent) + margin;
  const scale = 10n ** BigInt(36 + tokenDecimals - 18);
  if (momentum) {
    const { reference, remainingMs } = momentum;
    if (!Number.isSafeInteger(remainingMs) || remainingMs <= 0 || (reentry && reentry.remainingMs !== remainingMs))
      throw new Error('bots.errors.session');
    if (
      !signal ||
      typeof signal.quiet !== 'boolean' ||
      reference.price36 !== price36 ||
      reference.bufferPercent !== bufferPercent ||
      typeof signal.high36 !== 'bigint' ||
      signal.high36 <= 0n
    )
      throw new Error('bots.errors.strategy');
    if (isRecoveryPolicy(rebound) && !signal.recovery) throw new Error('bots.errors.strategy');
    if (isSmartPolicy(rebound))
      return smartEntryQuote(
        reference,
        remainingMs,
        tokenDecimals,
        order,
        buyFee,
        sellFee,
        reentry?.settledGain,
        momentum.slippage,
        momentum.maximum
      ).minimum;
    if (!reentry)
      return openingMinimum(
        signal,
        remainingMs,
        price36,
        order,
        full + margin,
        scale,
        quotedMinimum(required, scale, price36)
      );
    if (isRecoveryPolicy(rebound) && bufferPercent === 25n) {
      const gains = reentry.settledGain * 100n;
      if (remainingMs > 96 * HOUR && gains >= order * 20n && (buyFee + sellFee) * 100n > order * 15n)
        required = target(order, buyFee, sellFee, 18n) + margin;
      if (remainingMs <= 96 * HOUR && gains >= order * 25n && gains < order * 60n)
        required = target(order, buyFee, sellFee, 20n) + margin;
    }
    if (isMomentumPolicy(reentry.policy) && reentry.settledGain * 100n >= order * 60n) {
      if (remainingMs > 96 * HOUR) {
        if (signal.quiet) price36 = signal.high36;
        if (signal.quiet || bufferPercent < 6n) required = target(order, buyFee, sellFee, 6n) + margin;
      } else if (
        (reentry.policy === 'momentum-swing' ||
          rebound === 'rebound-swing' ||
          rebound === 'quiet-swing' ||
          rebound === 'recovery-swing') &&
        signal.quiet &&
        bufferPercent === 15n
      )
        required = target(order, buyFee, sellFee, 5n) + margin;
    }
  }
  if (!reentry || !isReservePolicy(reentry.policy)) return quotedMinimum(required, scale, price36);

  const { remainingMs, settledGain } = reentry;
  const protectedMinimum = target(order, buyFee, sellFee, 30n) + margin - settledGain;
  if (remainingMs <= 96 * HOUR) {
    // Only the regular quiet-day bid can use the smaller reserve. Alternatives still need 30%.
    const regularFloor =
      isRecoveryPolicy(rebound) && signal?.quiet && remainingMs > 48 * HOUR && settledGain >= 0n
        ? target(order, buyFee, sellFee, 15n) + margin - settledGain
        : protectedMinimum;
    if (regularFloor > required) required = regularFloor;
  }
  let minimum = quotedMinimum(required, scale, price36);
  if (!signal || !rebound || settledGain * 100n >= order * 60n) return minimum;

  // A repeat can qualify against a recent high or the signal close after a fall.
  // Both alternatives still require 30% including already settled gains.
  const pullback = isQuietPolicy(rebound) && remainingMs > 24 * HOUR && settledGain >= 0n ? signal.pullback : undefined;
  const rising = signal.quiet && signal.rising && remainingMs > 96 * HOUR;
  if (pullback !== undefined || rising) {
    const bid = target(order, buyFee, sellFee, pullback !== undefined ? 5n : 10n) + margin;
    const price = pullback ?? signal.high36;
    const alternative = quotedMinimum(bid > protectedMinimum ? bid : protectedMinimum, scale, price);
    if (alternative < minimum) minimum = alternative;
  }
  // Apply the weak-gain guard last so neither alternative can bypass it.
  if (isQuietPolicy(rebound) && remainingMs <= 120 * HOUR && settledGain * 100n < order * 5n) {
    const floor = quotedMinimum(target(order, buyFee, sellFee, 6n) + margin, scale, price36);
    if (floor > minimum) minimum = floor;
  }
  return minimum;
}

/**
 * Freeze only completed prices before seeing the sale quote. Repeats need a 5%
 * daily rise with at most 50% range. An older opening can wait through a 1–10%
 * range or a qualifying rise that still closes in the upper half of its range.
 */
export function superSmartExitTrend(closes36: readonly bigint[], opening = false, policy?: QuotePolicy): boolean {
  const prior = closes36.at(-25);
  if (typeof prior !== 'bigint' || prior <= 0n) return false;
  let low = closes36.at(-1)!;
  let high = low;
  for (let i = closes36.length - 24; i < closes36.length; i++) {
    const close = closes36[i];
    if (typeof close !== 'bigint' || close <= 0n) return false;
    if (close < low) low = close;
    if (close > high) high = close;
  }
  const close = closes36.at(-1)!;
  const rising = close * 100n >= prior * 105n && high * 2n <= low * 3n;
  if (!opening) return rising;
  // A jump or a particularly wide day is too unstable to justify
  // waiting for a larger recovery on the initial purchase.
  if (
    usesFrontierRules(policy) &&
    (high * 100n > low * (usesTightRecovery(policy) ? 122n : 125n) || close * 100n >= closes36.at(-2)! * 115n)
  )
    return false;
  return high * 100n >= low * 101n && (high * 10n <= low * 11n || (rising && close * 2n >= high + low));
}

/** Freeze the two-day range before the quote. A high at least 50% above
 * the low must still offer more than 5% room over the latest close.
 */
export function hasReboundRoom(closes: readonly bigint[]): boolean {
  if (closes.length < 48) return false;
  const close = closes.at(-1)!;
  let low = close;
  let high = close;
  for (let i = closes.length - 48; i < closes.length; i++) {
    const price = closes[i];
    if (typeof price !== 'bigint' || price <= 0n) return false;
    if (price < low) low = price;
    if (price > high) high = price;
  }
  return high * 2n >= low * 3n && high * 20n > close * 21n;
}

/** Use a completed day only. A missing or invalid price disables the larger premium. */
export function hasWideDay(closes: readonly bigint[]): boolean {
  if (closes.length < 24) return false;
  let low = closes.at(-1)!;
  let high = low;
  for (let i = closes.length - 24; i < closes.length; i++) {
    const price = closes[i];
    if (typeof price !== 'bigint' || price <= 0n) return false;
    if (price < low) low = price;
    if (price > high) high = price;
  }
  return high * 2n >= low * 3n;
}

/** True if a drop in the latest eight hours has returned to the preceding quiet range. */
export function recoveredSmartDip(closes: readonly bigint[]): boolean {
  if (closes.length < 24) return false;
  const day = closes.slice(-24);
  if (day.some((v) => typeof v !== 'bigint' || v <= 0n)) return false;
  const prior = day.slice(0, 16);
  const low = prior.reduce((a, b) => (a < b ? a : b));
  const high = prior.reduce((a, b) => (a > b ? a : b));
  // A single small retracement can arrive between the decision and the fill.
  // A close up to 0.5% below the range needs both preceding closes inside it.
  const recovered = day.slice(-3).filter((price) => price >= low && price <= high).length;
  return (
    high * 100n <= low * 105n &&
    day.slice(16).some((v) => v * 100n <= low * 95n) &&
    (day[23] >= low || (recovered >= 2 && day[23] * 200n >= low * 199n)) &&
    day[23] <= high
  );
}

/**
 * Repeats have one exit. V22 tapers the 20% premium at 4% impact to zero
 * at 5% with the cube of the remaining share of that interval. Earlier
 * reviews retain the linear cap. Keep any lower timed target and charge
 * both fees in full. Callers independently enforce the impact ceiling.
 */
export function repeatExitMinimum(
  timed: bigint,
  order: bigint,
  buyFee: bigint,
  sellFee: bigint,
  impact: bigint,
  policy?: QuotePolicy
): bigint {
  if (impact < 400n || impact > SMART_SALE_LIMIT_BPS) return timed;
  const room = SMART_SALE_LIMIT_BPS - impact;
  // Scale the linear cap by (room / 100)². Round up only once in base units.
  const cubic = policy === 'smart-v22';
  const numerator = order * room * (cubic ? room * room : 1n);
  const denominator = SMART_SALE_LIMIT_BPS * (cubic ? 10000n : 1n);
  const premium = (numerator + denominator - 1n) / denominator;
  const limit = target(order, buyFee, sellFee, 0n) + premium;
  return limit < timed ? limit : timed;
}

/** Price a full sale after both fees. Only the explicit settlement phase can realize a loss. */
export function minimumExitOutput(
  order: bigint,
  buyFee: bigint,
  sellFee: bigint,
  policy?: QuotePolicy,
  remainingMs?: number,
  ageMs?: number,
  firstLot = true,
  settledGain = 0n,
  saleTrend = false,
  maximum?: bigint,
  recoveredDip = false,
  reboundRoom = false,
  openingDayWide?: boolean
): bigint {
  if (policy !== undefined && !isQuotePolicy(policy)) throw new Error('bots.errors.strategy');
  let percent = policy === undefined ? 5n : SALE_TARGETS[policy];
  if (isSessionPolicy(policy)) {
    const age = ageMs !== undefined && Number.isSafeInteger(ageMs) ? ageMs : 0;
    if (usesAdaptiveRules(policy) && ageMs !== undefined) {
      const exception = usesLiquidityBudget(policy)
        ? liquiditySalePercent(ageMs, remainingMs, firstLot, saleTrend, order, buyFee + sellFee, settledGain, policy)
        : undefined;
      const sale = exception ?? adaptiveSalePercent(ageMs, remainingMs, firstLot, saleTrend, order, settledGain);
      if (usesTightRecovery(policy) && remainingMs !== undefined) {
        // Only a whole first sale gets the frozen range signal. A false
        // signal still permits the steady recovery, an absent one does not.
        if (usesWideRange(policy) && firstLot && openingDayWide !== undefined) {
          const fees = buyFee + sellFee;
          if (
            openingDayWide &&
            age >= 6 * HOUR &&
            age < 18 * HOUR &&
            remainingMs >= 72 * HOUR &&
            100n * fees >= 18n * order &&
            // Leave a full point below the 20% economic limit for this extension.
            100n * fees <= 19n * order
          )
            return target(order, buyFee, sellFee, 0n) + 3n * fees;
          if (saleTrend && age >= 36 * HOUR && age < 96 * HOUR && remainingMs >= 96 * HOUR)
            return target(order, buyFee, sellFee, 10n);
        }
        if (usesReboundRoom(policy) && age < 24 * HOUR) {
          const fees = buyFee + sellFee;
          // Only extend a whole opening with ten days still available. Release
          // the extension as the range contracts or the old high approaches.
          if (
            firstLot &&
            reboundRoom &&
            !saleTrend &&
            age >= 6 * HOUR &&
            remainingMs >= 240 * HOUR &&
            100n * fees >= 16n * order &&
            100n * fees <= 18n * order
          )
            return target(order, buyFee, sellFee, 0n) + 2n * fees;
          if (
            !firstLot &&
            saleTrend &&
            age >= 12 * HOUR &&
            remainingMs > 72 * HOUR &&
            6n * fees >= order &&
            3n * settledGain >= order &&
            2n * settledGain < order
          )
            return target(order, buyFee, sellFee, 5n);
        }
        if (firstLot && saleTrend && age >= 18 * HOUR && age < 36 * HOUR && remainingMs > 36 * HOUR)
          return target(order, buyFee, sellFee, 10n);
        if (
          !firstLot &&
          saleTrend &&
          3n * settledGain >= order &&
          2n * settledGain < order &&
          age >= 60 * HOUR &&
          age < 96 * HOUR &&
          remainingMs > 72 * HOUR
        ) {
          // Taper the 5% premium to zero at both coverage thresholds. A
          // one-unit change in profit must not move a sale by a full 5%.
          const above = settledGain - order / 3n;
          const below = (order + 1n) / 2n - settledGain;
          const distance = above < below ? above : below;
          const cap = (order + 19n) / 20n;
          return target(order, buyFee, sellFee, 0n) + (distance < cap ? distance : cap);
        }
        if (sale === 35n && !firstLot && age >= 6 * HOUR && 4n * settledGain >= order)
          return target(order, buyFee, sellFee, 30n);
        if (sale === 3n && firstLot && 100n * (buyFee + sellFee) >= 16n * order)
          return target(order, buyFee, sellFee, 0n) + (order + 39n) / 40n;
      }
      if (sale !== undefined) return target(order, buyFee, sellFee, sale);
    }
    if (usesFrontierRules(policy) && !firstLot && age >= 60 * HOUR && quotePhase(policy, remainingMs) !== 'settle')
      return target(order, buyFee, sellFee, 0n);
    const guarded =
      (policy === 'super-smart-shield' || hasVariableOpening(policy)) &&
      maximum !== undefined &&
      withinRepeatBudget(maximum, buyFee + sellFee);
    if (quotePhase(policy, remainingMs) === 'settle') {
      // Recent lots and qualifying older openings can wait for break-even.
      // The last two hours retain the original rounded-down loss allowance.
      const patient =
        usesPulseRules(policy) &&
        firstLot &&
        saleTrend === true &&
        age >= 96 * HOUR &&
        maximum !== undefined &&
        adaptiveRepeats(policy, maximum, buyFee + sellFee);
      const wait = guarded && (age < 36 * HOUR || patient) && remainingMs !== undefined && remainingMs > 2 * HOUR;
      // The new increment does not increase the expiry loss allowance.
      const principal =
        usesLiquidityRules(policy) &&
        !firstLot &&
        maximum !== undefined &&
        isSmallRepeat(policy, order, superSmartBase(maximum), settledGain)
          ? superSmartBase(maximum)
          : order;
      const allowance = usesFineGrid(policy) && !firstLot && settledGain * 5n >= order ? order / 5n : principal / 4n;
      return target(order, buyFee, sellFee, 0n) - (wait ? 0n : allowance);
    }
    if (isMomentumPolicy(policy)) {
      const left = remainingMs ?? Number.MAX_SAFE_INTEGER;
      if (
        usesDipRules(policy) &&
        recoveredDip &&
        firstLot &&
        age >= 6 * HOUR &&
        age < 12 * HOUR &&
        remainingMs !== undefined &&
        maximum !== undefined &&
        adaptiveRepeats(policy, maximum, buyFee + sellFee) &&
        // Both versions reserve this exit for the original 77/80 size.
        validBudgetOpening(order, superSmartBase(maximum), buyFee + sellFee, 'smart-v8')
      )
        return target(order, buyFee, sellFee, 0n);
      // A repeat has only a single exit. Stop waiting for a distant target
      // once the position has spent a day exposed to other traders.
      if (usesCrowdRules(policy) && !firstLot && 4n * settledGain < order && age >= 24 * HOUR)
        return target(order, buyFee, sellFee, 0n);
      if (
        usesCrowdRules(policy) &&
        !firstLot &&
        age >= 18 * HOUR &&
        left > 36 * HOUR &&
        settledGain >= 0n &&
        10n * settledGain < order
      )
        return target(order, buyFee, sellFee, 0n) + (order + 39n) / 40n;
      const ahead = !firstLot && settledGain * 100n >= order * 60n;
      if (left <= 12 * HOUR || (left <= 36 * HOUR && age >= 24 * HOUR) || (ahead && left <= 96 * HOUR))
        return target(order, buyFee, sellFee, 0n);
      if (
        isRecoveryPolicy(policy) &&
        age < 6 * HOUR &&
        left > 24 * HOUR &&
        (firstLot || settledGain * 100n < order * 30n)
      )
        percent = 25n;
      // During a second day of recovery there can still be time to
      // seek the usual 10% opening target. Never extend it into week two.
      else if (
        usesFrontierRules(policy) &&
        firstLot &&
        saleTrend &&
        age >= 36 * HOUR &&
        age < 60 * HOUR &&
        left > 168 * HOUR
      )
        return target(order, buyFee, sellFee, 10n);
      else if (firstLot) percent = age >= 18 * HOUR ? 0n : 10n;
      else if (
        isReboundPolicy(policy) &&
        age >= 24 * HOUR &&
        (settledGain * 5n < order || (guarded && settledGain * 4n < order))
      )
        percent = 3n;
      else percent = age >= (ahead ? 48 : 60) * HOUR ? 5n : 12n;
      if (
        isSuperSmartPolicy(policy) &&
        !firstLot &&
        saleTrend === true &&
        age >= 12 * HOUR &&
        settledGain >= 0n &&
        settledGain * 100n < order * 30n &&
        percent > 5n
      )
        percent = 5n;
      // Take a half-percent recovery after all costs on a lightly backed
      // repeat after one day. Never raise a lower settlement target.
      if (
        usesReboundRules(policy) &&
        maximum !== undefined &&
        remainingMs !== undefined &&
        percent > 0n &&
        adaptiveRepeats(policy, maximum, buyFee + sellFee)
      ) {
        const initial = left + age;
        const base = superSmartBase(maximum);
        if (
          usesRecoveryRules(policy) &&
          firstLot &&
          order === recoveryOpening(base, policy) &&
          initial > 96 * HOUR &&
          initial <= 120 * HOUR &&
          age >= HOUR &&
          age <= 6 * HOUR
        )
          return target(order, buyFee, sellFee, 0n) + (order + 399n) / 400n;
        const repeat =
          !firstLot &&
          order === base &&
          settledGain > 0n &&
          settledGain * 10n < order &&
          initial > 72 * HOUR &&
          initial <= 96 * HOUR &&
          age >= 24 * HOUR;
        if (repeat) {
          const gain = (order + 199n) / 200n;
          // Count only banked net profit, never the value of unsold inventory.
          // The current sale must still pay for the order and both fees.
          const credit = usesCreditRules(policy) ? (settledGain < gain ? settledGain : gain) : 0n;
          return target(order, buyFee, sellFee, 0n) + gain - credit;
        }
        // Avoid a cliff at the final twelve-hour boundary. Apply the existing
        // 2.5% recovery target to a lightly backed late lot after 18 hours.
        if (
          usesCreditRules(policy) &&
          !firstLot &&
          (order === base || isSmallRepeat(policy, order, base, settledGain)) &&
          settledGain >= 0n &&
          settledGain * 10n < order &&
          initial <= 48 * HOUR &&
          age >= 18 * HOUR &&
          left <= 24 * HOUR &&
          percent >= 3n
        )
          return target(order, buyFee, sellFee, 0n) + (order + 39n) / 40n;
      }
      // On a lightly funded base repeat take a recovery before expiry can force a loss.
      // Never raise a lower target already available to an older or better-supported position.
      if (
        usesTimingRules(policy) &&
        !firstLot &&
        maximum !== undefined &&
        order === superSmartBase(maximum) &&
        settledGain >= 0n &&
        10n * settledGain < 3n * order &&
        age >= 12 * HOUR
      ) {
        if (percent > 9n) percent = 9n;
        if (
          percent >= 3n &&
          remainingMs !== undefined &&
          10n * settledGain < order &&
          age >= 18 * HOUR &&
          age < 24 * HOUR &&
          left + age > 96 * HOUR &&
          left + age <= 168 * HOUR
        )
          return target(order, buyFee, sellFee, 0n) + (order + 39n) / 40n;
      }
      // A base repeat with settled gains and a recovery trend can release
      // funds at 3% after a day if it began with at most four days to sell.
      if (
        usesPulseRules(policy) &&
        !firstLot &&
        maximum !== undefined &&
        order === superSmartBase(maximum) &&
        adaptiveRepeats(policy, maximum, buyFee + sellFee) &&
        saleTrend === true &&
        age >= 24 * HOUR &&
        left <= 96 * HOUR - age &&
        settledGain * 100n >= 35n * order &&
        settledGain * 2n < order &&
        percent > 3n
      )
        percent = 3n;
      // Costlier supported repeats opened with over five days can take 3% after two days.
      if (
        usesCurveRules(policy) &&
        !firstLot &&
        maximum !== undefined &&
        guarded &&
        !adaptiveRepeats(policy, maximum, buyFee + sellFee) &&
        (order === superSmartBase(maximum) || (usesOrbitRules(policy) && order > superSmartBase(maximum))) &&
        2n * settledGain >= order &&
        age >= 48 * HOUR &&
        remainingMs !== undefined &&
        left > 120 * HOUR - age &&
        percent > 3n
      )
        percent = 3n;
      // A small pullback purchase may lock in a short-lived 2% net rebound.
      if (
        usesOrbitRules(policy) &&
        firstLot &&
        maximum !== undefined &&
        remainingMs !== undefined &&
        order === (7n * superSmartBase(maximum)) / 8n &&
        adaptiveRepeats(policy, maximum, buyFee + sellFee) &&
        age >= HOUR &&
        age < 18 * HOUR &&
        left > 144 * HOUR - age &&
        percent > 2n
      )
        percent = 2n;
      // A small opening already spends over 12% on the two network fees.
      // Accept a shorter recovery rather than wait through a second reversal.
      if (
        percent > 4n &&
        usesResilientRules(policy) &&
        firstLot &&
        age >= 6 * HOUR &&
        age < 18 * HOUR &&
        100n * (buyFee + sellFee) > 12n * order
      )
        percent = 4n;
      // Only enlarged repeats can take the shorter profit target. Earlier break-even
      // and settlement decisions above still take precedence.
      if (
        isDynamicPolicy(policy) &&
        !firstLot &&
        maximum !== undefined &&
        order > superSmartBase(maximum) &&
        order <= maximum &&
        settledGain * 4n >= order
      ) {
        const adaptive = adaptiveRepeats(policy, maximum, buyFee + sellFee);
        if (adaptive && left <= 96 * HOUR && settledGain * 2n >= order) return target(order, buyFee, sellFee, 0n);
        // Take a brief rebound on a moderately funded repeat as the final four days approach.
        // Extend this to better-funded lots only at maximum exposure.
        if (
          usesStagedExits(policy) &&
          adaptive &&
          left > 96 * HOUR &&
          left <= 120 * HOUR &&
          age <= 6 * HOUR &&
          (5n * settledGain >= 3n * order ||
            (usesLiquidityRules(policy) && order === maximum && 2n * settledGain >= order)) &&
          (3n * settledGain < 2n * order ||
            (usesDepthExits(policy) && order === maximum && 4n * settledGain < 3n * order))
        )
          return target(order, buyFee, sellFee, 1n);
        if (age >= 12 * HOUR && age <= 24 * HOUR) {
          if (adaptive) return target(order, buyFee, sellFee, 0n) + (order * 3n + 199n) / 200n;
          percent = 2n;
        }
        if (adaptive && age >= 48 * HOUR && settledGain * 5n >= order * 2n && percent > 5n) percent = 5n;
      }
    } else if (isReservePolicy(policy)) {
      // A small positive hurdle near expiry can strand a lot even when the quote recovers every fee.
      if ((firstLot && age >= 96 * HOUR) || (remainingMs !== undefined && remainingMs <= 36 * HOUR))
        return target(order, buyFee, sellFee, 0n);
      if (!firstLot) percent = age >= 60 * HOUR ? 5n : 12n;
    } else if (age >= 60 * HOUR) percent = 5n;
  }
  return target(order, buyFee, sellFee, percent);
}
