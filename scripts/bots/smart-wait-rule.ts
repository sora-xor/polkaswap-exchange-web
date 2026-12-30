/** Paper-only comparison of signing now with rechecking one hour later. All cash is in XOR base units. */
import assert from 'node:assert/strict';
import { bidImpactLimit } from '@/features/bot-trading/quote-target';
import { confirmOpening, confirmTiming, type ConfirmOpening } from './smart-confirm-rule';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';

const HOUR = 3_600_000;
const DAY = 24;
const RATE = 10n ** 20n;
type Book = { x: bigint; t: bigint };
type Bid = Parameters<typeof confirmOpening>[0];
type Clock = Parameters<typeof confirmOpening>[3];
type Action = {
  cash: bigint;
  area: bigint;
  failures: number;
  state: 'idle' | 'stale' | 'held' | 'failedSale' | 'sold';
};
type Sample = { now: Action; later: Action };
export type WaitOpening = ConfirmOpening & { early?: string; waiting?: ReturnType<typeof waitEstimate> };

/** With only fast successes, trade the conservative target surplus against a lost bid fee.
 * No change to the signed output, eligibility, or the dynamic size cap.
 */
export function waitOpening(
  bid: Bid,
  xs: readonly bigint[],
  ts: readonly bigint[],
  clock: Clock
): WaitOpening | undefined {
  const offer = confirmOpening(bid, xs, ts, clock);
  if (!offer || offer.admitted || !bid.ordinary || offer.alternative || !clock.samples || clock.failed) return offer;
  const weight = clock.denominator - 336n * BigInt(HOUR) ** 2n;
  if (weight <= 0n || 12n * clock.risk > weight) return offer;
  const room = (bid.q * (bid.held - bid.target)) / bid.held;
  if (room < bid.costs.buyFee || room * BigInt(HOUR - clock.estimateMs) <= bid.costs.buyFee * BigInt(clock.estimateMs))
    return offer;
  return { ...offer, admitted: true, fastHistory: true, early: String(room) };
}

/** First legal profitable sale only. A failed sale consumes its fee and leaves the inventory unavailable.
 * The terminal cash and the sum of cash over receipt hours have separate roles in the decision.
 */
export function actionValue(
  books: readonly Book[],
  q: bigint,
  target: bigint,
  terms: RecoveryTerms,
  start: 0 | 1,
  lag: 0 | 1,
  depth: 1n | 2n
): Action {
  assert(books.length === DAY + 1 && q > 0n && q <= terms.ceiling && target > 0n);
  const { costs: c } = terms;
  assert(c.buyFee > 0n && c.sellFee > 0n && terms.limitBps > 0n && terms.limitBps <= 500n);
  assert([c.slip, c.buyRate, c.sellRate].every((r) => r >= 0n && r < RATE));
  assert(books.every((p) => p.x > 1n && p.t > 1n));
  const idle: Action = { cash: 0n, area: 0n, failures: 0, state: 'idle' };
  if (start && terms.remainingMs <= (DAY + 1) * HOUR) return idle;
  const entry = books[start],
    net = (q * (RATE - c.buyRate)) / RATE;
  const impact = BigInt(bidImpactLimit('smart-v22', q, c.buyFee + c.sellFee));
  const buy = (i: number) => trailingBid(q, books[i].x, books[i].t, c);
  const minimum = buy(start);
  if (
    minimum < target ||
    net * 1000000n > terms.limitBps * impact * (entry.x + net) ||
    (net * entry.t) / (entry.x + net) > terms.lotCap
  )
    return idle;
  const receipt = start + lag,
    held = buy(receipt);
  const hours = (at: number) => BigInt(DAY + 1 - at);
  if (held < minimum) return { cash: -c.buyFee, area: -c.buyFee * hours(receipt), failures: 1, state: 'stale' };
  const spent = q + c.buyFee;
  const area = -spent * hours(receipt);
  if (held > terms.lotCap) return { cash: -spent, area, failures: 0, state: 'held' };
  const credit = (i: number) => {
    const x = books[i].x / depth,
      t = books[i].t / depth;
    const gross = (held * x) / (t + held);
    return (((gross * (RATE - c.sellRate)) / RATE) * (RATE - c.slip)) / RATE;
  };
  for (let i = receipt + 1; i + lag <= DAY; i++) {
    if (19n * held > books[i].t / depth) continue;
    const signed = credit(i);
    if (signed <= spent + c.sellFee) continue;
    const received = credit(i + lag),
      failed = received < signed;
    const cashBack = (failed ? 0n : received) - c.sellFee;
    return {
      cash: cashBack - spent,
      area: area + cashBack * hours(i + lag),
      failures: Number(failed),
      state: failed ? 'failedSale' : 'sold',
    };
  }
  return { cash: -spent, area, failures: 0, state: 'held' };
}

