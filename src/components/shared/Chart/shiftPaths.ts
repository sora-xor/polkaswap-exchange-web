import { historyPaths, slotCenter } from '@/components/shared/Chart/historyPaths';
import { volatilityPaths } from '@/components/shared/Chart/metricPaths';
import { formatStatistic, type ChartUnit } from '@/components/shared/Chart/statisticFormat';
import type { ShiftPoint, ShiftRun } from '@/components/shared/Chart/volatilityShifts';
import { FPNumber } from '@/lib/substrate/math';

/** Keep strict crossings visible even when a compact multiplier rounds onto the limit. */
export function shiftRatio(point: ShiftPoint | undefined, factor: number, full = false): string {
  if (!point?.ratio) return '—';
  const label = formatStatistic(point.ratio, undefined, full);
  if (!full && point.phase === 'high' && label === formatStatistic(new FPNumber(factor))) return '>' + label + '×';
  if (!full && point.phase === 'low' && label === formatStatistic(FPNumber.ONE.div(factor))) {
    const limit = factor === 2 ? label : factor === 3 ? '⅓' : '⅔';
    return '<' + limit + '×';
  }
  return label + '×';
}

/** Show the three longest continuous runs. Equal durations retain chronological order. */
export function longestShifts(runs: ShiftRun[]) {
  const ranked = runs.map((run) => ({ ...run, length: run.end - run.start + 1 }));
  ranked.sort((a, b) => b.length - a.length || a.start - b.start);
  return ranked.slice(0, 3).map((run) => ({ ...run, width: (100 * run.length) / ranked[0].length }));
}

/**
 * Both lines use the same volatility scale. A prior σ is the already projected
 * observation one full window back, only when the two windows are contiguous.
 * Restrict the ribbon to complete comparisons and keep gaps in both traces.
 */
export function shiftPaths(
  slots: number[],
  count: number,
  size: number,
  points: ShiftPoint[],
  unit: ChartUnit,
  log = false
) {
  const recent = volatilityPaths(
    slots,
    count,
    points.map(({ change, recent }) => ({ change, sigma: recent })),
    unit,
    log
  );
  const priorTops = points.map((point, i) => (point.prior ? recent.tops[i - size] : null));
  const prior = historyPaths(slots, count, priorTops);
  const comparison = historyPaths(
    slots,
    count,
    points.map((point, i) => (point.prior ? recent.tops[i] : null))
  );
  const bands = { high: '', low: '', steady: '' };
  const starts = { high: '', low: '' };
  for (const [i, { phase }] of points.entries()) {
    if (!phase) continue;
    const left = ((1000 * slots[i]) / count).toFixed(3);
    const right = ((1000 * (slots[i] + 1)) / count).toFixed(3);
    bands[phase] += 'M' + left + ' 0H' + right + 'V100H' + left + 'Z';
    if (phase === 'steady' || (points[i - 1]?.phase === phase && slots[i - 1] === slots[i] - 1)) continue;
    const x = (10 * slotCenter(slots[i], count)).toFixed(3);
    starts[phase] += 'M' + x + ' ' + recent.tops[i]!.toFixed(3) + 'h0.01';
  }
  return { recent, prior: { ...prior, tops: priorTops }, ribbon: comparison.wash + prior.wash, bands, starts };
}
