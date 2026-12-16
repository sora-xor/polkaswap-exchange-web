import BigNumber from 'bignumber.js';

import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { FPNumber } from '@/lib/substrate/math';

/** Trailing quartiles and limits in the original units, before any display-rate conversion. */
export type FencePoint = {
  q1: FPNumber;
  median: FPNumber;
  q3: FPNumber;
  lower: FPNumber;
  upper: FPNumber;
  side: 'high' | 'low' | null;
  /** Only available for modified z-scores. MAD is in original units, score is dimensionless. */
  mad?: FPNumber;
  score?: FPNumber;
};

type Method = 1.5 | 3 | 'mad';
const scale = new BigNumber('0.67448975');
const threshold = new BigNumber('3.5');
const Decimal = BigNumber.clone({ DECIMAL_PLACES: 160, ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN });

/** Find the first equal or greater amount, so insertion and eviction preserve the other copies of a tie. */
function lowerBound(sorted: BigNumber[], value: BigNumber): number {
  let left = 0;
  let right = sorted.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (sorted[mid].lt(value)) left = mid + 1;
    else right = mid;
  }
  return left;
}

/** Type 7 interpolates at (n − 1) p. All quartile weights have exact terminating decimals. */
function quartile(sorted: BigNumber[], quarter: 1 | 2 | 3): BigNumber {
  const rank = (sorted.length - 1) * quarter;
  const index = Math.floor(rank / 4);
  const lower = sorted[index];
  const remainder = rank % 4;
  if (!remainder || lower.eq(sorted[index + 1])) return lower;
  const weight = ['0', '0.25', '0.5', '0.75'][remainder];
  return lower.plus(sorted[index + 1].minus(lower).times(weight));
}

/** Interpolation and fence distances can describe fractions of one transferable unit. */
function estimate(amount: BigNumber): FPNumber {
  return new FPNumber(amount, Math.max(FPNumber.DEFAULT_PRECISION, amount.decimalPlaces() ?? 0));
}

/** Remove the farthest endpoint at each step to reach the middle deviation(s) without sorting again. */
function medianDeviation(sorted: BigNumber[], median: BigNumber): BigNumber {
  let left = 0;
  let right = sorted.length - 1;
  let below = median.minus(sorted[left]);
  let above = sorted[right].minus(median);
  let last = below;
  for (let remaining = Math.floor(sorted.length / 2); remaining > 0; remaining--) {
    if (below.gte(above)) {
      last = below;
      below = median.minus(sorted[++left]);
    } else {
      last = above;
      above = sorted[--right].minus(median);
    }
  }
  const middle = below.gte(above) ? below : above;
  return sorted.length % 2 ? middle : last.plus(middle).times('0.5');
}

/** Preserve tiny ratios without changing the application's decimal settings. */
function ratio(numerator: BigNumber, denominator: BigNumber): BigNumber {
  if (numerator.isZero()) return numerator;
  const shift = Math.max(0, denominator.e! - numerator.e!);
  return new BigNumber(new Decimal(numerator).shiftedBy(shift).div(denominator).shiftedBy(-shift));
}

/** Compare by exact products. Rounding a displayed score or limit cannot change a flag. */
function classify(sorted: BigNumber[], current: BigNumber, method: Method): FencePoint | null {
  const median = quartile(sorted, 2);
  const q1 = quartile(sorted, 1);
  const q3 = quartile(sorted, 3);
  const levels = { q1: estimate(q1), median: estimate(median), q3: estimate(q3) };
  if (method === 'mad') {
    const mad = medianDeviation(sorted, median);
    if (mad.isZero()) return null;
    const scaled = current.minus(median).times(scale);
    const limit = mad.times(threshold);
    const distance = ratio(limit, scale);
    return {
      ...levels,
      mad: estimate(mad),
      score: estimate(ratio(scaled, mad)),
      lower: estimate(median.minus(distance)),
      upper: estimate(median.plus(distance)),
      side: scaled.abs().lte(limit) ? null : scaled.isNegative() ? 'low' : 'high',
    };
  }
  const distance = q3.minus(q1).times(method);
  const lower = q1.minus(distance);
  const upper = q3.plus(distance);
  return {
    ...levels,
    lower: estimate(lower),
    upper: estimate(upper),
    side: current.lt(lower) ? 'low' : current.gt(upper) ? 'high' : null,
  };
}

/**
 * Compare each closed UTC reading with the preceding 3–90 consecutive readings.
 * Use a Tukey multiplier for IQR fences or 'mad' for |modified z-score| > 3.5.
 * A zero IQR gives equal fences. A zero MAD makes the score undefined.
 * Nulls preserve input indices through warm-up, gaps and unavailable scores.
 */
export function outlierFences(series: ClosedSeries, size: number, method: Method): (FencePoint | null)[] {
  const { first, step, slots, samples } = series;
  const result: (FencePoint | null)[] = Array(samples.length).fill(null);
  if (
    !Number.isInteger(size) ||
    size < 3 ||
    size > 90 ||
    size >= samples.length ||
    (method !== 1.5 && method !== 3 && method !== 'mad') ||
    !Number.isSafeInteger(step) ||
    step <= 0 ||
    !Number.isSafeInteger(first) ||
    first < 0 ||
    first % step !== 0 ||
    !Number.isSafeInteger(slots) ||
    slots <= size
  )
    return result;

  // Reject every copy of an ambiguous timestamp, even if its other copy occurs later in the input.
  const counts = new Map<number, number>();
  for (const { timestamp } of samples) counts.set(timestamp, (counts.get(timestamp) ?? 0) + 1);

  const sorted: BigNumber[] = [];
  for (const [i, { timestamp, value }] of samples.entries()) {
    if (
      !Number.isSafeInteger(timestamp) ||
      timestamp < first ||
      timestamp > 8_640_000_000_000_000 ||
      timestamp % step !== 0 ||
      (timestamp - first) / step >= slots ||
      counts.get(timestamp) !== 1 ||
      !value?.isFinity() ||
      value.isLtZero()
    ) {
      sorted.length = 0;
      continue;
    }
    if (i && timestamp - samples[i - 1].timestamp !== step) sorted.length = 0;
    const current = value.value;
    if (sorted.length === size) {
      result[i] = classify(sorted, current, method);
      // A full window guarantees that the preceding size samples are consecutive and valid.
      sorted.splice(lowerBound(sorted, samples[i - size].value.value), 1);
    }
    sorted.splice(lowerBound(sorted, current), 0, current);
  }
  return result;
}
