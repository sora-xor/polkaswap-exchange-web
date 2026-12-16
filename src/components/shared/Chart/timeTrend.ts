import BigNumber from 'bignumber.js';

import type { MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import { FPNumber } from '@/lib/substrate/math';

/** Linear trend of one matched series against elapsed UTC intervals, before currency conversion. */
export type TimeTrend = {
  /** Change in the selected metric per hour or day, according to the series step. */
  slope: FPNumber;
  rSquared: FPNumber | null;
  rmse: FPNumber;
  min: FPNumber;
  max: FPNumber;
  /** Normalized heights in pair order, with 0 at the minimum and 1 at the maximum. */
  observed: number[];
  /** Unclipped normalized heights at the first and last observed intervals. */
  fit: [number, number];
  /** RMSE in the same normalized coordinates, zero for a flat series. */
  spread: number;
  /** Predicted level at an observed pair index, in the original units. */
  fitted(index: number): FPNumber | null;
};

// Keep roots and ratios local. No global rounding changes or token-precision truncation.
const Decimal = BigNumber.clone({ DECIMAL_PLACES: 160, ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN });

/** A fitted level or slope can contain fractions of a single codec unit. */
function estimate(value: BigNumber): FPNumber {
  return new FPNumber(new BigNumber(value), Math.max(FPNumber.DEFAULT_PRECISION, value.decimalPlaces() ?? 0));
}

/**
 * Fit ordinary least squares with an intercept over all matched readings.
 * Missing UTC slots retain their distance. Only drawing coordinates become JS numbers.
 * A flat metric has a defined horizontal fit but no variance to explain.
 */
export function analyzeTimeTrend(series: MatchedSeries, axis: 'x' | 'y'): TimeTrend | null {
  const { pairs, first, step, slots } = series;
  const n = pairs.length;
  if (
    n < 3 ||
    !Number.isSafeInteger(slots) ||
    slots < n ||
    !Number.isSafeInteger(step) ||
    step <= 0 ||
    !Number.isSafeInteger(first) ||
    first < 0
  )
    return null;

  const times: number[] = [];
  let min = pairs[0][axis];
  let max = min;
  for (const pair of pairs) {
    const value = pair[axis];
    const time = (pair.timestamp - first) / step;
    if (
      !value?.isFinity() ||
      value.isLtZero() ||
      !Number.isSafeInteger(pair.timestamp) ||
      !Number.isInteger(time) ||
      time <= (times.at(-1) ?? -1) ||
      time >= slots
    )
      return null;
    times.push(time);
    if (value.value.lt(min.value)) min = value;
    if (value.value.gt(max.value)) max = value;
  }

  const span = new Decimal(max.value).minus(min.value);
  const validIndex = (index: number) => Number.isInteger(index) && index >= 0 && index < n;
  if (span.isZero()) {
    return {
      min,
      max,
      slope: FPNumber.ZERO,
      rSquared: null,
      rmse: FPNumber.ZERO,
      observed: Array(n).fill(0.5),
      fit: [0.5, 0.5],
      spread: 0,
      fitted: (index) => (validIndex(index) ? min : null),
    };
  }

  // Shift the exact offsets to a range in [1, 10) before any division or square root.
  const exponent = span.e ?? 0;
  const range = span.shiftedBy(-exponent);
  const reciprocal = new Decimal(1).div(range).dp(24);
  const observed: number[] = [];
  let sumT = new Decimal(0);
  let sumY = new Decimal(0);
  let tt = new Decimal(0);
  let ty = new Decimal(0);
  let yy = new Decimal(0);
  for (let i = 0; i < n; i++) {
    const t = new Decimal(times[i]);
    const y = new Decimal(pairs[i][axis].value).minus(min.value).shiftedBy(-exponent);
    observed.push(y.times(reciprocal).toNumber());
    sumT = sumT.plus(t);
    sumY = sumY.plus(y);
    tt = tt.plus(t.times(t));
    ty = ty.plus(t.times(y));
    yy = yy.plus(y.times(y));
  }

  // Centered products scaled by n avoid rounding the sample means.
  tt = tt.times(n).minus(sumT.times(sumT));
  ty = ty.times(n).minus(sumT.times(sumY));
  yy = yy.times(n).minus(sumY.times(sumY));
  const product = tt.times(yy);
  const explained = ty.times(ty);
  const denominator = tt.times(n);
  // RMSE² = (tt · yy − ty²) / (tt · n²). Subtract exactly before taking the root.
  const error = product.minus(explained).times(tt).sqrt().div(denominator);
  const intercept = tt.times(sumY).minus(ty.times(sumT));
  const increment = ty.times(n);
  const numerator = (index: number) => intercept.plus(increment.times(times[index]));
  const plotScale = denominator.times(range);
  const levels: FPNumber[] = [];
  return {
    min,
    max,
    slope: estimate(ty.div(tt).shiftedBy(exponent)),
    rSquared: estimate(explained.div(product)),
    rmse: estimate(error.shiftedBy(exponent)),
    observed,
    fit: [
      numerator(0).div(plotScale).toNumber(),
      numerator(n - 1)
        .div(plotScale)
        .toNumber(),
    ],
    spread: error.div(range).toNumber(),
    fitted(index) {
      if (!validIndex(index)) return null;
      levels[index] ??= estimate(numerator(index).div(denominator).shiftedBy(exponent).plus(min.value));
      return levels[index];
    },
  };
}
