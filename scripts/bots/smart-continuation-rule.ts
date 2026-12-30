/** Historical action values for Smart. Only receipts already settled and completed closes are inputs. */
import assert from 'node:assert/strict';
import { purchaseLag } from './smart-cadence-rule';
import { projectedSale, type ExitQuote, type OpportunityScore, type OpportunityEvent } from './smart-opportunity-rule';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MASS = 10n ** 18n;

export interface ClockHistory {
  count: number;
  totalMs: number;
  lastMs: number;
  at: number;
}

/** Include paid failures as observations of elapsed time without treating a stale or pending order as a receipt. */
export function settledClock(prior: ClockHistory | undefined, quotedAt: number, at: number): ClockHistory {
  assert(at >= quotedAt && (!prior || quotedAt > prior.at));
  const lastMs = purchaseLag(quotedAt, at);
  const totalMs = (prior?.totalMs ?? 0) + lastMs;
  assert(Number.isSafeInteger(totalMs));
  return { count: (prior?.count ?? 0) + 1, totalMs, lastMs, at };
}

/** Shrink the latest lag toward a Jeffreys-smoothed mean of all settled lags as the observation ages. */
export function forecastMs(history: ClockHistory, now: number) {
  const { count, totalMs, lastMs, at } = history;
  assert(Number.isSafeInteger(now) && Number.isSafeInteger(at) && now >= at && at >= 0);
  assert(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(totalMs) && Number.isSafeInteger(lastMs));
  assert(lastMs >= 0 && lastMs <= HOUR && totalMs >= lastMs && totalMs - lastMs <= (count - 1) * HOUR);
  const age = BigInt(now - at);
  const n = BigInt(count) + 1n;
  const denominator = (BigInt(DAY) + age) * n;
  const numerator = BigInt(lastMs) * BigInt(DAY) * n + age * (BigInt(totalMs) + BigInt(HOUR / 2));
  return Number((numerator + denominator - 1n) / denominator);
}

interface Moments {
  failures: bigint;
  loss: bigint;
  square: bigint;
  retryMass: bigint;
  sold: bigint;
}

export interface ContinuationScore extends OpportunityScore {
  hours: number;
  submitRetries: string;
  waitRetries: string;
  submitSold: string;
  waitSold: string;
  mass: string;
}

export interface ContinuationEvent extends OpportunityEvent {
  score?: ContinuationScore;
  forecastMs?: number;
  settled: number;
}

type Sale = ReturnType<typeof projectedSale>;

/** Charge every attempted fee. Once a sale has succeeded, that branch has no further inventory. */
function settle(m: Moments, mass: bigint, value: bigint, anchor: bigint, sold: boolean) {
  if (sold) m.sold += mass;
  const loss = value < anchor ? anchor - value : 0n;
  m.loss += mass * loss;
  m.square += mass * loss * loss;
}

/**
 * Evaluate a fixed continuation policy on one historical path, without looking for the best future price.
 * Immediate execution absorbs its probability mass. Only the delayed failure branch can continue.
 * It first observes a full-hour receipt, then resumes at the next strictly later quote.
 */
export function continuationValue(
  q: ExitQuote,
  clock: ClockHistory,
  now: number,
  offers: readonly Sale[],
  wait: boolean
): Moments {
  const end = offers.length - 1;
  assert(now > clock.at && q.available >= q.fee && q.target > 0n && q.minimum >= q.target);
  assert(end >= 1 && end <= 24 && offers[0].out === q.minimum && offers[0].allowed && q.fee >= 0n);
  const m: Moments = { failures: 0n, loss: 0n, square: 0n, retryMass: 0n, sold: 0n };
  const anchor = q.minimum - q.fee;
  let active = MASS,
    paid = 0n,
    history = clock;
  for (let h = wait ? 1 : 0; h < end && active && paid + q.fee <= q.available; h++) {
    const quote = offers[h];
    if (!quote.allowed || quote.out < q.target + paid) continue;
    const at = now + h * HOUR;
    const lag = forecastMs(history, at);
    const slow = (active * BigInt(lag) + BigInt(HOUR - 1)) / BigInt(HOUR);
    if (history !== clock) m.retryMass += active;
    paid += q.fee;
    settle(m, active - slow, quote.out - paid, anchor, true);
    active = slow;
    const inclusion = offers[h + 1];
    if (inclusion.out >= quote.out) {
      settle(m, active, inclusion.out - paid, anchor, true);
      active = 0n;
    } else {
      m.failures += active;
      history = settledClock(history, at, at + HOUR);
      h++;
    }
  }
  const last = offers[end];
  const mark = last.allowed && q.available >= paid + q.fee && last.out > q.fee ? last.out - q.fee : 0n;
  settle(m, active, (mark < q.basis ? mark : q.basis) - paid, anchor, false);
  return m;
}

