import BigNumber from 'bignumber.js';

import type { MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import { FPNumber } from '@/lib/substrate/math';

/** Correlations of levels and local midranks for one complete trailing window. */
export type RollingCorrelation = { pearson: FPNumber; spearman: FPNumber };

type Observation = { x: bigint; y: bigint; rankX: number; rankY: number };

// Match the decimal precision of the full relationship view, including near-zero correlations.
const places = 160;
const squaredScale = 10n ** BigInt(2 * places);

/** Integer Newton iteration from an upper bound returns the exact floor of the square root. */
export function integerRoot(value: bigint): bigint {
  if (value < 2n) return value;
  const bits = value.toString(2).length;
  let root = 1n << BigInt(Math.ceil(bits / 2));
  let next = (root + value / root) / 2n;
  while (next < root) {
    root = next;
    next = (root + value / root) / 2n;
  }
  return root;
}

/** Compute xy / √(xx × yy), rounding once at the exact halfway boundary (ties to even). */
function correlation(xx: bigint, yy: bigint, xy: bigint): FPNumber {
  if (xy === 0n) return FPNumber.ZERO;
  const denominator = xx * yy;
  const numerator = xy * xy * squaredScale;
  const floor = integerRoot(numerator / denominator);
  const midpoint = 2n * floor + 1n;
  const difference = 4n * numerator - denominator * midpoint * midpoint;
  const rounded = difference > 0n || (difference === 0n && floor % 2n === 1n) ? floor + 1n : floor;
  const signed = xy < 0n ? -rounded : rounded;
  return new FPNumber(new BigNumber(signed.toString()).shiftedBy(-places), places);
}

/** Only exact ordering counts, with ties contributing zero to both midranks. */
function compare(a: bigint, b: bigint): number {
  return a === b ? 0 : a > b ? 1 : -1;
}

/**
 * Twice the centered midrank is the number of smaller values minus the number of
 * larger ones. Update each retained rank for just the entering and departing rows.
 * For at most 90 observations each sum of rank products is at most 90 × 89².
 */
function updateRanks(active: Observation[], added: Observation, removed?: Observation) {
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const point of active) {
    const dx = compare(point.x, added.x);
    const dy = compare(point.y, added.y);
    point.rankX += dx - (removed ? compare(point.x, removed.x) : 0);
    point.rankY += dy - (removed ? compare(point.y, removed.y) : 0);
    added.rankX -= dx;
    added.rankY -= dy;
    xx += point.rankX * point.rankX;
    yy += point.rankY * point.rankY;
    xy += point.rankX * point.rankY;
  }
  return {
    xx: xx + added.rankX * added.rankX,
    yy: yy + added.rankY * added.rankY,
    xy: xy + added.rankX * added.rankY,
  };
}

/** Reject off-grid, ambiguous or invalid observations before adding them to a window. */
function validPair({ first, step, slots, pairs }: MatchedSeries, index: number): boolean {
  const { timestamp, x, y } = pairs[index];
  return (
    Number.isSafeInteger(timestamp) &&
    timestamp >= first &&
    timestamp <= 8_640_000_000_000_000 &&
    timestamp % step === 0 &&
    (timestamp - first) / step < slots &&
    timestamp !== pairs[index - 1]?.timestamp &&
    timestamp !== pairs[index + 1]?.timestamp &&
    x?.isFinity() &&
    !x.isLtZero() &&
    y?.isFinity() &&
    !y.isLtZero()
  );
}

/**
 * Return one result per original pair. Only 3–90 consecutive closed UTC buckets
 * with variation on both axes qualify. Gaps restart the window without adding rows.
 * Levels use exact running integer sums. Local tied ranks require O(windowSize)
 * comparisons per pair and the same amount of temporary storage.
 */
export function rollingCorrelations(series: MatchedSeries, windowSize: number): (RollingCorrelation | null)[] {
  const { first, step, slots, pairs } = series;
  const result: (RollingCorrelation | null)[] = Array(pairs.length).fill(null);
  if (
    !Number.isSafeInteger(windowSize) ||
    windowSize < 3 ||
    windowSize > 90 ||
    windowSize > pairs.length ||
    !Number.isSafeInteger(step) ||
    step <= 0 ||
    !Number.isSafeInteger(first) ||
    first < 0 ||
    first % step !== 0 ||
    !Number.isSafeInteger(slots) ||
    slots < windowSize
  )
    return result;

  // A common decimal scale makes all inputs integers without truncating any codec unit.
  let decimals = 0;
  for (const { x, y } of pairs) {
    decimals = Math.max(decimals, x?.value.decimalPlaces() ?? 0, y?.value.decimalPlaces() ?? 0);
  }
  const n = BigInt(windowSize);
  const active: Observation[] = [];
  let sx = 0n;
  let sy = 0n;
  let xx = 0n;
  let yy = 0n;
  let xy = 0n;
  for (const [index, pair] of pairs.entries()) {
    const valid = validPair(series, index);
    if (!valid || (index > 0 && pair.timestamp - pairs[index - 1].timestamp !== step)) {
      active.length = 0;
      sx = sy = xx = yy = xy = 0n;
    }
    if (!valid) continue;

    const x = BigInt(pair.x.value.toFixed(decimals).replace('.', ''));
    const y = BigInt(pair.y.value.toFixed(decimals).replace('.', ''));
    const added = { x, y, rankX: 0, rankY: 0 };
    const removed = active.length === windowSize ? active.shift() : undefined;
    const ranks = updateRanks(active, added, removed);
    active.push(added);
    const oldX = removed?.x ?? 0n;
    const oldY = removed?.y ?? 0n;
    sx += x - oldX;
    sy += y - oldY;
    xx += x * x - oldX * oldX;
    yy += y * y - oldY * oldY;
    xy += x * y - oldX * oldY;
    if (active.length < windowSize || !ranks.xx || !ranks.yy) continue;

    // n times each centered sum avoids division by a rounded mean.
    result[index] = {
      pearson: correlation(n * xx - sx * sx, n * yy - sy * sy, n * xy - sx * sy),
      spearman: correlation(BigInt(ranks.xx), BigInt(ranks.yy), BigInt(ranks.xy)),
    };
  }
  return result;
}
