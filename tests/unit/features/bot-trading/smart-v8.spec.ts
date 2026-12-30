// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { impactBps } from '@/features/bot-trading/guarded-order';
import { prefixSums, replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  acceptsRecoveryBid,
  minimumExitOutput,
  quoteReference,
  quoteTermKeys,
  smartEntryQuote,
  smartPartialMinimum,
  superSmartOrder,
  validOpeningIncrease,
  validBudgetOpening,
  recoveredSmartDip,
} from '@/features/bot-trading/quote-target';
import { smartIntrahour } from '../../../../scripts/bots/smart-intrahour';
import earlier from '../../../fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import previous from '../../../fixtures/bot-trading/xorDaiSmartSix20261216.json';
import latestHour from '../../../fixtures/bot-trading/xorDaiSmartEight20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');
const { latest, older } = comparisonPanels('smart-eight');
const candidate = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v8' as const };
const fees = { ...latestHour.fees, slippagePercent: '0.5' };
const X = 10n ** 18n;
const maximum = 3n * X;
const base = 2n * X;
const order = (43n * X) / 20n;
const reduced = (77n * base) / 80n;
const hour = 3600000;
const fee = BigInt(fees.networkFeeCodec);
type Policy = 'smart-v7' | 'smart-v8';

/** Use only the 168 closes available at the signal and the contemporary reserve. */
function opening(i: number, policy: Policy) {
  const net = (maximum * 994n) / 1000n;
  return {
    ...quoteReference(latest.closeUnits.slice(i - 167, i + 1), candidate.rules, policy, true),
    budget: {
      cash: 10n * X,
      peak: 10n * X,
      costBps: 221n,
      limitBps: 400n,
      impactBps: impactBps(net, latest.xorReserves[i] + net),
    },
  };
}

/** Compare exactly the same subsequent reserves, cost assumptions and exit shock. */
function replay(quotePolicy: Policy, days: number, exitDepthPercent = 100n) {
  const n = latest.timestamps.length;
  return replayQuantCandidate(latest, { ...candidate, quotePolicy }, n - days * 24, n, fees, undefined, {
    impactLimit: 4n,
    exitDepthPercent,
    conservativeMarks: true,
  });
}

