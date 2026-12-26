// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DAI, PSWAP, XOR } from '@/lib/substrate/sdk/assets/consts';
import { toCodec } from '@/features/bot-trading/amounts';
import { QUANT_SESSION_DAYS } from '@/features/bot-trading/quant-deploy';
import { practiceComparison } from '@/features/bot-trading/quant-practice';
import { practicePaperPayload, practiceTemplate } from '@/features/bot-trading/quant-practice-paper';
import type { QuantMarket } from '@/features/bot-trading/quant-loop';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';

const HOUR = 3_600_000;
const END = Date.UTC(2026, 11, 14, 12);
const NOW = END + 7 * 60_000;
const ASSETS = [XOR, PSWAP];
const IDENTITY = { genesisHash: `0x${'ab'.repeat(32)}`, denominator: '100' };
const FEES: ResearchFeeSnapshot = {
  ...IDENTITY,
  assetInAddress: XOR.address,
  assetOutAddress: PSWAP.address,
  amountIn: '3',
  amountOut: '0.96',
  sellAmountIn: '0.96',
  sellAmountOut: '2.8',
  networkFeeXor: '0.01',
  networkFeeCodec: toCodec('0.01', 18),
  sellNetworkFeeXor: '0.02',
  sellNetworkFeeCodec: toCodec('0.02', 18),
  swapFeePercent: '0.6',
  sellSwapFeePercent: '0.7',
  priceImpactPercent: '3',
  sellPriceImpactPercent: '2.8',
  blockNumber: 100,
  blockHash: `0x${'cd'.repeat(32)}`,
  endpoint: 'wss://example.org',
  queriedAt: NOW - 1_000,
  finalizedAt: NOW - 7_000,
  expiresAt: NOW + 299_000,
  dexId: 0,
  route: [XOR.address, PSWAP.address],
  routeFees: [],
  sellDexId: 0,
  sellRoute: [PSWAP.address, XOR.address],
  sellRouteFees: [],
};

/** Warm the dip rule, then give it a dip and a recovery in the last day. */
const prices = Array.from({ length: 336 }, (_, i) => (i === 329 ? 2 : i === 332 ? 4 : 3));
const market: QuantMarket = {
  asset: PSWAP,
  timestamps: prices.map((_, i) => END - (prices.length - 1 - i) * HOUR),
  xorReserves: prices.map((price) => BigInt(price) * 30n * 10n ** 18n),
  tokenReserves: prices.map(() => 30n * 10n ** 18n),
  closeUnits: prices.map((price) => BigInt(price) * 10n ** 36n),
  closes: Float64Array.from(prices),
  medianXorDepth: 90,
};

/** Generate the actual preview used to create the paper template. */
function preview(days: (typeof QUANT_SESSION_DAYS)[number]) {
  return practiceComparison(market, days, 3, { ...FEES, slippagePercent: '0.5' }).rows.find(
    (item) => item.state.recipe === 'dip'
  )!;
}
const row = preview(1);

// A six-decimal input worth 4 XOR, so each order unit buys with exactly 0.25 input tokens.
const input = { address: `0x${'bc'.repeat(32)}`, symbol: 'IN', decimals: 6 };
const inputPool: QuantMarket = {
  asset: input,
  timestamps: market.timestamps,
  xorReserves: prices.map(() => 120n * 10n ** 18n),
  tokenReserves: prices.map(() => 30n * 10n ** 6n),
  closeUnits: prices.map(() => 4n * 10n ** 36n),
  closes: new Float64Array(prices.length).fill(4),
  medianXorDepth: 120,
};

/** Price an order with non-XOR capital against either a direct or two-pool path. */
function inputPreview(outputPool: QuantMarket | null) {
  const output = outputPool?.asset ?? XOR;
  const route = outputPool ? [input.address, XOR.address, output.address] : [input.address, XOR.address];
  const fees: ResearchFeeSnapshot = {
    ...FEES,
    assetInAddress: input.address,
    assetOutAddress: output.address,
    amountIn: '0.75',
    amountOut: outputPool ? '0.94' : '2.89',
    sellAmountIn: outputPool ? '0.94' : '2.89',
    sellAmountOut: '0.69',
    route,
    sellRoute: [...route].reverse(),
  };
  const result = practiceComparison({ inputPool, outputPool }, 1, 3, { ...fees, slippagePercent: '0.5' }, true).rows[0];
  const save = (overrides: Partial<ResearchFeeSnapshot> = {}) =>
    practicePaperPayload(output, result, [...ASSETS, input], 'Test', { ...fees, ...overrides }, IDENTITY, 1, NOW);
  return { result, save };
}

