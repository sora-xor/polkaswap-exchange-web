import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentNodeStatus, AgentSwapPlan } from '@/features/agent-trading/types';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { createBotTradingController } from '@/features/bot-trading/controller';
import {
  acceptsPaperQuote,
  applyPaperFill,
  recordEquityPoint,
  runBacktest,
  valuePortfolio,
  type ReplayFees,
} from '@/features/bot-trading/engine';
import {
  canFundLiquidation,
  canSplitSale,
  coversStressedExit,
  liquidationFeeReserve,
  liquidationMark,
  liquidationSnapshot,
  partialInput,
  saleBand,
  validStagedHolding,
} from '@/features/bot-trading/liquidation';
import { maySplitPlan, paperLiquidation, paperSaleMinimum } from '@/features/bot-trading/market';
import { createPlaygroundBot, PLAYGROUND_DEFAULT_SETTINGS } from '@/features/bot-trading/playground';
import { quantStrategy } from '@/features/bot-trading/quant-deploy';
import { normalizeStudioState, studioCandidate } from '@/features/bot-trading/quant-studio';
import { RESEARCH_DEFAULT_SETTINGS, runResearch } from '@/features/bot-trading/research';
import { saveBotRecord } from '@/features/bot-trading/storage';
import type { BotAsset, BotDefinition } from '@/features/bot-trading/types';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { SwapModule } from '@/lib/substrate/sdk/swap';
import { LiquiditySourceTypes } from '@/lib/substrate/liquidity-proxy/consts';
import { smartExecutionBot } from './smart-execution-fixtures';

vi.unmock('@polkadot/util-crypto');
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: { signer: null } }));
vi.mock('@/features/agent-trading', () => ({ installPolkaswapAgentApi: vi.fn() }));
vi.mock('@/features/bot-trading/live', () => ({ createBotLiveExecutor: vi.fn() }));
vi.mock('@/features/bot-trading/history', () => ({ fetchBotHistory: vi.fn() }));

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 10, 0);
const xor = (value: string) => toCodec(value, XOR.decimals);
const dai = (value: string) => toCodec(value, DAI.decimals);
const node = {
  genesisHash: '0x' + '12'.repeat(32),
  blockNumber: 100,
  runtimeSpecVersion: 123,
  connected: true,
  endpoint: 'wss://node.example',
} as AgentNodeStatus;

/** A 2 XOR entry on a 10 XOR ledger. Use the reviewed maximum and a deliberately different past sale size. */
function guardedBot(open = true) {
  const bot = createPlaygroundBot(
    {
      ...PLAYGROUND_DEFAULT_SETTINGS,
      assetOutAddress: DAI.address,
      capital: '10',
      tradePercent: 20,
      feeBudgetXor: '2',
    },
    [XOR, DAI],
    START
  );
  bot.strategy = quantStrategy({
    ...studioCandidate(normalizeStudioState({ recipe: 'super-smart-flex', values: { amount: 2 } })),
    quotePolicy: 'super-smart-guarded',
  });
  bot.network = node.genesisHash;
  bot.extendedSession = true;
  bot.policy.sessionDurationMs = 168 * HOUR;
  bot.policy.maxPriceImpactPercent = '5';
  bot.policy.maxTradeCodec = { [XOR.address]: xor('3'), [DAI.address]: dai('5') };
  bot.research = {
    version: 1,
    source: 'historical',
    testedAt: START,
    startAt: START - HOUR,
    endAt: START,
    coverage: 1,
    validation: 'none',
    trainPercent: 50,
    folds: 2,
    optimized: false,
    returnPercent: '0',
    drawdownPercent: '0',
    trades: 0,
    networkFeeXor: '0.1',
    sellNetworkFeeXor: '0.1',
    swapFeePercent: '0.6',
    sellSwapFeePercent: '0.6',
    priceImpactPercent: '1',
    sellPriceImpactPercent: '1',
    feeObservation: {
      blockNumber: 99,
      blockHash: '0x' + '11'.repeat(32),
      genesisHash: node.genesisHash,
      queriedAt: START,
      endpoint: node.endpoint,
      amountIn: '3',
      sellAmountIn: '3.2',
    },
  };
  if (!open) return bot;
  bot.equity.push(recordEquityPoint(bot, START - 1));
  bot.portfolio = applyPaperFill(bot, {
    inputAsset: XOR.address,
    inputCodec: xor('2'),
    outputAsset: DAI.address,
    outputCodec: dai('4'),
    feeAsset: XOR.address,
    feeCodec: xor('0.1'),
  });
  bot.state.lastTradeAt = START - HOUR;
  return bot;
}

/** An unsigned 4 DAI sale below the voluntary 25% profit hurdle, yet worth more than the opening cash. */
function sale(now = START, amountOut = '2.4', amountIn = '4', ideal = '2.5') {
  const swap = new SwapModule({} as never);
  const meta = (asset: BotAsset, value: string) => ({
    asset,
    value,
    codec: toCodec(value, asset.decimals),
    decimals: asset.decimals,
  });
  return {
    mode: 'unsigned',
    requiresWallet: false,
    canExecute: false,
    plannedAt: now,
    expiresAt: now + 5000,
    network: { ...node },
    quote: {
      assetIn: DAI,
      assetOut: XOR,
      route: [DAI.address, XOR.address],
      request: { amount: amountIn, side: 'input', slippageTolerance: '0.5' },
      amountIn,
      amountInMeta: meta(DAI, amountIn),
      amountOut,
      amountOutMeta: meta(XOR, amountOut),
      amountWithoutImpact: ideal,
      amountWithoutImpactMeta: meta(XOR, ideal),
      raw: { amount: xor(amountOut), amountWithoutImpact: xor(ideal) },
      minMaxCodec: swap.getMinMaxValue(DAI, XOR, amountIn, amountOut, false, '0.5'),
      priceImpact: swap.getPriceImpact(DAI, XOR, amountIn, amountOut, xor(ideal), false),
    },
    warnings: [],
    fees: [{ asset: XOR, amount: '0.1', amountCodec: xor('0.1'), source: 'static' }],
  } as unknown as AgentSwapPlan;
}

