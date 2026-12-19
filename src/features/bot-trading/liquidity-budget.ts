/** Smart v15. Amounts are integer base units. Time windows use completed observations only. */
import { usesFineGrid, usesImpactBudget } from './drawdown-budget';
import { usesLiquidityBudget } from './impact-budget';
import type { QuoteReference } from './quote-target';

const HOUR = 3_600_000;

/** These versions support partial sales, range expansion and profit-backed repeat sizing. */
export function usesAdaptiveRules(
  policy?: string
): policy is
  | 'smart-v14'
  | 'smart-v15'
  | 'smart-v16'
  | 'smart-v17'
  | 'smart-v18'
  | 'smart-v19'
  | 'smart-v20'
  | 'smart-v21'
  | 'smart-v22' {
  return policy === 'smart-v14' || usesLiquidityBudget(policy);
}

/**
 * Retain the eligible step on a pullback if gains cover the fixed fees
 * and 20% to under 25% of principal. The two-quartile veto for repeats
 * below 25% still applies to the actual order at admission.
 */
export function backedPullback(reference: QuoteReference, order: bigint, fees: bigint, gain: bigint): boolean {
  const support = reference.smart?.support;
  const regime = reference.regime;
  return (
    !!support &&
    !!regime &&
    order > 0n &&
    fees >= 0n &&
    gain >= fees &&
    5n * gain >= order &&
    4n * gain < order &&
    regime.trendBps < 0n &&
    regime.tailBps >= 0n &&
    regime.tailBps <= 1000n &&
    support.close > 0n &&
    4n * support.sustained.day >= 5n * support.close
  );
}

/** Keep the longer profit target away from expiry and expensive first lots. */
export function liquiditySalePercent(
  age: number,
  left: number | undefined,
  opening: boolean,
  steady: boolean,
  order: bigint,
  fees: bigint,
  gain: bigint,
  policy?: string
): bigint | undefined {
  if (left === undefined || !Number.isSafeInteger(left) || left <= 6 * HOUR || !Number.isSafeInteger(age) || age < 0)
    return;
  if (
    usesImpactBudget(policy) &&
    !opening &&
    age >= 24 * HOUR &&
    age < 48 * HOUR &&
    left > 36 * HOUR &&
    10n * gain < order
  )
    return 4n;
  if (!opening && age >= 12 * HOUR && left <= 24 * HOUR && 4n * gain < order) return 0n;
  // Give fee-heavy openings time to rebound, then narrow the net premium
  // before the exit window closes. Both network fees are still charged.
  if ((policy === 'smart-v17' || usesFineGrid(policy)) && opening && left > 36 * HOUR && 100n * fees >= 18n * order) {
    if (age < 9 * HOUR) return 35n;
    if (age >= 12 * HOUR && age < 18 * HOUR) return 2n;
  }
  if (steady || left <= 36 * HOUR) return;
  if (!opening && age < 12 * HOUR) return 35n;
  if (opening && age < 24 * HOUR && left < 240 * HOUR && 100n * fees < 18n * order) return 35n;
}

/**
 * Freeze the last 48 closes and the range of the last 12 at the signal.
 * Relative levels avoid normalizing the price to a floating point value.
 */
export function pullbackRange(prices: readonly bigint[]) {
  if (prices.length < 48) throw new Error('bots.errors.history');
  let high = prices.at(-1)!;
  let low = high;
  let recentHigh = high;
  let recentLow = low;
  for (let i = prices.length - 1; i >= prices.length - 48; i--) {
    const price = prices[i];
    if (price <= 0n) throw new Error('bots.errors.history');
    if (price > high) high = price;
    if (price < low) low = price;
    if (i === prices.length - 12) {
      recentHigh = high;
      recentLow = low;
    }
  }
  return { high, low, quiet: recentHigh * 100n <= 103n * recentLow };
}
