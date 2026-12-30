/** Checks added after Part 1 had been read, labelled as such in the report. They
 * test how far the frozen readings can be trusted and select nothing. */
import assert from 'node:assert/strict';
import type { archivedReference, Start } from './smart-fillprice-data';
import { decompose } from './smart-fillprice-diagnosis';
import { STANDARD } from './smart-fillprice-labels';
import { logDepth, logPrice, purchaseMinimum, type Pool } from './smart-fillprice-model';
import { flipSigns, gapMoments, generator, mean, startMean, varianceRatio } from './smart-fillprice-stats';
import { HOUR, PRIOR } from './smart-validation-replay';

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Variance ratios and return slopes start by start, so no volatile start can carry
 * the pooled result. The null flips the sign of every hourly change. */
export function reversionByStart(starts: readonly Pick<Start, 'startMs' | 'books'>[], draws = 1000) {
  const paths = starts.map((s) => s.books.map(logPrice));
  const ratio = (z: ArrayLike<number>, k: number) => varianceRatio([Array.from(z).slice(PRIOR)], k);
  const slope = (z: readonly number[], h: number) => {
    const { cross, square } = gapMoments(z, PRIOR, h, PRIOR);
    return cross / square;
  };
  const byStart = paths.map((z, i) => ({
    date: day(starts[i].startMs),
    ratio24: ratio(z, 24),
    ratio168: ratio(z, 168),
    slope24: slope(z, 24),
    slope168: slope(z, 168),
  }));
  const random = generator('followup/reversion');
  const nulls = Array.from({ length: draws }, () => {
    const flipped = paths.map((z) => flipSigns(z, random));
    return { day: mean(flipped.map((z) => ratio(z, 24))), week: mean(flipped.map((z) => ratio(z, 168))) };
  });
  const against = (key: 'day' | 'week', actual: number) => ({
    nullMean: mean(nulls.map((n) => n[key])),
    p: (1 + nulls.filter((n) => n[key] <= actual).length) / (draws + 1),
  });
  const average = (key: 'ratio24' | 'ratio168' | 'slope24' | 'slope168') => startMean(byStart.map((r) => r[key]));
  const ratio24 = average('ratio24'),
    ratio168 = average('ratio168');
  return {
    ratio24: { ...ratio24, ...against('day', ratio24.value!) },
    ratio168: { ...ratio168, ...against('week', ratio168.value!) },
    slope24: average('slope24'),
    slope168: average('slope168'),
    largestRatio24: Math.max(...byStart.map((r) => r.ratio24)),
    byStart,
  };
}

/** Integer reserves with the given log prices and the original liquidity. */
export function repriced(books: readonly Pool[], z: ArrayLike<number>): Pool[] {
  assert(books.length === z.length);
  const reserve = (log: number) => {
    const units = Math.round(Math.exp(log) / 1e6);
    assert(units > 0 && Number.isFinite(units), 'Reserve outside the supported range');
    return BigInt(units) * 1000000n;
  };
  return books.map((b, i) => {
    const l = logDepth(b);
    return { x: reserve(l - z[i] / 2), t: reserve(l + z[i] / 2) };
  });
}

/** The regression of the later move on the level premise shares the current price on
 * both sides. Its slope on paths without any reversion shows what zero effect gives. */
export function offsetNull(starts: readonly Pick<Start, 'books'>[], draws = 80) {
  const slope = (all: readonly (readonly Pool[])[]) => {
    const rows = all.flatMap((books) =>
      Array.from({ length: 52 }, (_, k) => 6 * k).flatMap((hour) => {
        const { row } = decompose({ books: books as Pool[] }, hour, purchaseMinimum(books[PRIOR + hour], STANDARD));
        return row ? [row] : [];
      })
    );
    const x = mean(rows.map((r) => r.level)),
      y = mean(rows.map((r) => r.move));
    return (
      rows.reduce((s, r) => s + (r.level - x) * (r.move - y), 0) / rows.reduce((s, r) => s + (r.level - x) ** 2, 0)
    );
  };
  const actual = slope(starts.map((s) => s.books));
  const random = generator('followup/offset');
  const nulls = Array.from({ length: draws }, () =>
    slope(starts.map((s) => repriced(s.books, flipSigns(s.books.map(logPrice), random))))
  ).sort((a, b) => a - b);
  const cut = Math.floor(0.025 * draws);
  return {
    starts: starts.length,
    actual,
    nullMean: mean(nulls),
    low: nulls[cut],
    high: nulls[draws - 1 - cut],
    p: (1 + nulls.filter((v) => v <= actual).length) / (draws + 1),
  };
}

/** Orders, failures and pending orders of the archived reference by delay. Shorter
 * delays that never cross an hourly book carry no price risk in the archive. */
export function archivedDelays(controls: ReturnType<typeof archivedReference>['controls']) {
  const empty = () => ({ orders: 0, failed: 0, pending: 0, crossingAnHour: 0 });
  const result = { schedules: controls.length, hour: empty(), shorter: empty() };
  for (const { replay } of controls)
    for (const g of replay.outcomes)
      for (const o of g.traces) {
        const row = o.due - o.quotedAt >= HOUR ? result.hour : result.shorter;
        row.orders++;
        row.failed += Number(o.status === 'failed');
        row.pending += Number(o.status === 'pending');
        row.crossingAnHour += Number(Math.floor(o.due / HOUR) !== Math.floor(o.quotedAt / HOUR));
      }
  return result;
}
