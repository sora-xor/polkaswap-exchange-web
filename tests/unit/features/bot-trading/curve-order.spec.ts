// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { curveExpansionFits, type GuardedBudget } from '@/features/bot-trading/guarded-order';
import { replayQuantCandidate, type QuantMarket } from '@/features/bot-trading/quant-loop';
import { studioCandidate, defaultStudioState } from '@/features/bot-trading/quant-studio';
import {
  acceptsRecoveryBid,
  minimumExitOutput,
  openingLimit,
  quoteReference,
  smartEntryQuote,
  superSmartExpandedOrder,
  superSmartOrder,
  usesGuardedRules,
} from '@/features/bot-trading/quote-target';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import fees from '../../../fixtures/bot-trading/mainnetFees20260914.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const X = 10n ** 18n;
const B = 2n * X;
const M = 3n * X;
const F = X / 10n;
const HOUR = 3600000;
const curve = 'super-smart-curve';
const guarded = 'super-smart-guarded';
const candidate = { ...studioCandidate(defaultStudioState('super-smart-flex')), quotePolicy: curve } as const;
const budget: GuardedBudget = { cash: 10n * X, peak: 10n * X, impactBps: 300n, limitBps: 500n, costBps: 220n };
const costs = { networkFeeXor: fees.networkFeeXor, swapFeePercent: '0.6', slippagePercent: '0.5' };
const { older, recent, latest } = comparisonPanels(true);

describe('Curve principal, recovery and settlement', () => {
  it('preserves historical policies and binds openings to both fees and the maximum', () => {
    expect(usesGuardedRules(candidate.quotePolicy)).toBe(true);
    expect(usesGuardedRules(guarded)).toBe(true);
    expect(usesGuardedRules(curve)).toBe(true);
    expect(usesGuardedRules('super-smart-pulse')).toBe(false);
    const cap = (B * 12n) / 100n;
    expect(openingLimit(M, cap, curve)).toBe((235n * X) / 100n);
    expect(openingLimit(M, cap, guarded)).toBe((23n * X) / 10n);
    expect(openingLimit(M, cap + 1n, curve)).toBe(B);
    expect(openingLimit(M + 1n, 0n, curve)).toBe(B + 1n);
  });

  it('releases gains smoothly around half the base and never spends the fee reserve', () => {
    const increase = (gain: bigint) => superSmartExpandedOrder(M, gain, curve, 2n * F) - B;
    expect(increase(-1n)).toBe(0n);
    expect(increase(X / 2n)).toBe(0n); // The full 25% expiry allowance still has to fit.
    expect(increase(6n * F)).toBe((36n * X) / 100n);
    expect(increase(X - 1n)).toBe((5n * X) / 8n - 1n);
    expect(increase(X)).toBe((5n * X) / 8n);
    expect(increase(X + 1n)).toBe((5n * X) / 8n + 1n);
    expect(increase(12n * F)).toBe(8n * F);
    expect(increase(B)).toBe(8n * F + B / 12n);
    expect(increase(3n * X)).toBe(X);
    expect(superSmartExpandedOrder(M, X, guarded, 2n * F)).toBe(B + (2n * X) / 3n);
  });

  it('charges the reverse XYK curve and both fees to the last codec unit before expanding', () => {
    const payout = (M * 9780n * 9700n) / (10000n * 10300n);
    const limit = (45n * X) / 100n - M + payout;
    expect(curveExpansionFits(M, M, limit, budget)).toBe(true);
    expect(curveExpansionFits(M, M, limit + 1n, budget)).toBe(false);
    expect(curveExpansionFits(M + 1n, M, 0n, budget)).toBe(false);
    expect(curveExpansionFits(M, M, -1n, budget)).toBe(false);
    for (const change of [{ impactBps: 0n }, { impactBps: 10000n }, { costBps: -1n }, { costBps: 10000n }]) {
      expect(curveExpansionFits(M, M, 0n, { ...budget, ...change })).toBe(false);
    }
    const ref = quoteReference(Array<bigint>(168).fill(X * X), candidate.rules, curve);
    ref.budget = budget;
    expect(superSmartOrder(M, ref, 3n * X, 2n * F)).toBe(M);
    ref.budget = { ...budget, impactBps: 400n };
    expect(superSmartOrder(M, ref, 3n * X, 2n * F)).toBe(B);
    ref.budget.peak = 11n * X;
    expect(superSmartOrder(M, ref, 3n * X, 2n * F)).toBe(0n);
  });

  it('retains the original price support and peak constraints for costlier repeats', () => {
    const prices = [...Array<bigint>(167).fill(12n * X * X), 10n * X * X];
    const fees = X / 4n;
    const ref = quoteReference(prices, candidate.rules, curve);
    ref.budget = { ...budget, impactBps: 400n };
    expect(curveExpansionFits(M, M, fees, ref.budget)).toBe(false);
    expect(superSmartOrder(M, ref, 3n * X, fees)).toBe(M);
    ref.smart!.support!.sustained.day--;
    expect(superSmartOrder(M, ref, 3n * X, fees)).toBe(B);
    ref.budget.peak = 11n * X;
    expect(superSmartOrder(M, ref, 3n * X, fees)).toBe(0n);
  });

  it('checks both the 122-hour recovery boundary and exact cost coverage on a conflicting bounce', () => {
    const ref = quoteReference(Array<bigint>(168).fill(X * X), candidate.rules, curve, true);
    const accept = (hours: number, output: bigint) => acceptsRecoveryBid(ref, hours * HOUR, 18, B, F, F, output);
    expect(accept(122, 26n * F)).toBe(false);
    expect(accept(123, 26n * F)).toBe(true);
    ref.regime!.trendBps = 1n;
    ref.smart!.support!.sustained.recovered = false;
    expect(accept(126, B + 2n * F - 1n)).toBe(false);
    expect(accept(126, B + 2n * F)).toBe(true);
    expect(accept(127, B + 2n * F - 1n)).toBe(true);
  });

  it('reserves the quiet base bid for six days of runway and at most a 1% tail', () => {
    const prices = Array<bigint>(168).fill(X * X);
    prices[0] = (101n * X * X) / 100n;
    const ref = quoteReference(prices, candidate.rules, curve, true);
    ref.budget = budget;
    const bid = (hours: number) => smartEntryQuote(ref, hours * HOUR, 18, B, F, F, undefined, undefined, M);
    ref.regime!.tailBps = 100n;
    const early = bid(145);
    expect(early.minimum).toBe(((B + 2n * F) * 100n - 6n * B + 100n) / 101n);
    expect(bid(144).recovery).toBeGreaterThan(early.recovery);
    ref.regime!.tailBps++;
    expect(bid(145).recovery).toBeGreaterThan(early.recovery);
  });

  it('offers 3% net on a costlier base repeat only after 48 hours with sufficient prior gains and time at entry', () => {
    const fee = X / 8n;
    const sale = (left: number, age: number, gain = X) =>
      minimumExitOutput(B, fee, fee, curve, left * HOUR, age * HOUR, false, gain, false, M);
    expect(sale(73, 48)).toBe((231n * X) / 100n);
    expect(sale(72, 48)).toBe((249n * X) / 100n);
    expect(sale(74, 47)).toBe((249n * X) / 100n);
    expect(sale(73, 48, X - 1n)).toBe((249n * X) / 100n);
    expect(sale(12, 109)).toBe(B + 2n * fee);
  });
});