/** Separate reversals from changes within the 50 bp signed band. */
function direction(a: bigint, b: bigint) {
  const delta = (b - a) * 10000n;
  return delta > 50n * a ? 1 : delta < -50n * a ? -1 : 0;
}

/** Accumulate matched paths in base units weighted by probability mass. */
function add(total: Moments, path: Moments) {
  total.failures += path.failures;
  total.loss += path.loss;
  total.square += path.square;
  total.sold += path.sold;
  total.retryMass += path.retryMass;
}

/** Reprice up to one day of retries, with the original target plus each additional paid failure. */
export function compareContinuation(
  q: ExitQuote,
  closes: readonly bigint[],
  history: ClockHistory,
  now: number,
  hours: number
): ContinuationScore {
  assert(closes.length === 168 && closes.every((p) => typeof p === 'bigint' && p > 0n));
  assert(Number.isSafeInteger(hours) && hours >= 1 && hours <= 24);
  assert(history.at < now && q.lagMs === forecastMs(history, now));
  assert(q.minimum >= q.target && q.target > 0n && q.basis > 0n && q.available >= q.fee);
  const current = projectedSale(q, 1n, 1n);
  assert(current.allowed && current.out === q.minimum);
  const category = direction(closes[166], closes[167]);
  const submit: Moments = { failures: 0n, loss: 0n, square: 0n, retryMass: 0n, sold: 0n };
  const wait = { ...submit };
  const omit = Array<bigint>(168).fill(0n);
  const omitSquared = omit.slice();
  let pairs = 0;
  for (let i = 1; i + hours < closes.length; i++) {
    if (direction(closes[i - 1], closes[i]) !== category) continue;
    const path = [current];
    for (let j = 1; j <= hours; j++) path.push(projectedSale(q, closes[i], closes[i + j]));
    const a = continuationValue(q, history, now, path, false);
    const b = continuationValue(q, history, now, path, true);
    add(submit, a);
    add(wait, b);
    pairs++;
    // Overlapping windows can duplicate a shock. Remove every window touching each source close together.
    for (let k = i - 1; k <= i + hours; k++) {
      omit[k] += a.loss - b.loss;
      omitSquared[k] += a.square - b.square;
    }
  }
  const maximum = (a: bigint, b: bigint) => (a > b ? a : b);
  const saving = submit.loss - wait.loss - omit.reduce(maximum, 0n);
  const squared = submit.square - wait.square - omitSquared.reduce(maximum, 0n);
  return {
    pairs,
    hours,
    mass: String(MASS * BigInt(pairs)),
    submitFailures: String(submit.failures),
    waitFailures: String(wait.failures),
    submitShortfall: String(submit.loss),
    waitShortfall: String(wait.loss),
    submitSquared: String(submit.square),
    waitSquared: String(wait.square),
    submitRetries: String(submit.retryMass),
    waitRetries: String(wait.retryMass),
    submitSold: String(submit.sold),
    waitSold: String(wait.sold),
    worstOmissionSaving: String(saving),
    worstOmissionSquaredSaving: String(squared),
    wait:
      pairs >= 2 &&
      q.available >= 2n * q.fee &&
      q.minimum > q.basis + q.fee &&
      submit.failures > wait.failures &&
      saving > 0n &&
      squared > 0n,
  };
}
