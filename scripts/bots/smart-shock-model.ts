/** Delayed first bids. Estimate reserve movement separately from the signed
 * receipt conditional on movement. Never condition on a future execution book. */
import assert from 'node:assert/strict';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { HOUR } from './smart-window-model';

const LAST = 502;
const DAY = 24;
type Series = readonly bigint[];
type Counts = { examples: number; updates: number; stale: number; excess: number; recentUpdates: number };

/** Signed hourly speed of the executable DAI minimum for the same input. */
function speed(before: bigint, after: bigint, elapsed: number) {
  if (before === after) return 0;
  const move = (20000n * (after - before) * BigInt(HOUR)) / ((after + before) * BigInt(elapsed));
  return Number(move > 20000n ? 20000n : move < -20000n ? -20000n : move);
}

/** Compare squared, dimensionless integer bps. The maximum 24-hour sum
 * is 24 * 20,000², so multiplying either side by four stays exact. */
export function extremeMove(move: number, squares: number) {
  return DAY * move * move > 4 * Math.max(DAY * 50 * 50, squares);
}

/** Isolate a tail event and its direction for one subsequent hour. */
function state(updated: boolean, previous: boolean, bps: number, extreme: boolean, echo: number) {
  if (extreme) return bps > 0 ? 'extremeUp' : 'extremeDown';
  if (echo) return echo > 0 ? 'echoUp' : 'echoDown';
  if (!updated) return previous ? 'pause' : 'idle';
  if (bps > 50) return 'rapidUp';
  if (bps < -50) return 'rapidDown';
  return 'ordinary';
}

/** Equal mixture of recent market activity and historical activity following
 * this state. Add one of each binary outcome to each rate before mixing. */
function exposure(c: Counts, omit: Counts, estimateMs: number, recentUpdates: number, forceChange = false) {
  const observations = BigInt(c.examples - omit.examples + 2),
    changed = BigInt(c.updates - omit.updates + 1);
  const recent = BigInt(DAY + 2),
    active = BigInt(recentUpdates + 1);
  const possible = 2n * observations * recent * BigInt(HOUR);
  const update = forceChange ? possible : (changed * recent + active * observations) * BigInt(estimateMs);
  const bad = BigInt(c.stale + c.excess - omit.stale - omit.excess + 1);
  const missed = update * bad,
    total = possible * (changed + 1n);
  return {
    fill: total - missed,
    missed,
    updateBps: Number((10000n * update) / possible),
    adverseBps: Number((10000n * bad) / (changed + 1n)),
  };
}

/** Apply observed book changes to a fixed order. A partial observation
 * is usable as a signal only, never as a completed transition label. */
