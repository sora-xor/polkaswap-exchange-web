// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  quoteReference,
  superSmartExpandedOrder,
  superSmartOrder,
  usesOrbitRules,
} from '@/features/bot-trading/quote-target';
import fees from '../../../fixtures/bot-trading/mainnetFees20260914.json';
import { reviewLimit } from '../../../../scripts/bots/super-smart-compare';
import { smartMarket } from './quant-hourly-market';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const xor = 10n ** 18n;
const base = 2n * xor;
const max = 3n * xor;
const previous = 'super-smart-orbit';
const current = 'smart-v2';
const candidate = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: current } as const;
const rates = {
  networkFeeXor: fees.networkFeeXor,
  sellNetworkFeeXor: fees.sellNetworkFeeXor,
  swapFeePercent: '0.6',
  sellSwapFeePercent: '0.600000000000000009',
  slippagePercent: '0.5',
};
const both = BigInt(fees.networkFeeCodec) + BigInt(fees.sellNetworkFeeCodec);
const market = smartMarket();

describe('Smart review versions', () => {
  it('recognizes earlier Smart policies without coercing malformed IDs', () => {
    expect(usesOrbitRules(previous)).toBe(true);
    expect(usesOrbitRules(current)).toBe(true);
    expect(usesOrbitRules('smart')).toBe(false);
    expect(usesOrbitRules('smart-v2 ')).toBe(false);
    expect(usesOrbitRules()).toBe(false);
  });

  it('requires both quartiles and two sustained days at the new opening boundary', () => {
    const prices = [
      ...Array.from({ length: 144 }, (_, i) => BigInt(i % 2 ? 24 : 25) * xor * xor),
      ...Array<bigint>(24).fill(20n * xor * xor),
    ];
    const ref = quoteReference(prices, candidate.rules, current, true);
    ref.budget = { cash: 10n * xor, peak: 10n * xor, limitBps: 500n, impactBps: 300n, costBps: 220n };
    const recovery = ref.momentum!.recovery!;
    const { sustained, events } = ref.smart!.support!;
    recovery.quartile = 22n * xor * xor;
    sustained.second = events!.quartile = 24n * xor * xor;
    const opening = (fee = both) => superSmartOrder(max, ref, undefined, fee);
    expect(opening()).toBe((235n * xor) / 100n);
    for (const mark of [recovery, events!]) {
      mark.quartile--;
      expect(opening()).toBe(base);
      mark.quartile++;
    }
    sustained.second--;
    expect(opening()).toBe(base);
    sustained.second++;
    expect(opening((base * 12n) / 100n + 1n)).toBe(base);
    ref.momentum!.rebound = previous;
    expect(opening()).toBe(base);
    recovery.quartile = 23n * xor * xor;
    expect(opening()).toBe((235n * xor) / 100n);
  });

  it('releases only banked gains and rejoins the previous curve continuously at one base', () => {
    const repeat = (gain: bigint, policy: typeof current | typeof previous = current) =>
      superSmartExpandedOrder(max, gain, policy, both);
    expect(repeat(0n)).toBe(base);
    expect(repeat(xor)).toBe(repeat(xor, previous));
    const gain = (11n * xor) / 10n;
    expect(repeat(gain) - repeat(gain, previous)).toBe((gain - xor) / 32n);
    const flat = (base * 29n) / 20n + base / 32n;
    const start = (base * 7n) / 8n;
    expect(repeat(start - 1n)).toBe(flat - 1n);
    expect(repeat(start)).toBe(flat);
    expect(repeat(base - 1n)).toBe(flat);
    expect(repeat(base)).toBe(flat);
    expect(repeat(base + 32n)).toBe(flat + 1n);
    expect(repeat(4n * xor)).toBe(max);
    for (let g = 0n; g <= 4n * xor; g += xor / 100n) {
      const order = repeat(g);
      if (order > base) {
        expect(4n * g).toBeGreaterThanOrEqual(order);
        expect(3n * (order - base)).toBeLessThanOrEqual(2n * g);
      }
      if (g >= base) expect(order).toBe(repeat(g, previous));
      expect(superSmartExpandedOrder(max, g, current, base / 8n)).toBe(
        superSmartExpandedOrder(max, g, previous, base / 8n)
      );
    }
  });

  it.each([1, 2] as const)('replays both sides of the hourly roll after a %i hour delay', (lagHours) => {
    for (const end of [market.timestamps.length - 1, market.timestamps.length]) {
      const latest = end === market.timestamps.length;
      for (const quotePolicy of [previous, current] as const) {
        const strategy = { ...candidate, quotePolicy };
        const prior = replayQuantCandidate(market, strategy, end - 671, end - 335, rates);
        const limit = reviewLimit(market, end - 336, prior.maxImpactPercent, max);
        expect(limit).toBe(4n);
        const replay = replayQuantCandidate(market, strategy, end - 336, end, rates, undefined, {
          impactLimit: limit!,
          conservativeMarks: true,
          lagHours,
        });
        const revised = quotePolicy === current;
        expect(replay.fills[0].input).toBe(revised || !latest ? '2.35' : '2');
        expect(replay.trades).toBe(revised || !latest ? 12 : 10);
        expect(replay.drawdownPercent).toBe(revised || !latest ? '3.46' : '3.92');
        expect(replay.xorBalance).toBeUndefined();
        const final = revised ? '11.986144803567002131' : latest ? '11.837846924385824839' : '11.98529315293458096';
        expect(replay.equity.at(-1)?.value).toBe(final);
        let net = 0n;
        for (const fill of replay.fills) {
          expect(fill.fee).toBe(rates.networkFeeXor);
          if (fill.side === 'sell') {
            const profit = BigInt(toCodec(fill.roundTripNetXor!, 18));
            expect(profit).toBeGreaterThan(0n);
            net += profit;
          }
        }
        expect(net + 10n * xor).toBe(BigInt(toCodec(final, 18)));
      }
    }
  });
});

it('counts the full blocked exit and keeps the earlier policy for the same stress comparison', () => {
  const end = market.timestamps.length;
  for (const [quotePolicy, cash, drawdownPercent] of [
    [previous, '7.899979387410292674', '21.01'],
    [current, '7.549979387410292674', '24.51'],
  ] as const) {
    const replay = replayQuantCandidate(market, { ...candidate, quotePolicy }, end - 336, end, rates, undefined, {
      impactLimit: 4n,
      exitDepthPercent: 25n,
      conservativeMarks: true,
    });
    expect(replay).toMatchObject({ trades: 1, xorBalance: cash, drawdownPercent });
    expect(replay.fills[0].side).toBe('buy');
  }
});
