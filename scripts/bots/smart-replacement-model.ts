/** Paper-only counterfactual. Stop at the first new signature, even if it
 * fails. Later recoveries cannot turn that first failure into a success.
 */
import assert from 'node:assert/strict';
import type { ExitQuote } from './smart-opportunity-rule';
import { HOUR } from './smart-passage-model';
import type { SaleOffer } from './smart-patience-rule';
import { retryBook } from './smart-relapse-model';
import { futureSale, reserveProjection, type LotTerms, type Projection } from './smart-retarget-model';

const END = 502,
  DAY = 24,
  BPS = 10000n;
const abs = (v: bigint) => (v < 0n ? -v : v);

/** Match the last hourly changes in whole-lot proceeds and DAI reserves.
 * Select by the historical prefix alone. Each matched book and all 25
 * subsequent hourly books are exclusive to that origin.
 */
export function replacementOrigins(q: ExitQuote, xs: readonly bigint[], ts: readonly bigint[], cutoff: number) {
  assert(xs.length === END + 1 && ts.length === END + 1 && xs.every((v) => v > 0n) && ts.every((v) => v > 0n));
  assert(Number.isSafeInteger(cutoff) && cutoff > 0 && cutoff < END);
  const books = xs.map((x, i) => retryBook(q, (q.x * x) / xs[END], (q.t * ts[i]) / ts[END]));
  assert(books[END].legal && books[END].credit === q.minimum);
  const change = (v: bigint, prev: bigint) => (BPS * (v - prev)) / prev;
  const move = (i: number) => change(books[i].credit, books[i - 1].credit);
  const depth = (i: number) => change(ts[i], ts[i - 1]);
  if (!books[END - 1].credit) return [];
  const price = move(END),
    reserve = depth(END);
  const ranked: { index: number; distance: bigint }[] = [];
  for (let i = DAY; i + DAY + 1 < cutoff; i++) {
    if (!books[i].legal || !books[i - 1].credit) continue;
    ranked.push({ index: i, distance: abs(move(i) - price) + abs(depth(i) - reserve) });
  }
  ranked.sort((a, b) => (a.distance === b.distance ? b.index - a.index : a.distance < b.distance ? -1 : 1));
  const indices: number[] = [];
  for (const { index } of ranked) if (indices.every((i) => Math.abs(i - index) > DAY + 1)) indices.push(index);
  return indices;
}

export type Signature = { hour: number; minimum: bigint; late: bigint | null; impactBps: number };
/** Price the current retry or the first replacement within a day. Earlier
 * quotes condition the hurdle, never the eventual receipt. A settlement at
 * expiry is unobserved and cannot be credited or charged.
 */
export function firstSignature(
  q: ExitQuote,
  lot: LotTerms,
  path: Projection,
  at: number,
  left: number,
  skip: boolean
): Signature | null {
  assert(Number.isSafeInteger(at) && Number.isSafeInteger(left) && left > 6 * HOUR && left <= 336 * HOUR);
  let prior: SaleOffer | undefined = lot.purchaseDelay
    ? { at, held: q.held, cost: q.basis, fee: q.fee, minimum: q.minimum }
    : undefined;
  for (let h = skip ? 1 : 0; h <= DAY && h * HOUR < left; h++) {
    const b = path.book(h);
    if (!h) assert(b.legal && b.credit === q.minimum);
    else {
      if (!b.legal) {
        prior = undefined;
        continue;
      }
      const sale = futureSale(q, lot, b, path.closes(h), at + h * HOUR, left - h * HOUR, 0n, lot.history, prior);
      prior = sale.offer;
      if (!sale.sign) continue;
    }
    return {
      hour: h,
      minimum: b.credit,
      late: (h + 1) * HOUR < left ? path.book(h + 1).credit : null,
      impactBps: Number((BPS * q.held) / (q.held + b.t)),
    };
  }
  return null;
}

/** Delay-weight one signature. Value the first attempt only, at most at
 * today's guaranteed quote. An unsold lot produces no sale proceeds and
 * carries its existing basis on either side of the paired cash comparison.
 */
export function attemptValue(q: ExitQuote, order: Signature | null) {
  const hour = BigInt(HOUR),
    lag = BigInt(q.lagMs);
  assert(lag > 0n && lag <= hour && q.fee > 0n && q.basis > 0n && q.minimum > q.basis + q.fee);
  const r = { signed: 0n, pending: 0n, failed: 0n, filled: 0n, profit: 0n, lateFill: 0n, cash: -hour * q.basis };
  if (!order) return r;
  const { minimum, late } = order;
  assert(minimum > 0n && (late === null || late >= 0n));
  r.signed = hour;
  r.pending = late === null ? lag : 0n;
  r.failed = late !== null && late < minimum ? lag : 0n;
  r.lateFill = late !== null && late >= minimum ? hour : 0n;
  r.filled = hour - r.failed - r.pending;
  const credit = (gross: bigint, weight: bigint) => {
    if (gross > q.basis + q.fee) r.profit += weight;
    r.cash += weight * (gross < q.minimum ? gross : q.minimum);
  };
  credit(minimum, hour - lag);
  if (late !== null && late >= minimum) credit(late, lag);
  r.cash -= q.fee * (hour - r.pending);
  return r;
}

export type Pair = { index: number; now: Signature; later: Signature | null };
/** Replay both sides on the same visible pool and future reserve changes. */
export function replacementPairs(
  q: ExitQuote,
  lot: LotTerms,
  xs: readonly bigint[],
  ts: readonly bigint[],
  cutoff: number,
  at: number,
  left: number
): Pair[] {
  return replacementOrigins(q, xs, ts, cutoff).map((index) => {
    const path = reserveProjection(q, xs, ts, index, DAY + 1);
    const now = firstSignature(q, lot, path, at, left, false);
    assert(now);
    return { index, now, later: firstSignature(q, lot, path, at, left, true) };
  });
}