describe('Smart fee and recovery controls', () => {
  it('keeps new order sizes and disclosures separate from earlier sessions', () => {
    for (const key of ['bots.studio.smartEightTarget', 'bots.studio.smartEightOpeningTarget']) {
      expect(quoteTermKeys('smart-v8')).toContain(key);
      expect(quoteTermKeys('smart-v7')).not.toContain(key);
    }
    expect(validOpeningIncrease(order, maximum, 2n * fee, 'smart-v8')).toBe(true);
    expect(validOpeningIncrease(order + 1n, maximum, 2n * fee, 'smart-v8')).toBe(false);
    expect(validOpeningIncrease(order, maximum, 2n * fee, 'smart-v7')).toBe(false);
    expect(validOpeningIncrease((21n * X) / 10n, maximum, 2n * fee, 'smart-v8')).toBe(false);
    expect(validBudgetOpening(reduced, base, 2n * fee)).toBe(true);
    expect(validBudgetOpening(reduced, base)).toBe(true);
    expect(validBudgetOpening(reduced, base, (base * 12n) / 100n + 1n)).toBe(false);
    expect(validBudgetOpening(reduced + 1n, base, 2n * fee)).toBe(false);
    expect(validBudgetOpening((77n * 3n * X) / 80n, 3n * X, 2n * fee)).toBe(false);
  });

  it('uses two independent price distributions to require coverage at the proposed size', () => {
    const size = (ref: ReturnType<typeof opening>) => superSmartOrder(maximum, ref, undefined, 2n * fee);
    const r = opening(672, 'smart-v8');
    expect(size(opening(672, 'smart-v7'))).toBe(base);
    expect(size(r)).toBe((23n * X) / 10n);
    const close = r.smart!.support!.close;
    r.smart!.support!.events!.quartile = close;
    expect(size(r)).toBe(reduced);
    const stale = opening(672, 'smart-v8');
    stale.momentum!.recovery!.quartile = close;
    expect(size(stale)).toBe(reduced);
    expect(size(opening(873, 'smart-v8'))).toBe(0n);
    expect(size(opening(897, 'smart-v8'))).toBe(order);
  });

  it('rounds the normalized DAI requirement up and still checks the actual fee on late purchases', () => {
    const r = opening(918, 'smart-v8');
    const bid = (size: bigint) =>
      smartEntryQuote(r, 89 * hour, 18, size, fee, fee, undefined, { numerator: 5n, denominator: 1000n }, maximum);
    expect(superSmartOrder(maximum, r, undefined, fee * 2n)).toBe(reduced);
    const { impactBps: i } = r.budget;
    const reserve = maximum * (10000n - i);
    const upper = reduced * (reserve + base * i);
    const lower = base * (reserve + reduced * i);
    const adjusted = bid(reduced).minimum;
    expect(adjusted).toBe(7668638405148403814n);
    expect(adjusted * lower).toBeGreaterThanOrEqual(bid(base).minimum * upper);
    expect((adjusted - 1n) * lower).toBeLessThan(bid(base).minimum * upper);
    const offered = 7813897059493697860n;
    const ok = (network: bigint) =>
      acceptsRecoveryBid(r, 89 * hour, 18, reduced, network, network, offered, undefined, maximum);
    expect(ok(fee)).toBe(true);
    expect(ok((fee * 106n) / 100n)).toBe(false);
    r.budget.impactBps = 0n;
    expect(() => bid(reduced)).toThrow('bots.errors.quote');
  });

  it('does not upgrade an opening when a stale spike invalidates the recovery', () => {
    const r = opening(672, 'smart-v8');
    r.momentum!.recovery!.high = 2n * r.smart!.support!.close;
    expect(superSmartOrder(maximum, r, undefined, 2n * fee)).toBe(reduced);
  });

  it('keeps the full network costs on both sides of the reduced-order conversion', () => {
    const { recent } = comparisonPanels('smart-six');
    const scenario = (i: number, impactBps: bigint) => ({
      ...quoteReference(recent.closeUnits.slice(i - 167, i + 1), candidate.rules, 'smart-v8', true),
      budget: { cash: 10n * X, peak: 10n * X, limitBps: 500n, impactBps, costBps: 221n },
    });
    const bid = (ref: ReturnType<typeof scenario>, network: bigint) =>
      smartEntryQuote(
        ref,
        166 * hour,
        18,
        reduced,
        network,
        network,
        undefined,
        { numerator: 5n, denominator: 1000n },
        maximum
      );
    const defensive = scenario(731, 260n);
    const price = defensive.smart!.support!.sustained.second;
    const { minimum } = bid(defensive, fee);
    expect(minimum).toBe(7668795493515329537n);
    expect(minimum * price).toBeGreaterThanOrEqual((reduced + 2n * fee) * X * X);
    expect((minimum - 1n) * price).toBeLessThan((reduced + 2n * fee) * X * X);
    const late = scenario(325, 270n);
    const accepted = (amount: bigint) =>
      acceptsRecoveryBid(late, 125 * hour, 18, reduced, fee, fee, amount, undefined, maximum);
    expect(accepted(7118306666286604452n)).toBe(false);
    expect(accepted(7118306666286604453n)).toBe(true);
    expect(bid(scenario(297, 274n), (119n * X) / 1000n).minimum).toBeGreaterThanOrEqual(7245458175936320517n);
  });

  it('prices a short recovery with the current cost estimate and keeps the limited first sale on that opening', () => {
    const quote = smartEntryQuote(
      opening(897, 'smart-v8'),
      110 * hour,
      18,
      order,
      fee,
      fee,
      undefined,
      { numerator: 5n, denominator: 1000n },
      maximum
    );
    expect(quote.minimum).toBe(8641967500570846638n);
    const whole = minimumExitOutput(order, fee, fee, 'smart-v8', 109 * hour, hour, true, 0n, false, maximum);
    expect(whole).toBe(order + 2n * fee + order / 400n);
    const portion = smartPartialMinimum(whole, order, maximum, fee, fee, 1n, 2n, hour, 'smart-v8');
    expect(portion).toBe((order + fee + 1n) / 2n);
    expect(smartPartialMinimum(whole, order, maximum, fee, fee, 1n, 2n, hour, 'smart-v7')).toBeGreaterThan(portion);
  });

  it('requires a quiet reference band, an actual dip and a return to the band before the next fill', () => {
    const seq = Array<bigint>(24).fill(1000n);
    expect(recoveredSmartDip(seq)).toBe(false);
    seq[16] = 950n;
    expect(recoveredSmartDip(seq)).toBe(true);
    expect(recoveredSmartDip(seq.slice(1))).toBe(false);
    seq[23] = 995n;
    expect(recoveredSmartDip(seq)).toBe(true);
    seq[22] = 999n;
    expect(recoveredSmartDip(seq)).toBe(false);
    seq[22] = 1000n;
    seq[23] = 994n;
    expect(recoveredSmartDip(seq)).toBe(false);
    seq[23] = 1000n;
    seq[2] = 1051n;
    expect(recoveredSmartDip(seq)).toBe(false);
    seq[2] = 0n;
    expect(recoveredSmartDip(seq)).toBe(false);
    const sell = (age: number, flag = true, first = true) =>
      minimumExitOutput(reduced, fee, fee, 'smart-v8', 64 * hour, age, first, 0n, false, maximum, flag);
    expect(sell(6 * hour)).toBe(reduced + 2n * fee);
    expect(sell(6 * hour - 1)).toBeGreaterThan(sell(6 * hour));
    expect(sell(12 * hour)).toBeGreaterThan(sell(6 * hour));
    expect(sell(7 * hour, false)).toBeGreaterThan(sell(6 * hour));
    expect(sell(7 * hour, true, false)).toBeGreaterThan(sell(6 * hour));
  });

  it.each([1, 2] as const)('covers both network fees on the recovered historical dip at lag %i', (lagHours) => {
    const t = replayQuantCandidate(older, candidate, 3800, 3968, fees, undefined, { impactLimit: 5n, lagHours });
    expect(t.fills[0].input).toBe('1.925');
    expect(t.fills[1].roundTripNetXor).toBe('0.002789494651538125');
  });

  it('settles three cycles in the latest week, with a small increase in ordinary drawdown', () => {
    const t = replay('smart-v8', 7);
    expect(latest.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16, 4));
    expect([t.trades, t.drawdownPercent, t.equity.at(-1)?.value]).toEqual([6, '3.24', '10.106399767427128886']);
    expect(t.fills.filter((x) => x.side === 'sell').map((x) => x.roundTripNetXor)).toEqual([
      '0.009483362594987624',
      '0.012264018651617531',
      '0.084652386180523731',
    ]);
    const full = replay('smart-v8', 14);
    expect([full.trades, full.drawdownPercent, full.equity.at(-1)?.value]).toEqual([
      14,
      '3.56',
      '12.054006510577551031',
    ]);
    expect(replay('smart-v7', 14).trades).toBe(8);
    expect(replay('smart-v8', 14, 15n).drawdownPercent).toBe('16.93');
    expect(replay('smart-v8', 14, 14n).xorBalance).toBe('8.393398001193220663');
  });
});

