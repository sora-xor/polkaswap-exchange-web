import { describe, expect, it } from 'vitest';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { toCodec } from '@/features/bot-trading/amounts';
import { evaluateQuantSignal } from '@/features/bot-trading/quant-deploy';
import {
  createQuantLiveBot,
  QUANT_LIVE_PRESETS,
  quantLiveCadence,
  quantLiveCandidate,
  quantLiveDeepEnough,
  quantLiveImpactCeiling,
  quantLiveOrderXor,
  quantLivePlan,
  quantLivePreset,
  quantLiveResearchSnapshot,
  quantLiveRoundTripBps,
  quantLiveRules,
  quantLiveSettings,
  type QuantLiveMarket,
} from '@/features/bot-trading/quant-live';
import { parseStrategyRules } from '@/features/bot-trading/strategy-rules';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';
import type { BotAsset } from '@/features/bot-trading/types';

const ETH: BotAsset = {
  address: '0x0200070000000000000000000000000000000000000000000000000000000000',
  symbol: 'ETH',
  decimals: 18,
};
const XOR_ASSET: BotAsset = { address: XOR.address, symbol: 'XOR', decimals: 18 };
const HOUR = 3_600_000;
const START = Date.UTC(2026, 9, 11, 0);
/** Live XOR-ETH reserves observed on mainnet on 2026-10-13. */
const DEPTH = { xor: '103.861388', token: '0.24634' };
/** Fees observed from a finalized quote the same day. */
const COSTS = { networkFeeXor: '0.100020612589707326', swapFeePercent: '0.6' };

function market(closes: string[], depth = DEPTH): QuantLiveMarket {
  return {
    asset: ETH,
    depth,
    candles: closes.map((close, index) => ({ timestamp: START + index * HOUR, close })),
    identity: { genesisHash: `0x${'7e'.repeat(32)}`, denominator: '100' },
    observedAt: START + closes.length * HOUR,
    stale: false,
  };
}

const FEES = {
  ...COSTS,
  networkFeeCodec: '100020612589707326',
  sellNetworkFeeXor: '0.100020612589707326',
  sellNetworkFeeCodec: '100020612589707326',
  sellSwapFeePercent: '0.6',
  priceImpactPercent: '2.81',
  sellPriceImpactPercent: '2.8',
  blockNumber: 28_022_306,
  blockHash: `0x${'ab'.repeat(32)}`,
  genesisHash: `0x${'7e'.repeat(32)}`,
  endpoint: 'wss://ws.mof.sora.org',
  queriedAt: START + 30 * HOUR,
  amountIn: '3',
  sellAmountIn: '0.0071',
} as ResearchFeeSnapshot;

