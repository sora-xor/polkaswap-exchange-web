// @vitest-environment node
/** Account for partial proceeds once, including paid failures on both sides of the first sale. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { executionMetrics } from '../../../../scripts/bots/smart-execution-metrics';
import {
  remainderDepthSummary,
  remainderReceipts,
  type remainderDepth,
} from '../../../../scripts/bots/smart-remainder-depth';
import type { replacementDepth } from '../../../../scripts/bots/smart-replacement-depth';
import { CASH, HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

/** Issue one hour before delivery, with actual input strings expressed in natural units. */
const fill = (hour: number, input: string, output: string, partial = false, side: 'buy' | 'sell' = 'sell') => ({
  timestamp: hour * HOUR,
  quotedAt: (hour - 1) * HOUR,
  side,
  input,
  output,
  partial,
  fee: '0.1',
});
const failed = (hour: number, side: 'buy' | 'sell' = 'sell') => ({
  timestamp: hour * HOUR,
  quotedAt: (hour - 1) * HOUR,
  side,
  reason: 'slippage',
  fee: '0.1',
});
const order = (hour: number, amount: string) => ({
  at: (hour - 1) * HOUR,
  action: 'submit' as const,
  side: 'sell' as const,
  input: String(units(amount)),
  fee: String(units('0.1')),
});

it('reconstructs three sale receipts as one cycle and charges each miss once with exact codec precision', () => {
  const first = fill(9, '4', '0.8', true);
  const last = { ...fill(15, '3', '0.400000000000000001'), roundTripNetXor: '0.000000000000000001' };
  const audit = remainderReceipts(
    0,
    [fill(3, '1', '10', false, 'buy'), first, fill(13, '3', '0.5', true), last],
    [failed(1, 'buy'), failed(5), failed(7), failed(11)],
    [order(5, '10'), order(7, '4'), order(11, '3')]
  );
  expect(audit).toMatchObject({
    buysFailed: 1,
    wholeMisses: 1,
    partialMisses: 1,
    partialMissFeesXor: '0.1',
    accountCashXor: '-0.099999999999999999',
    unsold: false,
  });
  expect(audit.splits).toEqual([
    {
      boughtAt: 3 * HOUR,
      firstAt: 9 * HOUR,
      close: 15 * HOUR,
      hoursToCloseOrExpiry: 6,
      firstRemainingDai: '6',
      heldDai: '0',
      cashXor: '0.000000000000000001',
      partialFills: 2,
      misses: 1,
      missedFeesXor: '0.1',
    },
  ]);
});
it('counts open inventory to expiry even if the first partial sale covered all costs', () => {
  const audit = remainderReceipts(
    0,
    [fill(1, '1', '10', false, 'buy'), fill(3, '9', '1.4', true)],
    [failed(5)],
    [order(5, '1')]
  );
  expect(audit.splits[0]).toMatchObject({
    heldDai: '1',
    cashXor: '0.1',
    misses: 1,
    close: null,
    hoursToCloseOrExpiry: HOURS - 3,
  });
  const open = { result: { ...CASH, cash: units('0.1'), failures: 1, fills: 2, unsold: true }, audit };
  const blank = { result: CASH, audit: remainderReceipts(0, [], [], []) };
  const row = {
    meta: { startMs: 0, phase: 0, panel: 'older', review: 'accepted' },
    replacement: blank,
    remainderScreen: blank,
    remainderSize: blank,
    remainder: open,
  };
  const refused = { ...row, meta: { ...row.meta, review: 'refused', startMs: HOUR }, remainder: blank };
  const s = remainderDepthSummary([row, refused]);
  expect(s.remainder).toMatchObject({
    accepted: 1,
    refused: 1,
    open: 1,
    failed: 1,
    partials: {
      firstSales: 1,
      profitable: 0,
      losing: 0,
      flat: 0,
      closed: 0,
      unsold: 1,
      openCashXor: '0.1',
      closedNetXor: '0',
      remainderMisses: 1,
      remainderMissFeesXor: '0.1',
      meanHoursToCloseOrExpiry: HOURS - 3,
    },
  });
  expect(s.vsReplacement.remainder.meanCashXor).toBe('0.05');
  expect(s.replacement.partials.meanHoursToCloseOrExpiry).toBeNull();
  expect(() => remainderDepthSummary([{ ...refused, remainder: open }])).toThrow(/Refused launch/);
});
it('separates strict profits, losses and flat closures across consecutive lots', () => {
  const fills = ['0.200000000000000001', '0.2', '0.199999999999999999'].flatMap((out, i) => [
    fill(i * 6 + 1, '1', '10', false, 'buy'),
    fill(i * 6 + 3, '9', '1.1', true),
    fill(i * 6 + 5, '1', out),
  ]);
  const audit = remainderReceipts(0, fills, [], []);
  const side = { audit, result: { ...CASH, losses: 1, fills: 9 } };
  const row = {
    meta: { startMs: 0, phase: 0, panel: 'older', review: 'accepted' },
    replacement: side,
    remainderScreen: side,
    remainderSize: side,
    remainder: side,
  };
  expect(remainderDepthSummary([row]).remainder.partials).toMatchObject({
    closed: 3,
    firstSales: 3,
    distinctHours: 3,
    profitable: 1,
    flat: 1,
    losing: 1,
    closedNetXor: '0',
    hoursToCloseOrExpiry: 6,
  });
});
it('rejects oversales, inconsistent completion flags, missing failed signatures and receipts at expiry', () => {
  const buy = fill(1, '1', '10', false, 'buy'),
    sale = fill(3, '10', '1.3');
  for (const invalid of [
    fill(3, '11', '1.3'),
    fill(3, '9', '1.3'),
    { ...sale, roundTripNetXor: '0' },
    fill(HOURS, '10', '1.3'),
  ]) {
    expect(() => remainderReceipts(0, [buy, invalid], [], [])).toThrow();
  }
  expect(() => remainderReceipts(0, [buy], [failed(3)], [])).toThrow(/signature/);
  expect(() => remainderReceipts(0, [buy], [failed(3)], [order(3, '11')])).toThrow();
  expect(() => remainderReceipts(0, [buy, fill(3, '4', '1', true), fill(5, '1', '2', false, 'buy')], [], [])).toThrow(
    /Overlapping/
  );
});

