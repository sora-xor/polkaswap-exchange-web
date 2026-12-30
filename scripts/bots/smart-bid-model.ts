/** Offline Smart entry model. No session outcomes, scenario labels or pending receipts enter a forecast. */
import assert from 'node:assert/strict';
import { bidImpactLimit } from '@/features/bot-trading/quote-target';
import { expiryBook, passage, type Branch } from './smart-expiry-model';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';

const HOUR = 3_600_000;
const DAY = 24;
const NOW = 502;
const RATE = 10n ** 20n;
type Series = readonly bigint[];
type Pool = { x: bigint; t: bigint };
type Attempt = 'fill' | 'stale' | 'skip' | 'excess';
export type TimingPair = { now: Attempt; later: Attempt; refresh: boolean; offset: number };

/** Symmetric basis point change in DAI per XOR. Scale only the unfinished interval. */
function movement(a: Pool, b: Pool, ms = HOUR) {
  const end = b.t * a.x,
    start = a.t * b.x;
  const bp = (20000n * (end - start) * BigInt(HOUR)) / ((end + start) * BigInt(ms));
  return Number(bp > 20000n ? 20000n : bp < -20000n ? -20000n : bp);
}

/** Match the onset, continuation and pause of a discount separately. The preceding day
 * excludes both of the recent moves, so a single shock cannot create its own trend.
 */
export function bidOrigins(xs: Series, ts: Series, current: Pool, elapsedMs: number) {
  assert(xs.length === NOW + 1 && ts.length === NOW + 1 && xs.every((x) => x > 1n) && ts.every((t) => t > 1n));
  assert(current.x > 1n && current.t > 1n && Number.isSafeInteger(elapsedMs) && elapsedMs > 0 && elapsedMs <= HOUR);
  const pool = (i: number) => ({ x: xs[i], t: ts[i] });
  const describe = (prior: number, end: Pool, elapsed: number) => {
    const hour = movement(pool(prior), end, elapsed);
    const previous = movement(pool(prior - 1), pool(prior));
    const trend = movement(pool(prior - 1 - DAY), pool(prior - 1));
    const state =
      hour > 50
        ? previous > 50
          ? 'continuation'
          : 'shock'
        : hour < -50
          ? 'rebound'
          : previous > 50
            ? 'pause'
            : 'quiet';
    return { state, hour, previous, trend };
  };
  const signal = describe(NOW - Number(elapsedMs === HOUR), current, elapsedMs);
  const candidates: { offset: number; distance: number }[] = [];
  for (let i = DAY + 2; i + 2 < NOW; i++) {
    const past = describe(i - 1, pool(i), HOUR);
    if (past.state !== signal.state) continue;
    const distance =
      Math.abs(past.hour - signal.hour) +
      Math.abs(past.previous - signal.previous) +
      Math.abs(past.trend - signal.trend);
    candidates.push({ offset: NOW - i, distance });
  }
  candidates.sort((a, b) => a.distance - b.distance || a.offset - b.offset);
  const offsets: number[] = [];
  for (const { offset } of candidates)
    if (offsets.every((other) => Math.abs(offset - other) >= DAY)) offsets.push(offset);
  return { signal, offsets };
}

/** Compare access to the same guaranteed lot. A worse replacement is a missed opportunity
 * for this lot. A better one gets no extra credit. Both receipts must clear their own quote.
 */
export function timingPair(
  q: bigint,
  minimum: bigint,
  terms: RecoveryTerms,
  one: Pool,
  two: Pool,
  offset: number
): TimingPair {
  const { costs: c, lotCap } = terms;
  assert(
    q > 0n &&
      q <= terms.ceiling &&
      minimum > 0n &&
      minimum <= lotCap &&
      one.x > 0n &&
      one.t > 0n &&
      two.x > 0n &&
      two.t > 0n
  );
  const first = trailingBid(q, one.x, one.t, c);
  const second = trailingBid(q, two.x, two.t, c);
  const outcome = (held: bigint, signed: bigint): Attempt =>
    held < signed ? 'stale' : held > lotCap ? 'excess' : 'fill';
  const net = (q * (RATE - c.buyRate)) / RATE;
  const impact = BigInt(bidImpactLimit('smart-v22', q, c.buyFee + c.sellFee));
  const refresh =
    terms.remainingMs > (DAY + 1) * HOUR &&
    first >= minimum &&
    (net * one.t) / (one.x + net) <= lotCap &&
    net * 1000000n <= terms.limitBps * impact * (one.x + net);
  return { offset, now: outcome(first, minimum), refresh, later: refresh ? outcome(second, first) : 'skip' };
}

/** A recovery episode is one continuous stretch of legal, profitable sale quotes.
 * Group by signing hour, even if overlapping origins or retries change the receipt time.
 * Zero the largest group's positive cash, retaining every sunk cost on unsold paths.
 */
