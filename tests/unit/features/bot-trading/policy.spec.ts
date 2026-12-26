import { describe, expect, it } from 'vitest';
import {
  assertPreparedContext,
  assertQuote,
  consentIdentity,
  passesPaperQuotePolicy,
  EXTENDED_SESSION_MAX_MS,
  reviewedSettings,
  SESSION_MAX_MS,
  validatePolicy,
} from '@/features/bot-trading/policy';
import { SwapModule } from '@/lib/substrate/sdk/swap';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { toCodec } from '@/features/bot-trading/amounts';
import type { AgentSwapQuote, AgentPreparedSwap } from '@/features/agent-trading/types';
import { executionBot, executionStatus } from './execution-fixtures';

/** Context-only fixture; the existing live suite tests integrity using service-issued complete envelopes. */
function contextFixture() {
  const bot = executionBot();
  const status = executionStatus();
  const prepared = {
    envelope: {
      preparedAt: 1000,
      expiresAt: 301000,
      preparedAtBlock: 42,
      expiresAtBlock: 50,
      network: { genesisHash: bot.network, runtimeSpecVersion: status.node.runtimeSpecVersion },
      signer: { address: bot.account, source: status.wallet.source },
    },
  } as AgentPreparedSwap;
  return { bot, status, prepared };
}

