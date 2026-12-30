// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { fitsCrowdedExit } from '@/features/bot-trading/crowd-risk';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import { impactBps } from '@/features/bot-trading/guarded-order';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  minimumExitOutput,
  quoteReference,
  smartPartialMinimum,
  smartRepeatReference,
  stagedSaleMinimum,
} from '@/features/bot-trading/quote-target';
import { resilientBid, resilientOrder, resilientPrincipal, retainsCash } from '@/features/bot-trading/resilient-order';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const xor = 10n ** 18n;
const base = 2n * xor,
  maximum = 3n * xor,
  fee = xor / 10n,
  hour = 3_600_000;
const budget = { cash: 10n * xor, peak: 10n * xor, impactBps: 260n, costBps: 221n, limitBps: 400n };
const regime = { tailBps: 100n, trendBps: 0n, delayBps: 30n };
const order = (165n * xor) / 100n;

describe('Smart v12 sizing', () => {
  it('takes the largest admissible step and rechecks cash down to the last base unit', () => {
    const size = (cash: bigint) => resilientOrder(base, maximum, 2n * fee, { ...budget, cash }, regime, true);
    expect(size(budget.cash)).toBe(order);
    expect(size(budget.cash - 1n)).toBe(order - base / 80n);
    expect(retainsCash(order, fee, budget)).toBe(true);
    expect(retainsCash(order, fee + 1n, budget)).toBe(false);
    expect(retainsCash(order, fee)).toBe(false);
    expect(size(budget.cash + 1n)).toBe(0n);
    expect(size(9n * xor)).toBe(0n);
    expect(resilientOrder(base, maximum, 2n * fee, budget, undefined, false)).toBe(0n);
  });

  it('matches exhaustive selection for both exit plans, variable fees and a drawdown', () => {
    for (const opening of [true, false])
      for (const i of [10n, 260n, 350n, 400n, 500n, 10000n])
        for (const fees of [0n, fee * 2n + 1n, fee * 3n])
          for (const peak of [10n * xor, 10n * xor + fee, 11n * xor]) {
            const situation = { ...budget, impactBps: i, peak };
            let best = 0n;
            for (let j = 40n; j <= 80n; j++) {
              const size = (base * j) / 80n;
              const impact = impactBps(size * i, maximum * (10000n - i) + size * i);
              if (
                100n * fees <= 15n * size &&
                retainsCash(size, fees / 2n, situation) &&
                fitsCrowdedExit(size, fees / 2n, (fees + 1n) / 2n, situation, regime, impact, opening)
              )
                best = size;
            }
            expect(resilientOrder(base, maximum, fees, situation, regime, opening)).toBe(best);
          }
  });

  it.each([
    { amount: '1.5', network: '0.01', depth: 60n, sparse: false },
    { amount: '3', network: '0.1', depth: 75n, sparse: true },
  ])(
    'skips impossible recovery rates and fee-negative rebounds (sparse=$sparse)',
    ({ amount, network, depth, sparse }) => {
      const { older } = comparisonPanels('smart-ten-forward');
      const p = 10n ** 36n;
      const closeUnits = Array.from({ length: 503 }, (_, i) =>
        sparse ? (i < 96 || i >= 168 ? (118n * p) / 100n : p) : i % 4 < 2 ? p : p / 1000n
      );
      const tokenReserves = closeUnits.map((y) => (depth * xor * p) / y);
      const market = {
        ...older,
        closeUnits: tokenReserves.map((reserve) => (depth * xor * p) / reserve),
        timestamps: older.timestamps.slice(0, 503),
        xorReserves: closeUnits.map(() => depth * xor),
        tokenReserves,
      };
      const candidate = {
        ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)),
        quotePolicy: 'smart-v12' as const,
        amount,
      };
      const costs = {
        networkFeeXor: network,
        sellNetworkFeeXor: network,
        swapFeePercent: '0.6',
        sellSwapFeePercent: '0.6',
        slippagePercent: '0.5',
      };
      expect(
        replayQuantCandidate(market, candidate, 167, 503, costs, undefined, {
          impactLimit: 4n,
          production: { grantHours: 336, quoteMinute: 0 },
        }).trades
      ).toBe(0);
    }
  );

  it('restores the exact grid for odd base units without relaxing the fee ceiling', () => {
    for (const value of [base, base + 17n]) {
      for (let j = 40n; j <= 80n; j++) {
        const size = (value * j) / 80n;
        expect(resilientPrincipal(size, value)).toBe(true);
        expect(resilientPrincipal(size + 1n, value)).toBe(false);
        expect(resilientPrincipal(size - 1n, value)).toBe(false);
      }
    }
    expect(resilientPrincipal(base, base, 3n * fee)).toBe(true);
    expect(resilientPrincipal(base, base, 3n * fee + 1n)).toBe(false);
    expect(resilientPrincipal(base, base, -1n)).toBe(false);
  });

  it('shortens only the expensive opening target between hours six and eighteen', () => {
    const amount = (65n * base) / 80n;
    const target = (age: number, policy: 'smart-v12' | 'smart-v11', first = true, cost = fee) =>
      minimumExitOutput(amount, cost, cost, policy, 200 * hour, age, first, 0n, false, maximum);
    expect(target(6 * hour, 'smart-v12')).toBe((189n * xor) / 100n);
    expect(target(18 * hour - 1, 'smart-v12')).toBe((189n * xor) / 100n);
    for (const age of [6 * hour - 1, 18 * hour]) expect(target(age, 'smart-v12')).toBe(target(age, 'smart-v11'));
    expect(target(6 * hour, 'smart-v11')).toBeGreaterThan(target(6 * hour, 'smart-v12'));
    expect(target(6 * hour, 'smart-v12', false)).toBe(target(6 * hour, 'smart-v11', false));
    const exact = (6n * amount) / 100n;
    expect(target(6 * hour, 'smart-v12', true, exact)).toBe(target(6 * hour, 'smart-v11', true, exact));
  });
});

