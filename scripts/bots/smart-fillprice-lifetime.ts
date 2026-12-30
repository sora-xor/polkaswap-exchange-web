/** Amendment 1 of docs/reports/smart-fillprice/protocol.md. A shipped order lives at
 * most 414 s, while the archived replay settles up to an hour later and charges the
 * failure. Bounds survival inside the real lifetime and splits the overstatement
 * into the part that charge explains and the part left at instant settlement. */
import assert from 'node:assert/strict';
import { affordableForecast } from './smart-affordable-model';
import type { cohortPanels } from './smart-cohort-panels';
import { historyAt, type ArchivedOffer, type Start } from './smart-fillprice-data';
import { levelCeiling } from './smart-fillprice-economics';
import {
  bestSale,
  CAPITAL,
  FEE,
  isolatedLot,
  levelOrigins,
  logProceeds,
  lotCeiling,
  requiredGain,
  saleHolds,
  purchaseHolds,
  saleWindow,
  STANDARD,
  type Failure,
} from './smart-fillprice-labels';
import { purchaseMinimum, type Pool, type Profile } from './smart-fillprice-model';
import { mean, startMean } from './smart-fillprice-stats';
import { HOUR, HOURS, PRIOR } from './smart-validation-replay';

/** 30 s of preparation plus a 64-block era of 6 s blocks. */
export const LIFETIME_SECONDS = 30 + 64 * 6;
const END = PRIOR + HOURS - 1;
const QUARTER = 15 * 60 * 1000;
const xor = (v: bigint) => Number(v) / 1e18;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Consecutive books on a grid longer than the order lifetime. An unchanged interval
 * keeps both minimums whole. A changed one says nothing about the first 414 s, so
 * the only defensible range is from the unchanged share to one. */
export function survivalBounds(books: readonly Pool[]) {
  assert(books.length >= 2);
  let unchanged = 0,
    purchase = 0,
    sale = 0;
  for (let i = 1; i < books.length; i++) {
    const now = books[i - 1],
      next = books[i];
    unchanged += Number(now.x === next.x && now.t === next.t);
    purchase += Number(!purchaseHolds(now, next, STANDARD));
    sale += Number(!saleHolds(now, next, purchaseMinimum(now, STANDARD), 50));
  }
  const intervals = books.length - 1;
  return {
    intervals,
    low: unchanged / intervals,
    high: 1,
    adversePurchaseEnds: purchase / intervals,
    adverseSaleEnds: sale / intervals,
  };
}

/** A1. Hourly bounds for every start and quarter-hour bounds where a tape exists. */
export function lifetimeSurvival(starts: readonly Start[], tape: ReturnType<typeof cohortPanels>['pools']) {
  const hourly = starts.map((s) => ({ date: day(s.startMs), ...survivalBounds(s.books.slice(PRIOR)) }));
  const last = starts.at(-1)!;
  const quarters: Pool[] = [];
  for (let at = last.startMs; at <= last.startMs + (HOURS - 1) * HOUR; at += QUARTER) {
    const pool = tape.get(at);
    assert(pool, 'Quarter-hour tape has a gap');
    quarters.push({ x: pool[0], t: pool[1] });
  }
  return {
    lifetimeSeconds: LIFETIME_SECONDS,
    hourly: { starts: starts.length, low: startMean(hourly.map((h) => h.low)), high: 1, byStart: hourly },
    quarterHour: { starts: 1, date: day(last.startMs), ...survivalBounds(quarters) },
  };
}

const SETTLEMENTS = ['charged', 'free', 'instant'] as const;
type Settlement = (typeof SETTLEMENTS)[number];
const MODES: Record<Settlement, { profile: Profile; failure: Failure }> = {
  charged: { profile: 'hour', failure: 'charged' },
  free: { profile: 'hour', failure: 'free' },
  instant: { profile: 'prompt', failure: 'charged' },
};

/** Telescoping split of one forecast error. The parts always add up to the total. */
export function splitError(forecast: number, realized: Record<Settlement, number>) {
  return {
    total: forecast - realized.charged,
    leftAtInstant: forecast - realized.instant,
    hourWait: realized.instant - realized.free,
    paidFailure: realized.free - realized.charged,
  };
}

