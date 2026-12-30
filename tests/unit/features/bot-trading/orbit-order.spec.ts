// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { studioCandidate, defaultStudioState } from '@/features/bot-trading/quant-studio';
import {
  minimumExitOutput,
  openingLimit,
  orbitReducedOpening,
  quoteReference,
  quoteTermsKey,
  smartEntryQuote,
  superSmartExpandedOrder,
  superSmartOrder,
  usesCurveRules,
  validOpeningIncrease,
} from '@/features/bot-trading/quote-target';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import fees from '../../../fixtures/bot-trading/mainnetFees20260914.json';
import { capturedMarket } from './quant-hourly-market';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const X = 10n ** 18n;
const B = 2n * X;
const M = 3n * X;
const F = X / 10n;
const HOUR = 3600000;
const orbit = 'super-smart-orbit';
const curve = 'super-smart-curve';
const candidate = studioCandidate(defaultStudioState('super-smart-flex'));
const budget = { cash: 10n * X, peak: 10n * X, impactBps: 300n, limitBps: 500n, costBps: 220n };
const costs = { networkFeeXor: fees.networkFeeXor, swapFeePercent: '0.6', slippagePercent: '0.5' };
const { older, recent } = comparisonPanels(true);

describe('Orbit opening and repeat exposure', () => {
  it('admits only the reviewed principal steps to the last codec unit', () => {
    expect(candidate.quotePolicy).toBe('smart-v22');
    expect(usesCurveRules(curve)).toBe(true);
    expect(usesCurveRules(orbit)).toBe(true);
    expect(usesCurveRules('super-smart-guarded')).toBe(false);
    expect(quoteTermsKey(orbit)).toBe('bots.studio.orbitTarget');
    const cap = (12n * B) / 100n;
    expect(openingLimit(M, cap, orbit)).toBe(24n * F);
    expect(openingLimit(M, cap + 1n, orbit)).toBe(B);
    expect(validOpeningIncrease(24n * F, M, cap, curve)).toBe(false);
    for (const amount of [23n * F, (47n * F) / 2n, 24n * F]) {
      expect(validOpeningIncrease(amount, M, cap, orbit)).toBe(true);
      expect(validOpeningIncrease(amount + 1n, M, cap, orbit)).toBe(false);
      expect(validOpeningIncrease(amount, M, cap + 1n, orbit)).toBe(false);
    }
    for (const amount of [(7n * B) / 8n, (39n * B) / 40n]) {
      expect(orbitReducedOpening(amount, B)).toBe(true);
      expect(orbitReducedOpening(amount - 1n, B)).toBe(false);
      expect(orbitReducedOpening(amount + 1n, B)).toBe(false);
    }
  });

  it('uses the daily recovery and delay estimate to size a discounted opening', () => {
    const prices = [
      ...Array.from({ length: 144 }, (_, i) => BigInt(i % 2 ? 24 : 25) * X * X),
      ...Array<bigint>(24).fill(20n * X * X),
    ];
    const ref = quoteReference(prices, candidate.rules, orbit, true);
    ref.budget = budget;
    expect(superSmartOrder(M, ref, undefined, 2n * F)).toBe((47n * F) / 2n);
    ref.smart!.support!.sustained.day = 21n * X * X;
    ref.regime!.delayBps = 100n;
    expect(superSmartOrder(M, ref, undefined, 2n * F)).toBe(24n * F);
    ref.regime!.delayBps++;
    expect(superSmartOrder(M, ref, undefined, 2n * F)).toBe(23n * F);
    expect(superSmartOrder(M, ref, undefined, X / 4n)).toBe(B);
  });

  it('cuts a falling, choppy opening and ignores an unchanged price series', () => {
    const at = older.timestamps.indexOf(Date.UTC(2026, 5, 18, 20));
    const ref = quoteReference(older.closeUnits.slice(at - 167, at + 1), candidate.rules, orbit, true);
    expect(superSmartOrder(M, ref, undefined, 2n * F)).toBe(0n);
    ref.budget = budget;
    expect(superSmartOrder(M, ref, undefined, 2n * F)).toBe((39n * B) / 40n);
    expect(quoteReference(Array<bigint>(168).fill(X * X), candidate.rules, orbit, true).pullbackHigh).toBeUndefined();
  });

  it('limits the earlier base bid to a small tail and more than 138 hours of runway', () => {
    const prices = Array<bigint>(168).fill(X * X);
    prices[0] = (101n * X * X) / 100n;
    const ref = quoteReference(prices, candidate.rules, orbit, true);
    ref.budget = budget;
    const bid = (hours: number) => smartEntryQuote(ref, hours * HOUR, 18, B, F, F, undefined, undefined, M).recovery;
    ref.regime!.tailBps = 100n;
    const early = bid(139);
    expect(bid(138)).toBeGreaterThan(early);
    ref.regime!.tailBps++;
    expect(bid(139)).toBeGreaterThan(early);
  });

  it('allows only the early small opening to take a 2% rebound after both fees', () => {
    const amount = (7n * B) / 8n;
    const sale = (left: number, age: number) =>
      minimumExitOutput(amount, F, F, orbit, left * HOUR, age * HOUR, true, 0n, false, M);
    const target = amount + 2n * F + amount / 50n;
    expect(sale(144, 1)).toBe(target);
    expect(sale(145, 0)).toBeGreaterThan(target);
    expect(sale(143, 1)).toBeGreaterThan(target);
    expect(sale(128, 17)).toBe(target);
    expect(sale(127, 18)).toBe(amount + 2n * F);
  });

  it('tapers reinvestment as gains grow under both fee schedules', () => {
    const repeat = (gain: bigint, fee = 2n * F) => superSmartExpandedOrder(M, gain, orbit, fee);
    expect(repeat(X / 2n)).toBe(B);
    expect(repeat(12n * F)).toBe((278n * X) / 100n);
    expect(repeat(B)).toBe((29625n * X) / 10000n);
    expect(repeat(32n * F)).toBe(M);
    expect(repeat(8n * F, X / 4n)).toBe(26n * F);
    expect(repeat(14n * F, X / 4n)).toBe((2825n * X) / 1000n);
  });
});

