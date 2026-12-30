// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { quantImpactCeilingFrom } from '@/features/bot-trading/quant-deploy';
import { quantCadence, replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  minimumExitOutput,
  quoteReference,
  quoteTermKeys,
  saleImpactLimit,
  salePortion,
  stressedExitFloor,
  superSmartExpandedOrder,
  superSmartOrder,
  validProceedsOrder,
} from '@/features/bot-trading/quote-target';
import { reviewLimit } from '../../../../scripts/bots/super-smart-compare';
import { smartRiskMarket } from './quant-hourly-market';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const X = 10n ** 18n;
const maximum = 3n * X;
const base = 2n * X;
const hour = 3_600_000;
const market = smartRiskMarket();
const last = market.timestamps.length;
const candidate = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v3' } as const;
const rates = {
  networkFeeXor: '0.100020612589707326',
  sellNetworkFeeXor: '0.100020612589707326',
  swapFeePercent: '0.6',
  sellSwapFeePercent: '0.600000000000000026',
  slippagePercent: '0.5',
};
const fee = BigInt(toCodec(rates.networkFeeXor, 18));
const units = (s: string) => BigInt(toCodec(s, 18));

/** Use only the preceding review period and the first decision's pool to derive the impact grant. */
function replay(
  end = last,
  exitDepthPercent = 100n,
  lagHours: 1 | 2 = 1,
  quotePolicy: 'smart-v2' | 'smart-v3' = 'smart-v3'
) {
  const strategy = { ...candidate, quotePolicy };
  const prior = replayQuantCandidate(market, strategy, end - 671, end - 335, rates);
  const limit = reviewLimit(market, end - 336, prior.maxImpactPercent, maximum);
  expect(limit).toBe(4n);
  return replayQuantCandidate(market, strategy, end - 336, end, rates, undefined, {
    impactLimit: limit!,
    exitDepthPercent,
    lagHours,
    conservativeMarks: true,
  });
}

describe('Smart risk and sizing decisions', () => {
  it('retains the v3 limits and disclosures for existing approvals', () => {
    expect(quoteTermKeys('smart-v3').slice(0, 3)).toEqual([
      'bots.studio.smartRiskTarget',
      'bots.studio.orbitTarget',
      'bots.studio.smartRisk',
    ]);
    expect(quoteTermKeys('smart-v2')).not.toContain('bots.studio.smartRiskTarget');
    expect(quantImpactCeilingFrom(['2.78'], undefined, 'smart-v3')).toBe('4');
    expect(quantImpactCeilingFrom(['8.1'], undefined, 'smart-v3')).toBe('5');
    expect(quantImpactCeilingFrom(['8.1'], undefined, 'smart-v2')).toBe('10');
    expect(saleImpactLimit('smart-v2', 400n)).toBe(400n);
    expect(saleImpactLimit('smart-v3', 400n)).toBe(500n);
    expect(saleImpactLimit('smart-v3', 900n)).toBe(500n);
    expect(() => saleImpactLimit('smart-v3', 0n)).toThrow('bots.errors.policy');
  });

  it('rounds each loss allowance and cost share towards the holder and never waives a fee', () => {
    expect(stressedExitFloor(101n, 3n)).toBe(79n);
    expect(salePortion(79n, 3n, 7n)).toBe(34n);
    expect(salePortion(79n, 4n, 7n)).toBe(46n);
    expect(salePortion(79n, 7n, 7n)).toBe(79n);
    for (const input of [-1n, 0n, 8n]) expect(() => salePortion(79n, input, 7n)).toThrow('bots.errors.amount');
    expect(() => stressedExitFloor(0n, fee)).toThrow('bots.errors.amount');
    expect(() => stressedExitFloor(X, -1n)).toThrow('bots.errors.amount');
  });

  it('cuts volatile openings in a thin pool before any fill and retains all risk checks', () => {
    const ref = quoteReference(Array<bigint>(168).fill(20n * X * X), candidate.rules, 'smart-v3', true);
    ref.budget = { cash: 10n * X, peak: 10n * X, limitBps: 500n, impactBps: 521n, costBps: 221n };
    ref.regime = { trendBps: 200n, delayBps: 50n, tailBps: 1001n };
    expect(superSmartOrder(maximum, ref, undefined, fee * 2n)).toBe((base * 7n) / 8n);
    ref.regime.tailBps = 1000n;
    expect(superSmartOrder(maximum, ref, undefined, fee * 2n)).toBe(base);
    ref.budget.peak = 11n * X;
    expect(superSmartOrder(maximum, ref, undefined, fee * 2n)).toBe(0n);
  });

  it('requires the whole repeat and fees to fit the settled bank down to one base unit', () => {
    const small = (base * 7n) / 8n;
    const paid = small + 2n * fee;
    expect(validProceedsOrder(small, base, paid, 2n * fee)).toBe(true);
    expect(validProceedsOrder(small, base, paid - 1n, 2n * fee)).toBe(false);
    expect(validProceedsOrder(small + 1n, base, paid + 1n, 2n * fee)).toBe(false);
    expect(validProceedsOrder(small, base, 2n * X + fee, 3n * fee)).toBe(false);
  });

  it('only releases three quarters of gains in liquid, adequately funded sessions', () => {
    const gain = (11n * X) / 10n;
    const sized = (impact?: bigint, g = gain) => superSmartExpandedOrder(maximum, g, 'smart-v3', fee * 2n, impact);
    const previous = superSmartExpandedOrder(maximum, gain, 'smart-v2', fee * 2n, 300n);
    expect(sized(300n)).toBe(units('2.825'));
    for (const impact of [undefined, 0n, 301n]) expect(sized(impact)).toBe(previous);
    expect(sized(300n, X - 1n)).toBe(sized(undefined, X - 1n));
    expect(sized(300n, X)).toBe(units('2.75'));
    expect(sized(300n, 20n * X)).toBe(maximum);
  });

  it('lets a fresh, well funded repeat accept 1% above all costs during the extra day only', () => {
    const minimum = (h: number, age: number, gain = (18n * X) / 10n) =>
      minimumExitOutput(maximum, fee, fee, 'smart-v3', h * hour, age * hour, false, gain, false, maximum);
    const cost = maximum + 2n * fee;
    expect(minimum(120, 6)).toBe(cost + maximum / 100n);
    expect(minimum(97, 1)).toBe(cost + maximum / 100n);
    for (const result of [
      minimum(121, 1),
      minimum(110, 7),
      minimum(110, 1, 2n * X),
      minimum(110, 1, (18n * X) / 10n - 1n),
    ])
      expect(result).toBeGreaterThan(cost + maximum / 100n);
    expect(minimum(96, 1)).toBe(cost);
  });
});

