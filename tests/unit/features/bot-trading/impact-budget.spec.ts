// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { liquidOpening } from '@/features/bot-trading/adaptive-entry';
import { frontierQuoteFits, stagedRiskTarget } from '@/features/bot-trading/frontier-order';
import { impactRecovery, recoveryContext, usesLiquidityBudget } from '@/features/bot-trading/impact-budget';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  minimumExitOutput,
  quoteReference,
  quoteTermKeys,
  saleImpactLimit,
  smartPartialMinimum,
  stagedSaleMinimum,
} from '@/features/bot-trading/quote-target';
import { resilientBid, resilientOrder } from '@/features/bot-trading/resilient-order';
vi.unmock('@/lib/substrate/sdk/assets/consts');

const unit = 10n ** 18n;
const price = 10n ** 36n;
const hour = 3_600_000;
const policy = 'smart-v16';
const fee = unit / 10n;
const actual = 100020612589707326n;
const base = 2n * unit;
const cap = 3n * unit;
const budget = { cash: 10n * unit, peak: 10n * unit, impactBps: 300n, costBps: 220n, limitBps: 400n };
const regime = { tailBps: 700n, delayBps: 60n, trendBps: -500n };

describe('Smart v16 cash and impact budgets', () => {
  it('keeps the new terms and consent separate from v15', () => {
    expect(
      ['smart-v14', 'smart-v15', policy, 'smart-v17', 'smart-v18', 'smart-v23', undefined].map(usesLiquidityBudget)
    ).toEqual([false, true, true, true, true, false, false]);
    expect(quoteTermKeys(policy).slice(0, 2)).toEqual([
      'bots.studio.smartSixteenSales',
      'bots.studio.smartSixteenTarget',
    ]);
    expect(quoteTermKeys('smart-v15').slice(0, 2)).toEqual([
      'bots.studio.smartFifteenSales',
      'bots.studio.smartFifteenTarget',
    ]);
    expect(saleImpactLimit(policy, 400n)).toBe(500n);
  });
  it('rounds down to the last step retaining 86.25% and checks the actual directional fee', () => {
    const bid = (b: bigint) => resilientOrder(base, cap, 2n * b, budget, regime, true, policy, b);
    const order = (1275n * unit) / 1000n;
    expect(bid(fee)).toBe(order);
    expect(bid(fee + 1n)).toBe(order - base / 80n);
    expect(bid(actual)).toBe((5n * unit) / 4n);
    expect(frontierQuoteFits(order, fee, fee, budget, regime, 130n, policy)).toBe(true);
    expect(frontierQuoteFits(order, fee + 1n, fee - 1n, budget, regime, 130n, policy)).toBe(false);
    expect(frontierQuoteFits(order, actual, actual, budget, regime, 130n, 'smart-v15')).toBe(true);
  });
  it('inverts the 1.75% impact odds on steep declines without exceeding the hard size', () => {
    const order = liquidOpening(base, base, cap, 2n * actual, 422n, 1100n, -1500n);
    const capacity = (cap * 9578n * 175n) / (422n * 9825n);
    expect(order).toBe((12n * unit) / 10n);
    expect(order).toBeLessThanOrEqual(capacity);
    expect(order + base / 80n).toBeGreaterThan(capacity);
    expect(liquidOpening(base, base, cap, 2n * actual, 422n, 1100n, -1499n)).toBe((1025n * unit) / 1000n);
    expect(liquidOpening(base, base, cap, 2n * actual, 422n, 1100n)).toBe((1025n * unit) / 1000n);
    expect(liquidOpening(11n * fee, base, cap, 2n * actual, 422n, 1100n, -2000n)).toBe(11n * fee);
  });
  it('freezes the last 168 completed closes and rejects a nonpositive observation', () => {
    const v = Array<bigint>(169).fill(100n);
    v[0] = 1n;
    v[1] = 70n;
    v[156] = 115n;
    expect(recoveryContext(v.slice(2))).toBeUndefined();
    const ctx = recoveryContext(v);
    v[1] = 0n;
    expect(ctx).toEqual({ low: 70n, prior: 115n });
    expect(() => recoveryContext(v)).toThrow('bots.errors.history');
  });
  it('uses the weekly high only with quiet downside and a long recovery window', () => {
    const anchor = (ms: number, tail = 500n, low = 70n, near = 100n, prior = 115n) =>
      impactRecovery({ low, prior }, { high: 130n, low: near }, 100n, 140n, 125n, tail, ms);
    expect(anchor(144 * hour + 1)).toBe(140n);
    expect(anchor(144 * hour)).toBeUndefined();
    expect(anchor(145 * hour, 501n)).toBeUndefined();
    expect(anchor(145 * hour, 500n, 71n)).toBeUndefined();
    expect(anchor(145 * hour, 500n, 70n, 99n)).toBeUndefined();
    expect(anchor(144 * hour, 1500n)).toBe(130n);
    expect(anchor(96 * hour + 1, 1001n)).toBe(130n);
    expect(anchor(96 * hour, 1001n)).toBeUndefined();
    expect(anchor(144 * hour, 1501n)).toBeUndefined();
    expect(anchor(144 * hour, 1001n, 70n, 100n, 116n)).toBeUndefined();
    expect(anchor(Number.NaN)).toBeUndefined();
  });
  it('prices the opening at the frozen peak with both fees and rounded-up delay costs, never on repeats', () => {
    const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;
    const prices = Array<bigint>(168).fill(price);
    prices[0] = (7n * price) / 10n;
    prices[1] = (14n * price) / 10n;
    const ref = {
      ...quoteReference(prices, rules, policy, true),
      budget: { ...budget },
      regime: { ...regime, tailBps: 499n },
    };
    prices.fill(price);
    const order = (5n * unit) / 4n;
    const bid = (gain?: bigint) =>
      resilientBid(
        ref,
        145 * hour,
        18,
        order,
        base,
        cap,
        2n * actual,
        { minimum: 5n * unit, recovery: 5n * unit },
        gain
      ).minimum;
    const impact = (order * 300n * 10000n + cap * 9700n + order * 300n - 1n) / (cap * 9700n + order * 300n);
    const rate = (10000n - impact - 110n - 60n) * 14n;
    const due = (order + 2n * actual) * 100000n;
    const opening = bid();
    expect(opening * rate).toBeGreaterThanOrEqual(due);
    expect((opening - 1n) * rate).toBeLessThan(due);
    expect(bid(0n)).toBeGreaterThan(opening);
    ref.regime.tailBps = 500n;
    expect(bid()).toBeGreaterThan(opening);
  });
  it('charges the full tail at the sustained day only above the 16% fee threshold', () => {
    const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;
    const ref = {
      ...quoteReference(Array<bigint>(168).fill(price), rules, policy, true),
      budget: { ...budget },
      regime: { ...regime },
    };
    const order = (5n * unit) / 4n;
    const bid = (fees: bigint) =>
      resilientBid(ref, 200 * hour, 18, order, base, cap, fees, { minimum: 1n, recovery: 1n }).minimum;
    const impact = (order * 300n * 10000n + cap * 9700n + order * 300n - 1n) / (cap * 9700n + order * 300n);
    const rate = 10000n - impact - 110n - regime.tailBps;
    const due = (order + 2n * actual) * 10000n;
    const stressed = bid(2n * actual);
    expect(stressed * rate).toBeGreaterThanOrEqual(due);
    expect((stressed - 1n) * rate).toBeLessThan(due);
    expect(bid(2n * fee)).toBeLessThan(stressed);
    ref.budget.impactBps = 301n;
    expect(bid(2n * actual)).toBeLessThan(stressed);
    ref.budget.impactBps = 300n;
    ref.regime.tailBps = 9900n;
    expect(() => bid(2n * actual)).toThrow('bots.errors.quote');
  });
});

