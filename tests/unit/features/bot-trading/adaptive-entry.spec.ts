// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  adaptiveSalePercent,
  fundedRepeat,
  liquidOpening,
  rangeExpansion,
} from '@/features/bot-trading/adaptive-entry';
import { frontierQuoteFits, usesFrontierRules } from '@/features/bot-trading/frontier-order';
import {
  minimumExitOutput,
  quoteReference,
  stagedSaleInput,
  stagedSaleMinimum,
} from '@/features/bot-trading/quote-target';
import { resilientBid, resilientOrder } from '@/features/bot-trading/resilient-order';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
vi.unmock('@/lib/substrate/sdk/assets/consts');

const x = 10n ** 18n,
  base = 2n * x,
  maximum = 3n * x,
  fee = x / 10n,
  hour = 3600000,
  policy = 'smart-v14';
const risk = { cash: 10n * x, peak: 10n * x, impactBps: 300n, costBps: 221n, limitBps: 400n };
const regime = { tailBps: 100n, delayBps: 30n, trendBps: 0n };
const order = (53n * base) / 80n;
describe('Smart v14 capital and fee constraints', () => {
  it('preserves approvals and charges the exact directional fee at both sizing and admission', () => {
    expect(usesFrontierRules('smart-v12')).toBe(false);
    expect(usesFrontierRules('smart-v13')).toBe(true);
    expect(usesFrontierRules(policy)).toBe(true);
    const choose = (buy: bigint) => resilientOrder(base, maximum, 2n * fee, risk, regime, true, policy, buy);
    expect(choose(fee)).toBe(order);
    expect(choose(fee + 1n)).toBe(order - base / 80n);
    expect(frontierQuoteFits(order, fee, fee, risk, regime, 130n, policy)).toBe(true);
    expect(frontierQuoteFits(order, fee + 1n, fee, risk, regime, 130n, policy)).toBe(false);
    expect(frontierQuoteFits(order, fee + 1n, fee, risk, regime, 130n, 'smart-v13')).toBe(true);
  });
  it('projects impact onto the grid without exceeding the previous hard budget', () => {
    expect(liquidOpening(order, base, maximum, fee * 2n, 300n, 1099n)).toBe(order);
    expect(liquidOpening(order, base, maximum, fee * 2n, 300n, 1100n)).toBe((49n * base) / 80n);
    expect(liquidOpening(order, base, maximum, 2n * fee + 1n, 450n, 1100n)).toBe((41n * base) / 80n);
    expect(liquidOpening(order, base, maximum, 2n * fee, 0n, 1200n)).toBe(0n);
    for (const b of [base, base + 17n]) {
      for (const i of [1n, 100n, 260n, 300n, 400n, 500n]) {
        const fees = 2n * fee + 1n;
        const best = (53n * b) / 80n;
        const sizes = Array.from({ length: 14 }, (_, i) => (BigInt(i + 40) * b) / 80n).filter((z) => z >= fees * 5n);
        const within = sizes.filter((z) => z * i * (10000n - 125n) <= maximum * (10000n - i) * 125n);
        expect(liquidOpening(best, b, maximum, fees, i, 1100n)).toBe(within.at(-1) ?? sizes[0]);
      }
    }
  });
  it('funds a repeat from settled gains only if it still covers fixed costs', () => {
    const size = (gain: bigint, tail = 1000n, fees = 2n * fee) => fundedRepeat(order, base, fees, gain, tail);
    expect(size(3n * fee)).toBe(12n * fee);
    expect(size(3n * fee - 1n)).toBe(12n * fee - base / 80n);
    expect(size(x / 4n)).toBe(x);
    expect(size(x / 4n, 1000n, 2n * fee + 1n)).toBe(order);
    expect(size(0n)).toBe(order);
    expect(size(3n * fee, 1001n)).toBe(order);
    expect(size(order)).toBe(order);
  });
});
describe('Smart v14 entry and exit clocks', () => {
  it('extrapolates one log range only at a two-day low, rounding down', () => {
    const closes = Array<bigint>(48).fill(117n);
    expect(rangeExpansion(closes)).toBeUndefined();
    closes[47] = 100n;
    expect(rangeExpansion([5000n, ...closes])).toBe(136n);
    expect(rangeExpansion(closes.slice(1))).toBeUndefined();
    closes[1] = 99n;
    expect(rangeExpansion(closes)).toBeUndefined();
  });
  it('charges variable costs and fees on a quiet opening with over 72 hours to recover', () => {
    const p = 10n ** 36n;
    const prices = Array<bigint>(168).fill(p);
    prices[144] = (p * 112n) / 100n;
    const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;
    const reference = { ...quoteReference(prices, rules, policy, true), budget: risk, regime };
    const signal = { minimum: 5n * x, recovery: 5n * x };
    const bid = (hours: number, gain?: bigint) =>
      resilientBid(reference, hours * hour, 18, order, base, maximum, 2n * fee, signal, gain);
    const offer = bid(73).minimum;
    expect(offer).toBeLessThan(bid(72).minimum);
    expect(offer).toBeLessThan(bid(73, 0n).minimum);
    expect(offer * reference.smart!.support!.expansion!).toBeGreaterThan((order + 2n * fee) * p);
    expect(bid(73).recovery).toBe(bid(72).recovery);
    reference.regime = { ...regime, tailBps: 501n };
    expect(bid(73).minimum).toBeGreaterThan(offer);
  });
  it('distinguishes the fast target, opening recovery, late repeats and settlement', () => {
    const sale = (age: number, left: number, opening = true, steady = false, gain = 0n) =>
      adaptiveSalePercent(age * hour, left * hour, opening, steady, x, gain);
    expect(sale(5, 241)).toBe(35n);
    expect(sale(5, 241, true, true)).toBeUndefined();
    expect(sale(6, 241)).toBe(3n);
    expect(sale(6, 240)).toBe(35n);
    expect(sale(8, 36)).toBe(3n);
    expect(sale(9, 100)).toBe(3n);
    expect(sale(18, 100)).toBeUndefined();
    expect(sale(24, 73, false)).toBe(5n);
    expect(sale(24, 72, false)).toBeUndefined();
    expect(sale(24, 73, false, false, x / 4n)).toBeUndefined();
    expect(sale(48, 100, false)).toBeUndefined();
    expect(sale(8, 6)).toBeUndefined();
    expect(minimumExitOutput(x, fee, fee, policy, 73 * hour, 24 * hour, false, 0n, false, maximum)).toBe(
      (125n * x) / 100n
    );
    expect(minimumExitOutput(x, fee, fee, 'smart-v13', 73 * hour, 24 * hour, false, 0n, false, maximum)).toBe(
      12n * fee
    );
  });
  it('balances a marginal split and defers the third sale concession to 72 hours', () => {
    expect(stagedSaleInput(policy, 101n, 500n, 0)).toBe(0n);
    expect(stagedSaleInput(policy, 101n, 501n, 0)).toBe(55n);
    expect(stagedSaleInput(policy, 101n, 600n, 0)).toBe(55n);
    expect(stagedSaleInput(policy, 101n, 601n, 0)).toBe(67n);
    expect(stagedSaleInput('smart-v13', 101n, 600n, 0)).toBe(67n);
    const last = (ageMs: number, whole = 120n) =>
      stagedSaleMinimum(whole, 3n, 3n, 10n, 70n, 110n, policy, { first: 4n, buyFee: 10n, ageMs });
    expect(last(72 * hour - 1)).toBe(40n);
    expect(last(72 * hour)).toBe(25n);
    expect(last(50 * hour, 85n)).toBe(15n);
    expect(stagedSaleMinimum(120n, 6n, 3n, 10n, 35n, 110n, policy, { first: 4n, buyFee: 10n, ageMs: 48 * hour })).toBe(
      35n
    );
  });
});
