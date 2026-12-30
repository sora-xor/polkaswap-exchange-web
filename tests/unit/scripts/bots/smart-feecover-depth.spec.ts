// @vitest-environment node
/** Check retry eligibility against known receipts and reconcile independent account runs. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { executionMetrics } from '../../../../scripts/bots/smart-execution-metrics';
import {
  feecoverDecisions,
  feecoverDepthSummary,
  type feecoverDepth,
} from '../../../../scripts/bots/smart-feecover-depth';
import { remainderReceipts } from '../../../../scripts/bots/smart-remainder-depth';
import type { lastchanceDepth } from '../../../../scripts/bots/smart-lastchance-depth';
import { CASH, HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

type Arm = Parameters<typeof feecoverDecisions>[0];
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
const finish = { timestamp: 7 * HOUR, quotedAt: 6 * HOUR, side: 'sell', input: '3', output: '0.6', fee } as const;
const at = 6 * HOUR;

/** The value vote always favors waiting here. A robust vote is separate. */
function offer(mode: Exclude<Arm, 'replacement'>, kind: 'whole' | 'balance', robust: boolean) {
  const wait = mode === 'feecoverValue' || robust;
  return {
    at,
    side: 'sell',
    action: wait ? 'wait' : 'submit',
    input: String(units(kind === 'whole' ? '8' : '3')),
    minimum: String(units(kind === 'whole' ? '1.4' : '0.6')),
    fee: cost,
    feecover: { at, kind, mode, wait, robust, value: true },
  } as const;
}

it('enforces both votes, paid submissions and unsigned waits on the full lot', () => {
  const yes = offer('feecoverValue', 'whole', false);
  const no = offer('feecover', 'whole', false);
  const filled = [buy, { ...finish, input: '8', output: '1.4' }];
  expect(feecoverDecisions('feecoverValue', 0, [yes], [buy], [miss])).toEqual([
    { at, action: 'wait', kind: 'whole', value: true, robust: false },
  ]);
  expect(feecoverDecisions('feecover', 0, [no], filled, [miss])).toEqual([
    { at, action: 'submit', kind: 'whole', value: true, robust: false },
  ]);
  expect(
    feecoverDecisions('feecover', 0, [no], [buy], [miss, { ...miss, quotedAt: at, timestamp: at + HOUR }])
  ).toHaveLength(1);
  expect(() => feecoverDecisions('feecoverValue', 0, [yes], filled, [miss])).toThrow(/receipt/);
  expect(() => feecoverDecisions('feecover', 0, [no], [buy], [miss])).toThrow(/receipt/);
  expect(() => feecoverDecisions('feecover', 0, [yes], [buy], [miss])).toThrow(/tag/);
  const end = (HOURS - 6) * HOUR;
  const tooLate = { ...yes, at: end, feecover: { ...yes.feecover, at: end } };
  expect(() => feecoverDecisions('feecoverValue', 0, [tooLate], [buy], [miss])).toThrow(/clock/);
  expect(() => feecoverDecisions('feecover', 0, [{ ...no, action: 'wait' }], [buy], [miss])).toThrow(/action/);
  expect(() =>
    feecoverDecisions('feecover', 0, [{ ...no, feecover: { ...no.feecover, wait: true } }], [buy], [miss])
  ).toThrow(/signal/);
  const untagged = { ...yes, feecover: undefined };
  expect(() => feecoverDecisions('feecover', 0, [untagged], [buy], [miss])).toThrow(/Untagged wait/);
  expect(feecoverDecisions('replacement', 0, [untagged], [buy], [miss])).toEqual([]);
});

it('requires a paid miss since the latest partial and charges every earlier fee exactly once', () => {
  const q = offer('feecoverScreen', 'balance', true);
  const open = [buy, first];
  const check = (o: typeof q, failed: readonly (typeof miss)[]) =>
    feecoverDecisions('feecoverScreen', 0, [o], open, failed);
  expect(check(q, [miss])).toHaveLength(1);
  expect(() => check(q, [{ ...miss, quotedAt: at - HOUR, timestamp: at }])).toThrow(/settled/);
  const earlierBuy = { ...buy, quotedAt: -2 * HOUR, timestamp: -HOUR };
  const earlierMiss = { ...miss, quotedAt: 0, timestamp: HOUR };
  const previous = (failed: readonly (typeof miss)[]) =>
    feecoverDecisions('feecoverScreen', -2 * HOUR, [q], [earlierBuy, first], failed);
  expect(() => previous([earlierMiss])).toThrow(/settled/);
  expect(() => check({ ...q, input: String(units('2')) }, [miss])).toThrow(/full current/);
  expect(() => check({ ...q, minimum: String(units('0.5')) }, [miss])).toThrow(/Unprofitable/);
  expect(check({ ...q, minimum: String(units('0.5') + 1n) }, [miss])).toHaveLength(1);
  expect(() => previous([earlierMiss, miss])).toThrow(/Unprofitable/);
  expect(() => feecoverDecisions('feecoverScreen', 0, [q], [buy], [miss])).toThrow(/kind/);
  expect(() => feecoverDecisions('feecoverScreen', 0, [q, q], open, [miss])).toThrow(/one decision/);
});