describe('Smart v16 sale limits', () => {
  it('lowers the repeat target only inside the reviewed interval and funding band', () => {
    const sale = (age: number, left = 80, gain = 9n) =>
      minimumExitOutput(100n, 5n, 5n, policy, left * hour, age * hour, false, gain);
    expect(sale(24)).toBe(114n);
    expect(sale(24, 80, 10n)).toBe(115n);
    expect(sale(47, 37)).toBe(114n);
    expect(sale(47, 36)).toBe(110n);
    expect(sale(48)).toBe(110n);
    expect(minimumExitOutput(100n, 5n, 5n, 'smart-v15', 80 * hour, 24 * hour, false, 9n)).toBe(115n);
  });
  it('bounds the fee concession and keeps the ordinary 55% split out of the two-sale exception', () => {
    const split = (age: number, part = 50n, paid = 34n, stage: 'first' | 'middle' | 'last' = 'first') =>
      stagedRiskTarget(400n, paid, 100n, part, age, stage, policy);
    expect(split(24 * hour, 40n, 33n)).toBe(373n);
    expect(split(24 * hour, 40n, 34n)).toBeUndefined();
    expect(split(60 * hour - 1)).toBeUndefined();
    expect(split(60 * hour)).toBe(414n);
    expect(split(60 * hour, 54n)).toBe(414n);
    expect(split(60 * hour, 55n)).toBeUndefined();
    expect(split(60 * hour, 50n, 33n)).toBeUndefined();
    expect(split(168 * hour, 50n, 34n, 'middle')).toBeUndefined();
    expect(split(168 * hour - 1, 50n, 34n, 'last')).toBeUndefined();
    expect(split(168 * hour, 50n, 34n, 'last')).toBe(414n);
    expect(smartPartialMinimum(500n, 400n, cap, 34n, 20n, 51n, 100n, 60 * hour, policy)).toBe(232n);
    expect(
      stagedSaleMinimum(500n, 49n, 49n, 100n, 212n, 434n, policy, { first: 51n, buyFee: 34n, ageMs: 168 * hour })
    ).toBe(202n);
    expect(stagedRiskTarget(400n, 34n, 100n, 50n, 168 * hour, 'last', 'smart-v15')).toBeUndefined();
  });
});
