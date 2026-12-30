/** Versioned integer order sizing for Smart. */

import type { QuoteReference } from './quote-target';

/** Use at least 1/1600 precision on regular orders and the opening day's whole-sale signal. */
export function usesWideRange(policy?: string): policy is 'smart-v21' | 'smart-v22' {
  return policy === 'smart-v21' || policy === 'smart-v22';
}

/** Keep v20's range, fee and exit rules on subsequent approvals. */
export function usesReboundRoom(policy?: string): policy is 'smart-v20' | 'smart-v21' | 'smart-v22' {
  return policy === 'smart-v20' || usesWideRange(policy);
}

/** Preserve the tightened recovery and sale rules on subsequent approvals. */
export function usesTightRecovery(policy?: string): policy is 'smart-v19' | 'smart-v20' | 'smart-v21' | 'smart-v22' {
  return policy === 'smart-v19' || usesReboundRoom(policy);
}

/** Fine-grid approvals with gain-backed repeats and capacity-aware exits. */
export function usesFineGrid(
  policy?: string
): policy is 'smart-v18' | 'smart-v19' | 'smart-v20' | 'smart-v21' | 'smart-v22' {
  return policy === 'smart-v18' || usesTightRecovery(policy);
}

/** Keep the v16 recovery gates and partial sales for subsequent reviews. */
export function usesImpactBudget(
  policy?: string
): policy is 'smart-v16' | 'smart-v17' | 'smart-v18' | 'smart-v19' | 'smart-v20' | 'smart-v21' | 'smart-v22' {
  return policy === 'smart-v16' || policy === 'smart-v17' || usesFineGrid(policy);
}

/** Restore on the finest approved grid even if the market regime has changed. */
export function orderSteps(policy?: string): bigint {
  if (policy === 'smart-v22') return 25600n;
  if (policy === 'smart-v21') return 1600n;
  return usesFineGrid(policy) ? 800n : policy === 'smart-v17' ? 160n : 80n;
}

const HOUR = 3_600_000;

/**
 * Repeats have to exit in one sale. Under severe two-hour downside use only
 * whole legacy steps, so binary search cannot add the marginal half step.
 * Retain v17 opening precision for thin or volatile pools.
 */
export function searchSteps(policy: string | undefined, opening: boolean, tailBps: bigint, thin = false): bigint {
  if (usesFineGrid(policy) && opening && (thin || tailBps >= 1600n)) return 160n;
  return !opening && tailBps >= 1600n ? 80n : orderSteps(policy);
}

/**
 * Require a two-day low and time for recovery before using the weekly high.
 * Charge at least the expected delay or half the measured downside. The
 * caller still prices the actual lot and both fees and checks live impact.
 */
export function lowRecoveryShock(
  remainingMs: number,
  impact: bigint,
  limit: bigint,
  tail: bigint,
  delay: bigint
): bigint | undefined {
  if (
    !Number.isSafeInteger(remainingMs) ||
    remainingMs <= 96 * HOUR ||
    impact <= 0n ||
    impact >= 10000n ||
    limit <= 0n ||
    limit > 500n ||
    tail < 0n ||
    tail >= 10000n ||
    delay < 0n ||
    delay >= 10000n
  )
    return;
  const thin = impact > limit && tail <= 1000n;
  const short = impact >= 400n && remainingMs <= 144 * HOUR;
  if (!thin && !short) return;
  const halfTail = (tail + 1n) / 2n;
  return delay > halfTail ? delay : halfTail;
}

/**
 * A repeat can retain its full eligible size if prior gains cover both fixed
 * fees and the tighter settlement allowance. Demand a sustained rebound
 * estimate independently from the weekly high used to price the bid.
 */
export function coveredPullback(reference: QuoteReference, order: bigint, fees: bigint, gain: bigint): boolean {
  const { budget, regime } = reference;
  const support = reference.smart?.support;
  return (
    usesFineGrid(reference.momentum?.rebound) &&
    !!support &&
    !!budget &&
    !!regime &&
    order > 0n &&
    fees >= 0n &&
    gain >= fees &&
    5n * gain >= order &&
    4n * gain < order &&
    budget.impactBps > 0n &&
    budget.impactBps <= 250n &&
    regime.tailBps >= 0n &&
    regime.tailBps <= 1000n &&
    regime.trendBps < 0n &&
    support.close > 0n &&
    (100n * support.sustained.day >= 115n * support.close ||
      // When the daily high has receded, a second sustained level must
      // still be strong. The live bid separately discounts both quartiles.
      (usesTightRecovery(reference.momentum.rebound) &&
        regime.delayBps >= 0n &&
        regime.delayBps <= 150n &&
        regime.tailBps >= 500n &&
        support.sustained.day >= support.close &&
        100n * support.sustained.second >= 120n * support.close))
  );
}

/**
 * An opening near a low in a thin market must withstand the entire downside.
 * For an exact low in quieter trading, project the two-day range from the
 * weekly high only if both peaks agree within 5%. Round the price down.
 */
export function openingRecovery(reference: QuoteReference, left: number) {
  const support = reference.smart?.support;
  const range = support?.pullback;
  const high = reference.momentum?.recovery?.high;
  const { budget, regime } = reference;
  if (
    !usesFineGrid(reference.momentum?.rebound) ||
    !support ||
    !range ||
    !high ||
    !regime ||
    !budget ||
    !Number.isSafeInteger(left) ||
    left <= 120 * HOUR ||
    range.low <= 0n ||
    support.close < range.low ||
    regime.tailBps < 0n ||
    regime.delayBps < 0n ||
    high < support.close
  )
    return;
  if (
    left > 144 * HOUR &&
    support.events?.falling === false &&
    budget.impactBps > budget.limitBps &&
    regime.tailBps <= 1000n &&
    100n * support.close <= 105n * range.low
  )
    return { price: high, shock: regime.tailBps > regime.delayBps ? regime.tailBps : regime.delayBps };
  if (
    support.events &&
    support.close === range.low &&
    support.expansion &&
    regime.tailBps <= 500n &&
    100n * range.high >= 110n * support.close &&
    high > range.high &&
    100n * high <= 105n * range.high
  )
    return { price: (high * range.high) / support.close, shock: regime.delayBps };
}