export function recoveryEvidence(
  book: readonly { out: bigint; legal: boolean }[],
  basis: bigint,
  paths: readonly Branch[]
) {
  assert(basis > 0n && paths.length > 0);
  let episode = 0,
    active = false;
  const ids = book.map((tick) => {
    const profitable = tick.legal && tick.out > basis;
    if (profitable && !active) episode++;
    active = profitable;
    return active ? episode : 0;
  });
  const groups = new Map<number, bigint>();
  let cash = 0n,
    best = 0n,
    sold = 0,
    failures = 0;
  for (const [origin, path] of paths.entries()) {
    cash += path.cash;
    failures += path.failures;
    if (!path.sold) {
      assert(path.cash < 0n);
      continue;
    }
    const id = ids[origin + path.hours - 1];
    assert(id && path.cash > 0n);
    const sum = (groups.get(id) ?? 0n) + path.cash;
    groups.set(id, sum);
    if (sum > best) best = sum;
    sold++;
  }
  return {
    paths: paths.length,
    sold,
    failures,
    episodes: groups.size,
    cash: String(cash),
    trimmed: String(cash - best),
  };
}

/** Cross the clock mixture with a conditional recovery value for today's minimum lot.
 * One failed bid spends its network fee. An excess receipt leaves principal locked.
 * Test the timing advantage again without its strongest matched day.
 */
export function accessValue(
  pairs: readonly TimingPair[],
  estimateMs: number,
  fee: bigint,
  q: bigint,
  recovery: ReturnType<typeof recoveryEvidence>
) {
  assert(
    Number.isSafeInteger(estimateMs) && estimateMs > 0 && estimateMs <= HOUR && fee > 0n && q > 0n && recovery.paths > 0
  );
  const late = BigInt(estimateMs),
    fast = BigInt(HOUR - estimateMs);
  const price = (trim: boolean) => {
    const success = BigInt(trim ? recovery.trimmed : recovery.cash);
    const value = (state: Attempt) =>
      state === 'fill'
        ? success
        : state === 'skip'
          ? 0n
          : -BigInt(recovery.paths) * (state === 'stale' ? fee : q + fee);
    let cash = 0n,
      delta = 0n,
      best = 0n,
      worst = 0n;
    for (const pair of pairs) {
      const now = fast * success + late * value(pair.now);
      const later = fast * (pair.refresh ? success : 0n) + late * value(pair.later);
      cash += now;
      delta += now - later;
      if (now - later > best) best = now - later;
      if (now - later < worst) worst = now - later;
    }
    return {
      cash: String(cash),
      delta: String(delta),
      afterBest: String(delta - best),
      afterWorst: String(delta - worst),
    };
  };
  return {
    ...recovery,
    denominator: String(BigInt(pairs.length * recovery.paths) * BigInt(HOUR)),
    ordinary: price(false),
    robust: price(true),
  };
}

/** Reprice two consecutive reserve moves on today's pool. Estimate liquidation separately
 * on absolute historical books through the remaining receipt deadline, at two sale depths.
 */
export function bidPlan(
  q: bigint,
  minimum: bigint,
  xs: Series,
  ts: Series,
  terms: RecoveryTerms,
  elapsedMs: number,
  estimateMs: number
) {
  const { costs: c, remainingMs, x, t, available, lotCap } = terms;
  assert(terms.opening && q > 0n && q <= terms.ceiling && terms.limitBps > 0n && terms.limitBps <= 500n);
  assert(Number.isSafeInteger(remainingMs) && remainingMs > DAY * HOUR && remainingMs <= 336 * HOUR);
  assert(
    c.buyFee > 0n &&
      c.sellFee > 0n &&
      c.buyRate >= 0n &&
      c.buyRate < RATE &&
      c.slip === RATE / 200n &&
      available >= c.buyFee + c.sellFee
  );
  assert(minimum > 0n && minimum <= lotCap && minimum === trailingBid(q, x, t, c));
  const { signal, offsets } = bidOrigins(xs, ts, terms, elapsedMs);
  const pairs: TimingPair[] = [];
  for (const offset of offsets) {
    const i = NOW - offset;
    const book = (j: number) => ({ x: (x * xs[i + j]) / xs[i], t: (t * ts[i + j]) / ts[i] });
    const one = book(1),
      two = book(2);
    if (!one.x || !one.t || !two.x || !two.t) return { signal, pairs: [], status: 'unknown' as const };
    pairs.push(timingPair(q, minimum, terms, one, two, offset));
  }
  if (pairs.length < 3) return { signal, pairs, status: 'unknown' as const };
  const position = {
    held: minimum,
    cost: q + c.buyFee,
    fee: c.sellFee,
    available: available - c.buyFee,
    sellRate: c.sellRate,
    remainingMs,
  };
  const evaluate = (depth: 1n | 2n) => {
    const book = expiryBook(position, xs, ts, depth);
    const paths = passage(book, position, true).map((p) => p.wait);
    const recovery = recoveryEvidence(book, position.cost + c.sellFee, paths);
    return accessValue(pairs, estimateMs, c.buyFee, q, recovery);
  };
  return { signal, pairs, status: 'estimated' as const, full: evaluate(1n), half: evaluate(2n) };
}