/** Give a Smart bot one open purchase without ever requesting a wallet or signing. */
function smartHolding(live = false) {
  const bot = live ? smartExecutionBot(START) : guardedBot();
  if (live) bot.portfolio = guardedBot().portfolio;
  bot.strategy.quotePolicy = 'smart-v3';
  bot.policy.maxPriceImpactPercent = '4';
  bot.state.lastTradeAt = START;
  return bot;
}

/** Direct DAI to XOR route with the fee taken from the gross XOR output. */
function smartSale(bot: BotDefinition, amount: string, gross: string, ideal: string) {
  const fee = (BigInt(xor(gross)) * 6n) / 1000n;
  const net = fromCodec(String(BigInt(xor(gross)) - fee), XOR.decimals);
  const plan = sale(START, net, amount, ideal);
  plan.network.genesisHash = bot.network;
  const quote = plan.quote;
  quote.request.dexId = 'best';
  quote.dexId = 0;
  quote.liquiditySources = [LiquiditySourceTypes.XYKPool];
  quote.distribution = [
    [
      {
        input: DAI.address,
        output: XOR.address,
        market: LiquiditySourceTypes.XYKPool,
        income: amount,
        outcome: net,
        fee: fromCodec(fee.toString(), XOR.decimals),
      },
    ],
  ];
  quote.raw.fee = quote.liquidityProviderFee = fee.toString();
  return plan;
}

