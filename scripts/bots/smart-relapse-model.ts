/** Development replay only. A retry is a sale of a lot whose earlier sale
 * already failed. No hypothetical failed-swap output is an account input.
 */
import assert from 'node:assert/strict';
import type { ExitQuote } from './smart-opportunity-rule';
import { HOUR } from './smart-window-model';

export type SaleMiss = { at: number; quotedAt: number; minimum: bigint };
const END = 502,
  DAY = 24 * HOUR;
const RATE = 10n ** 20n,
  BPS = 10000n;
const abs = (n: bigint) => (n < 0n ? -n : n);

/** Transport historical changes in both reserves to the current visible
 * depth. Use exactly the same whole-lot haircut at signing and inclusion.
 */
export function retryBook(q: ExitQuote, x: bigint, t: bigint) {
  assert(q.held > 0n && q.sellRate >= 0n && q.sellRate < RATE && x >= 0n && t >= 0n);
  const gross = (q.held * x) / (q.held + t);
  const credit = (((gross * (RATE - q.sellRate)) / RATE) * 9950n) / BPS;
  return { credit, legal: t >= 19n * q.held && credit > 0n };
}

/** Match earlier failed quotes followed by a comparable rebound at the same
 * elapsed time. Choose by information available at the historical retry and
 * only then score the following hour. Keep the current failure sequence out.
 */
export function retryPairs(
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  misses: readonly SaleMiss[],
  at: number
) {
  assert(Number.isSafeInteger(at) && at > 0 && misses.length);
  assert(xs.length === END + 1 && ts.length === END + 1 && xs.every((x) => x > 0n) && ts.every((t) => t > 0n));
  for (const [i, m] of misses.entries()) {
    assert(Number.isSafeInteger(m.quotedAt) && Number.isSafeInteger(m.at) && m.minimum > 0n);
    assert(m.quotedAt >= 0 && m.quotedAt <= m.at && m.at < at && (!i || m.quotedAt > misses[i - 1].at));
  }
  const book = retryBook(q, q.x, q.t);
  assert(book.legal && book.credit === q.minimum);
  const last = misses[misses.length - 1];
  const gap = Math.ceil((at - last.quotedAt) / HOUR);
  const cutoff = END - Math.ceil((at - misses[0].quotedAt) / HOUR);
  // A previous miss and its later retry cannot be the same historical hour.
  const span = Math.max(2, gap);
  const path = xs.map((x, i) => retryBook(q, (q.x * x) / xs[END], (q.t * ts[i]) / ts[END]));
  const shift = (a: bigint, b: bigint) => ((b - a) * BPS) / a;
  const recovery = shift(last.minimum, q.minimum);
  const recent = path[END - 1].credit ? shift(path[END - 1].credit, q.minimum) : 0n;
  const candidates: { index: number; distance: bigint }[] = [];
  for (let i = span; i + 1 < cutoff; i++) {
    const first = path[i - span],
      prior = path[i - 1],
      retry = path[i];
    if (!first.legal || !retry.legal || !prior.credit || path[i - span + 1].credit >= first.credit) continue;
    const change = shift(first.credit, retry.credit);
    if (change >= 0n !== recovery >= 0n) continue;
    const distance = abs(change - recovery) + abs(shift(prior.credit, retry.credit) - recent);
    candidates.push({ index: i, distance });
  }
  candidates.sort((a, b) => (a.distance === b.distance ? b.index - a.index : a.distance < b.distance ? -1 : 1));
  const indices: number[] = [];
  for (const { index } of candidates) {
    if (indices.every((i) => Math.abs(i - index) >= Math.max(24, span + 2))) indices.push(index);
  }
  const outcomes = indices.map((i) => retryBook(q, (q.x * xs[i + 1]) / xs[i], (q.t * ts[i + 1]) / ts[i]));
  return {
    gap,
    span,
    cutoff,
    indices,
    repeat: outcomes.filter((v) => v.credit < q.minimum).length,
    blocked: outcomes.filter((v) => !v.legal).length,
    impactBps: Number((BPS * q.held) / (q.t + q.held)),
  };
}

/** Each prior day of paid sale misses contributes at most one adverse vote.
 * Its weight decays by age and by the confirmed receipt delay. A prompt
 * failure alone supplies no evidence for delayed slippage.
 */
export function missWeight(misses: readonly SaleMiss[], at: number) {
  assert(Number.isSafeInteger(at));
  const weights = new Map<number, bigint>();
  for (const m of misses) {
    assert(
      Number.isSafeInteger(m.at) &&
        Number.isSafeInteger(m.quotedAt) &&
        m.quotedAt >= 0 &&
        m.at >= m.quotedAt &&
        m.at < at
    );
    const age = at - m.at,
      day = Math.floor(age / DAY);
    const lag = BigInt(Math.min(HOUR, m.at - m.quotedAt));
    const weight = (BPS * lag * BigInt(DAY)) / (BigInt(HOUR) * (BigInt(DAY) + BigInt(age)));
    if (weight > (weights.get(day) ?? 0n)) weights.set(day, weight);
  }
  return [...weights.values()].reduce((s, w) => s + w, 0n);
}

/** Blend one delayed prior, non-overlapping pairs and the lot's own history.
 * Charge a successful sale's guaranteed surplus for giving it up. A blocked
 * follow-up also puts principal at risk. All amounts remain in codec units.
 */
export function repeatRisk(
  q: ExitQuote,
  priorLateBps: number,
  paths: number,
  repeat: number,
  blocked: number,
  weight: bigint
) {
  assert([priorLateBps, paths, repeat, blocked, q.lagMs].every((v) => Number.isSafeInteger(v) && v >= 0));
  assert(
    priorLateBps <= 10000 &&
      paths <= 21 &&
      repeat <= paths &&
      blocked <= paths &&
      weight >= 0n &&
      q.lagMs > 0 &&
      q.lagMs <= HOUR
  );
  assert(
    q.basis > 0n &&
      q.fee > 0n &&
      q.available >= 2n * q.fee &&
      q.minimum > q.basis + q.fee &&
      q.minimum >= q.target &&
      q.target > 0n
  );
  const lag = BigInt(q.lagMs),
    mass = BigInt(HOUR) * (BPS * BigInt(1 + paths) + weight);
  const miss = lag * (BPS - BigInt(priorLateBps) + BPS * BigInt(repeat) + weight);
  const fill = mass - miss;
  const lost = fill * (q.minimum - q.basis - q.fee);
  const saved = miss * q.fee;
  const reserve = lag * BigInt(blocked) * BPS * q.basis;
  const supported = paths > 0 && weight > 0n;
  return {
    fillBps: Number((fill * BPS) / mass),
    expectedMissFee: String(saved / mass),
    forgoneProfit: String(lost / mass),
    liquidityCost: String(reserve / mass),
    edge: String((saved - lost - reserve) / mass),
    supported,
    risk: supported && miss > fill,
    value: supported && saved > lost + reserve,
  };
}
