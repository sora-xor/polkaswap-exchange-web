import { FPNumber } from '@/lib/substrate/math';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { describe, expect, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import {
  acceptsPaperQuote,
  applyPaperFill,
  checksSaleMinimum,
  copyStrategyConfig,
  decimalRatio,
  evaluateStrategy,
  parseBotPrice,
  portfolioPerformance,
  requiredStrategyCandles,
  ruleCloseConsumed,
  runBacktest,
  sellKeepsBreakEven,
  validateStrategy,
  valuePortfolio,
} from '@/features/bot-trading/engine';
import type { BacktestTrade, BotCandle, BotDefinition } from '@/features/bot-trading/types';
import { proposalInput } from '@/features/bot-trading/policy';
import { illustrativeRuleCandles } from '@/features/bot-trading/rule-flow';
import { ruleRecipe } from '@/features/bot-trading/rule-recipes';

const base = { address: 'base', symbol: 'XOR', decimals: 6 };
const quote = { address: 'quote', symbol: 'VAL', decimals: 6 };
function createBot(): BotDefinition {
  return {
    version: 1,
    id: 'bot',
    name: 'test',
    mode: 'paper',
    status: 'idle',
    account: 'alice',
    network: 'sora',
    assetIn: { ...base },
    assetOut: { ...quote },
    strategy: {
      kind: 'dca',
      amount: '10',
      intervalMs: 1000,
      threshold: '2',
      direction: 'below',
      fastWindow: 1,
      slowWindow: 2,
      prompt: '',
    },
    policy: {
      maxTradeCodec: { base: '100000000', quote: '100000000' },
      slippagePercent: '1',
      maxPriceImpactPercent: '5',
      feeAsset: { ...base },
      feeBudgetCodec: '10000000',
      sessionDurationMs: 3600000,
    },
    portfolio: {
      initial: { base: '100000000', quote: '0' },
      holdings: { base: '100000000', quote: '0' },
      feesPaidCodec: '0',
      trades: 0,
    },
    state: { lastTradeAt: 0, lastEvaluatedAt: 0 },
    provider: 'openai',
    model: '',
    endpoint: '',
    createdAt: 0,
    sessionExpiresAt: 0,
    activity: [],
    equity: [],
    apiUsage: { requests: 0, inputTokens: 0, outputTokens: 0 },
  };
}
const candles = (prices: string[]): BotCandle[] => prices.map((close, i) => ({ close, timestamp: (i + 1) * 1000 }));
const fill = {
  inputAsset: 'base',
  inputCodec: '10000000',
  outputAsset: 'quote',
  outputCodec: '5000000',
  feeAsset: 'base',
  feeCodec: '1000000',
};

describe('bot strategy evaluation', () => {
  it.each([undefined, 'closed-hour', 'live-price'] as const)(
    'preserves explicit SMA signal timing %s',
    (signalTiming) => {
      const bot = createBot();
      bot.strategy.kind = 'sma';
      if (signalTiming !== undefined) bot.strategy.signalTiming = signalTiming;
      expect(() => validateStrategy(bot)).not.toThrow();
      expect(copyStrategyConfig(bot.strategy)).toEqual(bot.strategy);
      expect(Object.hasOwn(copyStrategyConfig(bot.strategy), 'signalTiming')).toBe(signalTiming !== undefined);
    }
  );

  it('rejects invalid signal timing and timing on other strategies at copying and evaluation boundaries', () => {
    for (const strategy of [
      { ...createBot().strategy, signalTiming: 'live-price' as const },
      { ...createBot().strategy, kind: 'sma' as const, signalTiming: 'each-second' as 'live-price' },
    ]) {
      expect(() => copyStrategyConfig(strategy)).toThrow('bots.errors.strategy');
      expect(() => evaluateStrategy({ ...createBot(), strategy }, candles(['2']), 1000)).toThrow(
        'bots.errors.strategy'
      );
    }
  });

  it('consumes a live SMA quote once even if a repeated payload changes price or arrives out of order', () => {
    const bot = createBot();
    bot.strategy.kind = 'sma';
    bot.strategy.signalTiming = 'live-price';
    const first = evaluateStrategy(bot, candles(['2', '1']), 2000);
    bot.state = first.state;
    expect(bot.state.lastLiveObservationAt).toBe(2000);
    expect(evaluateStrategy(bot, candles(['2', '3']), 3000).proposal.action).toBe('hold');
    expect(
      evaluateStrategy(
        bot,
        [
          { timestamp: 500, close: '2' },
          { timestamp: 1500, close: '3' },
        ],
        3000
      ).proposal.action
    ).toBe('hold');
    const crossed = evaluateStrategy(
      bot,
      [
        { timestamp: 1000, close: '2' },
        { timestamp: 3000, close: '3' },
      ],
      3000
    );
    expect(crossed.proposal.action).toBe('buy');
    expect(crossed.state.lastLiveObservationAt).toBe(3000);
    expect(() =>
      evaluateStrategy({ ...bot, state: { ...bot.state, lastLiveObservationAt: NaN } }, candles(['2', '3']), 3000)
    ).toThrow('bots.errors.strategy');
  });

  it('keeps historical backtests on their supplied hourly execution timestamps for live-price SMA', () => {
    const bot = createBot();
    bot.strategy.kind = 'sma';
    const hourly = candles(['3', '2', '1', '4', '5', '1', '2']).map((candle) => ({
      ...candle,
      timestamp: candle.timestamp * 3600,
    }));
    const options = { slippagePercent: '0', feeCodec: '0' };
    const history = { candles: hourly, missing: 0, denominationVerified: true };
    const closed = runBacktest(bot, history, options);
    bot.strategy.signalTiming = 'live-price';
    expect(runBacktest(bot, history, options)).toEqual(closed);
  });

  const rulesBot = () => {
    const bot = createBot();
    bot.strategy.kind = 'rules';
    bot.strategy.rules = {
      version: 1,
      entry: { operator: 'all', conditions: [{ kind: 'trend', window: 2, direction: 'above' }] },
      exit: null,
    };
    return bot;
  };

  it('consumes each ready rule observation once, while incomplete windows remain eligible', () => {
    const bot = rulesBot();
    const warmup = evaluateStrategy(bot, candles(['1']), 1000);
    expect(warmup.proposal.reason).toBe('bots.events.warmup');
    expect(warmup.state.lastRuleObservationAt).toBeUndefined();
    const first = evaluateStrategy({ ...bot, state: warmup.state }, candles(['1', '2', '3', '1']), 3000);
    expect(first.proposal.action).toBe('buy');
    expect(first.state.lastRuleObservationAt).toBe(3000);
    const duplicate = evaluateStrategy({ ...bot, state: first.state }, candles(['1', '2', '3']), 3500);
    expect(duplicate.proposal.action).toBe('hold');
    const next = evaluateStrategy({ ...bot, state: duplicate.state }, candles(['1', '2', '3', '4']), 4000);
    expect(next.proposal.action).toBe('buy');
    expect(next.state.lastRuleObservationAt).toBe(4000);
  });

  it('reports a consumed rule close exactly when an evaluation could only hold', () => {
    const bot = rulesBot();
    expect(ruleCloseConsumed(bot, candles(['1', '2', '3']), 3000)).toBe(false);
    const consumed = { ...bot, state: evaluateStrategy(bot, candles(['1', '2', '3']), 3000).state };
    expect(ruleCloseConsumed(consumed, candles(['1', '2', '3']), 3500)).toBe(true);
    expect(evaluateStrategy(consumed, candles(['1', '2', '3']), 3500).proposal.reason).toBe('bots.events.noSignal');
    // A newer close counts only once it has completed at `now`.
    expect(ruleCloseConsumed(consumed, candles(['1', '2', '3', '4']), 3999)).toBe(true);
    expect(ruleCloseConsumed(consumed, candles(['1', '2', '3', '4']), 4000)).toBe(false);
    const dca = { ...consumed, strategy: { ...consumed.strategy, kind: 'dca' as const } };
    expect(ruleCloseConsumed(dca, candles(['1', '2', '3']), 3500)).toBe(false);
  });

  it('consumes rule closes blocked by cooldown and never retries that close after the interval', () => {
    const bot = rulesBot();
    bot.state.lastTradeAt = 2500;
    const blocked = evaluateStrategy(bot, candles(['1', '2', '3']), 3000);
    expect(blocked.proposal.reason).toBe('bots.events.interval');
    expect(blocked.state.lastRuleObservationAt).toBe(3000);
    expect(evaluateStrategy({ ...bot, state: blocked.state }, candles(['1', '2', '3']), 4000).proposal.action).toBe(
      'hold'
    );
  });

  it('gives matching exits precedence and caps sells at actual holdings without shorting', () => {
    const bot = rulesBot();
    bot.strategy.rules!.exit = { operator: 'any', conditions: [{ kind: 'trend', window: 2, direction: 'above' }] };
    expect(evaluateStrategy(bot, candles(['1', '2', '3']), 3000).proposal.reason).toBe('bots.events.noAllocation');
    bot.portfolio.holdings.quote = '1234567';
    expect(evaluateStrategy(bot, candles(['1', '2', '3']), 3000).proposal).toEqual({
      action: 'sell',
      amount: '1.234567',
      reason: 'bots.rules.exitMatch',
    });
  });

  it.each(['paper', 'live'] as const)('caps a %s rule sale at the approved output limit', (mode) => {
    const bot = rulesBot();
    bot.mode = mode;
    bot.strategy.rules!.exit = { operator: 'any', conditions: [{ kind: 'trend', window: 2, direction: 'above' }] };
    bot.portfolio.holdings.quote = '9000000';
    bot.policy.maxTradeCodec.quote = '1234567';
    const { proposal } = evaluateStrategy(bot, candles(['1', '2']), 2000);
    expect(proposal).toEqual({ action: 'sell', amount: '1.234567', reason: 'bots.rules.exitMatch' });
    expect(proposalInput(bot, proposal).inputCodec).toBe('1234567');
    expect(() => proposalInput(bot, { ...proposal, amount: '1.234568' })).toThrow('bots.errors.policy');
    expect(bot.portfolio.holdings.quote).toBe('9000000');
  });

  it('fills a capped sale at the next close and leaves the remaining inventory and fee reserve intact', () => {
    const bot = createBot();
    bot.strategy.kind = 'threshold';
    bot.strategy.direction = 'above';
    bot.policy.maxTradeCodec.quote = '1234567';
    bot.portfolio.initial.quote = '9000000';
    const result = runBacktest(
      bot,
      { candles: candles(['2', '3']), missing: 0, denominationVerified: true },
      { slippagePercent: '0', feeCodec: '100000' }
    );
    expect(result.portfolio).toMatchObject({
      trades: 1,
      holdings: { base: '103603701', quote: '7765433' },
      feesPaidCodec: '100000',
    });
  });

  it('skips an ordinary capped sale whose entire payout would go to the network fee', () => {
    const bot = createBot();
    bot.strategy.kind = 'threshold';
    bot.strategy.direction = 'above';
    bot.strategy.threshold = '0.01';
    bot.policy.maxTradeCodec.quote = '1000000';
    bot.portfolio.initial.quote = '9000000';
    const result = runBacktest(
      bot,
      { candles: candles(['0.02', '0.02', '0.1', '0.100001']), missing: 0, denominationVerified: true },
      { slippagePercent: '0', feeCodec: '100000' }
    );
    expect(result.portfolio).toMatchObject({
      trades: 1,
      holdings: { base: '100000001', quote: '8000000' },
      feesPaidCodec: '100000',
    });
  });

  it.each(['goal', 'campaign'])('keeps the reviewed %s sale size for separate admission checks', (kind) => {
    const bot = createBot();
    if (kind === 'campaign') bot.discoveryCampaignId = 'campaign';
    else bot.goal = { title: 'Goal', targetReturnPercent: '5', maxLossPercent: '10', durationMs: 3600000 };
    bot.strategy.kind = 'sma';
    bot.state.previousSignal = 1;
    bot.portfolio.holdings.quote = '9000000';
    bot.policy.maxTradeCodec.quote = '1234567';
    const { proposal } = evaluateStrategy(bot, candles(['3', '2']), 2000);
    expect(proposal).toMatchObject({ action: 'sell', amount: '5' });
    expect(() => proposalInput(bot, proposal)).toThrow('bots.errors.policy');
  });

  it('copies canonical rule trees and rejects missing or misplaced conditions', () => {
    const bot = rulesBot();
    const detached = copyStrategyConfig(bot.strategy);
    expect(detached.rules).toEqual(bot.strategy.rules);
    expect(detached.rules).not.toBe(bot.strategy.rules);
    expect(detached.rules!.entry.conditions[0]).not.toBe(bot.strategy.rules!.entry.conditions[0]);
    expect(requiredStrategyCandles(bot.strategy)).toBe(2);
    expect(() => copyStrategyConfig({ ...bot.strategy, rules: undefined })).toThrow();
    expect(() => copyStrategyConfig({ ...bot.strategy, kind: 'dca' })).toThrow('bots.errors.strategy');
  });

  it('preserves the maximum restoring warmup and filters future observations before regression', () => {
    const bot = rulesBot();
    bot.strategy.rules!.entry.conditions = [{ kind: 'restoring', window: 200, direction: 'above', threshold: '0' }];
    const history = illustrativeRuleCandles(203, 'restoring');
    expect(requiredStrategyCandles(bot.strategy)).toBe(202);
    const incomplete = evaluateStrategy(bot, history, history[200].timestamp);
    expect(incomplete.proposal.reason).toBe('bots.events.warmup');
    expect(incomplete.state.lastRuleObservationAt).toBeUndefined();
    const ready = evaluateStrategy({ ...bot, state: incomplete.state }, history, history[201].timestamp);
    expect(ready.proposal.action).toBe('buy');
    expect(ready.state.lastRuleObservationAt).toBe(history[201].timestamp);
    expect(ready).toEqual(
      evaluateStrategy({ ...bot, state: incomplete.state }, history.slice(0, 202), history[201].timestamp)
    );
  });

  it('holds unavailable restoring estimates without consuming the observation and recovers after a cadence gap', () => {
    const bot = rulesBot();
    bot.strategy.rules!.entry.conditions = [{ kind: 'restoring', window: 3, direction: 'above', threshold: '0' }];
    const history = candles(['140', '120', '110', '105', '100', '105', '107.5', '108.75', '109.375']).map(
      (candle, index) => ({
        ...candle,
        timestamp: candle.timestamp + (index >= 4 ? 1 : 0),
      })
    );
    for (const index of [4, 5, 6, 7]) {
      const unavailable = evaluateStrategy(bot, history, history[index].timestamp);
      expect(unavailable.proposal.reason).toBe('bots.events.warmup');
      expect(unavailable.state.lastRuleObservationAt).toBeUndefined();
      bot.state = unavailable.state;
    }
    const recovered = evaluateStrategy(bot, history, history[8].timestamp);
    expect(recovered.proposal.action).toBe('buy');
    expect(recovered.state.lastRuleObservationAt).toBe(history[8].timestamp);
  });

  it('fills both spring buys and sells on the following authored close without conflicting guard deadlocks', () => {
    const bot = rulesBot();
    bot.strategy.rules = ruleRecipe('spring');
    const history = illustrativeRuleCandles(97, 'restoring');
    const trades: BacktestTrade[] = [];
    const result = runBacktest(
      bot,
      { candles: history, missing: 0, denominationVerified: true },
      {
        slippagePercent: '0',
        feeCodec: '0',
        onTrade: (trade) => trades.push({ ...trade }),
      }
    );
    expect(trades[0].action).toBe('buy');
    expect(trades.some(({ action }) => action === 'sell')).toBe(true);
    expect(trades[0].timestamp).toBe(history[63].timestamp);
    expect(trades[0].price).toBe('98');
    expect(result.trades).toBe(trades.length);
    expect(bot.portfolio.holdings.quote).toBe('0');
    expect(bot.state.lastRuleObservationAt).toBeUndefined();
  });

  it('keeps a price ratio below twenty decimal places representable', () => {
    expect(
      decimalRatio(new FPNumber('0.000000000000000000000000000000000002', 36), new FPNumber('2', 36)).toString()
    ).toBe('0.000000000000000000000000000000000001');
    expect(() => decimalRatio(new FPNumber('1'), new FPNumber('0'))).toThrow();
  });
  it('schedules a buy without recording an unexecuted trade', () => {
    const bot = createBot();
    const result = evaluateStrategy(bot, candles(['2']), 1000);
    expect(result.proposal).toMatchObject({ action: 'buy', amount: '10' });
    expect(result.state).toEqual({ lastEvaluatedAt: 1000, lastTradeAt: 0 });
    expect(bot.state.lastEvaluatedAt).toBe(0);
  });
  it('does not trade before the interval or without observable data', () => {
    const bot = createBot();
    bot.state.lastTradeAt = 1000;
    expect(evaluateStrategy(bot, candles(['2']), 1500).proposal.action).toBe('hold');
    expect(evaluateStrategy(bot, candles(['2']), 2000).proposal.action).toBe('buy');
    expect(evaluateStrategy(bot, [], 2000).proposal.action).toBe('hold');
  });
  it('ignores future candles in a threshold signal', () => {
    const bot = createBot();
    bot.strategy.kind = 'threshold';
    expect(evaluateStrategy(bot, candles(['3', '1']), 1000).proposal.action).toBe('hold');
    expect(evaluateStrategy(bot, candles(['3', '1']), 2000).proposal.action).toBe('buy');
  });
  it('sells only allocated quote tokens when an upper price trigger is reached', () => {
    const bot = createBot();
    bot.strategy.kind = 'threshold';
    bot.strategy.direction = 'above';
    bot.portfolio.holdings.quote = '1250000';
    expect(evaluateStrategy(bot, candles(['3']), 1000).proposal).toMatchObject({ action: 'sell', amount: '1.25' });
    bot.portfolio.holdings.quote = '0';
    expect(evaluateStrategy(bot, candles(['3']), 1000).proposal.action).toBe('hold');
  });
  it('never sells an output-token fee reserve and sizes earned output above its unspent floor', () => {
    const bot = createBot();
    bot.strategy.kind = 'threshold';
    bot.strategy.direction = 'above';
    bot.policy.feeAsset = bot.assetOut;
    bot.portfolio.holdings.quote = bot.policy.feeBudgetCodec;
    expect(evaluateStrategy(bot, candles(['3']), 1000).proposal.reason).toBe('bots.events.noAllocation');
    bot.portfolio.feesPaidCodec = '1000000';
    bot.portfolio.holdings.quote = '10000001';
    expect(evaluateStrategy(bot, candles(['3']), 1000).proposal).toMatchObject({
      action: 'sell',
      amount: '1.000001',
    });
  });
  it('holds an exact requested buy when it would consume the input-token reserve', () => {
    const bot = createBot();
    bot.portfolio.holdings.base = '19999999';
    expect(evaluateStrategy(bot, candles(['3']), 1000).proposal.reason).toBe('bots.events.noAllocation');
    bot.portfolio.holdings.base = '20000000';
    expect(evaluateStrategy(bot, candles(['3']), 1000).proposal).toMatchObject({ action: 'buy', amount: '10' });
    expect(bot.strategy.amount).toBe('10');
  });
  it('rounds quote-token sell sizes down instead of overspending fractional base units', () => {
    const bot = createBot();
    bot.strategy.kind = 'threshold';
    bot.strategy.direction = 'above';
    bot.portfolio.holdings.quote = '100000000';
    expect(evaluateStrategy(bot, candles(['3']), 1000).proposal.amount).toBe('3.333333');
  });
  it('waits for an actual SMA crossover and emits once', () => {
    const bot = createBot();
    bot.strategy.kind = 'sma';
    expect(evaluateStrategy(bot, candles(['2']), 1000).proposal.action).toBe('hold');
    const initial = evaluateStrategy(bot, candles(['2', '1']), 2000);
    expect(initial.proposal.action).toBe('hold');
    bot.state = initial.state;
    const crossed = evaluateStrategy(bot, candles(['2', '1', '3']), 3000);
    expect(crossed.proposal.action).toBe('buy');
    bot.state = crossed.state;
    expect(evaluateStrategy(bot, candles(['2', '1', '3']), 3000).proposal.action).toBe('hold');
  });
  it('preserves the prior nonzero SMA side at equality and sells on a bearish cross', () => {
    const bot = createBot();
    bot.strategy.kind = 'sma';
    bot.state.previousSignal = 1;
    bot.portfolio.holdings.quote = '10000000';
    bot.state = evaluateStrategy(bot, candles(['2', '2']), 2000).state;
    expect(bot.state.previousSignal).toBe(1);
    expect(evaluateStrategy(bot, candles(['2', '2', '1']), 3000).proposal.action).toBe('sell');
  });
  it('requires external proposals for AI instead of fabricating signals', () => {
    const bot = createBot();
    bot.strategy.kind = 'ai';
    expect(evaluateStrategy(bot, candles(['2']), 1000).proposal.action).toBe('hold');
  });
  it('rejects duplicate times, malformed prices, invalid windows and sub-base-unit sizes', () => {
    const bot = createBot();
    expect(() =>
      evaluateStrategy(
        bot,
        [
          { timestamp: 1, close: '2' },
          { timestamp: 1, close: '3' },
        ],
        1
      )
    ).toThrow('bots.errors.history');
    for (const price of ['NaN', 'Infinity', '-1', '0', '1e-5', ' 2', 2])
      expect(() => parseBotPrice(price as string)).toThrow();
    bot.strategy.kind = 'sma';
    bot.strategy.fastWindow = bot.strategy.slowWindow;
    expect(() => evaluateStrategy(bot, candles(['2']), 1000)).toThrow('bots.errors.strategy');
    bot.strategy.kind = 'dca';
    bot.strategy.amount = '0.0000001';
    expect(() => evaluateStrategy(bot, candles(['2']), 1000)).toThrow('bots.errors.amount');
  });
});

describe('XOR-funded rule round trips', () => {
  const xor = (amount: string) => toCodec(amount, XOR.decimals);
  const dai = (amount: string) => toCodec(amount, DAI.decimals);

  /** Enter on a falling DAI price in XOR and exit on a rise. */
  function roundTrip(): BotDefinition {
    const bot = createBot();
    bot.assetIn = XOR;
    bot.assetOut = DAI;
    bot.policy.feeAsset = XOR;
    bot.policy.feeBudgetCodec = xor('2');
    bot.policy.maxTradeCodec = { [XOR.address]: xor('2'), [DAI.address]: dai('10') };
    bot.portfolio.initial = { [XOR.address]: xor('10'), [DAI.address]: '0' };
    bot.portfolio.holdings = { ...bot.portfolio.initial };
    bot.research = {
      version: 1,
      source: 'historical',
      testedAt: 1,
      startAt: 0,
      endAt: 1,
      coverage: 1,
      validation: 'none',
      trainPercent: 50,
      folds: 2,
      optimized: false,
      returnPercent: '0',
      drawdownPercent: '0',
      trades: 0,
      networkFeeXor: '0.1',
      sellNetworkFeeXor: '0.2',
      swapFeePercent: '0',
      sellSwapFeePercent: '0',
      priceImpactPercent: '0',
      sellPriceImpactPercent: '0',
    };
    bot.strategy = {
      ...bot.strategy,
      amount: '2',
      kind: 'rules',
      positionMode: 'round-trip',
      rules: {
        version: 1,
        entry: { operator: 'all', conditions: [{ kind: 'trend', window: 2, direction: 'below' }] },
        exit: { operator: 'all', conditions: [{ kind: 'trend', window: 2, direction: 'above' }] },
      },
    };
    return bot;
  }

  /** A rise from 90% to 108% of the same average gives 20% gross room for costs. */
  function bandBot(): BotDefinition {
    const bot = roundTrip();
    bot.policy.slippagePercent = '0';
    bot.strategy.rules!.entry.conditions = [{ kind: 'deviation', window: 2, direction: 'below', threshold: '-10' }];
    bot.strategy.rules!.exit!.conditions = [{ kind: 'deviation', window: 2, direction: 'above', threshold: '8' }];
    return bot;
  }

  /** Buy below a two-hour mean and check fresh sale quotes on each subsequent completed close. */
  function targetBot(): BotDefinition {
    const bot = bandBot();
    bot.strategy.exitFloor = 'quote-target';
    bot.strategy.rules!.exit = null;
    return bot;
  }

  /** One 2 XOR lot with an independent purchase time and paper session deadline. */
  function sessionTarget(): BotDefinition {
    const bot = targetBot();
    bot.strategy.quotePolicy = 'session-swing';
    bot.strategy.rules!.entry.conditions = [{ kind: 'deviation', window: 168, direction: 'below', threshold: '50' }];
    return bot;
  }

  /** A 2 XOR initial purchase with up to 1 XOR of additional settled proceeds. */
  function flexTarget(): BotDefinition {
    const bot = sessionTarget();
    bot.strategy.quotePolicy = 'super-smart-flex';
    bot.strategy.amount = '3';
    bot.policy.maxTradeCodec[XOR.address] = xor('3');
    return bot;
  }

  it('requires a canonical reviewed Flex cap, an exact paper pair and a consistent lot ledger', () => {
    const bot = flexTarget();
    expect(() => validateStrategy(bot)).not.toThrow();
    expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
    expect(() => validateStrategy({ ...bot, assetOut: { ...DAI, address: 'other' } })).toThrow('bots.errors.strategy');
    for (const cap of ['2', '4']) {
      bot.policy.maxTradeCodec[XOR.address] = xor(cap);
      expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
    }
    bot.policy.maxTradeCodec[XOR.address] = xor('3');
    bot.portfolio.openLotPrincipalCodec = xor('2');
    expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
    delete bot.portfolio.openLotPrincipalCodec;
    bot.strategy.amount = '3.000000000000000002';
    bot.policy.maxTradeCodec[XOR.address] = xor(bot.strategy.amount);
    expect(() => validateStrategy(bot)).toThrow('bots.errors.amount');
  });

  it('prices a restarted Flex sale from the actual debit and fees and rejects an inconsistent open lot', () => {
    const hour = 3_600_000;
    const at = 200 * hour;
    const clock = { at, expiresAt: at + 168 * hour };
    const bot = flexTarget();
    const decision = evaluateStrategy(bot, candles(Array<string>(168).fill('2')), at - hour);
    expect(decision.proposal).toMatchObject({ action: 'buy', amount: '2' });
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('2'),
      outputAsset: DAI.address,
      outputCodec: dai('1.5'),
      priceImpactPercent: '0',
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
    };
    for (const size of ['1.999999999999999999', '2.000000000000000001', '3']) {
      const wrong = { ...buy, inputCodec: xor(size) };
      expect(acceptsPaperQuote(bot, wrong, decision.quoteReference, undefined, clock)).toBe(false);
      expect(() => applyPaperFill(bot, wrong)).toThrow('bots.errors.policy');
    }
    expect(acceptsPaperQuote(bot, buy, undefined, undefined, clock)).toBe(false);
    expect(acceptsPaperQuote(bot, buy, decision.quoteReference, undefined, clock)).toBe(true);
    const impact = (priceImpactPercent: string) =>
      acceptsPaperQuote(bot, { ...buy, priceImpactPercent }, decision.quoteReference, undefined, clock);
    expect(impact('4.25')).toBe(true);
    expect(impact('4.250000000000000001')).toBe(false);
    bot.portfolio = structuredClone(applyPaperFill(bot, buy));
    bot.state.lastTradeAt = at;
    expect(bot.portfolio).toMatchObject({
      trades: 1,
      holdings: { [XOR.address]: xor('7.9') },
      openLotPrincipalCodec: xor('2'),
      openLotFeeCodec: xor('0.1'),
    });
    const sell = {
      inputAsset: DAI.address,
      inputCodec: dai('1.5'),
      outputAsset: XOR.address,
      outputCodec: xor('2.5'),
      feeAsset: XOR.address,
      feeCodec: xor('0.2'),
    };
    clock.at += 6 * hour;
    for (const invalid of [undefined, '0', 'invalid', xor('1.99'), xor('2.1'), xor('3.1')]) {
      bot.portfolio.openLotPrincipalCodec = invalid;
      expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
      expect(acceptsPaperQuote(bot, sell, undefined, undefined, clock)).toBe(false);
    }
    bot.portfolio.openLotPrincipalCodec = xor('2');
    expect(acceptsPaperQuote(bot, sell, undefined, undefined, clock)).toBe(true);
    const short = { ...sell, outputCodec: xor('2.499999999999999999') };
    expect(acceptsPaperQuote(bot, short, undefined, undefined, clock)).toBe(false);
    expect(() => applyPaperFill(bot, { ...sell, inputCodec: dai('1') })).toThrow('bots.errors.policy');
    const closed = applyPaperFill(bot, sell);
    expect(closed.holdings).toEqual({ [XOR.address]: xor('10.2'), [DAI.address]: '0' });
    expect(closed).not.toHaveProperty('openLotPrincipalCodec');
    expect(closed).not.toHaveProperty('openLotFeeCodec');
  });

  it('sizes a repeat from frozen support and settled XOR and recomputes the exact authorized principal', () => {
    const bot = flexTarget();
    const hour = 3_600_000;
    const at = 200 * hour;
    const clock = { at, expiresAt: at + 168 * hour };
    bot.portfolio.trades = 2;
    bot.portfolio.feesPaidCodec = xor('0.2');
    bot.portfolio.holdings[XOR.address] = xor('11.5');
    const observed = candles(Array<string>(168).fill('2.4').fill('2', 165));
    const decision = evaluateStrategy(bot, observed, at - hour);
    expect(decision.proposal).toMatchObject({ action: 'buy', amount: '3' });
    observed.at(-1)!.close = '1';
    expect(evaluateStrategy(bot, observed, at - hour).proposal.amount).toBe('2');
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('3'),
      outputAsset: DAI.address,
      outputCodec: dai('2'),
      priceImpactPercent: '0',
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
    };
    expect(acceptsPaperQuote(bot, buy, decision.quoteReference, undefined, clock)).toBe(true);
    expect(applyPaperFill(bot, buy).openLotPrincipalCodec).toBe(xor('3'));
    bot.portfolio.holdings[XOR.address] = xor('11');
    observed.at(-1)!.close = '2';
    const partial = evaluateStrategy(bot, observed, at - hour);
    expect(partial.proposal).toMatchObject({ action: 'buy', amount: '2.75' });
    const sized = { ...buy, inputCodec: xor('2.75') };
    expect(acceptsPaperQuote(bot, sized, partial.quoteReference, undefined, clock)).toBe(true);
    expect(applyPaperFill(bot, sized).openLotPrincipalCodec).toBe(xor('2.75'));
    // A smaller increase within the range is still inconsistent with the actual gain.
    expect(() => applyPaperFill(bot, { ...sized, inputCodec: xor('2.7') })).toThrow('bots.errors.policy');
    bot.portfolio.holdings[XOR.address] = xor('10.1');
    expect(acceptsPaperQuote(bot, buy, decision.quoteReference, undefined, clock)).toBe(false);
    expect(() => applyPaperFill(bot, buy)).toThrow('bots.errors.policy');
    const flat = evaluateStrategy(bot, candles(Array<string>(168).fill('2')), at - hour);
    const recovered = { ...buy, inputCodec: xor('2'), priceImpactPercent: '4.25' };
    const late = { at, expiresAt: at + 24 * hour };
    expect(acceptsPaperQuote(bot, recovered, flat.quoteReference, undefined, late)).toBe(false);
    late.expiresAt++;
    expect(acceptsPaperQuote(bot, recovered, flat.quoteReference, undefined, late)).toBe(true);
  });

  it('uses the actual Flex lot to reconstruct settled profit for a repeat exit', () => {
    const bot = flexTarget();
    const hour = 3_600_000;
    const at = 200 * hour;
    const clock = { at, expiresAt: at + 96 * hour };
    bot.portfolio.holdings = { [XOR.address]: xor('9.1'), [DAI.address]: dai('1.5') };
    bot.portfolio.feesPaidCodec = xor('0.3');
    bot.portfolio.openLotFeeCodec = xor('0.1');
    bot.portfolio.openLotPrincipalCodec = xor('2');
    bot.portfolio.trades = 3;
    bot.state.lastTradeAt = at - 12 * hour;
    const sale = {
      inputAsset: DAI.address,
      inputCodec: dai('1.5'),
      outputAsset: XOR.address,
      outputCodec: xor('2.3'),
      feeAsset: XOR.address,
      feeCodec: xor('0.2'),
    };
    // Reversing the debit gives +1.2 XOR, exactly 60% of the paid lot. One unit less keeps the premium.
    expect(acceptsPaperQuote(bot, sale, undefined, undefined, clock)).toBe(true);
    bot.portfolio.holdings[XOR.address] = xor('9.099999999999999999');
    expect(acceptsPaperQuote(bot, sale, undefined, undefined, clock)).toBe(false);
    expect(acceptsPaperQuote(bot, { ...sale, outputCodec: xor('2.54') }, undefined, undefined, clock)).toBe(true);
    bot.portfolio.openLotPrincipalCodec = undefined;
    bot.strategy.quotePolicy = 'super-smart';
    // Legacy fixed-size sessions retain the original 3 XOR principal without any new persisted field.
    expect(acceptsPaperQuote(bot, sale, undefined, undefined, clock)).toBe(false);
    expect(acceptsPaperQuote(bot, { ...sale, outputCodec: xor('3.3') }, undefined, undefined, clock)).toBe(true);
  });

  it.each(['super-smart-edge', 'super-smart-pulse'] as const)(
    '%s freezes the supported opening, enforces both cost limits and reloads only the exact paid lot',
    (policy) => {
      const bot = flexTarget();
      const hour = 3_600_000;
      const clock = { at: 200 * hour, expiresAt: 360 * hour };
      bot.strategy.quotePolicy = policy;
      bot.research!.networkFeeXor = '0.1';
      bot.research!.sellNetworkFeeXor = '0.1';
      const history = candles([
        ...Array.from({ length: 144 }, (_, i) => (i % 2 ? '2.4' : '2.5')),
        ...Array<string>(24).fill('2'),
      ]);
      const signal = evaluateStrategy(bot, history, clock.at - hour);
      expect(signal.proposal).toMatchObject({ action: 'buy', amount: '2.3' });
      const buy = {
        inputAsset: XOR.address,
        inputCodec: xor('2.3'),
        outputAsset: DAI.address,
        outputCodec: dai('1.6'),
        feeAsset: XOR.address,
        feeCodec: xor('0.1'),
        priceImpactPercent: '2.5',
      };
      const accept = (change: Partial<typeof buy>) =>
        acceptsPaperQuote(bot, { ...buy, ...change }, signal.quoteReference, undefined, clock);
      expect(accept({})).toBe(true);
      expect(accept({ inputCodec: xor('2') })).toBe(false);
      expect(accept({ inputCodec: xor('2.300000000000000001') })).toBe(false);
      expect(accept({ priceImpactPercent: '2.500000000000000001' })).toBe(false);
      expect(accept({ feeCodec: xor('0.140000000000000001') })).toBe(false);
      const portfolio = structuredClone(applyPaperFill(bot, buy));
      expect(portfolio.openLotPrincipalCodec).toBe(xor('2.3'));
      expect(() => validateStrategy({ ...bot, portfolio })).not.toThrow();
      expect(() =>
        validateStrategy({ ...bot, portfolio, strategy: { ...bot.strategy, quotePolicy: 'super-smart-shield' } })
      ).toThrow('bots.errors.strategy');
      expect(() => applyPaperFill(bot, { ...buy, inputCodec: xor('2.300000000000000001') })).toThrow(
        'bots.errors.policy'
      );
      expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
    }
  );

  it.each([
    ['super-smart-guarded', '2.3', 'super-smart-curve'],
    ['super-smart-curve', '2.35', 'super-smart-guarded'],
    ['super-smart-orbit', '2.35', 'super-smart-guarded'],
    ['smart-v2', '2.35', 'super-smart-guarded'],
  ] as const)('binds the %s opening to its own review on reload', (policy, amount, other) => {
    const bot = flexTarget();
    bot.strategy.quotePolicy = policy;
    bot.research!.networkFeeXor = '0.1';
    bot.research!.sellNetworkFeeXor = '0.1';
    const clock = { at: 200 * 3600000, expiresAt: 360 * 3600000 };
    const history = candles([
      ...Array.from({ length: 144 }, (_, i) => (i % 2 ? '2.4' : '2.5')),
      ...Array<string>(24).fill('2'),
    ]);
    const signal = evaluateStrategy(bot, history, clock.at - 3600000, undefined, '1');
    expect(signal.proposal).toMatchObject({ action: 'buy', amount });
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor(amount),
      outputAsset: DAI.address,
      outputCodec: dai('1.6'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
      priceImpactPercent: '1',
    };
    const accept = (change: Partial<typeof buy>) =>
      acceptsPaperQuote(bot, { ...buy, ...change }, signal.quoteReference, undefined, clock);
    expect(accept({})).toBe(true);
    expect(accept({ inputCodec: String(BigInt(buy.inputCodec) + 1n) })).toBe(false);
    expect(accept({ priceImpactPercent: '2.500000000000000001' })).toBe(false);
    const portfolio = structuredClone(applyPaperFill(bot, buy));
    expect(portfolio.openLotPrincipalCodec).toBe(xor(amount));
    expect(() => validateStrategy({ ...bot, portfolio })).not.toThrow();
    expect(() => validateStrategy({ ...bot, portfolio, strategy: { ...bot.strategy, quotePolicy: other } })).toThrow(
      'bots.errors.strategy'
    );
    expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
  });

  it.each([
    { amount: '1.75', cash: '8.15', prices: [...Array<string>(167).fill('2.15'), '2'] },
    {
      amount: '1.95',
      cash: '7.95',
      prices: [
        ...Array<string>(112).fill('2.8'),
        ...Array<string>(32).fill('2.3'),
        ...Array<string[]>(3).fill(['2.3', '2.2', '2.1', '2', '2.1', '2.2', '2.1', '2']).flat(),
      ],
    },
    {
      amount: '2.4',
      cash: '7.5',
      prices: [
        ...Array.from({ length: 144 }, (_, i) => (i % 2 ? '2.4' : '2.5')),
        ...Array<string>(12).fill('2.1'),
        ...Array<string>(12).fill('2'),
      ],
    },
  ])('restores only the exact Orbit opening of $amount XOR from its debit and paid fee', ({ amount, cash, prices }) => {
    const bot = flexTarget();
    bot.strategy.quotePolicy = 'super-smart-orbit';
    bot.research!.sellNetworkFeeXor = '0.1';
    const hour = 3_600_000;
    const clock = { at: 200 * hour, expiresAt: 360 * hour };
    const signal = evaluateStrategy(bot, candles(prices), clock.at - hour, undefined, '1');
    expect(signal.proposal).toMatchObject({ action: 'buy', amount });
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor(amount),
      outputAsset: DAI.address,
      outputCodec: dai('1.9'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
      priceImpactPercent: '1',
    };
    const accept = (change: Partial<typeof buy>) =>
      acceptsPaperQuote(bot, { ...buy, ...change }, signal.quoteReference, undefined, clock);
    expect(accept({})).toBe(true);
    expect(accept({ feeCodec: xor('0.14') })).toBe(true);
    expect(accept({ feeCodec: xor('0.140000000000000001') })).toBe(false);
    const wrong = { inputCodec: String(BigInt(buy.inputCodec) + 1n) };
    expect(accept(wrong)).toBe(false);
    expect(() => applyPaperFill(bot, { ...buy, ...wrong })).toThrow('bots.errors.policy');
    const portfolio = structuredClone(applyPaperFill(bot, buy));
    expect(portfolio).toMatchObject({
      trades: 1,
      openLotPrincipalCodec: buy.inputCodec,
      openLotFeeCodec: buy.feeCodec,
      holdings: { [XOR.address]: xor(cash), [DAI.address]: buy.outputCodec },
    });
    const restored = { ...bot, portfolio };
    expect(() => validateStrategy(restored)).not.toThrow();
    expect(() => validateStrategy({ ...restored, research: undefined })).not.toThrow();
    expect(() =>
      validateStrategy({ ...restored, strategy: { ...bot.strategy, quotePolicy: 'super-smart-curve' } })
    ).toThrow('bots.errors.strategy');
    for (const change of [
      { openLotFeeCodec: xor('0.099999999999999999') },
      { openLotPrincipalCodec: wrong.inputCodec },
      { trades: 3, feesPaidCodec: xor('0.3') },
    ])
      expect(() => validateStrategy({ ...bot, portfolio: { ...portfolio, ...change } })).toThrow(
        'bots.errors.strategy'
      );
  });

  it.each(['super-smart-orbit', 'smart-v2'] as const)('restores %s repeats at exactly 15% fees', (policy) => {
    const bot = flexTarget();
    bot.strategy.quotePolicy = policy;
    bot.research!.networkFeeXor = '0.15';
    bot.research!.sellNetworkFeeXor = '0.15';
    bot.portfolio.trades = 2;
    bot.portfolio.feesPaidCodec = xor('0.3');
    bot.portfolio.guardPeakCodec = xor('11');
    bot.portfolio.holdings[XOR.address] = xor('11');
    const hour = 3_600_000;
    const clock = { at: 200 * hour, expiresAt: 360 * hour };
    const history = candles(Array<string>(168).fill('2.4').fill('2', 165));
    const signal = evaluateStrategy(bot, history, clock.at - hour, undefined, '1');
    // With 1 XOR banked, the extra principal is 3/20 of the 2 XOR base plus 3/8 of that gain.
    expect(signal.proposal).toMatchObject({ action: 'buy', amount: '2.675' });
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('2.675'),
      outputAsset: DAI.address,
      outputCodec: dai('1.9'),
      feeAsset: XOR.address,
      feeCodec: xor('0.15'),
      priceImpactPercent: '1',
    };
    expect(acceptsPaperQuote(bot, buy, signal.quoteReference, undefined, clock)).toBe(true);
    const changedFee = { ...buy, feeCodec: xor('0.150000000000000001') };
    expect(acceptsPaperQuote(bot, changedFee, signal.quoteReference, undefined, clock)).toBe(false);
    const portfolio = structuredClone(applyPaperFill(bot, buy));
    expect(portfolio).toMatchObject({
      trades: 3,
      feesPaidCodec: xor('0.45'),
      openLotPrincipalCodec: buy.inputCodec,
      openLotFeeCodec: buy.feeCodec,
      holdings: { [XOR.address]: xor('8.175'), [DAI.address]: buy.outputCodec },
    });
    const restored = { ...bot, portfolio, state: { ...bot.state, lastTradeAt: clock.at } };
    expect(() => validateStrategy(restored)).not.toThrow();
    expect(() =>
      validateStrategy({ ...restored, strategy: { ...bot.strategy, quotePolicy: 'super-smart-curve' } })
    ).toThrow('bots.errors.strategy');
    expect(() =>
      validateStrategy({ ...restored, research: { ...bot.research!, networkFeeXor: '0.150000000000000001' } })
    ).toThrow('bots.errors.strategy');
    const offline = { ...restored, research: undefined };
    expect(() => validateStrategy(offline)).not.toThrow();
    const sale = {
      inputAsset: DAI.address,
      inputCodec: buy.outputCodec,
      outputAsset: XOR.address,
      outputCodec: xor('4'),
      feeAsset: XOR.address,
      feeCodec: xor('0.15'),
      priceImpactPercent: '1',
    };
    const exit = { ...clock, at: clock.at + 12 * hour };
    expect(acceptsPaperQuote(offline, sale, undefined, undefined, exit)).toBe(true);
    const bad = { ...offline, portfolio: { ...portfolio, openLotPrincipalCodec: xor('2.675000000000000001') } };
    expect(() => validateStrategy(bad)).toThrow('bots.errors.strategy');
    expect(acceptsPaperQuote(bad, sale, undefined, undefined, exit)).toBe(false);
  });

  it('rejects a fresh fee above a quarter of the base even on a deeply discounted quote', () => {
    const bot = flexTarget();
    bot.strategy.quotePolicy = 'super-smart-guarded';
    bot.strategy.amount = '1.5';
    bot.policy.maxTradeCodec[XOR.address] = xor('1.5');
    bot.research!.sellNetworkFeeXor = '0.1';
    const clock = { at: 200 * 3600000, expiresAt: 360 * 3600000 };
    const history = candles([
      ...Array.from({ length: 144 }, (_, i) => (i % 2 ? '2.4' : '2.5')),
      ...Array<string>(24).fill('2'),
    ]);
    const signal = evaluateStrategy(bot, history, clock.at - 3600000, undefined, '1');
    expect(signal.proposal).toMatchObject({ action: 'buy', amount: '1' });
    const accept = (fee: string) =>
      acceptsPaperQuote(
        bot,
        {
          inputAsset: XOR.address,
          inputCodec: xor('1'),
          outputAsset: DAI.address,
          outputCodec: dai('2'),
          feeAsset: XOR.address,
          feeCodec: xor(fee),
          priceImpactPercent: '1',
        },
        signal.quoteReference,
        undefined,
        clock
      );
    expect(accept('0.15')).toBe(true);
    expect(accept('0.150000000000000001')).toBe(false);
  });

  it('binds a smaller Guarded lot to the observed depth, both fees and the saved peak', () => {
    const bot = flexTarget();
    bot.strategy.quotePolicy = 'super-smart-guarded';
    bot.research!.sellNetworkFeeXor = '0.1';
    const clock = { at: 200 * 3600000, expiresAt: 360 * 3600000 };
    const history = candles([
      ...Array.from({ length: 144 }, (_, i) => (i % 2 ? '2.4' : '2.5')),
      ...Array<string>(24).fill('2'),
    ]);
    const propose = (impact?: string) => evaluateStrategy(bot, history, clock.at - 3600000, undefined, impact);
    expect(propose().proposal.action).toBe('hold');
    expect(propose('2').proposal.amount).toBe('2.3');
    const signal = propose('6');
    expect(signal.proposal).toMatchObject({ action: 'buy', amount: '1.5' });
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('1.5'),
      outputAsset: DAI.address,
      outputCodec: dai('1.6'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
      priceImpactPercent: '3.75',
    };
    const accept = (change: Partial<typeof buy>) =>
      acceptsPaperQuote(bot, { ...buy, ...change }, signal.quoteReference, undefined, clock);
    expect(accept({})).toBe(true);
    expect(accept({ inputCodec: xor('2') })).toBe(false);
    expect(accept({ priceImpactPercent: '3.750000000000000001' })).toBe(false);
    expect(accept({ feeCodec: xor('0.125000000000000001') })).toBe(false);
    bot.portfolio.guardPeakCodec = xor('10.5');
    expect(accept({})).toBe(false);
    expect(propose('2').proposal.action).toBe('hold');
    bot.portfolio.guardPeakCodec = xor('10');
    const portfolio = structuredClone(applyPaperFill(bot, buy));
    expect(portfolio.openLotPrincipalCodec).toBe(xor('1.5'));
    expect(portfolio.guardPeakCodec).toBe(xor('10'));
    expect(() => validateStrategy({ ...bot, portfolio })).not.toThrow();
    expect(() =>
      validateStrategy({ ...bot, portfolio, strategy: { ...bot.strategy, quotePolicy: 'super-smart-pulse' } })
    ).toThrow('bots.errors.strategy');
    expect(() => validateStrategy({ ...bot, portfolio, mode: 'live' })).toThrow('bots.errors.strategy');
    expect(() => applyPaperFill(bot, { ...buy, inputCodec: xor('1.500000000000000001') })).toThrow(
      'bots.errors.policy'
    );
    const sale = {
      inputAsset: DAI.address,
      inputCodec: buy.outputCodec,
      outputAsset: XOR.address,
      outputCodec: xor('2.3'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
      priceImpactPercent: '2',
    };
    expect(applyPaperFill({ ...bot, portfolio }, sale).guardPeakCodec).toBe(xor('10.6'));
    delete portfolio.guardPeakCodec;
    bot.portfolio = applyPaperFill({ ...bot, portfolio }, sale);
    expect(bot.portfolio.guardPeakCodec).toBeUndefined();
    expect(propose('2').proposal.action).toBe('hold');
  });

  it('binds a guarded repeat to the fee review and to its precise saved principal', () => {
    const hour = 3_600_000;
    const at = 200 * hour;
    const clock = { at, expiresAt: at + 168 * hour };
    const bot = flexTarget();
    bot.strategy.quotePolicy = 'super-smart-shield';
    bot.research!.networkFeeXor = '0.1';
    bot.research!.sellNetworkFeeXor = '0.1';
    bot.portfolio.trades = 2;
    bot.portfolio.feesPaidCodec = xor('0.2');
    bot.portfolio.holdings[XOR.address] = xor('11');
    const observed = candles(Array<string>(168).fill('2.4').fill('2', 165));
    const signal = evaluateStrategy(bot, observed, at - hour);
    expect(signal.proposal).toMatchObject({ action: 'buy', amount: '2.733333333333333333' });
    expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('2.733333333333333333'),
      outputAsset: DAI.address,
      outputCodec: dai('1.6'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
      priceImpactPercent: '0.1',
    };
    expect(acceptsPaperQuote(bot, buy, signal.quoteReference, undefined, clock)).toBe(true);
    expect(
      acceptsPaperQuote(bot, { ...buy, feeCodec: xor('0.140000000000000001') }, signal.quoteReference, undefined, clock)
    ).toBe(false);
    const portfolio = structuredClone(applyPaperFill(bot, buy));
    expect(portfolio.openLotPrincipalCodec).toBe(buy.inputCodec);
    expect(() => validateStrategy({ ...bot, portfolio })).not.toThrow();
    expect(() =>
      validateStrategy({ ...bot, portfolio, strategy: { ...bot.strategy, quotePolicy: 'super-smart-adaptive' } })
    ).toThrow('bots.errors.strategy');
    expect(() => applyPaperFill(bot, { ...buy, inputCodec: xor('2.733333333333333334') })).toThrow(
      'bots.errors.policy'
    );
  });

  it('keeps Adaptive and existing Flex lot sizes and frozen quote evidence separate after a restart', () => {
    const hour = 3_600_000;
    const at = 200 * hour;
    const clock = { at, expiresAt: at + 168 * hour };
    const bot = flexTarget();
    bot.portfolio.trades = 2;
    bot.portfolio.feesPaidCodec = xor('0.2');
    bot.portfolio.holdings[XOR.address] = xor('11');
    bot.research!.sellNetworkFeeXor = '0.1';
    const observed = candles(Array<string>(168).fill('2.4').fill('2', 165));
    const old = evaluateStrategy(bot, observed, at - hour);
    expect(old.proposal.amount).toBe('2.75');
    bot.strategy.quotePolicy = 'super-smart-adaptive';
    expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
    const current = evaluateStrategy(bot, observed, at - hour);
    expect(current.proposal).toMatchObject({ action: 'buy', amount: '2.7' });
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('2.7'),
      outputAsset: DAI.address,
      outputCodec: dai('1.6'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
      priceImpactPercent: '0.1',
    };
    expect(acceptsPaperQuote(bot, buy, old.quoteReference, undefined, clock)).toBe(false);
    expect(acceptsPaperQuote(bot, buy, current.quoteReference, undefined, clock)).toBe(true);
    const wrong = { ...buy, inputCodec: xor('2.75') };
    expect(acceptsPaperQuote(bot, wrong, current.quoteReference, undefined, clock)).toBe(false);
    expect(() => applyPaperFill(bot, wrong)).toThrow('bots.errors.policy');
    const open = structuredClone(applyPaperFill(bot, buy));
    expect(open.openLotPrincipalCodec).toBe(xor('2.7'));
    expect(() => validateStrategy({ ...bot, portfolio: open })).not.toThrow();
    const legacy = { ...bot.strategy, quotePolicy: 'super-smart-flex' as const };
    expect(() => validateStrategy({ ...bot, strategy: legacy, portfolio: open })).toThrow('bots.errors.strategy');
    const restored = { ...bot, portfolio: open, state: { ...bot.state, lastTradeAt: at } };
    const sale = {
      inputAsset: DAI.address,
      inputCodec: buy.outputCodec,
      outputAsset: XOR.address,
      outputCodec: xor('2.9405'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
    };
    const exit = { ...clock, at: at + 12 * hour };
    // An eligible larger repeat can close for 1.5% after both fees. An expensive sale requires 2%.
    expect(acceptsPaperQuote(restored, sale, undefined, undefined, exit)).toBe(true);
    const expensive = { ...sale, outputCodec: xor('2.980500000000000001'), feeCodec: xor('0.140000000000000001') };
    expect(acceptsPaperQuote(restored, expensive, undefined, undefined, exit)).toBe(false);
    expect(acceptsPaperQuote({ ...restored, research: undefined }, sale, undefined, undefined, exit)).toBe(true);
    const bad = { ...restored, research: undefined, portfolio: { ...open, openLotPrincipalCodec: xor('2.71') } };
    expect(acceptsPaperQuote(bad, sale, undefined, undefined, exit)).toBe(false);
    bot.portfolio.holdings[XOR.address] = xor('11.5');
    expect(evaluateStrategy(bot, observed, at - hour).proposal.amount).toBe('2.9');
    bot.strategy.amount = '4.5';
    bot.policy.maxTradeCodec[XOR.address] = xor('4.5');
    expect(evaluateStrategy(bot, observed, at - hour).proposal.amount).toBe('4.125');
  });

  it('freezes Adaptive sizing at the reviewed fee boundary and rejects a later crossing in either direction', () => {
    const bot = flexTarget();
    bot.strategy.quotePolicy = 'super-smart-adaptive';
    bot.portfolio.holdings[XOR.address] = xor('11');
    bot.portfolio.trades = 2;
    bot.portfolio.feesPaidCodec = xor('0.2');
    const hour = 3_600_000;
    const at = 200 * hour;
    const clock = { at, expiresAt: at + 168 * hour };
    const observed = candles(Array<string>(168).fill('2.4').fill('2', 165));
    const cheap = '0.14';
    const expensive = '0.140000000000000001';
    bot.research!.networkFeeXor = cheap;
    bot.research!.sellNetworkFeeXor = '0.1';
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('2.7'),
      outputAsset: DAI.address,
      outputCodec: dai('2'),
      feeAsset: XOR.address,
      feeCodec: xor(cheap),
      priceImpactPercent: '0',
    };
    const first = evaluateStrategy(bot, observed, at - hour);
    expect(first.proposal.amount).toBe('2.7');
    expect(acceptsPaperQuote(bot, buy, first.quoteReference, undefined, clock)).toBe(true);
    const raised = { ...buy, feeCodec: xor(expensive) };
    expect(acceptsPaperQuote(bot, raised, first.quoteReference, undefined, clock)).toBe(false);
    bot.research!.networkFeeXor = expensive;
    const second = evaluateStrategy(bot, observed, at - hour);
    expect(second.proposal.amount).toBe('2.75');
    const full = { ...raised, inputCodec: xor('2.75') };
    expect(acceptsPaperQuote(bot, full, second.quoteReference, undefined, clock)).toBe(true);
    expect(acceptsPaperQuote(bot, { ...full, feeCodec: xor(cheap) }, second.quoteReference, undefined, clock)).toBe(
      false
    );
    const sell = { feeCodec: xor('0.1'), swapFeePercent: '0', priceImpactPercent: '0' };
    const replay = { buy: { ...sell, feeCodec: xor(cheap) }, sell, slippagePercent: '0' };
    expect(evaluateStrategy(bot, observed, at - hour, replay).proposal.amount).toBe('2.7');
    expect(acceptsPaperQuote(bot, buy, first.quoteReference, replay, clock)).toBe(true);
    const open = { ...bot, portfolio: applyPaperFill(bot, buy, replay) };
    expect(() => validateStrategy(open, replay)).not.toThrow();
    expect(() => validateStrategy(open)).toThrow('bots.errors.strategy');
    delete bot.research!.networkFeeXor;
    expect(evaluateStrategy(bot, observed, at - hour).proposal.action).toBe('hold');
    expect(acceptsPaperQuote(bot, buy, first.quoteReference, undefined, clock)).toBe(false);
    expect(() => applyPaperFill(bot, buy)).toThrow('bots.errors.policy');
  });

  it('applies the net 2% floor only for enlarged Flex purchases aged 12 through 24 hours', () => {
    const bot = flexTarget();
    const hour = 3_600_000;
    const bought = 200 * hour;
    bot.portfolio.holdings = { [XOR.address]: xor('8.4'), [DAI.address]: dai('2') };
    bot.portfolio.feesPaidCodec = xor('0.3');
    bot.portfolio.openLotFeeCodec = xor('0.1');
    bot.portfolio.openLotPrincipalCodec = xor('3');
    bot.portfolio.trades = 3;
    bot.state.lastTradeAt = bought;
    const sale = {
      inputAsset: DAI.address,
      inputCodec: dai('2'),
      outputAsset: XOR.address,
      outputCodec: xor('3.36'),
      feeAsset: XOR.address,
      feeCodec: xor('0.2'),
    };
    const accepts = (age: number, outputCodec = sale.outputCodec, left = 120) =>
      acceptsPaperQuote(bot, { ...sale, outputCodec }, undefined, undefined, {
        at: bought + age,
        expiresAt: bought + age + left * hour,
      });
    expect(accepts(12 * hour - 1)).toBe(false);
    expect(accepts(12 * hour)).toBe(true);
    expect(accepts(24 * hour)).toBe(true);
    expect(accepts(24 * hour + 1)).toBe(false);
    expect(accepts(12 * hour, xor('3.359999999999999999'))).toBe(false);
    expect(accepts(12 * hour, xor('3.3'), 12)).toBe(true);
    expect(accepts(12 * hour, xor('2.55'), 6)).toBe(true);
  });

  const momentumPolicies = ['momentum-range', 'momentum-swing'] as const;
  const reboundPolicies = ['rebound-range', 'rebound-swing', 'quiet-range', 'quiet-swing'] as const;
  const recoveryPolicies = ['recovery-range', 'recovery-swing', 'smart', 'super-smart'] as const;

  it.each([...reboundPolicies, ...recoveryPolicies])(
    'withholds a blocked %s bid in the scheduler and next-close replay',
    (policy) => {
      const bot = sessionTarget();
      bot.strategy.quotePolicy = policy;
      const hour = 3_600_000;
      const observed = candles([...Array<string>(167).fill('2'), '2.4']);
      const blocked = evaluateStrategy(bot, observed, 168_000);
      expect(blocked.proposal).toMatchObject({ action: 'hold', reason: 'bots.events.noSignal' });
      expect(blocked.quoteReference).toBeUndefined();
      expect(blocked.state.lastRuleObservationAt).toBe(168_000);
      const cutoff = policy === 'quiet-range' ? 24 : 12;
      const run = (hours = cutoff + 1) =>
        runBacktest(
          bot,
          {
            candles: [...observed.map((c) => c.close), ...Array<string>(hours).fill('1')].map((close, i) => ({
              timestamp: (i + 1) * hour,
              close,
            })),
            missing: 0,
            denominationVerified: true,
          },
          { slippagePercent: '0', feeCodec: xor('0.1'), sellFeeCodec: xor('0.2') }
        );
      // Only the first quote arrives before the initial purchase cutoff.
      expect(run().trades).toBe(0);
      observed[0].close = '2.72';
      expect(evaluateStrategy(bot, observed, 168_000).proposal.action).toBe('buy');
      expect(run(cutoff).trades).toBe(0);
      expect(run().trades).toBe(2);
      expect(bot.portfolio.holdings).toEqual(bot.portfolio.initial);
    }
  );

  it('requires contiguous UTC hours for Super Smart even when the replay interval is omitted', () => {
    const bot = sessionTarget();
    bot.strategy.quotePolicy = 'super-smart';
    const hour = 3_600_000;
    const run = (times: number[], interval?: 'hour' | 'day') =>
      runBacktest(
        bot,
        { candles: times.map((timestamp) => ({ timestamp, close: '2' })), missing: 0, denominationVerified: true },
        { interval, slippagePercent: '0', feeCodec: xor('0.1'), sellFeeCodec: xor('0.1') }
      );
    expect(() => run([hour, 2 * hour], 'day')).toThrow('bots.errors.history');
    expect(() => run([hour, 3 * hour], 'hour')).toThrow('bots.errors.history');
    expect(() => run([hour, 25 * hour])).toThrow('bots.errors.history');
    expect(() => run([3600, 7200])).toThrow('bots.errors.history');
    expect(() => run([hour + 1, 2 * hour + 1])).toThrow('bots.errors.history');
    expect(run([hour, 2 * hour], 'hour').trades).toBe(0);
    bot.strategy.quotePolicy = 'smart';
    expect(run([hour, 3 * hour]).trades).toBe(0);
  });

  it.each(['smart', 'super-smart'] as const)(
    'enforces the exact XOR to DAI identity on manually constructed %s bots',
    (policy) => {
      const bot = sessionTarget();
      bot.strategy.quotePolicy = policy;
      expect(() => validateStrategy(bot)).not.toThrow();
      for (const assetOut of [
        { ...DAI, symbol: 'other' },
        { ...DAI, decimals: 6 },
        { ...DAI, address: 'other' },
      ]) {
        expect(() => validateStrategy({ ...bot, assetOut })).toThrow('bots.errors.strategy');
      }
      expect(() => validateStrategy({ ...bot, assetIn: { ...XOR, symbol: 'other' } })).toThrow('bots.errors.strategy');
    }
  );

  it('rechecks both fee quotes and the applicable slippage before a quiet Super Smart repeat', () => {
    const hour = 3_600_000;
    const at = 200 * hour;
    const bot = sessionTarget();
    bot.strategy.quotePolicy = 'super-smart';
    bot.portfolio.holdings[XOR.address] = xor('11.2');
    bot.portfolio.trades = 2;
    bot.portfolio.feesPaidCodec = xor('0.2');
    bot.policy.slippagePercent = '0.5';
    bot.research!.sellNetworkFeeXor = '0.1';
    const observed = candles(Array<string>(168).fill('2').fill('2.2', 0, 84));
    const reference = evaluateStrategy(bot, observed, at - hour).quoteReference!;
    const fill = {
      inputAsset: XOR.address,
      inputCodec: xor('2'),
      outputAsset: DAI.address,
      outputCodec: dai('1.06'),
      priceImpactPercent: '0',
      feeAsset: XOR.address,
      feeCodec: xor('0.10005'),
    };
    const clock = { at, expiresAt: at + 72 * hour };
    const fees = { feeCodec: xor('0.1'), swapFeePercent: '0.6', priceImpactPercent: '0' };
    expect(acceptsPaperQuote(bot, fill, reference, undefined, clock)).toBe(true);
    expect(
      acceptsPaperQuote(bot, { ...fill, feeCodec: xor('0.100050000000000001') }, reference, undefined, clock)
    ).toBe(false);
    const replay = { buy: fees, sell: fees, slippagePercent: '0.52' };
    expect(acceptsPaperQuote(bot, fill, reference, replay, clock)).toBe(false);
    bot.policy.slippagePercent = '0.52';
    expect(acceptsPaperQuote(bot, fill, reference, undefined, clock)).toBe(false);
  });

  it('freezes a Super Smart repeat sale trend before the quote and checks age at execution', () => {
    const hour = 3_600_000;
    const at = 200 * hour;
    const bot = sessionTarget();
    bot.strategy.quotePolicy = 'super-smart';
    bot.portfolio.holdings = { [XOR.address]: xor('8.1'), [DAI.address]: dai('1.5') };
    bot.portfolio.feesPaidCodec = xor('0.3');
    bot.portfolio.openLotFeeCodec = xor('0.1');
    bot.portfolio.trades = 3;
    bot.state.lastTradeAt = at - 12 * hour;
    const observed = Array.from({ length: 168 }, (_, i) => ({ timestamp: at - (168 - i) * hour, close: '1' }));
    observed[167].close = '1.05';
    const decision = evaluateStrategy(bot, observed, at - hour);
    expect(decision.proposal.action).toBe('sell');
    expect(decision.saleTrend).toBe(true);
    observed[167].close = '1';
    expect(evaluateStrategy(bot, observed, at - hour).saleTrend).toBe(false);
    const fill = {
      inputAsset: DAI.address,
      inputCodec: dai('1.5'),
      outputAsset: XOR.address,
      outputCodec: xor('2.4'),
      feeAsset: XOR.address,
      feeCodec: xor('0.2'),
    };
    const clock = { at, expiresAt: at + 100 * hour, saleTrend: decision.saleTrend };
    expect(acceptsPaperQuote(bot, fill, undefined, undefined, clock)).toBe(true);
    expect(acceptsPaperQuote(bot, fill, undefined, undefined, { ...clock, at: at - 1 })).toBe(false);
    expect(acceptsPaperQuote(bot, fill, undefined, undefined, { ...clock, saleTrend: undefined })).toBe(false);
    expect(
      acceptsPaperQuote(bot, { ...fill, outputCodec: xor('2.399999999999999999') }, undefined, undefined, clock)
    ).toBe(false);
    bot.portfolio.holdings[XOR.address] = xor('8.5');
    expect(acceptsPaperQuote(bot, fill, undefined, undefined, clock)).toBe(false);
  });

  it('uses the prior close for the Super Smart sale trend in a next-hour backtest', () => {
    const bot = sessionTarget();
    bot.strategy.quotePolicy = 'super-smart';
    const hour = 3_600_000;
    const prices = Array<string>(320).fill('2');
    prices[100] = '3';
    prices[162] = '1.4';
    prices.fill('1.6', 168, 174);
    prices[174] = '1.95';
    prices.fill('1.4', 175, 186);
    prices[186] = '1.47';
    prices[187] = '1.63';
    const saleTime = () => {
      const fills: BacktestTrade[] = [];
      runBacktest(
        bot,
        {
          candles: prices.map((close, i) => ({ close, timestamp: (i + 1) * hour })),
          missing: 0,
          denominationVerified: true,
        },
        { slippagePercent: '0', feeCodec: xor('0.1'), sellFeeCodec: xor('0.1'), onTrade: (fill) => fills.push(fill) }
      );
      expect(fills.map((fill) => fill.timestamp / hour).slice(0, 3)).toEqual([169, 175, 176]);
      return fills[3].timestamp;
    };
    // The next quote clears 5% but misses 12%. One unit below the required rise delays the sale by an hour.
    expect(saleTime()).toBe(188 * hour);
    prices[186] = '1.469999999999999999';
    expect(saleTime()).toBe(189 * hour);
  });

  it.each(recoveryPolicies)(
    'checks the frozen %s reference against the actual offer before charging any fees',
    (policy) => {
      const bot = sessionTarget();
      bot.strategy.quotePolicy = policy;
      bot.research!.sellNetworkFeeXor = '0.1';
      expect(copyStrategyConfig(bot.strategy)).toEqual(bot.strategy);
      expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
      const hour = 3_600_000;
      const at = 200 * hour;
      const expiresAt = at + 120 * hour;
      const observed = candles(Array<string>(168).fill('2'));
      const reference = evaluateStrategy(bot, observed, at - hour).quoteReference!;
      const buy = {
        priceImpactPercent: '0',
        inputAsset: XOR.address,
        inputCodec: xor('2'),
        outputAsset: DAI.address,
        outputCodec: dai('1.25'),
        feeAsset: XOR.address,
        feeCodec: xor('0.1'),
      };
      const accepts = (output: string, time = at, signal = reference) =>
        acceptsPaperQuote(bot, { ...buy, outputCodec: dai(output) }, signal, undefined, { at: time, expiresAt });
      if (policy === 'smart' || policy === 'super-smart') {
        expect(
          acceptsPaperQuote(bot, { ...buy, priceImpactPercent: undefined }, reference, undefined, {
            at: at - 1,
            expiresAt,
          })
        ).toBe(false);
      }
      // At 2 XOR per DAI the two guard thresholds are 1.25 and 1.5 DAI, including 0.2 XOR in fees.
      expect(accepts('1.25', at - 1)).toBe(true);
      expect(accepts('1.249999999999999999')).toBe(true);
      expect(accepts('1.25')).toBe(false);
      expect(accepts('1.499999999999999999')).toBe(false);
      expect(accepts('1.5')).toBe(true);
      expect(accepts('1.5', at, { ...reference, momentum: { ...reference.momentum!, recovery: undefined } })).toBe(
        false
      );
      expect(bot.portfolio).toMatchObject({ trades: 0, feesPaidCodec: '0', holdings: bot.portfolio.initial });

      bot.portfolio = applyPaperFill(bot, { ...buy, outputCodec: dai('1.5') });
      bot.state.lastTradeAt = at;
      const sell = {
        inputAsset: DAI.address,
        inputCodec: dai('1.5'),
        outputAsset: XOR.address,
        outputCodec: xor('2.4'),
        feeAsset: XOR.address,
        feeCodec: xor('0.1'),
      };
      const canSell = (age: number, output: string) =>
        acceptsPaperQuote(bot, { ...sell, outputCodec: xor(output) }, undefined, undefined, {
          at: at + age,
          expiresAt,
        });
      expect(canSell(6 * hour - 1, '2.699999999999999999')).toBe(false);
      expect(canSell(6 * hour - 1, '2.7')).toBe(true);
      expect(canSell(6 * hour, '2.4')).toBe(true);
      bot.portfolio = applyPaperFill(bot, sell);
      bot.state.lastTradeAt = at + 6 * hour;
      expect(bot.portfolio.holdings[XOR.address]).toBe(xor('10.2'));
      observed[160].close = '3';
      const repeat = evaluateStrategy(bot, observed, at + 7 * hour).quoteReference!;
      expect(accepts('2', expiresAt - 48 * hour, repeat)).toBe(true);
      bot.portfolio.holdings[XOR.address] = xor('10.199999999999999999');
      expect(accepts('2', expiresAt - 48 * hour - 1, repeat)).toBe(true);
      expect(accepts('2', expiresAt - 48 * hour, repeat)).toBe(false);
    }
  );

  it.each(recoveryPolicies)('uses the same %s veto on the next replay close', (policy) => {
    const bot = sessionTarget();
    bot.strategy.quotePolicy = policy;
    const prices = [...Array<string>(168).fill('2'), ...Array<string>(13).fill('1.6')];
    const run = () =>
      runBacktest(
        bot,
        {
          candles: prices.map((close, i) => ({ timestamp: (i + 1) * 3_600_000, close })),
          missing: 0,
          denominationVerified: true,
        },
        { slippagePercent: '0', feeCodec: xor('0.1'), sellFeeCodec: xor('0.1') }
      );
    // The only eligible quote buys 1.25 DAI. A 2.4 XOR peak values that output at exactly 3 XOR.
    expect(run().trades).toBe(0);
    prices[0] = '2.399999999999999999';
    expect(run().trades).toBe(0);
    prices[0] = '2.4';
    expect(run().trades).toBe(2);
    expect(bot.portfolio.holdings).toEqual(bot.portfolio.initial);
  });

  it.each(reboundPolicies)('protects the %s reference and debits only paid fees on a 3 XOR order', (policy) => {
    const bot = sessionTarget();
    bot.strategy.quotePolicy = policy;
    bot.strategy.amount = '3';
    bot.policy.maxTradeCodec[XOR.address] = xor('3');
    bot.research!.sellNetworkFeeXor = '0.1';
    const hour = 3_600_000;
    const at = 200 * hour;
    const expiresAt = at + 48 * hour;
    const observed = candles(Array<string>(168).fill('2'));
    const reference = evaluateStrategy(bot, observed, at - hour).quoteReference!;
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('3'),
      outputAsset: DAI.address,
      outputCodec: dai('1.86'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
    };
    const accepts = (signal = reference, fill = buy) =>
      acceptsPaperQuote(bot, fill, signal, undefined, { at, expiresAt });
    const other = policy === 'rebound-range' ? 'rebound-swing' : 'rebound-range';
    expect(accepts({ ...reference, momentum: { ...reference.momentum!, rebound: other } })).toBe(false);
    expect(accepts({ ...reference, momentum: { ...reference.momentum!, blocked: true } })).toBe(false);
    expect(accepts({ ...reference, momentum: undefined })).toBe(false);
    // (3 XOR principal + 9% provision + 15% cushion) / 2 XOR per DAI.
    expect(accepts(reference, { ...buy, outputCodec: dai('1.859999999999999999') })).toBe(false);
    expect(accepts()).toBe(true);
    const fees = { feeCodec: xor('0.1'), priceImpactPercent: '4.75', swapFeePercent: '0.6' };
    const replay = { buy: fees, sell: fees, slippagePercent: '0.5' };
    bot.policy.maxPriceImpactPercent = '5';
    expect(acceptsPaperQuote(bot, buy, reference, replay, { at, expiresAt })).toBe(true);
    replay.buy = { ...fees, priceImpactPercent: '4.76' };
    expect(acceptsPaperQuote(bot, buy, reference, replay, { at, expiresAt })).toBe(false);
    bot.portfolio = applyPaperFill(bot, buy);
    bot.state.lastTradeAt = at;
    expect(bot.portfolio.feesPaidCodec).toBe(xor('0.1'));
    expect(bot.portfolio.holdings[XOR.address]).toBe(xor('6.9'));
    const sell = {
      inputAsset: DAI.address,
      inputCodec: buy.outputCodec,
      outputAsset: XOR.address,
      outputCodec: xor('3.2'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
    };
    expect(acceptsPaperQuote(bot, sell, undefined, undefined, { at: at + 18 * hour, expiresAt })).toBe(true);
    replay.sell = { ...fees, priceImpactPercent: '5' };
    const clock = { at: at + 18 * hour, expiresAt };
    expect(acceptsPaperQuote(bot, sell, undefined, replay, clock)).toBe(true);
    replay.sell.priceImpactPercent = '5.01';
    expect(acceptsPaperQuote(bot, sell, undefined, replay, clock)).toBe(false);
    bot.portfolio = applyPaperFill(bot, sell);
    expect(bot.portfolio.feesPaidCodec).toBe(xor('0.2'));
    expect(bot.portfolio.holdings).toEqual(bot.portfolio.initial);
  });

  it.each(momentumPolicies)('prices a first %s quote with the frozen rising day and execution clock', (policy) => {
    const bot = sessionTarget();
    bot.strategy.quotePolicy = policy;
    bot.research!.sellNetworkFeeXor = '0.1';
    const hour = 3_600_000;
    const at = 200 * hour;
    const observed = candles([...Array<string>(167).fill('2'), '2.08']);
    const { quoteReference } = evaluateStrategy(bot, observed, at - hour);
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('2'),
      outputAsset: DAI.address,
      outputCodec: dai('1'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
    };
    const expiresAt = at + 96 * hour;
    // The early threshold at the daily high is 2 XOR plus both fees less 6% of the order.
    expect(acceptsPaperQuote(bot, buy, quoteReference, undefined, { at: at - 1, expiresAt })).toBe(true);
    expect(acceptsPaperQuote(bot, buy, quoteReference, undefined, { at, expiresAt })).toBe(false);
    buy.outputCodec = dai('0.999999999999999999');
    expect(acceptsPaperQuote(bot, buy, quoteReference, undefined, { at: at - 1, expiresAt })).toBe(false);
  });

  it.each(
    [...momentumPolicies, ...reboundPolicies].flatMap((policy) => [
      { policy, proceeds: '3.6', qualifies: true },
      { policy, proceeds: '3.599999999999999999', qualifies: false },
    ])
  )(
    'uses settled $policy gains after both fees for a prior sale of $proceeds XOR',
    ({ policy, proceeds, qualifies }) => {
      const bot = sessionTarget();
      bot.strategy.quotePolicy = policy;
      expect(copyStrategyConfig(bot.strategy)).toEqual(bot.strategy);
      expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
      const hour = 3_600_000;
      const at = 200 * hour;
      const expiresAt = at + 96 * hour;
      const clock = (remaining: number) => ({ at: expiresAt - remaining, expiresAt });
      const buy = (output: string) => ({
        inputAsset: XOR.address,
        inputCodec: xor('2'),
        outputAsset: DAI.address,
        outputCodec: dai(output),
        feeAsset: XOR.address,
        feeCodec: xor('0.15'),
      });
      const sell = (output: string) => ({
        inputAsset: DAI.address,
        inputCodec: bot.portfolio.holdings[DAI.address],
        outputAsset: XOR.address,
        outputCodec: xor(output),
        feeAsset: XOR.address,
        feeCodec: xor('0.25'),
      });
      const prices = Array<string>(168).fill('2');
      // This peak is inside 36 closes but outside the quiet last day.
      prices[139] = '2.1';
      const observed = candles(prices);
      const first = evaluateStrategy(bot, observed, at - 25 * hour).quoteReference;
      expect(() => acceptsPaperQuote(bot, buy('1.5'), first)).toThrow('bots.errors.session');
      expect(acceptsPaperQuote(bot, buy('1.5'), first, undefined, clock(120 * hour))).toBe(true);
      bot.portfolio = applyPaperFill(bot, buy('1.5'));
      bot.state.lastTradeAt = clock(120 * hour).at;
      expect(acceptsPaperQuote(bot, sell('2.4'), undefined, undefined, clock(110 * hour))).toBe(false);
      expect(acceptsPaperQuote(bot, sell(proceeds), undefined, undefined, clock(110 * hour))).toBe(true);
      bot.portfolio = applyPaperFill(bot, sell(proceeds));
      bot.state.lastTradeAt = clock(110 * hour).at;

      // The first lot earned exactly 60% of the 2 XOR order or one base unit less.
      const reference = evaluateStrategy(bot, observed, at - 2 * hour).quoteReference;
      const canBuy = (remaining: number, output: string) =>
        acceptsPaperQuote(bot, buy(output), reference, undefined, clock(remaining));
      expect(canBuy(96 * hour + 1, '1.17619047619047619')).toBe(false);
      expect(canBuy(96 * hour + 1, '1.176190476190476191')).toBe(qualifies);
      expect(canBuy(96 * hour, '1.224999999999999999')).toBe(false);
      expect(canBuy(96 * hour, '1.225')).toBe(qualifies && policy.endsWith('-swing'));
      expect(canBuy(96 * hour, '1.325')).toBe(true);
      expect(canBuy(12 * hour, '1.325')).toBe(false);
      bot.portfolio.openLotFeeCodec = '0';
      expect(canBuy(96 * hour, '1.325')).toBe(false);
      delete bot.portfolio.openLotFeeCodec;

      expect(canBuy(97 * hour, '1.325')).toBe(true);
      bot.portfolio = applyPaperFill(bot, buy('1.325'));
      bot.state.lastTradeAt = clock(97 * hour).at;
      const canSell = (remaining: number, output: string) =>
        acceptsPaperQuote(bot, sell(output), undefined, undefined, clock(remaining));
      // Restore the 0.15 XOR actually debited, not the reviewed 0.1 or the fresh sale fee of 0.25.
      expect(canSell(96 * hour + 1, '2.4')).toBe(false);
      expect(canSell(96 * hour, '2.399999999999999999')).toBe(false);
      expect(canSell(96 * hour, '2.4')).toBe(qualifies);
      expect(canSell(96 * hour, '2.64')).toBe(true);
      bot.portfolio.trades = 2;
      expect(canSell(96 * hour, '4')).toBe(false);
      bot.portfolio.trades = 3;
      bot.portfolio.openLotFeeCodec = xor('0.56');
      expect(canSell(96 * hour, '4')).toBe(false);
      delete bot.portfolio.openLotFeeCodec;
      expect(canSell(96 * hour, '4')).toBe(false);
    }
  );

  it.each(['reserve-range', 'reserve-swing'] as const)(
    'prices %s re-entry from credited XOR and applies the actual lot clock through settlement',
    (policy) => {
      const bot = sessionTarget();
      bot.strategy.quotePolicy = policy;
      expect(copyStrategyConfig(bot.strategy)).toEqual(bot.strategy);
      expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
      const hour = 3_600_000;
      const at = 200 * hour;
      const clock = (remaining: number) => ({ at, expiresAt: at + remaining });
      const reference = { price36: 2n * 10n ** 36n, bufferPercent: 5n };
      const buy = (output: string) => ({
        inputAsset: XOR.address,
        inputCodec: xor('2'),
        outputAsset: DAI.address,
        outputCodec: dai(output),
        feeAsset: XOR.address,
        feeCodec: xor('0.15'),
      });
      const sell = (output: string) => ({
        inputAsset: DAI.address,
        inputCodec: bot.portfolio.holdings[DAI.address],
        outputAsset: XOR.address,
        outputCodec: xor(output),
        feeAsset: XOR.address,
        feeCodec: xor('0.25'),
      });
      const canBuy = (remaining: number, output: string) =>
        acceptsPaperQuote(bot, buy(output), reference, undefined, clock(remaining));
      const canSell = (remaining: number, output: string) =>
        acceptsPaperQuote(bot, sell(output), undefined, undefined, clock(remaining));
      expect(() => acceptsPaperQuote(bot, buy('1.225'), reference)).toThrow('bots.errors.session');
      expect(canBuy(96 * hour, '1.225')).toBe(true);
      bot.portfolio = applyPaperFill(bot, buy('1.225'));
      bot.state.lastTradeAt = at - 96 * hour + 1;
      expect(canSell(36 * hour + 1, '2.599999999999999999')).toBe(false);
      expect(canSell(36 * hour, '2.4')).toBe(true);
      expect(canSell(36 * hour, '2.399999999999999999')).toBe(false);
      bot.state.lastTradeAt--;
      expect(canSell(36 * hour, '2.4')).toBe(true);
      expect(canSell(96 * hour, '2.399999999999999999')).toBe(false);
      expect(canSell(96 * hour, '2.6')).toBe(true);
      bot.portfolio = applyPaperFill(bot, sell('2.6'));
      expect(bot.portfolio.holdings[XOR.address]).toBe(xor('10.2'));

      // The extra 30% requirement is 0.6 XOR. Only the settled 0.2 XOR gain can offset it.
      expect(canBuy(96 * hour + 1, '1.225')).toBe(true);
      expect(canBuy(96 * hour, '1.374999999999999999')).toBe(false);
      expect(canBuy(96 * hour, '1.375')).toBe(true);
      expect(canBuy(12 * hour, '1.375')).toBe(false);
      bot.portfolio = applyPaperFill(bot, buy('1.375'));
      bot.state.lastTradeAt = at - 60 * hour + 1;
      expect(canSell(48 * hour, '2.639999999999999999')).toBe(false);
      expect(canSell(48 * hour, '2.64')).toBe(true);
      bot.state.lastTradeAt--;
      expect(canSell(48 * hour, '2.5')).toBe(true);
      expect(canSell(48 * hour, '2.499999999999999999')).toBe(false);
      expect(canSell(6 * hour + 1, '2.41')).toBe(true);
      expect(canSell(6 * hour + 1, '1.9')).toBe(false);
      expect(canSell(6 * hour, '1.9')).toBe(true);
      expect(canSell(6 * hour, '1.899999999999999999')).toBe(false);
      bot.portfolio = applyPaperFill(bot, sell('1.9'));
      expect(bot.portfolio.holdings[XOR.address]).toBe(xor('9.7'));
      expect(canBuy(48 * hour, '1.624999999999999999')).toBe(false);
      expect(canBuy(48 * hour, '1.625')).toBe(true);
      bot.portfolio.holdings[XOR.address] = xor('11');
      expect(canBuy(48 * hour, '1.224999999999999999')).toBe(false);
      expect(canBuy(48 * hour, '1.225')).toBe(true);
      for (const invalid of [-2, 1, NaN, Number.MAX_SAFE_INTEGER + 1]) {
        bot.portfolio.trades = invalid;
        expect(canBuy(48 * hour, '2')).toBe(false);
      }
    }
  );

  it('keeps the first session-pulse purchase buffer through missed quotes but never reuses it after a sale', () => {
    const bot = sessionTarget();
    bot.strategy.quotePolicy = 'session-pulse';
    const observed = candles([...Array<string>(167).fill('1'), '1.16', '1.16', '1.16']);
    const first = evaluateStrategy(bot, observed, 168_000);
    expect(first.quoteReference?.bufferPercent).toBe(2n);
    bot.state = first.state;
    expect(evaluateStrategy(bot, observed, 169_000).quoteReference).toEqual(first.quoteReference);
    bot.portfolio.trades = 2;
    expect(evaluateStrategy(bot, observed, 170_000).quoteReference?.bufferPercent).toBe(5n);
  });

  it('uses the declared last slot for daily history and never inherits the saved bot deadline', () => {
    const bot = sessionTarget();
    bot.sessionExpiresAt = 1;
    const day = 24 * 3_600_000;
    const history = {
      candles: [...Array<string>(168).fill('1.5'), '1'].map((close, i) => ({ close, timestamp: (i + 1) * day })),
      missing: 0,
      denominationVerified: true,
    };
    const options = { slippagePercent: '0', feeCodec: xor('0.1'), sellFeeCodec: xor('0.2') };
    expect(runBacktest(bot, history, { ...options, interval: 'day' }).trades).toBe(1);
    expect(runBacktest(bot, history, { ...options, interval: 'hour' }).trades).toBe(0);
  });

  it('requires a safe execution clock and closes purchases at exactly twelve hours left', () => {
    const bot = sessionTarget();
    expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
    const at = 100 * 3_600_000;
    const expiresAt = at + 12 * 3_600_000;
    const reference = { price36: 2n * 10n ** 36n, bufferPercent: 15n };
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('2'),
      outputAsset: DAI.address,
      outputCodec: dai('1.3'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
    };
    const accepts = (clock?: { at: number; expiresAt: number }) =>
      acceptsPaperQuote(bot, buy, reference, undefined, clock);
    expect(accepts({ at: at - 1, expiresAt })).toBe(true);
    expect(accepts({ at, expiresAt })).toBe(false);
    expect(accepts({ at: expiresAt - 1, expiresAt })).toBe(false);
    for (const clock of [
      undefined,
      { at: -1, expiresAt },
      { at: Number.NaN, expiresAt },
      { at: at + 0.5, expiresAt: expiresAt + 0.5 },
      { at, expiresAt: Number.MAX_SAFE_INTEGER + 1 },
      { at: expiresAt, expiresAt },
      { at: expiresAt + 1, expiresAt },
    ])
      expect(() => accepts(clock)).toThrow('bots.errors.session');
    expect(bot.portfolio.holdings).toEqual(bot.portfolio.initial);
  });

  it('relaxes only a full sale at the lot age or final session boundary, preserving both actual fees', () => {
    const bot = sessionTarget();
    const hour = 3_600_000;
    const at = 100 * hour;
    bot.portfolio.holdings[DAI.address] = dai('1.3');
    bot.portfolio.openLotFeeCodec = xor('0.15');
    const sell = {
      inputAsset: DAI.address,
      inputCodec: dai('1.3'),
      outputAsset: XOR.address,
      feeAsset: XOR.address,
      feeCodec: xor('0.25'),
    };
    const accepts = (remaining: number, output: string, inputCodec = sell.inputCodec) =>
      acceptsPaperQuote(bot, { ...sell, inputCodec, outputCodec: xor(output) }, undefined, undefined, {
        at,
        expiresAt: at + remaining,
      });
    for (const invalid of [0, -1, Number.NaN, at + 1, at - 60 * hour - 0.5]) {
      bot.state.lastTradeAt = invalid;
      expect(accepts(12 * hour, '2.5')).toBe(false);
      expect(accepts(12 * hour, '2.64')).toBe(true);
    }
    bot.state.lastTradeAt = at - 60 * hour + 1;
    expect(accepts(12 * hour, '2.639999999999999999')).toBe(false);
    bot.state.lastTradeAt--;
    expect(accepts(12 * hour, '2.5')).toBe(true);
    expect(accepts(12 * hour, '2.499999999999999999')).toBe(false);
    expect(accepts(6 * hour + 1, '1.9')).toBe(false);
    expect(accepts(6 * hour, '1.9')).toBe(true);
    expect(accepts(6 * hour, '1.899999999999999999')).toBe(false);
    expect(accepts(1, '1.9', dai('1.29'))).toBe(false);
    expect(() => accepts(0, '3')).toThrow('bots.errors.session');
    delete bot.portfolio.openLotFeeCodec;
    expect(accepts(1, '3')).toBe(false);
  });

  it('requires paper round trips with a mandatory discount reference for a quote target', () => {
    const bot = targetBot();
    expect(copyStrategyConfig(bot.strategy)).toEqual(bot.strategy);
    expect(copyStrategyConfig(bot.strategy)).not.toHaveProperty('quotePolicy');
    expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
    expect(() => copyStrategyConfig({ ...bot.strategy, positionMode: undefined })).toThrow('bots.errors.strategy');
    expect(() => copyStrategyConfig({ ...roundTrip().strategy, exitFloor: 'quote-target' })).toThrow(
      'bots.errors.strategy'
    );
    expect(() => copyStrategyConfig({ ...bot.strategy, exitFloor: 'lot-cost' })).toThrow('bots.errors.strategy');
    expect(() => copyStrategyConfig({ ...bandBot().strategy, quotePolicy: 'active-range' })).toThrow(
      'bots.errors.strategy'
    );
    expect(() => copyStrategyConfig({ ...bot.strategy, quotePolicy: 'range-switch' })).toThrow('bots.errors.strategy');
  });

  it.each([
    { policy: 'swing-return', buffer: 15n, buyMin: '1.3', sellMin: '2.34' },
    { policy: 'swing-premium', buffer: 15n, buyMin: '1.3', sellMin: '2.46' },
    { policy: 'range-switch', buffer: 5n, buyMin: '1.2', sellMin: '2.5' },
    { policy: 'active-range', buffer: 0n, buyMin: '1.15', sellMin: '2.4' },
  ] as const)(
    'freezes only the completed $policy window and enforces both exact lot targets',
    ({ policy, buffer, buyMin, sellMin }) => {
      const bot = targetBot();
      bot.strategy.quotePolicy = policy;
      bot.strategy.rules!.entry.conditions = [{ kind: 'deviation', window: 168, direction: 'below', threshold: '50' }];
      expect(copyStrategyConfig(bot.strategy)).toEqual(bot.strategy);
      expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
      expect(() => copyStrategyConfig({ ...bot.strategy, quotePolicy: 'unknown' as typeof policy })).toThrow(
        'bots.errors.strategy'
      );
      const observations = candles(['999', ...Array<string>(168).fill('2'), '888']);
      expect(evaluateStrategy(bot, observations, 167_000).proposal.reason).toBe('bots.events.warmup');
      const { quoteReference, proposal } = evaluateStrategy(bot, observations, 169_000);
      expect(proposal.action).toBe('buy');
      expect(quoteReference).toEqual({ price36: 2n * 10n ** 36n, bufferPercent: buffer });
      const buy = {
        inputAsset: XOR.address,
        inputCodec: xor('2'),
        outputAsset: DAI.address,
        outputCodec: dai(buyMin),
        feeAsset: XOR.address,
        feeCodec: xor('0.1'),
      };
      expect(acceptsPaperQuote(bot, buy, { ...quoteReference!, bufferPercent: -1n })).toBe(false);
      expect(
        acceptsPaperQuote(bot, { ...buy, outputCodec: (BigInt(buy.outputCodec) - 1n).toString() }, quoteReference)
      ).toBe(false);
      expect(acceptsPaperQuote(bot, buy, quoteReference)).toBe(true);
      bot.portfolio = applyPaperFill(bot, buy);
      const sell = {
        inputAsset: DAI.address,
        inputCodec: buy.outputCodec,
        outputAsset: XOR.address,
        outputCodec: xor(sellMin),
        feeAsset: XOR.address,
        feeCodec: xor('0.2'),
      };
      expect(acceptsPaperQuote(bot, { ...sell, outputCodec: (BigInt(sell.outputCodec) - 1n).toString() })).toBe(false);
      expect(acceptsPaperQuote(bot, sell)).toBe(true);
    }
  );

  it('checks credited XOR after fees before the proposal and again before accepting a buy', () => {
    const bot = targetBot();
    bot.strategy.quotePolicy = 'active-range';
    bot.strategy.rules!.entry.conditions = [{ kind: 'deviation', window: 168, direction: 'below', threshold: '50' }];
    const observations = candles(Array<string>(168).fill('2'));
    bot.portfolio.holdings[XOR.address] = xor('10.999999999999999999');
    const decision = evaluateStrategy(bot, observations, 168_000);
    expect(decision.proposal.action).toBe('buy');
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('2'),
      outputAsset: DAI.address,
      outputCodec: dai('1.2'),
      feeAsset: XOR.address,
      feeCodec: xor('0.1'),
    };
    expect(acceptsPaperQuote(bot, buy, decision.quoteReference)).toBe(true);
    bot.portfolio.holdings[XOR.address] = xor('11');
    expect(acceptsPaperQuote(bot, buy, decision.quoteReference)).toBe(false);
    expect(evaluateStrategy(bot, observations, 168_000).proposal).toMatchObject({
      action: 'hold',
      reason: 'bots.discovery.outcome.target',
    });
    bot.portfolio.holdings[DAI.address] = dai('1');
    expect(evaluateStrategy(bot, observations, 168_000).proposal.action).toBe('sell');
  });

  it('bypasses the paired recovery estimate but requires both fees and reserves before requesting a buy', () => {
    const bot = bandBot();
    bot.strategy.exitFloor = 'quote-target';
    bot.policy.feeBudgetCodec = xor('0.4');
    bot.research!.sellNetworkFeeXor = '0.3';
    const enter = () => evaluateStrategy(bot, candles(['3', '1']), 2000).proposal;
    expect(enter().action).toBe('buy');
    bot.research!.sellNetworkFeeXor = '0.300000000000000001';
    expect(enter()).toMatchObject({ action: 'hold', reason: 'bots.flow.budgetSkipped' });
    delete bot.research!.sellNetworkFeeXor;
    expect(enter().action).toBe('hold');
    delete bot.research;
    expect(enter().action).toBe('hold');
  });

  it('uses the floored decision mean and fresh buy fee, then requires 5% after the paid and fresh sell fees', () => {
    const bot = targetBot();
    const decision = evaluateStrategy(bot, candles(['9', '3.000000000000000000000000000000000001', '1', '7']), 3000);
    expect(decision.quoteReference).toEqual({ price36: 2n * 10n ** 36n, bufferPercent: 10n });
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('2'),
      outputAsset: DAI.address,
      outputCodec: dai('1.275'),
      feeAsset: XOR.address,
      feeCodec: xor('0.15'),
    };
    const accepts = (changes: Partial<typeof buy>) =>
      acceptsPaperQuote(bot, { ...buy, ...changes }, decision.quoteReference);
    expect(acceptsPaperQuote(bot, buy)).toBe(false);
    expect(accepts({ outputCodec: dai('1.274999999999999999') })).toBe(false);
    expect(accepts({ inputCodec: xor('1') })).toBe(false);
    expect(accepts({ feeCodec: xor('1.81'), outputCodec: dai('5') })).toBe(false);
    bot.policy.maxTradeCodec[DAI.address] = buy.outputCodec;
    expect(accepts({ outputCodec: dai('1.275000000000000001') })).toBe(false);
    expect(accepts({})).toBe(true);
    bot.portfolio = applyPaperFill(bot, buy);
    expect(bot.portfolio.openLotFeeCodec).toBe(xor('0.15'));
    const sell = {
      inputAsset: DAI.address,
      inputCodec: buy.outputCodec,
      outputAsset: XOR.address,
      outputCodec: xor('2.5'),
      feeAsset: XOR.address,
      feeCodec: xor('0.25'),
    };
    expect(acceptsPaperQuote(bot, { ...sell, outputCodec: xor('2.499999999999999999') })).toBe(false);
    expect(acceptsPaperQuote(bot, { ...sell, inputCodec: dai('1') })).toBe(false);
    expect(acceptsPaperQuote(bot, sell)).toBe(true);
    expect(applyPaperFill(bot, sell)).not.toHaveProperty('openLotFeeCodec');
    delete bot.portfolio.openLotFeeCodec;
    expect(acceptsPaperQuote(bot, sell)).toBe(false);
  });

  it('values open quote-target inventory net of the reviewed exit even if a sale would be declined', () => {
    const bot = targetBot();
    bot.portfolio.holdings = { [XOR.address]: xor('7.9'), [DAI.address]: dai('2') };
    bot.research!.sellSwapFeePercent = '1';
    bot.research!.sellPriceImpactPercent = '2';
    bot.policy.slippagePercent = '0.5';
    const candle = { timestamp: 1, close: '1' };
    expect(valuePortfolio(bot, candle)).toBe('9.630698');
    expect(valuePortfolio(bot, candle, bot.portfolio.initial)).toBe('10');
    expect(valuePortfolio(bot, { ...candle, close: '0.05' })).toBe('7.9');
    expect(bot.portfolio.feesPaidCodec).toBe('0');
    delete bot.research!.sellPriceImpactPercent;
    expect(() => valuePortfolio(bot, candle)).toThrow('bots.errors.quote');
  });

  it('requests the whole open lot only on new warmed closes, honoring an explicit exit if supplied', () => {
    const bot = targetBot();
    bot.portfolio.holdings[DAI.address] = dai('1.25');
    bot.portfolio.openLotFeeCodec = xor('0.1');
    expect(evaluateStrategy(bot, candles(['3']), 1000).proposal.reason).toBe('bots.events.warmup');
    const decision = evaluateStrategy(bot, candles(['3', '1']), 2000);
    expect(decision.proposal).toMatchObject({ action: 'sell', amount: '1.25' });
    bot.state = decision.state;
    expect(evaluateStrategy(bot, candles(['3', '1']), 3000).proposal.action).toBe('hold');
    expect(evaluateStrategy(bot, candles(['3', '1', '1']), 3000).proposal.action).toBe('sell');
    bot.strategy.rules!.exit = bandBot().strategy.rules!.exit;
    expect(evaluateStrategy(bot, candles(['3', '1', '1']), 3000).proposal.action).toBe('hold');
    expect(evaluateStrategy(bot, candles(['3', '1', '2']), 3000).proposal.action).toBe('sell');
  });

  it('checks next-close minimum outputs without debiting a rejected entry or exit in a backtest', () => {
    const bot = targetBot();
    delete bot.research;
    const history = {
      candles: candles(['3', '1', '1.61', '3', '1', '1.6', '1.91', '1.92']),
      missing: 0,
      denominationVerified: true,
    };
    const options = { slippagePercent: '0', feeCodec: xor('0.1') };
    expect(() => runBacktest(bot, history, options)).toThrow('bots.errors.quote');
    const fills: BacktestTrade[] = [];
    const result = runBacktest(bot, history, {
      ...options,
      sellFeeCodec: xor('0.2'),
      onTrade: (fill) => fills.push(fill),
    });
    expect(fills).toMatchObject([
      { action: 'buy', timestamp: 6000, outputCodec: dai('1.25') },
      { action: 'sell', timestamp: 8000, outputCodec: xor('2.4') },
    ]);
    expect(result.portfolio.holdings).toEqual({ [XOR.address]: xor('10.1'), [DAI.address]: '0' });
    expect(result.portfolio.feesPaidCodec).toBe(xor('0.3'));
  });

  /** A single open DAI position with both directional network costs reviewed. */
  function openLot(): BotDefinition {
    const bot = roundTrip();
    bot.strategy.exitFloor = 'lot-cost';
    bot.policy.slippagePercent = '0';
    bot.portfolio.holdings = { [XOR.address]: xor('7.9'), [DAI.address]: dai('2') };
    return bot;
  }

  it('keeps the lot floor through copies and permits it only for single-position paper rules', () => {
    const bot = openLot();
    expect(copyStrategyConfig(bot.strategy)).toEqual(bot.strategy);
    expect(() => validateStrategy({ ...bot, mode: 'live' })).toThrow('bots.errors.strategy');
    delete bot.strategy.positionMode;
    expect(() => copyStrategyConfig(bot.strategy)).toThrow('bots.errors.strategy');
    expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
    expect(() => copyStrategyConfig({ ...createBot().strategy, exitFloor: 'lot-cost' })).toThrow(
      'bots.errors.strategy'
    );
  });

  it('requires the current lot to recover both fees without using profit or loss from older trades', () => {
    const bot = openLot();
    bot.portfolio.holdings[XOR.address] = xor('12');
    const blocked = evaluateStrategy(bot, candles(['1', '1.149999999999999999999999999999999999']), 2000);
    expect(blocked).toMatchObject({
      proposal: { action: 'hold', reason: 'bots.events.breakEven' },
      blockedAction: 'sell',
      state: { lastRuleObservationAt: 2000 },
    });
    bot.portfolio.holdings[XOR.address] = xor('4');
    expect(evaluateStrategy(bot, candles(['1', '1.15']), 2000).proposal).toMatchObject({ action: 'sell', amount: '2' });
  });

  it('uses the actual entry fee for the open paper lot and clears it on a full exit', () => {
    const bot = roundTrip();
    bot.strategy.exitFloor = 'lot-cost';
    bot.policy.slippagePercent = '0';
    const buy = {
      inputAsset: XOR.address,
      inputCodec: xor('2'),
      outputAsset: DAI.address,
      outputCodec: dai('2'),
      feeAsset: XOR.address,
      feeCodec: xor('0.15'),
    };
    bot.portfolio = applyPaperFill(bot, buy);
    expect(bot.portfolio.openLotFeeCodec).toBe(xor('0.15'));
    expect(evaluateStrategy(bot, candles(['1', '1.15']), 2000).proposal.action).toBe('hold');
    expect(evaluateStrategy(bot, candles(['1', '1.175']), 2000).proposal.action).toBe('sell');
    bot.portfolio = applyPaperFill(bot, {
      inputAsset: DAI.address,
      inputCodec: dai('2'),
      outputAsset: XOR.address,
      outputCodec: xor('2.35'),
      feeAsset: XOR.address,
      feeCodec: xor('0.2'),
    });
    expect(bot.portfolio).not.toHaveProperty('openLotFeeCodec');
    bot.portfolio = applyPaperFill(bot, { ...buy, feeCodec: '0' });
    expect(evaluateStrategy(bot, candles(['1', '1.1']), 2000).proposal.action).toBe('sell');
  });

  it.each(['sellSwapFeePercent', 'sellPriceImpactPercent', 'slippagePercent'] as const)(
    'deducts the sell-side %s from the full lot and respects explicit replay costs',
    (key) => {
      const bot = openLot();
      if (key === 'slippagePercent') bot.policy.slippagePercent = '1';
      else bot.research![key] = '1';
      const observed = candles(['1', '1.15']);
      expect(evaluateStrategy(bot, observed, 2000).proposal.action).toBe('hold');
      bot.portfolio.openLotFeeCodec = xor('0.4');
      const free = { feeCodec: '0', swapFeePercent: '0', priceImpactPercent: '0' };
      const fees = { buy: { ...free, feeCodec: xor('0.3') }, sell: free, slippagePercent: '0' };
      expect(evaluateStrategy(bot, observed, 2000, fees).proposal.action).toBe('sell');
      fees.sell.feeCodec = '1';
      expect(evaluateStrategy(bot, observed, 2000, fees).proposal.action).toBe('hold');
    }
  );

  it('converts a six-decimal lot to XOR before applying all three directional deductions', () => {
    const bot = openLot();
    bot.assetOut = { ...bot.assetOut, decimals: 6 };
    bot.portfolio.holdings[DAI.address] = toCodec('2', 6);
    bot.research!.sellSwapFeePercent = '1';
    bot.research!.sellPriceImpactPercent = '2';
    bot.policy.slippagePercent = '3';
    expect(evaluateStrategy(bot, candles(['1', '1.22']), 2000).proposal.action).toBe('hold');
    expect(evaluateStrategy(bot, candles(['1', '1.225']), 2000).proposal.action).toBe('sell');
  });

  it('checks the decision close only and still fills an accepted backtest signal at the next close', () => {
    const bot = openLot();
    const fills: BacktestTrade[] = [];
    runBacktest(
      bot,
      { candles: candles(['2', '1', '1', '1.1', '1.15', '0.9']), missing: 0, denominationVerified: true },
      { slippagePercent: '0', feeCodec: xor('0.1'), sellFeeCodec: xor('0.2'), onTrade: (fill) => fills.push(fill) }
    );
    expect(fills).toMatchObject([
      { action: 'buy', timestamp: 3000 },
      { action: 'sell', timestamp: 6000, outputCodec: xor('1.8') },
    ]);
  });

  it('keeps a sell path when evidence is lost without bypassing the full-position trade limit', () => {
    const bot = openLot();
    const exit = () => evaluateStrategy(bot, candles(['0.8', '0.9']), 2000).proposal;
    expect(exit().action).toBe('hold');
    delete bot.research!.sellPriceImpactPercent;
    expect(exit().action).toBe('sell');
    delete bot.research;
    expect(exit().action).toBe('sell');
    bot.policy.maxTradeCodec[DAI.address] = dai('1');
    expect(exit()).toMatchObject({ action: 'hold', reason: 'bots.flow.budgetSkipped' });
  });

  it('requires a strict surplus after both fees and floors deductions at each leg', () => {
    const bot = bandBot();
    const enter = () => evaluateStrategy(bot, candles(['2', '1']), 2000);
    bot.research!.sellNetworkFeeXor = '0.3';
    expect(enter().proposal).toMatchObject({ action: 'hold', reason: 'bots.flow.budgetSkipped' });
    expect(enter().state.lastRuleObservationAt).toBe(2000);
    bot.research!.sellNetworkFeeXor = '0.299999999999999999';
    expect(enter().proposal.action).toBe('buy');
    bot.policy.slippagePercent = '0.000000000000000001';
    expect(enter().proposal.action).toBe('hold');
    bot.policy.slippagePercent = '3';
    bot.research!.sellNetworkFeeXor = '0.2';
    // One slippage deduction would pass. Both legs cost more than the remaining margin.
    expect(enter().proposal.action).toBe('hold');
  });

  it.each(['swapFeePercent', 'sellSwapFeePercent', 'priceImpactPercent', 'sellPriceImpactPercent'] as const)(
    'counts the reviewed %s and refuses a missing rate',
    (key) => {
      const bot = bandBot();
      const enter = () => evaluateStrategy(bot, candles(['2', '1']), 2000).proposal.action;
      expect(enter()).toBe('buy');
      bot.research![key] = '5';
      expect(enter()).toBe('hold');
      delete bot.research![key];
      expect(enter()).toBe('hold');
    }
  );

  it('sits out entries after a fee review is removed and still lets an existing position close', () => {
    const bot = bandBot();
    delete bot.research!.sellNetworkFeeXor;
    expect(evaluateStrategy(bot, candles(['2', '1']), 2000).proposal.action).toBe('hold');
    delete bot.research;
    expect(evaluateStrategy(bot, candles(['2', '1']), 2000).proposal.action).toBe('hold');
    bot.portfolio.holdings[DAI.address] = dai('2');
    expect(evaluateStrategy(bot, candles(['1', '2']), 2000).proposal).toMatchObject({ action: 'sell', amount: '2' });
  });

  it('uses the chosen backtest costs without borrowing a saved fee review', () => {
    const bot = bandBot();
    const history = { candles: candles(['3', '1', '1', '2', '2']), missing: 0, denominationVerified: true };
    const options = { slippagePercent: '0.5', feeCodec: xor('0.1'), sellFeeCodec: xor('0.2') };
    expect(runBacktest(bot, history, { ...options, sellPriceImpactPercent: '5' }).trades).toBe(0);
    expect(runBacktest(bot, history, { ...options, slippagePercent: '3' }).trades).toBe(0);
    delete bot.research;
    expect(runBacktest(bot, history, options).trades).toBe(2);
  });

  it('does not let simulated costs replace the observed fees on a live decision', () => {
    const bot = bandBot();
    bot.mode = 'live';
    bot.research!.sellPriceImpactPercent = '5';
    const free = { feeCodec: '0', swapFeePercent: '0', priceImpactPercent: '0' };
    const result = evaluateStrategy(bot, candles(['2', '1']), 2000, { buy: free, sell: free, slippagePercent: '0' });
    expect(result.proposal).toMatchObject({ action: 'hold', reason: 'bots.flow.budgetSkipped' });
  });

  it('opens once, sells all acquired DAI on the following close and can enter again after settlement', () => {
    const bot = roundTrip();
    const fills: BacktestTrade[] = [];
    const result = runBacktest(
      bot,
      { candles: candles(['3', '1', '1', '0.8', '1.6', '1.7']), missing: 0, denominationVerified: true },
      { slippagePercent: '0', feeCodec: xor('0.1'), sellFeeCodec: xor('0.2'), onTrade: (fill) => fills.push(fill) }
    );
    expect(fills).toMatchObject([
      { action: 'buy', timestamp: 3000, inputCodec: xor('2'), outputCodec: dai('2') },
      { action: 'sell', timestamp: 6000, inputCodec: dai('2'), outputCodec: xor('3.4') },
    ]);
    expect(result.portfolio.holdings).toEqual({ [XOR.address]: xor('11.1'), [DAI.address]: '0' });
    expect(result.portfolio.feesPaidCodec).toBe(xor('0.3'));
    bot.portfolio = result.portfolio;
    expect(evaluateStrategy(bot, candles(['2', '1']), 7000).proposal.action).toBe('buy');
  });

  it('respects base units and the output ceiling without slicing a position or changing legacy rules', () => {
    const bot = roundTrip();
    const history = candles(['1', '2']);
    bot.portfolio.holdings[DAI.address] = dai('2.000000000000000001');
    expect(evaluateStrategy(bot, history, 2000).proposal.amount).toBe('2.000000000000000001');
    bot.policy.maxTradeCodec[DAI.address] = dai('2');
    expect(evaluateStrategy(bot, history, 2000).proposal.action).toBe('hold');
    const dip = candles(['2', '1']);
    const waiting = evaluateStrategy(bot, dip, 2000);
    expect(waiting.proposal.action).toBe('hold');
    expect(waiting.state.lastRuleObservationAt).toBe(2000);
    delete bot.strategy.positionMode;
    expect(evaluateStrategy(bot, history, 2000).proposal.amount).toBe('1');
    expect(evaluateStrategy(bot, dip, 2000).proposal.action).toBe('buy');
  });

  it('keeps room for both observed network fees at the exact reserve boundary', () => {
    const bot = roundTrip();
    const enter = () => evaluateStrategy(bot, candles(['2', '1']), 2000).proposal.action;
    bot.portfolio.feesPaidCodec = xor('1.7');
    expect(enter()).toBe('buy');
    bot.portfolio.feesPaidCodec = xor('1.700000000000000001');
    expect(enter()).toBe('hold');
    delete bot.research!.sellNetworkFeeXor;
    expect(enter()).toBe('buy');
    bot.portfolio.feesPaidCodec = xor('1.81');
    expect(enter()).toBe('hold');
    bot.portfolio.holdings[DAI.address] = dai('1');
    expect(evaluateStrategy(bot, candles(['1', '2']), 2000).proposal.action).toBe('sell');
  });

  it('copies only the explicit rules opt-in and rejects unsafe allocations and missing exits', () => {
    const bot = roundTrip();
    expect(copyStrategyConfig(bot.strategy)).toEqual(bot.strategy);
    expect(copyStrategyConfig(createBot().strategy)).not.toHaveProperty('positionMode');
    for (const strategy of [
      { ...createBot().strategy, positionMode: 'round-trip' as const },
      { ...bot.strategy, positionMode: 'other' as 'round-trip' },
      { ...bot.strategy, rules: { ...bot.strategy.rules!, exit: null } },
    ]) {
      expect(() => copyStrategyConfig(strategy)).toThrow('bots.errors.strategy');
      expect(() => validateStrategy({ ...bot, strategy })).toThrow('bots.errors.strategy');
    }
    expect(() => validateStrategy({ ...bot, assetIn: base })).toThrow('bots.errors.strategy');
    bot.portfolio.initial[DAI.address] = '1';
    expect(() => evaluateStrategy(bot, candles(['1', '2']), 2000)).toThrow('bots.errors.strategy');
  });
});

