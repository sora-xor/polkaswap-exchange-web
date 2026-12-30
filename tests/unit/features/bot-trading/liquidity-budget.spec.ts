// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { frontierQuoteFits, stagedRiskTarget } from '@/features/bot-trading/frontier-order';
import {
  backedPullback,
  liquiditySalePercent,
  pullbackRange,
  usesAdaptiveRules,
} from '@/features/bot-trading/liquidity-budget';
import {
  minimumExitOutput,
  quoteReference,
  quotePhase,
  smartPartialMinimum,
  superSmartOrder,
  acceptsRecoveryBid,
} from '@/features/bot-trading/quote-target';
import { resilientBid, resilientOrder } from '@/features/bot-trading/resilient-order';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
vi.unmock('@/lib/substrate/sdk/assets/consts');

const unit = 10n ** 18n;
const fee = unit / 10n;
const order = 13n * fee;
const base = 2n * unit;
const cap = 3n * unit;
const hour = 3600000;
const price = 10n ** 36n;
const policy = 'smart-v15';
const budget = { cash: 10n * unit, peak: 10n * unit, impactBps: 300n, costBps: 220n, limitBps: 400n };
const regime = { tailBps: 700n, delayBps: 60n, trendBps: -500n };

/** Hold the quote and the recent recovery signal fixed while moving one boundary at a time. */
function signal(opening = true) {
  const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;
  const prices = Array<bigint>(168).fill(price);
  const ref = quoteReference(prices, rules, policy, opening);
  return { ...ref, budget: { ...budget }, regime: { ...regime } };
}
describe('Smart v15 sizing and risk checks', () => {
  it('retains 86% including the directional fee at both order selection and quote acceptance', () => {
    expect(
      ['smart-v13', 'smart-v14', policy, 'smart-v16', 'smart-v17', 'smart-v18', 'smart-v23', undefined].map(
        usesAdaptiveRules
      )
    ).toEqual([false, true, true, true, true, true, false, false]);
    expect(resilientOrder(base, cap, 2n * fee, budget, regime, true, policy, fee)).toBe(order);
    expect(resilientOrder(base, cap, 2n * fee, budget, regime, true, policy, fee + 1n)).toBe(order - base / 80n);
    expect(frontierQuoteFits(order, fee, fee, budget, regime, 130n, policy)).toBe(true);
    expect(frontierQuoteFits(order, fee + 1n, fee - 1n, budget, regime, 130n, policy)).toBe(false);
    expect(frontierQuoteFits(order, fee + 1n, fee - 1n, budget, regime, 130n, 'smart-v14')).toBe(true);
  });
  it('retains an affordable repeat only with confirmation and sufficient realized gains', () => {
    const ref = signal(false);
    const day = (5n * price) / 4n;
    ref.smart!.support!.sustained.day = day;
    const gain = order / 5n;
    const fits = (g = gain, cost = 2n * fee) => backedPullback(ref, order, cost, g);
    expect(fits()).toBe(true);
    expect(fits(gain - 1n)).toBe(false);
    expect(fits(order / 4n)).toBe(false);
    expect(fits(gain, gain + 1n)).toBe(false);
    expect(superSmartOrder(cap, ref, gain, 2n * fee, fee)).toBe(order);
    ref.regime.trendBps = 0n;
    expect(fits()).toBe(false);
    expect(superSmartOrder(cap, ref, gain, 2n * fee, fee)).toBe((41n * base) / 80n);
    ref.regime.trendBps = -1n;
    ref.regime.tailBps = 1001n;
    expect(fits()).toBe(false);
    ref.regime.tailBps = 1000n;
    expect(fits()).toBe(true);
    ref.smart!.support!.sustained.day = day - 1n;
    expect(fits()).toBe(false);
  });
  it('freezes 48 closes and a 12-close range without rounding down an excessive spread', () => {
    const prices = Array<bigint>(49).fill(10000n);
    prices[0] = 50000n;
    prices[1] = 13500n;
    prices[36] = 9400n;
    prices[37] = 10300n;
    expect(pullbackRange(prices)).toEqual({ high: 13500n, low: 9400n, quiet: true });
    prices[37]++;
    expect(pullbackRange(prices).quiet).toBe(false);
    prices[1] = 0n;
    expect(() => pullbackRange(prices)).toThrow('bots.errors.history');
    expect(() => pullbackRange(prices.slice(2))).toThrow('bots.errors.history');
  });
  it('only prices a settled pullback after both fees, the delay estimate and half the downside', () => {
    const ref = signal();
    const support = ref.smart!.support!;
    support.pullback = { high: (13n * price) / 10n, low: price, quiet: true };
    const bid = (left: number) =>
      resilientBid(ref, left, 18, order, base, cap, 2n * fee, { minimum: 5n * unit, recovery: 5n * unit }).minimum;
    const minimum = bid(168 * hour + 1);
    expect(minimum).toBeLessThan(bid(168 * hour));
    const impact = (order * 300n * 10000n + cap * 9700n + order * 300n - 1n) / (cap * 9700n + order * 300n);
    const rate = support.pullback.high * (10000n - impact - 110n - 60n - 350n);
    const due = (order + 2n * fee) * 10000n * price;
    expect(minimum * rate).toBeGreaterThanOrEqual(due);
    expect((minimum - 1n) * rate).toBeLessThan(due);
    ref.regime.tailBps = 1001n;
    expect(bid(200 * hour)).toBeGreaterThan(minimum);
    ref.regime.tailBps = 1500n;
    ref.budget.impactBps = 550n;
    expect(bid(144 * hour + 1)).toBeLessThan(bid(144 * hour));
    ref.budget.impactBps = 551n;
    expect(bid(144 * hour + 1)).toBe(bid(144 * hour));
  });
  it('requires fee coverage at the sustained high and still respects the 24-hour opening cutoff', () => {
    const ref = signal();
    ref.regime.tailBps = 1000n;
    const support = ref.smart!.support!;
    support.sustained.day = (price * 5n) / 4n;
    const prior = ref.momentum!.recovery!;
    prior.high = support.sustained.day;
    prior.quartile = support.sustained.day;
    const cost = ((order + 2n * fee) * 4n) / 5n;
    const accept = (out: bigint, left = 100 * hour) =>
      acceptsRecoveryBid(ref, left, 18, order, fee, fee, out, undefined, cap);
    expect(accept(cost)).toBe(true);
    expect(quotePhase(policy, 24 * hour, true)).toBe('exit-only');
    expect(accept(14n * fee)).toBe(true);
    expect(accept(14n * fee, 24 * hour)).toBe(false);
    ref.regime.tailBps = 999n;
    expect(accept(14n * fee)).toBe(false);
  });
});
describe('Smart v15 sale boundaries', () => {
  it('limits a first partial concession by both the fee and principal, then restores cumulative gates', () => {
    const staged = (age: number, part = 4n, paid = 8n, stage: 'first' | 'middle' | 'last' = 'first') =>
      stagedRiskTarget(100n, paid, 10n, part, age, stage, policy);
    expect(staged(24 * hour - 1)).toBeUndefined();
    expect(staged(24 * hour)).toBe(93n);
    expect(staged(24 * hour, 4n, 4n)).toBe(94n);
    expect(staged(24 * hour, 5n)).toBeUndefined();
    expect(staged(24 * hour, 4n, 9n)).toBeUndefined();
    expect(staged(48 * hour - 1, 4n, 8n, 'middle')).toBeUndefined();
    expect(staged(48 * hour)).toBe(103n);
    expect(staged(48 * hour, 4n, 8n, 'middle')).toBe(98n);
    expect(staged(72 * hour - 1, 4n, 8n, 'last')).toBeUndefined();
    expect(staged(72 * hour, 4n, 8n, 'last')).toBe(93n);
    for (const paid of [0n, 1n, 2n, 8n, 9n]) {
      const bound = smartPartialMinimum(200n, 100n, cap, paid, 6n, 4n, 11n, 24 * hour, policy);
      expect(bound).toBeGreaterThanOrEqual(6n + ((100n + paid) * 4n + 10n) / 11n - paid);
      expect(bound).toBeGreaterThanOrEqual(6n + ((85n + paid) * 4n + 10n) / 11n);
      expect(bound).toBeLessThanOrEqual(
        smartPartialMinimum(200n, 100n, cap, paid, 6n, 4n, 11n, 24 * hour, 'smart-v14')
      );
    }
  });
  it('preserves expiry and checks the exact fee, timing, and funding edges of the longer target', () => {
    const sale = (age: number, left: number, opening = true, fees = 18n, steady = false) =>
      liquiditySalePercent(age, left, opening, steady, 100n, fees, 20n);
    expect(sale(18 * hour, 200 * hour)).toBeUndefined();
    expect(sale(18 * hour, 200 * hour, true, 17n)).toBe(35n);
    expect(sale(18 * hour, 240 * hour, true, 17n)).toBeUndefined();
    expect(sale(24 * hour, 200 * hour, true, 17n)).toBeUndefined();
    expect(sale(11 * hour, 36 * hour, false)).toBeUndefined();
    expect(sale(11 * hour, 300 * hour, false)).toBe(35n);
    expect(sale(11 * hour, 300 * hour, false, 18n, true)).toBeUndefined();
    expect(sale(12 * hour, 24 * hour, false)).toBe(0n);
    expect(sale(12 * hour, 6 * hour, false)).toBeUndefined();
    expect(minimumExitOutput(order, fee, fee, policy, 200 * hour, 18 * hour)).toBe(
      order + 2n * fee + (order * 35n) / 100n
    );
    expect(minimumExitOutput(order, fee, fee, 'smart-v14', 200 * hour, 18 * hour)).toBe(order + 2n * fee);
  });
});
