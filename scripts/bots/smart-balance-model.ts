/** Development-only staged sales through expiry. All token values are integer codec units. */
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
import { settledClock, type ClockHistory } from './smart-continuation-rule';
import { HOUR } from './smart-passage-model';
import type { SaleOffer } from './smart-patience-rule';
import { retryBook } from './smart-relapse-model';
import { firstLeg, legBook, type RemainderPath, type RemainderTerms } from './smart-remainder-model';
import { futureSale, reserveProjection } from './smart-retarget-model';

const policy = 'smart-v22';
export interface BalanceTerms extends RemainderTerms {
  history: ClockHistory;
  purchaseDelay: number;
  ordinaryBps: bigint;
}

/** Preserve funds and DAI for both a miss and a second sale. Bound the
 * residual price on the most depleted admissible first book and leave
 * three codec units for rounding, then check both legs exactly. */
export function feeSplit(q: BalanceTerms) {
  const native = firstLeg(q, q.first),
    cap = q.t / 19n;
  assert(
    native.allowed && native.credit === q.credit && native.minimum === q.minimum && cap >= q.first && cap < q.held
  );
  if (q.available < 3n * q.fee || cap === q.first) return native;
  const stressed = stressedExitFloor(q.basis - q.buyFee, q.buyFee);
  const lower =
    retryBook({ ...q, minimum: q.credit, target: q.minimum }, (q.x * q.t) / (q.t + cap), q.t).credit - stressed;
  const fees = 2n * q.fee + 3n;
  if (lower <= fees) return native;
  const spend = q.held - (fees * q.held + lower - 1n) / lower;
  const input = spend < cap ? spend : cap;
  if (input <= q.first) return native;
  const next = firstLeg(q, input),
    last = legBook(q, q, input, q.held - input);
  if (
    !next.allowed ||
    next.count > native.count ||
    q.available < (next.count + 1n) * q.fee ||
    !last.legal ||
    last.credit < salePortion(stressed, q.held - input, q.held) + 2n * q.fee
  )
    return native;
  return next;
}

/** Partition the known pre-purchase prefix backwards into complete disjoint
 * blocks. Each block has a signing book and one book per remaining close.
 * Neither padding, wrapping nor choosing favorable episodes is allowed. */
export function balancePaths(q: BalanceTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(Number.isSafeInteger(q.ageMs) && q.ageMs > 0 && q.ageMs < 336 * HOUR);
  assert(Number.isSafeInteger(q.remainingMs) && q.remainingMs > 6 * HOUR && q.remainingMs <= 336 * HOUR);
  assert(xs.length === 503 && ts.length === 503 && xs.every((v) => v > 0n) && ts.every((v) => v > 0n));
  const span = Math.ceil(q.remainingMs / HOUR);
  const cutoff = 501 - Math.ceil(q.ageMs / HOUR);
  const paths: { index: number; path: RemainderPath }[] = [];
  for (let index = cutoff - span; index >= 24; index -= span) {
    const { closes } = reserveProjection({ ...q, minimum: q.credit, target: q.minimum }, xs, ts, index, span - 1);
    const book = (h: number) => {
      assert(Number.isInteger(h) && h >= 0 && h < span);
      return { x: (q.x * xs[index + h]) / xs[index], t: (q.t * ts[index + h]) / ts[index] };
    };
    paths.push({ index, path: { book, closes } });
  }
  return paths;
}

/** Follow the next admissible native sale after every receipt. The first
 * signature alone can change size. A forced miss replaces the first actual
 * balance receipt once, including when that receipt would already fail. */
