/** Smart v14. Prices are integer quotes at 36 decimals. All debits are XOR base units. */
const HOUR = 3_600_000;
const STEPS = 80n;

/**
 * Project a second move of the same log amplitude from the two-day low.
 * Use only the completed window and round the recovery price down.
 * The calling bid also requires a quiet downside tail and time to exit.
 */
export function rangeExpansion(prices: readonly bigint[]): bigint | undefined {
  if (prices.length < 48) return;
  const low = prices[prices.length - 1];
  if (low <= 0n) return;
  let high = low;
  for (let index = prices.length - 48; index < prices.length; index++) {
    const price = prices[index];
    if (price < low) return;
    if (price > high) high = price;
  }
  if (high === low) return;
  return (high * high) / low;
}

/**
 * If a repeat can cover the entire 25% expiry allowance from realized gains,
 * prefer that step to a larger, less protected principal. If no economic
 * step fits, leave the ordinary two-quartile recovery check in force.
 */
export function fundedRepeat(best: bigint, base: bigint, fees: bigint, gain: bigint, tailBps: bigint): bigint {
  if (best <= 0n || base <= 0n || fees < 0n || gain <= 0n || tailBps < 0n || tailBps > 1000n || 4n * gain >= best)
    return best;
  const step = (4n * gain * STEPS) / base;
  const funded = (step * base) / STEPS;
  return step >= STEPS / 2n && funded >= fees * 5n ? funded : best;
}

/** Whole-lot targets outside the final settlement window. Undefined retains the prior target. */
export function adaptiveSalePercent(
  age: number,
  remaining: number | undefined,
  opening: boolean,
  steady: boolean,
  order: bigint,
  gain: bigint
): bigint | undefined {
  if (
    remaining === undefined ||
    !Number.isSafeInteger(remaining) ||
    !Number.isSafeInteger(age) ||
    age < 0 ||
    remaining <= 6 * HOUR
  )
    return;
  if (!steady && remaining > 36 * HOUR && (age < 6 * HOUR || (remaining <= 240 * HOUR && age < 9 * HOUR))) return 35n;
  if (opening && age >= 6 * HOUR && age < 18 * HOUR) return 3n;
  if (!opening && remaining > 72 * HOUR && age >= 24 * HOUR && age < 48 * HOUR && 4n * gain < order) return 5n;
}

/**
 * For large two-hour losses aim at one quarter of the 5% sale ceiling
 * on entry. Invert the XYK impact odds at the quoted maximum. Keep at
 * least the smallest economic step, never exceed the hard risk budget.
 */
export function liquidOpening(
  best: bigint,
  base: bigint,
  maximum: bigint,
  fees: bigint,
  impact: bigint,
  tailBps: bigint,
  trendBps?: bigint
): bigint {
  if (best <= 0n || base <= 0n || maximum < base || fees < 0n || impact <= 0n || impact >= 10000n || tailBps < 0n)
    return 0n;
  if (tailBps < 1100n) return best;
  // V16 gives a steep decline more room to amortize fixed fees.
  // The full cash, crowd and shock constraints still bind at best.
  const desired = trendBps !== undefined && trendBps <= -1500n ? 175n : 125n;
  const capacity = (maximum * (10000n - impact) * desired) / (impact * (10000n - desired));
  const step = (capacity * STEPS) / base;
  const economic = (5n * fees * STEPS + base - 1n) / base;
  const minStep = economic > STEPS / 2n ? economic : STEPS / 2n;
  const reduced = ((step > minStep ? step : minStep) * base) / STEPS;
  return reduced < best ? reduced : best;
}