describe('Smart sale valuation under thin liquidity', () => {
  it('keeps earlier impact ceilings separate and rejects any Smart v3 sale above five percent', () => {
    const bot = smartHolding();
    expect(saleBand(bot, '4')).toBe('ordinary');
    expect(saleBand(bot, '4.000000000000000001')).toBe('stressed');
    expect(saleBand(bot, '5')).toBe('stressed');
    expect(saleBand(bot, '5.000000000000000001')).toBe('blocked');
    bot.policy.maxPriceImpactPercent = '20';
    expect(saleBand(bot, '5.01')).toBe('blocked');
    bot.strategy.quotePolicy = 'smart-v2';
    expect(partialInput(bot)).toBe(0n);
    expect(saleBand(bot, '14.99')).toBe('ordinary');
    expect(saleBand(bot, '15')).toBe('blocked');
    bot.policy.maxPriceImpactPercent = '4';
    expect(saleBand(bot, '4.01')).toBe('blocked');
  });

  it('applies the original cost floor to each exact fraction and includes only current failed sale fees', () => {
    const bot = smartHolding();
    const p = bot.portfolio;
    p.holdings[DAI.address] = '7';
    p.openLotPrincipalCodec = '101';
    p.openLotFeeCodec = '5';
    p.failedFeesCodec = '20';
    p.openLotFailedFeesCodec = '4';
    // ceil(101 * 3/4) + 5 = 81. ceil(81 * 3/7) + 4 + 2 = 41.
    expect(partialInput(bot)).toBe(3n);
    expect(coversStressedExit(bot, 40n, 2n, 3n)).toBe(false);
    expect(coversStressedExit(bot, 41n, 2n, 3n)).toBe(true);
    expect(coversStressedExit(bot, 100n, 2n, 4n)).toBe(false);
    expect(coversStressedExit(bot, 86n, 2n, 7n)).toBe(false);
    expect(coversStressedExit(bot, 87n, 2n, 7n)).toBe(true);
    p.trades = 2;
    p.openLotDaiCodec = '7';
    p.stressedExit = true;
    p.holdings[DAI.address] = '4';
    delete p.openLotFailedFeesCodec;
    expect(partialInput(bot)).toBe(0n);
    expect(coversStressedExit(bot, 48n, 2n, 4n)).toBe(false);
    expect(coversStressedExit(bot, 49n, 2n, 4n)).toBe(true);
    expect(coversStressedExit(bot, 49n, 2n, 2n)).toBe(false);
    p.holdings[DAI.address] = '3';
    expect(coversStressedExit(bot, 100n, 2n, 3n)).toBe(false);
  });

  it.each([false, true])('credits one size-matched portion only while both plans remain valid, live=%s', (live) => {
    const bot = smartHolding(live);
    const runtime = { ...node, genesisHash: bot.network };
    const full = smartSale(bot, '4', '2.3', '2.5');
    const partial = smartSale(bot, '2', '1.2', '1.25');
    expect(maySplitPlan(bot, full, runtime, START)).toBe(true);
    expect(paperLiquidation(bot, full, runtime, START).status).toBe('blocked');
    expect(paperLiquidation(bot, partial, runtime, START).status).toBe('unavailable');
    const mark = paperLiquidation(bot, partial, runtime, START, full);
    expect(liquidationSnapshot(mark)).toEqual({
      status: 'quoted',
      heldDaiCodec: dai('4'),
      quotedDaiCodec: dai('2'),
      netXorCodec: xor('1.086836'),
      creditedXorCodec: xor('1.086836'),
    });
    expect(recordEquityPoint(bot, START, undefined, undefined, mark).value).toBe('8.986836');
    expect(bot.portfolio.holdings[DAI.address]).toBe(dai('4'));
    for (const denied of [
      smartSale(bot, '4', '2.4', '2.5'),
      { ...full, expiresAt: START },
      { ...full, fees: [] },
      { ...full, warnings: [{ severity: 'critical' as const, code: 'HIGH_PRICE_IMPACT' as const, message: '' }] },
      { ...full, network: { ...full.network, genesisHash: 'different' } },
      { ...full, quote: { ...full.quote, minMaxCodec: xor('2.9') } },
      { ...full, quote: { ...full.quote, priceImpact: '-5.01' } },
    ]) {
      expect(maySplitPlan(bot, denied, runtime, START)).toBe(false);
      expect(paperLiquidation(bot, partial, runtime, START, denied).creditedXor).toBe(0n);
    }
    for (const denied of [
      smartSale(bot, '2.000000000000000001', '1.2', '1.25'),
      smartSale(bot, '2', '1.15', '1.25'),
      smartSale(bot, '2', '0.9', '0.92'),
      { ...partial, plannedAt: START - 1 },
      { ...partial, network: { ...partial.network, blockNumber: 99 } },
    ])
      expect(paperLiquidation(bot, denied, runtime, START, full).creditedXor).toBe(0n);
  });

  it('retains two sale fees on a first split, then prices only the entire remaining holding', () => {
    const bot = smartHolding();
    const full = smartSale(bot, '4', '2.3', '2.5');
    const part = smartSale(bot, '2', '1.2', '1.25');
    expect(liquidationFeeReserve(bot, BigInt(xor('0.08')), BigInt(dai('2')))).toBe(BigInt(xor('0.18')));
    expect(liquidationFeeReserve(bot, BigInt(xor('0.11')), BigInt(dai('2')))).toBe(BigInt(xor('0.22')));
    bot.portfolio.feesPaidCodec = xor('1.800000000000000001');
    expect(paperLiquidation(bot, part, node, START, full).status).toBe('blocked');
    bot.portfolio.feesPaidCodec = xor('1.8');
    expect(paperLiquidation(bot, part, node, START, full).status).toBe('quoted');
    bot.portfolio.trades = 3;
    expect(partialInput(bot)).toBe(0n);
    expect(maySplitPlan(bot, full, node, START)).toBe(false);
    bot.portfolio.trades = 2;
    bot.portfolio.feesPaidCodec = xor('1.9');
    bot.portfolio.stressedExit = true;
    bot.portfolio.openLotDaiCodec = dai('4');
    bot.portfolio.holdings[DAI.address] = dai('2');
    expect(liquidationFeeReserve(bot, BigInt(xor('0.1')), BigInt(dai('2')))).toBe(BigInt(xor('0.1')));
    expect(paperLiquidation(bot, part, node, START).status).toBe('quoted');
    expect(paperLiquidation(bot, smartSale(bot, '2', '0.9', '0.92'), node, START).status).toBe('blocked');
    expect(paperLiquidation(bot, smartSale(bot, '2', '1.15', '1.25'), node, START).creditedXor).toBe(0n);
    expect(() => liquidationMark(2n, 1n, 1n, true, 3n)).toThrow();
  });

  it('applies the extra floor to stressed whole sales without substituting a profit hurdle on ordinary marks', () => {
    const bot = smartHolding();
    expect(paperLiquidation(bot, smartSale(bot, '4', '1.7', '1.75'), node, START).status).toBe('quoted');
    expect(paperLiquidation(bot, smartSale(bot, '4', '1.7', '1.77'), node, START).status).toBe('blocked');
    expect(paperLiquidation(bot, smartSale(bot, '4', '2.4', '2.5'), node, START).status).toBe('quoted');
  });
});

