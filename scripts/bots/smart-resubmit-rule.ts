/** Paper decision at the first executable retry of a final staged balance. */
import assert from 'node:assert/strict';
import { HOUR } from './smart-passage-model';
import { resubmitPaths, resubmitPath, type ResubmitTerms } from './smart-resubmit-model';
import type { ResubmitMode } from './smart-resubmit-validation';

/** Compare both choices at matched speeds. Keep each origin intact when
 * dropping its favorable contribution, including prompt and delayed fills. */
export function compareResubmissions(q: ResubmitTerms, paths: ReturnType<typeof resubmitPaths>) {
  assert(Number.isSafeInteger(q.lagMs) && q.lagMs > 0 && q.lagMs <= HOUR);
  const indices = paths.map((p) => p.index),
    span = Math.ceil(q.remainingMs / HOUR);
  const gap = Math.max(2, Math.ceil((q.at - q.miss.quotedAt) / HOUR));
  for (const [i, j] of indices.entries()) {
    assert(
      Number.isInteger(j) &&
        j >= Math.max(24, gap) &&
        j + span <= 501 - Math.ceil(q.ageMs / HOUR) &&
        indices.slice(0, i).every((x) => Math.abs(j - x) >= Math.max(24, gap + 2))
    );
  }
  const empty = () => ({
    signed: 0n,
    next: 0n,
    firstFill: 0n,
    closed: 0n,
    profit: 0n,
    fees: 0n,
    failed: 0n,
    cash: 0n,
    capped: 0n,
    time: 0n,
  });
  const now = empty(),
    later = empty(),
    mass = BigInt(paths.length * HOUR);
  let best = 0n;
  for (const { path } of paths) {
    const before = later.capped - now.capped;
    for (const delay of [0, 1] as const) {
      const w = BigInt(delay ? q.lagMs : HOUR - q.lagMs);
      if (!w) continue;
      for (const [wait, m] of [
        [false, now],
        [true, later],
      ] as const) {
        const r = resubmitPath(q, path, delay, wait);
        if (r.signed !== null) m.signed += w;
        if (r.signed === 1) m.next += w;
        if (!r.misses && r.closed) m.firstFill += w;
        if (r.closed) m.closed += w;
        if (r.profit) m.profit += w;
        m.fees += w * r.paid;
        m.failed += w * q.fee * r.misses;
        m.cash += w * r.cash;
        m.capped += w * r.capped;
        m.time += w * BigInt(r.time);
      }
    }
    const gain = later.capped - now.capped - before;
    if (gain > best) best = gain;
  }
  const summarize = (m: typeof now) => {
    if (!mass) return null;
    const bps = (value: bigint) => Number((value * 10000n) / mass);
    return {
      signedBps: bps(m.signed),
      nextHourBps: bps(m.next),
      firstFillBps: bps(m.firstFill),
      closedBps: bps(m.closed),
      profitBps: bps(m.profit),
      fees: String(m.fees / mass),
      failedFees: String(m.failed / mass),
      cash: String(m.cash / mass),
      capped: String(m.capped / mass),
      msToCloseOrLimit: Number(m.time / mass),
    };
  };
  const gain = later.capped - now.capped - best;
  const robust =
    paths.length >= 2 &&
    later.closed >= now.closed &&
    later.profit >= now.profit &&
    later.profit > 0n &&
    later.failed < now.failed &&
    later.cash > now.cash &&
    gain > 0n;
  return {
    indices,
    span,
    now: summarize(now),
    later: summarize(later),
    trimmedGain: paths.length > 1 ? String(gain / (mass - BigInt(HOUR))) : null,
    robust,
  };
}

/** Keep the order terms unchanged. The wait arm skips one decision,
 * then the ledger checks each subsequent quote under the native rules. */
export function resubmitSale(mode: ResubmitMode, q: ResubmitTerms, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(['resubmitScreen', 'resubmitWait', 'resubmit'].includes(mode));
  const forecast = compareResubmissions(q, resubmitPaths(q, xs, ts));
  return {
    at: q.at,
    mode,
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
    robust: forecast.robust,
    wait: mode === 'resubmitWait' || forecast.robust,
    forecast,
  };
}
export type ResubmitEvent = ReturnType<typeof resubmitSale>;
