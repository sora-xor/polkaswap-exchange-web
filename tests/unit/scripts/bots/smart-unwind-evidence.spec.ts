// @vitest-environment node
/** Re-score signed entries while keeping missed trades and settlement separate. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { forecastQuality } from '../../../../scripts/bots/smart-unwind-evidence';
import type { unwindEvidence } from '../../../../scripts/bots/smart-unwind-evidence';

const sample = {
  at: 3600000,
  decision: 'retain',
  stale: false,
  profit: true,
  open: false,
  cashXor: '0.05',
  paths: 4,
  sold: 3,
  recent: true,
  recentRetry: true,
};
it('separates paid stale bids from liquidation estimates and handles an empty set', () => {
  const stale = { ...sample, stale: true, profit: false, cashXor: '-0.1' };
  expect(forecastQuality([stale])).toMatchObject({
    settled: 0,
    stale: 1,
    cashXor: '-0.1',
    perStart: null,
    perHour: null,
  });
  expect(forecastQuality([])).toMatchObject({ orders: 0, settled: 0, perStart: null, perHour: null });
  expect(forecastQuality([stale, sample])).toMatchObject({
    settled: 1,
    stale: 1,
    cashXor: '-0.05',
    perStart: { estimated: 0.75, observed: 1, brier: 0.0625 },
  });
});
it('weights each market event once even if several overlapping starts got the same result', () => {
  const rows = [sample, sample, sample, { ...sample, at: 7200000, profit: false, open: true, cashXor: '-1', sold: 2 }];
  expect(forecastQuality(rows)).toMatchObject({
    settled: 4,
    settledHours: 2,
    open: 1,
    profitable: 3,
    cashXor: '-0.85',
    perHour: { observed: 0.5, estimated: 0.625, brier: 0.15625 },
    perStart: { observed: 0.75, estimated: 0.6875, brier: 0.109375 },
  });
  for (const bad of [{ paths: 0 }, { sold: -1 }, { sold: 5 }, { paths: 3.5 }])
    expect(() => forecastQuality([{ ...sample, ...bad }])).toThrow();
});
it('reconstructs the signed forecasts, passive exclusions and realized first sale outcomes', () => {
  const root = 'docs/reports/smart-unwind';
  const stored = readFileSync(root + '/evidence.json', 'utf8');
  const run = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-unwind-evidence.ts', root], {
    encoding: 'utf8',
  });
  expect(run).toEqual(stored);
  const results: ReturnType<typeof unwindEvidence> = JSON.parse(stored);
  const totals = JSON.parse(readFileSync(root + '/attribution.json', 'utf8'));
  expect(results).toHaveLength(6);
  for (const row of results) {
    const current = totals.find((t: { scenario: string; daily: boolean }) => t.scenario === row.scenario && t.daily)
      .summary[row.arm];
    expect(row.all.orders).toBe(117 - current.idle);
    expect(row.idle).toHaveLength(current.idle);
    for (const session of row.idle) {
      expect(session.vetoOutcome === 'absent').toBe(!session.vetoes);
      expect(session.watchOutcome === 'absent').toBe(!session.watches);
    }
    expect(row.all.stale).toBe(current.failedFirst);
    expect(row.all.settled).toBe(row.all.orders - current.failedFirst);
    if (row.arm !== 'recheck') expect(row.byAction.veto).toBeUndefined();
  }
}, 120000);
