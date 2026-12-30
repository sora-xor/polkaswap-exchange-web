import BigNumber from 'bignumber.js';

import { absoluteVolatilityMoments } from '@/components/shared/Chart/changeVolatility';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { integerRoot } from '@/components/shared/Chart/rollingCorrelation';
import { FPNumber } from '@/lib/substrate/math';

/** Recent and preceding population deviations of signed changes in original units. */
export type ShiftPoint = {
  change: FPNumber | null;
  recent: FPNumber | null;
  prior: FPNumber | null;
  ratio: FPNumber | null;
  phase: 'high' | 'low' | 'steady' | null;
};

/** Inclusive sample indices for a consecutive run of the same extreme phase. */
export type ShiftRun = { start: number; end: number; phase: 'high' | 'low' };

const places = 160;
const squaredScale = 10n ** BigInt(2 * places);

/** Take √(recent² / prior²) before rounding to the nearest decimal, with ties to even. */
function deviationRatio(recent: bigint, prior: bigint): FPNumber | null {
  if (prior === 0n) return null;
  if (recent === 0n) return FPNumber.ZERO;
  if (recent === prior) return FPNumber.ONE;
  const scaled = recent * squaredScale;
  const floor = integerRoot(scaled / prior);
  const midpoint = 2n * floor + 1n;
  const difference = 4n * scaled - prior * midpoint * midpoint;
  const units = difference > 0n || (difference === 0n && floor % 2n === 1n) ? floor + 1n : floor;
  return new FPNumber(new BigNumber(units.toString()).shiftedBy(-places), places);
}

/**
 * Compare adjacent, non-overlapping windows of size signed changes. The windows
 * share only their boundary level, so a test needs 2 × size + 1 consecutive readings.
 * Compare the exact scaled variances so rounding cannot move a threshold crossing.
 */
export function volatilityShifts(series: ClosedSeries, size: number, factor: 1.5 | 2 | 3) {
  const moments = absoluteVolatilityMoments(series, size);
  const points: ShiftPoint[] = moments.map(({ change, sigma }) => ({
    change,
    recent: sigma,
    prior: null,
    ratio: null,
    phase: null,
  }));
  const runs: ShiftRun[] = [];
  let tests = 0;
  let high = 0;
  let low = 0;
  if (![1.5, 2, 3].includes(factor) || !Number.isInteger(size) || size < 3 || size > 90) {
    return { points, runs, tests, high, low };
  }

  // Four times the squared threshold keeps the 1.5× boundary integral.
  const threshold = factor === 1.5 ? 9n : factor === 2 ? 16n : 36n;
  for (let index = 2 * size; index < moments.length; index++) {
    const { centered: recent } = moments[index];
    const { centered: prior, sigma } = moments[index - size];
    if (recent === null || prior === null) continue;
    tests++;
    const point = points[index];
    point.prior = sigma;
    point.ratio = deviationRatio(recent, prior);
    if (4n * recent > threshold * prior) {
      point.phase = 'high';
      high++;
    } else if (4n * prior > threshold * recent) {
      point.phase = 'low';
      low++;
    } else {
      point.phase = 'steady';
      continue;
    }

    const last = runs.at(-1);
    if (last?.phase === point.phase && last.end + 1 === index) last.end = index;
    else runs.push({ start: index, end: index, phase: point.phase });
  }
  return { points, runs, tests, high, low };
}
