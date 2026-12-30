/** Development-only first partial sizing. Neither decision can suppress an
 * approved sale, add a wait or change the subsequent execution safeguards.
 */
import assert from 'node:assert/strict';
import { HOUR } from './smart-passage-model';
import {
  capacitySplit,
  firstLeg,
  remainderPath,
  remainderPaths,
  type RemainderPath,
  type RemainderTerms,
} from './smart-remainder-model';
import type { RemainderMode } from './smart-remainder-validation';

/** Compare paired receipts at both speeds. Count only a closed position as
 * profitable. Treat unpaid inventory as unavailable cash, even at expiry.
 */
export function compareRemainders(q: RemainderTerms, paths: readonly { index: number; path: RemainderPath }[]) {
  assert(Number.isSafeInteger(q.lagMs) && q.lagMs > 0 && q.lagMs <= HOUR);
  const original = firstLeg(q, q.first),
    candidate = capacitySplit(q);
  const empty = () => ({ filled: 0n, closed: 0n, profit: 0n, failed: 0n, held: 0n, cash: 0n, capped: 0n, time: 0n });
  const a = empty(),
    b = empty(),
    indices: number[] = [];
  let best = 0n;
  for (const { index, path } of paths) {
    assert(
      Number.isInteger(index) &&
        index >= 24 &&
        index + 25 < 501 - Math.ceil(q.ageMs / HOUR) &&
        indices.every((i) => Math.abs(i - index) > 25)
    );
    indices.push(index);
    const before = b.capped - a.capped;
    for (const delay of [0, 1] as const) {
      const weight = BigInt(delay ? q.lagMs : HOUR - q.lagMs);
      if (!weight) continue;
      const base = remainderPath(q, path, original, delay);
      const resize = candidate.input === original.input ? base : remainderPath(q, path, candidate, delay);
      for (const [r, s] of [
        [base, a],
        [resize, b],
      ] as const) {
        if (r.firstFill) s.filled += weight;
        if (r.closed) s.closed += weight;
        if (r.profit) s.profit += weight;
        s.failed += weight * r.misses * q.fee;
        s.held += weight * r.held;
        s.cash += weight * r.cash;
        s.capped += weight * r.capped;
        s.time += weight * BigInt(r.time);
      }
    }
    const delta = b.capped - a.capped - before;
    if (delta > best) best = delta;
  }
  const mass = BigInt(HOUR * paths.length);
  const summary = (s: typeof a) =>
    mass
      ? {
          firstFillBps: Number((10000n * s.filled) / mass),
          closedBps: Number((10000n * s.closed) / mass),
          profitBps: Number((10000n * s.profit) / mass),
          meanOpenDai: String(s.held / mass),
          failedFees: String(s.failed / mass),
          cash: String(s.cash / mass),
          capped: String(s.capped / mass),
          msToCloseOrLimit: Number(s.time / mass),
        }
      : null;
  const gain = b.capped - a.capped - best;
  const changed = original.input !== candidate.input;
  const robust =
    changed &&
    paths.length >= 2 &&
    b.filled >= a.filled &&
    b.closed >= a.closed &&
    b.profit >= a.profit &&
    b.failed <= a.failed &&
    b.held <= a.held &&
    b.cash > a.cash &&
    gain > 0n;
  return {
    indices,
    base: summary(a),
    alternative: summary(b),
    proposed: String(candidate.input),
    trimmedGain: paths.length > 1 ? String(gain / (mass - BigInt(HOUR))) : null,
    changed,
    robust,
  };
}

/** Only the size-only comparator may select a larger first leg without a
 * positive paired forecast. The ledger independently requotes the choice.
 */
export function remainderSale(mode: RemainderMode, q: RemainderTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(['remainder', 'remainderScreen', 'remainderSize'].includes(mode));
  const forecast = compareRemainders(q, remainderPaths(q, xs, ts));
  const leg = firstLeg(q, mode === 'remainderSize' || forecast.robust ? BigInt(forecast.proposed) : q.first);
  return {
    at: q.at,
    mode,
    held: String(q.held),
    first: String(q.first),
    selected: String(leg.input),
    fee: String(q.fee),
    failed: String(q.failed),
    basis: String(q.basis),
    minimum: String(q.minimum),
    credit: String(q.credit),
    selectedMinimum: String(leg.minimum),
    selectedCredit: String(leg.credit),
    lagMs: q.lagMs,
    remainingMs: q.remainingMs,
    forecast,
  };
}
export type RemainderEvent = ReturnType<typeof remainderSale>;