/** Replay one offer under the three settlements, and rebuild its level forecast. */
export function settledOffer(start: Start, offer: ArchivedOffer) {
  const at = PRIOR + offer.hour,
    { hours } = offer;
  const launch = start.books[PRIOR];
  const past = start.books.slice(at - PRIOR, at);
  const history = historyAt(start, offer.hour);
  const archived = affordableForecast(
    {
      capitalX: launch.x,
      capitalT: launch.t,
      cash: CAPITAL,
      available: offer.available,
      gross: offer.gross,
      held: offer.held,
      timeLeftMs: hours * HOUR,
    },
    [...history.xs, offer.quote.x],
    [...history.ts, offer.quote.t]
  );
  assert(archived.reason !== 'expiry');
  const rebuilt = (profile: Profile) => {
    const caps = ([100, 50] as const).map((d) => levelCeiling(offer, launch, past, hours, d, profile).retry);
    return caps.reduce((a, b) => (a === null || b === null ? null : a < b ? a : b));
  };
  const same = rebuilt('hour');
  assert.equal(same === null ? null : String(same), archived.retry, 'Rebuilt level model differs from the archive');
  const minimum = requiredGain(launch, start.books[END]);
  const books = start.books.slice(at, at + hours + 1);
  const settled = Object.fromEntries(
    SETTLEMENTS.map((name) => {
      const { profile, failure } = MODES[name];
      const lot = isolatedLot(offer, books, 50, profile, false, failure);
      const cash = lot.proceeds - BigInt(lot.paid) * FEE;
      return [
        name,
        {
          ceiling: xor(lotCeiling(lot, minimum, offer.available, 1) ?? 0n),
          cash: xor(cash),
          filled: lot.filled,
          sold: lot.sold,
          failures: lot.paid - Number(lot.filled) - Number(lot.sold),
          dual: lot.sold && cash >= minimum,
        },
      ];
    })
  ) as Record<
    Settlement,
    { ceiling: number; cash: number; filled: boolean; sold: boolean; failures: number; dual: boolean }
  >;
  const instant = rebuilt('prompt');
  // The proceeds side: average log proceeds of the origins against both realized bests.
  const best = (profile: Profile) => {
    const exit = bestSale(start.books, offer.held, 50, profile, ...saleWindow(at, hours, profile));
    return exit && logProceeds(offer.held, start.books[exit.index], 50).value;
  };
  const origins = levelOrigins(past, offer.held, hours, 50, 'hour').flatMap((exit) =>
    exit ? [logProceeds(offer.held, past[exit.index], 50).value] : []
  );
  const slow = best('hour'),
    fast = best('prompt');
  const forecast = xor(BigInt(archived.retry ?? '0'));
  return {
    startMs: offer.startMs,
    hour: offer.hour,
    accepted: archived.enter,
    forecast,
    likeForLike: xor(instant ?? 0n) - settled.instant.ceiling,
    instantForecast: xor(instant ?? 0n),
    settled,
    split: splitError(forecast, {
      charged: settled.charged.ceiling,
      free: settled.free.ceiling,
      instant: settled.instant.ceiling,
    }),
    proceeds:
      slow === null || fast === null || !origins.length
        ? null
        : { total: mean(origins) - slow, leftAtInstant: mean(origins) - fast, hourWait: fast - slow },
  };
}

type Row = ReturnType<typeof settledOffer>;

/** Start-equal means over distinct offer hours, with counts behind them. */
export function summarizeSettlement(rows: readonly Row[]) {
  const by = (list: readonly Row[], pick: (r: Row) => number) =>
    startMean(
      [...Map.groupBy(list, (r) => r.startMs)]
        .sort(([a], [b]) => a - b)
        .map(([, g]) => mean([...Map.groupBy(g, (r) => r.hour).values()].map((h) => mean(h.map(pick)))))
    );
  const split = {
    total: by(rows, (r) => r.split.total),
    leftAtInstant: by(rows, (r) => r.split.leftAtInstant),
    hourWait: by(rows, (r) => r.split.hourWait),
    paidFailure: by(rows, (r) => r.split.paidFailure),
  };
  const known = rows.filter((r) => r.proceeds !== null);
  const artefact = (split.hourWait.value ?? 0) + (split.paidFailure.value ?? 0);
  return {
    offers: rows.length,
    hours: new Set(rows.map((r) => r.startMs + '/' + r.hour)).size,
    starts: new Set(rows.map((r) => r.startMs)).size,
    forecast: by(rows, (r) => r.forecast),
    ceilings: split,
    artefactShare: split.total.value ? artefact / split.total.value : null,
    mainly: split.total.value ? (2 * artefact > split.total.value ? 'artefact' : 'forecast') : null,
    likeForLike: { forecast: by(rows, (r) => r.instantForecast), error: by(rows, (r) => r.likeForLike) },
    proceeds: {
      offers: known.length,
      total: by(known, (r) => r.proceeds!.total),
      leftAtInstant: by(known, (r) => r.proceeds!.leftAtInstant),
      hourWait: by(known, (r) => r.proceeds!.hourWait),
    },
    settlements: Object.fromEntries(
      SETTLEMENTS.map((name) => {
        const count = (test: (s: Row['settled'][Settlement]) => boolean) =>
          rows.filter((r) => test(r.settled[name])).length;
        return [
          name,
          {
            ceiling: by(rows, (r) => r.settled[name].ceiling),
            net: by(rows, (r) => r.settled[name].cash),
            misses: count((s) => !s.filled),
            open: count((s) => s.filled && !s.sold),
            chargedFailures: rows.reduce((n, r) => n + r.settled[name].failures, 0),
            dual: count((s) => s.dual),
          },
        ];
      })
    ),
  };
}

/** A2 for every distinct fresh offer and for those the absolute model accepted. */
export function settlementSplit(starts: readonly Start[], offers: readonly ArchivedOffer[]) {
  const byStart = new Map(starts.map((s) => [s.startMs, s]));
  const rows = offers.map((o) => settledOffer(byStart.get(o.startMs)!, o));
  const accepted = rows.filter((r) => r.accepted);
  return {
    eligible: summarizeSettlement(rows),
    accepted: accepted.length ? summarizeSettlement(accepted) : null,
    byStart: [...Map.groupBy(rows, (r) => r.startMs)]
      .sort(([a], [b]) => a - b)
      .map(([startMs, g]) => ({
        date: day(startMs),
        offers: g.length,
        hours: new Set(g.map((r) => r.hour)).size,
        accepted: g.filter((r) => r.accepted).length,
        ...Object.fromEntries(
          (['total', 'leftAtInstant', 'hourWait', 'paidFailure'] as const).map((k) => [
            k,
            mean([...Map.groupBy(g, (r) => r.hour).values()].map((h) => mean(h.map((r) => r.split[k])))),
          ])
        ),
      })),
  };
}