describe('SDK minimum output', () => {
  /** A genuine SDK bound where rounding the retained amount would produce a different minimum. */
  function offer(action: 'buy' | 'sell') {
    const bot = executionBot();
    bot.mode = 'paper';
    bot.assetIn = XOR;
    bot.assetOut = DAI;
    bot.strategy.kind = 'rules';
    bot.strategy.positionMode = 'round-trip';
    bot.strategy.exitFloor = 'quote-target';
    bot.policy.slippagePercent = '0.5';
    bot.policy.maxTradeCodec = { [XOR.address]: toCodec('2', 18), [DAI.address]: toCodec('20', 18) };
    bot.portfolio.holdings = { [XOR.address]: toCodec('10', 18), [DAI.address]: toCodec('10', 18) };
    const [assetIn, assetOut] = action === 'buy' ? [XOR, DAI] : [DAI, XOR];
    const amountOut = '12.231928488790116015';
    const swap = new SwapModule({} as never);
    const minimum = swap.getMinMaxValue(assetIn, assetOut, '2', amountOut, false, '0.5');
    const quote = {
      assetIn,
      assetOut,
      amountIn: '2',
      amountOut,
      amountInMeta: { codec: toCodec('2', 18) },
      request: { side: 'input', slippageTolerance: '0.5' },
      priceImpact: '-1.1',
      minMaxCodec: minimum,
    } as AgentSwapQuote;
    const proposal = { action, amount: '2', reason: 'test' };
    return { bot, proposal, quote, minimum };
  }

  it('applies the reviewed Smart sale cap to the full paper quote before deducting slippage', () => {
    const { bot, proposal, quote, minimum } = offer('buy');
    bot.strategy.quotePolicy = 'smart-v5';
    bot.strategy.amount = '3';
    const quoted = BigInt(toCodec(quote.amountOut, DAI.decimals));
    expect(quoted - 1n).toBeGreaterThan(BigInt(minimum));
    bot.policy.maxTradeCodec[DAI.address] = (quoted - 1n).toString();
    expect(passesPaperQuotePolicy(bot, proposal, quote)).toBe(false);
    bot.policy.maxTradeCodec[DAI.address] = quoted.toString();
    expect(passesPaperQuotePolicy(bot, proposal, quote)).toBe(true);
    bot.strategy.quotePolicy = 'smart-v4';
    bot.policy.maxTradeCodec[DAI.address] = minimum;
    expect(passesPaperQuotePolicy(bot, proposal, quote)).toBe(true);
  });

  it.each(['buy', 'sell'] as const)('checks the exact SDK %s bound without a one-unit tolerance', (action) => {
    const { bot, proposal, quote, minimum } = offer(action);
    expect(minimum).toBe('12170768846346165435');
    expect(() => assertQuote(bot, proposal, quote)).not.toThrow();
    for (const delta of [-1n, 1n]) {
      expect(() => assertQuote(bot, proposal, { ...quote, minMaxCodec: String(BigInt(minimum) + delta) })).toThrow(
        'bots.errors.policy'
      );
    }
    expect(() => assertQuote({ ...bot, mode: 'live' }, proposal, quote)).toThrow('bots.errors.policy');
  });

  it.each(['buy', 'sell'] as const)('accepts only the exact SDK minimum for a live manual %s', (action) => {
    const { bot, proposal, quote, minimum } = offer(action);
    bot.mode = 'live';
    delete bot.strategy.positionMode;
    delete bot.strategy.exitFloor;
    expect(() => assertQuote(bot, proposal, quote)).not.toThrow();
    for (const delta of [-1n, 1n]) {
      expect(() => assertQuote(bot, proposal, { ...quote, minMaxCodec: String(BigInt(minimum) + delta) })).toThrow(
        'bots.errors.policy'
      );
    }
  });

  it.each(['buy', 'sell'] as const)('permits an impact hold for %s only on paper quote targets', (action) => {
    const { bot, proposal, quote } = offer(action);
    const limit = { ...quote, priceImpact: '-5.000000000000000000' };
    expect(passesPaperQuotePolicy(bot, proposal, limit)).toBe(true);
    const over = { ...quote, priceImpact: '-5.000000000000000001' };
    expect(passesPaperQuotePolicy(bot, proposal, over)).toBe(false);
    expect(passesPaperQuotePolicy(bot, proposal, { ...quote, priceImpact: '5.01' })).toBe(false);
    expect(() => assertQuote(bot, proposal, over)).toThrow('bots.errors.policy');
    // Use a quote with the same exact minimum under both rounding conventions.
    const common = { ...over, amountOut: '2', minMaxCodec: toCodec('1.99', 18) };
    expect(() => passesPaperQuotePolicy({ ...bot, mode: 'live' }, proposal, common)).toThrow('bots.errors.policy');
    for (const exitFloor of [undefined, 'break-even', 'lot-cost'] as const)
      expect(() =>
        passesPaperQuotePolicy({ ...bot, strategy: { ...bot.strategy, exitFloor } }, proposal, common)
      ).toThrow('bots.errors.policy');
  });

  it.each(['super-smart-edge', 'super-smart-pulse'] as const)(
    '%s applies the absolute opening limit as well as the relative headroom check',
    (policy) => {
      const { bot, proposal, quote } = offer('buy');
      bot.strategy.quotePolicy = policy;
      bot.strategy.amount = '2.4';
      bot.policy.maxPriceImpactPercent = '10';
      bot.portfolio.trades = 0;
      expect(passesPaperQuotePolicy(bot, proposal, { ...quote, priceImpact: '-2.5' })).toBe(true);
      expect(passesPaperQuotePolicy(bot, proposal, { ...quote, priceImpact: '-2.500000000000000001' })).toBe(false);
      bot.portfolio.trades = 2;
      expect(passesPaperQuotePolicy(bot, proposal, { ...quote, priceImpact: '-3' })).toBe(true);
    }
  );

  const reboundPolicies = [
    'smart',
    'super-smart',
    'super-smart-flex',
    'super-smart-adaptive',
    'super-smart-shield',
    'super-smart-edge',
    'super-smart-pulse',
    'rebound-range',
    'rebound-swing',
    'quiet-range',
    'quiet-swing',
    'recovery-range',
    'recovery-swing',
  ] as const;
  it.each(reboundPolicies)('reserves impact room only when buying with %s', (policy) => {
    const { bot, proposal, quote } = offer('buy');
    bot.strategy.quotePolicy = policy;
    if (policy === 'super-smart-edge' || policy === 'super-smart-pulse') bot.strategy.amount = '3';
    bot.policy.maxPriceImpactPercent = '6';
    const boundary =
      policy === 'super-smart-flex' ||
      policy === 'super-smart-adaptive' ||
      policy === 'super-smart-shield' ||
      policy === 'super-smart-edge' ||
      policy === 'super-smart-pulse'
        ? '5.1'
        : '5.7';
    expect(passesPaperQuotePolicy(bot, proposal, { ...quote, priceImpact: `-${boundary}` })).toBe(true);
    expect(passesPaperQuotePolicy(bot, proposal, { ...quote, priceImpact: `${boundary}00000000000000001` })).toBe(
      false
    );
    expect(passesPaperQuotePolicy(bot, proposal, { ...quote, priceImpact: '-5.84' })).toBe(false);
    const sale = offer('sell');
    expect(passesPaperQuotePolicy(bot, sale.proposal, { ...sale.quote, priceImpact: '-6' })).toBe(true);
    expect(passesPaperQuotePolicy(bot, sale.proposal, { ...sale.quote, priceImpact: '6.01' })).toBe(false);
    bot.strategy.quotePolicy = 'momentum-swing';
    expect(passesPaperQuotePolicy(bot, proposal, { ...quote, priceImpact: '-6' })).toBe(true);
  });

  it('rejects malformed impact evidence without coercing missing values to zero', () => {
    const { bot, proposal, quote } = offer('buy');
    for (const priceImpact of [
      null,
      undefined,
      6,
      '',
      'NaN',
      'Infinity',
      ' 6',
      '6e0',
      '+6',
      '--6',
      '100.1',
      '-6.0000000000000000001',
    ])
      expect(() => passesPaperQuotePolicy(bot, proposal, { ...quote, priceImpact: priceImpact as string })).toThrow(
        'bots.errors.policy'
      );
  });

  it('rejects mismatched orders and altered minimum outputs even above the ceiling', () => {
    const { bot, proposal, quote, minimum } = offer('buy');
    const over = { ...quote, priceImpact: '-6' };
    for (const changes of [
      { assetIn: quote.assetOut },
      { assetOut: { ...quote.assetOut, decimals: 17 } },
      { amountIn: '1' },
      { amountInMeta: { ...quote.amountInMeta, codec: '1' } },
      { amountOut: '1' },
      { request: { ...quote.request, slippageTolerance: '0.6' } },
      { request: { ...quote.request, side: 'output' as const } },
      { minMaxCodec: '0' },
      { minMaxCodec: String(BigInt(minimum) - 1n) },
    ])
      expect(() => passesPaperQuotePolicy(bot, proposal, { ...over, ...changes })).toThrow('bots.errors.policy');
    expect(() => passesPaperQuotePolicy(bot, { ...proposal, amount: '21' }, over)).toThrow('bots.errors.policy');
  });
});

