/** Development inputs of the executable-price study: the pinned panels, stitched
 * into continuous hourly series, and every eligible offer in the archived
 * reference. Nothing else is read. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { FeeRun } from './smart-affordable-study';
import { cohortPanels } from './smart-cohort-panels';
import { CAPITAL } from './smart-fillprice-labels';
import type { History, Pool } from './smart-fillprice-model';
import { firstControls } from './smart-first-group-study';
import { HOUR, HOURS, PRIOR } from './smart-validation-replay';

export const CUTOFF = Date.UTC(2026, 11, 16, 6);
/** Last scored decision hour with at least 24 whole hours left. */
export const LAST_ANCHOR = HOURS - 1 - 24;
const BUDGET = 2n * 10n ** 18n;
const AFFORDABLE = {
  file: 'docs/reports/smart-affordable/replay.ndjson.gz',
  sha256: 'bba49d69865df254e47edeba759ff48d4b714b948dc4b5060cd4a34b44ae5a57',
};

export type Start = {
  startMs: number;
  panel: string;
  approved: boolean;
  /** 502 prior books, then the 336 books of the session. */
  books: Pool[];
};

/** Frozen disjoint starts in calendar order. */
export function primaryStarts(data: ReturnType<typeof cohortPanels>): Start[] {
  const starts = data.grants
    .filter((g) => !g.phase)
    .map(({ startMs, panel, check, market: m }) => {
      assert.equal(m.timestamps.length, PRIOR + HOURS);
      assert(m.timestamps[PRIOR] === startMs && m.timestamps.at(-1)! <= CUTOFF);
      const books = m.xorReserves.map((x, i) => Object.freeze({ x, t: m.tokenReserves[i] }));
      return { startMs, panel, approved: check.rejection === undefined, books };
    })
    .sort((a, b) => a.startMs - b.startMs);
  assert(starts.length === 14 && starts.filter((s) => s.approved).length === 10);
  return starts;
}

export type Series = { fromMs: number; books: Pool[] };

/** Merge overlapping start windows into gap-free series ending strictly before `endMs`. */
export function seriesBefore(starts: readonly Pick<Start, 'startMs' | 'books'>[], endMs: number): Series[] {
  const known = new Map<number, Pool>();
  for (const s of starts) {
    for (const [i, book] of s.books.entries()) {
      const at = s.startMs + (i - PRIOR) * HOUR;
      if (at >= endMs) break;
      const seen = known.get(at);
      if (seen) assert(seen.x === book.x && seen.t === book.t, 'Inconsistent overlap');
      else known.set(at, book);
    }
  }
  const series: Series[] = [];
  let previous = -Infinity;
  for (const at of [...known.keys()].sort((a, b) => a - b)) {
    if (at - previous !== HOUR) series.push({ fromMs: at, books: [] });
    series.at(-1)!.books.push(known.get(at)!);
    previous = at;
  }
  return series;
}

/** Completed books strictly before session hour `hour`. */
export function historyAt(start: Pick<Start, 'books'>, hour: number, length = PRIOR): History {
  const end = PRIOR + hour;
  assert(Number.isInteger(hour) && hour >= 0 && hour < HOURS && length <= end);
  const rows = start.books.slice(end - length, end);
  return { xs: rows.map((b) => b.x), ts: rows.map((b) => b.t) };
}

export type ArchivedOffer = {
  startMs: number;
  hour: number;
  /** Whole hours from the quote, which can be minutes after the book, to expiry. */
  hours: number;
  gross: bigint;
  held: bigint;
  available: bigint;
  quote: Pool;
  /** Archived absolute-level forecast, when that study recorded this offer. */
  forecast?: FeeRun['shadow'][number]['forecast'];
  sources: Set<string>;
  count: number;
};

type Control = ReturnType<typeof firstControls>[number];
export type ReferenceRun = { shadow: FeeRun['shadow']; control: Control };