describe('live-only quant bots', () => {
  it('opens only pools whose current XOR side clears the 20 XOR liquidity gate', () => {
    expect(quantLiveDeepEnough(DEPTH)).toBe(true);
    expect(quantLiveDeepEnough({ xor: '20', token: '1' })).toBe(true);
    expect(quantLiveDeepEnough({ xor: '19.999999', token: '1' })).toBe(false);
    expect(quantLiveDeepEnough({ xor: 'not a number', token: '1' })).toBe(false);
  });

  it('sizes each buy where impact and the fixed network fee cost least, within budget and pool caps', () => {
    // √(0.1 × 103.86) = 3.22 XOR, rounded down to 3.
    expect(quantLiveOrderXor('10', DEPTH, COSTS)).toBe('3');
    expect(quantLiveOrderXor('50', DEPTH, COSTS)).toBe('3');
    // A deeper pool supports a larger order: √(0.1 × 400) = 6.3 → 6.
    expect(quantLiveOrderXor('50', { xor: '400', token: '1' }, COSTS)).toBe('6');
    // Half the budget after the 2 XOR reserve caps it: (5 − 2) / 2 = 1.5.
    expect(quantLiveOrderXor('5', { xor: '400', token: '1' }, COSTS)).toBe('1.5');
    // 5% of a 25 XOR pool is 1.25 → 1.
    expect(quantLiveOrderXor('50', { xor: '25', token: '1' }, { ...COSTS, networkFeeXor: '1' })).toBe('1');
    // Under one XOR per buy the pool or budget is too small for a live bot.
    expect(quantLiveOrderXor('10', { xor: '19', token: '1' }, COSTS)).toBeNull();
    expect(quantLiveOrderXor('3', DEPTH, COSTS)).toBeNull();
  });

  it('estimates the round-trip cost from impact, the network fee and the pool fee on both legs', () => {
    // Per leg: impact ⌈3/106.86⌉ = 281 bps, network ⌈0.1/3⌉ = 334 bps, pool 60 bps.
    expect(quantLiveRoundTripBps('3', DEPTH, COSTS)).toBe(1350n);
    expect(quantLiveRoundTripBps('3', DEPTH, { ...COSTS, swapFeePercent: '0.625' })).toBe(1356n);
    // Separately observed sell costs count on the sell leg: 0.2 XOR and 1.2% → 667 + 120 bps.
    expect(quantLiveRoundTripBps('3', DEPTH, { ...COSTS, sellNetworkFeeXor: '0.2', sellSwapFeePercent: '1.2' })).toBe(
      675n + 281n + 667n + 120n
    );
    const asymmetric = quantLivePlan(quantLivePreset('medium'), DEPTH, {
      ...COSTS,
      sellNetworkFeeXor: '0.2',
      sellSwapFeePercent: '1.2',
    })!;
    expect(asymmetric).toMatchObject({ order: '3', sell: 11, costPercent: '17.5' });
  });

  it('sets each sell point one percent past where a round trip from the buy trigger covers its cost', () => {
    const plans = QUANT_LIVE_PRESETS.map((preset) => quantLivePlan(preset, DEPTH, COSTS)!);
    expect(plans.map(({ order, buy, sell, costPercent }) => ({ order, buy, sell, costPercent }))).toEqual([
      { order: '3', buy: -5, sell: 10, costPercent: '13.5' },
      { order: '3', buy: -8, sell: 7, costPercent: '13.5' },
      { order: '3', buy: -12, sell: 3, costPercent: '13.5' },
    ]);
    // Cheap trades never sell below +1%.
    const cheap = quantLivePlan(quantLivePreset('large'), { xor: '100000', token: '1' }, COSTS, '50')!;
    expect(cheap.sell).toBe(1);
    expect(quantLivePlan(quantLivePreset('medium'), { xor: '12', token: '1' }, COSTS)).toBeNull();
    expect(quantLivePreset('unknown' as never)).toMatchObject({ id: 'medium', buy: -8 });
  });

  it('builds parseable 24-hour dip rules', () => {
    const rules = quantLiveRules(-8, 7);
    expect(parseStrategyRules(rules)).toEqual(rules);
    expect(rules.entry.conditions).toEqual([{ kind: 'deviation', window: 24, direction: 'below', threshold: '-8' }]);
    expect(rules.exit?.conditions).toEqual([{ kind: 'deviation', window: 24, direction: 'above', threshold: '7' }]);
  });

  it('signals a buy after a card-sized ETH sale drops the price below the trigger', () => {
    const flat = Array.from({ length: 30 }, () => '421.6');
    const candidate = quantLiveCandidate(quantLivePlan(quantLivePreset('medium'), DEPTH, COSTS)!);
    expect(evaluateQuantSignal(candidate, market(flat).candles, 'live').state).toBe('neutral');
    // A 0.026 ETH card purchase into 0.246 ETH moves the price about 18% down.
    const shocked = [...flat.slice(1), '346'];
    const signal = evaluateQuantSignal(candidate, market(shocked).candles, 'live');
    expect(signal.state).toBe('entry');
    expect(Number(signal.deviation!.value)).toBeLessThan(-8);
    expect(signal.deviation).toMatchObject({ threshold: '-8', window: 24 });
    // Fewer closes than the window: the gauge waits instead of guessing.
    expect(evaluateQuantSignal(candidate, market(flat.slice(0, 10)).candles, 'live').state).toBe('warmup');
  });

  it('sets the price-impact ceiling two points above the order’s constant-product impact, within 2–20%', () => {
    // 3 / (103.86 + 3) = 2.81% → 3 → 5.
    expect(quantLiveImpactCeiling('3', DEPTH)).toBe('5');
    expect(quantLiveImpactCeiling('1', { xor: '100000', token: '1' })).toBe('3');
    expect(quantLiveImpactCeiling('50', { xor: '20', token: '1' })).toBe('20');
  });

  it('keeps the chosen live budget and untested defaults before a quote is available', () => {
    expect(quantLiveSettings(ETH, '14')).toMatchObject({
      capital: '14',
      feeBudgetXor: '2',
      assetOutAddress: ETH.address,
      networkFeeXor: '',
      sellSwapFeePercent: '',
      validation: 'none',
      trainPercent: 50,
      folds: 2,
      optimize: false,
    });
  });

  it('creates an idle 10 XOR rules bot that never sells below its starting budget', () => {
    const plan = quantLivePlan(quantLivePreset('medium'), DEPTH, COSTS)!;
    const bot = createQuantLiveBot(
      market(Array.from({ length: 30 }, () => '421.6')),
      plan,
      [XOR_ASSET, ETH],
      'ETH bot',
      START + 30 * HOUR,
      FEES
    );
    expect(bot).toMatchObject({ name: 'ETH bot', mode: 'paper', status: 'idle', assetIn: XOR_ASSET, assetOut: ETH });
    expect(bot.strategy).toMatchObject({ kind: 'rules', amount: '3', intervalMs: 6_000, exitFloor: 'break-even' });
    expect(bot.strategy.rules).toEqual(quantLiveRules(-8, 7));
    expect(bot.portfolio.initial[XOR.address]).toBe(toCodec('10', 18));
    expect(bot.policy.feeBudgetCodec).toBe(toCodec('2', 18));
    expect(bot.policy.maxTradeCodec[XOR.address]).toBe(toCodec('3', 18));
    // The whole budget valued at the latest close caps any single sell.
    expect(BigInt(bot.policy.maxTradeCodec[ETH.address])).toBeGreaterThan(0n);
    expect(bot.policy.maxPriceImpactPercent).toBe('5');
    expect(bot.policy.slippagePercent).toBe('0.5');
  });

  it('refuses a bot without live closes or on a pool that is too shallow', () => {
    const plan = quantLivePlan(quantLivePreset('small'), DEPTH, COSTS)!;
    expect(() => createQuantLiveBot(market([]), plan, [XOR_ASSET, ETH], 'ETH bot', START, FEES)).toThrow(
      'bots.errors.history'
    );
    expect(() =>
      createQuantLiveBot(market(['421'], { xor: '12', token: '0.03' }), plan, [XOR_ASSET, ETH], 'x', START)
    ).toThrow('bots.errors.amount');
  });

  it('records plainly that nothing was tested, over the live closes the review saw', () => {
    const live = market(['420', '421', '422']);
    live.candles.splice(1, 1);
    const snapshot = quantLiveResearchSnapshot(live, FEES, START + 30 * HOUR);
    expect(snapshot).toMatchObject({
      source: 'live',
      validation: 'none',
      optimized: false,
      trades: 0,
      returnPercent: '0',
      drawdownPercent: '0',
      startAt: START,
      endAt: START + 2 * HOUR,
      testedAt: START + 30 * HOUR,
      networkFeeXor: FEES.networkFeeXor,
      feeObservation: { blockNumber: FEES.blockNumber, genesisHash: FEES.genesisHash },
    });
    expect(snapshot.coverage).toBeCloseTo(2 / 3);
    expect(snapshot.feeObservation).not.toHaveProperty('finalizedAt');
    expect(() => quantLiveResearchSnapshot(market([]), FEES, START)).toThrow('bots.errors.history');
    expect(quantLiveCadence()).toEqual({ episodes: 0, daysPerEpisode: null, holdHours: null, lastEntryAt: null });
  });
});
