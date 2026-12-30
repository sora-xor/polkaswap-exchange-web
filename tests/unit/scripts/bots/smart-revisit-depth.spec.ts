// @vitest-environment node
/** Check wait accounting and reconcile the five depths with both frozen ledgers. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { executionMetrics } from '../../../../scripts/bots/smart-execution-metrics';
import type { relapseDepth } from '../../../../scripts/bots/smart-relapse-depth';
import { type revisitDepth, revisitWaits } from '../../../../scripts/bots/smart-revisit-depth';
import { units } from '../../../../scripts/bots/smart-validation-replay';

it('separates submitted vetoes and actual dispositions to the last base unit', () => {
  const lot = (cashXor: string, open = false) => ({
    close: open ? null : 7_200_000,
    hoursToCloseOrExpiry: open ? 5 : 1,
    cashXor,
    heldDai: open ? '1' : '0',
    failures: open ? 2 : 0,
    failedFeesXor: open ? '0.2' : '0',
  });
  const first = { at: 3_600_000, survived: false, veto: false };
  const rows = [
    { ...first, recovery: lot('0.000000000000000001') },
    { ...first, recovery: lot('0') },
    { ...first, survived: true, recovery: lot('-0.000000000000000001') },
    { ...first, recovery: lot('-1.2', true) },
    { ...first, veto: true, recovery: null },
    { ...first, veto: true, survived: true, recovery: null },
    { ...first, recovery: null },
  ];
  expect(revisitWaits(rows)).toEqual({
    vetoed: 2,
    vetoedFills: 1,
    vetoedMisses: 1,
    lots: 4,
    quoteHours: 1,
    skippedFills: 1,
    skippedMisses: 3,
    profitable: 1,
    flat: 1,
    losing: 1,
    open: 1,
    laterMisses: 2,
    laterMissFeesXor: '0.2',
    cashXor: '-1.2',
    meanHoursToCloseOrExpiry: 2,
  });
  expect(revisitWaits([])).toMatchObject({ lots: 0, cashXor: '0', meanHoursToCloseOrExpiry: null });
  expect(() => revisitWaits([{ ...first, veto: true, recovery: lot('1') }])).toThrow();
});

/** Rebuild paired summaries directly from the independently scored main calendars. */
function grants(arm: 'next' | 'relapse' | 'revisit', scenario: string) {
  return readFileSync('docs/reports/smart-' + arm + '/' + arm + '/grants.csv', 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => line.split(','))
    .filter((r) => r[3] === scenario && r[4] === arm)
    .map((r) => ({
      panel: r[1],
      startMs: Date.parse(r[0]),
      phase: Number(r[2]),
      review: r[5],
      result: {
        cash: units(r[6]),
        marked: units(r[7]),
        fees: units(r[8]),
        drawdown: BigInt(r[9]),
        fills: Number(r[10]),
        losses: Number(r[11]),
        unsold: r[12] === 'true',
        failures: Number(r[13]),
        pending: r[14] === 'true',
      },
    }));
}

it('reproduces the original five-depth study and reconciles both overlapping and primary ledgers', () => {
  const earlier: ReturnType<typeof relapseDepth> = JSON.parse(
    readFileSync('docs/reports/smart-relapse/depth.json', 'utf8')
  );
  const data: ReturnType<typeof revisitDepth> = JSON.parse(
    readFileSync('docs/reports/smart-revisit/depth.json', 'utf8')
  );
  expect(data.map((row) => row.depth)).toEqual([25, 33, 50, 75, 100]);
  for (const [i, item] of data.entries()) {
    const ref = earlier[i];
    expect(item.depth).toBe(ref.depth);
    const scenario = item.depth === 50 ? 'delayHalf' : item.depth === 100 ? 'delay' : null;
    for (const key of ['primary', 'daily'] as const) {
      const sample = item[key];
      const selected = (row: { phase: number }) => key === 'daily' || !row.phase;
      const detail = item.detail.filter(selected);
      expect(sample.next).toMatchObject(ref[key].baseline);
      expect(sample.relapse).toMatchObject(ref[key].candidate);
      const { gates, ...other } = sample.relapse.failures;
      expect({ ...other, ...gates }).toEqual(ref.failures[key]);
      expect(sample.relapse.waits.skippedMisses).toBe(ref[key].retries.skippedStale);
      expect(sample.relapse.waits.skippedFills).toBe(ref[key].retries.skippedFill);
      expect(sample.relapse.waits.vetoed).toBe(0);
      for (const arm of ['next', 'relapse', 'revisit'] as const) {
        const { failures, waits, failed } = sample[arm];
        expect(failed).toBe(failures.failed);
        expect(failed).toBe(failures.buys + failures.firstSales + failures.repeated);
        expect(waits.lots).toBe(waits.profitable + waits.flat + waits.losing + waits.open);
        if (arm === 'next') {
          expect(waits.lots).toBe(0);
          expect(failures.gates).toBeNull();
        } else {
          const decisions = detail.flatMap((r) => r[arm]);
          expect(waits).toEqual(revisitWaits(decisions));
          expect(failures.gates?.eligible.quotes).toBe(decisions.length);
          expect(failures.gates?.eligible.failed).toBe(decisions.filter((d) => !d.recovery && !d.survived).length);
        }
      }
      if (!scenario) continue;
      const candidate = grants('revisit', scenario).filter(selected);
      for (const arm of ['next', 'relapse'] as const) {
        const baseline = grants(arm, scenario).filter(selected);
        expect(baseline.length).toBe(candidate.length);
        const paired = executionMetrics(
          baseline.map(({ result, ...meta }, index) => {
            const { result: after, ...other } = candidate[index];
            expect(other).toEqual(meta);
            return { ...meta, baseline: result, candidate: after };
          })
        );
        expect(sample[arm]).toMatchObject(paired.baseline);
        expect(sample.revisit).toMatchObject(paired.candidate);
        expect(arm === 'next' ? sample.vsNext : sample.vsRelapse).toEqual(paired.delta);
      }
    }
  }
});
