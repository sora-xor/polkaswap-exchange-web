import BigNumber from 'bignumber.js';

import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { integerRoot } from '@/components/shared/Chart/rollingCorrelation';
import { FPNumber } from '@/lib/substrate/math';

/** Signed one-step change and trailing population deviation, both in original units or percent. */
export type VolatilityPoint = { change: FPNumber | null; sigma: FPNumber | null };

/** Both measures use a 0–100 scale, with null reserved for unavailable ratios. */
export type RankedVolatilityPoint = VolatilityPoint & {
  /** Midrank percentile among the defined deviations for this window size. */
  percentile: FPNumber | null;
  /** Share of squared changes from strictly negative moves in this window. */
  downside: FPNumber | null;
};

const precision = 160;
const halfPercentScale = 50n * 10n ** BigInt(precision);

/** Retain sub-unit estimates without altering global decimal or token precision. */
function estimate(units: bigint, places: number): FPNumber {
  const value = new BigNumber(units.toString()).shiftedBy(-places);
  return new FPNumber(value, Math.max(FPNumber.DEFAULT_PRECISION, value.decimalPlaces() ?? 0));
}

/** Round an integer floor to nearest, breaking exact midpoint ties toward the even result. */
function nearest(floor: bigint, midpointDifference: bigint): bigint {
  return midpointDifference > 0n || (midpointDifference === 0n && floor % 2n === 1n) ? floor + 1n : floor;
}

/** Divide a signed numerator by a positive denominator at the chosen decimal scale. */
function scaledRatio(value: bigint, denominator: bigint, scale: bigint): bigint {
  const numerator = (value < 0n ? -value : value) * scale;
  const rounded = nearest(numerator / denominator, 2n * (numerator % denominator) - denominator);
  return value < 0n ? -rounded : rounded;
}

/** The exact centered sum gives σ = √(n Σd² − (Σd)²) / n. Compare squared midpoints before rounding. */
function deviation(radicand: bigint, n: bigint): bigint {
  const floor = integerRoot(radicand) / n;
  const midpoint = (2n * floor + 1n) * n;
  return nearest(floor, 4n * radicand - midpoint * midpoint);
}

/** Invalid and out-of-range slots cannot form either endpoint of a change. */
function validSample({ first, step, slots, samples }: ClosedSeries, index: number): boolean {
  const { timestamp, value } = samples[index];
  return (
    Number.isSafeInteger(timestamp) &&
    timestamp >= first &&
    timestamp <= 8_640_000_000_000_000 &&
    timestamp % step === 0 &&
    (timestamp - first) / step < slots &&
    value?.isFinity() &&
    !value.isLtZero()
  );
}

/** Supported widths for a trailing population deviation. */
function validSize(size: number): boolean {
  return Number.isInteger(size) && size >= 3 && size <= 90;
}

