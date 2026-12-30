/** Post-score only. Grade one-hour delayed proposals on the original Screen histories. */
import assert from 'node:assert/strict';
import type { nextTiming } from './smart-next-model';
import { HOUR } from './smart-window-model';

export type SplitForecast = ReturnType<typeof nextTiming>['summary'] & { conditionalBps: number | null };
export type SplitPoint = {
  start: number;
  at: number;
  horizon: number;
  bidAt: number | null;
  fillAt: number | null;
  next: SplitForecast;
  split: SplitForecast;
};
type Sample = readonly SplitPoint[];
type Model = 'next' | 'split';
type Indicator = (r: SplitPoint) => boolean;
type Estimate = (f: SplitForecast) => number;

/** A paid miss can be followed by a later purchase. Only the first signature
 * and its own receipt count for the probability scores. A recovery still
 * shortens the elapsed time to a filled purchase or expiry.
 */
export function gradeSplit(rows: Sample) {
  const signed = (r: SplitPoint) => r.bidAt !== null;
  const filled = (r: SplitPoint) => r.bidAt !== null && r.fillAt === r.bidAt + HOUR;
  const elapsed = (r: SplitPoint) => (r.fillAt === null ? r.horizon : r.fillAt - r.at);
  const sign = (f: SplitForecast) => (10000 - f.unsignedBps) / 10000;
  const fill = (f: SplitForecast) => f.fillBps / 10000;
  const conditional = (f: SplitForecast) => (f.conditionalBps ?? 5000) / 10000;
  for (const r of rows) {
    assert(Number.isSafeInteger(r.start) && Number.isSafeInteger(r.at) && r.start <= r.at);
    assert(Number.isSafeInteger(r.horizon) && r.horizon > 24 * HOUR && r.horizon <= 336 * HOUR);
    const end = r.at + r.horizon;
    assert(Number.isSafeInteger(end));
    assert(r.bidAt === null || (Number.isSafeInteger(r.bidAt) && r.bidAt > r.at && r.bidAt + HOUR < end));
    assert(
      r.fillAt === null ||
        (Number.isSafeInteger(r.fillAt) && r.bidAt !== null && r.fillAt >= r.bidAt + HOUR && r.fillAt < end)
    );
    for (const f of [r.next, r.split]) {
      assert(Number.isSafeInteger(f.fillOrExpiryMs) && f.fillOrExpiryMs > 0 && f.fillOrExpiryMs <= r.horizon);
      const { unsignedBps, staleBps, fillBps, conditionalBps } = f;
      assert(
        [unsignedBps, staleBps, fillBps, conditionalBps === null ? 0 : conditionalBps].every(
          (b) => Number.isInteger(b) && b >= 0 && b <= 10000
        )
      );
      assert.equal(conditionalBps === null, unsignedBps === 10000);
      // The three unconditional masses and the conditional estimate are truncated separately.
      const total = unsignedBps + staleBps + fillBps;
      assert(total >= 9998 && total <= 10000);
      assert(Math.abs((10000 - unsignedBps) * (conditionalBps ?? 0) - 10000 * fillBps) <= 20000);
    }
  }

  const bids = rows.filter(signed);
  const shared = bids.filter((r) => r.next.conditionalBps !== null && r.split.conditionalBps !== null);
  // Rebuild the groups after filtering. Each represented quote hour has one vote in that sample.
  const average = (data: Sample, perHour: boolean) => {
    const groups = perHour ? [...Map.groupBy(data, (r) => r.at).values()] : data.map((r) => [r]);
    return (value: (r: SplitPoint) => number) =>
      groups.reduce((s, g) => s + g.reduce((n, r) => n + value(r), 0) / g.length, 0) / groups.length;
  };
  const score = (perHour: boolean) => {
    if (!rows.length) return null;
    const mean = average(rows, perHour);
    const metric = (data: Sample, actual: Indicator, estimate: Estimate) => {
      if (!data.length) return null;
      const avg = average(data, perHour);
      const model = (k: Model) => ({
        mean: avg((r) => estimate(r[k])),
        brier: avg((r) => (estimate(r[k]) - Number(actual(r))) ** 2),
      });
      return { observed: avg((r) => Number(actual(r))), next: model('next'), split: model('split') };
    };
    const time = (k: Model) => ({
      hours: mean((r) => r[k].fillOrExpiryMs / HOUR),
      absoluteHours: mean((r) => Math.abs(elapsed(r) - r[k].fillOrExpiryMs) / HOUR),
    });
    // When one model projects no signature, its conditional estimate is unavailable.
    // Use 1/2 for that missing factor only in the all-bid and hybrid diagnostics.
    const hybrid = (s: Model, c: Model) => mean((r) => (sign(r[s]) * conditional(r[c]) - Number(filled(r))) ** 2);
    return {
      sign: metric(rows, signed, sign),
      conditional: metric(shared, filled, conditional),
      neutral: metric(bids, filled, conditional),
      fill: metric(rows, filled, fill),
      missed: metric(
        rows,
        (r) => signed(r) && !filled(r),
        (f) => f.staleBps / 10000
      ),
      hybrids: { splitSignBrier: hybrid('split', 'next'), splitConditionalBrier: hybrid('next', 'split') },
      time: {
        hours: mean((r) => elapsed(r) / HOUR),
        expiryOnlyError: mean((r) => (r.horizon - elapsed(r)) / HOUR),
        next: time('next'),
        split: time('split'),
      },
    };
  };
  const hours = (data: Sample) => new Set(data.map((r) => r.at)).size;
  const calibration = (k: Model) => {
    const bands = (data: Sample, actual: Indicator, estimate: Estimate) =>
      [0, 2500, 5000, 7500].map((lower) => {
        const group = data.filter((r) => {
          const p = estimate(r[k]);
          return p >= lower / 10000 && (lower === 7500 || p < (lower + 2500) / 10000);
        });
        const summary = (perHour: boolean) => {
          if (!group.length) return null;
          const avg = average(group, perHour);
          return { predicted: avg((r) => estimate(r[k])), observed: avg((r) => Number(actual(r))) };
        };
        return {
          lower,
          proposals: group.length,
          hours: hours(group),
          perHour: summary(true),
          perProposal: summary(false),
        };
      });
    return {
      sign: bands(rows, signed, sign),
      conditional: bands(shared, filled, conditional),
      fill: bands(rows, filled, fill),
    };
  };
  const fills = bids.filter(filled).length;
  return {
    proposals: rows.length,
    starts: new Set(rows.map((r) => r.start)).size,
    hours: hours(rows),
    unsigned: rows.length - bids.length,
    signed: bids.length,
    signedHours: hours(bids),
    fills,
    stale: bids.length - fills,
    recovered: bids.filter((r) => !filled(r) && r.fillAt !== null).length,
    coverage: {
      next: bids.filter((r) => r.next.conditionalBps !== null).length,
      split: bids.filter((r) => r.split.conditionalBps !== null).length,
      shared: shared.length,
      sharedHours: hours(shared),
    },
    perHour: score(true),
    perProposal: score(false),
    calibration: { next: calibration('next'), split: calibration('split') },
  };
}
/** Diagnostic only. Give each proposal hour one vote and remove each UTC
 * quote date in turn. No forecast or account is recomputed on a reduced sample.
 */