describe('Orbit XOR/DAI paper replays', () => {
  it.each([
    ['July', older, Date.UTC(2026, 6, 13, 19), 5n, '0.056687047075006286', true],
    ['August base', older, Date.UTC(2026, 7, 12, 12), 5n, '0.195997913548567706', false],
    ['August pullback', older, Date.UTC(2026, 7, 18, 10), 5n, '0.115286618794967135', true],
    ['November', recent, Date.UTC(2026, 10, 10, 1), 4n, '0.074624929452348955', true],
  ] as const)(
    'closes the formerly idle %s week after both fees',
    (_label, market, start, impactLimit, net, pullback) => {
      const from = market.timestamps.indexOf(start);
      expect(from).toBeGreaterThan(167);
      const prices = market.closeUnits.slice(from - 167, from + 1);
      expect(quoteReference(prices, candidate.rules, curve, true).pullbackHigh).toBeUndefined();
      if (pullback) {
        const ref = quoteReference(prices, candidate.rules, orbit, true);
        expect(ref.pullbackHigh).toBeDefined();
        ref.budget = budget;
        expect(superSmartOrder(M, ref, undefined, 2n * F)).toBe((7n * B) / 8n);
        expect(quoteReference(prices, candidate.rules, orbit, false).pullbackHigh).toBeUndefined();
      }
      const run = (quotePolicy: typeof orbit | typeof curve) =>
        replayQuantCandidate(market, { ...candidate, quotePolicy }, from, from + 168, costs, undefined, {
          impactLimit,
        });
      expect(run(curve).trades).toBe(0);
      const result = run(orbit);
      expect(result.trades).toBe(2);
      expect(result.fills[1].roundTripNetXor).toBe(net);
      expect(result.xorBalance).toBeUndefined();
      const blocked = replayQuantCandidate(
        market,
        { ...candidate, quotePolicy: orbit },
        from,
        from + 168,
        costs,
        undefined,
        {
          impactLimit,
          exitDepthPercent: 25n,
          conservativeMarks: true,
        }
      );
      expect(blocked.trades).toBe(1);
      expect(blocked.xorBalance).toBeDefined();
      expect(blocked.equity.at(-1)?.value).toBe(blocked.xorBalance);
    }
  );

  it('retains the 14 UTC higher-cost tie when network fees rise another 1%', () => {
    const market = capturedMarket('orbit');
    const end = market.timestamps.length;
    const fee = '0.1262760233945055';
    for (const quotePolicy of [curve, orbit] as const) {
      const result = replayQuantCandidate(
        market,
        { ...candidate, quotePolicy },
        end - 336,
        end,
        { ...costs, networkFeeXor: fee, sellNetworkFeeXor: fee, slippagePercent: '1' },
        undefined,
        { impactLimit: 4n, conservativeMarks: true }
      );
      expect(result.trades).toBe(6);
      expect(result.equity.at(-1)?.value).toBe('11.490521539820575983');
      expect(result.drawdownPercent).toBe('4.17');
    }
  });

  it.each([
    [fees.networkFeeXor, '0.5', 12, '3.46', '11.983988672530950688', '11.985293152934580964'],
    ['0.125025765737134158', '1', 6, '4.15', '11.498525641489355175', '11.589268821164343671'],
  ] as const)(
    'checks the 14 UTC fortnight at %s XOR per leg with one and two hours of delay',
    (fee, slippagePercent, trades, drawdownPercent, before, after) => {
      const market = capturedMarket('orbit');
      const end = market.timestamps.length;
      expect(market.timestamps[end - 1]).toBe(Date.UTC(2026, 11, 15, 14));
      for (const lagHours of [1, 2] as const) {
        for (const [quotePolicy, balance] of [
          [curve, before],
          [orbit, after],
        ] as const) {
          const result = replayQuantCandidate(
            market,
            { ...candidate, quotePolicy },
            end - 336,
            end,
            { ...costs, networkFeeXor: fee, sellNetworkFeeXor: fee, slippagePercent },
            undefined,
            { lagHours, impactLimit: 4n, conservativeMarks: true }
          );
          expect(result).toMatchObject({ trades, drawdownPercent });
          expect(result.xorBalance).toBeUndefined();
          expect(result.equity.at(-1)?.value).toBe(balance);
          for (const fill of result.fills.filter((f) => f.side === 'sell'))
            expect(BigInt(toCodec(fill.roundTripNetXor!, 18))).toBeGreaterThan(0n);
        }
      }
    }
  );
});