describe('break-even exit floor', () => {
  /** A rules bot holding 10 VAL bought with 10 of its 100 XOR, whose exit fires on any rise above its 2-close mean. */
  function holding(exitFloor?: 'break-even'): BotDefinition {
    const bot = createBot();
    bot.strategy = {
      ...bot.strategy,
      kind: 'rules',
      threshold: '',
      rules: {
        version: 1,
        entry: {
          operator: 'all',
          conditions: [{ kind: 'deviation', window: 2, direction: 'below', threshold: '-90' }],
        },
        exit: { operator: 'all', conditions: [{ kind: 'deviation', window: 2, direction: 'above', threshold: '1' }] },
      },
      ...(exitFloor ? { exitFloor } : {}),
    };
    bot.portfolio.holdings = { base: '90000000', quote: '10000000' };
    bot.research = {
      version: 1,
      source: 'live',
      testedAt: 1,
      startAt: 0,
      endAt: 1,
      coverage: 1,
      validation: 'none',
      trainPercent: 50,
      folds: 2,
      optimized: false,
      returnPercent: '0',
      drawdownPercent: '0',
      trades: 0,
      networkFeeXor: '0.1',
      swapFeePercent: '0.6',
      sellNetworkFeeXor: '0.1',
      sellSwapFeePercent: '0.6',
      sellPriceImpactPercent: '2',
    };
    return bot;
  }

  it('sells on the exit signal while the whole bot stays above its starting budget after costs', () => {
    // 90 + 10 × 1.2 × 0.994 × 0.98 − 0.1 = 101.59 ≥ 100.
    const decision = evaluateStrategy(holding('break-even'), candles(['1', '1', '1.2']), 4000);
    expect(decision.proposal).toMatchObject({ action: 'sell', reason: 'bots.rules.exitMatch' });
  });

  it('holds an exit that would end below the starting budget, keeping the sell direction', () => {
    // The mean fell: +3% over it, but 90 + 10 × 0.85 × 0.994 × 0.98 − 0.1 = 98.18 < 100.
    const decision = evaluateStrategy(holding('break-even'), candles(['0.8', '0.8', '0.85']), 4000);
    expect(decision.proposal).toMatchObject({ action: 'hold', reason: 'bots.events.breakEven' });
    expect(decision.blockedAction).toBe('sell');
    // The same close is consumed, so a later block cannot retry it.
    expect(decision.state.lastRuleObservationAt).toBe(3000);
    // Without the floor the moving-mean exit sells at a loss.
    expect(evaluateStrategy(holding(), candles(['0.8', '0.8', '0.85']), 4000).proposal.action).toBe('sell');
  });

  it('values holdings at the close alone when an edit removed the saved costs', () => {
    const bot = holding('break-even');
    delete bot.research;
    expect(sellKeepsBreakEven(bot, new FPNumber('0.95', 36))).toBe(false);
    expect(sellKeepsBreakEven(bot, new FPNumber('1.01', 36))).toBe(true);
  });

  it('checks exact full and partial sale minimums after the quoted fee, independently of the close', () => {
    const bot = holding('break-even');
    const sale = {
      inputAsset: 'quote',
      inputCodec: '10000000',
      outputAsset: 'base',
      outputCodec: '10100000',
      feeAsset: 'base',
      feeCodec: '100000',
    };
    expect(sellKeepsBreakEven(bot, new FPNumber('1.2', 36))).toBe(true);
    expect(acceptsPaperQuote(bot, sale)).toBe(true);
    expect(acceptsPaperQuote(bot, { ...sale, outputCodec: '10099999' })).toBe(false);
    expect(acceptsPaperQuote(bot, { ...sale, feeCodec: '100001' })).toBe(false);
    expect(acceptsPaperQuote(bot, { ...sale, feeAsset: 'quote' })).toBe(false);
    expect(acceptsPaperQuote(bot, { ...sale, inputCodec: '10000001' })).toBe(false);
    const partial = { ...sale, inputCodec: '2500000', outputCodec: '2600000' };
    expect(acceptsPaperQuote(bot, partial)).toBe(true);
    expect(acceptsPaperQuote(bot, { ...partial, outputCodec: '2599999' })).toBe(false);
    expect(acceptsPaperQuote(bot, fill)).toBe(true);
    expect(acceptsPaperQuote(holding(), { ...sale, outputCodec: '9000000' })).toBe(true);
  });

  it('recovers the input balance without counting reserved fee tokens as sellable inventory', () => {
    const bot = holding('break-even');
    bot.policy.feeAsset = bot.assetOut;
    bot.portfolio.initial.quote = bot.policy.feeBudgetCodec;
    bot.portfolio.holdings.quote = '20000000';
    const sale = {
      inputAsset: 'quote',
      inputCodec: '10000000',
      outputAsset: 'base',
      outputCodec: '10000000',
      feeAsset: 'quote',
      feeCodec: '100000',
    };
    expect(acceptsPaperQuote(bot, { ...sale, outputCodec: '9999999' })).toBe(false);
    expect(acceptsPaperQuote(bot, sale)).toBe(true);
    expect(applyPaperFill(bot, sale).holdings).toEqual({ base: '100000000', quote: '9900000' });
  });

  it('keeps dedicated goal, campaign and whole-position checks separate from ordinary sales', () => {
    const bot = holding('break-even');
    expect(checksSaleMinimum(bot)).toBe(true);
    expect(checksSaleMinimum({ ...bot, discoveryCampaignId: 'generation' })).toBe(false);
    expect(checksSaleMinimum({ ...bot, strategy: { ...bot.strategy, positionMode: 'round-trip' } })).toBe(false);
    bot.goal = { title: 'Goal', targetReturnPercent: '5', maxLossPercent: '10', durationMs: 3600000 };
    expect(checksSaleMinimum(bot)).toBe(false);
  });

  it('accepts the floor only on rules strategies and keeps it through copies', () => {
    const bot = holding('break-even');
    expect(copyStrategyConfig(bot.strategy).exitFloor).toBe('break-even');
    expect(() => validateStrategy({ ...bot, strategy: { ...createBot().strategy, exitFloor: 'break-even' } })).toThrow(
      'bots.errors.strategy'
    );
    expect(() =>
      validateStrategy({ ...bot, strategy: { ...bot.strategy, exitFloor: 'never' as unknown as 'break-even' } })
    ).toThrow('bots.errors.strategy');
  });
});

