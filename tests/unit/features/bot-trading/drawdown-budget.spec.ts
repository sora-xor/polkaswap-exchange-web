// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  coveredPullback,
  openingRecovery,
  lowRecoveryShock,
  orderSteps,
  searchSteps,
  usesFineGrid,
  usesImpactBudget,
} from '@/features/bot-trading/drawdown-budget';
import { frontierQuoteFits } from '@/features/bot-trading/frontier-order';
import { liquiditySalePercent } from '@/features/bot-trading/liquidity-budget';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  hasReboundRoom,
  hasWideDay,
  superSmartExitTrend,
  stagedSaleInput,
  acceptsRecoveryBid,
  minimumExitOutput,
  quoteReference,
  quoteTermKeys,
  saleImpactLimit,
} from '@/features/bot-trading/quote-target';
import { resilientBid, resilientOrder, resilientPrincipal } from '@/features/bot-trading/resilient-order';
vi.unmock('@/lib/substrate/sdk/assets/consts');

const policy = 'smart-v17';
const hour = 3_600_000;
const unit = 10n ** 18n;
const price = 10n ** 36n;
const base = 2n * unit;
const cap = 3n * unit;
const fee = unit / 10n;
const exact = 100020612589707326n;
const max = (5n * unit) / 4n;
const step = base / 160n;
const regime = { tailBps: 750n, delayBps: 50n, trendBps: -500n };
const budget = { peak: 10n * unit, cash: 10n * unit, impactBps: 300n, limitBps: 400n, costBps: 220n };

