/** Independent perturbation test of the two causal forecasters. Everything recorded after the
 * decision is replaced by noise and the forecasts are computed again. A causal forecast cannot
 * change, and the labels must. Written by the verifier and not derived from the authors' tests.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
 *     scripts/bots/smart-viability-verify-causality.ts > causality.json
 *
 * Reads the pinned development panels and the archived reference only. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { cohortPanels } from './smart-cohort-panels';
import { archivedReference, primaryRuns, primaryStarts, type Start } from './smart-fillprice-data';
import { offerRows, walkForward } from './smart-fillprice-evaluate';
import { bidAt, panelBooks } from './smart-hazard-evaluate';
import { HazardModel, STRESS, type Assumptions, type Form } from './smart-hazard-model';
import { approvedSessions } from './smart-hazard-outcomes';
import { GRID, SHIPPED, type Books } from './smart-hazard-paths';
import { HOUR, PRIOR } from './smart-validation-replay';

type Pool = { x: bigint; t: bigint };

/** Reproducible integers in [1, 1000] from a time and a seed. */
export function noise(at: number, seed: number) {
  let h = (Math.floor(at / 1000) ^ (seed * 0x9e3779b1)) >>> 0;
  for (let i = 0; i < 3; i++) h = Math.imul(h ^ (h >>> 15), 0x85ebca6b + i) >>> 0;
  return BigInt((h % 1000) + 1);
}

/** Replace one book by unrelated reserves. The factor lies between 1/4 and about 5. */
export const garbled = ({ x, t }: Pool, at: number, seed: number): Pool => ({
  x: (x * (50n + noise(at, seed))) / 200n,
  t: (t * (50n + noise(at, seed + 7))) / 200n,
});

/** Garble every book strictly after `cut`. Equal times stay equal in overlapping windows. */
export const cutStarts = (starts: readonly Start[], cut: number, seed: number): Start[] =>
  starts.map((s) => ({
    ...s,
    books: s.books.map((b, i) => {
      const at = s.startMs + (i - PRIOR) * HOUR;
      return at > cut ? garbled(b, at, seed) : b;
    }),
  }));

/** Garble every hourly book at or after `cut`. */
export const cutBooks = (books: readonly Books[], cut: number, seed: number): Books[] =>
  books.map((b) => {
    const pools = b.xs.map((x, i) => {
      const at = b.start + i * HOUR;
      const pool = { x, t: b.ts[i] };
      return at >= cut ? garbled(pool, at, seed) : pool;
    });
    return { start: b.start, xs: pools.map((p) => p.x), ts: pools.map((p) => p.t) };
  });

const text = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v));

/** Walk forward twice and compare every forecast made at or before the cut. */
export function fillpriceCut(starts: readonly Start[], index: number, hour: number, seed: number, count = 60) {
  const own = starts.slice(0, index + 1);
  const cut = starts[index].startMs + hour * HOUR;
  const a = walkForward(own, count),
    b = walkForward(cutStarts(own, cut, seed), count);
  let forecasts = 0,
    changed = 0,
    later = 0,
    labels = 0;
  const visit = (p: unknown, q: unknown, startMs: number, e: number, x: unknown, y: unknown) => {
    const early = startMs + e * HOUR <= cut;
    const differs = text(p) !== text(q);
    if (early) {
      forecasts++;
      changed += Number(differs);
      labels += Number(text(x) !== text(y));
    } else later += Number(differs);
  };
  for (const key of ['purchase', 'sale', 'quiet'] as const) {
    const left = a[key],
      right = b[key];
    const seen = new Map<number, number>();
    left.forEach((r, i) => {
      const e = seen.get(r.startMs) ?? 0;
      seen.set(r.startMs, e + 1);
      visit(r.p, right[i].p, r.startMs, e, r.event, right[i].event);
    });
  }
  const passages = [
    ...Object.keys(a.events).map((k) => [a.events[k], b.events[k]] as const),
    [
      a.values.map((v) => ({ startMs: v.startMs, p: v.q, event: v.outcome })),
      b.values.map((v) => ({ startMs: v.startMs, p: v.q, event: v.outcome })),
    ] as const,
  ];
  for (const [left, right] of passages) {
    const seen = new Map<number, number>();
    left.forEach((r, i) => {
      const e = seen.get(r.startMs) ?? 0;
      seen.set(r.startMs, e + 6);
      visit(r.p, right[i].p, r.startMs, e, r.event, right[i].event);
    });
  }
  const params = own.every((s) => text(a.params.get(s.startMs)) === text(b.params.get(s.startMs)));
  return { start: starts[index].startMs, hour, forecasts, changed, params, labelsChanged: labels, laterChanged: later };
}

