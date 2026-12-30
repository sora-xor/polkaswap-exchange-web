// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  executionBootstrap,
  executionMetrics,
  type ExecutionRow,
} from '../../../../scripts/bots/smart-execution-metrics';
import { CASH, HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

vi.unmock('@/lib/substrate/sdk/assets/consts');

/** A complete synthetic launch pair. Scenarios may override either exact wallet independently. */
function pair(index: number, changes: Partial<ExecutionRow> = {}): ExecutionRow {
  return {
    panel: 'older',
    startMs: index * HOUR * HOURS,
    phase: 0,
    review: 'accepted',
    baseline: CASH,
    candidate: CASH,
    ...changes,
  };
}

describe('paired Smart execution comparisons', () => {
  it('counts paid failures, unsold positions, refusals and idle grants separately', () => {
    const rows = [
      pair(0, {
        candidate: {
          ...CASH,
          cash: units('-1'),
          marked: units('0.25'),
          unsold: true,
          fills: 1,
          fees: 1n,
          drawdown: 1001n,
        },
      }),
      pair(1, { baseline: { ...CASH, cash: units('1'), marked: units('1'), fills: 2 } }),
      pair(2, {
        baseline: { ...CASH, cash: units('-0.5'), marked: units('-0.5'), fills: 2, losses: 1 },
        candidate: {
          ...CASH,
          cash: units('-0.1'),
          marked: units('-0.1'),
          fees: units('0.1'),
          failures: 1,
          pending: true,
          drawdown: 100n,
        },
      }),
      pair(3, { review: 'impact-limit' }),
    ];
    const { candidate, baseline, delta } = executionMetrics(rows);
    expect(candidate).toEqual({
      grants: 4,
      accepted: 3,
      refused: 1,
      idle: 1,
      fills: 1,
      losingTrips: 0,
      open: 1,
      cashLoss: 2,
      markedLoss: 1,
      failed: 1,
      pending: 1,
      totalFeesXor: '0.100000000000000001',
      meanCashXor: '-0.275',
      meanMarkedXor: '0.0375',
      meanCashPerAcceptedXor: '-0.366666666666666666',
      meanMarkedPerAcceptedXor: '0.05',
      meanDrawdownBps: 275.25,
      worstDrawdownBps: 1001,
    });
    expect(baseline).toMatchObject({ fills: 4, losingTrips: 1, meanCashXor: '0.125', meanMarkedXor: '0.125' });
    expect(delta).toEqual({
      meanCashXor: '-0.4',
      meanMarkedXor: '-0.0875',
      cash: { wins: 1, ties: 1, losses: 2, leaveOneOutMinXor: '-0.666666666666666666', leaveOneOutMaxXor: '-0.2' },
      marked: { wins: 2, ties: 1, losses: 1, leaveOneOutMinXor: '-0.25', leaveOneOutMaxXor: '0.216666666666666666' },
    });
  });

  it('subtracts before truncating either mean and handles unavailable leave-one-out or acceptance means', () => {
    const report = executionMetrics([
      pair(0, { baseline: { ...CASH, cash: -1n }, candidate: { ...CASH, cash: 1n } }),
      pair(1),
    ]);
    expect(report.baseline.meanCashXor).toBe('0');
    expect(report.candidate.meanCashXor).toBe('0');
    expect(report.delta.meanCashXor).toBe('0.000000000000000001');
    const refused = executionMetrics([pair(0, { review: 'impact-limit' })]);
    expect(refused.candidate).toMatchObject({ meanCashPerAcceptedXor: null, meanMarkedPerAcceptedXor: null, idle: 0 });
    expect(refused.delta.cash).toMatchObject({ ties: 1, leaveOneOutMinXor: null, leaveOneOutMaxXor: null });
  });

  it('preserves the disjoint calendar, mark normalization and breaks between archives', () => {
    const result = executionBootstrap([
      pair(0, { candidate: { ...CASH, cash: units('-1'), marked: units('0.5'), drawdown: 250n } }),
      pair(1, { panel: 'recent', review: 'impact-limit' }),
    ]);
    expect(result.point.improvement.meanNetReturn).toBe(0.025);
    expect(result.point.candidate.maxDrawdown).toBe(0.025);
    expect(result.runs.map((run) => run.grants)).toEqual([1, 1]);
    expect(result.sensitivity.every((band) => band.fixedGrants === 2 && band.draws === 0)).toBe(true);
    expect(() => executionBootstrap([pair(0, { phase: 1 })])).toThrow(/primary calendar/);
    expect(() => executionBootstrap([pair(0), pair(1, { startMs: HOUR })])).toThrow(/non-overlapping/);
  });

  it('rejects an empty comparison, a changed wallet on refusal or an impossible drawdown', () => {
    expect(() => executionMetrics([])).toThrow(/paired grant/);
    expect(() => executionMetrics([pair(0, { review: 'impact-limit', baseline: { ...CASH, fees: 1n } })])).toThrow(
      /Refused/
    );
    expect(() => executionBootstrap([pair(0, { candidate: { ...CASH, drawdown: 10001n } })])).toThrow(/drawdown/);
  });
});
