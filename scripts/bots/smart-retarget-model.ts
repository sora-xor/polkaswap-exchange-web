/** Offline projection of Smart v22's whole-lot sale checks. A target decides
 * whether to sign. The entire credited quote then becomes the signed minimum.
 */
import assert from 'node:assert/strict';
import { impactBps } from '@/features/bot-trading/guarded-order';
import {
  hasReboundRoom,
  hasWideDay,
  minimumExitOutput,
  recoveredSmartDip,
  repeatExitMinimum,
  stressedExitFloor,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import { cadenceState } from './smart-cadence-rule';
import { forecastMs, settledClock, type ClockHistory } from './smart-continuation-rule';
import type { ExitQuote } from './smart-opportunity-rule';
import { HOUR } from './smart-passage-model';
import type { SaleOffer } from './smart-patience-rule';
import { retryBook } from './smart-relapse-model';
import { profitableHurdle } from './smart-resilience-rule';

const PRICE = 10n ** 36n,
  SLIP = 5n * 10n ** 17n,
  BPS = 10000n;
const policy = 'smart-v22';
export interface LotTerms {
  openedAt: number;
  principal: bigint;
  buyFee: bigint;
  maximum: bigint;
  first: boolean;
  gain: bigint;
  purchaseDelay: number;
  history: ClockHistory;
  ordinaryBps: bigint;
  scheduled: bigint;
}
type Book = { credit: bigint; legal: boolean; t: bigint };
export interface Projection {
  book: (h: number) => Book;
  closes: (h: number) => readonly bigint[];
}

/** Transport the historical reserve changes to the signed pool. Derive
 * signals from unscaled closes to keep sale depth out of the price history.
 */
export function reserveProjection(
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  origin: number,
  last: number
): Projection {
  assert(xs.length === 503 && ts.length === 503 && xs.every((x) => x > 0n) && ts.every((t) => t > 0n));
  assert(Number.isInteger(origin) && origin >= 24 && Number.isInteger(last) && last >= 2 && origin + last < 502);
  const prices = xs.slice(-168).map((x, i) => (x * PRICE) / ts[i + 335]);
  assert(prices.every((p) => p > 0n));
  const books: Book[] = [];
  const check = (h: number) => assert(Number.isSafeInteger(h) && h >= 0 && h <= last);
  const book = (h: number) => {
    check(h);
    if (!books[h]) {
      const x = (q.x * xs[origin + h]) / xs[origin],
        t = (q.t * ts[origin + h]) / ts[origin];
      books[h] = t ? { ...retryBook(q, x, t), t } : { credit: 0n, legal: false, t };
    }
    return books[h];
  };
  const closes = (h: number) => {
    check(h);
    while (prices.length < 168 + h) {
      const i = origin + prices.length - 167;
      const price = (prices[167] * xs[i] * ts[origin]) / (ts[i] * xs[origin]);
      assert(price > 0n);
      prices.push(price);
    }
    return prices.slice(h, h + 168);
  };
  return { book, closes };
}

/** Recompute the same timed premium and impact cap as the ordinary Smart
 * ledger. Earlier failed fees already in the cost basis enter the target once.
 */
export function scheduledSale(
  q: ExitQuote,
  lot: LotTerms,
  closes: readonly bigint[],
  t: bigint,
  at: number,
  left: number,
  paid: bigint
) {
  assert(closes.length === 168 && t >= 0n && at > lot.openedAt && left > 0);
  assert(q.basis >= lot.principal + lot.buyFee && paid >= 0n && paid + q.fee <= q.available);
  const trend = superSmartExitTrend(closes, lot.first, policy);
  const timed = minimumExitOutput(
    lot.principal,
    lot.buyFee,
    q.fee,
    policy,
    left,
    at - lot.openedAt,
    lot.first,
    lot.gain,
    trend,
    lot.maximum,
    lot.first && recoveredSmartDip(closes),
    lot.first && hasReboundRoom(closes),
    lot.first ? hasWideDay(closes) : undefined
  );
  const price = lot.first
    ? timed
    : repeatExitMinimum(timed, lot.principal, lot.buyFee, q.fee, impactBps(q.held, q.held + t), policy);
  return price + (q.basis - lot.principal - lot.buyFee) + paid;
}

/** Recheck a hypothetical quote on a closed prefix. A prior offer can lower a
 * premium only with matching costs and a confirmed, steady sale quote.
 */
export function futureSale(
  q: ExitQuote,
  lot: LotTerms,
  book: Book,
  closes: readonly bigint[],
  at: number,
  left: number,
  paid: bigint,
  clock: ClockHistory,
  prior?: SaleOffer
) {
  assert(at > clock.at && Number.isSafeInteger(at) && Number.isSafeInteger(left) && left > 0);
  const raw = scheduledSale(q, lot, closes, book.t, at, left, paid);
  const stressed = q.held * BPS > lot.ordinaryBps * (q.held + book.t);
  const covered =
    !stressed ||
    book.credit >= stressedExitFloor(lot.principal, lot.buyFee) + q.fee + q.basis - lot.principal - lot.buyFee + paid;
  const legal = book.legal && covered;
  const offer =
    legal && !stressed && left > 6 * HOUR && lot.purchaseDelay > 0
      ? { at, held: q.held, cost: q.basis + paid, fee: q.fee, minimum: book.credit }
      : undefined;
  let hurdle = raw;
  if (offer && prior && raw > offer.cost + offer.fee && book.credit > offer.cost + offer.fee) {
    const state = clock.lastMs ? { ...cadenceState(closes, clock.lastMs), lagMs: forecastMs(clock, at) } : undefined;
    hurdle = profitableHurdle(raw, offer, prior, lot.purchaseDelay, clock.at, SLIP, state);
  }
  return { offer, raw, hurdle, sign: legal && book.credit >= hurdle };
}

/** One branch of the paired forecast. Never sign during a pending receipt.
 * Count realized losses separately from inventory expiring without proceeds.
 */
export function salePath(
  q: ExitQuote,
  lot: LotTerms,
  path: Projection,
  at: number,
  remainingMs: number,
  start: 0 | 1,
  delay: 0 | 1
) {
  assert(Number.isSafeInteger(remainingMs) && remainingMs > 6 * HOUR && remainingMs <= 336 * HOUR);
  let paid = 0n,
    clock = lot.history;
  let prior: SaleOffer | undefined = lot.purchaseDelay
    ? { at, held: q.held, cost: q.basis, fee: q.fee, minimum: q.minimum }
    : undefined;
  for (let h: number = start; (h + delay) * HOUR < remainingMs && paid + q.fee <= q.available; h++) {
    const timestamp = at + h * HOUR;
    const book = path.book(h);
    if (!h) assert(book.legal && book.credit === q.minimum);
    else {
      if (!book.legal) {
        prior = undefined;
        continue;
      }
      const step = futureSale(q, lot, book, path.closes(h), timestamp, remainingMs - h * HOUR, paid, clock, prior);
      prior = step.offer;
      if (!step.sign) continue;
    }
    h += delay;
    paid += q.fee;
    const gross = path.book(h).credit;
    if (gross >= book.credit) {
      const cash = gross - paid - q.basis;
      const capped = (gross > q.minimum ? q.minimum : gross) - paid - q.basis;
      return { closed: true, profit: cash > 0n, time: h * HOUR, failed: paid - q.fee, cash, capped };
    }
    clock = settledClock(clock, timestamp, at + h * HOUR);
    prior = undefined;
  }
  const cash = -q.basis - paid;
  return { closed: false, profit: false, time: remainingMs, failed: paid, cash, capped: cash };
}

/** Distinguish the next target, an executable quote and settlement of the
 * signed amount one hour later. Hold the current target as the comparator.
 */
export function nextSale(q: ExitQuote, lot: LotTerms, path: Projection, at: number, remainingMs: number) {
  const book = path.book(1);
  const prior = lot.purchaseDelay ? { at, held: q.held, cost: q.basis, fee: q.fee, minimum: q.minimum } : undefined;
  const step = futureSale(q, lot, book, path.closes(1), at + HOUR, remainingMs - HOUR, 0n, lot.history, prior);
  const fixed = book.legal && book.credit >= q.target && book.credit > q.basis + q.fee;
  const survives = path.book(2).credit >= book.credit;
  const profitable = step.sign && book.credit > q.basis + q.fee;
  return {
    raw: step.raw,
    hurdle: step.hurdle,
    credit: book.credit,
    receipt: path.book(2).credit,
    rises: step.raw > lot.scheduled,
    falls: step.raw < lot.scheduled,
    sign: step.sign,
    fixed,
    survives,
    profitable,
  };
}