/** Share each signed change and its exact cumulative moments across all requested windows. */
function calculate<T extends VolatilityPoint>(
  series: ClosedSeries,
  sizes: readonly number[],
  relative: boolean,
  makePoint: (change: FPNumber | null, sigma: FPNumber | null, negative: bigint, total: bigint, centered?: bigint) => T
) {
  const windows = sizes.map((size) => ({
    size,
    n: validSize(size) ? BigInt(size) : 0n,
    points: [] as T[],
  }));
  const result = new Map(windows.map(({ size, points }) => [size, points]));
  if (!windows.length) return result;
  const { first, step, slots, samples } = series;
  if (
    !Number.isSafeInteger(step) ||
    step <= 0 ||
    !Number.isSafeInteger(first) ||
    first < 0 ||
    first % step !== 0 ||
    !Number.isSafeInteger(slots) ||
    slots < 1
  ) {
    for (const { points } of windows) {
      for (let i = 0; i < samples.length; i++) points.push(makePoint(null, null, 0n, 0n));
    }
    return result;
  }

  let decimals = 0;
  let digits = 0;
  const counts = new Map<number, number>();
  for (const { timestamp, value } of samples) {
    counts.set(timestamp, (counts.get(timestamp) ?? 0) + 1);
    if (!value?.isFinity() || value.isLtZero()) continue;
    decimals = Math.max(decimals, value.value.decimalPlaces() ?? 0);
    digits = Math.max(digits, (value.value.e ?? 0) + 1);
  }
  // Distinct percentage changes can differ by just one over the product of two
  // atomic balances. Reserve 32 more decimal places beyond that resolution.
  const places = Math.max(precision, decimals, relative ? 2 * (digits + decimals) + 32 : 0);
  const scale = relative ? 100n * 10n ** BigInt(places) : 10n ** BigInt(places - decimals);
  const sums = [0n];
  const squares = [0n];
  const negativeSquares = [0n];
  let previous: bigint | null = null;

  for (const [index, { timestamp, value }] of samples.entries()) {
    const unique = counts.get(timestamp) === 1;
    const current =
      unique && validSample(series, index) ? BigInt(value.value.toFixed(decimals).replace('.', '')) : null;
    const prior = previous;
    previous = current;
    if (
      current === null ||
      prior === null ||
      (relative && prior === 0n) ||
      timestamp - samples[index - 1].timestamp !== step
    ) {
      sums.length = squares.length = negativeSquares.length = 1;
      for (const { points } of windows) points.push(makePoint(null, null, 0n, 0n));
      continue;
    }

    const delta = current - prior;
    const units = relative ? scaledRatio(delta, prior, scale) : delta * scale;
    const change = estimate(units, places);
    const count = sums.length;
    const square = units * units;
    sums.push(sums[count - 1] + units);
    squares.push(squares[count - 1] + square);
    negativeSquares.push(negativeSquares[count - 1] + (units < 0n ? square : 0n));
    for (const { size, n, points } of windows) {
      // Subtract the prefix preceding this window, keeping every operation exact.
      const start = count - size;
      if (!n || start < 0) {
        points.push(makePoint(change, null, 0n, 0n));
        continue;
      }
      const total = squares[count] - squares[start];
      const sum = sums[count] - sums[start];
      const centered = n * total - sum * sum;
      const sigma = estimate(deviation(centered, n), places);
      points.push(makePoint(change, sigma, negativeSquares[count] - negativeSquares[start], total, centered));
    }
  }
  return result;
}

/**
 * Compute consecutive signed changes and their population volatility in one rolling pass.
 * A window of size changes takes size + 1 valid readings. Gaps and undefined percentage
 * changes break the run. Changes remain available while a window is still filling.
 */
export function changeVolatility(series: ClosedSeries, size: number, relative: boolean): VolatilityPoint[] {
  return calculate(series, [size], relative, (change, sigma) => ({ change, sigma })).get(size)!;
}

/** Keep the exact scaled n²σ² for comparisons between equal-width windows of signed unit changes. */
export function absoluteVolatilityMoments(series: ClosedSeries, size: number) {
  return calculate(series, [size], false, (change, sigma, _negative, _total, centered) => ({
    change,
    sigma,
    centered: centered ?? null,
  })).get(size)!;
}

/** Rank complete observations without reordering the chronological chart or filling gaps. */
function rankWindow(points: RankedVolatilityPoint[]): void {
  const sorted = points
    .filter((point): point is RankedVolatilityPoint & { sigma: FPNumber } => point.sigma !== null)
    .sort((a, b) => a.sigma.value.comparedTo(b.sigma.value) ?? 0);
  const total = BigInt(sorted.length);
  let start = 0;
  while (start < sorted.length) {
    let end = start + 1;
    while (end < sorted.length && sorted[start].sigma.eq(sorted[end].sigma)) end++;
    // 100 × (below + tied / 2) / total = 50 × (start + end) / total.
    const percentile = estimate(scaledRatio(BigInt(start + end), total, halfPercentScale), precision);
    while (start < end) sorted[start++].percentile = percentile;
  }
}

/** Calculate multiple 3–90 change horizons in a single pass, ranking each horizon separately. */
export function volatilityWindows(
  series: ClosedSeries,
  sizes: readonly number[],
  relative: boolean
): Map<number, RankedVolatilityPoint[]> {
  const selected = [...new Set(sizes.filter(validSize))];
  const result = calculate<RankedVolatilityPoint>(series, selected, relative, (change, sigma, negative, total) => ({
    change,
    sigma,
    percentile: null,
    downside: total === 0n ? null : estimate(scaledRatio(negative, total, 2n * halfPercentScale), precision),
  }));
  for (const points of result.values()) rankWindow(points);
  return result;
}
