// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { DAI, XOR, XST } from '@/lib/substrate/sdk/assets/consts';
import { SwapModule } from '@/lib/substrate/sdk/swap';
import type { QuotePayload } from '@/lib/substrate/liquidity-proxy';
import { Consts, LiquiditySourceTypes } from '@/lib/substrate/liquidity-proxy/consts';
import { FPNumber } from '@/lib/substrate/math';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import {
  acceptsPaperQuote,
  applyPaperFill,
  evaluateStrategy,
  isLiveSmart,
  validateStrategy,
} from '@/features/bot-trading/engine';
import {
  assertQuote,
  assertSession,
  consentIdentity,
  passesPaperQuotePolicy,
  validatePolicy,
} from '@/features/bot-trading/policy';
import type { AgentSwapQuote } from '@/features/agent-trading/types';
import type { BotDefinition, TradeProposal } from '@/features/bot-trading/types';
import { smartCandles, smartExecutionBot } from './smart-execution-fixtures';
import { executionStatus } from './execution-fixtures';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const HOUR = 3_600_000;
const now = Date.UTC(2026, 11, 15, 14, 10);
const buy: TradeProposal = { action: 'buy', amount: '2.35', reason: 'bots.rules.entryMatch' };
const sell: TradeProposal = { action: 'sell', amount: '1.6', reason: 'bots.rules.exitMatch' };
const units = (value: string) => toCodec(value, 18);

/** Reproduce the SDK's natural split-leg fields, raw codec and slippage bound on a direct route. */
function offer(proposal: TradeProposal, grossOutput: string, ideal: string): AgentSwapQuote {
  const buying = proposal.action === 'buy';
  const input = buying ? XOR : DAI;
  const output = buying ? DAI : XOR;
  const amountIn = proposal.amount;
  const gross = new FPNumber(buying ? amountIn : grossOutput);
  const afterFee = gross.mul(FPNumber.ONE.sub(Consts.XYK_FEE));
  const fee = gross.sub(afterFee);
  const amountOut = buying ? grossOutput : afterFee.toString();
  const sdk = new SwapModule({} as never);
  const meta = (asset: typeof XOR | typeof DAI, value: string) => ({
    asset,
    value,
    decimals: asset.decimals,
    codec: units(value),
  });
  return {
    assetIn: input,
    assetOut: output,
    request: { side: 'input', amount: amountIn, slippageTolerance: '0.5', dexId: 'best' },
    amountIn,
    amountOut,
    amountWithoutImpact: ideal,
    amountInMeta: meta(input, amountIn),
    amountOutMeta: meta(output, amountOut),
    amountWithoutImpactMeta: meta(output, ideal),
    minMaxCodec: sdk.getMinMaxValue(input, output, amountIn, amountOut, false, '0.5'),
    priceImpact: sdk.getPriceImpact(input, output, amountIn, amountOut, units(ideal), false),
    dexId: 0,
    route: [input.address, output.address],
    liquiditySources: [LiquiditySourceTypes.XYKPool, LiquiditySourceTypes.OrderBook],
    distribution: [
      [
        {
          input: input.address,
          output: output.address,
          market: LiquiditySourceTypes.XYKPool,
          income: amountIn,
          outcome: amountOut,
          fee: fee.toString(),
        },
      ],
    ],
    liquidityProviderFee: fee.toCodecString(),
    raw: { amount: units(amountOut), amountWithoutImpact: units(ideal), fee: fee.toCodecString() },
  } as AgentSwapQuote;
}

/** Simulate a persisted receipt, optionally including a failed order before or after the buy. */
function openLot(failedBefore = '0', failedAfter = '0') {
  const bot = smartExecutionBot(now);
  const failed = BigInt(units(failedBefore)) + BigInt(units(failedAfter));
  const principal = units('2.35');
  const fee = units('0.1');
  bot.portfolio = {
    ...bot.portfolio,
    trades: 1,
    guardPeakCodec: units('10'),
    openLotPrincipalCodec: principal,
    openLotFeeCodec: fee,
    feesPaidCodec: String(failed + BigInt(fee)),
    failedFeesCodec: String(failed),
    openLotFailedFeesCodec: units(failedAfter),
    holdings: {
      [XOR.address]: String(BigInt(units('10')) - BigInt(principal) - BigInt(fee) - failed),
      [DAI.address]: units(sell.amount),
    },
  };
  bot.state.lastTradeAt = now;
  return bot;
}

