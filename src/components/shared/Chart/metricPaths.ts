import BigNumber from 'bignumber.js';

import type { VolatilityPoint } from '@/components/shared/Chart/changeVolatility';
import { historyPaths, slotCenter } from '@/components/shared/Chart/historyPaths';
import type { FencePoint } from '@/components/shared/Chart/outlierFences';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { formatStatistic, type ChartUnit } from '@/components/shared/Chart/statisticFormat';
import { FPNumber } from '@/lib/substrate/math';

/** Percentages are already in percentage points. Only amounts receive the display rate. */
export function metricText(value: FPNumber | null | undefined, unit?: ChartUnit, full = false, places = 2) {
  if (!value) return '—';
  const sign = value.isLtZero() ? '−' : '';
  const magnitude = value.isLtZero() ? value.mul(-1) : value;
  return sign + formatStatistic(magnitude, unit, full, places) + (unit ? '' : '%');
}

/** Report rounded percentages without turning a near-total contribution into 100%. */
export function shareText(value: FPNumber | null | undefined, full = false) {
  const label = metricText(value, undefined, full, 1);
  return label === '100%' && value?.value.lt(100) ? '<100%' : label;
}

/** Add precision together so a flagged amount never looks equal to its threshold after compact rounding. */
export function distinctMetrics(values: FPNumber[], unit?: ChartUnit) {
  for (let digits = 2; digits <= 6; digits++) {
    const labels = values.map((v) => metricText(v, unit, false, digits));
    const collision = labels.some((label, i) => {
      const first = labels.indexOf(label);
      return first !== i && !values[first].eq(values[i]);
    });
    if (!collision) return labels;
  }
  return values.map((v) => metricText(v, unit, true));
}

/** Subtract the exact baseline before projection so variations in large balances survive. */
function verticalScale(low: FPNumber, high: FPNumber, unit?: ChartUnit) {
  const range = high.value.minus(low.value);
  const labels = distinctMetrics([low, high], unit);
  const ticks = range.isZero()
    ? [{ top: 50, text: metricText(low, unit) }]
    : labels.map((text, i) => ({ top: i ? 0 : 100, text }));
  const top = (value?: FPNumber | null) => {
    if (!value) return null;
    if (range.isZero()) return 50;
    return high.value.minus(value.value).times(100).div(range).toNumber();
  };
  return { ticks, top };
}

/** Compress a normalized drawing coordinate while retaining its sign, endpoints and exact zero. */
export function logMagnitude(fraction: number): number {
  return (Math.sign(fraction) * Math.log1p(1_000_000 * Math.abs(fraction))) / Math.log1p(1_000_000);
}

/** Draw a nonnegative σ curve and signed changes on a separate, symmetric zero-centered scale. */
export function volatilityPaths(
  slots: number[],
  count: number,
  values: VolatilityPoint[],
  unit?: ChartUnit,
  log = false
) {
  let high: FPNumber | null = null;
  let maxChange = new BigNumber(0);
  for (const { change, sigma } of values) {
    if (sigma && (!high || sigma.value.gt(high.value))) high = sigma;
    if (change && change.value.abs().gt(maxChange)) maxChange = change.value.abs();
  }
  const { ticks, top } = verticalScale(FPNumber.ZERO, high ?? FPNumber.ZERO, unit);
  const tops = values.map(({ sigma }) =>
    log && sigma && high?.isGtZero() ? 100 * (1 - logMagnitude(sigma.value.div(high.value).toNumber())) : top(sigma)
  );
  if (log && high?.isGtZero()) {
    const mid = new FPNumber(high.value.shiftedBy(-3), high.precision + 3);
    ticks.push({ top: 100 * (1 - logMagnitude(0.001)), text: metricText(mid, unit) });
  }
  const width = Math.min(16, 620 / count);
  let positive = '';
  let negative = '';
  let zeros = '';
  const changes = values.map(({ change }, i) => {
    if (!change) return null;
    const x = 10 * slotCenter(slots[i], count);
    const fraction = change.isZero() ? 0 : change.value.div(maxChange).toNumber();
    const h = 48 * (log ? logMagnitude(fraction) : fraction);
    const bar = 'M' + (x - width / 2).toFixed(3) + ' 50h' + width.toFixed(3);
    if (change.isZero()) zeros += bar;
    else if (change.isGtZero()) positive += bar + 'v' + (-h).toFixed(4) + 'h-' + width.toFixed(3) + 'Z';
    else negative += bar + 'v' + (-h).toFixed(4) + 'h-' + width.toFixed(3) + 'Z';
    return 50 - h;
  });
  return {
    ticks: high ? ticks : [],
    tops,
    changes,
    positive,
    negative,
    zeros,
    ...historyPaths(slots, count, tops),
  };
}