/** Positive values favor waiting. Delete the best day separately for each cash measure.
 * Retain exact products in units of base units times milliseconds, without per-path rounding.
 */
export function waitAdvantage(days: readonly { instant: Sample; delayed: Sample }[], estimateMs: number, fee: bigint) {
  assert(Number.isSafeInteger(estimateMs) && estimateMs >= 0 && estimateMs <= HOUR && fee > 0n);
  let cash = 0n,
    area = 0n,
    highestCash = 0n,
    highestArea = 0n,
    failures = 0n,
    nowSold = 0n,
    laterSold = 0n;
  const late = BigInt(estimateMs),
    fast = BigInt(HOUR - estimateMs);
  for (const { instant, delayed } of days) {
    const delta = (key: 'cash' | 'area' | 'failures') =>
      fast * (BigInt(instant.later[key]) - BigInt(instant.now[key])) +
      late * (BigInt(delayed.later[key]) - BigInt(delayed.now[key]));
    const change = delta('cash'),
      time = delta('area');
    cash += change;
    area += time;
    failures += delta('failures');
    const closed = (a: Action, weight: bigint) => (a.state === 'sold' ? weight : 0n);
    nowSold += closed(instant.now, fast) + closed(delayed.now, late);
    laterSold += closed(instant.later, fast) + closed(delayed.later, late);
    if (change > highestCash) highestCash = change;
    if (time > highestArea) highestArea = time;
  }
  const robustCash = cash - highestCash,
    robustArea = area - highestArea;
  return {
    cash: String(cash),
    area: String(area),
    robustCash: String(robustCash),
    robustArea: String(robustArea),
    failures: String(failures),
    nowSold: String(nowSold),
    laterSold: String(laterSold),
    preferWait:
      robustCash > fee * BigInt(HOUR) && robustArea > 0n && failures <= 0n && laterSold > 0n && laterSold >= nowSold,
  };
}

/** Select disjoint moves from oldest to newest, without conditioning on what followed them.
 * Transport the two reserve ratios to today's book. All 24 future steps of each analogue
 * must be strictly behind the current quote, including with partial-hour observations.
 */
export function waitEstimate(
  offer: ConfirmOpening,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms
) {
  const { x, t, costs: c } = terms;
  const q = BigInt(offer.input),
    target = BigInt(offer.target!),
    prior = BigInt(offer.prior),
    now = BigInt(offer.minimum);
  assert(xs.length === 503 && ts.length === 503 && xs.every((v) => v > 1n) && ts.every((v) => v > 1n));
  assert(terms.opening && terms.remainingMs > DAY * HOUR && terms.limitBps > 0n && terms.limitBps <= 500n);
  assert(
    x > 1n && t > 1n && prior > 0n && now !== prior && target > 0n && now >= target && now === trailingBid(q, x, t, c)
  );
  assert(offer.elapsedMs > 0 && offer.elapsedMs <= HOUR && c.buyFee === BigInt(offer.fee) && c.sellFee > 0n);
  const prices = xs.map((reserve, i) => trailingBid(q, reserve, ts[i], c));
  const offsets: number[] = [];
  const paths: Book[][] = [];
  for (let i = 1; i + DAY < 502; i++) {
    const a = prices[i - 1],
      b = prices[i];
    if (!a || !b) continue;
    const move = (now > prior ? b - a : a - b) * prior * BigInt(offer.elapsedMs);
    const required = (now > prior ? now - prior : prior - now) * a * BigInt(HOUR);
    if (move < required) continue;
    offsets.push(502 - i);
    const books = Array.from({ length: DAY + 1 }, (_, j) => ({
      x: (x * xs[i + j]) / xs[i],
      t: (t * ts[i + j]) / ts[i],
    }));
    assert(books.every((p) => p.x > 1n && p.t > 1n));
    paths.push(books);
    i += DAY + 1;
  }
  const score = (depth: 1n | 2n) =>
    waitAdvantage(
      paths.map((books) => {
        const pair = (lag: 0 | 1) => ({
          now: actionValue(books, q, target, terms, 0, lag, depth),
          later: actionValue(books, q, target, terms, 1, lag, depth),
        });
        return { instant: pair(0), delayed: pair(1) };
      }),
      offer.estimateMs,
      c.buyFee
    );
  const full = score(1n),
    half = score(2n);
  return { offsets, full, half, preferWait: full.preferWait && half.preferWait };
}

/** Keep both readings for below-target entries. Replace the jump vote only for price-approved standard bids. */
export function waitTiming(
  offer: WaitOpening,
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: RecoveryTerms
): WaitOpening {
  const checked = confirmTiming(offer, xs, ts, terms.costs);
  const reason = checked.confirm?.reason;
  if (reason !== 'supported' && reason !== 'reversal') return checked;
  const waiting = waitEstimate(offer, xs, ts, terms);
  return { ...checked, admitted: !waiting.preferWait, waiting };
}