describe('live Smart admission', () => {
  it('rejects earlier quote targets and edited versions of the reviewed settings', () => {
    const bot = smartExecutionBot(now);
    expect(() => validatePolicy(bot)).not.toThrow();
    for (const quotePolicy of [
      'smart',
      'super-smart',
      'super-smart-flex',
      'super-smart-adaptive',
      'super-smart-shield',
      'super-smart-edge',
      'super-smart-pulse',
      'super-smart-guarded',
      'super-smart-curve',
      'quiet-range',
      undefined,
    ] as const) {
      const prior = { ...bot, smartDenominator: undefined, strategy: { ...bot.strategy, quotePolicy } };
      expect(isLiveSmart(prior)).toBe(false);
      expect(() => validatePolicy(prior)).toThrow();
    }
    const changes: ((b: BotDefinition) => void)[] = [
      (b) => (b.network = '0x' + 'ff'.repeat(32)),
      (b) => (b.account = 'paper'),
      (b) => (b.smartDenominator = '0'),
      (b) => (b.assetOut.symbol = 'USDC'),
      (b) => (b.assetOut.decimals = 6),
      (b) => (b.assetIn.symbol = 'x'),
      (b) => (b.strategy.rules!.entry.conditions[0].window = 144),
      (b) =>
        (b.strategy.rules!.entry.conditions[0] = {
          kind: 'deviation',
          window: 168,
          direction: 'below',
          threshold: '25',
        }),
      (b) => (b.strategy.intervalMs = 3600000),
      (b) => (b.strategy.amount = '3.000000000000000001'),
      (b) => (b.strategy.exitFloor = 'lot-cost'),
      (b) => (b.extendedSession = undefined),
      (b) => (b.discoveryCampaignId = 'other'),
      (b) => b.policy.sessionDurationMs--,
      (b) => (b.policy.slippagePercent = '0.6'),
      (b) => (b.policy.maxPriceImpactPercent = '21'),
      (b) => (b.policy.feeBudgetCodec = units('2.01')),
      (b) => (b.policy.maxTradeCodec[XOR.address] = units('4')),
      (b) => (b.portfolio.initial[XOR.address] = units('10.01')),
      (b) => (b.portfolio.initial[DAI.address] = '1'),
      (b) => (b.portfolio.holdings[XOR.address] = units('9.99')),
      (b) => (b.portfolio.feesPaidCodec = units('2.01')),
      (b) => (b.portfolio.guardPeakCodec = units('9')),
      (b) => (b.research!.endAt -= HOUR),
      (b) => (b.research!.source = 'demo'),
      (b) => (b.research!.coverage = 0.9),
      (b) => (b.research!.feeObservation!.amountIn = '2'),
      (b) => (b.research!.feeObservation!.sellAmountIn = '5.000000000000000001'),
      (b) => (b.research!.feeObservation!.queriedAt = now - 300_000),
      (b) => (b.research!.feeObservation!.finalizedAt = undefined),
      (b) => (b.research!.feeObservation!.genesisHash = '0x' + 'ff'.repeat(32)),
      (b) => (b.research!.sellNetworkFeeXor = '0'),
      (b) => (b.research!.sellSwapFeePercent = undefined),
      (b) => (b.research!.sellPriceImpactPercent = '4.000000000000000001'),
    ];
    for (const change of changes) {
      const altered = structuredClone(bot);
      change(altered);
      expect(() => validatePolicy(altered), String(change)).toThrow();
    }
  });

  it('binds the fee snapshot and denomination to consent, and requires the same live deadline at execution', () => {
    const bot = smartExecutionBot(now);
    const reviewed = consentIdentity(bot);
    const changed = structuredClone(bot);
    changed.research!.sellNetworkFeeXor = '0.01';
    expect(consentIdentity(changed)).not.toEqual(reviewed);
    expect(consentIdentity({ ...bot, smartDenominator: '10' })).not.toEqual(reviewed);
    expect(consentIdentity(openLot())).toEqual(reviewed);
    const status = executionStatus();
    status.node.genesisHash = bot.network;
    const session = { account: bot.account, network: bot.network, expiresAt: bot.sessionExpiresAt, botId: bot.id };
    expect(() => assertSession(bot, session, status, now)).not.toThrow();
    expect(() => assertSession(bot, session, status, now - 1)).toThrow('bots.errors.session');
    expect(() => assertSession({ ...bot, sessionExpiresAt: bot.sessionExpiresAt - 1 }, session, status, now)).toThrow(
      'bots.errors.session'
    );
  });

  it('only evaluates complete, current 168-hour signals and admits a fresh bound without crediting a simulated fill', () => {
    const bot = smartExecutionBot(now);
    const candles = smartCandles(now);
    for (const invalid of [
      candles.slice(1),
      smartCandles(now - HOUR),
      candles.map((x, i) => (i === 80 ? { ...x, timestamp: x.timestamp - 1 } : x)),
    ]) {
      expect(() => evaluateStrategy(bot, invalid, now, undefined, '1')).toThrow('bots.errors.history');
    }
    expect(evaluateStrategy(bot, candles, now).proposal.action).toBe('hold');
    const decision = evaluateStrategy(bot, candles, now, undefined, '1');
    expect(decision.proposal).toEqual(buy);
    const fill = {
      inputAsset: XOR.address,
      inputCodec: units(buy.amount),
      outputAsset: DAI.address,
      outputCodec: units('1.6'),
      feeAsset: XOR.address,
      feeCodec: units('0.1'),
      priceImpactPercent: '1',
    };
    const clock = { at: now, expiresAt: bot.sessionExpiresAt };
    const allowed = (patch: Partial<typeof fill> = {}, timing = clock) =>
      acceptsPaperQuote(bot, { ...fill, ...patch }, decision.quoteReference, undefined, timing);
    expect(allowed()).toBe(false);
    bot.state = decision.state;
    expect(allowed()).toBe(true);
    expect(allowed({ feeCodec: '0' })).toBe(false);
    expect(allowed({ feeCodec: units('0.141') })).toBe(false);
    expect(allowed({ priceImpactPercent: '2.500000000000000001' })).toBe(false);
    expect(allowed({ priceImpactPercent: undefined })).toBe(false);
    expect(allowed({}, { ...clock, at: now + HOUR })).toBe(false);
    expect(allowed({}, { ...clock, expiresAt: clock.expiresAt + HOUR })).toBe(false);
    expect(allowed({ inputCodec: units('2.350000000000000001') })).toBe(false);
    expect(allowed({ outputCodec: units('0.001') })).toBe(false);
    expect(evaluateStrategy(bot, candles, now + 1, undefined, '1').proposal.action).toBe('hold');
    expect(() => applyPaperFill(bot, fill)).toThrow('bots.errors.policy');
    expect(bot.portfolio.trades).toBe(0);
  });

  it('reconstructs each pre-buy balance after failed orders and charges failed sale fees to the whole lot', () => {
    const first = smartExecutionBot(now);
    first.portfolio.failedFeesCodec = first.portfolio.feesPaidCodec = units('0.01');
    first.portfolio.holdings[XOR.address] = units('9.99');
    expect(() => validateStrategy(first)).not.toThrow();
    const bot = openLot('0.01', '0.02');
    const at = now + 24 * HOUR;
    const decision = evaluateStrategy(bot, smartCandles(at), at, undefined, '1');
    expect(decision.proposal).toEqual(sell);
    bot.state = decision.state;
    const fill = {
      inputAsset: DAI.address,
      inputCodec: units('1.6'),
      outputAsset: XOR.address,
      outputCodec: units('2.57'),
      feeAsset: XOR.address,
      feeCodec: units('0.1'),
      priceImpactPercent: '1',
    };
    const sale = (change: Partial<typeof fill>) =>
      acceptsPaperQuote(bot, { ...fill, ...change }, undefined, undefined, { at, expiresAt: bot.sessionExpiresAt });
    expect(sale({})).toBe(true);
    expect(sale({ outputCodec: units('2.569999999999999999') })).toBe(false);
    expect(sale({ inputCodec: units('1.59') })).toBe(false);
    bot.portfolio.openLotFailedFeesCodec = units('0.031');
    expect(() => validateStrategy(bot)).toThrow();
    const repeat = openLot('0', '0.02');
    repeat.portfolio.trades = 3;
    repeat.portfolio.openLotPrincipalCodec = units('2.625');
    repeat.portfolio.feesPaidCodec = units('0.32');
    repeat.portfolio.holdings[XOR.address] = units('8.255');
    repeat.portfolio.guardPeakCodec = units('11');
    expect(() => validateStrategy(repeat)).not.toThrow();
    repeat.portfolio.holdings[XOR.address] = units('8.255000000000000001');
    expect(() => validateStrategy(repeat)).toThrow();
  });
});

