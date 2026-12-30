/** Development-only, integer-codec forecast for an approved staged first sale. */
import assert from 'node:assert/strict';
import { impactBps } from '@/features/bot-trading/guarded-order';
import {
  minimumExitOutput,
  salePortion,
  smartPartialMinimum,
  stagedSaleFees,
  stagedSaleInput,
  stagedSaleMinimum,
  stressedExitFloor,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import { HOUR } from './smart-passage-model';
import { retryBook } from './smart-relapse-model';
import { replacementOrigins } from './smart-replacement-model';
import { reserveProjection } from './smart-retarget-model';

const policy = 'smart-v22';
const max = (x: bigint, y: bigint) => (x > y ? x : y);
type Pool = { x: bigint; t: bigint };
export interface RemainderTerms extends Pool {
  at: number;
  ageMs: number;
  remainingMs: number;
  lagMs: number;
  held: bigint;
  first: bigint;
  credit: bigint;
  minimum: bigint;
  wholeMinimum: bigint;
  basis: bigint;
  buyFee: bigint;
  maximum: bigint;
  failed: bigint;
  fee: bigint;
  available: bigint;
  sellRate: bigint;
}
export interface RemainderPath {
  book: (h: number) => Pool;
  closes: (h: number) => readonly bigint[];
}

/** Each historical pool excludes our own activity. Apply cumulative sold
 * DAI once before pricing the next leg at signing or inclusion. */
export function legBook(q: RemainderTerms, pool: Pool, sold: bigint, input: bigint) {
  assert(pool.x > 0n && pool.t > 0n && sold >= 0n && input > 0n && input + sold <= q.held);
  const t = pool.t + sold;
  const x = (pool.x * pool.t) / t;
  return { ...retryBook({ ...q, held: input, minimum: q.credit, target: q.minimum }, x, t), t };
}

/** Require the same first target, allocated stressed floor, funding and
 * 5% impact test as the original signature. Prior failed fees enter once.
 */
export function firstLeg(q: RemainderTerms, input: bigint) {
  assert(input > 0n && input < q.held && q.basis > q.buyFee && q.fee > 0n && q.failed >= 0n);
  const order = q.basis - q.buyFee;
  const minimum =
    smartPartialMinimum(q.wholeMinimum, order, q.maximum, q.buyFee, q.fee, input, q.held, q.ageMs, policy) + q.failed;
  const floor = salePortion(stressedExitFloor(order, q.buyFee), input, q.held) + q.fee + q.failed;
  const count = stagedSaleFees(policy, q.held, input);
  const { credit, legal } = legBook(q, q, 0n, input);
  return {
    input,
    minimum,
    floor,
    count,
    credit,
    allowed: legal && credit >= max(floor, minimum) && q.available >= count * q.fee,
  };
}

/** Bound the last leg's credit per DAI at maximum first-leg depletion.
 * The last denominator is always t + held. Leave its share of the stress
 * floor, a fee and three codec units for the three downward roundings.
 * Never reduce a leg below the native choice or add an extra signature.
 */
export function capacitySplit(q: RemainderTerms) {
  const original = firstLeg(q, q.first);
  assert(original.allowed && original.credit === q.credit && original.minimum === q.minimum);
  const cap = q.t / 19n;
  assert(cap >= q.first && cap < q.held);
  const stressed = stressedExitFloor(q.basis - q.buyFee, q.buyFee);
  const x = (q.x * q.t) / (q.t + cap);
  const lower = retryBook({ ...q, minimum: q.credit, target: q.minimum }, x, q.t).credit;
  const margin = lower - stressed;
  if (margin <= q.fee + 3n) return original;
  const reserve = ((q.fee + 3n) * q.held + margin - 1n) / margin;
  const proposed = q.held - reserve;
  const input = cap < proposed ? cap : proposed;
  if (input <= q.first) return original;
  const next = firstLeg(q, input);
  const last = legBook(q, q, input, q.held - input);
  if (
    !next.allowed ||
    next.count > original.count ||
    !last.legal ||
    last.credit < salePortion(stressed, q.held - input, q.held) + q.fee
  )
    return original;
  return next;
}

/** Rebase the same nonoverlapping reserve paths to the actual bid. The
 * matched move uses the original partial amount, before choosing a size.
 * Exclude the purchase receipt and the preceding hour from all follow-up.
 */
export function remainderPaths(q: RemainderTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(Number.isSafeInteger(q.ageMs) && q.ageMs > 0 && q.ageMs < 336 * HOUR);
  const cutoff = 502 - Math.ceil(q.ageMs / HOUR) - 1;
  const observed = { ...q, held: q.first, minimum: q.credit, target: q.minimum };
  const indices = replacementOrigins(observed, xs, ts, cutoff);
  return indices.map((index) => {
    const { closes } = reserveProjection(observed, xs, ts, index, 25);
    const book = (h: number) => {
      assert(Number.isSafeInteger(h) && h >= 0 && h <= 25);
      return { x: (q.x * xs[index + h]) / xs[index], t: (q.t * ts[index + h]) / ts[index] };
    };
    return { index, path: { book, closes } };
  });
}

/** Forecast through the first day, allowing the last receipt at hour 25.
 * A first-leg miss ends this sizing decision. A later miss charges a fee
 * and raises only the next hurdle until a successful sale resets it.
 */
export function remainderPath(q: RemainderTerms, path: RemainderPath, leg: ReturnType<typeof firstLeg>, delay: 0 | 1) {
  assert(leg.allowed && q.remainingMs > 6 * HOUR && q.remainingMs <= 336 * HOUR && Number.isSafeInteger(q.remainingMs));
  let held = q.held,
    paid = 0n,
    failed = q.failed,
    misses = 0n,
    proceeds = 0n,
    firstFill = false,
    parts = 0;
  const expiry = Math.min(q.remainingMs, 25 * HOUR);
  let time = expiry;
  const stressed = stressedExitFloor(q.basis - q.buyFee, q.buyFee);
  for (let h = 0; h <= 24 && held > 0n && paid + q.fee <= q.available && (h + delay) * HOUR < q.remainingMs; h++) {
    const pool = path.book(h),
      sold = q.held - held;
    let input = leg.input,
      minimum = leg.minimum;
    if (h) {
      const reserve = pool.t + sold;
      input = held;
      if (19n * held > reserve) {
        if (parts !== 1 || leg.input >= q.held / 2n) continue;
        input = stagedSaleInput(policy, held, impactBps(held, held + reserve), 1);
        if (!input || q.available - paid < 2n * q.fee || q.remainingMs - h * HOUR < 2 * HOUR) continue;
      }
      const ageMs = q.ageMs + h * HOUR;
      const trend = superSmartExitTrend(path.closes(h), true, policy);
      const target = minimumExitOutput(
        q.basis - q.buyFee,
        q.buyFee,
        q.fee,
        policy,
        q.remainingMs - h * HOUR,
        ageMs,
        true,
        0n,
        trend,
        q.maximum,
        false,
        false,
        undefined
      );
      minimum =
        stagedSaleMinimum(target - q.fee, held, input, q.held, proceeds, q.basis, policy, {
          first: leg.input,
          buyFee: q.buyFee,
          ageMs,
        }) +
        q.fee +
        failed;
    }
    const quote = legBook(q, pool, sold, input);
    const floor = salePortion(stressed, input, q.held) + q.fee + failed;
    if (!h) assert(quote.credit === leg.credit);
    if (!quote.legal || quote.credit < max(minimum, floor)) continue;
    h += delay;
    const receipt = legBook(q, path.book(h), sold, input);
    paid += q.fee;
    if (receipt.credit < quote.credit) {
      failed += q.fee;
      misses++;
      if (!sold) break;
      continue;
    }
    proceeds += receipt.credit - q.fee - failed;
    firstFill = true;
    parts++;
    failed = 0n;
    held -= input;
    if (!held) time = h * HOUR;
  }
  const cash = proceeds - failed - q.basis;
  const gross = proceeds - failed + paid + q.failed;
  const cap = legBook(q, q, 0n, q.held).credit;
  const capped = cash - (gross > cap ? gross - cap : 0n);
  return { firstFill, closed: !held, profit: !held && cash > 0n, held, time, misses, paid, cash, capped };
}