export function splitWindows(rows: readonly SplitPoint[]) {
  const grade = (data: readonly SplitPoint[], yes: Indicator, estimate: Estimate) => {
    if (!data.length) return null;
    const groups = [...Map.groupBy(data, (r) => r.at)];
    const scores = groups.map(([at, g]) => {
      const mean = (f: (r: SplitPoint) => number) => g.reduce((n, r) => n + f(r), 0) / g.length;
      const brier = (k: Model) => mean((r) => (estimate(r[k]) - Number(yes(r))) ** 2);
      return {
        day: Math.floor(at / (24 * HOUR)),
        observed: mean((r) => Number(yes(r))),
        next: brier('next'),
        split: brier('split'),
      };
    });
    const mean = (k: 'observed' | 'next' | 'split') => scores.reduce((n, r) => n + r[k], 0) / scores.length;
    const days = Map.groupBy(scores, (r) => r.day);
    const sum = scores.reduce((n, r) => n + r.next - r.split, 0);
    const drop =
      days.size > 1
        ? Array.from(
            days.values(),
            (group) => (sum - group.reduce((n, r) => n + r.next - r.split, 0)) / (scores.length - group.length)
          )
        : [];
    return {
      hours: groups.length,
      days: days.size,
      observed: mean('observed'),
      next: mean('next'),
      split: mean('split'),
      minGain: drop.length ? Math.min(...drop) : null,
      maxGain: drop.length ? Math.max(...drop) : null,
    };
  };
  const signed = rows.filter(
    (r) => r.bidAt !== null && r.split.conditionalBps !== null && r.next.conditionalBps !== null
  );
  const byHour = [1, 2, 24, 168].map((hours, i) => {
    const p = (f: SplitForecast) => {
      const w = f.byHour[i];
      assert.equal(w.hours, hours);
      return w;
    };
    return {
      hours,
      sign: grade(
        rows,
        (r) => r.bidAt !== null && r.bidAt - r.at <= hours * HOUR,
        (f) => p(f).signBps / 10000
      ),
      fill: grade(
        rows,
        (r) => r.bidAt !== null && r.fillAt === r.bidAt + HOUR && r.fillAt - r.at <= hours * HOUR,
        (f) => p(f).fillBps / 10000
      ),
    };
  });
  return {
    byHour,
    sign: grade(
      rows,
      (r) => r.bidAt !== null,
      (f) => 1 - f.unsignedBps / 10000
    ),
    fill: grade(
      rows,
      (r) => r.bidAt !== null && r.fillAt === r.bidAt + HOUR,
      (f) => f.fillBps / 10000
    ),
    conditional: grade(
      signed,
      (r) => r.fillAt === r.bidAt! + HOUR,
      (f) => f.conditionalBps! / 10000
    ),
  };
}