/** Stress the fee quote independently of pool prices and slippage, one tenth of a percent per step. */
describe('Smart sensitivity to a different network fee at review', () => {
  // All delays use the same closes and fee grid. Each policy still replays its own ledger.
  const prefix = prefixSums(latest);
  const control = { ...candidate, quotePolicy: 'smart-v7' as const };
  const feeLevels: (typeof fees)[] = [];
  for (let rate = 900n; rate <= 1100n; rate++) {
    const networkFeeXor = fromCodec(((fee * rate + 999n) / 1000n).toString(), 18);
    feeLevels.push({ ...fees, networkFeeXor, sellNetworkFeeXor: networkFeeXor });
  }

  it.each([
    [15, 141, 60, 151, 50, 89],
    [30, 141, 60, 151, 50, 89],
    [45, 91, 110, 168, 33, 82],
    [60, 192, 9, 151, 50, 2],
    [120, 132, 69, 151, 50, 2],
  ] as const)(
    'compares 201 fee levels at a %i-minute delay',
    (minutes, betterWeeks, worseWeeks, betterFortnights, worseFortnights, idleWeeks) => {
      const intrahour =
        minutes === 60 || minutes === 120
          ? undefined
          : smartIntrahour(minutes, earlier.quarter, previous.quarter, latestHour.quarter);
      const n = latest.timestamps.length;
      const scenario = {
        impactLimit: 4n,
        conservativeMarks: true,
        intrahour,
        lagHours: minutes === 120 ? 2 : 1,
      } as const;
      for (const days of [7, 14]) {
        const from = n - days * 24;
        let higher = 0,
          lower = 0,
          losses = 0,
          priorLosses = 0,
          idle = 0;
        const cash = (strategy: typeof control | typeof candidate, costs: typeof fees) => {
          const t = replayQuantCandidate(latest, strategy, from, n, costs, prefix, scenario);
          if (strategy.quotePolicy === 'smart-v8' && !t.trades) idle++;
          return BigInt(toCodec(t.xorBalance ?? t.equity.at(-1)!.value, 18));
        };
        for (const costs of feeLevels) {
          const previous = cash(control, costs);
          const current = cash(candidate, costs);
          if (current > previous) higher++;
          if (current < previous) lower++;
          if (previous < 10n * X) priorLosses++;
          if (current < 10n * X) losses++;
        }
        expect([higher, lower, priorLosses, losses, idle]).toEqual(
          days === 7 ? [betterWeeks, worseWeeks, 91, 0, idleWeeks] : [betterFortnights, worseFortnights, 0, 0, 0]
        );
      }
    },
    30000
  );
});
