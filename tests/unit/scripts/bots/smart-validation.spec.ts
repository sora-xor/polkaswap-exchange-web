// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { aggregate, calendarCsv, evaluate, validateInputs } from '../../../../scripts/bots/smart-validation';
import { HOLD } from '../../../../scripts/bots/smart-validation-folds';
import {
  CAPITAL,
  CASH,
  historicalStudy,
  POLICIES,
  units,
  type Grant,
} from '../../../../scripts/bots/smart-validation-replay';
import * as forward from '../../../../scripts/bots/super-smart-forward';

vi.unmock('@/lib/substrate/sdk/assets/consts');

describe('Smart historical study', () => {
  it('verifies the frozen methodology and research dependencies before a run', () => {
    const input = validateInputs();
    expect(input.inputs).toBe(46);
    expect(Object.values(input.analysisSha256)).toHaveLength(6);
    expect(input.manifestSha256).toBe('deaf5be29fdd61a534c090a11f10100c21e1789e3b4ee3b4ef0617f3cf9b6942');
    const archive = JSON.parse(readFileSync('docs/reports/smart-validation-v22/summary.json', 'utf8'));
    expect(archive.source).toEqual(input);
  });

  it('reconciles the primary paired difference and the single-period reversal in exact base units', () => {
    const csv = readFileSync('docs/reports/smart-validation-v22/grants.csv', 'utf8');
    const rows = csv
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => line.split(','));
    expect(new Set(rows.map((fields) => fields.slice(0, 4).join(','))).size).toBe(1512);
    const direct = (policy: string) => rows.filter((r) => r[2] === policy && r[3] === 'direct');
    const base = direct('smart-v21'),
      candidate = direct('smart-v22');
    expect(candidate).toHaveLength(14);
    expect(candidate.map((r) => r[0])).toEqual(base.map((r) => r[0]));
    const changes = candidate.map((r, i) => units(r[5]) - units(base[i][5]));
    const sum = changes.reduce((a, b) => a + b, 0n);
    expect(sum).toBe(252470551190134731n);
    expect(candidate[6][0]).toBe('2026-06-14T01:00:00.000Z');
    expect(changes[6]).toBe(255120604228928397n);
    expect((sum - changes[6]) / 13n).toBe(-203850233753358n);
    expect(changes.filter((x) => sum - x < 0n)).toHaveLength(1);
  });

  it('counts refusals, abstentions, idle launches and unsettled trades separately', () => {
    const open = {
      ...CASH,
      cash: -CAPITAL / 2n,
      marked: -CAPITAL / 10n,
      fees: 1n,
      drawdown: 1250n,
      fills: 1,
      unsold: true,
      pending: true,
      failures: 2,
    };
    const row: Grant = {
      startMs: 0,
      phase: 0,
      panel: 'test',
      reviews: [CASH, CASH, open].map((r, i) => ({
        review: i === 0 ? 'impact-limit' : 'accepted',
        results: { direct: r, delay: r, fees: r, half: r, thin: r, failure: r },
      })),
    };
    const a = aggregate([row, row, row, row], [0, HOLD, 1, 2], 'direct');
    expect(a).toEqual({
      grants: 4,
      accepted: 2,
      refused: 1,
      hold: 1,
      idle: 1,
      fills: 1,
      losingTrips: 0,
      open: 1,
      markedLoss: 1,
      failed: 2,
      pending: 1,
      totalFeesXor: '0.000000000000000001',
      meanCashXor: '-1.25',
      meanMarkedXor: '-0.25',
      meanMarkedPerAcceptedXor: '-0.5',
      averageDrawdown: 0.03125,
      worstDrawdown: 0.125,
    });
    expect(aggregate([row], [HOLD], 'direct').meanMarkedPerAcceptedXor).toBeNull();
    expect(() => aggregate([row], [], 'direct')).toThrow();
    expect(calendarCsv([row])).toContain('smart-v7,direct,accepted,-5,-1,0.000000000000000001,1250,1,0,true,2,true');
  });

  it('keeps the whole calendar even when no policy clears review, without inventing a Sharpe ratio', () => {
    const stub = vi.spyOn(forward, 'launchReview').mockReturnValue({ rejection: 'unavailable-buy' });
    try {
      const { grants, panels } = historicalStudy();
      expect(stub).toHaveBeenCalledTimes(177 * POLICIES.length);
      expect(panels.map((p) => p.hours)).toEqual([4872, 1008]);
      const primary = grants.filter((row) => row.phase === 0);
      expect(calendarCsv(primary).trim().split('\n')).toHaveLength(1513);
      const report = evaluate(grants);
      expect(report.calendar).toHaveLength(14);
      expect(report.alignment.reduce((n, a) => n + a.v22.grants, 0)).toBe(177);
      expect(report.fixed.direct.v22.refused).toBe(14);
      expect(report.nested.combined.direct.selected.hold).toBe(4);
      expect(report.combinatorial.paths.every((path) => path.results.half.hold === 14)).toBe(true);
      expect(report.diagnostics.direct.cscv).toMatchObject({ splits: 3432, usableSplits: 0, pbo: null });
      expect(report.diagnostics.half.sharpe.sharpe).toBeNull();
    } finally {
      stub.mockRestore();
    }
  }, 20000);
});
