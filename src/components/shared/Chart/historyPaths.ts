import type { TimeTrend } from '@/components/shared/Chart/timeTrend';

/** Center each point within its UTC slot, including the space occupied by missing observations. */
export function slotCenter(slot: number, count: number) {
  return (100 * (slot + 0.5)) / count;
}

/** The view box is 1000 × 100. Coordinates are percentages on the vertical axis. */
function point(slot: number, count: number, top: number) {
  return (10 * slotCenter(slot, count)).toFixed(2) + ' ' + top.toFixed(3);
}

/**
 * One SVG path per layer, regardless of the history length. Isolated observations
 * always have a mark. The wash closes at every gap to keep missing periods empty.
 */
export function historyPaths(
  slots: readonly number[],
  count: number,
  tops: readonly (number | null)[],
  baseline = 100
) {
  let line = '';
  let wash = '';
  let marks = '';
  let segment = '';
  let first = 0;
  for (let i = 0; i < slots.length; i++) {
    const top = tops[i];
    if (top == null) continue;
    const at = point(slots[i], count, top);
    if (!segment) first = slots[i];
    segment += (segment ? 'L' : 'M') + at;
    const ends = slots[i + 1] !== slots[i] + 1 || tops[i + 1] == null;
    if (count <= 48 || (ends && slots[i] === first)) marks += 'M' + at + 'h0.01';
    if (!ends) continue;
    line += segment;
    wash += segment + 'L' + point(slots[i], count, baseline) + 'L' + point(first, count, baseline) + 'Z';
    segment = '';
  }
  return { line, wash, marks };
}

/** Use quarter steps, an explicit scale, and at least half a unit of vertical range. */
export function correlationScale(values: number[]) {
  const low = values.length ? Math.min(...values) : -1;
  const high = values.length ? Math.max(...values) : 1;
  const min = Math.floor(low * 4) / 4;
  const max = Math.ceil(high * 4) / 4;
  const center = Math.round((low + high) * 2) / 4;
  const bottom = max - min >= 0.5 ? min : Math.max(-1, Math.min(0.5, center - 0.25));
  const top = Math.max(max, bottom + 0.5);
  const ticks = Array.from({ length: Math.round((top - bottom) * 4) + 1 }, (_, i) => top - i / 4).filter(
    (v) => top - bottom <= 1 || v === top || v === bottom || v % 0.5 === 0
  );
  const project = (value: number) => (100 * (top - value)) / (top - bottom);
  return { ticks, project };
}

/** Fit the entire error band alongside the observed range. Never extend the fit past the observations. */
export function trendPaths(slots: readonly number[], count: number, trend: TimeTrend) {
  const { fit, spread, observed } = trend;
  const min = Math.min(0, Math.min(...fit) - spread);
  const max = Math.max(1, Math.max(...fit) + spread);
  const project = (y: number) => (100 * (max - y)) / (max - min);
  const first = (offset: number) => point(slots[0], count, project(fit[0] + offset));
  const last = (offset: number) => point(slots[slots.length - 1], count, project(fit[1] + offset));
  const tops = observed.map(project);
  // Project the fitted marker by elapsed time, so it stays on the line across missing intervals.
  const span = slots[slots.length - 1] - slots[0];
  const fittedTops = slots.map((slot) => project(fit[0] + ((fit[1] - fit[0]) * (slot - slots[0])) / span));
  return {
    ...historyPaths(slots, count, tops),
    tops,
    fittedTops,
    high: project(1),
    low: project(0),
    fit: 'M' + first(0) + 'L' + last(0),
    band: 'M' + first(spread) + 'L' + last(spread) + 'L' + last(-spread) + 'L' + first(-spread) + 'Z',
  };
}