/** Read the 48 primary schedules of the sealed reference, digests asserted. */
export function primaryRuns(): ReferenceRun[] {
  const raw = readFileSync(AFFORDABLE.file);
  assert.equal(createHash('sha256').update(raw).digest('hex'), AFFORDABLE.sha256);
  const runs = gunzipSync(raw, { maxOutputLength: 384 * 1024 * 1024 })
    .toString()
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as FeeRun);
  const controls = firstControls();
  assert(runs.length === 64 && controls.length === 64);
  const primary = runs.flatMap((r, i) => (r.kind === 'primary' ? [{ shadow: r.shadow, control: controls[i] }] : []));
  assert.equal(primary.length, 48);
  return primary;
}

/** Distinct eligible purchases of the reference. Includes signed bids, unsigned
 * first bids of idle groups, watch checks and queue denials. Only wallets without
 * an earlier receipt give fresh offers. Every eligible hour is kept for the
 * comparison with ordinary hours. */
export function archivedReference(starts: readonly Pick<Start, 'startMs'>[], primary: readonly ReferenceRun[]) {
  const offers = new Map<string, ArchivedOffer>();
  const hours = new Map<number, Set<number>>(starts.map((s) => [s.startMs, new Set<number>()]));
  let records = 0,
    stale = 0;
  const add = (
    source: string,
    d: { startMs: number; at: number; gross: bigint; held: bigint; x: string; t: string },
    fresh: boolean,
    forecast?: ArchivedOffer['forecast']
  ) => {
    const hour = Math.floor((d.at - d.startMs) / HOUR);
    assert(hour >= 0 && hour < HOURS);
    records++;
    hours.get(d.startMs)!.add(hour);
    if (!fresh) {
      stale++;
      return;
    }
    const left = Math.floor((d.startMs + (HOURS - 1) * HOUR - d.at) / HOUR);
    const key = [d.startMs, hour, left, d.gross, d.held, d.x, d.t].join('/');
    let offer = offers.get(key);
    if (!offer) {
      offer = {
        startMs: d.startMs,
        hour,
        hours: left,
        gross: d.gross,
        held: d.held,
        available: BUDGET,
        quote: { x: BigInt(d.x), t: BigInt(d.t) },
        sources: new Set(),
        count: 0,
      };
      offers.set(key, offer);
    }
    offer.count++;
    offer.sources.add(source);
    if (forecast) offer.forecast ??= forecast;
  };
  for (const { shadow, control } of primary) {
    const first = new Map<string, number>();
    for (const g of control.replay.outcomes)
      for (const o of g.traces) {
        const key = g.startMs + '/' + o.wallet;
        first.set(key, Math.min(first.get(key) ?? Infinity, o.quotedAt));
      }
    const unused = (d: { startMs: number; wallet: number; at: number }) =>
      !((first.get(d.startMs + '/' + d.wallet) ?? Infinity) < d.at);
    for (const d of shadow) {
      const fresh = BigInt(d.cash) === CAPITAL && BigInt(d.available) === BUDGET;
      assert.equal(fresh, unused(d));
      add(d.source, { ...d, gross: BigInt(d.gross), held: BigInt(d.held) }, fresh, d.forecast);
    }
    for (const d of control.checks)
      add('watch', { ...d, gross: BigInt(d.input), held: BigInt(d.minimum), x: d.quoteX, t: d.quoteT }, unused(d));
    for (const d of control.denials) {
      if (d.side !== 'buy') continue;
      const gross = (BigInt(d.input) * 1000n + 993n) / 994n;
      add('denied', { ...d, gross, held: BigInt(d.minimum), x: d.quoteX, t: d.quoteT }, unused(d));
    }
  }
  const list = [...offers.values()].sort(
    (a, b) => a.startMs - b.startMs || a.hour - b.hour || (a.gross < b.gross ? -1 : a.gross > b.gross ? 1 : 0)
  );
  return { offers: list, hours, records, stale, controls: primary.map((p) => p.control) };
}
