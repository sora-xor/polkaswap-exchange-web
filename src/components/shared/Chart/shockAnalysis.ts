import BigNumber from 'bignumber.js';

import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { integerRoot } from '@/components/shared/Chart/rollingCorrelation';
import { FPNumber } from '@/lib/substrate/math';

/** One closed reading. RMS levels and limits use original units, shares are percentages. */
export type ShockPoint = {
  change: FPNumber | null;
  prior: FPNumber | null;
  rms: FPNumber | null;
  limit: FPNumber | null;
  multiple: FPNumber | null;
  side: 'high' | 'low' | null;
  upShare: FPNumber | null;
  downShare: FPNumber | null;
};

const places = 160;
const scale = 10n ** BigInt(places);
const squaredScale = scale * scale;

/** Project a scaled integer to FPNumber, rounding exact midpoint ties toward even. */
function estimate(floor: bigint, midpointDifference: bigint, decimals = 0): FPNumber {
  const roundUp = midpointDifference > 0n || (midpointDifference === 0n && floor % 2n === 1n);
  const units = roundUp ? floor + 1n : floor;
  const value = new BigNumber(units.toString()).shiftedBy(-places - decimals);
  return new FPNumber(value, Math.max(FPNumber.DEFAULT_PRECISION, value.decimalPlaces() ?? 0));
}

/** Square root of an exact ratio, optionally converting atomic units back to natural units. */
function root(numerator: bigint, denominator: bigint, decimals = 0): FPNumber {
  if (!numerator) return FPNumber.ZERO;
  const scaled = numerator * squaredScale;
  const floor = integerRoot(scaled / denominator);
  const midpoint = 2n * floor + 1n;
  return estimate(floor, 4n * scaled - denominator * midpoint * midpoint, decimals);
}

/** The common denominator of the contribution and total cancels in their ratio. */
function share(contribution: bigint, total: bigint): FPNumber | null {
  if (!total) return null;
  if (!contribution) return FPNumber.ZERO;
  const scaled = 100n * scale * contribution;
  return estimate(scaled / total, 2n * (scaled % total) - total);
}

/**
 * Compare each signed change with the previous exponentially weighted RMS.
 * Seed with the mean of the first size squared changes after each gap. A strict
 * crossing contributes to one side from that observation onward, never to the seed.
 */
export function shockAnalysis(series: ClosedSeries, size: number, factor: 2 | 3 | 4): ShockPoint[] {
  const { first, slots, step, samples } = series;
  const result: ShockPoint[] = samples.map(() => ({
    change: null,
    prior: null,
    rms: null,
    limit: null,
    multiple: null,
    side: null,
    upShare: null,
    downShare: null,
  }));
  if (
    !Number.isSafeInteger(step) ||
    step <= 0 ||
    !Number.isSafeInteger(first) ||
    first < 0 ||
    first % step !== 0 ||
    !Number.isSafeInteger(slots) ||
    slots < 1
  )
    return result;

  const counts = new Map<number, number>();
  let decimals = 0;
  for (const { timestamp, value } of samples) {
    counts.set(timestamp, (counts.get(timestamp) ?? 0) + 1);
    if (value?.isFinity() && !value.isLtZero()) decimals = Math.max(decimals, value.value.decimalPlaces() ?? 0);
  }

  const supported = Number.isInteger(size) && size >= 3 && size <= 90 && [2, 3, 4].includes(factor);
  const n = supported ? BigInt(size) : 0n;
  const threshold = supported ? BigInt(factor) ** 2n : 0n;
  let previous: bigint | null = null;
  let count = 0;
  let denominator = n;
  let total = 0n;
  let up = 0n;
  let down = 0n;

  for (const [i, { timestamp, value }] of samples.entries()) {
    const valid =
      Number.isSafeInteger(timestamp) &&
      timestamp >= first &&
      timestamp <= 8_640_000_000_000_000 &&
      timestamp % step === 0 &&
      (timestamp - first) / step < slots &&
      counts.get(timestamp) === 1 &&
      value?.isFinity() &&
      !value.isLtZero();
    const current = valid ? BigInt(value.value.toFixed(decimals).replace('.', '')) : null;
    const prior = previous;
    previous = current;
    if (current === null || prior === null || timestamp - samples[i - 1].timestamp !== step) {
      count = 0;
      denominator = n;
      total = up = down = 0n;
      continue;
    }

    const point = result[i];
    const delta = current - prior;
    point.change = new FPNumber(
      value.value.minus(samples[i - 1].value.value),
      Math.max(decimals, FPNumber.DEFAULT_PRECISION)
    );
    if (!supported) continue;
    const square = delta * delta;
    if (count < size) {
      total += square;
      count++;
      if (count === size) point.rms = root(total, denominator, decimals);
      continue;
    }

    // Compare d² with factor² × V before updating, without rounding either side.
    const weighted = square * denominator;
    point.prior = result[i - 1].rms!;
    point.limit = point.prior.mul(factor);
    point.multiple = total ? root(weighted, total) : null;
    if (weighted > threshold * total) point.side = delta > 0n ? 'high' : 'low';

    // Keep one exact denominator for all three moments. For V = p/q the new
    // numerator is (n − 1)p + d²q and the new denominator is nq.
    total = (n - 1n) * total + weighted;
    up = (n - 1n) * up + (point.side === 'high' ? weighted : 0n);
    down = (n - 1n) * down + (point.side === 'low' ? weighted : 0n);
    denominator *= n;
    point.rms = root(total, denominator, decimals);
    point.upShare = share(up, total);
    point.downShare = share(down, total);
  }
  return result;
}