describe('Smart v12 purchase quote', () => {
  const p = 10n ** 36n;
  const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;
  const sample = () => ({
    ...quoteReference(new Array<bigint>(168).fill(p), rules, 'smart-v12', true),
    budget,
    regime: { ...regime },
  });
  const bid = (reference: ReturnType<typeof sample>, hours = 200, signal = 0n, gain?: bigint) =>
    resilientBid(
      reference,
      hours * hour,
      18,
      order,
      base,
      maximum,
      2n * fee,
      { minimum: signal, recovery: signal },
      gain
    );
  const required = (price: bigint, shock: bigint) => {
    const impact = impactBps(order * 260n, maximum * 9740n + order * 260n);
    const divisor = price * (10000n - impact - 111n - shock);
    return ((order + 2n * fee) * 10000n * p + divisor - 1n) / divisor;
  };

  it('rounds up on the pool curve and requires an observed level that covers the full fixed fees', () => {
    const ref = sample();
    ref.momentum!.recovery!.high = (19n * p) / 10n;
    const scaled =
      (((13n * xor) / 10n) * order * (maximum * 9740n + base * 260n) - 1n) / (base * (maximum * 9740n + order * 260n)) +
      1n;
    expect(bid(ref, 200, (13n * xor) / 10n)).toEqual({ minimum: scaled, recovery: scaled });
    expect(bid(ref, 200, 4n * xor).minimum).toBe(required(p, 30n));
    expect(bid(ref, 96, 4n * xor).minimum).toBeGreaterThan(required(p, 30n));
    expect(() => bid(ref, 0, xor)).toThrow('bots.errors.quote');
    expect(() => bid({ ...ref, budget: { ...budget, impactBps: 0n } })).toThrow('bots.errors.quote');
  });

  it('keeps the current downside tail on a funded repeat using earlier prices', () => {
    const past = Array.from(
      { length: 168 },
      (_, j) => ((j < 138 ? (p * 111n) / 100n : p) * (j % 2 === 0 ? 1001n : 1000n)) / 1000n
    );
    for (const j of [127, 132, 136]) past[j] = p;
    const current = past.slice(1).concat((86n * p) / 100n);
    const risk = { ...budget, cash: 11n * xor, peak: 11n * xor, impactBps: 258n, costBps: 220n };
    for (const policy of ['smart-v11', 'smart-v12'] as const) {
      const prior = quoteReference(past, rules, policy, false);
      const now = { ...quoteReference(current, rules, policy, false), budget: risk };
      const repeat = smartRepeatReference(now, p, xor, maximum, () => prior);
      expect(repeat.smart?.support?.close).toBe(p);
      expect(repeat.budget).toEqual(risk);
      expect(repeat.regime?.tailBps).toBe(policy === 'smart-v11' ? 797n : 1079n);
    }
  });

  it('discounts an isolated peak and uses the lower sustained day close late in the grant', () => {
    const ref = sample();
    const support = ref.smart!.support!;
    support.events = { falling: false, median: p, quartile: p };
    const recovery = ref.momentum!.recovery!;
    recovery.high = (p * 12n) / 10n;
    expect(bid(ref).minimum).toBe(required(recovery.high, 221n));
    recovery.high += 1n;
    expect(bid(ref)).toEqual({ minimum: required(p, 30n), recovery: required(p, 30n) });
    support.sustained.day = (9n * p) / 10n;
    expect(bid(ref, 120).minimum).toBe(required(support.sustained.day, 0n));
    expect(bid(ref, 121).minimum).toBe(required(p, 30n));
  });

  it('charges excess downside in a falling market and keeps this protection in week two', () => {
    const ref = sample();
    const support = ref.smart!.support!;
    support.events = { falling: true, median: p, quartile: p };
    support.close = p - 1n;
    ref.regime.tailBps = 1000n;
    const high = (11n * p) / 10n;
    ref.momentum!.recovery!.high = high;
    expect(bid(ref).minimum).toBe(required(p, 500n));
    expect(bid(ref, 169, 0n, order / 4n).minimum).toBe(required(high, 892n));
    expect(bid(ref, 168, 0n, order / 4n).minimum).toBe(required(p, 500n));
    support.events.quartile = 0n;
    expect(() => bid(ref)).toThrow('bots.errors.quote');
  });
});

