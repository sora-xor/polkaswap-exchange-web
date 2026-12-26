// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { requiredSmartCloses } from '@/features/bot-trading/engine';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  minimumExitOutput,
  quoteReference,
  quoteTermKeys,
  smartRepeatReference,
  stagedSaleFees,
  stagedSaleInput,
  superSmartOrder,
} from '@/features/bot-trading/quote-target';
import { canSplitSale, liquidationFeeReserve, validStagedHolding } from '@/features/bot-trading/liquidation';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import timing from '../../../fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import { smartExecutionBot } from './smart-execution-fixtures';

vi.unmock('@/lib/substrate/sdk/assets/consts');
const hour = 3600000;
const X = 10n ** 18n;
const maximum = 3n * X;
const base = 2n * X;
const fee = BigInt(timing.fees.networkFeeCodec);
const candidate = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v5' as const };
const budget = { cash: 10n * X, peak: 10n * X, limitBps: 400n, impactBps: 267n, costBps: 221n };

/** Flat trailing windows isolate the exact one-hour move from trend and crash tests. */
function flat(close: bigint, policy: 'smart-v4' | 'smart-v5' = 'smart-v5') {
  const r = quoteReference(Array<bigint>(168).fill(close), candidate.rules, policy, false);
  return { ...r, budget: { ...budget } };
}

