/** Versioned rules for fee-aware XOR sizing. All amounts use integer base units. */
import { usesImpactBudget } from './drawdown-budget';

/** Preserve earlier grants while sharing the v15 pullback and exit rules. */
export function usesLiquidityBudget(
  policy?: string
): policy is
  'smart-v15' | 'smart-v16' | 'smart-v17' | 'smart-v18' | 'smart-v19' | 'smart-v20' | 'smart-v21' | 'smart-v22' {
  return policy === 'smart-v15' || usesImpactBudget(policy);
}

const HOUR = 3_600_000;

/**
 * Freeze the weekly low and the price twelve hours ago at the signal.
 * A partial week cannot supply either alternative opening reference.
 */
export function recoveryContext(prices: readonly bigint[]) {
  if (prices.length < 168) return;
  let low = prices[prices.length - 1];
  for (let i = prices.length - 168; i < prices.length; i++) {
    if (prices[i] <= 0n) throw new Error('bots.errors.history');
    if (prices[i] < low) low = prices[i];
  }
  return { low, prior: prices[prices.length - 13] };
}

/**
 * Only consider a first order within 1% of the two-day low. Allow a
 * longer recovery after a large rebound and quiet downside. With four to
 * six days left, require a nearer peak and a smaller half-day decline.
 * The caller prices both fees, impact, costs and delay at this level.
 */
export function impactRecovery(
  context: ReturnType<typeof recoveryContext>,
  range: { high: bigint; low: bigint } | undefined,
  close: bigint,
  weeklyHigh: bigint,
  sustainedDay: bigint,
  tailBps: bigint,
  remainingMs: number
): bigint | undefined {
  if (
    !context ||
    !range ||
    close <= 0n ||
    range.low <= 0n ||
    close * 100n > 101n * range.low ||
    tailBps < 0n ||
    !Number.isSafeInteger(remainingMs) ||
    remainingMs <= 96 * HOUR
  )
    return;
  if (remainingMs > 144 * HOUR) {
    if (tailBps <= 500n && context.low * 10n <= 7n * close && weeklyHigh * 5n >= 6n * close) return weeklyHigh;
    return;
  }
  if (
    tailBps > 1000n &&
    tailBps <= 1500n &&
    context.prior * 100n <= close * 115n &&
    sustainedDay * 4n >= close * 5n &&
    range.high * 10n >= close * 13n
  )
    return range.high;
}
