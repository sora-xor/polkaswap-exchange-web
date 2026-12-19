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
  hasStagedExitTime,
  isLiveSmart,
  recordSmartSale,
  smartSaleAllowed,
  validateStrategy,
} from '@/features/bot-trading/engine';
import { repeatExitMinimum, usesReboundRules } from '@/features/bot-trading/quote-target';
import { usesGuardedMarks } from '@/features/bot-trading/liquidation';
import {
  assertQuote,
  assertSession,
  consentIdentity,
  maySplitSale,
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
function openLot(failedBefore = '0', failedAfter = '0', policy?: BotDefinition['strategy']['quotePolicy']) {
  const bot = smartExecutionBot(now);
  if (policy) bot.strategy.quotePolicy = policy;
  const failed = BigInt(units(failedBefore)) + BigInt(units(failedAfter));
  const principal = units(
    new Map([
      ['smart-v13', '1.4'],
      ['smart-v14', '1.325'],
      ['smart-v15', '1.3'],
      ['smart-v16', '1.275'],
      ['smart-v17', '1.25'],
      ['smart-v18', '1.2325'],
      ['smart-v19', '1.215'],
      ['smart-v20', '1.19'],
      ['smart-v21', '1.18'],
      ['smart-v22', '1.18'],
      ['smart-v12', '1.65'],
      ['smart-v11', '1.875'],
    ]).get(bot.strategy.quotePolicy ?? '') ?? '2.35'
  );
  const fee = units('0.1');
  bot.portfolio = {
    ...bot.portfolio,
    trades: 1,
    guardPeakCodec: units('10'),
    openLotPrincipalCodec: principal,
    openLotFeeCodec: fee,
    ...(usesReboundRules(bot.strategy.quotePolicy) ? { openLotBlockTime: now } : {}),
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
  it('caps a repeat premium at the unused sale impact fraction and rounds up in base units', () => {
    const minimum = (impact: bigint, timed = 160n) => repeatExitMinimum(timed, 101n, 9n, 10n, impact);
    expect(minimum(399n)).toBe(160n);
    expect(minimum(400n)).toBe(141n);
    expect(minimum(450n)).toBe(131n);
    expect(minimum(499n)).toBe(121n);
    expect(minimum(500n)).toBe(120n);
    expect(minimum(501n)).toBe(160n);
    expect(minimum(450n, 119n)).toBe(119n);
  });

  it('uses the current quote on a repeat without waiving fees, widening impact, or changing v17', () => {
    const accept = (impact: string, out: string, version: 'smart-v17' | 'smart-v18' = 'smart-v18', first = false) => {
      const bot = openLot('0', '0', version);
      bot.state.lastRuleObservationAt = Math.floor(now / HOUR) * HOUR + 2 * HOUR;
      if (!first) {
        bot.portfolio.trades = 3;
        bot.portfolio.feesPaidCodec = units('0.3');
        bot.portfolio.guardPeakCodec = units('10.5');
        bot.portfolio.holdings[XOR.address] = units(version === 'smart-v18' ? '9.1675' : '9.15');
      }
      return acceptsPaperQuote(
        bot,
        {
          inputAsset: DAI.address,
          inputCodec: bot.portfolio.holdings[DAI.address],
          outputAsset: XOR.address,
          outputCodec: units(out),
          feeAsset: XOR.address,
          feeCodec: units('0.1'),
          priceImpactPercent: impact,
        },
        undefined,
        undefined,
        { at: now + 2 * HOUR, expiresAt: bot.sessionExpiresAt }
      );
    };
    expect(accept('4.5', '1.55575')).toBe(true);
    expect(accept('4.5', '1.555749999999999999')).toBe(false);
    expect(accept('4.5', '1.55575', 'smart-v17')).toBe(false);
    expect(accept('4.5', '1.55575', 'smart-v18', true)).toBe(false);
    expect(accept('5', '1.4325')).toBe(true);
    expect(accept('5', '1.432499999999999999')).toBe(false);
    expect(accept('5.000000000000000001', '2')).toBe(false);
  });
  it.each([
    ['super-smart-orbit', 'smart-v2', '2.725', '8.255'],
    ['smart-v2', 'super-smart-orbit', '2.728125', '8.251875'],
  ] as const)(
    'checks %s principal, consent and signals against the saved version',
    (policy, other, principal, cash) => {
      const bot = smartExecutionBot(now);
      bot.strategy.quotePolicy = policy;
      expect(isLiveSmart(bot)).toBe(true);
      expect(usesGuardedMarks(bot)).toBe(true);
      expect(() => validatePolicy(bot)).not.toThrow();
      const changed = { ...bot, strategy: { ...bot.strategy, quotePolicy: other } };
      expect(consentIdentity(changed)).not.toEqual(consentIdentity(bot));
      const signal = evaluateStrategy(bot, smartCandles(now), now, undefined, '1');
      expect(signal.proposal).toEqual(buy);
      expect(signal.quoteReference?.momentum?.rebound).toBe(policy);
      bot.state = changed.state = signal.state;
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
      expect(acceptsPaperQuote(bot, fill, signal.quoteReference, undefined, clock)).toBe(true);
      expect(acceptsPaperQuote(changed, fill, signal.quoteReference, undefined, clock)).toBe(false);

      const first = openLot('0', '0', policy);
      first.portfolio.openLotPrincipalCodec = units('1.75');
      first.portfolio.holdings[XOR.address] = units('8.15');
      expect(() => validateStrategy(first)).not.toThrow();

      // At 1.1 XOR of settled gain each version permits a different repeated buy.
      const repeat = openLot('0', '0.02', policy);
      repeat.portfolio.trades = 3;
      repeat.portfolio.openLotPrincipalCodec = units(principal);
      repeat.portfolio.feesPaidCodec = units('0.32');
      repeat.portfolio.holdings[XOR.address] = units(cash);
      repeat.portfolio.guardPeakCodec = units('11.1');
      expect(() => validateStrategy(repeat)).not.toThrow();
      repeat.strategy.quotePolicy = other;
      expect(() => validateStrategy(repeat)).toThrow('bots.errors.strategy');
    }
  );

  it.each([
    'smart-v6',
    'smart-v7',
    'smart-v8',
    'smart-v9',
    'smart-v10',
    'smart-v11',
    'smart-v12',
    'smart-v13',
    'smart-v14',
    'smart-v15',
    'smart-v16',
    'smart-v17',
    'smart-v18',
    'smart-v19',
    'smart-v20',
    'smart-v21',
    'smart-v22',
  ] as const)('requires an inclusion clock only on live %s inventory', (policy) => {
    const bot = openLot('0', '0', policy);
    expect(() => validateStrategy(bot)).not.toThrow();
    const empty = smartExecutionBot(now);
    empty.strategy.quotePolicy = policy;
    empty.portfolio.openLotBlockTime = now;
    empty.state.lastTradeAt = now;
    expect(() => validateStrategy(empty)).toThrow('bots.errors.strategy');
    delete bot.portfolio.openLotBlockTime;
    expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
    const legacy = openLot('0', '0', 'smart-v5');
    expect(() => validateStrategy(legacy)).not.toThrow();
    bot.strategy.quotePolicy = policy;
    bot.mode = 'paper';
    bot.network = bot.account = 'paper';
    delete bot.smartDenominator;
    expect(() => validateStrategy(bot)).not.toThrow();
  });

  it('restores a 39/40 repeat only at the exact v6 principal and keeps earlier opening amounts valid', () => {
    const repeat = openLot('0', '0.02', 'smart-v6');
    const p = repeat.portfolio;
    p.trades = 3;
    p.holdings[XOR.address] = units('8.08');
    p.feesPaidCodec = units('0.32');
    p.guardPeakCodec = units('10.15');
    p.openLotPrincipalCodec = units('1.95');
    expect(() => validateStrategy(repeat)).not.toThrow();
    for (const principal of ['1.949999999999999999', '1.950000000000000001']) {
      p.openLotPrincipalCodec = units(principal);
      expect(() => validateStrategy(repeat)).toThrow('bots.errors.strategy');
    }
    p.openLotPrincipalCodec = units('1.95');
    for (const policy of ['smart-v5', 'smart-v4', 'smart-v3', 'smart-v2', 'super-smart-orbit'] as const) {
      const earlier = structuredClone(repeat);
      earlier.strategy.quotePolicy = policy;
      if (policy !== 'smart-v5') delete earlier.portfolio.openLotBlockTime;
      expect(() => validateStrategy(earlier)).toThrow('bots.errors.strategy');
      const first = openLot('0', '0', policy);
      first.portfolio.openLotPrincipalCodec = units('1.95');
      first.portfolio.holdings[XOR.address] = units('7.95');
      expect(() => validateStrategy(first)).not.toThrow();
    }
  });

  it('binds a trimmed repeat to the reviewed version, current depth, verified cadence and both fee caps', () => {
    const bot = smartExecutionBot(now);
    bot.strategy.quotePolicy = 'smart-v6';
    bot.portfolio.trades = 2;
    bot.portfolio.guardPeakCodec = bot.portfolio.holdings[XOR.address] = units('10.15');
    bot.portfolio.feesPaidCodec = units('0.2');
    const earlier = structuredClone(bot);
    earlier.strategy.quotePolicy = 'smart-v5';
    expect(consentIdentity(earlier)).not.toEqual(consentIdentity(bot));
    const candles = smartCandles(now);
    candles.unshift({ ...candles[0], timestamp: candles[0].timestamp - HOUR });
    for (const [i, candle] of candles.entries()) candle.close = i >= 120 && (i % 8 === 4 || i === 168) ? '2' : '3';
    for (const invalid of [
      candles.slice(1),
      candles.map((c, i) => (i ? c : { ...c, timestamp: c.timestamp - HOUR })),
    ]) {
      expect(() => evaluateStrategy(bot, invalid, now, undefined, '4')).toThrow('bots.errors.history');
    }
    expect(evaluateStrategy(bot, candles, now).proposal.action).toBe('hold');
    const previous = evaluateStrategy(earlier, candles, now, undefined, '4');
    const deeper = evaluateStrategy(bot, candles, now, undefined, '3.99');
    const decision = evaluateStrategy(bot, candles, now, undefined, '4');
    expect(previous.proposal.amount).toBe('2');
    expect(deeper.proposal.amount).toBe('2');
    expect(decision.proposal).toEqual({ ...buy, amount: '1.95' });
    expect(decision.quoteReference).toMatchObject({ bufferPercent: 25n, budget: { impactBps: 400n } });
    bot.state = earlier.state = decision.state;
    const fill = {
      inputAsset: XOR.address,
      inputCodec: units('1.95'),
      outputAsset: DAI.address,
      outputCodec: units('1.6'),
      feeAsset: XOR.address,
      feeCodec: units('0.1'),
      priceImpactPercent: '2.64',
    };
    const clock = { at: now, expiresAt: bot.sessionExpiresAt };
    const admits = (patch: Partial<typeof fill> = {}, reference = decision.quoteReference) =>
      acceptsPaperQuote(bot, { ...fill, ...patch }, reference, undefined, clock);
    expect(admits()).toBe(true);
    expect(admits({}, previous.quoteReference)).toBe(false);
    expect(admits({}, deeper.quoteReference)).toBe(false);
    expect(admits({ inputCodec: units('2') })).toBe(false);
    expect(admits({ inputCodec: units('1.950000000000000001') })).toBe(false);
    expect(admits({ feeCodec: units('0.192500000000000001') })).toBe(false);
    expect(admits({ priceImpactPercent: '3.41' })).toBe(false);
    expect(acceptsPaperQuote(earlier, fill, decision.quoteReference, undefined, clock)).toBe(false);
  });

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

  it.each([
    ['smart-v7', '2.1'],
    ['smart-v8', '2.15'],
    ['smart-v9', '2.333333333333333333'],
    ['smart-v10', '2.333333333333333333'],
    ['smart-v11', '1.875'],
    ['smart-v12', '1.65'],
    ['smart-v13', '1.4'],
    ['smart-v14', '1.325'],
    ['smart-v15', '1.3'],
    ['smart-v16', '1.275'],
    ['smart-v17', '1.25'],
    ['smart-v18', '1.2325'],
    ['smart-v19', '1.215'],
    ['smart-v20', '1.19'],
    ['smart-v21', '1.18'],
    ['smart-v22', '1.18'],
  ] as const)(
    'only evaluates complete %s signals and admits a fresh bound at %s XOR without crediting a fill',
    (policy, amount) => {
      const bot = smartExecutionBot(now);
      bot.strategy.quotePolicy = policy;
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
      expect(decision.proposal).toEqual({ ...buy, amount });
      const fill = {
        inputAsset: XOR.address,
        inputCodec: units(amount),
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
      expect(allowed({ inputCodec: String(BigInt(units(amount)) + 1n) })).toBe(false);
      expect(allowed({ outputCodec: units('0.001') })).toBe(false);
      expect(evaluateStrategy(bot, candles, now + 1, undefined, '1').proposal.action).toBe('hold');
      expect(() => applyPaperFill(bot, fill)).toThrow('bots.errors.policy');
      expect(bot.portfolio.trades).toBe(0);
    }
  );

  it('stops new v11 purchases after a paid failure puts cash below start, keeping sales available', () => {
    const first = smartExecutionBot(now);
    first.strategy.quotePolicy = 'smart-v11';
    first.portfolio.failedFeesCodec = first.portfolio.feesPaidCodec = units('0.01');
    first.portfolio.holdings[XOR.address] = units('9.99');
    const action = () => evaluateStrategy(first, smartCandles(now), now, undefined, '1').proposal.action;
    expect(action()).toBe('hold');
    first.strategy.quotePolicy = 'smart-v10';
    expect(action()).toBe('buy');
    const open = openLot('0', '0.02', 'smart-v11');
    const at = now + 24 * HOUR;
    const decision = evaluateStrategy(open, smartCandles(at), at, undefined, '1');
    expect(decision.proposal).toEqual(sell);
    open.state = decision.state;
    const sale = (output: string) =>
      acceptsPaperQuote(
        open,
        {
          inputAsset: DAI.address,
          inputCodec: units('1.6'),
          outputAsset: XOR.address,
          outputCodec: units(output),
          feeAsset: XOR.address,
          feeCodec: units('0.1'),
          priceImpactPercent: '1',
        },
        undefined,
        undefined,
        { at, expiresAt: open.sessionExpiresAt }
      );
    expect(sale('2.095')).toBe(true);
    expect(sale('2.094999999999999999')).toBe(false);
  });

  it('reconstructs each pre-buy balance after failed orders and charges failed sale fees to the whole lot', () => {
    const first = smartExecutionBot(now);
    first.portfolio.failedFeesCodec = first.portfolio.feesPaidCodec = units('0.01');
    first.portfolio.holdings[XOR.address] = units('9.99');
    expect(() => validateStrategy(first)).not.toThrow();
    const bot = openLot('0.01', '0.02', 'smart-v10');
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
    const repeat = openLot('0', '0.02', 'smart-v10');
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

describe('Smart recovery sizing and partial exits', () => {
  /** Reproduce the reviewed opening and retain failed sale fees separately. */
  function recoveryLot(
    held: string,
    failed = '0',
    policy: 'smart-v7' | 'smart-v8' | 'smart-v9' | 'smart-v10' = 'smart-v7'
  ) {
    const bot = openLot('0', failed, policy);
    const principal = units(
      policy === 'smart-v9' || policy === 'smart-v10' ? '2.333333333333333333' : policy === 'smart-v7' ? '2.1' : '2.15'
    );
    bot.portfolio.holdings[DAI.address] = units(held);
    bot.portfolio.holdings[XOR.address] = (BigInt(units('9.9')) - BigInt(principal) - BigInt(units(failed))).toString();
    bot.portfolio.openLotPrincipalCodec = principal;
    return bot;
  }

  const portion = {
    inputAsset: DAI.address,
    inputCodec: units('0.7'),
    outputAsset: XOR.address,
    outputCodec: units('0.813815789473684212'),
    feeAsset: XOR.address,
    feeCodec: units('0.1'),
    priceImpactPercent: '5',
    fullSaleImpactPercent: '12.5',
  };

  it.each([
    ['smart-v8', '1.925', 'smart-v7'],
    ['smart-v9', '1.925', 'smart-v7'],
    ['smart-v10', '1.925', 'smart-v7'],
    ['smart-v9', '1.777777777777777777', 'smart-v8'],
    ['smart-v10', '1.777777777777777777', 'smart-v8'],
    ['smart-v11', '1.777777777777777777', 'smart-v8'],
    ['smart-v10', '1.875', 'smart-v9'],
    ['smart-v11', '1.875', 'smart-v9'],
  ] as const)(
    'restores the exact %s reduced opening at %s and its unsold portion only under eligible fees',
    (policy, amount, older) => {
      const bot = openLot('0', '0', policy);
      const p = bot.portfolio;
      const principal = (amount: string) => {
        p.openLotPrincipalCodec = units(amount);
        p.holdings[XOR.address] = String(BigInt(units('9.9')) - BigInt(units(amount)));
      };
      const size = BigInt(units(amount));
      for (const invalid of [size - 1n, size + 1n, BigInt(units('2.1')), BigInt(units('2.2'))]) {
        principal(fromCodec(invalid.toString(), 18));
        expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
      }
      principal(amount);
      p.holdings[DAI.address] = units('1.9');
      bot.research!.networkFeeXor = '0.14';
      expect(() => validateStrategy(bot)).not.toThrow();
      bot.research!.networkFeeXor = '0.140000000000000001';
      expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
      bot.research!.networkFeeXor = '0.1';
      bot.strategy.quotePolicy = older;
      expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
      bot.strategy.quotePolicy = policy;
      bot.mode = 'paper';
      bot.network = bot.account = 'paper';
      delete bot.smartDenominator;
      delete p.openLotBlockTime;
      const clock = { at: now + HOUR, expiresAt: bot.sessionExpiresAt };
      // A reduced opening cannot take an early partial loss.
      expect(acceptsPaperQuote(bot, portion, undefined, undefined, clock)).toBe(false);
      const firstSale = { ...portion, outputCodec: units('1.4') };
      expect(acceptsPaperQuote(bot, firstSale, undefined, undefined, clock)).toBe(true);
      bot.portfolio = applyPaperFill(bot, firstSale, undefined, clock.at);
      bot.state.lastTradeAt = clock.at;
      expect(bot.portfolio.openLotPrincipalCodec).toBe(units(amount));
      expect(bot.portfolio.holdings[DAI.address]).toBe(units('1.2'));
      expect(() => validateStrategy(structuredClone(bot))).not.toThrow();
      delete bot.research;
      expect(() => validateStrategy(structuredClone(bot))).not.toThrow();
      bot.strategy.quotePolicy = older;
      expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
    }
  );

  it.each(['smart-v8', 'smart-v9', 'smart-v10'] as const)(
    'charges failed attempts on a recovered %s sale and retains the ordinary target on early partials',
    (policy) => {
      const bot = openLot('0', '0.02', policy);
      bot.portfolio.openLotPrincipalCodec = units('1.925');
      bot.portfolio.holdings[XOR.address] = units('7.955');
      bot.portfolio.holdings[DAI.address] = units('1.9');
      const at = now + 6 * HOUR;
      bot.state.lastEvaluatedAt = at;
      bot.state.lastRuleObservationAt = Math.floor(at / HOUR) * HOUR;
      const clock = { at, expiresAt: bot.sessionExpiresAt, recoveredDip: true };
      const whole = {
        ...portion,
        inputCodec: units('1.9'),
        outputCodec: units('2.145'),
        fullSaleImpactPercent: undefined,
      };
      expect(acceptsPaperQuote(bot, whole, undefined, undefined, clock)).toBe(true);
      expect(acceptsPaperQuote(bot, whole, undefined, undefined, { ...clock, recoveredDip: false })).toBe(false);
      expect(
        acceptsPaperQuote(bot, { ...whole, outputCodec: units('2.144999999999999999') }, undefined, undefined, clock)
      ).toBe(false);
      expect(acceptsPaperQuote(bot, { ...portion, outputCodec: units('0.9') }, undefined, undefined, clock)).toBe(
        false
      );
      expect(acceptsPaperQuote(bot, { ...portion, outputCodec: units('0.95') }, undefined, undefined, clock)).toBe(
        true
      );
    }
  );

  it.each(['smart-v9', 'smart-v10'] as const)(
    'reserves the delayed %s partial for a 77/80 lot and charges every failed sale fee',
    (policy) => {
      const bot = openLot('0', '0.02', policy);
      const p = bot.portfolio;
      p.openLotPrincipalCodec = units('1.925');
      p.holdings[XOR.address] = units('7.955');
      p.holdings[DAI.address] = units('1.9');
      // Reconciliation happened late. The inclusion time still determines the partial window.
      bot.state.lastTradeAt = now + 4 * HOUR;
      const threshold = units('0.777401315789473685');
      const check = (age: number, outputCodec = threshold) => {
        const at = now + age;
        bot.state.lastEvaluatedAt = at;
        bot.state.lastRuleObservationAt = Math.floor(at / HOUR) * HOUR;
        return acceptsPaperQuote(bot, { ...portion, outputCodec }, undefined, undefined, {
          at,
          expiresAt: bot.sessionExpiresAt,
          recoveredDip: true,
        });
      };
      expect(check(24 * HOUR - 1)).toBe(false);
      expect(check(24 * HOUR)).toBe(true);
      expect(check(24 * HOUR, String(BigInt(threshold) - 1n))).toBe(false);
      expect(check(36 * HOUR)).toBe(true);
      expect(check(36 * HOUR + 1)).toBe(false);
      bot.strategy.quotePolicy = 'smart-v8';
      expect(check(24 * HOUR)).toBe(false);
      bot.strategy.quotePolicy = policy;
      p.openLotPrincipalCodec = units('1.777777777777777777');
      p.holdings[XOR.address] = units('8.102222222222222223');
      expect(() => validateStrategy(bot)).not.toThrow();
      expect(check(24 * HOUR)).toBe(false);
      const at = now + 6 * HOUR;
      bot.state.lastEvaluatedAt = at;
      bot.state.lastRuleObservationAt = Math.floor(at / HOUR) * HOUR;
      const whole = {
        ...portion,
        inputCodec: units('1.9'),
        outputCodec: units('1.997777777777777777'),
        fullSaleImpactPercent: undefined,
      };
      const clock = { at, expiresAt: bot.sessionExpiresAt, recoveredDip: true };
      expect(acceptsPaperQuote(bot, whole, undefined, undefined, clock)).toBe(false);
      expect(acceptsPaperQuote(bot, { ...whole, outputCodec: units('2.2') }, undefined, undefined, clock)).toBe(true);
    }
  );

  it.each([
    ['smart-v7', '1.9', '0.7', '12.5', '0.833815789473684212'],
    ['smart-v7', '1.5', '1', '6', '1.486666666666666667'],
    ['smart-v8', '1.9', '0.7', '12.5', '0.849934210526315790'],
    ['smart-v8', '1.5', '1', '6', '1.52'],
    ['smart-v9', '1.9', '0.7', '12.5', '0.916491228070175439'],
    ['smart-v10', '1.9', '0.7', '12.5', '0.916491228070175439'],
    ['smart-v9', '1.5', '1', '6', '1.642222222222222222'],
    ['smart-v10', '1.5', '1', '6', '1.642222222222222222'],
  ] as const)(
    'limits the %s first partial of %s DAI to one fee and one eighth of the sold principal',
    (policy, held, amount, impact, minimum) => {
      const bot = recoveryLot(held, '0.02', policy);
      const inputCodec = units(amount);
      const check = (age: number, outputCodec: string, change: Partial<typeof portion> = {}) => {
        const at = now + age;
        bot.state.lastEvaluatedAt = at;
        bot.state.lastRuleObservationAt = Math.floor(at / HOUR) * HOUR;
        return acceptsPaperQuote(
          bot,
          { ...portion, inputCodec, outputCodec, fullSaleImpactPercent: impact, ...change },
          undefined,
          undefined,
          { at, expiresAt: bot.sessionExpiresAt }
        );
      };
      const boundary = units(minimum);
      expect(check(HOUR - 1, boundary)).toBe(false);
      expect(check(HOUR, boundary)).toBe(true);
      expect(check(HOUR, (BigInt(boundary) - 1n).toString())).toBe(false);
      expect(check(HOUR, boundary, { priceImpactPercent: '5.01' })).toBe(false);
      expect(check(HOUR, boundary, { fullSaleImpactPercent: '5' })).toBe(false);
      expect(check(HOUR, units('2.3'), { inputCodec: units(held), fullSaleImpactPercent: undefined })).toBe(false);
      // A late receipt advances cooldown, while the block time controls this opportunity.
      bot.state.lastTradeAt = now + 5 * HOUR;
      expect(check(6 * HOUR, boundary)).toBe(true);
      expect(check(6 * HOUR + 1, boundary)).toBe(false);
      expect(check(6 * HOUR + 1, units('3'))).toBe(true);
      const consent = consentIdentity(bot);
      for (const other of ['smart-v6', 'smart-v7', 'smart-v8', 'smart-v9', 'smart-v10'] as const) {
        if (other === policy) continue;
        bot.strategy.quotePolicy = other;
        expect(consentIdentity(bot)).not.toEqual(consent);
        // The 7/6 opening size is shared, but a review must still bind its exact policy.
        if ((policy === 'smart-v9' && other === 'smart-v10') || (policy === 'smart-v10' && other === 'smart-v9'))
          expect(() => validateStrategy(bot)).not.toThrow();
        else expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
      }
    }
  );

  it.each([
    ['smart-v7', '0.813815789473684212', '1.250657894736842104'],
    ['smart-v8', '0.829934210526315790', '1.277302631578947368'],
    ['smart-v9', '0.896491228070175439', '1.367543859649122807'],
    ['smart-v10', '0.896491228070175439', '1.367543859649122807'],
  ] as const)(
    'recovers the %s cumulative target on a second partial and keeps the original purchase clock',
    (policy, paid, minimum) => {
      const bot = recoveryLot('1.9', '0', policy);
      bot.mode = 'paper';
      bot.network = bot.account = 'paper';
      delete bot.smartDenominator;
      delete bot.portfolio.openLotBlockTime;
      const clock = { at: now + HOUR, expiresAt: bot.sessionExpiresAt };
      const sale = { ...portion, outputCodec: units(paid) };
      expect(acceptsPaperQuote(bot, sale, undefined, undefined, clock)).toBe(true);
      bot.portfolio = applyPaperFill(bot, sale, undefined, clock.at);
      bot.state.lastTradeAt = clock.at;
      expect(bot.portfolio.openLotBoughtAt).toBe(now);
      const check = (output: string) =>
        acceptsPaperQuote(
          bot,
          {
            ...portion,
            inputCodec: units('0.6'),
            outputCodec: units(output),
            fullSaleImpactPercent: '7.5',
          },
          undefined,
          undefined,
          { ...clock, at: clock.at + HOUR }
        );
      expect(check(minimum)).toBe(true);
      expect(check(fromCodec(String(BigInt(units(minimum)) - 1n), 18))).toBe(false);
    }
  );

  it.each([
    ['smart-v9', '1.3', '1.9875'],
    ['smart-v10', '1.3', '1.4'],
    ['smart-v10', '2', '1.306315789473684211'],
  ] as const)(
    'requires the %s remainder to cover its minimum after receiving %s XOR and paying failed fees on both sides of the split',
    (policy, paid, minimum) => {
      const bot = openLot('0', '0.02', policy);
      const p = bot.portfolio;
      // The prior 0.02 fee follows the successful receipt. The next 0.03 is still outstanding.
      recordSmartSale(p, now, BigInt(units('1.9')), BigInt(units('0.7')), units(paid), units('0.1'), true, '12.5');
      p.trades = 2;
      p.holdings[DAI.address] = units('1.2');
      p.holdings[XOR.address] = String(BigInt(units('7.4')) + BigInt(units(paid)));
      p.failedFeesCodec = units('0.05');
      p.openLotFailedFeesCodec = units('0.03');
      p.feesPaidCodec = units('0.25');
      const at = now + 3 * HOUR;
      bot.state.lastTradeAt = now + HOUR;
      bot.state.lastEvaluatedAt = at;
      bot.state.lastRuleObservationAt = Math.floor(at / HOUR) * HOUR;
      expect(() => validateStrategy(structuredClone(bot))).not.toThrow();
      const accepts = (outputCodec: string, priceImpactPercent = '5') =>
        acceptsPaperQuote(
          bot,
          { ...portion, inputCodec: units('1.2'), outputCodec, fullSaleImpactPercent: undefined, priceImpactPercent },
          undefined,
          undefined,
          { at, expiresAt: bot.sessionExpiresAt }
        );
      // At the larger first payout, 75% of the remaining principal plus fees controls the minimum.
      expect(accepts(units(minimum))).toBe(true);
      expect(accepts(String(BigInt(units(minimum)) - 1n))).toBe(false);
      expect(accepts(units(minimum), '5.01')).toBe(false);
    }
  );

  it.each(['1.875', '1.777777777777777777'])(
    'restores the exact reduced v11 repeat at %s including a failed exit',
    (amount) => {
      const bot = openLot('0', '0.02', 'smart-v11');
      const p = bot.portfolio;
      p.trades = 3;
      p.feesPaidCodec = units('0.32');
      p.guardPeakCodec = units('10.1');
      const restore = (delta: bigint) => {
        const order = BigInt(units(amount)) + delta;
        p.openLotPrincipalCodec = order.toString();
        p.holdings[XOR.address] = String(BigInt(units('9.98')) - order);
        return () => validateStrategy(structuredClone(bot));
      };
      expect(restore(0n)).not.toThrow();
      expect(restore(-1n)).toThrow('bots.errors.strategy');
      expect(restore(1n)).toThrow('bots.errors.strategy');
      bot.strategy.quotePolicy = 'smart-v10';
      expect(restore(0n)).toThrow('bots.errors.strategy');
    }
  );

  it('restores only the exact v10 small repeat funded by the pre-buy balance after a failed sale', () => {
    const bot = openLot('0', '0.02', 'smart-v10');
    const p = bot.portfolio;
    p.trades = 3;
    p.feesPaidCodec = units('0.32');
    const restore = (gain: string, order = '2.025') => {
      const cash = BigInt(units('10')) + BigInt(units(gain));
      p.guardPeakCodec = String(cash);
      p.openLotPrincipalCodec = units(order);
      p.holdings[XOR.address] = String(cash - BigInt(units(order)) - BigInt(units('0.12')));
      return () => validateStrategy(structuredClone(bot));
    };
    expect(restore('0.024999999999999999')).toThrow('bots.errors.strategy');
    expect(restore('0.025')).not.toThrow();
    expect(restore('0.099999999999999999')).not.toThrow();
    expect(restore('0.1')).toThrow('bots.errors.strategy');
    expect(restore('0.025', '2.024999999999999999')).toThrow('bots.errors.strategy');
    expect(restore('0.025', '2.025000000000000001')).toThrow('bots.errors.strategy');
    const valid = restore('0.025');
    p.guardPeakCodec = units('10.024999999999999999');
    expect(valid).toThrow('bots.errors.strategy');
    delete p.guardPeakCodec;
    expect(valid).toThrow('bots.errors.policy');
    p.guardPeakCodec = units('10.025');
    bot.research!.networkFeeXor = '0.140000000000000001';
    expect(valid).toThrow('bots.errors.strategy');
    bot.research!.networkFeeXor = '0.14';
    expect(valid).not.toThrow();
    bot.strategy.quotePolicy = 'smart-v9';
    expect(valid).toThrow('bots.errors.strategy');
  });

  it.each(['smart-v7', 'smart-v8', 'smart-v9', 'smart-v10'] as const)(
    'restores a %s proceeds repeat despite a lower actual buy debit and failed sale',
    (policy) => {
      const bot = openLot('0', '0.02', policy);
      const p = bot.portfolio;
      p.trades = 3;
      p.holdings[XOR.address] = units('10.09');
      p.feesPaidCodec = units('0.31');
      p.guardPeakCodec = units('12.075');
      p.openLotPrincipalCodec = units('1.875');
      p.openLotFeeCodec = units('0.09');
      expect(() => validateStrategy(bot)).not.toThrow();
      const changed = structuredClone(bot);
      changed.strategy.quotePolicy = 'smart-v6';
      expect(() => validateStrategy(changed)).toThrow('bots.errors.strategy');
      changed.strategy.quotePolicy = policy;
      changed.research!.networkFeeXor = '0.09';
      expect(() => validateStrategy(changed)).toThrow('bots.errors.strategy');
      p.openLotPrincipalCodec = units('1.875000000000000001');
      expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
      p.openLotPrincipalCodec = units('1.875');
      p.holdings[XOR.address] = units('10.089999999999999999');
      expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
      p.openLotPrincipalCodec = units('1.75');
      p.holdings[XOR.address] = units('10.34');
      p.guardPeakCodec = units('12.2');
      expect(() => validateStrategy(bot)).not.toThrow();
    }
  );

  it.each(['smart-v7', 'smart-v8', 'smart-v9', 'smart-v10'] as const)(
    'permits a %s paper exit with implied historical fees only when the paid buy fee fits',
    (policy) => {
      const bot = openLot('0', '0', policy);
      bot.mode = 'paper';
      bot.account = bot.network = 'paper';
      delete bot.smartDenominator;
      delete bot.portfolio.openLotBlockTime;
      delete bot.research;
      const p = bot.portfolio;
      p.trades = 3;
      p.holdings[XOR.address] = units('10.1');
      p.guardPeakCodec = units('12.075');
      p.feesPaidCodec = units('0.3');
      p.openLotPrincipalCodec = units('1.875');
      const exit = { ...portion, inputCodec: units('1.6'), outputCodec: units('3'), fullSaleImpactPercent: undefined };
      expect(
        acceptsPaperQuote(bot, exit, undefined, undefined, { at: now + HOUR, expiresAt: bot.sessionExpiresAt })
      ).toBe(true);
      p.holdings[XOR.address] = units('9.999999999999999999');
      expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
      p.guardPeakCodec = units('12.2');
      p.holdings[XOR.address] = units('10.35');
      p.openLotPrincipalCodec = units('1.75');
      expect(() => validateStrategy(bot)).not.toThrow();
    }
  );
});

describe('Smart v3 constrained sales', () => {
  const half = {
    inputAsset: DAI.address,
    inputCodec: units('0.8'),
    outputAsset: XOR.address,
    outputCodec: units('1.63875'),
    feeAsset: XOR.address,
    feeCodec: units('0.1'),
    priceImpactPercent: '4.5',
    fullSaleImpactPercent: '7.5',
  };

  it('restores a 7/8 repeat only when realized gains cover principal and both reviewed fees', () => {
    const bot = openLot('0', '0', 'smart-v3');
    const p = bot.portfolio;
    p.trades = 3;
    p.feesPaidCodec = units('0.3');
    p.openLotPrincipalCodec = units('1.75');
    p.guardPeakCodec = units('11.95');
    p.holdings[XOR.address] = units('10.1');
    expect(() => validateStrategy(bot)).not.toThrow();
    bot.strategy.quotePolicy = 'smart-v2';
    expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
    bot.strategy.quotePolicy = 'smart-v3';
    p.holdings[XOR.address] = units('10.099999999999999999');
    expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
  });

  it('restores only the exact extra release approved by a low-impact Smart v3 signal', () => {
    const bot = openLot('0', '0', 'smart-v3');
    const p = bot.portfolio;
    p.trades = 3;
    p.feesPaidCodec = units('0.3');
    p.openLotPrincipalCodec = units('2.825');
    p.guardPeakCodec = units('11.1');
    p.holdings[XOR.address] = units('8.175');
    expect(() => validateStrategy(bot)).not.toThrow();
    bot.strategy.quotePolicy = 'smart-v2';
    expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
    bot.strategy.quotePolicy = 'smart-v3';
    p.openLotPrincipalCodec = units('2.825000000000000001');
    expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
  });

  it('checks both floors, held quantity, fees already spent, the two-fee reserve and the original age', () => {
    const bot = openLot('0.01', '0.02', 'smart-v3');
    const at = now + HOUR;
    bot.state = evaluateStrategy(bot, smartCandles(at), at, undefined, '1').state;
    const allowed = (patch: Partial<typeof half>) =>
      acceptsPaperQuote(bot, { ...half, ...patch }, undefined, undefined, { at, expiresAt: bot.sessionExpiresAt });
    expect(allowed({})).toBe(true);
    expect(allowed({ outputCodec: units('1.638749999999999999') })).toBe(false);
    expect(allowed({ fullSaleImpactPercent: undefined })).toBe(false);
    expect(allowed({ fullSaleImpactPercent: '5' })).toBe(false);
    expect(allowed({ priceImpactPercent: '5.000000000000000001' })).toBe(false);
    expect(allowed({ inputCodec: units('0.800000000000000001') })).toBe(false);
    const check = (output: string) =>
      smartSaleAllowed(bot, BigInt(half.inputCodec), BigInt(units(output)), BigInt(half.feeCodec), '4', '8');
    expect(check('1.05125')).toBe(true);
    expect(check('1.051249999999999999')).toBe(false);
    bot.portfolio.feesPaidCodec = units('1.800000000000000001');
    expect(check('2')).toBe(false);
  });

  it('rounds odd lots down once and protects the remainder and its buy time across a paper reload', () => {
    const bot = openLot('0', '0', 'smart-v3');
    bot.mode = 'paper';
    bot.portfolio.holdings[DAI.address] = units('1.600000000000000001');
    const at = now + 17 * HOUR;
    const clock = { at, expiresAt: bot.sessionExpiresAt };
    expect(acceptsPaperQuote(bot, half, undefined, undefined, clock)).toBe(true);
    bot.portfolio = structuredClone(applyPaperFill(bot, half));
    bot.state.lastTradeAt = at;
    expect(bot.portfolio.holdings[DAI.address]).toBe(units('0.800000000000000001'));
    expect(() => validateStrategy(bot)).not.toThrow();
    expect(() => applyPaperFill(bot, half)).toThrow('bots.errors.policy');
    const remainder = {
      ...half,
      inputCodec: units('0.800000000000000001'),
      outputCodec: units('1.325000000000000001'),
      fullSaleImpactPercent: undefined,
      priceImpactPercent: '3',
    };
    const exit = (time: number, outputCodec = remainder.outputCodec) =>
      acceptsPaperQuote(bot, { ...remainder, outputCodec }, undefined, undefined, { ...clock, at: time });
    expect(exit(at, units('2'))).toBe(false);
    expect(exit(at + HOUR, units('1.325'))).toBe(false);
    expect(exit(at + HOUR)).toBe(true);
    const changed = structuredClone(bot);
    changed.portfolio.partialSaleOutputCodec = '1';
    expect(() => validateStrategy(changed)).toThrow();
    bot.portfolio = applyPaperFill(bot, remainder);
    expect(bot.portfolio.stressedExit).toBe(true);
    expect(bot.portfolio.openLotDaiCodec).toBeUndefined();
    expect(bot.portfolio.trades).toBe(3);
    expect(evaluateStrategy(bot, smartCandles(at + 2 * HOUR), at + 2 * HOUR, undefined, '1').proposal.action).toBe(
      'hold'
    );
    const rebuy = { ...half, inputAsset: XOR.address, outputAsset: DAI.address, inputCodec: units('2') };
    expect(() => applyPaperFill(bot, rebuy)).toThrow('bots.errors.policy');
  });
});

describe('Smart v4 staged exits', () => {
  const sale = {
    inputAsset: DAI.address,
    inputCodec: units('0.7'),
    outputAsset: XOR.address,
    outputCodec: units('1.45'),
    feeAsset: XOR.address,
    feeCodec: units('0.1'),
    priceImpactPercent: '5',
    fullSaleImpactPercent: '12.5',
  };
  /** At 12.5% full impact exactly 0.7 of the 1.9 DAI position is eligible. */
  function stagedBot() {
    const bot = openLot('0', '0', 'smart-v4');
    bot.portfolio.holdings[DAI.address] = units('1.9');
    return bot;
  }

  it('retains the 90% opening step only for v4 and rejects an amended impact ceiling', () => {
    const bot = stagedBot();
    bot.portfolio.openLotPrincipalCodec = units('1.8');
    bot.portfolio.holdings[XOR.address] = units('8.1');
    expect(() => validateStrategy(bot)).not.toThrow();
    bot.policy.maxPriceImpactPercent = '6';
    expect(() => validateStrategy(bot)).toThrow();
    bot.policy.maxPriceImpactPercent = '4';
    bot.strategy.quotePolicy = 'smart-v3';
    expect(() => validateStrategy(bot)).toThrow();
  });

  it('requires fresh, exact full-impact evidence before pricing the selected input', () => {
    const bot = stagedBot();
    const whole = offer({ ...sell, amount: '1.9' }, '3.2', '3.6352');
    expect(maySplitSale(bot, whole)).toBe(true);
    expect(maySplitSale(bot, { ...whole, priceImpact: '-12.51' })).toBe(false);
    const portion = { ...sell, amount: '0.7', fullSaleImpactPercent: '12.5' };
    const quote = offer(portion, '1.7', '1.75');
    expect(passesPaperQuotePolicy(bot, portion, quote)).toBe(true);
    expect(() => assertQuote(bot, { ...portion, fullSaleImpactPercent: '12.51' }, quote)).toThrow();
    expect(() => assertQuote(bot, { ...portion, fullSaleImpactPercent: undefined }, quote)).toThrow();
  });

  it('reserves three fees and every required future close before starting the smaller split', () => {
    const bot = stagedBot();
    const input = BigInt(sale.inputCodec);
    const at = now + HOUR;
    const floor = Math.floor(at / HOUR) * HOUR;
    const allowed = () =>
      smartSaleAllowed(bot, input, BigInt(sale.outputCodec), BigInt(sale.feeCodec), '5', '12.5', at);
    expect(hasStagedExitTime(bot, input)).toBe(false);
    expect(hasStagedExitTime(bot, 0n, at)).toBe(false);
    bot.sessionExpiresAt = floor + 2 * HOUR;
    expect(allowed()).toBe(false);
    expect(hasStagedExitTime(bot, BigInt(units('0.95')), at)).toBe(true);
    bot.sessionExpiresAt++;
    expect(allowed()).toBe(true);
    bot.portfolio.feesPaidCodec = units('1.7');
    expect(allowed()).toBe(true);
    bot.portfolio.feesPaidCodec = units('1.700000000000000001');
    expect(allowed()).toBe(false);
  });

  it('credits only realized net receipts toward each cumulative minimum and retains the independent 75% floor', () => {
    const bot = stagedBot();
    bot.mode = 'paper';
    const at = now + HOUR;
    const check = (fill: typeof sale | Omit<typeof sale, 'fullSaleImpactPercent'>, time: number) =>
      acceptsPaperQuote(bot, fill, undefined, undefined, { at: time, expiresAt: bot.sessionExpiresAt });
    expect(check(sale, at)).toBe(true);
    bot.portfolio = applyPaperFill(bot, sale, undefined, at);
    bot.state.lastTradeAt = at;
    const second = { ...sale, inputCodec: units('0.6'), fullSaleImpactPercent: '8' };
    expect(check(second, at)).toBe(false);
    expect(() => applyPaperFill(bot, second, undefined, at)).toThrow('bots.errors.policy');
    expect(check(second, bot.sessionExpiresAt)).toBe(false);
    // The cumulative target for 13/19 of 3.0375 XOR subtracts exactly 1.35 settled XOR.
    const threshold = (BigInt(units('3.0375')) * 13n + 18n) / 19n - BigInt(units('1.25'));
    expect(check({ ...second, outputCodec: String(threshold) }, at + HOUR)).toBe(true);
    expect(check({ ...second, outputCodec: String(threshold - 1n) }, at + HOUR)).toBe(false);
    bot.portfolio = applyPaperFill(bot, { ...second, outputCodec: units('1.8') }, undefined, at + HOUR);
    bot.state.lastTradeAt = at + HOUR;
    expect(() => validateStrategy(bot)).not.toThrow();
    const final = { ...second, fullSaleImpactPercent: undefined, priceImpactPercent: '3' };
    const floor = (BigInt(units('1.8625')) * 6n + 18n) / 19n + BigInt(units('0.1'));
    expect(check({ ...final, outputCodec: String(floor) }, at + 2 * HOUR)).toBe(true);
    expect(check({ ...final, outputCodec: String(floor - 1n) }, at + 2 * HOUR)).toBe(false);
    expect(check({ ...second, inputCodec: units('0.3') }, at + 2 * HOUR)).toBe(false);
    const closed = applyPaperFill(bot, final, undefined, at + 2 * HOUR);
    expect(closed.openLotDaiCodec).toBeUndefined();
    expect(closed.stressedExit).toBe(true);
  });
});

describe('direct Smart SDK quote checks', () => {
  it('requires a verified whole sale above 5% before requesting one exact half', () => {
    const bot = openLot('0', '0', 'smart-v3');
    const ordinary = offer(sell, '3.2', '3.21');
    const blocked = offer(sell, '3.2', '3.45');
    expect(maySplitSale(bot, blocked)).toBe(true);
    expect(maySplitSale(bot, ordinary)).toBe(false);
    expect(maySplitSale(bot, { ...ordinary, priceImpact: '-5.01' })).toBe(false);
    expect(() => maySplitSale(bot, { ...blocked, minMaxCodec: '1' })).toThrow();
    const half = { ...sell, amount: '0.8' };
    const quote = offer(half, '1.8', '1.85');
    expect(passesPaperQuotePolicy(bot, half, quote)).toBe(true);
    bot.strategy.quotePolicy = 'smart-v2';
    expect(maySplitSale(bot, blocked)).toBe(false);
    expect(() => passesPaperQuotePolicy(bot, half, quote)).toThrow('bots.errors.policy');
  });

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
    for (const proposal of [
      buy,
      { ...buy, amount: '2.333333333333333333' },
      { ...buy, amount: '1.777777777777777777' },
      { ...buy, amount: '1.875' },
      { ...buy, amount: '1.4' },
      { ...buy, amount: '1.325' },
      sell,
    ]) {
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
    expect(passesPaperQuotePolicy(bot, sell, { ...quote, priceImpact: '-4.01' })).toBe(true);
    expect(passesPaperQuotePolicy(bot, sell, { ...quote, priceImpact: '-5' })).toBe(true);
    expect(passesPaperQuotePolicy(bot, sell, { ...quote, priceImpact: '-5.000000000000000001' })).toBe(false);
    const legacy = openLot('0', '0', 'smart-v2');
    expect(passesPaperQuotePolicy(legacy, sell, { ...quote, priceImpact: '-4.01' })).toBe(false);
  });
});

it('carries the v20 opening signal into quote validation and charges an asymmetric sale fee exactly', () => {
  const bot = openLot('0', '0', 'smart-v20');
  const at = now + 9 * HOUR;
  const bars = smartCandles(at);
  bars[bars.length - 48].close = '3';
  const decision = evaluateStrategy(bot, bars, at, undefined, '1');
  expect(decision.proposal).toEqual(sell);
  expect(decision.reboundRoom).toBe(true);
  expect(decision.saleTrend).toBe(false);
  bot.state = decision.state;
  const sale = (output: string, room = decision.reboundRoom) =>
    acceptsPaperQuote(
      bot,
      {
        inputAsset: DAI.address,
        inputCodec: units(sell.amount),
        outputAsset: XOR.address,
        outputCodec: units(output),
        feeAsset: XOR.address,
        feeCodec: units('0.099'),
        priceImpactPercent: '1',
      },
      undefined,
      undefined,
      { at, expiresAt: bot.sessionExpiresAt, saleTrend: decision.saleTrend, reboundRoom: room }
    );
  expect(sale('1.787')).toBe(true);
  expect(sale('1.786999999999999999')).toBe(false);
  expect(sale('1.786999999999999999', false)).toBe(true);
});

it('freezes the last-day v21 range before quoting a whole opening and preserves the exact threshold', () => {
  const bot = openLot('0', '0', 'smart-v21');
  const at = now + 8 * HOUR;
  const candles = smartCandles(at);
  candles[candles.length - 24].close = '3';
  const decision = evaluateStrategy(bot, candles, at, undefined, '1');
  expect(decision.proposal).toEqual(sell);
  expect(decision.openingDayWide).toBe(true);
  bot.state = decision.state;
  const quote = (amount: string, wide = decision.openingDayWide) =>
    acceptsPaperQuote(
      bot,
      {
        inputAsset: DAI.address,
        inputCodec: units(sell.amount),
        outputAsset: XOR.address,
        outputCodec: units(amount),
        feeAsset: XOR.address,
        feeCodec: units('0.113'),
        priceImpactPercent: '1',
      },
      undefined,
      undefined,
      { at, expiresAt: bot.sessionExpiresAt, saleTrend: decision.saleTrend, openingDayWide: wide }
    );
  expect(quote('2.032')).toBe(true);
  expect(quote('2.031999999999999999')).toBe(false);
  expect(quote('2.031999999999999999', false)).toBe(true);
});
