// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { fitsCrowdedExit } from '@/features/bot-trading/crowd-risk';
import {
  fitsFrontier,
  frontierQuoteFits,
  frontierSignal,
  stagedRiskTarget,
} from '@/features/bot-trading/frontier-order';
import { impactBps } from '@/features/bot-trading/guarded-order';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  minimumExitOutput,
  quotePhase,
  quoteReference,
  smartPartialMinimum,
  stagedSaleMinimum,
  superSmartOrder,
  superSmartExitTrend,
} from '@/features/bot-trading/quote-target';
import { resilientOrder, resilientPrincipal } from '@/features/bot-trading/resilient-order';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const xor = 10n ** 18n,
  base = 2n * xor,
  maximum = 3n * xor,
  fee = xor / 10n,
  hour = 3600000;
const budget = { cash: 10n * xor, peak: 10n * xor, impactBps: 260n, costBps: 221n, limitBps: 400n };
const regime = { tailBps: 100n, delayBps: 30n, trendBps: 0n };
const policy = 'smart-v13';

describe('Smart v13 order size', () => {
  it('counts both costs without rounding and enforces the reserve even if the shock fits', () => {
    const order = 14n * fee;
    expect(fitsFrontier(order, fee, fee, budget, regime, 150n)).toBe(true);
    expect(fitsFrontier(order, fee + 1n, fee, budget, regime, 150n)).toBe(false);
    expect(fitsFrontier(order, fee, fee, undefined, regime, 150n)).toBe(false);
    expect(fitsFrontier(order, fee, fee, budget, undefined, 150n)).toBe(false);
    for (const key of ['tailBps', 'delayBps']) {
      const shock = { ...regime, [key]: 2479n };
      expect(fitsFrontier(xor, fee, fee, budget, shock, 150n)).toBe(true);
      expect(fitsFrontier(xor, fee, fee + 1n, budget, shock, 150n)).toBe(false);
      expect(fitsFrontier(xor, fee, fee, budget, shock, 151n)).toBe(false);
    }
    expect(frontierQuoteFits(xor, fee, fee, budget, regime, 150n)).toBe(true);
    expect(frontierQuoteFits(xor, fee, fee + 1n, budget, regime, 150n)).toBe(false);
    expect(resilientPrincipal(xor, base, fee * 2n, policy)).toBe(true);
    expect(resilientPrincipal(xor, base, fee * 2n, 'smart-v12')).toBe(false);
  });
  it('uses the actual purchase fee to find an affordable step before quoting', () => {
    const size = (buy: bigint) => resilientOrder(base, maximum, fee * 2n, budget, regime, true, policy, buy);
    expect(size(fee)).toBe(14n * fee);
    expect(size(fee + 1n)).toBe(14n * fee - base / 80n);
    expect(size(fee * 2n + 1n)).toBe(0n);
    expect(size(-1n)).toBe(0n);
  });
  it('selects the same maximum as checking every grid step for each risk scenario', () => {
    for (const opening of [true, false])
      for (const i of [120n, 260n, 400n])
        for (const tailBps of [100n, 1800n, 3000n])
          for (const fees of [fee, 2n * fee, 2n * fee + 1n, 3n * fee]) {
            const risk = { ...regime, tailBps };
            const data = { ...budget, impactBps: i, peak: budget.peak + 1n };
            let expected = 0n;
            for (let j = 40n; j <= 80n; j++) {
              const size = (base * j) / 80n;
              const impact = impactBps(size * i, maximum * (10000n - i) + size * i);
              if (
                frontierQuoteFits(size, fees / 2n, (fees + 1n) / 2n, data, risk, impact) &&
                fitsCrowdedExit(size, fees / 2n, (fees + 1n) / 2n, data, risk, impact, opening)
              )
                expected = size;
            }
            expect(resilientOrder(base, maximum, fees, data, risk, opening, policy)).toBe(expected);
          }
  });
});
describe('Smart v13 completed closes', () => {
  it('freezes the empirical recovery level only when a low close stops falling', () => {
    const values = Array.from({ length: 49 }, (_, i) => BigInt(100 + i));
    expect(() => frontierSignal(values.slice(1), 100n)).toThrow('bots.errors.history');
    values.splice(-2, 2, 110n, 111n);
    expect(frontierSignal(values, 150n)).toEqual({ chasing: false, recovery: 142n });
    values[48] = 109n;
    expect(frontierSignal(values, 150n).recovery).toBeUndefined();
  });
  it('vetoes chasing a short spike or a two-day rise at the sustained high', () => {
    const prices = Array<bigint>(168).fill(100n);
    prices[167] = 104n;
    expect(frontierSignal(prices, 106n).chasing).toBe(false);
    expect(frontierSignal(prices, 105n).chasing).toBe(true);
    prices[167] = 105n;
    expect(frontierSignal(prices, 200n).chasing).toBe(true);
    const { rules } = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE));
    const reference = { ...quoteReference(prices, rules, policy, true), budget, regime };
    expect(reference.smart?.support?.frontier?.chasing).toBe(true);
    expect(superSmartOrder(maximum, reference, undefined, fee * 2n)).toBe(0n);
  });
  it('reserves more than a day for the opening and more than half a day for repeats', () => {
    expect(quotePhase(policy, 24 * hour, true)).toBe('exit-only');
    expect(quotePhase(policy, 24 * hour + 1, true)).toBe('regular');
    expect(quotePhase('smart-v12', 24 * hour, true)).toBe('regular');
    expect(quotePhase(policy, 12 * hour, false)).toBe('exit-only');
    expect(quotePhase(policy, 12 * hour + 1, false)).toBe('regular');
  });
});
describe('Smart v13 exit budgets', () => {
  it('only waits for the second-day recovery while the range, jump and horizon allow it', () => {
    const prices = Array<bigint>(25).fill(100n);
    prices[24] = 115n;
    expect(superSmartExitTrend(prices, true, 'smart-v12')).toBe(true);
    expect(superSmartExitTrend(prices, true, policy)).toBe(false);
    prices[23] = 114n;
    expect(superSmartExitTrend(prices, true, policy)).toBe(true);
    prices[24] = 126n;
    expect(superSmartExitTrend(prices, true, policy)).toBe(false);
    expect(superSmartExitTrend(prices, false, policy)).toBe(true);
    const limit = (age: number, remaining = 169 * hour, trend = true) =>
      minimumExitOutput(xor, fee, fee, policy, remaining, age, true, 0n, trend, maximum);
    expect(limit(36 * hour - 1)).toBe(xor + 2n * fee);
    expect(limit(36 * hour)).toBe(xor + 3n * fee);
    expect(limit(60 * hour - 1)).toBe(xor + 3n * fee);
    expect(limit(60 * hour)).toBe(xor + 2n * fee);
    expect(limit(48 * hour, 168 * hour)).toBe(xor + 2n * fee);
    expect(limit(48 * hour, 169 * hour, false)).toBe(xor + 2n * fee);
  });
  it('keeps the repeat target at cost after 60 hours even with ample realized profit', () => {
    const limit = (age: number) =>
      minimumExitOutput(xor, fee, fee, policy, 180 * hour, age, false, xor, false, maximum);
    expect(limit(60 * hour - 1)).toBeGreaterThan(xor + 2n * fee);
    expect(limit(60 * hour)).toBe(xor + 2n * fee);
  });
  it('applies the stepped allowances to principal only, with conservative rounding', () => {
    const target = (age: number, first: bigint, stage: 'first' | 'middle' | 'last') =>
      stagedRiskTarget(101n, 10n, 10n, first, age, stage);
    expect(target(48 * hour - 1, 4n, 'first')).toBeUndefined();
    expect(target(48 * hour, 5n, 'middle')).toBeUndefined();
    expect(target(48 * hour, 4n, 'first')).toBe(106n);
    expect(target(48 * hour, 4n, 'middle')).toBe(101n);
    expect(target(48 * hour, 4n, 'last')).toBe(96n);
  });
  it('deducts actual receipts once, preserves the sale fee and respects final settlement', () => {
    const first = (age: number) => smartPartialMinimum(14n * fee, xor, maximum, fee, fee, 4n, 10n, age, policy);
    expect(first(48 * hour - 1)).toBe((54n * xor) / 100n);
    expect(first(48 * hour)).toBe((52n * xor) / 100n);
    const split = { first: 4n, buyFee: 10n, ageMs: 48 * hour };
    expect(stagedSaleMinimum(120n, 6n, 3n, 10n, 35n, 110n, policy, split)).toBe(35n);
    expect(stagedSaleMinimum(120n, 3n, 3n, 10n, 70n, 110n, policy, split)).toBe(25n);
    expect(stagedSaleMinimum(120n, 3n, 3n, 10n, 70n, 110n, 'smart-v12', split)).toBe(40n);
    expect(stagedSaleMinimum(85n, 3n, 3n, 10n, 70n, 110n, policy, split)).toBe(15n);
  });
});
