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

/** Separate a first pause from longer inactivity. A reserve move can leave the
 * floored protected quote unchanged and still counts as an update. */
function state(updated: boolean, previous: boolean, bps: number) {
  if (!updated) return previous ? 'pause' : 'idle';
  if (bps > 50) return 'rapidUp';
  if (bps < -50) return 'rapidDown';
  return 'ordinary';
}

/** Equal mixture of recent market activity and historical activity following
 * this state. Add one of each binary outcome to each rate before mixing. */
function exposure(c: Counts, omit: Counts, estimateMs: number, recentUpdates = c.recentUpdates) {
  const observations = BigInt(c.examples - omit.examples + 2),
    changed = BigInt(c.updates - omit.updates + 1);
  const recent = BigInt(DAY + 2),
    active = BigInt(recentUpdates + 1);
  const update = (changed * recent + active * observations) * BigInt(estimateMs);
  const possible = 2n * observations * recent * BigInt(HOUR);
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

/** Score the current order using only observations through the signing time.
 * Leave out one trailing 24-hour block at a time in both estimates together. */
export function refreshAccess(
  input: bigint,
  minimum: bigint,
  terms: RecoveryTerms,
  xs: Series,
  ts: Series,
  elapsedMs: number,
  estimateMs: number
) {
  const { x, t, costs, lotCap } = terms;
  assert(xs.length === LAST + 1 && ts.length === LAST + 1 && xs.every((v) => v > 1n) && ts.every((v) => v > 1n));
  assert(x > 1n && t > 1n && input > 0n && input <= terms.ceiling && minimum > 0n && minimum <= lotCap);
  assert.equal(trailingBid(input, x, t, costs), minimum);
  assert([elapsedMs, estimateMs].every((ms) => Number.isSafeInteger(ms) && ms > 0 && ms <= HOUR));
  const moved = (i: number) => xs[i] !== xs[i - 1] || ts[i] !== ts[i - 1];
  const quote = (i: number) => trailingBid(input, xs[i], ts[i], costs);
  const prior = LAST - Number(elapsedMs === HOUR);
  const hourBps = speed(quote(prior), minimum, elapsedMs);
  const current = state(xs[prior] !== x || ts[prior] !== t, moved(prior), hourBps);
  const blank = (): Counts => ({ examples: 0, updates: 0, stale: 0, excess: 0, recentUpdates: 0 });
  const blocks = Array.from({ length: Math.ceil((LAST - 2) / DAY) }, blank);
  let shortfall = 0n,
    previousDay = 0;
  for (let i = 2; i < LAST; i++) {
    const block = blocks[Math.floor((LAST - 1 - i) / DAY)];
    const active = moved(i);
    const past = state(active, moved(i - 1), active ? speed(quote(i - 1), quote(i), HOUR) : 0);
    const update = moved(i + 1);
    if (update && LAST - i <= DAY) block.recentUpdates++;
    else if (update && LAST - i <= 2 * DAY) previousDay++;
    if (past !== current) continue;
    block.examples++;
    if (!update) continue;
    block.updates++;
    const nextX = (x * xs[i + 1]) / xs[i],
      nextT = (t * ts[i + 1]) / ts[i];
    const held = nextX && nextT ? trailingBid(input, nextX, nextT, costs) : 0n;
    if (held < minimum) {
      block.stale++;
      shortfall += minimum - held;
    } else if (held > lotCap) block.excess++;
  }
  const totals = blank();
  for (const block of blocks) for (const k of Object.keys(totals) as (keyof Counts)[]) totals[k] += block[k];
  assert(totals.recentUpdates <= DAY);
  const ordinary = exposure(totals, blank(), estimateMs);
  let stress = ordinary,
    optimistic = ordinary;
  for (const block of blocks) {
    // Keep a complete 24-hour activity sample when omitting the latest day.
    const p = exposure(totals, block, estimateMs, block === blocks[0] ? previousDay : totals.recentUpdates);
    if (p.missed * stress.fill > stress.missed * p.fill) stress = p;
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