describe('practice paper handoff', () => {
  it('requires a fresh Dynamic review and refuses earlier policy versions under the same link', () => {
    const [current] = practiceComparison(
      { ...market, asset: DAI },
      14,
      2,
      { ...FEES, slippagePercent: '0.5' },
      false,
      'super-smart-flex'
    ).rows;
    expect(practiceTemplate(DAI, current, [XOR, DAI], 'Paper', NOW)).toMatchObject({
      mode: 'paper',
      status: 'idle',
      strategy: { amount: '3', quotePolicy: 'smart-v22', exitFloor: 'quote-target' },
    });
    for (const quotePolicy of [
      'smart-v13',
      'smart-v12',
      'smart-v11',
      'smart-v10',
      'smart-v9',
      'smart-v8',
      'smart-v7',
      'smart-v6',
      'smart-v5',
      'smart-v4',
      'smart-v3',
      'smart-v2',
      'super-smart-orbit',
      'super-smart-curve',
      'super-smart-guarded',
      'super-smart-pulse',
      'super-smart-edge',
      'super-smart-shield',
      'super-smart-adaptive',
      'super-smart-flex',
      undefined,
    ] as const) {
      const stale = { ...current, candidate: { ...current.candidate, quotePolicy } };
      expect(() => practiceTemplate(DAI, stale, [XOR, DAI], 'Paper', NOW)).toThrow('bots.errors.strategy');
    }
  });

  it('quotes a fresh, unfunded paper template with exact rules, order limit and rounded output cap', () => {
    const bot = practiceTemplate(PSWAP, row, ASSETS, 'Test', NOW);
    expect(bot).toMatchObject({
      mode: 'paper',
      status: 'idle',
      account: 'paper',
      network: 'paper',
      name: 'Test',
      sessionExpiresAt: 0,
      strategy: { kind: 'rules', rules: row.candidate.rules, amount: '3' },
      portfolio: {
        trades: 0,
        feesPaidCodec: '0',
        holdings: { [XOR.address]: toCodec('10', 18), [PSWAP.address]: '0' },
      },
      policy: {
        maxTradeCodec: { [XOR.address]: toCodec('3', 18), [PSWAP.address]: '3333333333333333334' },
        maxPriceImpactPercent: '5',
      },
    });
    expect(bot.strategy.rules).not.toBe(row.candidate.rules);
    expect(bot.extendedSession).toBeUndefined();
    expect(() => practiceTemplate(PSWAP, row, [XOR], 'Test', NOW)).toThrow('bots.errors.config');
    expect(() => practiceTemplate({ ...PSWAP, decimals: 6 }, row, ASSETS, 'Test', NOW)).toThrow('bots.errors.config');
  });

  it('keeps the separate fee reserve when buying XOR and sizes the output cap in XOR', () => {
    const { save } = inputPreview(null);
    const { bot, settings } = save({ sellDexId: 1 });
    expect(settings).toMatchObject({
      assetInAddress: input.address,
      assetOutAddress: XOR.address,
      capital: '2.5',
      feeBudgetXor: '2',
      tradePercent: 30,
    });
    expect(bot.portfolio.initial).toEqual({ [input.address]: '2500000', [XOR.address]: toCodec('2', 18) });
    expect(bot.portfolio.holdings).toEqual(bot.portfolio.initial);
    expect(bot.strategy.amount).toBe('0.75');
    expect(bot.policy.maxTradeCodec).toEqual({ [input.address]: '750000', [XOR.address]: toCodec('10', 18) });
  });

  it('binds the exact cross-token order, both XOR paths and the independently funded fee balance', () => {
    const { result, save } = inputPreview(market);
    const { bot, research } = save();
    expect(bot.assetIn).toEqual(input);
    expect(bot.assetOut.address).toBe(PSWAP.address);
    expect(bot.portfolio.initial).toEqual({
      [input.address]: '2500000',
      [PSWAP.address]: '0',
      [XOR.address]: toCodec('2', 18),
    });
    expect(bot.policy.maxTradeCodec).toEqual({ [input.address]: '750000', [PSWAP.address]: '3333333333333333334' });
    expect(research.returnPercent).toBe(result.replay.returnPercent);
    expect(research.feeObservation?.amountIn).toBe('0.75');
    expect(() => save({ amountIn: '3' })).toThrow('bots.errors.stale');
    expect(() => save({ route: [input.address, PSWAP.address] })).toThrow('bots.errors.stale');
    expect(() => save({ sellRoute: [PSWAP.address, input.address] })).toThrow('bots.errors.stale');
    expect(() => save({ sellRoute: [PSWAP.address, 'another', input.address] })).toThrow('bots.errors.stale');
    expect(() => save({ sellAmountOut: '0.1234567' })).toThrow('bots.errors.amount');
  });

  it('rejects mismatched token metadata, fee identity and input amounts before requesting a quote', () => {
    const { result } = inputPreview(market);
    const assets = [...ASSETS, input];
    expect(() => practiceTemplate(XOR, result, assets, 'Test', NOW)).toThrow('bots.errors.config');
    expect(() => practiceTemplate(PSWAP, result, [input, PSWAP], 'Test', NOW)).toThrow('bots.errors.config');
    for (const changed of [
      { ...input, decimals: 18 },
      { ...input, symbol: 'OTHER' },
    ]) {
      expect(() => practiceTemplate(PSWAP, result, [...ASSETS, changed], 'Test', NOW)).toThrow('bots.errors.config');
    }
    const altered = { ...result, candidate: { ...result.candidate, amount: '0.750001' } };
    expect(() => practiceTemplate(PSWAP, altered, assets, 'Test', NOW)).toThrow('bots.errors.amount');
    const invalid = { ...result, state: { ...result.state, values: { ...result.state.values, amount: 4 } } };
    expect(() => practiceTemplate(PSWAP, invalid, assets, 'Test', NOW)).toThrow('bots.errors.config');
  });

  it.each(QUANT_SESSION_DAYS)('records precisely the %i-day single window without qualifying it', (days) => {
    const result = preview(days);
    const payload = practicePaperPayload(PSWAP, result, ASSETS, 'Test', FEES, IDENTITY, days, NOW);
    const startAt = END - (days * 24 - 1) * HOUR;
    expect(payload.sessionDurationMs).toBe(days * 24 * HOUR);
    expect(payload.denomination).toEqual(IDENTITY);
    expect(payload.denomination).not.toBe(IDENTITY);
    expect(payload.settings).toMatchObject({
      validation: 'none',
      optimize: false,
      tradePercent: 30,
      historyStartAt: startAt,
      historyEndAt: END,
    });
    expect(payload.research).toMatchObject({
      source: 'historical',
      startAt,
      endAt: END,
      testedAt: NOW,
      coverage: 1,
      validation: 'none',
      optimized: false,
      trainPercent: 50,
      folds: 4,
      valuationAsset: 'input',
      trades: 2,
      returnPercent: result.replay.returnPercent,
      drawdownPercent: result.replay.drawdownPercent,
      networkFeeXor: '0.01',
      sellNetworkFeeXor: '0.02',
      swapFeePercent: '0.6',
      sellSwapFeePercent: '0.7',
      priceImpactPercent: '3',
      sellPriceImpactPercent: '2.8',
      feeObservation: { blockHash: FEES.blockHash, finalizedAt: FEES.finalizedAt, amountIn: '3', sellAmountIn: '0.96' },
    });
    expect(payload.research.qualification).toBeUndefined();
    expect(payload.cadence).toMatchObject({ episodes: 1, holdHours: { min: 3, max: 3 } });
  });

  it.each([
    { assetInAddress: PSWAP.address },
    { assetOutAddress: XOR.address },
    { amountIn: '2' },
    { sellAmountIn: '1' },
    { amountOut: '0', sellAmountIn: '0' },
    { sellAmountOut: '0' },
    { route: [XOR.address, input.address, PSWAP.address] },
    { sellRoute: [XOR.address, PSWAP.address] },
    { sellDexId: -1 },
    { dexId: 0.5 },
    { genesisHash: FEES.blockHash },
    { denominator: '1' },
    { queriedAt: NOW + 1 },
    { queriedAt: END - 1, finalizedAt: END - 1 },
    { finalizedAt: END - 1 },
    { expiresAt: NOW },
    { sellPriceImpactPercent: '100' },
  ])('rejects stale or mismatched fee evidence %j', (change) => {
    expect(() => practicePaperPayload(PSWAP, row, ASSETS, 'Test', { ...FEES, ...change }, IDENTITY, 1, NOW)).toThrow(
      'bots.errors.stale'
    );
  });

  it('refuses mismatched or unsupported sessions', () => {
    const save = (days: (typeof QUANT_SESSION_DAYS)[number], startAt: number) =>
      practicePaperPayload(PSWAP, { ...row, startAt }, ASSETS, 'Test', FEES, IDENTITY, days, NOW);
    expect(() => save(3, row.startAt)).toThrow('bots.errors.config');
    // @ts-expect-error Check the runtime boundary for an unsupported duration.
    expect(() => save(2, END - 47 * HOUR)).toThrow('bots.errors.config');
    expect(() => save(1, END - 24 * HOUR)).toThrow('bots.errors.config');
  });

  it('rejects an hour rollover even if the fee quote remains fresh', () => {
    const next = END + HOUR + 4 * 60_000;
    const fresh = { ...FEES, queriedAt: next - 1_000, finalizedAt: next - 7_000, expiresAt: next + 299_000 };
    const save = (now: number) => practicePaperPayload(PSWAP, row, ASSETS, 'Test', fresh, IDENTITY, 1, now);
    expect(save(next - 1).research.endAt).toBe(END);
    expect(() => save(next)).toThrow('bots.errors.stale');
  });
});
