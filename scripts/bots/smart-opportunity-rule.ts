/** Offline decision rule. Only closed prices, a current executable sale and settled account state are inputs. */
import assert from 'node:assert/strict';
import { cadenceRepeat, retryCost, type CadenceState, type CadenceEvent } from './smart-cadence-rule';

const UNIT = 10n ** 20n;
const HOUR = 3_600_000n;
const BPS = 10_000n;
const BAND = 50n;

/** A comparison of two decisions on exactly the same historical paths. Totals are weighted by milliseconds. */
export interface OpportunityScore {
  pairs: number;
  submitFailures: string;
  waitFailures: string;
  submitShortfall: string;
  waitShortfall: string;
  submitSquared: string;
  waitSquared: string;
  worstOmissionSaving: string;
  worstOmissionSquaredSaving: string;
  wait: boolean;
}

/** Values serialized before a receipt is looked up. */
export interface OpportunityEvent extends CadenceEvent {
  score?: OpportunityScore;
}

export interface ExitQuote {
  x: bigint;
  t: bigint;
  held: bigint;
  minimum: bigint;
  target: bigint;
  basis: bigint;
  fee: bigint;
  available: bigint;
  sellRate: bigint;
  lagMs: number;
}

/**
 * Keep the existing full-quote one-sale bound and fee provision. If room is an integer,
 * q + ceil(q*a/b) <= room iff q <= floor(room*b/(b+a)). Reapply all grid and dust checks.
 */
export function opportunityRepeat(state: CadenceState, book: Parameters<typeof cadenceRepeat>[1]) {
  const { budget, regime } = book.reference;
  if (!budget || !regime || regime.tailBps < 0n || regime.tailBps > BPS) return 0n;
  const { buyFee, sellFee } = book.costs;
  const room =
    budget.cash -
    (8720n * budget.peak + BPS - 1n) / BPS -
    buyFee -
    retryCost(state, 'buy', buyFee) -
    retryCost(state, 'sell', sellFee);
  if (room <= 0n) return 0n;
  const denominator = HOUR * BPS;
  const cap = (room * denominator) / (denominator + BigInt(state.lagMs) * regime.tailBps);
  return cadenceRepeat(state, { ...book, preferred: cap < book.preferred ? cap : book.preferred });
}

/** Newton iteration from a power-of-two upper bound. No floating point conversion of reserves. */
function root(n: bigint) {
  if (n < 2n) return n;
  let r = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const next = (r + n / r) / 2n;
    if (next >= r) return r;
    r = next;
  }
}

/** Apply a relative historical price move to the visible book at constant product. */
export function projectedSale(q: ExitQuote, start: bigint, end: bigint) {
  assert(start > 0n && end > 0n && q.x > 0n && q.t > 0n && q.held > 0n && q.sellRate >= 0n && q.sellRate < UNIT);
  const x = start === end ? q.x : root((q.x * q.x * end) / start);
  const t = start === end ? q.t : root((q.t * q.t * start) / end);
  const gross = (q.held * x) / (q.held + t);
  const net = (gross * (UNIT - q.sellRate)) / UNIT;
  const out = (net * (BPS - BAND)) / BPS;
  return { out, allowed: out > 0n && 19n * q.held <= t };
}

type Sale = ReturnType<typeof projectedSale>;

/** Charge paid failures once. Unsold inventory can preserve principal but cannot lock in a profit. */
function shortfall(q: ExitQuote, terminal: Sale, attempt: boolean, receipt: bigint, floor: bigint) {
  const failed = attempt && receipt < floor;
  const paid = attempt ? q.fee : 0n;
  const mark = terminal.allowed && q.available >= paid + q.fee && terminal.out > q.fee ? terminal.out - q.fee : 0n;
  const residual = mark < q.basis ? mark : q.basis;
  const value = (attempt && !failed ? receipt : residual) - paid;
  const anchor = q.minimum - q.fee;
  return { loss: anchor > value ? anchor - value : 0n, failed };
}

/** Distinguish jumps in opposite directions from changes inside the signed band. */
function direction(a: bigint, b: bigint) {
  const move = (b - a) * BPS;
  const band = a * BAND;
  return move > band ? 1 : move < -band ? -1 : 0;
}

/**
 * Compare one attempt now to waiting for a fresh decision one close later.
 * At a two-hour horizon both branches are measured in XOR against the present
 * net minimum. No best future price, independent fill assumption or free retry.
 */
export function compareExits(q: ExitQuote, closes: readonly bigint[]): OpportunityScore {
  assert(closes.length === 168 && closes.every((x) => typeof x === 'bigint' && x > 0n));
  assert(Number.isSafeInteger(q.lagMs) && q.lagMs > 300000 && q.lagMs <= Number(HOUR));
  assert(q.fee >= 0n && q.basis > 0n && q.target > 0n && q.minimum >= q.target && q.available >= q.fee);
  const current = projectedSale(q, 1n, 1n);
  assert(current.allowed && current.out === q.minimum);
  const slow = BigInt(q.lagMs);
  const fast = HOUR - slow;
  const category = direction(closes[166], closes[167]);
  let pairs = 0,
    submitFailures = 0n,
    waitFailures = 0n,
    submitShortfall = 0n,
    waitShortfall = 0n,
    submitSquared = 0n,
    waitSquared = 0n;
  let bestSaving = 0n,
    bestSquaredSaving = 0n;
  for (let i = 165; i >= 1; i -= 2) {
    if (direction(closes[i - 1], closes[i]) !== category) continue;
    const next = projectedSale(q, closes[i], closes[i + 1]);
    const final = projectedSale(q, closes[i], closes[i + 2]);
    const retry = next.allowed && next.out >= q.target;
    const now = shortfall(q, final, true, next.out, q.minimum);
    const wait = shortfall(q, final, retry, final.out, next.out);
    // Immediate submission on a fast path locks in the current net minimum.
    const fastWait = shortfall(q, final, retry, next.out, next.out);
    const cost = slow * now.loss,
      delayed = slow * wait.loss + fast * fastWait.loss;
    const squared = slow * now.loss ** 2n,
      delayedSquared = slow * wait.loss ** 2n + fast * fastWait.loss ** 2n;
    pairs++;
    if (now.failed) submitFailures += slow;
    if (wait.failed) waitFailures += slow;
    submitShortfall += cost;
    waitShortfall += delayed;
    submitSquared += squared;
    waitSquared += delayedSquared;
    if (pairs === 1 || cost - delayed > bestSaving) bestSaving = cost - delayed;
    if (pairs === 1 || squared - delayedSquared > bestSquaredSaving) bestSquaredSaving = squared - delayedSquared;
  }
  const saving = submitShortfall - waitShortfall - bestSaving;
  const squaredSaving = submitSquared - waitSquared - bestSquaredSaving;
  return {
    pairs,
    submitFailures: String(submitFailures),
    waitFailures: String(waitFailures),
    submitShortfall: String(submitShortfall),
    waitShortfall: String(waitShortfall),
    submitSquared: String(submitSquared),
    waitSquared: String(waitSquared),
    worstOmissionSaving: String(saving),
    worstOmissionSquaredSaving: String(squaredSaving),
    wait:
      pairs >= 2 &&
      q.available >= 2n * q.fee &&
      q.minimum > q.basis + q.fee &&
      submitFailures > waitFailures &&
      saving > 0n &&
      squaredSaving > 0n,
  };
}
