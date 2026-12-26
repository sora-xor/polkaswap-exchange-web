import BigNumber from 'bignumber.js';

import { FPNumber } from '@/lib/substrate/math';

type PlotPoint = [number, number];

/** Correlations of paired levels. Only the plot coordinates are normalized to [0, 1]. */
export type RelationshipAnalysis = {
  pearson: FPNumber;
  spearman: FPNumber;
  rSquared: FPNumber;
  minX: FPNumber;
  maxX: FPNumber;
  minY: FPNumber;
  maxY: FPNumber;
  x: number[];
  y: number[];
  fit: [PlotPoint, PlotPoint];
  /** The rank plot uses actual midrank extrema. Keep one-based ranks for inspection. */
  rank: {
    rSquared: FPNumber;
    x: number[];
    y: number[];
    fit: [PlotPoint, PlotPoint];
    rankX: number[];
    rankY: number[];
  };
};

// Keep rounding for roots and ratios local to these descriptive statistics.
const Decimal = BigNumber.clone({ DECIMAL_PLACES: 160, ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN });

/** Preserve the precision of a dimensionless result when wrapping it for display. */
function coefficient(value: BigNumber): FPNumber {
  return new FPNumber(new BigNumber(value), Math.max(FPNumber.DEFAULT_PRECISION, value.decimalPlaces() ?? 0));
}

/** Only pixel coordinates use the rounded reciprocal. Never feed these into a statistic. */
function coordinates(offsets: BigNumber[], range: BigNumber): number[] {
  const reciprocal = new Decimal(1).div(range).dp(24);
  return offsets.map((offset) => offset.times(reciprocal).toNumber());
}

/** Sort indices only. Assign twice each midrank so even ties keep integral offsets. */
function prepareAxis(values: FPNumber[]) {
  const order = values.map((_, i) => i).sort((a, b) => values[a].value.comparedTo(values[b].value) ?? 0);
  const min = values[order[0]];
  const max = values[order[order.length - 1]];
  const span = new Decimal(max.value).minus(min.value);
  if (span.isZero() || !span.isFinite()) return null;

  const ranks: number[] = [];
  const rankOffsets: BigNumber[] = [];
  let firstRank = 0;
  let start = 0;
  while (start < order.length) {
    let end = start + 1;
    while (end < order.length && values[order[start]].eq(values[order[end]])) end++;
    const twiceRank = start + 1 + end;
    if (start === 0) firstRank = twiceRank;
    const offset = new Decimal(twiceRank - firstRank);
    while (start < end) {
      const index = order[start++];
      ranks[index] = twiceRank / 2;
      rankOffsets[index] = offset;
    }
  }
  const rankRange = rankOffsets[order[order.length - 1]];

  // Shift each axis by an exact power of ten so its span is in [1, 10).
  // This keeps the square root well scaled even for changes of a single codec unit.
  const scale = new Decimal(1).shiftedBy(-(span.e ?? 0));
  const range = span.times(scale);
  const offsets = values.map(({ value }) => new Decimal(value).minus(min.value).times(scale));
  return { min, max, offsets, range, ranks, rankOffsets, rankRange };
}

/** Exact centered products multiplied by n, avoiding any rounded sample means. */
function moments(x: BigNumber[], y: BigNumber[]) {
  const n = x.length;
  let sumX = new Decimal(0);
  let sumY = new Decimal(0);
  let xx = new Decimal(0);
  let yy = new Decimal(0);
  let xy = new Decimal(0);
  for (let i = 0; i < n; i++) {
    sumX = sumX.plus(x[i]);
    sumY = sumY.plus(y[i]);
    xx = xx.plus(x[i].times(x[i]));
    yy = yy.plus(y[i].times(y[i]));
    xy = xy.plus(x[i].times(y[i]));
  }
  xx = xx.times(n).minus(sumX.times(sumX));
  yy = yy.times(n).minus(sumY.times(sumY));
  xy = xy.times(n).minus(sumX.times(sumY));
  const product = xx.times(yy);
  return {
    n,
    sumX,
    sumY,
    xx,
    xy,
    correlation: coefficient(xy.div(product.sqrt())),
    // For one predictor with an intercept, R² = r². Use the exact sums before the square root.
    rSquared: coefficient(xy.times(xy).div(product)),
  };
}

/** Clip the least-squares line with intercept to the unit square before rounding to plot coordinates. */
function fittedLine(
  { n, sumX, sumY, xx, xy }: ReturnType<typeof moments>,
  rangeX: BigNumber,
  rangeY: BigNumber
): [PlotPoint, PlotPoint] {
  // In unit coordinates, denominator × y = intercept + slope × x.
  const denominator = xx.times(n).times(rangeY);
  const intercept = xx.times(sumY).minus(xy.times(sumX));
  const slope = xy.times(n).times(rangeX);

  /** A horizontal fit passes through the mean, so it never crosses a horizontal boundary. */
  function endpoint(x: 0 | 1, numerator: BigNumber): PlotPoint {
    if (numerator.lt(0)) return [intercept.negated().div(slope).toNumber(), 0];
    if (numerator.gt(denominator)) return [denominator.minus(intercept).div(slope).toNumber(), 1];
    return [x, numerator.div(denominator).toNumber()];
  }

  return [endpoint(0, intercept), endpoint(1, intercept.plus(slope))];
}

/**
 * Compare levels for already aligned UTC buckets, with one observation per pair.
 * Preserve input order for inspection. Undefined correlations produce no analysis.
 */
export function analyzeRelationship(pairs: readonly { x: FPNumber; y: FPNumber }[]): RelationshipAnalysis | null {
  if (pairs.length < 3) return null;
  for (const { x, y } of pairs) {
    if (!x.isFinity() || !y.isFinity() || x.isLtZero() || y.isLtZero()) return null;
  }
  const x = prepareAxis(pairs.map((pair) => pair.x));
  const y = prepareAxis(pairs.map((pair) => pair.y));
  if (!x || !y) return null;

  const levels = moments(x.offsets, y.offsets);
  const ranks = moments(x.rankOffsets, y.rankOffsets);
  return {
    pearson: levels.correlation,
    spearman: ranks.correlation,
    rSquared: levels.rSquared,
    minX: x.min,
    maxX: x.max,
    minY: y.min,
    maxY: y.max,
    x: coordinates(x.offsets, x.range),
    y: coordinates(y.offsets, y.range),
    fit: fittedLine(levels, x.range, y.range),
    rank: {
      rSquared: ranks.rSquared,
      x: coordinates(x.rankOffsets, x.rankRange),
      y: coordinates(y.rankOffsets, y.rankRange),
      fit: fittedLine(ranks, x.rankRange, y.rankRange),
      rankX: x.ranks,
      rankY: y.ranks,
    },
  };
}