describe('Smart depth-dependent exit marks', () => {
  /** At 10% full impact, capacity is exactly 9/19 of this 3.8 DAI position. */
  function stagedHolding(live = false) {
    const bot = smartHolding(live);
    bot.strategy.quotePolicy = 'smart-v4';
    bot.sessionExpiresAt = START + bot.policy.sessionDurationMs;
    bot.portfolio.holdings[DAI.address] = dai('3.8');
    return bot;
  }

  it('rounds full impact up before sizing, requires current evidence, and keeps the five percent sale ceiling', () => {
    const bot = stagedHolding();
    expect(canSplitSale(bot)).toBe(true);
    expect(saleBand(bot, '4')).toBe('ordinary');
    expect(saleBand(bot, '5')).toBe('stressed');
    expect(saleBand(bot, '5.000000000000000001')).toBe('blocked');
    for (const impact of [undefined, '5', '14', '15']) expect(partialInput(bot, impact)).toBe(0n);
    const held = BigInt(dai('3.8'));
    expect(partialInput(bot, '5.01')).toBe((held * 2n) / 3n);
    expect(partialInput(bot, '10')).toBe(BigInt(dai('1.8')));
    expect(partialInput(bot, '10.000000000000000001')).toBe((held * 8999n) / (19n * 1001n));
    expect(partialInput(bot, '10.000000000000000001')).toBe(partialInput(bot, '10.01'));
    bot.portfolio.partialSaleInputCodec = '1';
    expect(canSplitSale(bot)).toBe(false);
    delete bot.portfolio.partialSaleInputCodec;
    bot.portfolio.trades = 3;
    expect(canSplitSale(bot)).toBe(false);
  });

  it.each([false, true])('requires a current over-limit full plan and a separate exact sale quote, live=%s', (live) => {
    const bot = stagedHolding(live);
    const runtime = { ...node, genesisHash: bot.network };
    const full = smartSale(bot, '3.8', '2.25', '2.485');
    const part = smartSale(bot, '1.8', '1.1', '1.135');
    expect(full.quote.priceImpact).toBe('-10.00');
    expect(maySplitPlan(bot, full, runtime, START)).toBe(true);
    expect(paperLiquidation(bot, full, runtime, START).status).toBe('blocked');
    expect(paperLiquidation(bot, part, runtime, START).creditedXor).toBe(0n);
    expect(liquidationSnapshot(paperLiquidation(bot, part, runtime, START, full))).toEqual({
      status: 'quoted',
      heldDaiCodec: dai('3.8'),
      quotedDaiCodec: dai('1.8'),
      netXorCodec: xor('0.987933'),
      creditedXorCodec: xor('0.987933'),
    });
    const mismatch = smartSale(bot, '1.800000000000000001', '1.1', '1.135');
    expect(paperLiquidation(bot, mismatch, runtime, START, full).creditedXor).toBe(0n);
    expect(paperLiquidation(bot, part, runtime, START, { ...full, expiresAt: START }).creditedXor).toBe(0n);
    const padded = { ...full, quote: { ...full.quote, priceImpact: '-10.01' } };
    expect(maySplitPlan(bot, padded, runtime, START)).toBe(false);
    bot.sessionExpiresAt = START + 2 * HOUR;
    expect(maySplitPlan(bot, full, runtime, START)).toBe(false);
    expect(paperLiquidation(bot, part, runtime, START, full).creditedXor).toBe(0n);
    bot.sessionExpiresAt += 1;
    expect(maySplitPlan(bot, full, runtime, START)).toBe(true);
  });

  it('reserves every possible fee, then apportions the original floor and only the latest failed fees', () => {
    const bot = stagedHolding();
    const input = BigInt(dai('1.8'));
    const full = smartSale(bot, '3.8', '2.25', '2.485');
    const part = smartSale(bot, '1.8', '1.1', '1.135');
    expect(liquidationFeeReserve(bot, BigInt(xor('0.08')), input)).toBe(BigInt(xor('0.28')));
    expect(liquidationFeeReserve(bot, BigInt(xor('0.11')), input)).toBe(BigInt(xor('0.33')));
    expect(liquidationFeeReserve(bot, BigInt(xor('0.11')), BigInt(dai('1.9')))).toBe(BigInt(xor('0.22')));
    const p = bot.portfolio;
    p.feesPaidCodec = xor('1.700000000000000001');
    expect(paperLiquidation(bot, part, node, START, full).status).toBe('blocked');
    p.feesPaidCodec = xor('1.7');
    expect(paperLiquidation(bot, part, node, START, full).status).toBe('quoted');
    p.openLotFailedFeesCodec = '4';
    const fee = BigInt(xor('0.1'));
    const floor = (BigInt(xor('1.6')) * 9n + 18n) / 19n + fee + 4n;
    expect(coversStressedExit(bot, floor, fee, input)).toBe(false);
    expect(coversStressedExit(bot, floor, fee, input, '10')).toBe(true);
    expect(coversStressedExit(bot, floor - 1n, fee, input, '10')).toBe(false);
    expect(coversStressedExit(bot, floor, fee, input, '10.01')).toBe(false);
  });

  it('reconstructs the original and second sales and never divides the remaining third', () => {
    const bot = stagedHolding();
    const p = bot.portfolio;
    p.trades = 2;
    p.stressedExit = true;
    p.openLotDaiCodec = dai('3.8');
    p.partialSaleInputCodec = dai('1.8');
    p.partialSaleFailedFeesCodec = xor('0.1');
    p.holdings[DAI.address] = dai('2');
    p.partialSaleFullImpactPercent = '10.01';
    expect(validStagedHolding(bot)).toBe(false);
    p.partialSaleFullImpactPercent = '10';
    expect(validStagedHolding(bot)).toBe(true);
    expect(canSplitSale(bot)).toBe(true);
    const full = smartSale(bot, '2', '1.2', '1.3');
    const part = smartSale(bot, '1', '0.72', '0.7455');
    const sale = BigInt(dai('1'));
    const fee = BigInt(xor('0.1'));
    expect(partialInput(bot, '10')).toBe(0n);
    expect(partialInput(bot, '8')).toBe(sale);
    expect(liquidationFeeReserve(bot, fee, sale)).toBe(2n * fee);
    // The 4% quote implies 24 DAI in reserve. The first 1.8 DAI was sold only on paper.
    const minimum = BigInt(part.quote.minMaxCodec);
    const adjusted = (minimum * 240n * 250n) / (258n * 268n);
    expect(paperSaleMinimum(bot, part.quote)).toBe(adjusted.toString());
    expect(paperLiquidation(bot, part, node, START, full)).toMatchObject({
      status: 'quoted',
      quotedDai: sale,
      creditedXor: adjusted - fee,
    });
    const floor = (BigInt(xor('1.6')) * 5n + 18n) / 19n + fee;
    expect(coversStressedExit(bot, floor, fee, sale, '8')).toBe(true);
    expect(coversStressedExit(bot, floor - 1n, fee, sale, '8')).toBe(false);
    p.secondSaleFullImpactPercent = '8';
    expect(validStagedHolding(bot)).toBe(false);
    p.trades = 3;
    p.holdings[DAI.address] = dai('1');
    expect(validStagedHolding(bot)).toBe(true);
    expect(canSplitSale(bot)).toBe(false);
    expect(partialInput(bot, '6')).toBe(0n);
    expect(liquidationFeeReserve(bot, fee, sale)).toBe(fee);
    expect(coversStressedExit(bot, floor, fee, sale)).toBe(true);
    // Both previous sales now precede the remaining DAI. Nothing is subtracted from live quotes.
    const final = (minimum * 240n * 250n) / (268n * 278n);
    expect(paperLiquidation(bot, part, node, START)).toMatchObject({ status: 'quoted', creditedXor: final - fee });
    expect(paperSaleMinimum({ ...bot, mode: 'live' }, part.quote)).toBe(part.quote.minMaxCodec);
    const belowFloor = smartSale(bot, '1', '0.6', '0.62125');
    expect(BigInt(belowFloor.quote.minMaxCodec)).toBeGreaterThan(floor);
    expect(paperLiquidation(bot, belowFloor, node, START).status).toBe('blocked');
    const unsupported = structuredClone(part);
    unsupported.quote.distribution = [];
    expect(paperLiquidation(bot, unsupported, node, START).creditedXor).toBe(0n);
    p.holdings[DAI.address] = dai('1.000000000000000001');
    expect(validStagedHolding(bot)).toBe(false);
    expect(paperLiquidation(bot, part, node, START).creditedXor).toBe(0n);
    p.holdings[DAI.address] = dai('1');
    p.secondSaleFullImpactPercent = '10';
    expect(validStagedHolding(bot)).toBe(false);
    delete p.secondSaleFullImpactPercent;
    expect(validStagedHolding(bot)).toBe(false);
  });

  it('checks the cumulative sale target against the depleted paper pool before crediting another fill', async () => {
    const bot = stagedHolding();
    bot.state.lastTradeAt = START - 2 * HOUR;
    const first = {
      inputAsset: DAI.address,
      inputCodec: dai('1.8'),
      outputAsset: XOR.address,
      outputCodec: xor('1.45'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
      priceImpactPercent: '4',
      fullSaleImpactPercent: '10',
    };
    bot.portfolio = applyPaperFill(bot, first, undefined, START - HOUR);
    bot.state.lastTradeAt = START - HOUR;
    const part = smartSale(bot, '1', '0.72', '0.7455');
    const { quote } = part;
    const next = (outputCodec: string) =>
      acceptsPaperQuote(
        bot,
        { ...first, inputCodec: dai('1'), outputCodec, fullSaleImpactPercent: '8' },
        undefined,
        undefined,
        { at: START, expiresAt: bot.sessionExpiresAt }
      );
    expect(next(quote.minMaxCodec)).toBe(true);
    expect(next(paperSaleMinimum(bot, quote))).toBe(false);
    expect(quote.minMaxCodec).toBe(xor('0.7121016'));
    const h = await start(true, false, bot);
    h.planSwap.mockResolvedValueOnce(smartSale(bot, '2', '1.2', '1.3')).mockResolvedValueOnce(part);
    await h.controller.tick();
    expect(h.planSwap).toHaveBeenCalledTimes(2);
    expect(h.saved().status).toBe('running');
    expect(h.saved().portfolio.trades).toBe(2);
    expect(h.saved().portfolio.holdings[DAI.address]).toBe(dai('2'));
    expect(h.saved().equity.at(-1)?.liquidation?.creditedXorCodec).toBe(
      String(BigInt(paperSaleMinimum(bot, quote)) - BigInt(xor('0.1')))
    );
  });

  it('stops after a larger first sale even if a later quote would otherwise permit another split', () => {
    const bot = stagedHolding();
    const p = bot.portfolio;
    const first = partialInput(bot, '6');
    expect(first).toBe((BigInt(dai('3.8')) * 2n) / 3n);
    expect(liquidationFeeReserve(bot, BigInt(xor('0.08')), first)).toBe(BigInt(xor('0.18')));
    p.trades = 2;
    p.stressedExit = true;
    p.openLotDaiCodec = dai('3.8');
    p.partialSaleFullImpactPercent = '6';
    p.partialSaleInputCodec = first.toString();
    p.holdings[DAI.address] = (BigInt(dai('3.8')) - first).toString();
    expect(validStagedHolding(bot)).toBe(true);
    expect(canSplitSale(bot)).toBe(false);
    expect(partialInput(bot, '8')).toBe(0n);
    p.trades++;
    p.secondSaleFullImpactPercent = '8';
    expect(validStagedHolding(bot)).toBe(false);
  });
});

describe('whole-lot liquidation accounting', () => {
  it('uses exact integer proceeds and keeps unpriceable and blocked lots separate', () => {
    expect(liquidationMark(0n).status).toBe('flat');
    expect(liquidationMark(1n, 1n, 2n).creditedXor).toBe(0n);
    expect(liquidationMark(1n, 2n).status).toBe('unavailable');
    expect(liquidationMark(1n, 0n, 0n).status).toBe('unavailable');
    expect(() => liquidationMark(-1n)).toThrow('bots.errors.amount');
    expect(liquidationSnapshot(liquidationMark(9n, 10n ** 20n, 1n, false))).toEqual({
      status: 'blocked',
      heldDaiCodec: '9',
      netXorCodec: '99999999999999999999',
      creditedXorCodec: '0',
    });
  });

  it('requires the approved sale size and fee reserve before crediting a sale', () => {
    const bot = guardedBot();
    const held = BigInt(dai('4'));
    const fee = BigInt(xor('1.9'));
    expect(canFundLiquidation(bot, held, fee)).toBe(true);
    expect(canFundLiquidation(bot, held, fee + 1n)).toBe(false);
    expect(canFundLiquidation(bot, BigInt(dai('5')) + 1n, fee)).toBe(false);
    bot.portfolio.holdings[XOR.address] = xor('1.899999999999999999');
    expect(canFundLiquidation(bot, held, 1n)).toBe(false);
  });

  it('uses real signed SDK impact and minimum rounding at the critical warning boundary', () => {
    const bot = guardedBot();
    bot.policy.maxPriceImpactPercent = '20';
    const critical = sale(START, '2.125249999999999999');
    expect(critical.quote.priceImpact).toBe('-15.00');
    expect(paperLiquidation(bot, critical, node, START).status).toBe('blocked');
    const allowed = sale(START, '2.125250000000000001');
    expect(allowed.quote.priceImpact).toBe('-14.99');
    expect(paperLiquidation(bot, allowed, node, START).creditedXor).toBe(BigInt(xor('2.014623750000000001')));
  });

  it('excludes stale, non-unsigned, incomplete, wrong-network and wrong-size plan evidence', () => {
    const bot = guardedBot();
    const plan = sale();
    for (const patch of [
      { expiresAt: START },
      { plannedAt: START + 1 },
      { requiresWallet: true },
      { canExecute: true },
      { network: { ...node, genesisHash: 'different' } },
      { network: { ...node, blockNumber: 101 } },
      { fees: [] },
      { fees: [...plan.fees, ...plan.fees] },
      { fees: [{ ...plan.fees[0], source: 'unavailable' }] },
      { fees: [{ ...plan.fees[0], asset: DAI }] },
      { fees: [{ ...plan.fees[0], amount: '0.01' }] },
      { quote: sale(START, '2.6').quote },
      { quote: { ...plan.quote, amountIn: '3.2' } },
      { quote: { ...plan.quote, minMaxCodec: xor('2.4') } },
      { quote: { ...plan.quote, raw: { ...plan.quote.raw, amount: xor('99') } } },
    ]) {
      const result = paperLiquidation(bot, { ...plan, ...patch } as AgentSwapPlan, node, START);
      expect(result).toEqual(liquidationMark(BigInt(dai('4'))));
    }
    expect(paperLiquidation(bot, plan, node, START).creditedXor).toBe(BigInt(xor('2.288')));
    expect(
      paperLiquidation(
        bot,
        { ...plan, warnings: [{ severity: 'critical', code: 'HIGH_PRICE_IMPACT', message: '' }] },
        node,
        START
      ).status
    ).toBe('blocked');
  });

  it('uses actual holdings and directional costs in replay, and never substitutes research fees into paper marks', () => {
    const bot = guardedBot();
    const candle = { timestamp: START, close: '0.625' };
    const fees: ReplayFees = {
      buy: { feeCodec: xor('0.1'), swapFeePercent: '0.6', priceImpactPercent: '1' },
      sell: { feeCodec: xor('0.1'), swapFeePercent: '0', priceImpactPercent: '4' },
      slippagePercent: '0.5',
    };
    const paper = recordEquityPoint(bot, START, candle, undefined, paperLiquidation(bot, sale(), node, START));
    expect(paper).toMatchObject({
      value: '10.188',
      benchmark: '10',
      liquidation: { heldDaiCodec: dai('4'), status: 'quoted' },
    });
    expect(recordEquityPoint(bot, START, candle, fees)).toEqual(paper);
    expect(valuePortfolio(bot, candle, undefined, fees)).toBe('10.188');
    expect(valuePortfolio(bot, candle)).toBe('7.9');
    const wrongSize = liquidationMark(1n, BigInt(xor('30')), 1n);
    expect(recordEquityPoint(bot, START, candle, undefined, wrongSize).value).toBe('7.9');
    fees.sell.priceImpactPercent = '5.01';
    expect(recordEquityPoint(bot, START, candle, fees)).toMatchObject({
      value: '7.9',
      liquidation: { status: 'blocked' },
    });
    bot.policy.maxPriceImpactPercent = '20';
    fees.sell.priceImpactPercent = '15';
    expect(recordEquityPoint(bot, START, candle, fees).liquidation?.status).toBe('blocked');
    expect(bot.portfolio.guardPeakCodec).toBe(xor('10.188'));
    expect(bot.portfolio.holdings[DAI.address]).toBe(dai('4'));
  });

  it('does not reconstruct a missing peak from a post-trade chart or later cash', () => {
    const bot = guardedBot();
    delete bot.portfolio.guardPeakCodec;
    recordEquityPoint(bot, START, undefined, undefined, paperLiquidation(bot, sale(), node, START));
    expect(bot.portfolio.guardPeakCodec).toBeUndefined();
    bot.portfolio = applyPaperFill(bot, {
      inputAsset: DAI.address,
      inputCodec: dai('4'),
      outputAsset: XOR.address,
      outputCodec: xor('3'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
    });
    recordEquityPoint(bot, START + 1);
    expect(bot.portfolio.guardPeakCodec).toBeUndefined();
  });

  it('refuses a delayed write that rolls back a trade or its peak only for guarded paper records', () => {
    const bot = guardedBot();
    const ledger = { bots: [bot], orders: [] };
    const earlier = structuredClone(bot);
    const next = structuredClone(bot);
    next.portfolio.guardPeakCodec = xor('10.2');
    saveBotRecord(ledger, next);
    expect(() => saveBotRecord(ledger, earlier)).toThrow('bots.errors.stale');
    expect(() => saveBotRecord(ledger, guardedBot(false))).toThrow('bots.errors.stale');
    expect(ledger.bots[0].portfolio.guardPeakCodec).toBe(xor('10.2'));
    delete ledger.bots[0].portfolio.guardPeakCodec;
    expect(() => saveBotRecord(ledger, next)).toThrow('bots.errors.stale');
    ledger.bots[0].strategy.quotePolicy = next.strategy.quotePolicy = 'super-smart-pulse';
    expect(() => saveBotRecord(ledger, next)).not.toThrow();
  });

  it('reports the same open lot and cash-only drawdown in both close-only replay paths', () => {
    const bot = guardedBot(false);
    const prices = ['2.4', ...Array<string>(167).fill('2'), ...Array<string>(13).fill('1.4')];
    const history = {
      denominationVerified: true,
      missing: 0,
      candles: prices.map((close, i) => ({ timestamp: START - (prices.length - i) * HOUR, close })),
    };
    const settings = {
      ...RESEARCH_DEFAULT_SETTINGS,
      historyStartAt: undefined,
      validation: 'none' as const,
      assetOutAddress: DAI.address,
      capital: '10',
      tradePercent: 30,
      networkFeeXor: '0.1',
      sellNetworkFeeXor: '0.1',
      swapFeePercent: '0.6',
      sellSwapFeePercent: '0.6',
      slippagePercent: '0.5',
      priceImpactPercent: '0.1',
      sellPriceImpactPercent: '2',
    };
    const run = runResearch(settings, [XOR, DAI], { kind: 'historical', history }, START, { strategy: bot.strategy });
    expect(run.result.trades).toBe(1);
    expect(run.result.portfolio.guardPeakCodec).toBe(xor('10'));
    expect(run.result.equity.at(-1)).toMatchObject({
      value: '7.9',
      liquidation: {
        status: 'blocked',
        heldDaiCodec: run.result.portfolio.holdings[DAI.address],
        creditedXorCodec: '0',
      },
    });
    expect(run.result.drawdownPercent).toBe('21');
    expect(run.result).toEqual(
      runBacktest(run.bot, history, { ...settings, feeCodec: xor('0.1'), sellFeeCodec: xor('0.1') })
    );
  });
});

let controller: ReturnType<typeof createBotTradingController> | undefined;
beforeEach(() => Object.defineProperty(document, 'hidden', { configurable: true, value: false }));
afterEach(() => {
  controller?.dispose();
  controller = undefined;
});

/** Run the real paper controller without a wallet, RPC or signing capability. */
async function start(open = true, stale = false, initial?: BotDefinition) {
  let now = START + 1000;
  let saved = initial ?? guardedBot(open);
  const status = { node, wallet: { connected: false } };
  const planSwap = vi.fn(async () => sale(now));
  const market = vi.fn(async () => ({ timestamp: now, close: '0.625', guardedImpactPercent: '1' }));
  const deps = {
    agent: { status: () => status, ready: async () => status, planSwap },
    storage: {
      listBots: async () => [structuredClone(saved)],
      saveBot: async (bot: BotDefinition) => {
        saved = structuredClone(bot);
      },
    },
    live: { stop: vi.fn(), dispose: vi.fn() },
    history: async () => ({
      denominationVerified: true,
      missing: 0,
      candles: Array.from({ length: 168 }, (_, i) => ({
        timestamp: START + (i - (stale ? 168 : 167)) * HOUR,
        close: '0.625',
      })),
    }),
    market,
    now: () => now,
    isExternal: () => false,
  };
  controller = createBotTradingController(deps as unknown as Parameters<typeof createBotTradingController>[0]);
  await controller.startBot(saved.id);
  return {
    controller,
    planSwap,
    market,
    saved: () => saved,
    next: () => {
      now += 60_000;
    },
  };
}

describe('guarded paper controller', () => {
  it('can mark DAI during an hourly history gap without consuming a close or filling the sale', async () => {
    const h = await start(true, true);
    h.planSwap.mockResolvedValueOnce(sale(START, '3', '4', '3.1'));
    await h.controller.tick();
    expect(h.saved().state.lastRuleObservationAt).toBeUndefined();
    expect(h.saved().portfolio.trades).toBe(1);
    expect(h.saved().equity.at(-1)).toMatchObject({ value: '10.785', liquidation: { status: 'quoted' } });
    expect(h.saved().portfolio.guardPeakCodec).toBe(xor('10.785'));
  });

  it.each(['HIGH_PRICE_IMPACT', 'FEE_UNAVAILABLE'] as const)(
    'never accepts a critical %s and only retries a measured depth breach',
    async (code) => {
      const h = await start();
      const critical = sale(START, '2.125249999999999999');
      critical.warnings = [{ severity: 'critical', code, message: '' }];
      h.planSwap.mockResolvedValueOnce(critical);
      await h.controller.tick();
      expect(h.saved().status).toBe(code === 'HIGH_PRICE_IMPACT' ? 'running' : 'attention');
      expect(h.saved().portfolio.trades).toBe(1);
      expect(h.saved().equity.at(-1)).toMatchObject({ value: '7.9', liquidation: { status: 'blocked' } });
    }
  );

  it('rejects a profitable but unverifiable sale before changing the ledger', async () => {
    const h = await start();
    const plan = sale(START, '3', '4', '3.1');
    plan.network.genesisHash = 'wrong';
    h.planSwap.mockResolvedValueOnce(plan);
    await h.controller.tick();
    expect(h.saved().status).toBe('attention');
    expect(h.saved().portfolio.trades).toBe(1);
    expect(h.saved().equity.at(-1)).toMatchObject({ value: '7.9', liquidation: { status: 'unavailable' } });
  });
  it('uses the current ceiling impact for sizing and marks only the acquired DAI after a purchase', async () => {
    const h = await start(false);
    const buy = sale();
    Object.assign(buy.quote, {
      assetIn: XOR,
      assetOut: DAI,
      request: { amount: '2', side: 'input', slippageTolerance: '0.5' },
      amountIn: '2',
      amountInMeta: { codec: xor('2') },
      amountOut: '4',
      minMaxCodec: dai('3.98'),
      priceImpact: '-1.00',
    });
    h.planSwap.mockResolvedValueOnce(buy).mockImplementationOnce(async () => {
      expect(h.saved().portfolio.trades).toBe(1);
      return sale(START, '2.4', '3.98');
    });
    await h.controller.tick();
    expect(h.planSwap).toHaveBeenCalledTimes(2);
    expect(h.planSwap).toHaveBeenNthCalledWith(1, expect.objectContaining({ amount: '2' }));
    expect(h.planSwap).toHaveBeenNthCalledWith(2, expect.objectContaining({ amount: '3.98' }));
    expect(h.saved().equity.at(-1)).toMatchObject({
      value: '10.188',
      liquidation: { status: 'quoted', heldDaiCodec: dai('3.98') },
    });
    expect(h.saved().portfolio.guardPeakCodec).toBe(xor('10.188'));
  });

  it('marks a completed sale at cash, without charging or requesting a second exit', async () => {
    const h = await start();
    h.planSwap.mockResolvedValueOnce(sale(START, '3', '4', '3.1'));
    await h.controller.tick();
    expect(h.planSwap).toHaveBeenCalledTimes(1);
    expect(h.saved().portfolio.trades).toBe(2);
    expect(h.saved().portfolio.guardPeakCodec).toBe(xor('10.785'));
    expect(h.saved().equity.at(-1)).toMatchObject({
      value: '10.785',
      liquidation: { status: 'flat', heldDaiCodec: '0' },
    });
  });
  it('reuses the rejected sale, refreshes a whole-lot mark between signals and retains a coalesced peak', async () => {
    const h = await start();
    await h.controller.tick();
    expect(h.saved().status).toBe('running');
    expect(h.planSwap).toHaveBeenCalledTimes(1);
    expect(h.saved().equity.at(-1)).toMatchObject({
      value: '10.188',
      liquidation: { status: 'quoted', creditedXorCodec: xor('2.288') },
    });
    expect(h.saved().portfolio.trades).toBe(1);
    h.next();
    h.planSwap.mockRejectedValueOnce(new Error('unavailable'));
    await h.controller.tick();
    expect(h.planSwap).toHaveBeenCalledTimes(2);
    expect(h.planSwap).toHaveBeenLastCalledWith(
      expect.objectContaining({ amount: '4', assetIn: { address: DAI.address }, assetOut: { address: XOR.address } })
    );
    expect(h.saved().equity).toHaveLength(2);
    expect(h.saved().equity.at(-1)).toMatchObject({
      value: '7.9',
      liquidation: { status: 'unavailable', heldDaiCodec: dai('4') },
    });
    expect(h.saved().portfolio.guardPeakCodec).toBe(xor('10.188'));
    expect(h.saved().status).toBe('running');
    expect(h.saved().portfolio.trades).toBe(1);
  });

  it('excludes a blocked exit but records its indicative net and unsold DAI', async () => {
    const h = await start();
    h.planSwap.mockResolvedValueOnce(sale(START, '2.25'));
    await h.controller.tick();
    expect(h.saved().equity.at(-1)).toMatchObject({
      value: '7.9',
      liquidation: {
        status: 'blocked',
        heldDaiCodec: dai('4'),
        netXorCodec: xor('2.13875'),
        creditedXorCodec: '0',
      },
    });
    expect(h.saved().portfolio.trades).toBe(1);
  });

  it.each(['market', 'planSwap'] as const)('saves unavailable inventory on %s failure before pausing', async (read) => {
    const h = await start();
    h[read].mockRejectedValueOnce(new Error('bots.errors.quote'));
    await h.controller.tick();
    expect(h.saved().status).toBe('attention');
    expect(h.saved().equity.at(-1)).toMatchObject({
      value: '7.9',
      liquidation: { status: 'unavailable', heldDaiCodec: dai('4') },
    });
  });
});