describe('Smart v17 sizing under cash and shock limits', () => {
  it('uses separate review terms and preserves old grants', () => {
    expect(['smart-v15', 'smart-v16', policy, 'smart-v18', 'smart-v23', undefined].map(usesImpactBudget)).toEqual([
      false,
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(quoteTermKeys(policy).slice(0, 2)).toEqual([
      'bots.studio.smartSixteenSales',
      'bots.studio.smartSeventeenTarget',
    ]);
    expect(quoteTermKeys('smart-v16')).not.toContain('bots.studio.smartSeventeenTarget');
    expect(saleImpactLimit(policy, 400n)).toBe(500n);
  });
  it('fits a half step without rounding the buy fee down or widening old restores', () => {
    expect(orderSteps(policy)).toBe(160n);
    expect(orderSteps('smart-v16')).toBe(80n);
    expect(resilientOrder(base, cap, 2n * fee, budget, regime, true, policy, fee)).toBe(max);
    expect(resilientOrder(base, cap, 2n * exact, budget, regime, true, policy, exact)).toBe(max - step);
    expect(frontierQuoteFits(max, fee, fee, budget, regime, 130n, policy)).toBe(true);
    expect(frontierQuoteFits(max, fee + 1n, fee - 1n, budget, regime, 130n, policy)).toBe(false);
    expect(resilientPrincipal(max - step, base, 2n * exact, policy)).toBe(true);
    expect(resilientPrincipal(max - step, base, 2n * exact, 'smart-v16')).toBe(false);
    expect(resilientPrincipal(max - step + 1n, base, 2n * exact, policy)).toBe(false);
    expect(resilientPrincipal(base / 2n, base, 2n * exact, policy)).toBe(false);
  });
  it('keeps the search conservative for repeats when the two-hour downside reaches 16%', () => {
    expect(searchSteps(policy, true, 1600n)).toBe(160n);
    expect(searchSteps(policy, false, 1599n)).toBe(160n);
    expect(searchSteps(policy, false, 1600n)).toBe(80n);
    expect(searchSteps('smart-v16', false, 1599n)).toBe(80n);
    const repeat = (tailBps: bigint) =>
      resilientOrder(base, cap, 2n * exact, budget, { ...regime, tailBps }, false, policy, exact);
    expect(repeat(1599n)).toBe(max - step);
    expect(repeat(1600n)).toBe(max - 2n * step);
  });
  it('rechecks both fixed fees, impact and adverse delay at the 4.8% shock boundary', () => {
    const fits = (tailBps: bigint, delayBps: bigint, version = policy as string) =>
      frontierQuoteFits(max, fee, fee, budget, { ...regime, tailBps, delayBps }, 130n, version);
    expect(fits(1760n, 100n)).toBe(true);
    expect(fits(1761n, 100n)).toBe(false);
    expect(fits(1760n, 1761n)).toBe(false);
    expect(fits(1761n, 100n, 'smart-v16')).toBe(true);
  });
});

describe('Smart v17 recovery and fee gates', () => {
  it('rounds a half-basis-point up, charges worse delay and preserves the minimum time to recover', () => {
    expect(lowRecoveryShock(96 * hour, 401n, 400n, 999n, 0n)).toBeUndefined();
    expect(lowRecoveryShock(96 * hour + 1, 400n, 400n, 999n, 0n)).toBe(500n);
    expect(lowRecoveryShock(144 * hour, 400n, 500n, 1200n, 700n)).toBe(700n);
    expect(lowRecoveryShock(144 * hour + 1, 400n, 500n, 1200n, 700n)).toBeUndefined();
    expect(lowRecoveryShock(145 * hour, 401n, 400n, 1000n, 23n)).toBe(500n);
    expect(lowRecoveryShock(145 * hour, 401n, 400n, 1001n, 23n)).toBeUndefined();
    expect(lowRecoveryShock(145 * hour, 400n, 400n, 1000n, 23n)).toBeUndefined();
    expect(lowRecoveryShock(145 * hour, 401n, 400n, -1n, 23n)).toBeUndefined();
    expect(lowRecoveryShock(Number.NaN, 401n, 400n, 300n, 23n)).toBeUndefined();
  });
  it('prices only an opening at the frozen two-day low and requires the complete round-trip fees', () => {
    const prices = Array<bigint>(168).fill(price);
    prices[0] = (price * 15n) / 10n;
    const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;
    const ref = {
      ...quoteReference(prices, rules, policy, true),
      budget: { ...budget, impactBps: 410n },
      regime: { ...regime, tailBps: 751n },
    };
    const amount = max - step;
    const bid = (gain?: bigint) =>
      resilientBid(
        ref,
        150 * hour,
        18,
        amount,
        base,
        cap,
        2n * exact,
        { minimum: 5n * unit, recovery: 5n * unit },
        gain
      ).minimum;
    const before = bid();
    prices.fill(2n * price);
    expect(bid()).toBe(before);
    const den = cap * 9590n + amount * 410n;
    const impact = (amount * 410n * 10000n + den - 1n) / den;
    const rate = (10000n - impact - 110n - 376n) * 15n;
    const due = (amount + 2n * exact) * 100000n;
    expect(before * rate).toBeGreaterThanOrEqual(due);
    expect((before - 1n) * rate).toBeLessThan(due);
    expect(bid(0n)).toBeGreaterThan(before);
    ref.smart!.support!.pullback!.low--;
    expect(bid()).toBeGreaterThan(before);
  });
  it('extends the 35% target only for fee-heavy openings and leaves final settlement intact', () => {
    const offer = (age: number, remaining: number, fees = 18n, opening = true) =>
      liquiditySalePercent(age, remaining, opening, true, 100n, fees, 0n, policy);
    expect(offer(9 * hour - 1, 36 * hour + 1)).toBe(35n);
    expect(offer(9 * hour, 40 * hour)).toBeUndefined();
    expect(offer(12 * hour - 1, 40 * hour)).toBeUndefined();
    expect(offer(12 * hour, 36 * hour + 1)).toBe(2n);
    expect(offer(18 * hour - 1, 40 * hour)).toBe(2n);
    expect(offer(18 * hour, 40 * hour)).toBeUndefined();
    expect(offer(12 * hour, 36 * hour)).toBeUndefined();
    expect(offer(12 * hour, 40 * hour, 17n)).toBeUndefined();
    expect(offer(12 * hour, 40 * hour, 18n, false)).toBeUndefined();
    expect(offer(8 * hour, 36 * hour)).toBeUndefined();
    expect(offer(8 * hour, 40 * hour, 17n)).toBeUndefined();
    expect(offer(8 * hour, 40 * hour, 18n, false)).toBeUndefined();
    expect(minimumExitOutput(100n, 9n, 9n, policy, 50 * hour, 8 * hour, true, 0n, true)).toBe(153n);
    expect(minimumExitOutput(100n, 9n, 9n, policy, 50 * hour, 9 * hour, true, 0n, true)).toBe(121n);
    expect(minimumExitOutput(100n, 9n, 9n, policy, 50 * hour, 12 * hour, true, 0n, true)).toBe(120n);
    expect(minimumExitOutput(100n, 9n, 9n, 'smart-v16', 50 * hour, 12 * hour, true, 0n, true)).toBe(121n);
    expect(minimumExitOutput(100n, 9n, 9n, 'smart-v16', 50 * hour, 8 * hour, true, 0n, true)).toBe(121n);
    expect(minimumExitOutput(100n, 9n, 9n, policy, 2 * hour, 8 * hour, true, 0n, true)).toBe(93n);
  });
});

describe('Smart v18 risk and fee coverage', () => {
  const next = 'smart-v18';
  const amount = (base * 493n) / 800n;
  const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;
  /** Create an otherwise fixed observation with two comparable peaks. */
  function signal(opening = true) {
    const prices = Array.from({ length: 168 }, (_, i) => price + (BigInt(167 - i) * price) / 2000n);
    const ref = quoteReference(prices, rules, next, opening);
    const support = ref.smart!.support!;
    support.events = { median: price, quartile: price, falling: false };
    support.sustained.day = (price * 115n) / 100n;
    support.pullback!.high = (price * 110n) / 100n;
    ref.momentum!.recovery!.high = (price * 115n) / 100n;
    return { ...ref, budget: { ...budget, impactBps: 250n }, regime: { ...regime, tailBps: 500n } };
  }

  it('checks a fine step on restore and a stricter grid at the signal on thin or volatile openings', () => {
    expect(quoteTermKeys(next).slice(0, 2)).toEqual([
      'bots.studio.smartEighteenSales',
      'bots.studio.smartEighteenTarget',
    ]);
    expect(saleImpactLimit(next, 400n)).toBe(500n);
    expect(orderSteps(next)).toBe(800n);
    expect(resilientOrder(base, cap, 2n * exact, budget, regime, true, next, exact)).toBe(amount);
    expect(resilientPrincipal(amount, base, 2n * exact, next)).toBe(true);
    expect(resilientPrincipal(amount, base, 2n * exact, policy)).toBe(false);
    expect(resilientPrincipal(amount + 1n, base, 2n * exact, next)).toBe(false);
    expect(frontierQuoteFits(amount, exact, exact, budget, regime, 130n, next)).toBe(true);
    expect(frontierQuoteFits(amount + base / 800n, exact, exact, budget, regime, 130n, next)).toBe(false);
    expect(searchSteps(next, true, 1599n)).toBe(800n);
    expect(searchSteps(next, true, 1600n)).toBe(160n);
    expect(searchSteps(next, true, 500n, true)).toBe(160n);
    expect(searchSteps(next, false, 1600n)).toBe(80n);
    expect(searchSteps(next, false, 1599n, true)).toBe(800n);
  });
  it('bounds the two-hour shock at 4.78% with both fixed fees', () => {
    const fits = (tailBps: bigint) => frontierQuoteFits(unit, fee, fee, budget, { ...regime, tailBps }, 130n, next);
    expect(fits(2300n)).toBe(true);
    expect(fits(2301n)).toBe(false);
  });
  it('only extends the range when peaks agree or a thin market has stopped falling', () => {
    const ref = signal();
    const peak = ref.momentum!.recovery!;
    expect(openingRecovery(ref, 120 * hour)).toBeUndefined();
    expect(openingRecovery(ref, 121 * hour)).toEqual({ price: (price * 1265n) / 1000n, shock: 50n });
    peak.high = (price * 1155n) / 1000n + 1n;
    expect(openingRecovery(ref, 160 * hour)).toBeUndefined();
    ref.budget.impactBps = 401n;
    ref.regime.tailBps = 1000n;
    expect(openingRecovery(ref, 144 * hour)).toBeUndefined();
    expect(openingRecovery(ref, 144 * hour + 1)).toEqual({ price: peak.high, shock: 1000n });
    ref.regime.delayBps = 1200n;
    expect(openingRecovery(ref, 145 * hour)?.shock).toBe(1200n);
    ref.smart!.support!.events!.falling = true;
    expect(openingRecovery(ref, 145 * hour)).toBeUndefined();
  });
  it('requires fee cover, a sustained high, enough time and both upper quartiles for a gain-backed repeat', () => {
    const ref = signal(false);
    const gain = amount / 5n;
    const cost = amount + 2n * fee;
    const accept = (output: bigint, left = 169 * hour) =>
      acceptsRecoveryBid(ref, left, 18, amount, fee, fee, output, gain, cap);
    expect(coveredPullback(ref, amount, 2n * fee, gain)).toBe(true);
    expect(coveredPullback(ref, amount, 2n * fee, gain - 1n)).toBe(false);
    expect(coveredPullback(ref, amount, gain + 1n, gain)).toBe(false);
    const history = ref.momentum!.recovery!;
    history.quartile = price;
    expect(accept(cost - gain)).toBe(true);
    expect(accept(cost - gain - 1n)).toBe(false);
    expect(accept(cost - gain, 168 * hour)).toBe(false);
    ref.smart!.support!.events!.quartile--;
    expect(accept(cost - gain)).toBe(false);
    ref.smart!.support!.events!.quartile = price;
    history.quartile--;
    expect(accept(cost - gain)).toBe(false);
    ref.budget.impactBps++;
    expect(coveredPullback(ref, amount, 2n * fee, gain)).toBe(false);
  });
  it('limits the final allowance to 20% of a covered repeat while preserving the original opening terms', () => {
    const settle = (version: typeof policy | typeof next, gain: bigint, opening = false) =>
      minimumExitOutput(100n, 9n, 9n, version, 2 * hour, 48 * hour, opening, gain);
    expect(settle(next, 20n)).toBe(98n);
    expect(settle(next, 19n)).toBe(93n);
    expect(settle(next, 20n, true)).toBe(93n);
    expect(settle(policy, 20n)).toBe(93n);
  });
  it('keeps a margin for the second sale and never exceeds rounded constant-product capacity', () => {
    const first = (impact: bigint) => stagedSaleInput(next, 1000n, impact, 0);
    expect(first(500n)).toBe(0n);
    expect(first(600n)).toBe(550n);
    expect(first(700n)).toBe(600n);
    expect(first(800n)).toBe(550n);
    expect(first(1000n)).toBe(473n);
    expect(stagedSaleInput(policy, 1000n, 700n, 0)).toBe(666n);
    expect(stagedSaleInput(next, 1000n, 700n, 1)).toBe(stagedSaleInput(policy, 1000n, 700n, 1));
  });
});

describe('Smart v19 cash reserve and recovery bids', () => {
  const current = 'smart-v19';
  const amount = (base * 485n) / 800n;
  const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;
  /** Use positive 36-place quotes so a one-unit decrease exercises the exact comparison. */
  function observation(opening = false) {
    const prices = Array.from({ length: 168 }, (_, i) => price + (BigInt(167 - i) * price) / 2000n);
    const ref = quoteReference(prices, rules, current, opening);
    const context = ref.smart!.support!;
    context.events = { median: price, quartile: price, falling: true };
    context.sustained.day = (price * 110n) / 100n;
    context.sustained.second = (price * 120n) / 100n;
    ref.momentum!.recovery!.quartile = price;
    ref.momentum!.recovery!.high = (price * 125n) / 100n;
    return { ...ref, budget: { ...budget, impactBps: 250n }, regime: { ...regime } };
  }

  it('checks the exact reviewed fee at the 86.85% boundary and preserves earlier approvals', () => {
    expect(['smart-v17', 'smart-v18', current, 'smart-v23', undefined].map(usesFineGrid)).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
    expect(quoteTermKeys(current).slice(0, 2)).toEqual([
      'bots.studio.smartNineteenSales',
      'bots.studio.smartNineteenTarget',
    ]);
    expect(saleImpactLimit(current, 400n)).toBe(500n);
    expect(resilientOrder(base, cap, exact * 2n, budget, regime, true, current, exact)).toBe(amount);
    const limit = (budget.peak * 1315n) / 10000n - exact;
    expect(frontierQuoteFits(limit, exact, exact, budget, regime, 100n, current)).toBe(true);
    expect(frontierQuoteFits(limit, exact + 1n, exact - 1n, budget, regime, 100n, current)).toBe(false);
    expect(frontierQuoteFits(limit, exact + 1n, exact - 1n, budget, regime, 100n, 'smart-v18')).toBe(true);
    expect(resilientPrincipal(amount, base, 2n * exact, current)).toBe(true);
    expect(resilientPrincipal(amount + 1n, base, 2n * exact, current)).toBe(false);
    expect(searchSteps(current, true, 0n, true)).toBe(160n);
    expect(searchSteps(current, false, 1600n)).toBe(80n);
  });
  it('requires the lower quartile to cover the remaining cost after the 4% haircut', () => {
    const ref = observation();
    const gain = amount / 5n;
    const threshold = ((amount + 2n * fee - gain) * 100n + 95n) / 96n;
    const accept = (out: bigint, left = 169 * hour) =>
      acceptsRecoveryBid(ref, left, 18, amount, fee, fee, out, gain, cap);
    expect(coveredPullback(ref, amount, 2n * fee, gain)).toBe(true);
    expect(accept(threshold)).toBe(true);
    expect(accept(threshold - 1n)).toBe(false);
    expect(accept(threshold, 168 * hour)).toBe(false);
    expect(accept(2n * amount, 48 * hour)).toBe(false);
    ref.regime.delayBps = 151n;
    expect(coveredPullback(ref, amount, 2n * fee, gain)).toBe(false);
  });
  it('counts only an eighth of gains at matching quartiles with two sustained cost checks', () => {
    const ref = observation();
    ref.budget.impactBps = 350n;
    const gain = amount / 8n;
    const threshold = amount + 2n * fee - gain / 8n;
    const accept = (out: bigint, left = 121 * hour) =>
      acceptsRecoveryBid(ref, left, 18, amount, fee, fee, out, gain, cap);
    expect(accept(threshold)).toBe(true);
    expect(accept(threshold - 1n)).toBe(false);
    expect(accept(threshold, 120 * hour)).toBe(false);
    ref.smart!.support!.events!.quartile = (price * 102n) / 100n;
    expect(accept(threshold)).toBe(false);
    ref.smart!.support!.events!.quartile = price;
    ref.smart!.support!.sustained.second = price;
    expect(accept(threshold)).toBe(false);
  });
  it('uses a half extension only at a two-day low above the weekly low, during the middle of a grant', () => {
    const ref = observation(true);
    const support = ref.smart!.support!;
    ref.budget.impactBps = 350n;
    support.pullback!.high = ref.momentum!.recovery!.high;
    support.expansion = (price * 25n) / 16n;
    support.context = { low: price - 1n, prior: price };
    const bid = (hours: number) =>
      resilientBid(ref, hours * hour, 18, amount, base, cap, 2n * fee, { minimum: 4n * unit, recovery: 4n * unit })
        .minimum;
    const eligible = bid(288);
    expect(eligible).toBeLessThan(bid(289));
    expect(eligible).toBeLessThan(bid(168));
    support.context.low = price;
    expect(bid(288)).toBeGreaterThan(eligible);
  });
  it('keeps the stressed peak independent of the one-third gain credit', () => {
    const ref = observation();
    ref.regime.tailBps = 1251n;
    const bid = (gain: bigint, left = 169 * hour) =>
      resilientBid(ref, left, 18, amount, base, cap, 2n * fee, { minimum: 4n * unit, recovery: 4n * unit }, gain)
        .minimum;
    const enough = (amount + 2n) / 3n;
    expect(bid(enough)).toBeLessThan(bid(enough - 1n));
    expect(bid(enough)).toBeLessThan(bid(enough, 168 * hour));
    expect(bid(amount)).toBeGreaterThan(unit);
    expect(bid(amount)).toBe(bid(100n * amount));
  });
  it('preserves capacity for the residual and falls back safely for integer dust', () => {
    expect(stagedSaleInput(current, 1000n, 501n, 1)).toBe(474n);
    expect(stagedSaleInput(current, 1000n, 800n, 1)).toBe(460n);
    expect(stagedSaleInput(current, 1000n, 801n, 1)).toBe(500n);
    expect(stagedSaleInput(current, 2n, 600n, 1)).toBe(1n);
    expect(stagedSaleInput('smart-v18', 1000n, 800n, 1)).toBe(500n);
    for (let impact = 501n; impact <= 800n; impact++) {
      const held = 1001n;
      const part = stagedSaleInput(current, held, impact, 1);
      expect(19n * part * impact).toBeLessThanOrEqual((10000n - impact) * held);
      expect(20n * impact * (held - part)).toBeLessThanOrEqual(10000n * held);
    }
  });
  it('uses age, trend, fees and realized cover to adjust net targets without changing the settlement window', () => {
    const sell = (age: number, opening: boolean, gain: bigint, steady = true, left = 100) =>
      minimumExitOutput(100n, 8n, 8n, current, left * hour, age * hour, opening, gain, steady);
    expect(sell(10, true, 0n)).toBe(119n);
    expect(sell(18, true, 0n)).toBe(126n);
    expect(sell(18, true, 0n, false)).toBe(151n);
    expect(sell(6, false, 25n, false)).toBe(146n);
    expect(sell(6, false, 24n, false)).toBe(151n);
    expect(sell(60, false, 33n)).toBe(116n);
    expect(sell(60, false, 34n)).toBe(117n);
    expect(sell(60, false, 40n)).toBe(121n);
    expect(sell(60, false, 49n)).toBe(117n);
    expect(sell(60, false, 50n)).toBe(116n);
    expect(
      minimumExitOutput(
        (13n * unit) / 10n,
        exact,
        exact,
        current,
        168 * hour,
        70 * hour,
        false,
        649071446272411242n,
        true
      )
    ).toBe((13n * unit) / 10n + 2n * exact + 928553727588758n);
    expect(sell(96, false, 34n)).toBe(116n);
    expect(sell(60, false, 34n, true, 72)).toBe(116n);
    expect(sell(60, false, 34n, true, 2)).toBe(96n);
    const closes = [...Array<bigint>(23).fill(100n), 120n, 123n];
    expect(superSmartExitTrend(closes, true, current)).toBe(false);
    expect(superSmartExitTrend(closes, true, 'smart-v18')).toBe(true);
  });
});

describe('Smart v20 cash reserve and fee-dependent sales', () => {
  const current = 'smart-v20';
  it('keeps 87.10% after the fee, including the final unit, without migrating older reviews', () => {
    const limit = (budget.peak * 1290n) / 10000n - exact;
    expect(usesFineGrid(current)).toBe(true);
    expect(quoteTermKeys(current).slice(0, 2)).toEqual([
      'bots.studio.smartTwentySales',
      'bots.studio.smartTwentyTarget',
    ]);
    expect(saleImpactLimit(current, 400n)).toBe(500n);
    expect(resilientOrder(base, cap, exact * 2n, budget, regime, true, current, exact)).toBe((475n * base) / 800n);
    expect(frontierQuoteFits(limit, exact, exact, budget, regime, 100n, current)).toBe(true);
    expect(frontierQuoteFits(limit + 1n, exact, exact, budget, regime, 100n, current)).toBe(false);
    expect(frontierQuoteFits(limit + 1n, exact, exact, budget, regime, 100n, 'smart-v19')).toBe(true);
  });

  it('uses the last 48 positive completed prices and requires strictly more than 5% upside', () => {
    const prices = Array<bigint>(48).fill(250n);
    prices[0] = 210n;
    prices[1] = 315n;
    prices[47] = 300n;
    expect(hasReboundRoom(prices)).toBe(false);
    prices[47]--;
    expect(hasReboundRoom(prices)).toBe(true);
    expect(hasReboundRoom(prices.slice(1))).toBe(false);
    expect(hasReboundRoom([...prices, 299n])).toBe(false);
    expect(hasReboundRoom([0n, ...prices])).toBe(true);
    prices[1]--;
    expect(hasReboundRoom(prices)).toBe(false);
    prices[1] = 0n;
    expect(hasReboundRoom(prices)).toBe(false);
  });

  it('only extends whole opening sales for a limited time, with both fees in the target', () => {
    const minimum = (
      fees: bigint,
      age = 6,
      left = 240,
      room = true,
      steady = false,
      version: 'smart-v19' | 'smart-v20' = current
    ) =>
      minimumExitOutput(
        10000n,
        800n,
        fees - 800n,
        version,
        left * hour,
        age * hour,
        true,
        0n,
        steady,
        undefined,
        false,
        room
      );
    expect(minimum(1600n)).toBe(14800n);
    expect(minimum(1800n)).toBe(15400n);
    expect(minimum(1599n)).not.toBe(14797n);
    expect(minimum(1801n)).not.toBe(15403n);
    expect(minimum(1700n, 23)).toBe(15100n);
    expect(minimum(1700n, 24)).not.toBe(15100n);
    expect(minimum(1700n, 5)).not.toBe(15100n);
    expect(minimum(1700n, 8, 239)).not.toBe(15100n);
    expect(minimum(1700n, 9, 240, false)).toBe(11950n);
    expect(minimum(1700n, 9, 240, true, true)).toBe(11950n);
    expect(minimum(1700n, 9, 240, true, false, 'smart-v19')).toBe(11950n);
  });

  it('narrows the repeat premium only on a steady, funded recovery before the second day', () => {
    const sale = (gain: bigint, age = 12, left = 73, fees = 200n, steady = true) =>
      minimumExitOutput(1200n, 100n, fees - 100n, current, left * hour, age * hour, false, gain, steady);
    expect(sale(400n)).toBe(1460n);
    expect(sale(599n, 23)).toBe(1460n);
    expect(sale(399n)).not.toBe(1460n);
    expect(sale(600n)).not.toBe(1460n);
    expect(sale(400n, 11)).not.toBe(1460n);
    expect(sale(400n, 24)).not.toBe(1460n);
    expect(sale(400n, 12, 72)).not.toBe(1460n);
    expect(sale(400n, 12, 73, 199n)).not.toBe(1459n);
    expect(sale(400n, 12, 73, 200n, false)).not.toBe(1460n);
  });
});

describe('Smart v21 sizing and whole sale premiums', () => {
  const current = 'smart-v21';
  it('refines only the ordinary grid and checks the final affordable base unit at 87.2%', () => {
    expect(quoteTermKeys(current).slice(0, 2)).toEqual([
      'bots.studio.smartTwentySales',
      'bots.studio.smartTwentyOneTarget',
    ]);
    expect(saleImpactLimit(current, 400n)).toBe(500n);
    expect(orderSteps(current)).toBe(1600n);
    expect(orderSteps('smart-v20')).toBe(800n);
    for (const opening of [true, false]) {
      expect(searchSteps(current, opening, 1599n)).toBe(1600n);
      expect(searchSteps(current, opening, 1600n)).toBe(opening ? 160n : 80n);
    }
    expect(searchSteps(current, true, 100n, true)).toBe(160n);
    const step = base / 1600n;
    const chosen = resilientOrder(base, cap, 2n * exact, budget, regime, true, current, exact);
    expect(chosen).toBe(943n * step);
    expect(resilientPrincipal(chosen, base, 2n * exact, current)).toBe(true);
    expect(resilientPrincipal(chosen, base, 2n * exact, 'smart-v20')).toBe(false);
    expect(resilientPrincipal(chosen + 1n, base, 2n * exact, current)).toBe(false);
    const limit = (budget.peak * 1280n) / 10000n - exact;
    expect(frontierQuoteFits(limit, exact, exact, budget, regime, 100n, current)).toBe(true);
    expect(frontierQuoteFits(limit + 1n, exact, exact, budget, regime, 100n, current)).toBe(false);
    expect(frontierQuoteFits(limit + 1n, exact, exact, budget, regime, 100n, 'smart-v20')).toBe(true);
    expect(frontierQuoteFits(chosen + step, exact, exact, budget, regime, 100n, current)).toBe(false);
  });
  it('requires a full day of valid prices with a range of at least half the low', () => {
    const prices = Array<bigint>(24).fill(price);
    prices[0] = (3n * price) / 2n;
    expect(hasWideDay(prices)).toBe(true);
    expect(hasWideDay(prices.slice(0, 23))).toBe(false);
    expect(hasWideDay([...prices, price])).toBe(false);
    expect(hasWideDay([0n, ...prices])).toBe(true);
    prices[0]--;
    expect(hasWideDay(prices)).toBe(false);
    prices[0] = 0n;
    expect(hasWideDay(prices)).toBe(false);
  });
  it('charges both asymmetric fees and limits the larger premium to an early whole opening in a wide market', () => {
    const quote = (
      age = 6,
      left = 72,
      fees = 180n,
      wide = true,
      first = true,
      policy: 'smart-v21' | 'smart-v20' = current
    ) =>
      minimumExitOutput(
        1000n,
        84n,
        fees - 84n,
        policy,
        left * hour,
        age * hour,
        first,
        0n,
        false,
        undefined,
        false,
        false,
        wide
      );
    expect(quote()).toBe(1720n);
    expect(quote(17, 120, 185n)).toBe(1740n);
    expect(quote(6, 72, 190n)).toBe(1760n);
    expect(quote(6, 72, 191n)).toBe(1541n);
    expect(quote(5)).not.toBe(1720n);
    expect(quote(18)).not.toBe(1720n);
    expect(quote(6, 71)).not.toBe(1720n);
    expect(quote(6, 72, 179n)).not.toBe(1716n);
    expect(quote(6, 72, 180n, false)).toBe(1530n);
    expect(quote(6, 72, 180n, true, false)).not.toBe(1720n);
    expect(quote(6, 72, 180n, true, true, 'smart-v20')).toBe(1530n);
  });
  it('extends a steady whole sale only with enough time, leaving the split and expiry paths untouched', () => {
    const sale = (age: number, left = 96, wide?: boolean, steady = true, policy: 'smart-v21' | 'smart-v20' = current) =>
      minimumExitOutput(
        1000n,
        85n,
        85n,
        policy,
        left * hour,
        age * hour,
        true,
        0n,
        steady,
        undefined,
        false,
        false,
        wide
      );
    expect(sale(36, 96, false)).toBe(1270n);
    expect(sale(95, 96, false)).toBe(1270n);
    expect(sale(96, 96, false)).not.toBe(1270n);
    expect(sale(36, 95, false)).not.toBe(1270n);
    expect(sale(36, 96, false, false)).not.toBe(1270n);
    expect(sale(36, 96)).toBe(sale(36, 96, false, true, 'smart-v20'));
    expect(sale(36, 2, false)).toBe(sale(36, 2, false, true, 'smart-v20'));
  });
});

describe('Smart v22 reserve for delayed execution', () => {
  const policy = 'smart-v22';
  const step = base / 25600n;
  const pending = (delayBps: bigint) => ({ ...regime, delayBps });
  const entry = (delay: bigint, opening = true) =>
    resilientOrder(base, cap, 2n * exact, budget, pending(delay), opening, policy, exact);

  it('restores precise positions without changing the thin and volatile searches or earlier grants', () => {
    expect(quoteTermKeys(policy).slice(0, 2)).toEqual([
      'bots.studio.smartTwentyTwoSales',
      'bots.studio.smartTwentyTwoTarget',
    ]);
    expect(saleImpactLimit(policy, 400n)).toBe(500n);
    expect(orderSteps(policy)).toBe(25600n);
    expect(searchSteps(policy, true, 1599n)).toBe(25600n);
    expect(searchSteps(policy, true, 1599n, true)).toBe(160n);
    expect(searchSteps(policy, true, 1600n)).toBe(160n);
    expect(searchSteps(policy, false, 1600n)).toBe(80n);
    expect(entry(250n)).toBe(1179921875000000000n);
    expect(resilientPrincipal(entry(250n), base, 2n * exact, policy)).toBe(true);
    expect(resilientPrincipal(entry(250n), base, 2n * exact, 'smart-v21')).toBe(false);
    expect(resilientPrincipal(entry(250n) + 1n, base, 2n * exact, policy)).toBe(false);
  });

  it.each([
    [0n, 0n],
    [250n, 0n],
    [251n, 2n],
    [350n, 200n],
    [499n, 498n],
    [500n, 500n],
    [900n, 500n],
  ])('sets aside %s bp of delay according to the opening rule and rechecks the exact quote', (delay, buffer) => {
    const last = (budget.peak * 1280n - exact * 10000n) / (10000n + buffer);
    const fits = (amount: bigint, opening = true, version = policy) =>
      frontierQuoteFits(amount, exact, exact, budget, pending(delay), 100n, version, opening);
    expect(entry(delay)).toBe((last / step) * step);
    expect(fits(last)).toBe(true);
    expect(fits(last + 1n)).toBe(false);
    expect(fits(entry(0n), false)).toBe(true);
    expect(fits(entry(0n), true, 'smart-v21')).toBe(true);
    expect(entry(delay, false)).toBe(entry(0n));
  });
});
