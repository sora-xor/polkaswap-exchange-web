// @vitest-environment node
/** Compare each arm with its own receipts on the original five-depth calendar. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { balanceCohort, balanceDepthSummary, type balanceDepth } from '../../../../scripts/bots/smart-balance-depth';
import { executionMetrics } from '../../../../scripts/bots/smart-execution-metrics';
import { remainderReceipts, type remainderDepth } from '../../../../scripts/bots/smart-remainder-depth';
import { CASH, HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

const firstAt = 3 * HOUR;
const split = {
  boughtAt: HOUR,
  firstAt,
  close: 9 * HOUR,
  hoursToCloseOrExpiry: 6,
  firstRemainingDai: '5',
  heldDai: '0',
  cashXor: '0.000000000000000001',
  partialFills: 1,
  misses: 2,
  missedFeesXor: '0.2',
};

it('keeps profitable, flat and losing closures separate from open cash on repeated inclusion hours', () => {
  const later = { ...split, firstAt: firstAt + HOUR, close: split.close + HOUR };
  const cohort = balanceCohort([
    split,
    { ...split, cashXor: '0' },
    { ...later, cashXor: '-0.1' },
    { ...later, heldDai: '5', close: null, cashXor: '1', hoursToCloseOrExpiry: HOURS - 4 },
  ]);
  expect(cohort).toEqual({
    lots: 4,
    distinctHours: 2,
    profitable: 1,
    flat: 1,
    losing: 1,
    unsold: 1,
    misses: 8,
    missedFeesXor: '0.8',
    closedNetXor: '-0.099999999999999999',
    openCashXor: '1',
    hoursToCloseOrExpiry: HOURS + 14,
    meanHoursToCloseOrExpiry: (HOURS + 14) / 4,
  });
  expect(balanceCohort([])).toMatchObject({ lots: 0, distinctHours: 0, meanHoursToCloseOrExpiry: null });
});

it('charges prior sell failures without classifying them as remainder misses or borrowing another arm’s fees', () => {
  const empty = { ...remainderReceipts(0, [], [], []), failedFeesXor: '0' };
  const blank = { result: CASH, audit: empty };
  const recovered = {
    result: { ...CASH, cash: 1n, fees: units('0.5'), fills: 3, failures: 2 },
    audit: { ...empty, splits: [split], failedFeesXor: '0.2', accountCashXor: split.cashXor },
  };
  const noMiss = { ...split, misses: 0, missedFeesXor: '0' };
  const charged = {
    result: { ...recovered.result, fees: units('0.4'), failures: 1 },
    audit: {
      ...empty,
      splits: [noMiss],
      partialMisses: 1,
      partialMissFeesXor: '0.1',
      failedFeesXor: '0.1',
      accountCashXor: split.cashXor,
    },
  };
  const row = {
    meta: { panel: 'older', startMs: 0, phase: 0, review: 'accepted' },
    replacement: blank,
    balanceScreen: charged,
    balanceFees: blank,
    balance: recovered,
  };
  const s = balanceDepthSummary([row]);
  expect(s.balanceScreen).toMatchObject({
    failedFeesXor: '0.1',
    partials: { withMiss: { lots: 0 }, withoutMiss: { lots: 1, profitable: 1 } },
  });
  expect(s.balance).toMatchObject({
    failedFeesXor: '0.2',
    partials: { withMiss: { lots: 1, profitable: 1, misses: 2 }, withoutMiss: { lots: 0 } },
  });
  expect(s.balanceFees.failedFeesXor).toBe('0');
  expect(s.vsReplacement.balance.meanCashXor).toBe(split.cashXor);
  const invalid = { ...recovered, audit: { ...recovered.audit, failedFeesXor: '0.1' } };
  expect(() => balanceDepthSummary([{ ...row, balance: invalid }])).toThrow();
  expect(() => balanceDepthSummary([{ ...row, meta: { ...row.meta, review: 'refused' } }])).toThrow(/Refused launch/);
});

/** Rebuild the paired accounts independently from the main delayed grant ledgers. */
function grants(arm: 'replacement' | 'balanceScreen' | 'balanceFees' | 'balance', scenario: string) {
  const folder = arm === 'replacement' ? 'replacement' : 'balance';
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
  const prior: ReturnType<typeof remainderDepth> = JSON.parse(
    readFileSync('docs/reports/smart-remainder/depth.json', 'utf8')
  );
  const data: ReturnType<typeof balanceDepth> = JSON.parse(
    readFileSync('docs/reports/smart-balance/depth.json', 'utf8')
  );
  expect(data.map((d) => d.depth)).toEqual([25, 33, 50, 75, 100]);
  for (const [i, item] of data.entries()) {
    expect(prior[i].depth).toBe(item.depth);
    const carried = item.detail.filter((r) => r.replacement.splits.length || r.replacement.partialMisses);
    const original = prior[i].detail.filter((r) => r.replacement.splits.length || r.replacement.partialMisses);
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
      for (const arm of ['replacement', 'balanceScreen', 'balanceFees', 'balance'] as const) {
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
        expect(units(side.failedFeesXor)).toBe(detail.reduce((n, r) => n + units(r.failedFeesXor), 0n));
        const after = s.withMiss,
          before = s.withoutMiss;
        expect(after.misses).toBe(s.remainderMisses);
        expect(after.missedFeesXor).toBe(s.remainderMissFeesXor);
        expect(before.missedFeesXor).toBe('0');
        expect(after.lots + before.lots).toBe(s.firstSales);
        expect(after.hoursToCloseOrExpiry + before.hoursToCloseOrExpiry).toBe(s.hoursToCloseOrExpiry);
        for (const k of ['profitable', 'losing', 'flat', 'unsold'] as const) expect(after[k] + before[k]).toBe(s[k]);
        for (const cohort of [after, before]) {
          const subset = lots.filter((l) => l.misses > 0 === (cohort === after));
          expect(cohort.distinctHours).toBe(new Set(subset.map((l) => l.firstAt)).size);
          expect(cohort.unsold).toBe(subset.filter((l) => l.close === null).length);
          expect(cohort.profitable).toBe(subset.filter((l) => l.close !== null && units(l.cashXor) > 0n).length);
        }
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
