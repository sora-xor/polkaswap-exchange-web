/** Development-only buy risk at the final signed size. All amounts are integer base units. */
import assert from 'node:assert/strict';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import { HOUR } from './smart-window-model';

const END = 502;
const DAY = 24;
type Series = readonly bigint[];

/** Signed symmetric basis points per hour, clipped on unfinished intervals. */
function change(before: bigint, after: bigint, ms = HOUR) {
  if (before === after) return 0;
  const value = (20000n * (after - before) * BigInt(HOUR)) / ((after + before) * BigInt(ms));
  return Number(value > 20000n ? 20000n : value < -20000n ? -20000n : value);
}

/** Match moves before inspecting their outcomes. A full day after every historical
 * origin is already complete, including when the current quote is intrahour.
 */
export function surgeAccess(
  input: bigint,
  minimum: bigint,
  terms: RecoveryTerms,
  xs: Series,
  ts: Series,
  elapsedMs: number,
  estimateMs: number
) {
  const { x, t, costs, lotCap } = terms;
  assert(xs.length === END + 1 && ts.length === END + 1 && xs.every((v) => v > 1n) && ts.every((v) => v > 1n));
  assert(x > 1n && t > 1n && input > 0n && input <= terms.ceiling && minimum > 0n && minimum <= lotCap);
  assert.equal(trailingBid(input, x, t, costs), minimum);
  assert([elapsedMs, estimateMs].every((ms) => Number.isSafeInteger(ms) && ms > 0 && ms <= HOUR));
  const bids = xs.map((v, i) => trailingBid(input, v, ts[i], costs));
  const describe = (prior: number, bid: bigint, product: bigint, elapsed: number) => ({
    hourBps: change(bids[prior], bid, elapsed),
    previousBps: change(bids[prior - 1], bids[prior]),
    dayBps: change(bids[prior - 1 - DAY], bids[prior - 1]),
    poolBps: change(xs[prior] * ts[prior], product, elapsed),
  });
  const signal = describe(END - Number(elapsedMs === HOUR), minimum, x * t, elapsedMs);
  const rapid = Math.abs(signal.hourBps) > 50;
  const candidates: { i: number; distance: number }[] = [];
  for (let i = DAY + 2; i + DAY < END; i++) {
    const prior = describe(i - 1, bids[i], xs[i] * ts[i], HOUR);
    if (rapid ? Math.sign(signal.hourBps) * prior.hourBps < Math.abs(signal.hourBps) : Math.abs(prior.hourBps) > 50)
      continue;
    const distance =
      Math.abs(signal.hourBps - prior.hourBps) +
      Math.abs(signal.previousBps - prior.previousBps) +
      Math.abs(signal.dayBps - prior.dayBps) +
      Math.abs(signal.poolBps - prior.poolBps);
    candidates.push({ i, distance });
  }
  candidates.sort((a, b) => a.distance - b.distance || b.i - a.i);
  const origins: number[] = [];
  for (const { i } of candidates) if (origins.every((j) => Math.abs(i - j) >= DAY)) origins.push(i);

  let stale = 0,
    excess = 0,
    flat = 0,
    flatMiss = 0,
    noUpdate = 0;
  for (const i of origins) {
    const receipt = (j: number) => {
      const projectedX = (x * xs[j]) / xs[i],
        projectedT = (t * ts[j]) / ts[i];
      return projectedX && projectedT ? trailingBid(input, projectedX, projectedT, costs) : 0n;
    };
    const next = receipt(i + 1);
    if (next < minimum) stale++;
    else if (next > lotCap) excess++;
    if (xs[i + 1] !== xs[i] || ts[i + 1] !== ts[i]) continue;
    flat++;
    let j = i + 2;
    while (j <= i + DAY && xs[j] === xs[i] && ts[j] === ts[i]) j++;
    if (j > i + DAY) {
      noUpdate++;
      continue;
    }
    const first = receipt(j);
    if (first < minimum || first > lotCap) flatMiss++;
  }
  const examples = origins.length;
  const weight = (count: number, failed: number) => {
    const total = BigInt(count) * BigInt(HOUR);
    const missed = BigInt(failed) * BigInt(estimateMs);
    return { fill: total - missed, missed };
  };
  const bps = ({ fill, missed }: ReturnType<typeof weight>) =>
    examples ? Number((10000n * fill) / (fill + missed)) : null;
  const misses = stale + excess;
  const ordinary = weight(examples + 1, misses + 1);
  const stress = weight(examples + 1, misses + 1 + flatMiss + noUpdate);
  const optimistic = weight(examples, Math.max(0, misses - 1));
  return {
    ordinary,
    stress,
    optimistic,
    stats: {
      ...signal,
      rapid,
      examples,
      stale,
      excess,
      flat,
      flatMiss,
      noUpdate,
      fillBps: bps(ordinary),
      stressBps: bps(stress),
      optimisticBps: bps(optimistic),
    },
  };
}
