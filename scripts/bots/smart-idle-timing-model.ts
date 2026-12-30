/** Paper-only choice between signing an idle group's current bid and waiting
 * for another eligible quote in the next signal hour. All money uses base units. */
import assert from 'node:assert/strict';
import { bidImpactLimit } from '@/features/bot-trading/quote-target';
import { compareBids, settleBid } from './smart-defer-model';
import { jointOrigins } from './smart-joint-model';
import type { RecoveryTerms } from './smart-recovery-model';
import { HOUR, HOURS } from './smart-validation-replay';

type Grant = { panel: string; phase: number; startMs: number };
export type Substitute = Grant & { replaced: boolean };
type Quote = Parameters<typeof settleBid>[0];
type Depth = ReturnType<typeof compareBids>;
const RATE = 10n ** 20n;
const DAY = 24;

/** Each previously expired wait grant that had a first quote contributes
 * one vote, including lost opportunities. Never inspect an unfinished vote. */
export function substituteOdds(rows: readonly Substitute[], grant: Grant) {
  const starts = new Set<number>();
  let replaced = 0;
  for (const row of rows) {
    if (row.panel !== grant.panel || row.phase !== grant.phase || row.startMs + HOURS * HOUR > grant.startMs) continue;
    assert(!starts.has(row.startMs));
    starts.add(row.startMs);
    if (row.replaced) replaced++;
  }
  return { groups: starts.size, replaced };
}
type Odds = ReturnType<typeof substituteOdds>;

/** Match the current book exactly through the two potential purchase lags
 * using relative moves. Fade the level adjustment over the rest of a day.
 * All subsequent exits face the historical absolute liquidity and price. */
export function timingBook(xs: readonly bigint[], ts: readonly bigint[], i: number, terms: RecoveryTerms) {
  const pools: { x: bigint; t: bigint }[] = [];
  const reserve = (v: readonly bigint[], now: bigint, h: number) => {
    if (h >= DAY) return v[i + h];
    const relative = (v[i + h] * now) / v[i];
    const hours = BigInt(Math.max(0, h - 2));
    return (relative * (22n - hours) + v[i + h] * hours) / 22n;
  };
  return (h: number) => {
    assert(Number.isInteger(h) && h >= 0 && h * HOUR < terms.remainingMs && i + h < 502);
    return (pools[h] ??= { x: reserve(xs, terms.x, h), t: reserve(ts, terms.t, h) });
  };
}

/** Retain the size, impact ceiling, gross lot cap, price floor and expiry
 * guard for the projected bid. Actual replacements are sized afresh. */
export function nextHourBid(q: Quote, terms: RecoveryTerms, pool: { x: bigint; t: bigint }) {
  const { costs: c, lotCap, limitBps, remainingMs } = terms;
  const net = (q.input * (RATE - c.buyRate)) / RATE;
  const gross = (net * pool.t) / (pool.x + net);
  const cap = limitBps * BigInt(bidImpactLimit('smart-v22', q.input, c.buyFee + c.sellFee));
  assert(net > 0n && limitBps > 0n && limitBps <= 500n && q.floor > 0n && q.floor <= q.minimum);
  return (
    remainingMs > 26 * HOUR &&
    gross <= lotCap &&
    net * 1000000n <= cap * (pool.x + net) &&
    (gross * (RATE - c.slip)) / RATE >= q.floor
  );
}

/** Price a missing opportunity at zero. Estimate the value conditional
 * on another eligible bid, then apply the group frequency with one prior
 * success and miss. Use the exact signed weight, even below one basis point. */
export function timingDepth(
  { now, later }: Pick<Depth, 'now' | 'later'>,
  odds: Odds,
  fee: bigint,
  paths: number,
  eligible: number
) {
  assert(Number.isInteger(eligible) && eligible >= 0 && eligible <= paths && paths > 0 && fee > 0n);
  assert(odds.replaced >= 0 && odds.groups >= odds.replaced);
  const numerator = BigInt(later.cash) * BigInt(paths) * BigInt(odds.replaced + 1);
  const denominator = BigInt(eligible) * BigInt(odds.groups + 2);
  const wait = numerator > 0n && denominator ? (numerator + denominator - 1n) / denominator : 0n;
  const reason =
    now.winBps <= 5000
      ? 'profit'
      : BigInt(now.trimmed) <= 0n
        ? 'concentration'
        : BigInt(now.debit) > fee
          ? 'inventory'
          : BigInt(now.cash) <= wait
            ? 'wait'
            : 'enter';
  return { now, later, wait: String(wait), reason };
}

/** Compare the same complete historical paths and clocks at both depths.
 * The two purchase opportunities share a clock within a path. Sales can
 * fail, pay fees, retry or expire. Holding unsold DAI gets no cash credit. */
export function idleForecast(q: Quote, xs: readonly bigint[], ts: readonly bigint[], terms: RecoveryTerms, odds: Odds) {
  assert(Number.isSafeInteger(q.estimateMs) && q.estimateMs > 0 && q.estimateMs <= HOUR);
  assert(terms.opening && terms.remainingMs > 25 * HOUR);
  const origins = jointOrigins(q, xs, ts, { ...terms, remainingMs: Math.ceil(terms.remainingMs / HOUR) * HOUR });
  let eligible = 0;
  const paths = origins.map((i) => {
    const book = timingBook(xs, ts, i, terms);
    const sign = nextHourBid(q, terms, book(1)) ? 1 : null;
    if (sign) eligible++;
    return ([0, 1] as const).flatMap((lag) => {
      const weight = BigInt(lag ? q.estimateMs : HOUR - q.estimateMs);
      if (!weight) return [];
      const pair = (depth: 1n | 2n) => ({
        now: settleBid(q, terms, book, 0, lag, depth),
        later: settleBid(q, terms, book, sign, lag, depth),
      });
      return [{ weight, full: pair(1n), half: pair(2n) }];
    });
  });
  const fee = terms.costs.sellFee;
  const score = (key: 'full' | 'half') =>
    timingDepth(
      compareBids(
        paths.map((p) => p.map((r) => ({ weight: r.weight, pair: r[key] }))),
        fee
      ),
      odds,
      fee,
      paths.length,
      eligible
    );
  const full = score('full'),
    half = score('half');
  return { paths: paths.length, eligible, odds, full, half, enter: full.reason === 'enter' && half.reason === 'enter' };
}
