// @vitest-environment node
/** Independent account, fee and wait checks for the delayed sale-depth sweep. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { executionMetrics } from '../../../../scripts/bots/smart-execution-metrics';
import {
  firstReplacement,
  replacementDepthSummary,
  type replacementDepth,
} from '../../../../scripts/bots/smart-replacement-depth';
import type { retargetDepth } from '../../../../scripts/bots/smart-retarget-depth';
import { revisitWaits } from '../../../../scripts/bots/smart-revisit-depth';
import { CASH, HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

it('keeps first payment failure, expiry, partial fills and net profit separate from eventual recovery', () => {
  const open = { close: null, hoursToCloseOrExpiry: 5, failures: 0, failedFeesXor: '0', cashXor: '-1', heldDai: '2' };
  const signed = { at: 2 * HOUR, side: 'sell', status: 'fill' } as const;
  const profit = { ...open, close: 3 * HOUR, hoursToCloseOrExpiry: 2, heldDai: '0', cashXor: '0.000000000000000001' };
  const eventual = { ...profit, close: 5 * HOUR, hoursToCloseOrExpiry: 4, failures: 1, failedFeesXor: '0.1' };
  expect(firstReplacement(HOUR, open).status).toBe('unquoted');
  expect(firstReplacement(HOUR, open, { ...signed, status: 'pending' }).status).toBe('pending');
  expect(firstReplacement(HOUR, profit, signed, units('0.1')).status).toBe('profit');
  expect(firstReplacement(HOUR, { ...profit, cashXor: '0' }, signed, units('0.1')).status).toBe('other');
  expect(firstReplacement(HOUR, { ...open, heldDai: '1' }, signed, units('0.1')).status).toBe('partial');
  expect(firstReplacement(HOUR, eventual, { ...signed, status: 'failed' }, units('0.1'))).toMatchObject({
    status: 'miss',
    missedFee: units('0.1'),
  });
  expect(() => firstReplacement(HOUR, eventual, { ...signed, status: 'failed' }, units('0.1') + 1n)).toThrow();
  expect(() => firstReplacement(HOUR, open, { ...signed, status: 'wait' })).toThrow();
});

it('includes refusals and compares exact spendable and marked changes before rounding', () => {
  type Row = Parameters<typeof replacementDepthSummary>[0][number];
  const empty = { attempts: [], decisions: [], submissions: [], result: CASH };
  const meta = { phase: 0, startMs: 0, review: 'accepted', panel: 'older' };
  const first: Row = { meta, next: empty, relapse: empty, retarget: empty, replacement: empty };
  const active: Row = {
    ...first,
    retarget: { ...empty, result: { ...CASH, cash: -1n, marked: 3n, fills: 1, unsold: true } },
    replacement: { ...empty, result: { ...CASH, cash: 1n, marked: 1n, fills: 2 } },
  };
  const refused = { ...first, meta: { ...meta, startMs: 1, review: 'refused' } };
  const summary = replacementDepthSummary([active, refused]);
  expect(summary.replacement).toMatchObject({ accepted: 1, refused: 1, fills: 2, meanCashXor: '0' });
  expect(summary.retarget).toMatchObject({ open: 1, meanCashXor: '0' });
  expect(summary.vsRetarget).toMatchObject({
    meanCashXor: '0.000000000000000001',
    meanMarkedXor: '-0.000000000000000001',
  });
  expect(summary.vsNext.cash).toMatchObject({ wins: 1, ties: 1 });
  expect(() => replacementDepthSummary([{ ...refused, replacement: active.replacement }])).toThrow(/Refused launch/);
  expect(() =>
    replacementDepthSummary([{ ...first, replacement: { ...empty, result: { ...CASH, failures: 1 } } }])
  ).toThrow();
});

/** Rebuild paired results from the main one-hour grant ledger, with original labels. */
function grants(arm: 'next' | 'relapse' | 'retarget' | 'replacement', scenario: string) {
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

it('reproduces all three original ledgers and reconciles each replacement retry and paired difference', () => {
  const prior: ReturnType<typeof retargetDepth> = JSON.parse(
    readFileSync('docs/reports/smart-retarget/depth.json', 'utf8')
  );
  const data: ReturnType<typeof replacementDepth> = JSON.parse(
    readFileSync('docs/reports/smart-replacement/depth.json', 'utf8')
  );
  expect(data.map((r) => r.depth)).toEqual([25, 33, 50, 75, 100]);
  for (const [index, item] of data.entries()) {
    const ref = prior[index];
    expect(item.depth).toBe(ref.depth);
    const observed = item.detail
      .filter((r) => r.retarget.length || r.relapse.length)
      .map(({ replacement, ...other }) => other);
    const archived = ref.detail
      .filter((r) => r.retarget.length || r.relapse.length)
      .map(({ revisit, ...other }) => other);
    expect(observed).toEqual(archived);
    const scenario = item.depth === 50 ? 'delayHalf' : item.depth === 100 ? 'delay' : null;
    for (const key of ['primary', 'daily'] as const) {
      const selected = (r: { phase: number }) => key === 'daily' || !r.phase;
      const sample = item[key];
      const detail = item.detail.filter(selected);
      const retries = detail.flatMap((r) => r.replacement);
      const { failures, failed, waits } = sample.replacement;
      expect(failed).toBe(failures.buys + failures.firstSales + failures.repeated);
      expect(waits).toEqual(revisitWaits(retries));
      expect(waits.lots).toBe(waits.profitable + waits.losing + waits.flat + waits.open);
      for (const arm of ['relapse', 'retarget', 'replacement'] as const) {
        const first = sample.firstReplacements[arm];
        expect(first.waits).toBe(sample[arm].waits.lots);
        expect(first.waits).toBe(first.quoted + first.unquoted);
        expect(first.quoted).toBe(
          first.pending + first.misses + first.partialFills + first.profitableFills + first.otherFills
        );
        expect(first.quoted).toBeGreaterThanOrEqual(Math.max(first.withinHour, first.distinctHours));
        expect(first.misses).toBeLessThanOrEqual(sample[arm].failures.repeated);
        expect(units(first.missFeesXor)).toBeLessThanOrEqual(units(sample[arm].waits.laterMissFeesXor));
      }
      expect(failures.gates?.eligible).toEqual({
        quotes: retries.length,
        failed: retries.filter((r) => !r.survived && !r.recovery).length,
      });
      for (const [arm, comparison] of [
        ['next', 'vsNext'],
        ['relapse', 'vsRelapse'],
        ['retarget', 'vsRetarget'],
      ] as const) {
        expect(sample[arm]).toEqual(ref[key][arm]);
        if (!scenario) continue;
        const baseline = grants(arm, scenario).filter(selected),
          candidate = grants('replacement', scenario).filter(selected);
        expect(baseline.length).toBe(candidate.length);
        const paired = executionMetrics(
          baseline.map(({ result, ...meta }, i) => {
            const { result: after, ...other } = candidate[i];
            expect(other).toEqual(meta);
            return { ...meta, baseline: result, candidate: after };
          })
        );
        expect(sample[arm]).toMatchObject(paired.baseline);
        expect(sample.replacement).toMatchObject(paired.candidate);
        expect(sample[comparison]).toEqual(paired.delta);
      }
    }
  }
});
