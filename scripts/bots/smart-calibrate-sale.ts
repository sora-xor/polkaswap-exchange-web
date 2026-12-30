/** Development-only sale calibration. Quote the full DAI position against
 * observed reserves. Never read an inclusion book for the current order.
 */
import assert from 'node:assert/strict';
import type { CalibrateMode } from './smart-calibrate-validation';
import type { ExitQuote } from './smart-opportunity-rule';
import { moveClass } from './smart-split-access';
import { survivalQuote } from './smart-survival-rule';
import { HOUR } from './smart-window-model';

const LAST = 502,
  DAY = 24;
const RATE = 10n ** 20n;
const clock = BigInt(HOUR);

/** Use one earlier transition per day in the same price-move class. Transfer
 * reserve changes to the actual visible pool, preserving its sale depth.
 */
export function saleDays(q: ExitQuote, xs: readonly bigint[], ts: readonly bigint[]) {
  assert(xs.length === LAST + 1 && ts.length === LAST + 1 && xs.every((x) => x > 0n) && ts.every((t) => t > 0n));
  const credit = (x: bigint, t: bigint) =>
    (((((q.held * x) / (q.held + t)) * (RATE - q.sellRate)) / RATE) * 9950n) / 10000n;
  assert(q.held > 0n && q.x > 0n && q.t >= q.held * 19n && q.sellRate >= 0n && q.sellRate < RATE);
  assert(credit(q.x, q.t) === q.minimum && q.minimum > 0n);
  const values = xs.map((x, i) => credit((q.x * x) / xs[LAST], (q.t * ts[i]) / ts[LAST]));
  const state = (i: number) =>
    values[i - 1] && values[i] ? moveClass(values[i - 1], values[i], HOUR, RATE / 200n) : null;
  const current = state(LAST);
  const matched = new Map<number, number>();
  if (current !== null)
    for (let i = 1; i + 1 < LAST; i++) {
      const block = Math.floor((LAST - 2 - i) / DAY);
      if (!matched.has(block) && state(i) === current) matched.set(block, i);
    }
  const indices = Array.from(matched.values());
  const stale = indices.filter((i) => credit((q.x * xs[i + 1]) / xs[i], (q.t * ts[i + 1]) / ts[i]) < q.minimum).length;
  return { indices, stale, move: current };
}

/** Two prior votes for the original neighborhood. Each additional day gets
 * one vote. A possible wait must survive removal of an adverse observation.
 */
export function saleOdds(neighbors: number, misses: number, days: number, stale: number, lagMs: number) {
  assert([neighbors, misses, days, stale, lagMs].every((x) => Number.isSafeInteger(x) && x >= 0));
  assert(neighbors > 0 && misses <= neighbors && days <= 21 && stale <= days && lagMs > 0 && lagMs <= HOUR);
  const n = BigInt(neighbors),
    lag = BigInt(lagMs);
  const estimate = (omit: number) => {
    const mass = n * BigInt(2 + days - omit) * clock;
    const failed = (2n * BigInt(misses) + n * BigInt(stale - omit)) * lag;
    return { bps: Number(((mass - failed) * 10000n) / mass), fragile: 2n * failed > mass };
  };
  const ordinary = estimate(0),
    optimistic = estimate(stale ? 1 : 0);
  return {
    fillBps: ordinary.bps,
    optimisticBps: optimistic.bps,
    fragile: days >= 3 && ordinary.fragile && optimistic.fragile,
  };
}

/** Guard only eligible whole sales. The one-hour fee comparison charges
 * forgone fills with no speculative gain and discards the best paired saving.
 */
export function calibrateSale(
  mode: CalibrateMode,
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  previousWait: boolean
) {
  assert(['calibrate', 'calibrateEntry', 'calibrateSale'].includes(mode));
  const prior = survivalQuote('survival', q, xs, ts, previousWait);
  const days = saleDays(q, xs, ts);
  const estimate = prior.paths
    ? saleOdds(prior.paths, prior.stale, days.indices.length, days.stale, q.lagMs)
    : { fillBps: 5000, optimisticBps: 5000, fragile: false };
  const signal = estimate.fragile && BigInt(prior.trimmedSaving) > 0n;
  return {
    mode,
    lagMs: q.lagMs,
    previousWait,
    feeBasis: String(q.basis),
    available: String(q.available),
    priorBps: prior.surviveBps ?? 5000,
    priorPaths: prior.paths,
    priorStale: prior.stale,
    days,
    ...estimate,
    trimmedSaving: prior.trimmedSaving,
    signal,
    wait: mode !== 'calibrateEntry' && !previousWait && signal,
  };
}