describe('last-boundary prepared swap context', () => {
  it('accepts fresh context synchronously, including the supported age and block endpoints', () => {
    const h = contextFixture();
    expect(assertPreparedContext(h.bot, h.prepared, h.status, 1000)).toBeUndefined();
    h.status.node.blockNumber = 50;
    expect(assertPreparedContext(h.bot, h.prepared, h.status, 31000)).toBeUndefined();
  });

  it.each([999, 31001, NaN, Infinity, -1, 1000.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects future preparation, over-age or invalid check time %s',
    (now) => {
      const h = contextFixture();
      expect(() => assertPreparedContext(h.bot, h.prepared, h.status, now)).toThrow('bots.errors.intent');
    }
  );

  it('rejects expiration exactly at the boundary even if the short quote age is still valid', () => {
    const h = contextFixture();
    h.prepared.envelope.expiresAt = 2000;
    expect(() => assertPreparedContext(h.bot, h.prepared, h.status, 1999)).not.toThrow();
    expect(() => assertPreparedContext(h.bot, h.prepared, h.status, 2000)).toThrow('bots.errors.intent');
  });

  it.each([
    ['preparedAt', NaN],
    ['preparedAt', -1],
    ['preparedAt', 1000.5],
    ['expiresAt', Infinity],
    ['expiresAt', 999],
    ['expiresAt', 1000],
    ['expiresAt', Number.MAX_SAFE_INTEGER + 1],
    ['preparedAtBlock', -1],
    ['preparedAtBlock', 42.5],
    ['expiresAtBlock', 41],
    ['expiresAtBlock', NaN],
    ['expiresAtBlock', Number.MAX_SAFE_INTEGER + 1],
  ] as const)('rejects malformed envelope %s=%s', (field, value) => {
    const h = contextFixture();
    h.prepared.envelope[field] = value;
    expect(() => assertPreparedContext(h.bot, h.prepared, h.status, 2000)).toThrow('bots.errors.intent');
  });

  it.each([41, 51, NaN, Infinity, 42.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects regressed, expired or invalid current block %s',
    (block) => {
      const h = contextFixture();
      h.status.node.blockNumber = block;
      expect(() => assertPreparedContext(h.bot, h.prepared, h.status, 2000)).toThrow('bots.errors.intent');
    }
  );

  it.each(['network', 'runtime', 'wallet', 'source', 'node-disconnected', 'wallet-disconnected'])(
    'refuses a changed %s after asynchronous admission',
    (change) => {
      const h = contextFixture();
      if (change === 'network') h.status.node.genesisHash = 'other-network';
      if (change === 'runtime') h.status.node.runtimeSpecVersion++;
      if (change === 'wallet') h.status.wallet.address = 'other-account';
      if (change === 'source') h.status.wallet.source = 'other-wallet';
      if (change === 'node-disconnected') h.status.node.connected = false;
      if (change === 'wallet-disconnected') h.status.wallet.connected = false;
      expect(() => assertPreparedContext(h.bot, h.prepared, h.status, 2000)).toThrow('bots.errors.intent');
    }
  );

  it.each([0, -1, NaN, Infinity, 123.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid matching runtime versions %s',
    (runtime) => {
      const h = contextFixture();
      h.prepared.envelope.network.runtimeSpecVersion = runtime;
      h.status.node.runtimeSpecVersion = runtime;
      expect(() => assertPreparedContext(h.bot, h.prepared, h.status, 2000)).toThrow('bots.errors.intent');
    }
  );

  it('retains the bot authority binding independently of the latest connected context', () => {
    const h = contextFixture();
    h.bot.network = 'other-network';
    expect(() => assertPreparedContext(h.bot, h.prepared, h.status, 2000)).toThrow('bots.errors.intent');
    h.bot.network = h.status.node.genesisHash;
    h.bot.account = 'other-account';
    expect(() => assertPreparedContext(h.bot, h.prepared, h.status, 2000)).toThrow('bots.errors.intent');
  });
});

describe('session lifetime policy', () => {
  /** A rule bot with a valid live policy; only the session fields vary. */
  function ruleBot() {
    const bot = executionBot();
    bot.strategy = {
      ...bot.strategy,
      kind: 'rules',
      rules: {
        version: 1,
        entry: {
          operator: 'all',
          conditions: [{ kind: 'deviation', window: 48, direction: 'below', threshold: '-15' }],
        },
        exit: null,
      },
    };
    return bot;
  }

  it('caps standard sessions at one day', () => {
    const bot = ruleBot();
    bot.policy.sessionDurationMs = SESSION_MAX_MS;
    expect(() => validatePolicy(bot)).not.toThrow();
    bot.policy.sessionDurationMs = SESSION_MAX_MS + 1;
    expect(() => validatePolicy(bot)).toThrow('bots.errors.policy');
  });

  it('allows a reviewed extended rule session up to 14 days and no further', () => {
    const bot = ruleBot();
    bot.extendedSession = true;
    bot.policy.sessionDurationMs = EXTENDED_SESSION_MAX_MS;
    expect(() => validatePolicy(bot)).not.toThrow();
    bot.policy.sessionDurationMs = EXTENDED_SESSION_MAX_MS + 1;
    expect(() => validatePolicy(bot)).toThrow('bots.errors.policy');
  });

  it('rejects extended sessions on non-rule strategies, campaigns or malformed markers', () => {
    const threshold = executionBot();
    threshold.extendedSession = true;
    threshold.policy.sessionDurationMs = 7 * 86_400_000;
    expect(() => validatePolicy(threshold)).toThrow('bots.errors.policy');
    const campaign = ruleBot();
    campaign.extendedSession = true;
    campaign.discoveryCampaignId = 'campaign';
    expect(() => validatePolicy(campaign)).toThrow('bots.errors.policy');
    const malformed = ruleBot();
    (malformed as { extendedSession?: unknown }).extendedSession = 'yes';
    expect(() => validatePolicy(malformed)).toThrow('bots.errors.policy');
  });
});

describe('what a page shows of a bot for the decision to start it', () => {
  const GOAL = { title: 'Grow', targetReturnPercent: '50', maxLossPercent: '5', durationMs: 43_200_000 };
  const RUN = { startedAt: 1, baselineValue: '100', lastValue: '100', returnPercent: '0', outcome: 'active' as const };
  const goalBot = () => ({ ...executionBot(), goal: { ...GOAL }, goalState: { ...RUN } });

  it('leaves out the account and the network, which a start fills in itself', () => {
    const bot = goalBot();
    const elsewhere = { ...bot, account: 'paper', network: 'paper' };
    expect(reviewedSettings(elsewhere)).toBe(reviewedSettings(bot));
    // A consent to a live run still names them.
    expect(consentIdentity(elsewhere)).not.toBe(consentIdentity(bot));
  });

  it('leaves out what a run changes itself: its status, its log, its holdings and the progress of its goal', () => {
    const bot = goalBot();
    const later = structuredClone(bot);
    later.name = 'Renamed';
    later.status = 'paused';
    later.activity.unshift({ id: 'a', timestamp: 2, kind: 'status', message: 'bots.events.paused' });
    later.portfolio.holdings[bot.assetIn.address] = '1';
    Object.assign(later.goalState, { lastValue: '103', peakValue: '104', returnPercent: '3' });
    expect(reviewedSettings(later)).toBe(reviewedSettings(bot));
  });

  it.each<[string, (bot: ReturnType<typeof goalBot>) => void]>([
    ['mode', (bot) => void (bot.mode = bot.mode === 'live' ? 'paper' : 'live')],
    ['order limit', (bot) => void (bot.policy.maxTradeCodec[bot.assetIn.address] = toCodec('9', 18))],
    ['slippage limit', (bot) => void (bot.policy.slippagePercent = '0.7')],
    ['strategy', (bot) => void (bot.strategy = { ...bot.strategy, intervalMs: bot.strategy.intervalMs + 1 })],
    ['asset to buy', (bot) => void (bot.assetOut = { ...bot.assetOut, address: '0xother' })],
    ['allocation', (bot) => void (bot.portfolio.initial[bot.assetIn.address] = '1')],
    ['loss limit of the goal', (bot) => void (bot.goal.maxLossPercent = '50')],
    ['start of the run of the goal', (bot) => void (bot.goalState.startedAt += 1)],
    ['opening value of the run of the goal', (bot) => void (bot.goalState.baselineValue = '90')],
    [
      'run of the goal, which another copy does not have',
      (bot) => void delete (bot as { goalState?: unknown }).goalState,
    ],
  ])('covers the %s', (_name, change) => {
    const bot = goalBot();
    const changed = structuredClone(bot);
    change(changed);
    expect(reviewedSettings(changed)).not.toBe(reviewedSettings(bot));
  });

  it('cannot be formed for settings that the consent identity cannot be formed for', () => {
    const broken = executionBot();
    broken.strategy.quotePolicy = 'smart-v10';
    broken.policy.maxPriceImpactPercent = '0';
    expect(() => consentIdentity(broken)).toThrow('bots.errors.policy');
    expect(() => reviewedSettings(broken)).toThrow('bots.errors.policy');
  });
});