describe('isolated paper holdings', () => {
  it('protects output fee capital across a buy and sell without stranding earned XOR or double-charging fees', () => {
    const bot = createBot();
    bot.policy.feeAsset = bot.assetOut;
    bot.portfolio.initial.quote = bot.policy.feeBudgetCodec;
    bot.portfolio.holdings.quote = bot.policy.feeBudgetCodec;
    const buy = { ...fill, feeAsset: 'quote' };
    const sell = {
      ...buy,
      inputAsset: 'quote',
      inputCodec: '5000000',
      outputAsset: 'base',
      outputCodec: '15000000',
    };
    expect(() => applyPaperFill(bot, sell)).toThrow('bots.errors.balance');
    bot.portfolio = applyPaperFill(bot, buy);
    expect(bot.portfolio.holdings).toEqual({ base: '90000000', quote: '14000000' });
    expect(() => applyPaperFill(bot, { ...sell, inputCodec: '5000001' })).toThrow('bots.errors.balance');
    bot.portfolio = applyPaperFill(bot, sell);
    expect(bot.portfolio.holdings).toEqual({ base: '105000000', quote: '8000000' });
    expect(bot.portfolio.feesPaidCodec).toBe('2000000');
    expect(() => applyPaperFill(bot, { ...sell, inputCodec: '1' })).toThrow('bots.errors.balance');
  });
  it('debits input plus fee exactly without mutating source and reuses sale proceeds', () => {
    const bot = createBot();
    const first = applyPaperFill(bot, fill);
    expect(first.holdings).toEqual({ base: '89000000', quote: '5000000' });
    expect(bot.portfolio.holdings.base).toBe('100000000');
    bot.portfolio = first;
    bot.portfolio = applyPaperFill(bot, {
      ...fill,
      inputAsset: 'quote',
      inputCodec: '5000000',
      outputAsset: 'base',
      outputCodec: '15000000',
    });
    expect(bot.portfolio.holdings).toEqual({ base: '103000000', quote: '0' });
    expect(bot.portfolio.feesPaidCodec).toBe('2000000');
    expect(applyPaperFill(bot, fill).trades).toBe(3);
  });
  it('cannot spend unallocated balances or credit output before paying a fee', () => {
    const bot = createBot();
    bot.portfolio.holdings.base = '10000000';
    expect(() => applyPaperFill(bot, fill)).toThrow('bots.errors.balance');
    bot.portfolio.holdings = { base: '0', quote: '5000000' };
    expect(() =>
      applyPaperFill(bot, {
        ...fill,
        inputAsset: 'quote',
        inputCodec: '5000000',
        outputAsset: 'base',
        outputCodec: '15000000',
      })
    ).toThrow('bots.errors.balance');
  });
  it('enforces pairs, individual caps, fee identity and lifetime fee budget', () => {
    const bot = createBot();
    expect(() => applyPaperFill(bot, { ...fill, outputAsset: 'attacker' })).toThrow('bots.errors.proposal');
    expect(() => applyPaperFill(bot, { ...fill, feeAsset: 'quote' })).toThrow('bots.errors.proposal');
    expect(() => applyPaperFill(bot, { ...fill, inputCodec: '100000001' })).toThrow('bots.errors.policy');
    bot.portfolio.feesPaidCodec = '10000000';
    expect(() => applyPaperFill(bot, fill)).toThrow('bots.errors.feeBudget');
  });
  it('preserves huge integer holdings and assets with different decimals', () => {
    const bot = createBot();
    bot.portfolio.holdings.base = '999999999999999999999999999999';
    bot.assetOut.decimals = 2;
    const result = applyPaperFill(bot, { ...fill, inputCodec: '1', outputCodec: '1', feeCodec: '0' });
    expect(result.holdings.base).toBe('999999999999999999999999999998');
    bot.portfolio = result;
    expect(valuePortfolio(bot, { timestamp: 1, close: '2' })).toBe('1000000000000000000000000.019998');
  });
});