describe('Smart hourly XOR/DAI replay with fixed fees and 0.5% slippage on each leg', () => {
  it.each([1, 2] as const)('settles seven separate cycles through midnight UTC after %i hour(s)', (lag) => {
    expect(market.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16));
    const result = replay(last, 100n, lag);
    expect(result).toMatchObject({ trades: 14, drawdownPercent: '3.56', maxImpactPercent: '2.78' });
    expect(result.xorBalance).toBeUndefined();
    expect(result.equity.at(-1)?.value).toBe('12.049518130389865404');
    expect(result.fills.filter((f) => f.side === 'buy').map((f) => f.input)).toEqual([
      '2.3',
      '2.764627171423426238',
      '2.805758906066898605',
      '3',
      '3',
      '3',
      '1.75',
    ]);
    let cash = 10n * X;
    for (const [i, fill] of result.fills.entries()) {
      expect(fill.side).toBe(i % 2 ? 'sell' : 'buy');
      expect(fill.partial).toBeUndefined();
      if (i) expect(fill.timestamp - result.fills[i - 1].timestamp).toBeGreaterThanOrEqual(lag * hour);
      cash += (fill.side === 'sell' ? units(fill.output) : -units(fill.input)) - fee;
      if (fill.side === 'sell') expect(units(fill.roundTripNetXor!)).toBeGreaterThan(0n);
    }
    expect(cash).toBe(units(result.equity.at(-1)!.value));
    expect(result.fills.reduce((total, f) => total + units(f.swapFeeXor!), 0n)).toBe(units('0.245612245693394642'));
  });

  it('keeps the earlier 12-swap comparison distinct from the latest 10-swap control', () => {
    const control = replay(last, 100n, 1, 'smart-v2');
    expect(control).toMatchObject({ trades: 10, drawdownPercent: '3.95' });
    expect(control.equity.at(-1)?.value).toBe('11.922159003894158578');
    for (const end of [last - 10, last - 9]) {
      const old = replay(end, 100n, 1, 'smart-v2');
      expect(old).toMatchObject({ trades: 12, drawdownPercent: '3.46' });
      const revised = replay(end);
      expect(revised).toMatchObject({ trades: 12, drawdownPercent: '3.56' });
      expect(revised.equity.at(-1)?.value).toBe('11.991110007993431685');
    }
  });

  it('fully exits once at half depth and takes no new exposure after a stressed sale', () => {
    expect(replay(last, 50n, 1, 'smart-v2')).toMatchObject({ trades: 1, drawdownPercent: '24.51' });
    const result = replay(last, 50n);
    expect(result).toMatchObject({ trades: 2, drawdownPercent: '3.84', maxImpactPercent: '4.98' });
    expect(result.equity.at(-1)?.value).toBe('10.931932701726040763');
  });

  it('quotes one half, carries the price impact forward and accounts for all three fees in a single cycle', () => {
    const result = replay(last, 25n);
    expect(result).toMatchObject({ trades: 3, drawdownPercent: '14.42', maxImpactPercent: '4.98' });
    const [buy, first, rest] = result.fills;
    expect(first.partial).toBe(true);
    expect(first.roundTripNetXor).toBeUndefined();
    expect(rest.timestamp - first.timestamp).toBe(hour);
    expect(units(first.input) + units(rest.input)).toBe(units(buy.output));
    expect(units(rest.output)).toBeLessThan(units(first.output));
    const net = units(first.output) + units(rest.output) - units(buy.input) - 3n * fee;
    expect(net).toBe(units(rest.roundTripNetXor!));
    expect(10n * X + net).toBe(units('10.669225061174818071'));
    expect(quantCadence(result.fills, market.timestamps[last - 336], market.timestamps[last - 1]).episodes).toBe(1);
    expect(result.equity[1].liquidation).toMatchObject({
      status: 'quoted',
      heldDaiCodec: units(buy.output).toString(),
      quotedDaiCodec: units(first.input).toString(),
      creditedXorCodec: '958466766100062597',
    });
    expect(result.equity[8].liquidation?.creditedXorCodec).toBe((units(rest.output) - fee).toString());
    expect(replay(last, 25n, 2).equity.at(-1)?.value).toBe('10.461048948590093308');
  });

  it('keeps the same entry and assigns zero to unsellable inventory even if a future quote recovers', () => {
    const blocked = replay(last, 20n);
    expect(blocked.fills[0]).toEqual(replay().fills[0]);
    expect(blocked).toMatchObject({ trades: 1, drawdownPercent: '24.01', xorBalance: '7.599979387410292674' });
    expect(blocked.equity[8].liquidation).toMatchObject({ status: 'blocked', creditedXorCodec: '0' });
    expect(replay(last, 25n, 1, 'smart-v2')).toMatchObject({ trades: 1, drawdownPercent: '24.51' });
  });
});