describe('Smart v12 partial sales', () => {
  it('covers the prorated opening cost and the entire sale fee from hour one', () => {
    const minimum = (age: number, policy: 'smart-v12' | 'smart-v11', whole = 21n * fee) =>
      smartPartialMinimum(whole, order, maximum, fee, fee, 2n, 5n, age, policy);
    expect(minimum(hour - 1, 'smart-v12')).toBe(9n * fee);
    expect(minimum(hour, 'smart-v11')).toBe(9n * fee);
    expect(minimum(hour, 'smart-v12')).toBe(8n * fee);
    expect(minimum(hour, 'smart-v12', 16n * fee)).toBe(7n * fee);
    const delayed = (77n * base) / 80n;
    const exception = (policy: 'smart-v12' | 'smart-v11') =>
      smartPartialMinimum(24n * fee, delayed, maximum, fee, fee, 2n, 5n, 24 * hour, policy);
    expect(exception('smart-v12')).toBe(exception('smart-v11'));
  });

  it('counts only the net proceeds already received and rounds up the cumulative cost', () => {
    const next = (policy: 'smart-v12' | 'smart-v11', whole = 120n) =>
      stagedSaleMinimum(whole, 6n, 3n, 10n, 45n, 101n, policy);
    expect(next('smart-v12')).toBe(26n);
    expect(next('smart-v11')).toBe(39n);
    expect(next('smart-v12', 90n)).toBe(18n);
    expect(stagedSaleMinimum(120n, 10n, 10n, 10n, 0n, 101n, 'smart-v12')).toBe(120n);
    expect(stagedSaleMinimum(120n, 3n, 3n, 10n, 71n, 101n, 'smart-v12')).toBe(30n);
  });
});
