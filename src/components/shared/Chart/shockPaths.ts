import BigNumber from 'bignumber.js';

import { historyPaths, slotCenter } from '@/components/shared/Chart/historyPaths';
import { distinctMetrics, logMagnitude, metricText } from '@/components/shared/Chart/metricPaths';
import type { ShockPoint } from '@/components/shared/Chart/shockAnalysis';
import { formatStatistic, type ChartUnit } from '@/components/shared/Chart/statisticFormat';
import { FPNumber } from '@/lib/substrate/math';

/** Keep the displayed multiplier on the correct side of the exact flag threshold. */
export function shockMultiple(point?: ShockPoint, factor?: number, full = false) {
  if (!point?.multiple) return '—';
  const text = formatStatistic(point.multiple, undefined, full);
  return (point.side && text === String(factor) ? '>' : '') + text + '×';
}

/** Increase precision together when a flagged move and the limit would look identical. */
export function shockLabels(point: ShockPoint | undefined, unit: ChartUnit) {
  if (!point?.change) return { change: '—', limit: '—' };
  const negative = point.change.isLtZero();
  const absolute = negative ? point.change.mul(-1) : point.change;
  const [amount, limit] =
    point.side && point.limit
      ? distinctMetrics([absolute, point.limit], unit)
      : [metricText(absolute, unit), metricText(point.limit, unit)];
  const sign = negative ? '−' : absolute.isZero() ? '' : '+';
  return { change: sign + amount, limit: point.limit ? '±' + limit : limit };
}

/** Resolve the unflagged contribution only where the mean square is nonzero and the test was eligible. */
export function shockShares(point?: ShockPoint) {
  if (!point?.upShare || !point.downShare) return { up: null, down: null, other: null, total: null };
  const up = point.upShare;
  const down = point.downShare;
  const total = BigNumber.min(100, up.value.plus(down.value));
  const precision = Math.max(up.precision, down.precision);
  return {
    up,
    down,
    other: new FPNumber(new BigNumber(100).minus(total), precision),
    total: new FPNumber(total, precision),
  };
}

/** Stack contributions inside their observed UTC cells. Blank slots have no path at all. */
function stack(columns: { up: string; down: string; other: string }, slot: number, count: number, point: ShockPoint) {
  if (!point.upShare || !point.downShare) return;
  const up = point.upShare.value.toNumber();
  const down = 100 - point.downShare.value.toNumber();
  const start = ((slot * 1000) / count).toFixed(3);
  const end = (((slot + 1) * 1000) / count).toFixed(3);
  const rect = (y: number, bottom: number) =>
    bottom <= y ? '' : 'M' + start + ' ' + y.toFixed(4) + 'H' + end + 'V' + bottom.toFixed(4) + 'H' + start + 'Z';
  columns.up += rect(0, up);
  columns.other += rect(up, down);
  columns.down += rect(down, 100);
}

/** Project signed changes and both symmetric envelopes on a shared, zero-centred amount scale. */
export function shockPaths(slots: number[], count: number, points: ShockPoint[], unit: ChartUnit, log = false) {
  let peak = FPNumber.ZERO;
  for (const { change, limit } of points) {
    if (change && change.value.abs().gt(peak.value)) peak = change.isLtZero() ? change.mul(-1) : change;
    if (limit && limit.value.gt(peak.value)) peak = limit;
  }
  // The log scale has a linear region near zero (1/1,000,000 of the peak).
  // Only normalized drawing coordinates enter the floating-point projection.
  const top = (value: FPNumber | null) => {
    if (value === null) return null;
    if (peak.isZero()) return 50;
    const ratio = value.value.div(peak.value).toNumber();
    const height = log ? logMagnitude(ratio) : ratio;
    return 50 - height * 50;
  };
  const interior = log && !peak.isZero() ? new FPNumber(peak.value.shiftedBy(-3), peak.precision + 3) : null;
  const tick = interior ? { top: top(interior)!, text: metricText(interior, unit) } : null;
  const tops = points.map(({ change }) => top(change));
  const outer = historyPaths(
    slots,
    count,
    points.map(({ limit }) => top(limit)),
    50
  );
  const inner = historyPaths(
    slots,
    count,
    points.map(({ prior }) => top(prior)),
    50
  );
  const columns = { up: '', down: '', other: '' };
  const stems = { up: '', down: '', warmup: '', flat: '' };
  const flags = { up: '', down: '' };
  for (const [i, point] of points.entries()) {
    const y = tops[i];
    if (y == null) continue;
    const x = (10 * slotCenter(slots[i], count)).toFixed(3);
    const direction = point.change!.isLtZero() ? 'down' : 'up';
    if (point.change!.isZero()) stems.flat += 'M' + x + ' 50h0.01';
    else stems[point.prior ? direction : 'warmup'] += 'M' + x + ' 50V' + y.toFixed(4);
    if (point.side) flags[direction] += 'M' + x + ' ' + y.toFixed(4) + 'h0.01';
    stack(columns, slots[i], count, point);
  }
  return { tops, outer, inner, columns, stems, flags, tick, peak: peak.isZero() ? '' : metricText(peak, unit) };
}
