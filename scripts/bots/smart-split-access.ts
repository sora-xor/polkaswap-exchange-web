/** Two-stage opening forecast. Only the first stage decides if and when a bid is signed.
 * The receipt model is built from the real trailing books before any projected path is passed in.
 */
import assert from 'node:assert/strict';
import { bidImpactLimit, requiresLowImpact } from '@/features/bot-trading/quote-target';
import { saleBounds, supportedLot, type executableBid } from './smart-next-model';
import { confirmsQuote, trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { HOUR } from './smart-window-model';

const LAST = 502;
const RATE = 10n ** 20n;
type Book = Parameters<typeof executableBid>[2];
type Pool = ReturnType<Book>;
type Series = readonly bigint[];
export type SplitBid = Parameters<typeof executableBid>[0] & { admitted: boolean; target: bigint };

/** A skipped admission may recur at the next stable, legal quote. A fresh signal
 * needs the ordinary target, two confirmations and recent half-depth sales with
 * room for a failed sale fee. Only an active watch can bridge the first hour.
 */
export function signingModel(q: SplitBid, xs: Series, ts: Series, terms: RecoveryTerms) {
  const { costs: c, remainingMs, limitBps, lotCap } = terms;
  assert(xs.length === LAST + 1 && ts.length === xs.length);
  assert(terms.opening && q.input > 0n && q.input <= terms.ceiling && q.minimum <= lotCap);
  assert(q.target >= q.floor && q.minimum >= q.floor && q.floor > 0n && limitBps > 0n && limitBps <= 500n);
  const net = (q.input * (RATE - c.buyRate)) / RATE;
  const limit = limitBps * BigInt(bidImpactLimit('smart-v22', q.input, c.buyFee + c.sellFee));
  const enlarged = requiresLowImpact('smart-v22', terms.maximum, q.input, true);
  const bounds = saleBounds(q.input + c.sellFee, terms);
  const history = xs.slice(0, LAST).map((x, i) => bounds({ x, t: ts[i] }));
  return (book: Book) => {
    const forward: ReturnType<typeof bounds>[] = [];
    const exit = (i: number) => (i < 0 ? history[LAST + i] : (forward[i] ??= bounds(book(i))));
    let prior = q.watching ? q.minimum : 0n;
    for (let h = 1; remainingMs - h * HOUR > 24 * HOUR; h++) {
      const { x, t } = book(h);
      const gross = (net * t) / (x + net);
      const price = (gross * (RATE - c.slip)) / RATE;
      if (
        price < q.floor ||
        gross > lotCap ||
        net * 1000000n > limit * (x + net) ||
        (enlarged && 40n * net > x + net)
      ) {
        prior = 0n;
        continue;
      }
      if (h === 1 && q.admitted && confirmsQuote(q.minimum, price, HOUR, c.slip)) return h;
      if (price < q.target || !supportedLot(price, h, remainingMs - h * HOUR, exit)) {
        prior = 0n;
        continue;
      }
      if (confirmsQuote(prior, price, HOUR, c.slip)) return h;
      prior = price;
    }
    return null;
  };
}

/** Preserve exact equality and the direction either side of the signing band. */
export function moveClass(previous: bigint, current: bigint, elapsed: number, slip: bigint) {
  assert(previous > 0n && current > 0n && elapsed > 0 && elapsed <= HOUR);
  if (previous === current) return 0;
  const lower = previous < current ? previous : current;
  const magnitude = (previous + current - 2n * lower) * BigInt(HOUR) * RATE > lower * slip * BigInt(elapsed) ? 2 : 1;
  return current > previous ? magnitude : -magnitude;
}

/** First matching signal per 24-hour block. Include only receipts strictly before
 * the latest close. Omit the block containing the projected one-hour transition.
 * A uniform beta prior supplies one miss and one fill. Excess DAI is a fill with
 * stranded principal, separate from a missed minimum that pays only the fee.
 */
export function receiptModel(q: SplitBid, xs: Series, ts: Series, terms: RecoveryTerms) {
  assert(xs.length === LAST + 1 && ts.length === xs.length);
  const { costs, lotCap } = terms;
  const bid = ({ x, t }: Pool) => trailingBid(q.input, x, t, costs);
  const price = xs.map((x, i) => bid({ x, t: ts[i] }));
  const state = (a: bigint, b: bigint, elapsed = HOUR) => moveClass(a, b, elapsed, costs.slip);
  const block = (i: number) => Math.floor((LAST - 2 - i) / 24);
  const examples = new Map<number, Map<number, number>>();
  for (let i = 1; i + 1 < LAST; i++) {
    const k = state(price[i - 1], price[i]);
    const byDay = examples.get(k) ?? new Map<number, number>();
    if (!byDay.has(block(i))) byDay.set(block(i), i);
    examples.set(k, byDay);
  }
  return (book: Book, origin: number, sign: number) => {
    assert(Number.isInteger(sign) && sign >= 0 && Number.isInteger(origin) && origin > 0 && origin + sign + 1 < LAST);
    const pool = book(sign);
    const minimum = bid(pool);
    assert(minimum > 0n && minimum <= lotCap);
    if (!sign) assert.equal(minimum, q.minimum);
    const previous = sign ? bid(book(sign - 1)) : price[LAST - Number(q.elapsedMs === HOUR)];
    const k = state(previous, minimum, sign ? HOUR : q.elapsedMs);
    let days = 0,
      stale = 0,
      excess = 0;
    for (const [day, i] of examples.get(k) ?? []) {
      if (day === block(origin + sign)) continue;
      const x = (pool.x * xs[i + 1]) / xs[i],
        t = (pool.t * ts[i + 1]) / ts[i];
      const received = x && t ? bid({ x, t }) : 0n;
      days++;
      if (received < minimum) stale++;
      else if (received > lotCap) excess++;
    }
    return { days, stale, excess };
  };
}
