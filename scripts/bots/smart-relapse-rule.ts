/** Paper-only retry decisions. The ledger retains the original sale floor,
 * fee provision and protective exits. Reassess after at most one unsigned wait.
 */
import assert from 'node:assert/strict';
import { calibrateSale } from './smart-calibrate-sale';
import type { ExitQuote } from './smart-opportunity-rule';
import { missWeight, repeatRisk, retryPairs, type SaleMiss } from './smart-relapse-model';
import type { RelapseMode } from './smart-relapse-validation';
import { HOUR } from './smart-window-model';

/** Compare an odds-only deferral with the expected fee and profit trade-off. */
export function relapseSale(
  mode: RelapseMode,
  q: ExitQuote,
  xs: readonly bigint[],
  ts: readonly bigint[],
  previousWait: boolean,
  misses: readonly SaleMiss[],
  at: number
) {
  assert(['relapseScreen', 'relapseRisk', 'relapse'].includes(mode));
  const prior = calibrateSale('calibrate', q, xs, ts, previousWait);
  const late = q.lagMs === HOUR ? prior : calibrateSale('calibrate', { ...q, lagMs: HOUR }, xs, ts, previousWait);
  const pairs = retryPairs(q, xs, ts, misses, at);
  const weight = missWeight(misses, at);
  const estimate = repeatRisk(q, late.fillBps, pairs.indices.length, pairs.repeat, pairs.blocked, weight);
  const signal = mode === 'relapseRisk' ? estimate.risk : estimate.value;
  return {
    mode,
    lagMs: q.lagMs,
    previousWait,
    available: String(q.available),
    feeBasis: String(q.basis),
    misses: misses.length,
    weightBps: String(weight),
    priorBps: prior.fillBps,
    priorLateBps: late.fillBps,
    pairs,
    ...estimate,
    signal,
    wait: signal && !previousWait,
  };
}
