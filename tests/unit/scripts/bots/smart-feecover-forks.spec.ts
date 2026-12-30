// @vitest-environment node
/** Verify pre-existing misses, a newly removed fill and expiry against the pinned ledger. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  firstSettlement,
  feeOutcome,
  gradeFeecover,
  type feecoverForks,
} from '../../../../scripts/bots/smart-feecover-forks';
import type { feecoverDepth } from '../../../../scripts/bots/smart-feecover-depth';
import { HOUR, units, xor } from '../../../../scripts/bots/smart-validation-replay';

const terms = {
  at: HOUR,
  remainingMs: 8 * HOUR,
  original: '200',
  held: '100',
  proceeds: '100',
  basis: '200',
  failed: '10',
  fee: '10',
};
const prices = [0n, 131n, 129n, 131n, 132n, 140n, 140n, 145n, 145n];
const credit = (time: number) => prices[time / HOUR];
const offer = (h: number, action: 'submit' | 'wait' = 'submit') => ({
  at: h * HOUR,
  side: 'sell' as const,
  action,
  input: '100',
  fee: '10',
  minimum: String(prices[h]),
  originalTarget: '110',
  lagMs: HOUR,
});
const base = (h: number) => ({ side: 'sell' as const, quotedAt: h * HOUR, timestamp: (h + 1) * HOUR, fee: xor(10n) });
const miss = (h: number, reason = 'failed') => ({ ...base(h), reason });
const fill = (h: number) => ({ ...base(h), input: xor(100n), output: xor(prices[h + 1]) });
const ledger = { orders: [offer(1), offer(3)], receipts: [miss(1, 'slippage'), fill(3)] };
const stress = { orders: [...ledger.orders, offer(5)], receipts: [ledger.receipts[0], miss(3), fill(5)] };
const scan = { orders: [...ledger.orders, offer(5, 'wait'), offer(7, 'wait')], receipts: stress.receipts.slice(0, 2) };
const read = (name: string) => JSON.parse(readFileSync('docs/reports/smart-feecover/' + name + '.json', 'utf8'));

it('counts a natural miss only once and preserves every later receipt', () => {
  expect(firstSettlement(terms, ledger)).toBe(HOUR);
  const forks = {
    stress: { ...ledger, receipts: [miss(1), fill(3)] },
    scan: { orders: [offer(1), offer(3, 'wait')], receipts: [miss(1)] },
  };
  const r = feeOutcome(terms, ledger, credit, forks);
  expect(r.stress).toEqual(r.ordinary);
  expect(r).toMatchObject({
    firstResult: 'miss',
    stress: { profit: true, misses: 1, cashXor: xor(2n) },
    retry: 2,
    scan: { profitable: 1 },
  });
  expect(() => feeOutcome(terms, ledger, credit, { ...forks, stress: ledger })).toThrow();
  expect(() => feeOutcome(terms, ledger, credit, { ...forks, scan: forks.stress })).toThrow();
});
it('can remove the first real fill after a miss and excludes break-even receipts from profit', () => {
  expect(firstSettlement(terms, ledger, true)).toBe(3 * HOUR);
  const r = feeOutcome(terms, ledger, credit, { stress, scan }, true);
  expect(r).toMatchObject({
    firstResult: 'fill',
    ordinary: { profit: true },
    stress: { misses: 2, failedXor: xor(20n), closed: true, profit: false, cashXor: xor(0n) },
    retry: 4,
    scan: { unprofitable: 1, profitable: 1, firstHour: 6 },
  });
  expect(() =>
    feeOutcome(terms, ledger, credit, { stress: { ...stress, orders: [offer(1), offer(3), offer(4)] }, scan }, true)
  ).toThrow();
  expect(() =>
    feeOutcome(terms, ledger, credit, { stress: { ...stress, receipts: [miss(1), miss(3), fill(5)] }, scan }, true)
  ).toThrow();
});
it('charges nothing for no replacement or for a sale still pending at expiry', () => {
  for (const [firstResult, orders] of [
    ['absent', []],
    ['pending', [offer(8)]],
  ] as const) {
    const source = { orders: [...orders], receipts: [] };
    expect(firstSettlement(terms, source)).toBeNull();
    expect(feeOutcome(terms, source, credit)).toMatchObject({
      firstResult,
      scan: null,
      retry: null,
      stress: { closed: false, misses: 0, cashXor: xor(-110n) },
    });
    expect(() => feeOutcome(terms, source, credit, { stress, scan })).toThrow();
  }
  expect(() => firstSettlement(terms, { orders: [], receipts: [miss(8)] })).toThrow();
});

it('reconciles both choices to the independent depth replay and grades only profitable exits for conditional survival', () => {
  const f: ReturnType<typeof feecoverForks> = read('forks');
  const depth: ReturnType<typeof feecoverDepth> = read('depth');
  for (const { depth: d, daily } of depth) {
    const rows = f.rows.filter((r) => r.depth === d && r.forced === null);
    expect(rows.length).toBe(daily.feecover.feecover.eligible);
    expect(rows.filter((r) => r.decision.wait).length).toBe(daily.feecover.feecover.waits);
  }
  for (const key of ['ordinary', 'stress'] as const) {
    const rows = f.rows.filter((r) => (r.forced === null) === (key === 'ordinary'));
    const g = f[key];
    expect(gradeFeecover(rows)).toEqual(g.all);
    expect(gradeFeecover(rows.filter((r) => !r.phase))).toEqual(g.primary);
    for (const kind of ['whole', 'balance'] as const)
      expect(gradeFeecover(rows.filter((r) => r.decision.kind === kind))).toEqual(g[kind]);
    for (const { depth, ...summary } of g.byDepth)
      expect(gradeFeecover(rows.filter((r) => r.depth === depth))).toEqual(summary);
    for (const choice of ['now', 'later'] as const) {
      const report = g.all[choice];
      expect(report.ordinary).toBe(report.additional.tested);
      expect(report.natural + report.removed + report.pending + report.absent).toBe(rows.length);
      expect(report.survived - report.survivedRemoved).toBe(report.ordinary - report.profitableRemoved);
      const predicted = rows.filter(
        (r) => r[choice].ordinary.profit && r.decision.forecast[choice].givenProfitBps !== null
      );
      expect(report.byHour.conditional?.groups ?? 0).toBe(new Set(predicted.map((r) => r.decision.at)).size);
      expect(report.byOrder.conditional?.orders ?? 0).toBe(predicted.length);
      for (const r of rows) {
        const o = r[choice],
          e = r.decision;
        expect(o.ordinary.profit).toBe(o.additional !== null);
        if (o.firstResult === 'miss') expect(o.ordinary).toEqual(o.stress);
        if (o.firstResult === 'fill' && o.additional) expect(o.additional.stress).toEqual(o.stress);
        for (const a of [o.scan, o.additional?.scan])
          if (a) {
            expect(a.full).toBe(a.pending + a.misses + a.unprofitable + a.profitable);
            expect(a.firstHour === null).toBe(a.profitable === 0);
          }
        for (const s of [o.ordinary, o.stress, o.additional?.stress])
          if (s) {
            expect(s.profit).toBe(s.closed && units(s.cashXor) > 0n);
            expect(units(s.failedXor)).toBe(BigInt(s.misses) * BigInt(e.fee));
            expect(s.closed).toBe(s.timeMs < e.remainingMs);
          }
      }
    }
  }
  expect(gradeFeecover([]).now.byHour.conditional).toBeNull();
});
it('keeps every coincident depth and start together when omitting a decision hour', () => {
  const f: ReturnType<typeof feecoverForks> = read('forks');
  for (const key of ['ordinary', 'stress'] as const) {
    const rows = f.rows.filter((r) => (r.forced === null) === (key === 'ordinary'));
    for (const policy of ['always', 'robust', 'value'] as const) {
      const totals = f[key].all[policy];
      expect(totals.omissions.length).toBe(new Set(rows.map((r) => r.decision.at)).size);
      for (const omit of totals.omissions) {
        const rest = rows.filter((r) => r.decision.at !== omit.removed && (policy === 'always' || r.decision[policy]));
        expect(omit.waits).toBe(rest.length);
        for (const k of ['ordinary', 'stress'] as const)
          expect(units(omit[k].cashDeltaXor)).toBe(
            rest.reduce((s, r) => s + units(r.later[k].cashXor) - units(r.now[k].cashXor), 0n)
          );
      }
    }
  }
});