const FORMS: readonly Form[] = ['state', 'markov', 'frailty', 'independent', 'pooled'];

/** Forecast one bid on the full history and on a history garbled from its own hour on. */
export function hazardCut(
  books: readonly Books[],
  bid: Parameters<HazardModel['forecasts']>[0],
  seed: number,
  assume: Assumptions = STRESS
) {
  const cut = Math.floor(bid.at / HOUR) * HOUR;
  const a = new HazardModel(books).forecasts(bid, FORMS, assume);
  const b = new HazardModel(cutBooks(books, cut, seed)).forecasts(bid, FORMS, assume);
  // One hour less of history must be visible, or the test could not detect a late cut.
  const c = new HazardModel(cutBooks(books, cut - HOUR, seed)).forecasts(bid, FORMS, assume);
  assert(a.ready && b.ready && c.ready);
  return { same: text(a) === text(b), sensitive: text(a) !== text(c) };
}

/** Two order lives that differ only in the chance of a free expiry, on a fresh and on a reused model. */
export function expiryCache(books: readonly Books[], bid: Parameters<HazardModel['forecasts']>[0]) {
  const forecast = (model: HazardModel, delay: Assumptions['delay']) => {
    const f = model.forecast(bid, 'pooled', { ...STRESS, delay });
    assert(f.ready);
    return f.expected;
  };
  const shared = new HazardModel(books);
  const first = forecast(shared, SHIPPED.mixed),
    reused = forecast(shared, SHIPPED.half),
    fresh = forecast(new HazardModel(books), SHIPPED.half);
  return { mixed: first, halfOnReusedModel: reused, halfOnFreshModel: fresh, stale: reused !== fresh };
}

/** Run every check on the development panels. */
export function causalityReport() {
  const data = cohortPanels();
  const starts = primaryStarts(data);
  const note = (message: string) => process.stderr.write(new Date().toISOString() + ' ' + message + '\n');
  note('fill price walk forward');
  const fillprice = [
    [3, 100],
    [8, 17],
    [13, 240],
  ].map(([index, hour], i) => fillpriceCut(starts, index, hour, i + 1));
  note('fill price offers');
  const params = walkForward(starts, 2).params;
  const { offers } = archivedReference(starts, primaryRuns());
  const picked = offers.filter((_, i) => i % 9 === 4);
  const view = (r: ReturnType<typeof offerRows>[number]) => text([r.gain, r.buffered, r.retry, r.wins, r.regime]);
  const offerChecks = picked.map((o, i) => {
    const cut = o.startMs + o.hour * HOUR;
    const [a] = offerRows(starts, [o], params, 200),
      [b] = offerRows(cutStarts(starts, cut, 50 + i), [o], params, 200);
    return { same: view(a) === view(b), realizedChanged: text(a.realized) !== text(b.realized) };
  });
  note('hazard');
  const sessions = approvedSessions(data.grants),
    books = panelBooks(data.grants);
  const gross = 1090000000000000000n;
  const cells: Assumptions[] = [
    STRESS,
    { ...STRESS, delay: SHIPPED.limit },
    { ...STRESS, delay: GRID.mixed, execution: { depth: 100, haircut: 25, persistent: true } },
  ];
  const hazard = sessions.flatMap((s, i) =>
    [3 + 7 * i, 150 + 5 * i, 329 - 9 * i].map((hour, j) =>
      hazardCut(books, bidAt(s, hour, gross), 10 * i + j, cells[(i + j) % cells.length])
    )
  );
  // The forecast for one assumption set must not depend on what else the model was asked.
  const bid = bidAt(sessions[5], 90, gross);
  const plain = text(new HazardModel(books).forecasts(bid, FORMS));
  const busy = new HazardModel(books);
  for (const a of cells.slice(1)) busy.forecasts(bid, FORMS, a);
  busy.forecasts({ ...bid, gross: 2n * gross }, FORMS);
  const isolated = text(busy.forecasts(bid, FORMS)) === plain;
  note('done');
  return {
    fillprice,
    offers: {
      checked: offerChecks.length,
      unchanged: offerChecks.filter((o) => o.same).length,
      realizedChanged: offerChecks.filter((o) => o.realizedChanged).length,
    },
    hazard: {
      bids: hazard.length,
      unchanged: hazard.filter((h) => h.same).length,
      sensitiveToTheLastHour: hazard.filter((h) => h.sensitive).length,
      isolated,
      expiryCache: expiryCache(books, bid),
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(
    JSON.stringify(causalityReport(), (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n'
  );
}
