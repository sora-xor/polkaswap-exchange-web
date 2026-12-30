import BigNumber from 'bignumber.js';

import { FPNumber } from '@/lib/substrate/math';

type SeriesPoint = { timestamp: number; value: FPNumber | null };

/** Statistics on the observed levels. Indices always refer to the original chronological chart. */
export type SeriesStatistics = {
  count: number;
  min: FPNumber;
  max: FPNumber;
  mean: FPNumber;
  median: FPNumber;
  p90: FPNumber;
  deviation: FPNumber;
  variation: FPNumber | null;
  /** Compute and cache the standardized level on first inspection of a chart index. */
  zScore(index: number): FPNumber | null;
  bins: { lower: FPNumber; upper: FPNumber; indices: number[] }[];
  binByIndex: (number | null)[];
};

// A one-codec-unit difference against a large balance can yield an extremely small
// relative deviation. Keep extra places local to statistical divisions and square roots.
const Decimal = BigNumber.clone({ DECIMAL_PLACES: 160, ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN });

/** Display-only estimates can include fractions of a token's smallest transferable unit. */
function statistic(value: BigNumber): FPNumber {
  return new FPNumber(new BigNumber(value), Math.max(FPNumber.DEFAULT_PRECISION, value.decimalPlaces() ?? 0));
}

/** Timestamps must represent a nonnegative whole millisecond within the JavaScript Date range. */
function validTimestamp(timestamp: number): boolean {
  return Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp <= 8_640_000_000_000_000;
}

/**
 * Average the latest five consecutive UTC buckets, including the current observation.
 * Bucket IDs allow a clipped first interval. Missing or repeated buckets restart the window.
 */
export function fivePointAverage(points: readonly SeriesPoint[], stepMs: number): (FPNumber | null)[] {
  if (!Number.isSafeInteger(stepMs) || stepMs <= 0) return points.map(() => null);

  let consecutive = 0;
  let total = new Decimal(0);
  let previousBucket = -1;
  return points.map(({ timestamp, value }, index) => {
    if (!validTimestamp(timestamp) || !value?.isFinity() || value.isLtZero()) {
      consecutive = 0;
      return null;
    }
    const bucket = Math.floor(timestamp / stepMs);
    if (bucket !== previousBucket + 1) consecutive = 0;
    previousBucket = bucket;
    total = consecutive ? total.plus(value.value) : new Decimal(value.value);
    consecutive++;
    if (consecutive < 5) return null;
    // A sixth consecutive reading guarantees the outgoing point is present.
    if (consecutive > 5) total = total.minus(points[index - 5].value!.value);
    return statistic(total.div(5));
  });
}

/** Interpolate at (n − 1) p. Integer tenths keep the rank and weight exact for P50 and P90. */
function quantile(sorted: BigNumber[], tenths: 5 | 9): FPNumber {
  const rank = (sorted.length - 1) * tenths;
  const index = Math.floor(rank / 10);
  const lower = sorted[index];
  const upper = sorted[index + 1] ?? lower;
  return statistic(
    lower.plus(
      upper
        .minus(lower)
        .times(rank % 10)
        .div(10)
    )
  );
}

/**
 * Summarize the available snapshots with equal weight. Nulls are gaps, never zeroes.
 * Standard deviation uses the population denominator n. The coefficient of variation
 * is expressed in percent and is undefined at zero mean, as are z-scores at zero spread.
 */
export function summarizeSeries(points: readonly SeriesPoint[]): SeriesStatistics | null {
  const amounts: (BigNumber | null)[] = Array(points.length).fill(null);
  const sorted: BigNumber[] = [];
  let previous = -1;
  let total = new Decimal(0);
  let squares = new Decimal(0);
  for (const [index, { timestamp, value }] of points.entries()) {
    if (!validTimestamp(timestamp) || timestamp <= previous) return null;
    previous = timestamp;
    if (value === null) continue;
    if (!value.isFinity() || value.isLtZero()) return null;
    const amount = new Decimal(value.value);
    amounts[index] = amount;
    sorted.push(amount);
    total = total.plus(amount);
    squares = squares.plus(amount.times(amount));
  }
  const count = sorted.length;
  if (count < 2) return null;

  // (nσ)² = n Σx² − (Σx)². All products and sums are exact up to the square root,
  // so even tiny differences at a large baseline survive without rounding the mean.
  const scaledDeviation = squares.times(count).minus(total.times(total)).sqrt();
  if (!scaledDeviation.isFinite()) return null;
  sorted.sort((a, b) => a.comparedTo(b) ?? 0);
  const min = sorted[0];
  const max = sorted[count - 1];
  const range = max.minus(min);
  const binCount = range.isZero() ? 1 : Math.min(20, Math.max(8, Math.ceil(2 * Math.sqrt(count))));
  const edges = Array.from({ length: binCount + 1 }, (_, i) => statistic(min.plus(range.times(i).div(binCount))));
  const bins = edges.slice(1).map((upper, i) => ({ lower: edges[i], upper, indices: [] as number[] }));
  const binByIndex: (number | null)[] = Array(points.length).fill(null);
  // Compare scaled amounts with exact edges, avoiding a division per point and
  // any rounding near recurring decimal boundaries. The maximum stays in the last bin.
  const scaledMin = min.times(binCount);
  const thresholds = bins.map((_, i) => scaledMin.plus(range.times(i)));
  for (const [index, amount] of amounts.entries()) {
    if (amount === null) continue;
    const scaled = amount.times(binCount);
    let bin = 0;
    let end = binCount;
    while (end - bin > 1) {
      const middle = Math.floor((bin + end) / 2);
      if (scaled.lt(thresholds[middle])) end = middle;
      else bin = middle;
    }
    bins[bin].indices.push(index);
    binByIndex[index] = bin;
  }

  const scores: FPNumber[] = [];
  return {
    count,
    min: edges[0],
    max: edges[binCount],
    mean: statistic(total.div(count)),
    median: quantile(sorted, 5),
    p90: quantile(sorted, 9),
    deviation: statistic(scaledDeviation.div(count)),
    variation: total.isZero() ? null : statistic(scaledDeviation.times(100).div(total)),
    zScore(index) {
      const amount = amounts[index];
      if (!amount || scaledDeviation.isZero()) return null;
      scores[index] ??= statistic(amount.times(count).minus(total).div(scaledDeviation));
      return scores[index];
    },
    bins,
    binByIndex,
  };
}
