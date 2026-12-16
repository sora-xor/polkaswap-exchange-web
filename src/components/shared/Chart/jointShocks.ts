import BigNumber from 'bignumber.js';

import type { ClosedSeries, MatchedSeries, Pair } from '@/components/shared/Chart/relationshipSources';
import { shockAnalysis, type ShockPoint } from '@/components/shared/Chart/shockAnalysis';
import { FPNumber } from '@/lib/substrate/math';

/** A left observation and its exact lagged match. Direction is comparable only for two shocks. */
export type JointPair = Pair & {
  otherTime: number;
  left: ShockPoint;
  right: ShockPoint;
  eligible: boolean;
  same: boolean | null;
};

/** Counts and association of the two binary shock flags among eligible pairs at one lag. */
export type JointSeries = Omit<MatchedSeries, 'pairs'> & {
  lag: number;
  pairs: JointPair[];
  tests: number;
  xCount: number;
  yCount: number;
  both: number;
  aligned: number;
  expected: FPNumber | null;
  lift: FPNumber | null;
  phi: FPNumber | null;
};

type Observation = { value: FPNumber; shock: ShockPoint };
const Decimal = BigNumber.clone({ DECIMAL_PLACES: 160, ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN });

/** Exclusive bound of a valid UTC grid, or null when timestamps cannot be represented safely. */
function gridEnd({ first, step, slots }: ClosedSeries): number | null {
  const end = first + step * slots;
  if (
    !Number.isSafeInteger(step) ||
    step <= 0 ||
    !Number.isSafeInteger(first) ||
    first < 0 ||
    first % step !== 0 ||
    !Number.isSafeInteger(slots) ||
    slots < 1 ||
    !Number.isSafeInteger(end) ||
    end - step > 8_640_000_000_000_000
  )
    return null;
  return end;
}

/** Establish each baseline from its entire source before restricting matches to the shared range. */
function observations(series: ClosedSeries, first: number, end: number, size: number, factor: 2 | 3 | 4) {
  const shocks = shockAnalysis(series, size, factor);
  const indexed = new Map<number, Observation | null>();
  for (const [i, { timestamp, value }] of series.samples.entries()) {
    if (!Number.isSafeInteger(timestamp) || timestamp < first || timestamp >= end || timestamp % series.step) continue;
    const valid = !indexed.has(timestamp) && value?.isFinity() && !value.isLtZero();
    indexed.set(timestamp, valid ? { value, shock: shocks[i] } : null);
  }
  return indexed;
}

/** Preserve true zero and distinguish it from an undefined denominator. */
function ratio(numerator: BigNumber, denominator: BigNumber): FPNumber | null {
  if (denominator.isZero()) return null;
  const value = new BigNumber(numerator.div(denominator));
  return new FPNumber(value, Math.max(FPNumber.DEFAULT_PRECISION, value.decimalPlaces() ?? 0));
}

/** Use the unrounded contingency counts for independence, lift and the binary phi coefficient. */
function association(tests: number, xCount: number, yCount: number, both: number) {
  const n = new Decimal(tests);
  const marginals = new Decimal(xCount).times(yCount);
  const joint = n.times(both);
  const variance = marginals.times(tests - xCount).times(tests - yCount);
  return {
    expected: ratio(marginals, n),
    lift: ratio(joint, marginals),
    phi: ratio(joint.minus(marginals), variance.sqrt()),
  };
}

/**
 * Compare independent shock flags at lags −3…+3. A positive lag pairs x at t
 * with y later, at t + lag × step. Every lag keeps the same UTC grid and only
 * tests pairs where both prior RMS values are available, including true zeroes.
 */
export function jointShocks(x: ClosedSeries, y: ClosedSeries, size: number, factor: 2 | 3 | 4): JointSeries[] {
  if (x.step !== y.step || !Number.isInteger(size) || size < 3 || size > 90 || ![2, 3, 4].includes(factor)) return [];
  const xEnd = gridEnd(x);
  const yEnd = gridEnd(y);
  if (xEnd === null || yEnd === null) return [];
  const first = Math.max(x.first, y.first);
  const end = Math.min(xEnd, yEnd);
  if (first >= end) return [];

  const step = x.step;
  const slots = (end - first) / step;
  const xs = observations(x, first, end, size, factor);
  const ys = observations(y, first, end, size, factor);
  const results: JointSeries[] = [];
  for (let lag = -3; lag <= 3; lag++) {
    const pairs: JointPair[] = [];
    let tests = 0;
    let xCount = 0;
    let yCount = 0;
    let both = 0;
    let aligned = 0;
    for (const [timestamp, a] of xs) {
      if (!a) continue;
      const otherTime = timestamp + lag * step;
      const b = ys.get(otherTime);
      if (!b) continue;
      const left = a.shock;
      const right = b.shock;
      const eligible = left.prior !== null && right.prior !== null;
      const same = left.side && right.side ? left.side === right.side : null;
      pairs.push({ timestamp, otherTime, x: a.value, y: b.value, left, right, eligible, same });
      if (!eligible) continue;
      tests++;
      if (left.side) xCount++;
      if (right.side) yCount++;
      if (same !== null) both++;
      if (same) aligned++;
    }
    results.push({
      first,
      step,
      slots,
      xUnit: x.unit,
      yUnit: y.unit,
      lag,
      pairs,
      tests,
      xCount,
      yCount,
      both,
      aligned,
      ...association(tests, xCount, yCount, both),
    });
  }
  return results;
}