describe('Curve versus the Guarded paper control', () => {
  it.each([
    ['May', older, Date.UTC(2026, 4, 20, 9), 7n, '-0.348811388186691123', '0.051907670207742833'],
    ['November', recent, Date.UTC(2026, 10, 11, 14), 4n, '-0.138132219716624229', undefined],
  ] as const)(
    'accounts for the %s weekly loss without deferring the sale',
    (_month, market: QuantMarket, start, impactLimit, loss, net) => {
      const from = market.timestamps.indexOf(start);
      expect(from).toBeGreaterThan(0);
      const run = (quotePolicy: typeof guarded | typeof curve) =>
        replayQuantCandidate(market, { ...candidate, quotePolicy }, from, from + 168, costs, undefined, {
          impactLimit,
        });
      const previous = run(guarded);
      const now = run(curve);
      expect(previous.fills.at(-1)?.roundTripNetXor).toBe(loss);
      expect(now.fills.at(-1)?.roundTripNetXor).toBe(net);
      expect(now.trades).toBe(net ? 2 : 0);
      expect(now.xorBalance).toBeUndefined();
      if (net) expect(now.fills[0].timestamp).toBeLessThan(previous.fills[0].timestamp);
    }
  );

  it('adds one profitable round trip in the higher-cost fortnight without increasing the worst decline', () => {
    const fee = '0.125025765737134158';
    const end = latest.timestamps.length;
    const run = (quotePolicy: typeof guarded | typeof curve) =>
      replayQuantCandidate(latest, { ...candidate, quotePolicy }, end - 336, end, {
        ...costs,
        networkFeeXor: fee,
        sellNetworkFeeXor: fee,
        slippagePercent: '1',
      });
    const old = run(guarded);
    const current = run(curve);
    expect(old.trades).toBe(4);
    expect(old.equity.at(-1)?.value).toBe('11.418559341763077199');
    expect(current.trades).toBe(6);
    expect(current.equity.at(-1)?.value).toBe('11.498525641489355175');
    expect(current.xorBalance).toBeUndefined();
    expect(current.drawdownPercent).toBe('4.15');
    expect(current.drawdownPercent).toBe(old.drawdownPercent);
    expect(
      current.fills
        .filter((f) => f.side === 'sell')
        .every((f) => f.roundTripNetXor && !f.roundTripNetXor.startsWith('-'))
    ).toBe(true);
  });
});
