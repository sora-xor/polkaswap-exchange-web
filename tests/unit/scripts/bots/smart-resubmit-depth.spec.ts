// @vitest-environment node
/** Check resubmission eligibility, the exact fee ledger and overlapping quote hours. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { balanceDepth } from '../../../../scripts/bots/smart-balance-depth';
import { executionMetrics } from '../../../../scripts/bots/smart-execution-metrics';
import { remainderReceipts } from '../../../../scripts/bots/smart-remainder-depth';
import {
  resubmitDecisions,
  resubmitDepthSummary,
  type resubmitDepth,
} from '../../../../scripts/bots/smart-resubmit-depth';
import { CASH, HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

const fee = '0.1',
  cost = String(units(fee));
const buy = { timestamp: HOUR, quotedAt: 0, side: 'buy', input: '1', output: '8', fee } as const;
const first = {
  timestamp: 3 * HOUR,
  quotedAt: 2 * HOUR,
  side: 'sell',
  input: '5',
  output: '0.9',
  fee,
  partial: true,
} as const;
const miss = { timestamp: 5 * HOUR, quotedAt: 4 * HOUR, side: 'sell', fee, reason: 'slippage' } as const;
const failedOrder = { at: 4 * HOUR, side: 'sell', action: 'submit', input: String(units('3')), fee: cost } as const;
const decision = { ...failedOrder, at: 6 * HOUR, resubmit: {} };
const wait = { ...decision, action: 'wait' } as const;
const finish = { timestamp: 7 * HOUR, quotedAt: 6 * HOUR, side: 'sell', input: '3', output: '0.6', fee } as const;

it('counts only the tagged decision and validates its actual paid or unsigned status', () => {
  const filled = [buy, first, finish];
  const unrelated = { ...failedOrder, action: 'wait' as const };
  expect(resubmitDecisions('resubmit', 0, [unrelated, decision], filled, [miss])).toEqual([
    { at: decision.at, action: 'submit' },
  ]);
  expect(resubmitDecisions('resubmitWait', 0, [wait], [buy, first], [miss])).toEqual([
    { at: decision.at, action: 'wait' },
  ]);
  expect(() => resubmitDecisions('resubmitWait', 0, [decision], filled, [miss])).toThrow(/must wait/);
  expect(() => resubmitDecisions('resubmit', 0, [wait], filled, [miss])).toThrow(/receipt/);
  expect(() => resubmitDecisions('resubmit', 0, [decision], [buy, first], [miss])).toThrow(/receipt/);
  expect(() => resubmitDecisions('replacement', 0, [decision], filled, [miss])).toThrow(/tag/);
});
it('rejects a partial retry, a second deferral and any paid failure that has not settled yet', () => {
  const open = [buy, first];
  expect(() => resubmitDecisions('resubmit', 0, [{ ...wait, input: String(units('2')) }], open, [miss])).toThrow(
    /full remainder/
  );
  expect(() => resubmitDecisions('resubmit', 0, [wait, { ...wait, at: 7 * HOUR }], open, [miss])).toThrow(
    /one decision/
  );
  expect(() => resubmitDecisions('resubmit', 0, [{ ...wait, at: miss.timestamp }], open, [miss])).toThrow(/settled/);
  expect(() => resubmitDecisions('resubmit', 0, [wait], open, [])).toThrow(/settled/);
  expect(() => resubmitDecisions('resubmit', 0, [wait], [buy], [miss])).toThrow(/staged/);
});
it('separates decision hours from order counts while preserving each arm’s actual fees and open lots', () => {
  const account = (skip: boolean, tag = true) => {
    const fills = skip ? [buy, first] : [buy, first, finish];
    const orders = tag ? [failedOrder, skip ? wait : decision] : [failedOrder];
    const cash = skip ? '-0.4' : '0.1';
    return {
      result: {
        ...CASH,
        cash: units(cash),
        fees: units(skip ? '0.3' : '0.4'),
        fills: fills.length,
        failures: 1,
        unsold: skip,
      },
      audit: {
        ...remainderReceipts(0, fills, [miss], orders),
        failedFeesXor: fee,
        decisions: resubmitDecisions('resubmit', 0, orders, fills, [miss]),
      },
    };
  };
  const row = {
    meta: { phase: 0, panel: 'older', startMs: 0, review: 'accepted' },
    replacement: account(false, false),
    resubmitScreen: account(false),
    resubmitWait: account(true),
    resubmit: account(true),
  };
  const s = resubmitDepthSummary([
    row,
    { ...row, meta: { ...row.meta, phase: 1, startMs: -24 * HOUR }, resubmit: account(false) },
  ]);
  expect(s.resubmit.resubmit).toEqual({ eligible: 2, waits: 1, eligibleHours: 1, waitHours: 1 });
  expect(s.resubmitWait.resubmit).toMatchObject({ waits: 2, waitHours: 1 });
  expect(s.replacement.resubmit).toMatchObject({ eligible: 0, waits: 0 });
  expect(s.resubmitScreen.resubmit).toMatchObject({ eligible: 2, waits: 0 });
  expect(s.resubmit.partials.withMiss).toMatchObject({ lots: 2, unsold: 1, profitable: 1, missedFeesXor: '0.2' });
  expect(s.vsReplacement.resubmit.meanCashXor).toBe('-0.25');
});

/** Rebuild the paired accounts independently from the main delayed grant ledgers. */
function grants(arm: 'replacement' | 'resubmitScreen' | 'resubmitWait' | 'resubmit', scenario: string) {
  const folder = arm === 'replacement' ? 'replacement' : 'resubmit';
  return readFileSync('docs/reports/smart-' + folder + '/' + arm + '/grants.csv', 'utf8')
    .trimEnd()
    .split('\n')
    .map((r) => r.split(','))
    .filter((r) => r[3] === scenario && r[4] === arm)
    .map((r) => ({
      startMs: Date.parse(r[0]),
      panel: r[1],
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

it('matches the archived baseline across depths and the main paired one-hour ledgers', () => {
  const prior: ReturnType<typeof balanceDepth> = JSON.parse(
    readFileSync('docs/reports/smart-balance/depth.json', 'utf8')
  );
  const data: ReturnType<typeof resubmitDepth> = JSON.parse(
    readFileSync('docs/reports/smart-resubmit/depth.json', 'utf8')
  );
  expect(data.map((d) => d.depth)).toEqual([25, 33, 50, 75, 100]);
  for (const [i, item] of data.entries()) {
    expect(prior[i].depth).toBe(item.depth);
    const carried = item.detail.filter((r) => r.replacement.splits.length || r.replacement.failedFeesXor !== '0');
    const original = prior[i].detail.filter((r) => r.replacement.splits.length || r.replacement.failedFeesXor !== '0');
    expect(carried).toHaveLength(original.length);
    for (const [j, r] of carried.entries()) {
      const { startMs, phase, panel, replacement } = original[j];
      expect(r).toMatchObject({ startMs, phase, panel, replacement });
    }
    const scenario = item.depth === 50 ? 'delayHalf' : item.depth === 100 ? 'delay' : null;
    for (const key of ['primary', 'daily'] as const) {
      const selected = (r: { phase: number }) => key === 'daily' || !r.phase;
      const sample = item[key];
      expect(sample.replacement).toMatchObject(prior[i][key].replacement);
      for (const arm of ['replacement', 'resubmitScreen', 'resubmitWait', 'resubmit'] as const) {
        const side = sample[arm],
          s = side.partials;
        const detail = item.detail.filter(selected).map((r) => r[arm]);
        const lots = detail.flatMap((r) => r.splits);
        expect([side.grants, side.accepted]).toEqual(key === 'daily' ? [177, 117] : [14, 10]);
        expect(s.firstSales).toBe(lots.length);
        expect(s.withMiss.lots + s.withoutMiss.lots).toBe(s.firstSales);
        expect(s.withMiss.unsold + s.withoutMiss.unsold).toBe(s.unsold);
        expect(s.withMiss.profitable + s.withoutMiss.profitable).toBe(s.profitable);
        expect(s.withMiss.misses).toBe(s.remainderMisses);
        expect(s.withMiss.missedFeesXor).toBe(s.remainderMissFeesXor);
        expect(units(side.failedFeesXor)).toBe(detail.reduce((n, r) => n + units(r.failedFeesXor), 0n));
        const tagged = detail.flatMap((a) => a.decisions);
        const waits = tagged.filter((d) => d.action === 'wait');
        expect(side.resubmit).toEqual({
          eligible: tagged.length,
          waits: waits.length,
          eligibleHours: new Set(tagged.map((d) => d.at)).size,
          waitHours: new Set(waits.map((d) => d.at)).size,
        });
        if (arm === 'resubmitWait') expect(waits.length).toBe(tagged.length);
        if (arm === 'replacement') expect(tagged).toHaveLength(0);
        if (!scenario || arm === 'replacement') continue;
        const baseline = grants('replacement', scenario).filter(selected);
        const candidate = grants(arm, scenario).filter(selected);
        expect(baseline.length).toBe(candidate.length);
        const paired = executionMetrics(
          baseline.map(({ result, ...meta }, j) => {
            const { result: after, ...other } = candidate[j];
            expect(meta).toEqual(other);
            return { ...meta, baseline: result, candidate: after };
          })
        );
        expect(side).toMatchObject(paired.candidate);
        expect(sample.replacement).toMatchObject(paired.baseline);
        expect(sample.vsReplacement[arm]).toEqual(paired.delta);
      }
    }
  }
});
