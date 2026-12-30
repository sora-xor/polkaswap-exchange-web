/** Estimate delayed replacement outcomes from fully elapsed development
 * sessions. No observations move between panels or simulated schedules. */
import assert from 'node:assert/strict';
import { HOUR, HOURS } from './smart-validation-replay';

const DAY = 24,
  DAYS = HOURS / DAY;
// Divisible by every possible number of qualifying wallets, one to ten.
const SHARE = 2520n;
const GRANT = SHARE * BigInt(DAYS);
export type Regime = 'rising' | 'falling' | 'range';
export type Label = {
  startMs: number;
  panel: string;
  phase: number;
  wallet: number;
  regime: Regime;
  signed: boolean;
  filled: boolean;
  positive: boolean;
};

/** Direction is XOR per DAI. Compare today's move to the root mean square
 * of seven earlier daily changes, with the standing 50 bp quote haircut as
 * the noise floor. Squared comparisons keep token arithmetic exact. */
export function watchRegime(xs: readonly bigint[], ts: readonly bigint[], x: bigint, t: bigint) {
  assert(xs.length === 503 && ts.length === 503 && x > 0n && t > 0n);
  const move = (endX: bigint, endT: bigint, i: number) => {
    assert(xs[i] > 0n && ts[i] > 0n && endX > 0n && endT > 0n);
    const a = endX * ts[i],
      b = endT * xs[i];
    return (20000n * (a - b)) / (a + b);
  };
  const daily = move(x, t, 502 - DAY);
  let squares = 0n;
  for (let d = 1; d <= 7; d++) {
    const i = 502 - d * DAY;
    squares += move(xs[i], ts[i], i - DAY) ** 2n;
  }
  const trending = daily * daily > 50n ** 2n && 7n * daily * daily > squares;
  const regime: Regime = !trending ? 'range' : daily > 0n ? 'rising' : 'falling';
  return { regime, moveBps: Number(daily), priorSumSquares: Number(squares) };
}

type Counts = { mass: bigint; signed: bigint; filled: bigint; positive: bigint };
const outcomes = ['signed', 'filled', 'positive'] as const;

/** One daily start has at most 1/14 of a grant's weight across all watches.
 * A missing regime falls back to the pooled forecast. The alternative
 * historical benchmark uses one vote for each disjoint phase-zero start. */
export function regimeOdds(rows: readonly Label[], panel: string, startMs: number, regime: Regime) {
  assert(panel && Number.isSafeInteger(startMs) && startMs > 0);
  const elapsed = rows.filter((r) => r.panel === panel && r.startMs + HOURS * HOUR <= startMs);
  const starts = Map.groupBy(elapsed, (r) => r.startMs);
  const prior = (unit: bigint): Counts => ({ mass: 2n * unit, signed: unit, filled: unit, positive: unit });
  const pool = prior(GRANT),
    primary = prior(SHARE),
    local = prior(0n);
  let matches = 0,
    latestEnd: number | null = null;
  const add = (totals: Counts, r: Label, weight: bigint) => {
    totals.mass += weight;
    for (const key of outcomes) if (r[key]) totals[key] += weight;
  };
  for (const [time, group] of starts) {
    assert(
      Number.isSafeInteger(time) &&
        time > 0 &&
        group.length <= 10 &&
        new Set(group.map((r) => r.wallet)).size === group.length
    );
    latestEnd = Math.max(latestEnd ?? 0, time + HOURS * HOUR);
    const share = SHARE / BigInt(group.length);
    if (group.some((r) => r.regime === regime)) matches++;
    for (const r of group) {
      assert(Number.isInteger(r.phase) && r.phase >= 0 && r.phase < DAYS && r.phase === group[0].phase);
      assert(Number.isInteger(r.wallet) && r.wallet >= 0 && r.wallet < 10);
      assert((!r.filled || r.signed) && (!r.positive || r.filled));
      add(pool, r, share);
      if (!r.phase) add(primary, r, share);
      if (r.regime === regime) add(local, r, share);
    }
  }
  // Shrink conditional frequencies towards the common rate with two
  // grant-equivalents of prior mass. Compare odds before decimal conversion.
  const matched = (key: keyof Counts) => local[key] * pool.mass + 2n * GRANT * pool[key];
  const model = {
    mass: matched('mass'),
    signed: matched('signed'),
    filled: matched('filled'),
    positive: matched('positive'),
  };
  const rates = (v: Counts) => ({
    signed: Number(v.signed) / Number(v.mass),
    filled: Number(v.filled) / Number(v.mass),
    positive: Number(v.positive) / Number(v.mass),
  });
  assert(model.mass <= BigInt(Number.MAX_SAFE_INTEGER));
  return {
    days: starts.size,
    matches,
    latestEnd,
    history: rates(primary),
    pooled: rates(pool),
    model: rates(model),
    pooledScarce: 2n * pool.signed < pool.mass,
    scarce: 2n * model.signed < model.mass && model.signed * pool.mass < pool.signed * model.mass,
  };
}

/** A single early order can affect the whole group. Require at least a
 * grant's worth of dates, and enforce the same exit screen in both arms. */
export function advanceRegime(
  odds: ReturnType<typeof regimeOdds>,
  supported: boolean,
  used: boolean,
  arm: 'shadow' | 'pooled' | 'regime'
) {
  if (!supported || used || odds.days < DAYS || arm === 'shadow') return false;
  return arm === 'pooled' ? odds.pooledScarce : odds.matches > 0 && odds.scarce;
}
