// @vitest-environment node
/** Independent account, fee and wait checks for the delayed sale-depth sweep. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { executionMetrics } from '../../../../scripts/bots/smart-execution-metrics';
import { retargetDepthSummary, type retargetDepth } from '../../../../scripts/bots/smart-retarget-depth';
import { revisitWaits, type revisitDepth } from '../../../../scripts/bots/smart-revisit-depth';
import { CASH, units } from '../../../../scripts/bots/smart-validation-replay';

it('includes refusals and compares exact spendable and marked changes before rounding', () => {
  type Row = Parameters<typeof retargetDepthSummary>[0][number];
  const empty = { attempts: [], decisions: [], result: CASH };
  const meta = { phase: 0, startMs: 0, review: 'accepted', panel: 'older' };
  const first: Row = { meta, next: empty, relapse: empty, revisit: empty, retarget: empty };
  const active: Row = {
    ...first,
    revisit: { ...empty, result: { ...CASH, cash: -1n, marked: 3n, fills: 1, unsold: true } },
    retarget: { ...empty, result: { ...CASH, cash: 1n, marked: 1n, fills: 2 } },
  };
  const refused = { ...first, meta: { ...meta, startMs: 1, review: 'refused' } };
  const summary = retargetDepthSummary([active, refused]);
  expect(summary.retarget).toMatchObject({ accepted: 1, refused: 1, fills: 2, meanCashXor: '0' });
  expect(summary.revisit).toMatchObject({ open: 1, meanCashXor: '0' });
  expect(summary.vsRevisit).toMatchObject({
    meanCashXor: '0.000000000000000001',
    meanMarkedXor: '-0.000000000000000001',
  });
  expect(summary.vsNext.cash).toMatchObject({ wins: 1, ties: 1 });
  expect(() => retargetDepthSummary([{ ...refused, retarget: active.retarget }])).toThrow(/Refused launch/);
  expect(() =>
    retargetDepthSummary([{ ...first, retarget: { ...empty, result: { ...CASH, failures: 1 } } }])
  ).toThrow();
});

/** Rebuild paired results from the main one-hour grant ledger, with original labels. */
function grants(arm: 'next' | 'relapse' | 'revisit' | 'retarget', scenario: string) {
  return readFileSync('docs/reports/smart-' + arm + '/' + arm + '/grants.csv', 'utf8')
    .trimEnd()
    .split('\n')
    .map((row) => row.split(','))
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

it('reproduces all three original ledgers and reconciles each retarget retry and paired difference', () => {
  const prior: ReturnType<typeof revisitDepth> = JSON.parse(
    readFileSync('docs/reports/smart-revisit/depth.json', 'utf8')
  );
  const data: ReturnType<typeof retargetDepth> = JSON.parse(
    readFileSync('docs/reports/smart-retarget/depth.json', 'utf8')
  );
  expect(data.map((r) => r.depth)).toEqual([25, 33, 50, 75, 100]);
  for (const [index, item] of data.entries()) {
    const ref = prior[index];
    expect(item.depth).toBe(ref.depth);
    const observed = item.detail
      .filter((r) => r.revisit.length || r.relapse.length)
      .map(({ retarget, ...other }) => other);
    expect(observed).toEqual(ref.detail);
    const scenario = item.depth === 50 ? 'delayHalf' : item.depth === 100 ? 'delay' : null;
    for (const key of ['primary', 'daily'] as const) {
      const selected = (r: { phase: number }) => key === 'daily' || !r.phase;
      const sample = item[key];
      const detail = item.detail.filter(selected);
      const retries = detail.flatMap((r) => r.retarget);
      const { failures, failed, waits } = sample.retarget;
      expect(failed).toBe(failures.buys + failures.firstSales + failures.repeated);
      expect(waits).toEqual(revisitWaits(retries));
      expect(waits.lots).toBe(waits.profitable + waits.losing + waits.flat + waits.open);
      expect(failures.gates?.eligible).toEqual({
        quotes: retries.length,
        failed: retries.filter((r) => !r.survived && !r.recovery).length,
      });
      for (const [arm, comparison] of [
        ['next', 'vsNext'],
        ['relapse', 'vsRelapse'],
        ['revisit', 'vsRevisit'],
      ] as const) {
        expect(sample[arm]).toEqual(ref[key][arm]);
        if (!scenario) continue;
        const baseline = grants(arm, scenario).filter(selected),
          candidate = grants('retarget', scenario).filter(selected);
        expect(baseline.length).toBe(candidate.length);
        const paired = executionMetrics(
          baseline.map(({ result, ...meta }, i) => {
            const { result: after, ...other } = candidate[i];
            expect(other).toEqual(meta);
            return { ...meta, baseline: result, candidate: after };
          })
        );
        expect(sample[arm]).toMatchObject(paired.baseline);
        expect(sample.retarget).toMatchObject(paired.candidate);
        expect(sample[comparison]).toEqual(paired.delta);
      }
    }
  }
});