/** Rebuild the paired accounts independently from the main delayed grant ledgers. */
function grants(arm: 'replacement' | 'remainderScreen' | 'remainderSize' | 'remainder', scenario: string) {
  const folder = arm === 'replacement' ? 'replacement' : 'remainder';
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
  const prior: ReturnType<typeof replacementDepth> = JSON.parse(
    readFileSync('docs/reports/smart-replacement/depth.json', 'utf8')
  );
  const data: ReturnType<typeof remainderDepth> = JSON.parse(
    readFileSync('docs/reports/smart-remainder/depth.json', 'utf8')
  );
  expect(data.map((d) => d.depth)).toEqual([25, 33, 50, 75, 100]);
  for (const [i, item] of data.entries()) {
    expect(prior[i].depth).toBe(item.depth);
    const scenario = item.depth === 50 ? 'delayHalf' : item.depth === 100 ? 'delay' : null;
    for (const key of ['primary', 'daily'] as const) {
      const selected = (r: { phase: number }) => key === 'daily' || !r.phase;
      const sample = item[key];
      const { failures, waits, ...archive } = prior[i][key].replacement;
      expect(sample.replacement).toMatchObject(archive);
      for (const arm of ['replacement', 'remainderScreen', 'remainderSize', 'remainder'] as const) {
        const side = sample[arm],
          s = side.partials;
        const detail = item.detail.filter(selected).map((r) => r[arm]);
        const lots = detail.flatMap((r) => r.splits);
        expect([side.grants, side.accepted]).toEqual(key === 'daily' ? [177, 117] : [14, 10]);
        expect(s.firstSales).toBe(lots.length);
        expect(s.firstSales).toBe(s.closed + s.unsold);
        expect(s.closed).toBe(s.profitable + s.flat + s.losing);
        expect(s.unsold).toBeLessThanOrEqual(side.open);
        expect(s.distinctHours).toBe(new Set(lots.map((l) => l.firstAt)).size);
        expect(s.hoursToCloseOrExpiry).toBe(lots.reduce((n, l) => n + l.hoursToCloseOrExpiry, 0));
        expect(s.buysFailed + s.wholeMisses + s.partialMisses + s.remainderMisses).toBe(side.failed);
        expect(s.partialMisses).toBe(detail.reduce((n, r) => n + r.partialMisses, 0));
        expect(s.remainderMisses).toBe(lots.reduce((n, l) => n + l.misses, 0));
        expect(units(s.remainderMissFeesXor)).toBe(lots.reduce((n, l) => n + units(l.missedFeesXor), 0n));
        const closed = lots.filter((l) => l.close !== null);
        expect(units(s.closedNetXor)).toBe(closed.reduce((n, l) => n + units(l.cashXor), 0n));
        expect(s.profitable).toBe(closed.filter((l) => units(l.cashXor) > 0n).length);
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