describe('Smart timing and depth', () => {
  it('only requires the additional closed hour when considering a repeat after a full sale', () => {
    expect(candidate.quotePolicy).toBe('smart-v5');
    expect(quoteTermKeys(candidate.quotePolicy).slice(0, 2)).toEqual([
      'bots.studio.smartLiquidTarget',
      'bots.studio.smartTimingTarget',
    ]);
    expect(quoteTermKeys('smart-v4')).not.toContain('bots.studio.smartTimingTarget');
    const bot = smartExecutionBot(timing.close.timestamp);
    bot.strategy.quotePolicy = 'smart-v5';
    expect(requiredSmartCloses(bot)).toBe(168);
    bot.portfolio.trades = 2;
    expect(requiredSmartCloses(bot)).toBe(169);
    bot.portfolio.holdings[bot.assetOut.address] = '1';
    expect(requiredSmartCloses(bot)).toBe(168);
    bot.portfolio.holdings[bot.assetOut.address] = '0';
    bot.strategy.quotePolicy = 'smart-v4';
    expect(requiredSmartCloses(bot)).toBe(168);
  });

  it('uses only a funded material dip, keeps current cash and carries the larger delay in either direction', () => {
    const before = flat(10000n);
    const now = flat(9779n);
    before.budget.cash = 99n * X;
    before.regime!.delayBps = 50n;
    now.regime!.delayBps = 100n;
    const previous = vi.fn(() => before);
    const ref = smartRepeatReference(now, 10000n, X, maximum, previous);
    expect(ref.smart).toBe(before.smart);
    expect(ref.budget).toBe(now.budget);
    expect(ref.regime!.delayBps).toBe(100n);
    expect(before.regime!.delayBps).toBe(50n);
    now.regime!.delayBps = 1n;
    expect(smartRepeatReference(now, 10000n, X, maximum, previous).regime!.delayBps).toBe(50n);
    previous.mockClear();
    for (const r of [
      flat(9780n),
      flat(8500n),
      flat(10001n),
      flat(9779n, 'smart-v4'),
      { ...now, budget: { ...budget, impactBps: 301n } },
      { ...now, regime: { ...now.regime!, tailBps: 1500n } },
      { ...now, momentum: { ...now.momentum!, blocked: true } },
    ]) {
      expect(smartRepeatReference(r, 10000n, X, maximum, previous)).toBe(r);
    }
    expect(smartRepeatReference(now, 10000n, X - 1n, maximum, previous)).toBe(now);
    expect(previous).not.toHaveBeenCalled();
    expect(smartRepeatReference(now, 10000n, X, maximum, () => flat(9999n))).toBe(now);
    before.smart!.support!.sustained.crash = true;
    expect(smartRepeatReference(now, 10000n, X, maximum, previous)).toBe(now);
  });

  it('requires independent support, fee coverage and current liquidity before increasing a quiet opening', () => {
    const closes = comparisonPanels('smart-timing').latest.closeUnits.slice(-336 - 167, -335);
    const ref = { ...quoteReference(closes, candidate.rules, 'smart-v5', true), budget: { ...budget } };
    const cost = fee + BigInt(timing.fees.sellNetworkFeeCodec);
    expect(superSmartOrder(maximum, ref, undefined, cost)).toBe((23n * X) / 10n);
    expect(
      superSmartOrder(maximum, { ...ref, budget: { ...budget, impactBps: 301n } }, undefined, cost)
    ).toBeLessThanOrEqual(base);
    expect(superSmartOrder(maximum, ref, undefined, (cost * 5n) / 4n)).toBeLessThanOrEqual(base);
    ref.smart!.support!.events!.quartile = ref.smart!.support!.close;
    expect(superSmartOrder(maximum, ref, undefined, cost)).toBe(base);
  });

  it('declines an execution one DAI base unit above the sale cap even when its slippage minimum fits', () => {
    const market = comparisonPanels('smart-timing').latest;
    const to = market.timestamps.length;
    const from = to - 336;
    const at = from + 1;
    const opening = market.closeUnits[from];
    const cap = (10n * X ** 3n + opening - 1n) / opening;
    const x = market.xorReserves[at];
    const net = (23n * X * 994n) / 10000n;
    for (const quoted of [cap, cap + 1n]) {
      // Invert the XYK quote at the first execution only. The opening signal stays fixed.
      const t = (quoted * (x + net) + net - 1n) / net;
      expect((net * t) / (x + net)).toBe(quoted);
      expect((quoted * 995n) / 1000n).toBeLessThan(cap);
      const tokenReserves = market.tokenReserves.slice();
      const closeUnits = market.closeUnits.slice();
      tokenReserves[at] = t;
      closeUnits[at] = (x * X ** 2n) / t;
      const result = replayQuantCandidate(
        { ...market, tokenReserves, closeUnits },
        candidate,
        from,
        to,
        { ...timing.fees, slippagePercent: '0.5' },
        undefined,
        { impactLimit: 4n }
      );
      expect(result.fills.some((fill) => fill.timestamp === market.timestamps[at])).toBe(quoted === cap);
    }
  });

  it('counts both fees and rounds recovery floors up without changing earlier settlement or older approvals', () => {
    const floor = (age: number, left: number, gain = 0n, policy: 'smart-v4' | 'smart-v5' = 'smart-v5', trend = false) =>
      minimumExitOutput(base, fee, fee + 1n, policy, left * hour, age * hour, false, gain, trend, maximum) -
      base -
      fee * 2n -
      1n;
    expect(floor(11, 120)).toBe((base * 12n) / 100n);
    expect(floor(12, 120)).toBe((base * 9n) / 100n);
    expect(floor(12, 120, 0n, 'smart-v5', true)).toBe(base / 20n);
    expect(floor(12, 120, (base * 3n) / 10n)).toBe((base * 12n) / 100n);
    expect(floor(18, 150)).toBe(base / 40n);
    expect(floor(18, 151)).toBe((base * 9n) / 100n);
    expect(floor(18, 78)).toBe((base * 9n) / 100n);
    expect(floor(18, 120, base / 10n)).toBe((base * 9n) / 100n);
    expect(floor(18, 120, 0n, 'smart-v4')).toBe((base * 12n) / 100n);
    expect(floor(24, 120)).toBe((base * 3n) / 100n);
    expect(floor(18, 12)).toBe(0n);
    expect(floor(18, 1)).toBe(-base / 4n);
  });

  it('sizes the second sale only if the remaining integer balance fits the post-sale pool', () => {
    const part = (held: bigint, i: bigint) => stagedSaleInput('smart-v5', held, i, 1);
    expect(stagedSaleInput('smart-v4', 3000n, 1450n, 0)).toBe(0n);
    expect(stagedSaleInput('smart-v5', 3000n, 1450n, 0)).toBe(931n);
    expect(stagedSaleInput('smart-v5', 3000n, 1500n, 0)).toBe(0n);
    expect(part(3900n, 975n)).toBe(1900n);
    expect(part(3901n, 975n)).toBe(0n);
    expect(part(3900n, 976n)).toBe(0n);
    expect(stagedSaleInput('smart-v5', 2000n, 950n, 2)).toBe(0n);
    expect(stagedSaleFees('smart-v5', 3900n, 1900n)).toBe(3n);
    expect(stagedSaleFees('smart-v5', 3900n, 1900n, 1)).toBe(2n);
  });

  it('reconstructs two unequal sales and reserves a separate final fee without permitting a fourth sale', () => {
    const bot = smartExecutionBot(timing.close.timestamp);
    bot.strategy.quotePolicy = 'smart-v5';
    const p = bot.portfolio;
    const first = stagedSaleInput('smart-v5', 3000n, 1450n, 0);
    const rest = 3000n - first;
    Object.assign(p, {
      trades: 2,
      stressedExit: true,
      openLotDaiCodec: '3000',
      partialSaleInputCodec: String(first),
      partialSaleFullImpactPercent: '14.5',
    });
    p.holdings[bot.assetOut.address] = String(rest);
    expect(canSplitSale(bot)).toBe(true);
    const second = stagedSaleInput('smart-v5', rest, 970n, 1);
    expect(second).toBeGreaterThan(0n);
    expect(second).toBeLessThan(rest / 2n);
    expect(liquidationFeeReserve(bot, X, second)).toBe(2n * X);
    p.holdings[bot.assetOut.address] = String(rest - second);
    Object.assign(p, { trades: 3, secondSaleFullImpactPercent: '9.7' });
    expect(validStagedHolding(bot)).toBe(true);
    expect(canSplitSale(bot)).toBe(false);
    p.holdings[bot.assetOut.address] = String(rest - second + 1n);
    expect(validStagedHolding(bot)).toBe(false);
  });
});