export function shockForecast(
  xs: Series,
  ts: Series,
  x: bigint,
  t: bigint,
  elapsedMs: number,
  estimateMs: number,
  quote: (x: bigint, t: bigint) => bigint,
  minimum: bigint,
  lotCap?: bigint
) {
  assert(xs.length === LAST + 1 && ts.length === LAST + 1 && xs.every((v) => v > 1n) && ts.every((v) => v > 1n));
  assert(x > 1n && t > 1n && minimum > 0n && (lotCap === undefined || minimum <= lotCap));
  assert.equal(quote(x, t), minimum);
  assert([elapsedMs, estimateMs].every((ms) => Number.isSafeInteger(ms) && ms > 0 && ms <= HOUR));
  const moved = (i: number) => xs[i] !== xs[i - 1] || ts[i] !== ts[i - 1];
  const prior = LAST - Number(elapsedMs === HOUR);
  const moves = [0],
    tails = [0];
  let squares = 0,
    last = quote(xs[0], ts[0]);
  for (let i = 1; i <= prior; i++) {
    const next = moved(i) ? quote(xs[i], ts[i]) : last;
    const move = speed(last, next, HOUR);
    moves.push(move);
    tails.push(i > DAY && extremeMove(move, squares) ? move : 0);
    squares += move * move;
    if (i > DAY) squares -= moves[i - DAY] ** 2;
    last = next;
  }
  const hourBps = speed(last, minimum, elapsedMs);
  const extreme = extremeMove(hourBps, squares);
  const echo = !!tails[prior];
  const current = state(xs[prior] !== x || ts[prior] !== t, moved(prior), hourBps, extreme, tails[prior]);
  const first = DAY + 2;
  const blank = (): Counts => ({ examples: 0, updates: 0, stale: 0, excess: 0, recentUpdates: 0 });
  const blocks = Array.from({ length: Math.ceil((LAST - first) / DAY) }, blank);
  let shortfall = 0n,
    previousDay = 0;
  for (let i = first; i < LAST; i++) {
    const block = blocks[Math.floor((LAST - 1 - i) / DAY)];
    const active = moved(i);
    const past = state(active, moved(i - 1), moves[i], !!tails[i], tails[i - 1]);
    const update = moved(i + 1);
    if (update && LAST - i <= DAY) block.recentUpdates++;
    else if (update && LAST - i <= 2 * DAY) previousDay++;
    if (past !== current) continue;
    block.examples++;
    if (!update) continue;
    block.updates++;
    const nextX = (x * xs[i + 1]) / xs[i],
      nextT = (t * ts[i + 1]) / ts[i];
    const held = nextX && nextT ? quote(nextX, nextT) : 0n;
    if (held < minimum) {
      block.stale++;
      shortfall += minimum - held;
    } else if (lotCap !== undefined && held > lotCap) block.excess++;
  }
  const totals = blank();
  for (const block of blocks) for (const k of Object.keys(totals) as (keyof Counts)[]) totals[k] += block[k];
  assert(totals.recentUpdates <= DAY);
  const ordinary = exposure(totals, blank(), estimateMs, totals.recentUpdates);
  // Around extremes, also require access if the book definitely updates.
  // The actual probability forecast and the favorable bound stay unforced.
  const tail = extreme || echo;
  let stress = tail ? exposure(totals, blank(), estimateMs, totals.recentUpdates, true) : ordinary,
    optimistic = ordinary;
  for (const block of blocks) {
    // Keep a complete 24-hour activity sample when omitting the latest day.
    const p = exposure(totals, block, estimateMs, block === blocks[0] ? previousDay : totals.recentUpdates);
    const worst = tail ? exposure(totals, block, estimateMs, totals.recentUpdates, true) : p;
    if (worst.missed * stress.fill > stress.missed * worst.fill) stress = worst;
    if (p.missed * optimistic.fill < optimistic.missed * p.fill) optimistic = p;
  }
  const bps = (p: typeof ordinary) => Number((10000n * p.fill) / (p.fill + p.missed));
  const days = blocks.filter((b) => b.updates > 0).length;
  return {
    ordinary,
    stress,
    optimistic,
    stats: {
      ...totals,
      state: current,
      hourBps,
      extreme,
      echo,
      squares,
      previousExtremeBps: tails[prior],
      rapid: Math.abs(hourBps) > 50,
      days,
      updateBps: ordinary.updateBps,
      adverseBps: ordinary.adverseBps,
      fillBps: bps(ordinary),
      stressBps: bps(stress),
      optimisticBps: bps(optimistic),
      meanShortfallBps: totals.stale ? Number((10000n * shortfall) / (minimum * BigInt(totals.stale))) : null,
    },
  };
}

/** Forecast the protected DAI receipt using the exact proposed XOR and cap. */
export function shockAccess(
  input: bigint,
  minimum: bigint,
  terms: RecoveryTerms,
  xs: Series,
  ts: Series,
  elapsedMs: number,
  estimateMs: number
) {
  const { x, t, costs, lotCap } = terms;
  assert(input > 0n && input <= terms.ceiling);
  return shockForecast(xs, ts, x, t, elapsedMs, estimateMs, (a, b) => trailingBid(input, a, b, costs), minimum, lotCap);
}