describe('historical simulation and performance', () => {
  it('requires historical provenance and denomination proof without a demo or import bypass', () => {
    const bot = createBot();
    const history = { candles: candles(['2', '2']), missing: 0, denominationVerified: false };
    expect(() => runBacktest(bot, history, { slippagePercent: '0', feeCodec: '0' })).toThrow(
      'bots.errors.denomination'
    );
    for (const label of ['demo', 'imported']) {
      for (const denominationVerified of [false, true]) {
        expect(() =>
          runBacktest(
            bot,
            { ...history, denominationVerified },
            { slippagePercent: '0', feeCodec: '0', dataSource: label as 'historical' }
          )
        ).toThrow('bots.errors.history');
      }
    }
    expect(history.denominationVerified).toBe(false);
    expect(
      runBacktest(bot, { ...history, denominationVerified: true }, { slippagePercent: '0', feeCodec: '0' }).dataSource
    ).toBe('historical');
  });
  it('emits exact buy markers only for accepted next-candle fills', () => {
    const bot = createBot();
    bot.portfolio.initial.base = '11000000';
    bot.policy.feeBudgetCodec = '1000000';
    const markers: Readonly<BacktestTrade>[] = [];
    const result = runBacktest(
      bot,
      { candles: candles(['2', '4', '4']), missing: 0, denominationVerified: true },
      {
        slippagePercent: '0',
        feeCodec: '1000000',
        onTrade: (trade) => markers.push(trade),
      }
    );
    expect(result.trades).toBe(1);
    expect(markers).toEqual([
      {
        timestamp: 2000,
        action: 'buy',
        price: '4',
        amount: '10',
        reason: 'bots.events.scheduled',
        inputAsset: 'base',
        inputCodec: '10000000',
        outputAsset: 'quote',
        outputCodec: '2500000',
        feeAsset: 'base',
        feeCodec: '1000000',
      },
    ]);
  });
  it('emits sell input units and exact fee debits without counting an unfunded sale', () => {
    const bot = createBot();
    bot.strategy.kind = 'threshold';
    bot.strategy.direction = 'above';
    bot.portfolio.initial.quote = '5000000';
    const markers: Readonly<BacktestTrade>[] = [];
    const result = runBacktest(
      bot,
      { candles: candles(['2', '3', '4']), missing: 0, denominationVerified: true },
      {
        slippagePercent: '0',
        feeCodec: '1000000',
        onTrade: (trade) => markers.push(trade),
      }
    );
    expect(result.trades).toBe(1);
    expect(markers[0]).toMatchObject({
      timestamp: 2000,
      action: 'sell',
      price: '3',
      amount: '5',
      inputAsset: 'quote',
      inputCodec: '5000000',
      outputAsset: 'base',
      outputCodec: '15000000',
      feeCodec: '1000000',
    });
    expect(result.portfolio.holdings.base).toBe('114000000');
  });
  it('charges the observed reverse-route fee and network amount for sells independently of buy fees', () => {
    const bot = createBot();
    bot.strategy.kind = 'threshold';
    bot.strategy.direction = 'above';
    bot.portfolio.initial.quote = '5000000';
    const trades: Readonly<BacktestTrade>[] = [];
    const result = runBacktest(
      bot,
      { candles: candles(['2', '3']), missing: 0, denominationVerified: true },
      {
        slippagePercent: '0',
        feeCodec: '1000000',
        swapFeePercent: '1',
        sellFeeCodec: '2000000',
        sellSwapFeePercent: '10',
        onTrade: (trade) => trades.push(trade),
      }
    );
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({
      action: 'sell',
      inputCodec: '5000000',
      outputCodec: '13500000',
      feeCodec: '2000000',
    });
    expect(result.portfolio.holdings.base).toBe('111500000');
    expect(result.portfolio.feesPaidCodec).toBe('2000000');
    const buy = runBacktest(
      createBot(),
      { candles: candles(['2', '2']), missing: 0, denominationVerified: true },
      {
        slippagePercent: '0',
        feeCodec: '1000000',
        swapFeePercent: '1',
        sellFeeCodec: '2000000',
        sellSwapFeePercent: '10',
      }
    );
    expect(buy.portfolio.holdings).toEqual({ base: '89000000', quote: '4950000' });
    expect(buy.portfolio.feesPaidCodec).toBe('1000000');
  });

  it.each([{ sellFeeCodec: '-1' }, { sellSwapFeePercent: '100' }, { sellSwapFeePercent: '' }])(
    'rejects invalid reverse-route fee observations %j',
    (patch) => {
      expect(() =>
        runBacktest(
          createBot(),
          { candles: candles(['2', '2']), missing: 0, denominationVerified: true },
          {
            slippagePercent: '0',
            feeCodec: '1000000',
            ...patch,
          }
        )
      ).toThrow();
    }
  );

  it.each([
    [1000, 5],
    [2000, 3],
    [3000, 2],
  ])('respects a %i ms fill interval without adding an extra candle', (intervalMs, trades) => {
    const bot = createBot();
    bot.strategy.intervalMs = intervalMs;
    const result = runBacktest(
      bot,
      { candles: candles(['2', '2', '2', '2', '2', '2']), missing: 0, denominationVerified: true },
      { slippagePercent: '0', feeCodec: '0' }
    );
    expect(result.trades).toBe(trades);
    expect(result.portfolio.holdings.base).toBe(String(100_000_000 - trades * 10_000_000));
  });
  it('values quote holdings precisely and requires an external fee asset price', () => {
    const bot = createBot();
    bot.portfolio.holdings.quote = '1000000';
    expect(valuePortfolio(bot, { timestamp: 1, close: '2.000000000000000001' })).toBe('102.000000000000000001');
    bot.policy.feeAsset = { address: 'fee', symbol: 'FEE', decimals: 3 };
    bot.portfolio.holdings.fee = '1000';
    expect(() => valuePortfolio(bot, { timestamp: 1, close: '2' })).toThrow('bots.errors.history');
    expect(valuePortfolio(bot, { timestamp: 1, close: '2', feeClose: '3' })).toBe('105');
  });
  it('reports loss, peak drawdown, and zero capital without NaN', () => {
    expect(
      portfolioPerformance([
        { timestamp: 1, value: '100', benchmark: '100' },
        { timestamp: 2, value: '125', benchmark: '100' },
        { timestamp: 3, value: '75', benchmark: '100' },
      ])
    ).toEqual({ drawdownPercent: '40', returnPercent: '-25' });
    expect(portfolioPerformance([])).toEqual({ drawdownPercent: '0', returnPercent: '0' });
    expect(portfolioPerformance([{ timestamp: 1, value: '0', benchmark: '0' }]).returnPercent).toBe('0');
  });
  it('includes first-trade slippage and fees in net return and restarts from initial capital', () => {
    const bot = createBot();
    bot.portfolio.holdings.base = '1';
    bot.state.lastTradeAt = 999999;
    const result = runBacktest(
      bot,
      { candles: candles(['2', '2']), missing: 2, denominationVerified: true },
      { slippagePercent: '10', feeCodec: '1000000' }
    );
    expect(result.portfolio.holdings).toEqual({ base: '89000000', quote: '4500000' });
    expect(result.returnPercent).toBe('-2');
    expect(result.drawdownPercent).toBe('2');
    expect(result.coverage).toBe(0.5);
    expect(bot.portfolio.holdings.base).toBe('1');
  });
  it('does not look ahead in threshold execution or borrow simulated funds', () => {
    const bot = createBot();
    bot.strategy.kind = 'threshold';
    const result = runBacktest(
      bot,
      { candles: candles(['3', '1', '2']), missing: 0, denominationVerified: true },
      { slippagePercent: '0', feeCodec: '0' }
    );
    expect(result.trades).toBe(1);
    expect(result.equity[1].value).toBe('100');
    expect(result.portfolio.holdings.quote).toBe('5000000');
    bot.portfolio.initial.base = '10000000';
    expect(
      runBacktest(
        bot,
        { candles: candles(['1', '1']), missing: 0, denominationVerified: true },
        { slippagePercent: '0', feeCodec: '1000000' }
      ).trades
    ).toBe(0);
  });
  it('cannot fill a final-candle signal or use its signal price as a fill', () => {
    const bot = createBot();
    expect(
      runBacktest(
        bot,
        { candles: candles(['1']), missing: 0, denominationVerified: true },
        { slippagePercent: '0', feeCodec: '0' }
      ).trades
    ).toBe(0);
    const result = runBacktest(
      bot,
      { candles: candles(['1', '10']), missing: 0, denominationVerified: true },
      { slippagePercent: '0', feeCodec: '0' }
    );
    expect(result.trades).toBe(1);
    expect(result.portfolio.holdings.quote).toBe('1000000');
  });
  it('rejects uncertain denomination, AI replay, empty history and invalid slippage', () => {
    const bot = createBot();
    const history = { candles: candles(['2']), missing: 0, denominationVerified: false };
    expect(() => runBacktest(bot, history, { slippagePercent: '0', feeCodec: '0' })).toThrow(
      'bots.errors.denomination'
    );
    history.denominationVerified = true;
    expect(() => runBacktest(bot, history, { slippagePercent: '100', feeCodec: '0' })).toThrow('bots.errors.policy');
    bot.strategy.kind = 'ai';
    expect(() => runBacktest(bot, history, { slippagePercent: '0', feeCodec: '0' })).toThrow('bots.errors.backtestAi');
  });
});
