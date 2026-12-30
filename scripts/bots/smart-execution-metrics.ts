/** Paired fee-net comparisons for one Smart execution scenario on a shared calendar. */
import assert from 'node:assert/strict';
import { pairedGrantBootstrap } from './smart-validation-bootstrap';
import { CASH, fraction, xor, type Result } from './smart-validation-replay';

/** The same launch review admits or refuses both policies before either starts trading. */
export interface ExecutionRow {
  panel: string;
  startMs: number;
  phase: number;
  review: string;
  baseline: Result;
  candidate: Result;
}

/** Keep refusals in both denominators at zero and reject inconsistent replay inputs. */
function validate(rows: readonly ExecutionRow[]) {
  assert(rows.length, 'Expected at least one paired grant');
  for (const { review, baseline, candidate } of rows) {
    assert(review, 'Missing launch review');
    for (const result of [baseline, candidate]) {
      if (review !== 'accepted') assert.deepEqual(result, CASH, 'Refused launch changed the wallet');
      assert(result.drawdown >= 0n && result.drawdown <= 10000n, 'Invalid drawdown');
    }
  }
}

/** Average fresh allocations equally. Report losses in spendable XOR separately from marked losses. */
function summarize(rows: readonly ExecutionRow[], side: 'baseline' | 'candidate') {
  const results = rows.map((row) => row[side]);
  const accepted = rows.filter((row) => row.review === 'accepted');
  const n = BigInt(rows.length);
  const sum = (field: 'cash' | 'marked' | 'fees' | 'drawdown') => results.reduce((total, r) => total + r[field], 0n);
  const cash = sum('cash');
  const marked = sum('marked');
  return {
    grants: rows.length,
    accepted: accepted.length,
    refused: rows.length - accepted.length,
    idle: accepted.filter((row) => !row[side].fills && !row[side].pending && !row[side].failures).length,
    fills: results.reduce((total, r) => total + r.fills, 0),
    losingTrips: results.reduce((total, r) => total + r.losses, 0),
    open: results.filter((r) => r.unsold).length,
    cashLoss: results.filter((r) => r.cash < 0n).length,
    markedLoss: results.filter((r) => r.marked < 0n).length,
    failed: results.reduce((total, r) => total + r.failures, 0),
    pending: results.filter((r) => r.pending).length,
    totalFeesXor: xor(sum('fees')),
    meanCashXor: xor(cash / n),
    meanMarkedXor: xor(marked / n),
    meanMarkedPerAcceptedXor: accepted.length ? xor(marked / BigInt(accepted.length)) : null,
    meanCashPerAcceptedXor: accepted.length ? xor(cash / BigInt(accepted.length)) : null,
    meanDrawdownBps: fraction(sum('drawdown'), n),
    worstDrawdownBps: Number(results.reduce((max, r) => (r.drawdown > max ? r.drawdown : max), 0n)),
  };
}

/** Dropping the largest paired difference gives the smallest remaining mean, and vice versa. */
function differences(rows: readonly ExecutionRow[], field: 'cash' | 'marked') {
  const changes = rows.map((row) => row.candidate[field] - row.baseline[field]);
  const sum = changes.reduce((total, value) => total + value, 0n);
  const remaining = BigInt(changes.length - 1);
  const min = changes.reduce((a, b) => (a < b ? a : b));
  const max = changes.reduce((a, b) => (a > b ? a : b));
  return {
    mean: xor(sum / BigInt(changes.length)),
    wins: changes.filter((x) => x > 0n).length,
    ties: changes.filter((x) => x === 0n).length,
    losses: changes.filter((x) => x < 0n).length,
    leaveOneOutMinXor: remaining ? xor((sum - max) / remaining) : null,
    leaveOneOutMaxXor: remaining ? xor((sum - min) / remaining) : null,
  };
}

/** Average paired changes before rounding toward zero at the XOR base unit. */
export function executionMetrics(rows: readonly ExecutionRow[]) {
  validate(rows);
  const { mean: meanCashXor, ...cash } = differences(rows, 'cash');
  const { mean: meanMarkedXor, ...marked } = differences(rows, 'marked');
  return {
    baseline: summarize(rows, 'baseline'),
    candidate: summarize(rows, 'candidate'),
    delta: { meanCashXor, meanMarkedXor, cash, marked },
  };
}

/** Resample only the original disjoint grants, retaining panel breaks and the v22 seed. */
export function executionBootstrap(rows: readonly ExecutionRow[]) {
  validate(rows);
  const normalized = (r: Result) => ({ netReturn: fraction(r.marked), maxDrawdown: fraction(r.drawdown, 10000n) });
  return pairedGrantBootstrap(
    rows.map(({ panel, startMs, phase, baseline, candidate }) => {
      assert.equal(phase, 0, 'Expected the primary calendar');
      return { panel, startMs, baseline: normalized(baseline), candidate: normalized(candidate) };
    })
  );
}
