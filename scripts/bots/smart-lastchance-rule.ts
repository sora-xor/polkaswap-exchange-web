/** Offline decision before paying another fee on a failed sale. */
import assert from 'node:assert/strict';
import { HOUR } from './smart-passage-model';
import { lastchancePath, lastchancePaths, type LastchanceTerms } from './smart-lastchance-model';
import type { LastchanceMode } from './smart-lastchance-validation';

/** Weight the paired outcomes before rounding. A profitable receipt lost by
 * waiting is charged its cash shortfall even when a later executable offer
 * existed. Do not count its price and its policy loss twice. */
export function lastchanceForecast(q: LastchanceTerms, paths: ReturnType<typeof lastchancePaths>) {
  assert(Number.isSafeInteger(q.lagMs) && q.lagMs > 0 && q.lagMs <= HOUR);
  const indices: number[] = [];
  const span = Math.ceil(q.remainingMs / HOUR);
  const mass = BigInt(paths.length * HOUR);
  let immediate = 0n,
    next = 0n,
    last = 0n,
    lost = 0n,
    rescued = 0n,
    exposure = 0n,
    bestSaving = 0n;
  const empty = () => ({ profit: 0n, closed: 0n, failed: 0n, cash: 0n, capped: 0n });
  const now = empty(),
    later = empty();
  for (const { index, path } of paths) {
    assert(
      Number.isInteger(index) &&
        index >= 24 &&
        index + span <= 501 - Math.ceil(q.ageMs / HOUR) &&
        indices.every((i) => Math.abs(i - index) >= 24)
    );
    indices.push(index);
    const before = now.failed - later.failed;
    for (const speed of [0, 1] as const) {
      const weight = BigInt(speed ? q.lagMs : HOUR - q.lagMs);
      if (!weight) continue;
      const r = lastchancePath(q, path, speed);
      if (r.immediate) immediate += weight;
      if (r.next !== null) next += weight;
      if (r.last) last += weight;
      if (r.lost) lost += weight;
      if (r.rescued) rescued += weight;
      if ((r.lost || r.last) && r.now.cash > r.later.cash) exposure += (r.now.cash - r.later.cash) * weight;
      for (const [result, m] of [
        [r.now, now],
        [r.later, later],
      ] as const) {
        if (result.closed) m.closed += weight;
        if (result.profit) m.profit += weight;
        m.failed += result.failed * weight;
        m.cash += result.cash * weight;
        m.capped += result.capped * weight;
      }
    }
    const saving = now.failed - later.failed - before;
    if (saving > bestSaving) bestSaving = saving;
  }
  const odds = (n: bigint, d = mass) => (d ? Number((n * 10000n) / d) : null);
  const mean = (n: bigint) => (mass ? String(n / mass) : null);
  const show = (m: typeof now) => ({
    profitBps: odds(m.profit),
    closedBps: odds(m.closed),
    failedFees: mean(m.failed),
    cash: mean(m.cash),
    capped: mean(m.capped),
  });
  const saving = now.failed - later.failed;
  const value =
    paths.length >= 2 && saving > 0n && later.cash > now.cash && later.profit >= now.profit && later.profit > 0n;
  const robust = value && later.closed >= now.closed && later.capped > now.capped && saving - bestSaving > exposure;
  return {
    indices,
    span,
    immediateBps: odds(immediate),
    nextBps: odds(next),
    lastBps: odds(last),
    lastGivenFillBps: odds(last, immediate),
    lostBps: odds(lost),
    rescuedBps: odds(rescued),
    exposure: mean(exposure),
    saving: mean(saving),
    remainingSaving: mean(saving - bestSaving),
    now: show(now),
    later: show(later),
    value,
    robust,
  };
}

/** Keep the amount and minimum fixed. Only the first eligible retry can wait. */
export function lastchanceSale(mode: LastchanceMode, q: LastchanceTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(['lastchanceScreen', 'lastchanceValue', 'lastchance'].includes(mode));
  const forecast = lastchanceForecast(q, lastchancePaths(q, xs, ts));
  const kind = q.held === q.original ? ('whole' as const) : ('balance' as const);
  const { value, robust } = forecast;
  return {
    at: q.at,
    mode,
    kind,
    held: String(q.held),
    credit: String(q.minimum),
    target: String(q.target),
    fee: String(q.fee),
    failed: String(q.failed),
    basis: String(q.basis),
    original: String(q.original),
    proceeds: String(q.proceeds),
    remainingMs: q.remainingMs,
    lagMs: q.lagMs,
    wait: mode === 'lastchanceValue' ? value : robust,
    value,
    robust,
    forecast,
  };
}
export type LastchanceEvent = ReturnType<typeof lastchanceSale>;