export function balancePath(
  q: BalanceTerms,
  path: RemainderPath,
  leg: ReturnType<typeof firstLeg>,
  delay: 0 | 1,
  force: boolean
) {
  assert(leg.allowed && q.history.at < q.at && q.remainingMs > 6 * HOUR && q.remainingMs <= 336 * HOUR);
  let held = q.held,
    proceeds = 0n,
    unrecovered = q.failed,
    paid = 0n,
    misses = 0n,
    balanceMisses = 0n;
  let initial = 0n,
    parts = 0,
    firstFill = false,
    time = q.remainingMs;
  let firstBalance: number | null = null,
    firstBalanceMiss = false,
    pending = false;
  let history = q.history,
    prior: SaleOffer | undefined;
  const order = q.basis - q.buyFee,
    stress = stressedExitFloor(order, q.buyFee);
  for (let h = 0; h * HOUR < q.remainingMs && paid + q.fee <= q.available && held; h++) {
    const pool = path.book(h),
      sold = q.held - held,
      t = pool.t + sold;
    const at = q.at + h * HOUR,
      remaining = q.remainingMs - h * HOUR,
      age = q.ageMs + h * HOUR;
    let input = leg.input,
      minimum = leg.minimum;
    if (h) {
      input = held;
      if (19n * held > t) {
        prior = undefined;
        if (parts && (parts !== 1 || initial >= q.held / 2n)) continue;
        input = stagedSaleInput(policy, held, impactBps(held, t + held), parts);
        if (!input) continue;
        const count = stagedSaleFees(policy, held, input, parts);
        if (q.available - paid < count * q.fee || Math.ceil(remaining / HOUR) < Number(count)) continue;
      }
      const closes = path.closes(h);
      if (!sold && input === q.held) {
        const whole = legBook(q, pool, 0n, input);
        const check = futureSale(
          { ...q, basis: q.basis + q.failed, minimum: q.credit, target: q.minimum },
          {
            openedAt: q.at - q.ageMs,
            buyFee: q.buyFee,
            principal: order,
            maximum: q.maximum,
            first: true,
            gain: 0n,
            purchaseDelay: q.purchaseDelay,
            history: q.history,
            ordinaryBps: q.ordinaryBps,
            scheduled: q.wholeMinimum,
          },
          whole,
          closes,
          at,
          remaining,
          paid,
          history,
          prior
        );
        prior = check.offer;
        if (!check.sign) continue;
        minimum = check.hurdle;
      } else {
        const timed = minimumExitOutput(
          order,
          q.buyFee,
          q.fee,
          policy,
          remaining,
          age,
          true,
          0n,
          superSmartExitTrend(closes, true, policy),
          q.maximum,
          false,
          false,
          undefined
        );
        minimum =
          (sold
            ? stagedSaleMinimum(timed - q.fee, held, input, q.held, proceeds, q.basis, policy, {
                first: initial,
                buyFee: q.buyFee,
                ageMs: age,
              }) + q.fee
            : smartPartialMinimum(timed, order, q.maximum, q.buyFee, q.fee, input, q.held, age, policy)) + unrecovered;
      }
    }
    const quote = legBook(q, pool, sold, input);
    if (!h) assert.equal(quote.credit, leg.credit);
    const stressed = !!sold || input < held || input * 10000n > q.ordinaryBps * (input + t);
    if (
      !quote.legal ||
      quote.credit < minimum ||
      (stressed && quote.credit < salePortion(stress, input, q.held) + q.fee + unrecovered)
    )
      continue;
    if ((h + delay) * HOUR >= q.remainingMs) {
      pending = true;
      break;
    }
    const firstAfter = !!sold && firstBalance === null;
    if (firstAfter) firstBalance = h;
    const signed = h;
    h += delay;
    const result = legBook(q, path.book(h), sold, input);
    paid += q.fee;
    history = settledClock(history, at, q.at + h * HOUR);
    prior = undefined;
    if (result.credit < quote.credit || (force && firstAfter)) {
      misses++;
      if (sold) balanceMisses++;
      if (firstAfter) firstBalanceMiss = true;
      unrecovered += q.fee;
      continue;
    }
    if (!signed) firstFill = true;
    if (!sold) initial = input;
    parts++;
    held -= input;
    proceeds += result.credit - q.fee - unrecovered;
    unrecovered = 0n;
    if (!held) time = h * HOUR;
  }
  const cash = proceeds - unrecovered - q.basis;
  const gross = cash + q.basis + paid + q.failed;
  const cap = legBook(q, q, 0n, q.held).credit;
  const profit = !held && cash > 0n;
  return {
    firstFill,
    staged: !!initial && initial < q.held,
    firstBalance,
    firstBalanceMiss,
    closed: !held,
    profit,
    recovered: profit && firstBalanceMiss,
    held,
    time,
    parts,
    misses,
    balanceMisses,
    paid,
    pending,
    cash,
    capped: cash - (gross > cap ? gross - cap : 0n),
  };
}