it('counts each qualifying purchase once and resets the failure history on a new buy', () => {
  const a = offer('feecover', 'balance', false),
    b = offer('feecover', 'whole', true);
  const later = { ...b, at: 12 * HOUR, feecover: { ...b.feecover, at: 12 * HOUR } };
  const fills = [buy, first, finish, { ...buy, quotedAt: 8 * HOUR, timestamp: 9 * HOUR }];
  const orders = [a, later];
  expect(() => feecoverDecisions('feecover', 0, orders, fills, [miss])).toThrow(/settled/);
  const next = { ...miss, quotedAt: 10 * HOUR, timestamp: 11 * HOUR };
  expect(feecoverDecisions('feecover', 0, orders, fills, [miss, next])).toHaveLength(2);
});

it('separates overlapping quotes from distinct hours, preserving actual fees and open lots', () => {
  const account = (arm: Arm, kind: 'whole' | 'balance', robust: boolean) => {
    const q = offer(arm === 'replacement' ? 'feecover' : arm, kind, robust);
    const skip = q.action === 'wait',
      split = kind === 'balance';
    const fills = [
      buy,
      ...(split ? [first] : []),
      ...(skip ? [] : [split ? finish : { ...finish, input: '8', output: '1.4' }]),
    ];
    const failedOrder = { ...q, action: 'submit' as const, at: miss.quotedAt, feecover: undefined };
    const orders = [failedOrder, arm === 'replacement' ? { ...q, feecover: undefined } : q];
    return {
      result: {
        ...CASH,
        cash: units(skip ? (split ? '-0.4' : '-1.2') : '0.1'),
        fees: units(fee) * BigInt(fills.length + 1),
        fills: fills.length,
        failures: 1,
        unsold: skip,
      },
      audit: {
        ...remainderReceipts(0, fills, [miss], orders),
        failedFeesXor: fee,
        decisions: feecoverDecisions(arm, 0, orders, fills, [miss]),
      },
    };
  };
  const rows = (['balance', 'whole'] as const).map((kind, phase) => ({
    meta: { phase, panel: 'older', startMs: phase ? -24 * HOUR : 0, review: 'accepted' },
    replacement: account('replacement', kind, false),
    feecoverScreen: account('feecoverScreen', kind, false),
    feecoverValue: account('feecoverValue', kind, false),
    feecover: account('feecover', kind, !phase),
  }));
  const s = feecoverDepthSummary(rows);
  expect(s.feecover.feecover).toEqual({
    eligible: 2,
    waits: 1,
    eligibleHours: 1,
    waitHours: 1,
    whole: 1,
    balances: 1,
  });
  expect(s.feecoverValue.feecover).toMatchObject({ waits: 2, waitHours: 1 });
  expect(s.replacement.feecover).toMatchObject({ eligible: 0, waits: 0 });
  expect(s.feecoverScreen.feecover).toMatchObject({ eligible: 2, waits: 0 });
  expect(s.feecover.partials.withMiss).toMatchObject({ lots: 1, unsold: 1, profitable: 0, missedFeesXor: fee });
  expect(s.feecover.failedFeesXor).toBe('0.2');
  expect(s.vsReplacement.feecover.meanCashXor).toBe('-0.25');
  expect(feecoverDepthSummary(rows.slice(0, 1)).vsReplacement.feecover.meanCashXor).toBe('-0.5');
});

/** Rebuild the paired accounts independently from the main delayed grant ledgers. */
function grants(arm: Arm, scenario: string) {
  const folder = arm === 'replacement' ? 'replacement' : 'feecover';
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
  const prior: ReturnType<typeof lastchanceDepth> = JSON.parse(
    readFileSync('docs/reports/smart-lastchance/depth.json', 'utf8')
  );
  const data: ReturnType<typeof feecoverDepth> = JSON.parse(
    readFileSync('docs/reports/smart-feecover/depth.json', 'utf8')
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
      const { lastchance, ...baselineSummary } = prior[i][key].replacement;
      expect(lastchance.eligible).toBe(0);
      expect(sample.replacement).toMatchObject(baselineSummary);
      for (const arm of ['replacement', 'feecoverScreen', 'feecoverValue', 'feecover'] as const) {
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
        expect(side.feecover).toEqual({
          eligible: tagged.length,
          waits: waits.length,
          eligibleHours: new Set(tagged.map((d) => d.at)).size,
          waitHours: new Set(waits.map((d) => d.at)).size,
          whole: tagged.filter((d) => d.kind === 'whole').length,
          balances: tagged.filter((d) => d.kind === 'balance').length,
        });
        for (const d of tagged) expect(d.action === 'wait').toBe(arm === 'feecoverValue' ? d.value : d.robust);
        if (arm === 'replacement') expect(tagged).toHaveLength(0);
        if (!scenario || arm === 'replacement') continue;
        const baseline = grants('replacement', scenario).filter(selected);
        const candidate = grants(arm, scenario).filter(selected);
        expect(baseline.length).toBe(candidate.length);
        const paired = executionMetrics(
          baseline.map(({ result, ...meta }, j) => {
            const { result: after, ...other } = candidate[j];
            expect(meta).toEqual(other);
            const account = item.detail.find(
              (r) => r.startMs === meta.startMs && r.panel === meta.panel && r.phase === meta.phase
            );
            if (account) {
              expect(units(account[arm].accountCashXor)).toBe(after.cash);
              expect(account[arm].unsold).toBe(after.unsold);
            } else {
              expect(after.failures).toBe(0);
            }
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
