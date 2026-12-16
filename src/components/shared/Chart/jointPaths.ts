import { historyPaths, slotCenter } from '@/components/shared/Chart/historyPaths';
import type { JointSeries } from '@/components/shared/Chart/jointShocks';
import { formatStatistic } from '@/components/shared/Chart/statisticFormat';
import type { FPNumber } from '@/lib/substrate/math';

/** Lift is dimensionless. Do not round a near-neutral association to exact independence. */
export function liftLabel(value: FPNumber | null, full = false) {
  if (value === null) return '—';
  const text = formatStatistic(value, undefined, full);
  const sign = text === '1' && !value.value.eq(1) ? (value.value.gt(1) ? '>' : '<') : '';
  return sign + text + '×';
}

/** Exclude only the unmatched edges implied by the offset. Interior gaps retain their UTC positions. */
export function jointTimeline(row: JointSeries): JointSeries {
  if (row.lag === 0) return row;
  return {
    ...row,
    first: row.first + Math.max(0, -row.lag) * row.step,
    slots: row.slots - Math.abs(row.lag),
  };
}

/** All seven offsets share one count scale. A missing expected count means there were no eligible pairs. */
export function jointProfile(rows: JointSeries[]) {
  let max = 1;
  for (const row of rows) max = Math.max(max, row.both, row.expected?.value.toNumber() ?? 0);
  return rows.map(({ lag, both, tests, expected }) => ({
    lag,
    both,
    tests,
    expected,
    height: (100 * both) / max,
    marker: expected ? (100 * expected.value.toNumber()) / max : null,
  }));
}

/** Draw two mirrored lanes. Keep the display cap separate from the unbounded multiple and exact flags. */
export function jointPaths(row: JointSeries, slots: number[], factor: number) {
  const { pairs, slots: count } = row;
  const lane = (key: 'left' | 'right') => {
    const tops = pairs.map((pair) => {
      const multiple = pair[key].multiple;
      if (!pair.eligible || !multiple) return null;
      return 100 - 50 * Math.min(2, multiple.value.toNumber() / factor);
    });
    let flags = '';
    let flat = '';
    for (const [i, pair] of pairs.entries()) {
      if (!pair.eligible || !pair[key].side) continue;
      const x = (10 * slotCenter(slots[i], count)).toFixed(3);
      // A departure from a zero baseline is flagged but has no finite multiplier.
      if (tops[i] === null) flat += 'M' + x + ' 100h0.01';
      else flags += 'M' + x + ' ' + tops[i]!.toFixed(3) + 'h0.01';
    }
    return { ...historyPaths(slots, count, tops), tops, flags, flat };
  };
  const left = lane('left');
  const right = lane('right');
  let together = '';
  let opposed = '';
  let joins = '';
  for (const [i, pair] of pairs.entries()) {
    if (!pair.eligible || pair.same === null) continue;
    const x = (10 * slotCenter(slots[i], count)).toFixed(3);
    const from = left.tops[i] ?? 100;
    const to = 224 - (right.tops[i] ?? 100);
    const line = 'M' + x + ' ' + from.toFixed(3) + 'V' + to.toFixed(3);
    if (pair.same) together += line;
    else opposed += line;
    joins += 'M' + x + ' 112h0.01';
  }
  return { left, right, together, opposed, joins };
}