/** Rank by the amount outside the relevant limit. Resolve ties in chronological order. */
export function largestDeviations(series: ClosedSeries, fences: (FencePoint | null)[]) {
  const flags = fences.flatMap((fence, i) => {
    if (!fence?.side) return [];
    const limit = fence.side === 'high' ? fence.upper : fence.lower;
    const { value, timestamp } = series.samples[i];
    const delta = value.value.minus(limit.value).abs();
    const amount = new FPNumber(delta, Math.max(value.precision, limit.precision));
    return [{ index: i, timestamp, amount, side: fence.side }];
  });
  flags.sort((a, b) => b.amount.value.comparedTo(a.amount.value) || a.timestamp - b.timestamp);
  return flags.slice(0, 3).map((flag) => ({
    ...flag,
    width: flags[0].amount.isZero() ? 0 : flag.amount.value.times(100).div(flags[0].amount.value).toNumber(),
  }));
}

/** Round only after classification. A flagged score near a boundary must still read outside it. */
export function modifiedScore(fence?: FencePoint | null, full = false) {
  if (!fence?.score) return '—';
  const magnitude = fence.score.isLtZero() ? fence.score.mul(-1) : fence.score;
  const label = formatStatistic(magnitude, undefined, full);
  const sign = fence.score.isLtZero() ? '−' : '';
  const limit = formatStatistic(new FPNumber('3.5'));
  const comparison = fence.side && label === limit ? (fence.side === 'high' ? '>' : '<') : '';
  return comparison + sign + label;
}

/** Use the IQR ribbon only with Tukey fences. Quartiles can lie outside the MAD limits. */
export function anomalyPaths(
  slots: number[],
  count: number,
  values: FPNumber[],
  fences: (FencePoint | null)[],
  unit: ChartUnit
) {
  let low = values[0] ?? FPNumber.ZERO;
  let high = low;
  for (const [i, value] of values.entries()) {
    const fence = fences[i];
    if (value.value.lt(low.value)) low = value;
    if (value.value.gt(high.value)) high = value;
    if (fence && fence.lower.value.lt(low.value)) low = fence.lower;
    if (fence && fence.upper.value.gt(high.value)) high = fence.upper;
  }
  const { ticks, top } = verticalScale(low, high, unit);
  const tops = values.map(top);
  const bounds = (key: 'lower' | 'upper' | 'q1' | 'q3' | 'median') =>
    historyPaths(
      slots,
      count,
      fences.map((f) => top(f?.[key]))
    );
  const lower = bounds('lower');
  const upper = bounds('upper');
  const median = bounds('median');
  let above = '';
  let below = '';
  let stems = '';
  for (const [i, fence] of fences.entries()) {
    if (!fence?.side) continue;
    const x = (10 * slotCenter(slots[i], count)).toFixed(2);
    const start = 'M' + x + ' ' + tops[i]!.toFixed(3);
    const limit = fence.side === 'high' ? fence.upper : fence.lower;
    stems += start + 'V' + top(limit)!.toFixed(3);
    if (fence.side === 'high') above += start + 'h0.01';
    else below += start + 'h0.01';
  }
  return {
    ...historyPaths(slots, count, tops),
    ticks: values.length ? ticks : [],
    tops,
    above,
    below,
    stems,
    // Even-odd filling cancels the shared area between each curve and the baseline.
    outer: lower.wash + upper.wash,
    inner: fences.some((fence) => fence?.mad) ? '' : bounds('q1').wash + bounds('q3').wash,
    edges: lower.line + upper.line,
    median: median.line,
    ends: lower.marks + upper.marks,
  };
}
