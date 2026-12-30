// @vitest-environment node
/** Verify the optimistic one-sale test and post-score omission against the actual signed prefixes. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { retryWindow, type balanceCosts } from '../../../../scripts/bots/smart-balance-costs';
import { firstRetry, type balanceSkip } from '../../../../scripts/bots/smart-balance-skip';
import type { balanceForks } from '../../../../scripts/bots/smart-balance-forks';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

const state = { cash: -20n, held: 40n, original: 100n, stressed: 100n, fee: 10n, misses: 1n, hoursLeft: 6 };
it('separates an affordable signature, a surviving credit and the missed fee sensitivity', () => {
  const w = retryWindow(state, (h) => ({ t: h === 1 ? 759n : 760n, credit: [0n, 500n, 61n, 51n, 60n, 62n][h] }));
  expect(w).toMatchObject({ capacity: 3, qualified: 2, survived: 1, withoutPriorFees: 2, firstReceiptHours: 5 });
  expect(units(w.floorXor)).toBe(60n);
  expect(units(w.profitXor)).toBe(31n);
  expect(units(w.bestMarginXor!)).toBe(0n);
});
it('requires a positive round trip, prices only after settlement and never charges or receives at expiry', () => {
  const w = retryWindow({ ...state, cash: -60n, hoursLeft: 3 }, (h) => {
    expect(h).toBeGreaterThan(0);
    expect(h).toBeLessThan(3);
    return { t: 760n, credit: 70n };
  });
  expect(w).toMatchObject({ survived: 0, withoutPriorFees: 1, firstReceiptHours: null });
  expect(units(w.bestMarginXor!)).toBe(-1n);
  expect(
    retryWindow({ ...state, hoursLeft: 2 }, () => {
      throw Error('unexpected book');
    })
  ).toMatchObject({ capacity: 0, bestMarginXor: null });
  expect(() => retryWindow({ ...state, misses: 0n }, () => ({ t: 760n, credit: 70n }))).toThrow();
});
const read = (name: string) => JSON.parse(readFileSync('docs/reports/smart-balance/' + name + '.json', 'utf8'));
it('pairs every missed remainder fee to the same account and the earliest signature afterward', () => {
  const forks: ReturnType<typeof balanceForks> = read('forks');
  const costs: ReturnType<typeof balanceCosts> = read('costs');
  const skip: ReturnType<typeof balanceSkip> = read('skip');
  expect(skip.map((d) => d.depth)).toEqual([25, 33]);
  for (const [i, { depth, rows }] of forks.entries()) {
    for (const arm of ['base', 'alternative', 'selected'] as const) {
      for (const mode of ['ordinary', 'stress'] as const) {
        const windows = costs.filter((c) => c.depth === depth && c.arm === arm && c.mode === mode);
        expect(windows.length).toBe(rows.reduce((s, r) => s + r[arm][mode].balanceMisses, 0));
        for (const w of windows) {
          expect(w.survived).toBeLessThanOrEqual(w.qualified);
          expect(w.qualified).toBeLessThanOrEqual(w.capacity);
          expect(w.survived).toBeLessThanOrEqual(w.withoutPriorFees);
          expect(w.firstReceiptHours !== null).toBe(w.survived > 0);
          if (w.firstReceiptHours !== null) expect(w.firstReceiptHours).toBeLessThan(w.hoursLeft);
        }
      }
    }
    const results = skip[i].results;
    for (const mode of ['ordinary', 'stress'] as const) {
      const omitted = results.filter((r) => r.mode === mode);
      const eligible = rows.filter((r) => firstRetry(r.base[mode]) !== null);
      expect(omitted.map((r) => r.startMs)).toEqual(eligible.map((r) => r.startMs));
      for (const [j, r] of omitted.entries()) {
        expect(r.before).toEqual(eligible[j].base[mode]);
        const h = (r.skip - r.at) / HOUR;
        expect(h).toBe(firstRetry(r.before));
        expect(r.after.attempts.some((a) => a.hour === h)).toBe(false);
        expect(r.before.attempts.filter((a) => a.hour < h)).toEqual(r.after.attempts.filter((a) => a.hour < h));
        expect(units(r.deltaXor)).toBe(units(r.after.cashXor) - units(r.before.cashXor));
      }
    }
  }
});
