// @vitest-environment node
/** Verify delayed receipts, lifetime labels and omission checks without any new market reads. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  gradeLastchance,
  laterSales,
  retryLot,
  type lastchanceForks,
} from '../../../../scripts/bots/smart-lastchance-forks';
import type { lastchanceDepth } from '../../../../scripts/bots/smart-lastchance-depth';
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
const offer = (hour: number, credit: bigint, action: 'submit' | 'wait' = 'wait') => ({
  at: terms.at + hour * HOUR,
  side: 'sell' as const,
  action,
  input: '100',
  fee: '10',
  minimum: String(credit),
  originalTarget: '110',
  lagMs: HOUR,
});
const read = (name: string) => JSON.parse(readFileSync('docs/reports/smart-lastchance/' + name + '.json', 'utf8'));

it('counts full delayed profits only, separates fee headroom, and ignores late or smaller signatures', () => {
  const prices = [130n, 140n, 131n, 131n, 120n, 120n, 130n, 130n];
  const offers = prices.map((c, i) => offer(i, c));
  offers[5].input = '40';
  const scan = laterSales(terms, offers, (time, sold) => {
    expect(sold).toBe(100n);
    return prices[(time - terms.at) / HOUR];
  });
  expect(scan).toEqual({
    full: 6,
    smaller: 1,
    pending: 1,
    misses: 2,
    unprofitable: 1,
    profitable: 2,
    firstHour: 2,
    lastHour: 6,
    headroom: { bestNetXor: xor(11n), afterFee: 1, afterReceipt: 0 },
  });
  expect(() => laterSales(terms, offers, () => 10n)).toThrow();
  expect(() => laterSales(terms, [offer(1, 140n, 'submit')], () => 140n)).toThrow();
});
it('charges the earlier failure only once and stops at the closing receipt', () => {
  const orders = [offer(0, 131n, 'submit'), offer(2, 130n, 'submit'), offer(5, 135n, 'submit')];
  const receipts = [
    { side: 'sell' as const, quotedAt: HOUR, timestamp: 2 * HOUR, fee: xor(10n), reason: 'slippage' },
    {
      side: 'sell' as const,
      quotedAt: 3 * HOUR,
      timestamp: 4 * HOUR,
      fee: xor(10n),
      input: xor(100n),
      output: xor(132n),
      roundTripNetXor: xor(2n),
    },
  ];
  const credit = (time: number) => [0n, 131n, 129n, 130n, 132n][time / HOUR];
  expect(retryLot(terms, orders, receipts, credit)).toMatchObject({
    misses: 1,
    failedXor: xor(10n),
    profit: true,
    cashXor: xor(2n),
    timeMs: 3 * HOUR,
  });
  expect(() => retryLot(terms, orders, receipts.slice(1), credit)).toThrow();
  expect(retryLot(terms, [offer(7, 130n, 'submit')], [], () => 130n)).toMatchObject({
    closed: false,
    cashXor: xor(-110n),
    misses: 0,
  });
});
it('matches independently replayed decisions, full-size sales, saved fees and every omitted hour', () => {
  const f: ReturnType<typeof lastchanceForks> = read('forks');
  const depth: ReturnType<typeof lastchanceDepth> = read('depth');
  for (const { depth: d, daily } of depth) {
    const rs = f.rows.filter((r) => r.depth === d && r.forced === null);
    expect(rs.length).toBe(daily.lastchance.lastchance.eligible);
    expect(rs.filter((r) => r.decision.wait).length).toBe(daily.lastchance.lastchance.waits);
  }
  for (const group of ['ordinary', 'stress'] as const) {
    const rs = f.rows.filter((r) => (r.forced === null) === (group === 'ordinary'));
    expect(gradeLastchance(rs)).toEqual(f[group].all);
    expect(gradeLastchance(rs.filter((r) => r.phase === 0))).toEqual(f[group].primary);
    for (const k of ['whole', 'balance'] as const)
      expect(gradeLastchance(rs.filter((r) => r.decision.kind === k))).toEqual(f[group][k]);
    for (const d of f[group].byDepth)
      expect(gradeLastchance(rs.filter((r) => r.depth === d.depth))).toEqual(
        Object.fromEntries(Object.entries(d).filter(([key]) => key !== 'depth'))
      );
    for (const { decision: e, now, later, scan } of rs) {
      expect(now.first).toBe(0);
      expect(later.first === null || later.first > 0).toBe(true);
      expect(scan.full).toBe(scan.pending + scan.misses + scan.unprofitable + scan.profitable);
      expect(scan.firstHour === null).toBe(scan.profitable === 0);
      expect(scan.headroom.afterReceipt).toBeLessThanOrEqual(scan.headroom.afterFee);
      expect(scan.headroom.afterFee).toBeLessThanOrEqual(scan.profitable);
      for (const o of [now, later]) {
        expect(o.profit).toBe(o.closed && units(o.cashXor) > 0n);
        expect(units(o.failedXor)).toBe(BigInt(o.misses) * BigInt(e.fee));
        expect(o.closed).toBe(o.timeMs < e.remainingMs);
      }
    }
    const hours = new Set(rs.map((r) => r.decision.at));
    for (const key of ['always', 'robust', 'value'] as const) {
      expect(f[group].all[key].omissions.length).toBe(hours.size);
      for (const omit of f[group].all[key].omissions) {
        const remaining = rs.filter((r) => r.decision.at !== omit.removed && (key === 'always' || r.decision[key]));
        expect(omit.waits).toBe(remaining.length);
        expect(units(omit.cashDeltaXor)).toBe(
          remaining.reduce((s, r) => s + units(r.later.cashXor) - units(r.now.cashXor), 0n)
        );
      }
    }
  }
});
it('distinguishes the last opportunity from a lost profitable closure and groups shared decision hours', () => {
  const f: ReturnType<typeof lastchanceForks> = read('forks');
  const example = f.rows.find((r) => r.now.timeMs === HOUR && r.now.profit && !r.later.profit && r.scan.profitable)!;
  const final = f.rows.find((r) => r.now.timeMs === HOUR && r.now.profit && r.scan.profitable === 0)!;
  const result = gradeLastchance([example, example, final]);
  expect(result).toMatchObject({ orders: 3, hours: 2, last: 1, lost: 3 });
  expect(result.byOrder.last?.observedBps).toBe(3333);
  expect(result.byHour.last?.observedBps).toBe(5000);
  expect(gradeLastchance([]).byHour.last).toBeNull();
});