describe('direct Smart SDK quote checks', () => {
  it('accepts actual SDK XYK route, amounts and fees in both directions at base unit precision', () => {
    const swap = new SwapModule({
      dex: { getBaseAssetId: () => XOR.address, getSyntheticBaseAssetId: () => XST.address },
    } as never);
    swap.isALT = true;
    const pool = { base: units('111.1'), target: units('55.8'), chameleon: '0' };
    const payload: Partial<QuotePayload> = {
      enabledAssets: { tbc: [], xst: {} },
      lockedSources: [],
      reserves: { xyk: { [DAI.address]: pool }, tbc: {}, orderBook: {} },
    };
    for (const proposal of [buy, sell]) {
      const buying = proposal.action === 'buy';
      const input = buying ? XOR : DAI;
      const output = buying ? DAI : XOR;
      const result = swap.getResult(input.address, output.address, proposal.amount, false, payload as QuotePayload);
      if (!result.route || typeof result.fee !== 'string') throw new Error('Expected a direct local SDK quote');
      const gross = BigInt(result.amount) + (buying ? 0n : BigInt(result.fee));
      const quote = offer(proposal, fromCodec(gross.toString(), 18), fromCodec(result.amountWithoutImpact!, 18));
      quote.route = result.route;
      quote.liquidityProviderFee = result.fee;
      quote.raw.fee = result.fee;
      quote.distribution = result.distribution!.map((path) =>
        path.map(({ market, input, output, income, outcome, fee }) => ({
          market,
          input,
          output,
          income: income.toString(),
          outcome: outcome.toString(),
          fee: fee.toString(),
        }))
      );
      expect(quote.raw.amount).toBe(result.amount);
      expect(() => assertQuote(buying ? smartExecutionBot(now) : openLot(), proposal, quote)).not.toThrow();
    }
  });

  it('matches the exact slippage deduction and the absolute opening cap', () => {
    const bot = smartExecutionBot(now);
    const quote = offer(buy, '1.600000000000000001', '1.62');
    expect(fromCodec(quote.minMaxCodec, 18)).toBe('1.592000000000000001');
    expect(() => assertQuote(bot, buy, quote)).not.toThrow();
    expect(passesPaperQuotePolicy(bot, buy, { ...quote, priceImpact: '-2.5' })).toBe(true);
    expect(passesPaperQuotePolicy(bot, buy, { ...quote, priceImpact: '-2.500000000000000001' })).toBe(false);
    expect(() => assertQuote(bot, buy, { ...quote, priceImpact: '-2.500000000000000001' })).toThrow();
    expect(() => assertQuote(bot, buy, { ...quote, minMaxCodec: units('1.592') })).toThrow('bots.errors.policy');
    expect(passesPaperQuotePolicy(bot, buy, offer(buy, '5.01', '5.02'))).toBe(false);
  });
  it('rejects broken quote identities, indirect or split legs, forged fees and understated impact', () => {
    const bot = smartExecutionBot(now);
    const quote = offer(buy, '1.6', '1.62');
    const [[leg]] = quote.distribution as Record<string, string>[][];
    for (const change of [
      { dexId: 1 },
      { route: [XOR.address, 'middle', DAI.address] },
      { liquiditySources: [] },
      { distribution: [[leg, leg]] },
      { distribution: [[{ ...leg, market: 'OrderBook' }]] },
      { distribution: [[{ ...leg, outcome: '100' }]] },
      { distribution: [[{ ...leg, fee: '0' }]] },
      { liquidityProviderFee: '1' },
      { liquidityProviderFee: '0', raw: { ...quote.raw, fee: '0' }, distribution: [[{ ...leg, fee: '0' }]] },
      { priceImpact: '-1.23' },
      { raw: { ...quote.raw, amount: '1' } },
      { raw: { ...quote.raw, amountWithoutImpact: '1' } },
      { request: { ...quote.request, amount: '1' } },
      { request: { ...quote.request, dexId: 1 } },
      { request: { ...quote.request, liquiditySource: LiquiditySourceTypes.OrderBook } },
      { amountOutMeta: { ...quote.amountOutMeta, codec: '1' } },
    ])
      expect(() => assertQuote(bot, buy, { ...quote, ...change })).toThrow();
  });
  it('allows a profitable full exit above the buy cap, requiring the exact XOR-side fee', () => {
    const bot = openLot();
    const quote = offer(sell, '3.200000000000000001', '3.21');
    expect(() => assertQuote(bot, sell, quote)).not.toThrow();
    expect(passesPaperQuotePolicy(bot, sell, quote)).toBe(true);
    const partial = { ...sell, amount: '1.5' };
    expect(() => assertQuote(bot, partial, offer(partial, '3.1', '3.11'))).toThrow('bots.errors.policy');
    expect(passesPaperQuotePolicy(bot, sell, { ...quote, priceImpact: '-4.01' })).toBe(false);
  });
});
