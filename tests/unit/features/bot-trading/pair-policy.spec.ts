// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ETH, KUSD, PSWAP, VAL, XOR } from '@/lib/substrate/sdk/assets/consts';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import {
  acceptsPaperQuote,
  applyPaperFill,
  evaluateStrategy,
  isLiveSmart,
  validateStrategy,
} from '@/features/bot-trading/engine';
import { usesGuardedMarks } from '@/features/bot-trading/liquidation';
import { fetchBotMarketSnapshot } from '@/features/bot-trading/market';
import {
  PAIR_ASSETS,
  PAIR_LAST_ENTRY_MS,
  acceptsPairFill,
  isPairAsset,
  pairCosts,
  pairStrategy,
  validPairLedger,
} from '@/features/bot-trading/pair-policy';
import { decidePair, pairAverage, pairBuy, pairPrice, type PairPool } from '@/features/bot-trading/pair-rule';
import { assertQuote, consentIdentity, passesPaperQuotePolicy, validatePolicy } from '@/features/bot-trading/policy';
import {
  isLivePolicy,
  isPairPolicy,
  isSmartPolicy,
  quoteTargetWindow,
  quoteTermKeys,
  recordsPurchase,
  smartRiskKey,
} from '@/features/bot-trading/quote-target';
import type { AgentStatus, PolkaswapAgentApi } from '@/features/agent-trading/types';
import type { BotDefinition } from '@/features/bot-trading/types';
import { PAIR_POOL, pairBot, pairCandles, pairHolding, pairQuote, poolCodec, units } from './pair-fixtures';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const HOUR = 3_600_000;
const now = Date.UTC(2026, 11, 15, 14, 10);
const decide = (bot: BotDefinition, percent: number, pool = PAIR_POOL, at = now) =>
  evaluateStrategy(bot, pairCandles(at, percent, pool), at, undefined, undefined, poolCodec(pool));
const clockOf = (bot: BotDefinition, at = now) => ({ at, expiresAt: bot.sessionExpiresAt });
const buyFill = (bot: BotDefinition, inputCodec: string, outputCodec: string) => ({
  inputAsset: XOR.address,
  inputCodec,
  outputAsset: bot.assetOut.address,
  outputCodec,
  feeAsset: XOR.address,
  feeCodec: units('0.1'),
  priceImpactPercent: '3',
});
const sellFill = (bot: BotDefinition, outputCodec: string) => ({
  inputAsset: bot.assetOut.address,
  inputCodec: bot.portfolio.holdings[bot.assetOut.address],
  outputAsset: XOR.address,
  outputCodec,
  feeAsset: XOR.address,
  feeCodec: units('0.1'),
  priceImpactPercent: '3',
});

afterEach(() => vi.useRealTimers());

describe('pair policy terms', () => {
  it.each(PAIR_ASSETS.map((asset) => [asset.symbol, asset] as const))(
    'admits a live and a practice bot for %s with the fixed terms',
    (_symbol, asset) => {
      const bot = pairBot(now, asset);
      expect(isLiveSmart(bot)).toBe(true);
      expect(usesGuardedMarks(bot)).toBe(true);
      expect(() => validatePolicy(bot)).not.toThrow();
      expect(() => validateStrategy(bot)).not.toThrow();
      const paper = { ...bot, mode: 'paper' as const, network: 'paper', account: 'paper' };
      delete paper.smartDenominator;
      expect(usesGuardedMarks(paper)).toBe(true);
      expect(() => validateStrategy(paper)).not.toThrow();
    }
  );

  it('supports DAI, KUSD, VAL and ETH and nothing that only looks like them', () => {
    expect(PAIR_ASSETS.map(({ symbol }) => symbol)).toEqual(['DAI', 'KUSD', 'VAL', 'ETH']);
    for (const asset of [
      XOR,
      PSWAP,
      { ...VAL, address: KUSD.address },
      { ...ETH, symbol: 'eth' },
      { ...KUSD, decimals: 6 },
    ]) {
      expect(isPairAsset(asset)).toBe(false);
      const bot = pairBot(now, { address: asset.address, symbol: asset.symbol, decimals: asset.decimals });
      expect(() => validateStrategy(bot)).toThrow('bots.errors');
    }
  });

  it('is its own policy: no older Smart rule applies to it', () => {
    expect([isPairPolicy('pair-v1'), isLivePolicy('pair-v1'), recordsPurchase('pair-v1')]).toEqual([true, true, true]);
    expect([isSmartPolicy('pair-v1'), isPairPolicy('smart-v22'), isPairPolicy(undefined)]).toEqual([
      false,
      false,
      false,
    ]);
    expect(isLivePolicy('smart-v22')).toBe(true);
    expect(isLivePolicy('super-smart-curve')).toBe(false);
    expect(quoteTermKeys('pair-v1')).toEqual(['bots.smartPair.buys', 'bots.smartPair.sells']);
    expect([smartRiskKey('pair-v1'), smartRiskKey('smart-v22')]).toEqual([
      'bots.smartPair.risk',
      'bots.smartLaunch.risk',
    ]);
    expect(quoteTargetWindow(pairStrategy().rules!, 'pair-v1')).toBe(48);
  });

  it.each([
    ['amount', (bot: BotDefinition) => (bot.strategy.amount = '7')],
    ['window', (bot: BotDefinition) => Object.assign(bot.strategy.rules!.entry.conditions[0], { window: 25 })],
    ['threshold', (bot: BotDefinition) => Object.assign(bot.strategy.rules!.entry.conditions[0], { threshold: '1' })],
    ['impact', (bot: BotDefinition) => (bot.policy.maxPriceImpactPercent = '15')],
    ['order cap', (bot: BotDefinition) => (bot.policy.maxTradeCodec[XOR.address] = units('8.1'))],
    ['fee reserve', (bot: BotDefinition) => (bot.policy.feeBudgetCodec = units('3'))],
    ['fee review', (bot: BotDefinition) => (bot.research!.feeObservation!.amountIn = '8')],
    ['position mode', (bot: BotDefinition) => delete bot.strategy.positionMode],
  ])('refuses a live bot with a changed %s and asks for a new consent', (_name, change) => {
    const bot = pairBot(now);
    const before = consentIdentity(bot);
    change(bot);
    expect(() => {
      validateStrategy(bot);
      validatePolicy(bot);
    }).toThrow('bots.errors');
    if (_name !== 'fee review') expect(consentIdentity(bot)).not.toEqual(before);
  });

  it('needs both reviewed network fees', () => {
    const bot = pairBot(now);
    expect(pairCosts(bot)).toEqual({ buyFee: 10n ** 17n, sellFee: 10n ** 17n, slippageBps: 50n });
    delete bot.research!.sellNetworkFeeXor;
    expect(pairCosts(bot)).toBeUndefined();
    expect(decide({ ...bot, mode: 'paper' }, 20).proposal).toMatchObject({ action: 'hold' });
  });
});

describe('pair decisions', () => {
  it('buys the size that the shared rule gives for this pool, and nothing without a real dip', () => {
    const bot = pairBot(now);
    const { proposal, quoteReference, state } = decide(bot, 20);
    const average = pairAverage(pairCandles(now, 20).map(({ close }) => codec(toCodec(close, 36))))!;
    const expected = decidePair(PAIR_POOL, average, null, codec(units('8')), pairCosts(bot)!);
    expect(expected?.side).toBe('buy');
    expect(proposal).toEqual({
      action: 'buy',
      amount: fromCodec((expected as { entry: { order: bigint } }).entry.order.toString(), 18),
      reason: 'bots.rules.entryMatch',
    });
    expect(quoteReference?.pair).toMatchObject({ pool: PAIR_POOL, average });
    expect(state.lastRuleObservationAt).toBe(Math.floor(now / HOUR) * HOUR);
    expect(decide(bot, 5).proposal).toEqual({ action: 'hold', amount: '0', reason: 'bots.events.noSignal' });
  });

  it('decides once per completed hour', () => {
    const bot = pairBot(now);
    bot.state = decide(bot, 20).state;
    expect(decide(bot, 20).proposal.action).toBe('hold');
    expect(decide(bot, 20, PAIR_POOL, now + HOUR).proposal.action).toBe('buy');
  });

  it('needs the dip at the last close and on the live pool', () => {
    const bot = pairBot(now);
    const recovered: PairPool = { xor: 132n * 10n ** 18n, token: 440n * 10n ** 18n };
    const candles = pairCandles(now, 20);
    const at = (pool: PairPool) => evaluateStrategy(bot, candles, now, undefined, undefined, poolCodec(pool)).proposal;
    expect(at(PAIR_POOL).action).toBe('buy');
    expect(at(recovered).action).toBe('hold');
    // A dip that appeared only after the close waits for the next close.
    expect(
      evaluateStrategy(bot, pairCandles(now, 0, recovered), now, undefined, undefined, poolCodec(PAIR_POOL)).proposal
        .action
    ).toBe('hold');
  });

  it('holds without a pool, and refuses missing or broken closes', () => {
    const bot = pairBot(now);
    const candles = pairCandles(now, 20);
    expect(evaluateStrategy(bot, candles, now).proposal).toMatchObject({
      action: 'hold',
      reason: 'bots.events.noData',
    });
    const pool = poolCodec(PAIR_POOL);
    const short = candles.slice(1);
    expect(() => evaluateStrategy(bot, short, now, undefined, undefined, pool)).toThrow('bots.errors.history');
    const paper = { ...bot, mode: 'paper' as const, network: 'paper', account: 'paper' };
    expect(evaluateStrategy(paper, short, now, undefined, undefined, pool).proposal.action).toBe('hold');
    const gap = candles.map((c, i) => (i ? c : { ...c, timestamp: c.timestamp - HOUR }));
    expect(() => evaluateStrategy(bot, gap, now, undefined, undefined, pool)).toThrow('bots.errors.history');
  });

  it('opens nothing in the last two days, and still sells then', () => {
    const bot = pairBot(now);
    bot.sessionExpiresAt = now + PAIR_LAST_ENTRY_MS;
    expect(decide(bot, 20).proposal.action).toBe('buy');
    bot.sessionExpiresAt -= 1;
    expect(decide(bot, 20).proposal.action).toBe('hold');
    const held = pairHolding(now - 3 * HOUR);
    held.sessionExpiresAt = now + HOUR;
    expect(decide(held, -1).proposal).toEqual({ action: 'sell', amount: '20', reason: 'bots.rules.exitMatch' });
  });

  it('sells the whole position only at the average and only when it pays for the round trip', () => {
    // 20 tokens at 0.25 are worth 5 XOR before impact, against 4 XOR paid.
    expect(decide(pairHolding(now - HOUR), -1).proposal.action).toBe('sell');
    expect(decide(pairHolding(now - HOUR), 1).proposal.action).toBe('hold');
    expect(decide(pairHolding(now - HOUR, '4.6'), -1).proposal.action).toBe('hold');
  });

  it('counts failed sales as a cost of the position', () => {
    const bot = pairHolding(now - HOUR, '4.4');
    expect(decide(bot, -1).proposal.action).toBe('sell');
    bot.portfolio.failedFeesCodec = bot.portfolio.openLotFailedFeesCodec = units('0.2');
    bot.portfolio.feesPaidCodec = units('0.3');
    bot.portfolio.holdings[XOR.address] = units('5.3');
    expect(validPairLedger(bot)).toBe(true);
    expect(decide(bot, -1).proposal.action).toBe('hold');
  });

  it('stops buying when the fee reserve cannot pay for the sale and one failed sale as well', () => {
    const bot = pairBot(now);
    bot.portfolio.trades = 2;
    bot.portfolio.guardPeakCodec = units('10');
    bot.portfolio.feesPaidCodec = units('1.7');
    expect(decide(bot, 20).proposal.action).toBe('buy');
    bot.portfolio.feesPaidCodec = units('1.700000000000000001');
    expect(decide(bot, 20)).toMatchObject({
      proposal: { action: 'hold', reason: 'bots.flow.budgetSkipped' },
      blockedAction: 'buy',
    });
  });

  it('never exceeds the approved amount of tokens', () => {
    const bot = pairBot(now);
    bot.policy.maxTradeCodec[bot.assetOut.address] = units('10');
    expect(decide(bot, 20)).toMatchObject({ proposal: { action: 'hold' }, blockedAction: 'buy' });
  });

  it('leaves 2% of the approved tokens for a better price than quoted', () => {
    const bot = pairBot(now);
    const { proposal } = decide(bot, 20);
    const planned = pairBuy(PAIR_POOL, codec(units(proposal.amount)));
    bot.policy.maxTradeCodec[bot.assetOut.address] = planned.toString();
    expect(decide(bot, 20)).toMatchObject({ proposal: { action: 'hold' }, blockedAction: 'buy' });
    bot.policy.maxTradeCodec[bot.assetOut.address] = ((planned * 100n) / 98n + 1n).toString();
    expect(decide(bot, 20).proposal.action).toBe('buy');
  });

  it('spends at most 8 XOR and never more than the ledger holds beside the fee reserve', () => {
    const bot = pairBot(now);
    const deep = { xor: PAIR_POOL.xor * 20n, token: PAIR_POOL.token * 20n };
    const cash = (value: string) => {
      Object.assign(bot.portfolio, { trades: 2, guardPeakCodec: units('15'), feesPaidCodec: units('0.2') });
      bot.portfolio.holdings[XOR.address] = units(value);
      bot.policy.maxTradeCodec[bot.assetOut.address] = units('1000');
      return decide(bot, 20, deep).proposal;
    };
    expect(cash('15')).toMatchObject({ action: 'buy', amount: '8' });
    expect(cash('4.5')).toMatchObject({ action: 'buy', amount: '2.7' });
    expect(cash('2.7')).toMatchObject({ action: 'hold' });
  });
});

describe('pair quotes', () => {
  /** The decision for a 20% dip, with the bot already past that observation. */
  const decided = () => {
    const bot = pairBot(now);
    const { proposal, quoteReference, state } = decide(bot, 20);
    bot.state = state;
    const input = toCodec(proposal.amount, 18);
    const tokens = pairBuy(PAIR_POOL, codec(input));
    return { bot, reference: quoteReference!, input, tokens };
  };

  it('accepts a purchase of the decided size and refuses every other one', () => {
    const { bot, reference, input, tokens } = decided();
    const accept = (fill = {}, clock = clockOf(bot), given: typeof reference | undefined = reference) =>
      acceptsPaperQuote(
        bot,
        { ...buyFill(bot, input, ((tokens * 995n) / 1000n).toString()), ...fill },
        given,
        undefined,
        clock
      );
    expect(accept()).toBe(true);
    expect(accept({ inputCodec: (codec(input) + 1n).toString() })).toBe(false);
    expect(accept({ outputCodec: ((tokens * 8n) / 10n).toString() })).toBe(false);
    Object.assign(bot.portfolio, { trades: 2, guardPeakCodec: units('10'), feesPaidCodec: units('1.7') });
    expect(accept()).toBe(true);
    expect(accept({ feeCodec: units('0.100000000000000001') })).toBe(false);
    expect(accept({ priceImpactPercent: '14.1' })).toBe(false);
    expect(accept({ priceImpactPercent: undefined })).toBe(false);
    expect(accept({}, { at: now, expiresAt: now + PAIR_LAST_ENTRY_MS - 1 })).toBe(false);
    expect(acceptsPairFill(bot, buyFill(bot, input, tokens.toString()), undefined, clockOf(bot))).toBe(false);
  });

  it('checks each limit of a purchase again at the quote, without relying on the decision', () => {
    const { bot, reference, input, tokens } = decided();
    const accept = (change: (copy: BotDefinition) => unknown = () => undefined, fill = {}, at = now) => {
      const copy: BotDefinition = JSON.parse(JSON.stringify(bot));
      change(copy);
      const sent = { ...buyFill(copy, input, ((tokens * 995n) / 1000n).toString()), ...fill };
      return acceptsPairFill(copy, sent, reference.pair, { at, expiresAt: bot.sessionExpiresAt });
    };
    expect(accept()).toBe(true);
    expect(accept(undefined, { priceImpactPercent: '14' })).toBe(true);
    expect(accept(undefined, { priceImpactPercent: '14.000001' })).toBe(false);
    expect(accept(undefined, {}, bot.sessionExpiresAt - PAIR_LAST_ENTRY_MS)).toBe(true);
    expect(accept(undefined, {}, bot.sessionExpiresAt - PAIR_LAST_ENTRY_MS + 1)).toBe(false);
    expect(accept((copy) => (copy.portfolio.holdings[XOR.address] = units('5')))).toBe(false);
    expect(accept((copy) => (copy.policy.maxTradeCodec[copy.assetOut.address] = tokens.toString()))).toBe(false);
    // A bot that already holds the token may not buy a second time, even with enough XOR and fees left.
    const held = pairHolding(now - HOUR, '1');
    expect(codec(held.portfolio.holdings[XOR.address])).toBeGreaterThan(codec(input) + codec(units('2')));
    expect(accept((copy) => (copy.portfolio = held.portfolio))).toBe(false);
  });

  it('needs the network fee of a sale in the reserve', () => {
    const bot = pairHolding(now - HOUR);
    const accept = () => acceptsPairFill(bot, sellFill(bot, units('4.5')), undefined, clockOf(bot));
    bot.portfolio.feesPaidCodec = units('1.9');
    expect(accept()).toBe(true);
    bot.portfolio.feesPaidCodec = units('1.900000000000000001');
    expect(accept()).toBe(false);
  });

  it('accepts a sale only for the whole position at a paying minimum', () => {
    const bot = pairHolding(now - HOUR);
    bot.state.lastRuleObservationAt = Math.floor(now / HOUR) * HOUR;
    const accept = (fill = {}) =>
      acceptsPaperQuote(bot, { ...sellFill(bot, units('4.323')), ...fill }, undefined, undefined, clockOf(bot));
    // (4 + 0.1) · 1.03 + 0.1 = 4.323
    expect(accept()).toBe(true);
    expect(accept({ outputCodec: units('4.322999999999999999') })).toBe(false);
    expect(accept({ inputCodec: units('19') })).toBe(false);
  });

  it('books a practice round trip and refuses a second purchase or a part of the position', () => {
    const { bot, input, tokens } = decided();
    Object.assign(bot, { mode: 'paper', network: 'paper', account: 'paper' });
    delete bot.smartDenominator;
    bot.portfolio = applyPaperFill(bot, buyFill(bot, input, tokens.toString()));
    expect(bot.portfolio).toMatchObject({ trades: 1, openLotPrincipalCodec: input, openLotFeeCodec: units('0.1') });
    expect(validPairLedger(bot)).toBe(true);
    expect(() => applyPaperFill(bot, buyFill(bot, input, tokens.toString()))).toThrow('bots.errors.policy');
    // The books are also checked after a fill: a failed fee only exists for a live bot.
    const broken: BotDefinition = JSON.parse(JSON.stringify(bot));
    broken.portfolio.failedFeesCodec = units('0.1');
    expect(validPairLedger(broken)).toBe(false);
    const sale = sellFill(bot, units('9'));
    expect(() => applyPaperFill(bot, { ...sale, inputCodec: (tokens - 1n).toString() })).toThrow('bots.errors.policy');
    bot.portfolio = applyPaperFill(bot, sale);
    expect(bot.portfolio.trades).toBe(2);
    expect(bot.portfolio.openLotPrincipalCodec).toBeUndefined();
    expect(bot.portfolio.openLotFeeCodec).toBeUndefined();
    expect(codec(bot.portfolio.guardPeakCodec!)).toBeGreaterThan(codec(units('10')));
    expect(validPairLedger(bot)).toBe(true);
  });
});

describe('pair ledger', () => {
  it('accepts a held position with failed orders on either side of the purchase', () => {
    const bot = pairHolding(now);
    Object.assign(bot.portfolio, {
      failedFeesCodec: units('0.3'),
      openLotFailedFeesCodec: units('0.1'),
      feesPaidCodec: units('0.4'),
    });
    bot.portfolio.holdings[XOR.address] = units('5.6');
    expect(validPairLedger(bot)).toBe(true);
    expect(() => validateStrategy(bot)).not.toThrow();
  });

  it.each<[string, Partial<BotDefinition['portfolio']>]>([
    ['a missing price', { openLotPrincipalCodec: undefined }],
    ['a missing fee', { openLotFeeCodec: undefined }],
    ['a missing block time', { openLotBlockTime: undefined }],
    ['a block time after the booking', { openLotBlockTime: now + 60_000 }],
    ['an even trade count', { trades: 2 }],
    ['a price that does not explain the balance', { openLotPrincipalCodec: units('3.9') }],
    ['a price above the approved size', { openLotPrincipalCodec: units('8.01') }],
    ['fees that were never paid', { feesPaidCodec: units('0.05') }],
    ['failed sale fees without failed fees', { openLotFailedFeesCodec: units('0.1') }],
    ['a field of the staged policies', { partialSaleInputCodec: units('1') }],
  ])('refuses %s', (_name, change) => {
    const bot = pairHolding(now);
    Object.assign(bot.portfolio, change);
    for (const [key, value] of Object.entries(change))
      if (value === undefined) delete bot.portfolio[key as keyof typeof bot.portfolio];
    expect(validPairLedger(bot)).toBe(false);
    expect(() => validateStrategy(bot)).toThrow('bots.errors.strategy');
  });

  it('refuses leftovers of a position after everything was sold, and an unexplained first balance', () => {
    const bot = pairBot(now);
    expect(validPairLedger(bot)).toBe(true);
    for (const change of [
      { openLotFeeCodec: units('0.1') },
      { openLotBlockTime: now },
      { feesPaidCodec: units('0.1') },
      { holdings: { ...bot.portfolio.holdings, [XOR.address]: units('9') } },
    ])
      expect(validPairLedger({ ...bot, portfolio: { ...bot.portfolio, ...change } })).toBe(false);
  });
});

describe('pair market snapshot', () => {
  const asked = vi.fn();
  const snapshot = (bot: BotDefinition, pool: PairPool, change: (quote: ReturnType<typeof pairQuote>) => void) => {
    const quote = pairQuote(bot, 'buy', '8', pool);
    change(quote);
    const status = {
      node: {
        connected: true,
        endpoint: 'wss://node.example',
        blockNumber: 100,
        genesisHash: bot.network,
        runtimeSpecVersion: 1,
      },
      wallet: { connected: true, address: bot.account, source: 'internal' },
    } as AgentStatus;
    asked.mockClear();
    asked.mockResolvedValue(quote);
    const agent = { status: () => status, quoteSwap: asked } as unknown as PolkaswapAgentApi;
    return fetchBotMarketSnapshot(agent, bot);
  };

  it.each([
    ['XOR/DAI depth', PAIR_POOL],
    ['a shallow pool', { xor: 28n * 10n ** 18n, token: 113n * 10n ** 18n + 7n }],
    ['a token worth thousands of XOR', { xor: 130n * 10n ** 18n, token: 11n * 10n ** 15n + 3n }],
  ])('recovers the reserves of %s from one verified quote', async (_name, pool) => {
    vi.useFakeTimers({ now });
    const candle = await snapshot(pairBot(now), pool, () => undefined);
    const near = (a: bigint, b: bigint) => (a > b ? a - b : b - a) * 1_000_000n <= b;
    expect(near(codec(candle.pool!.xorCodec), pool.xor)).toBe(true);
    expect(near(codec(candle.pool!.tokenCodec), pool.token)).toBe(true);
    expect(near(codec(toCodec(candle.close, 36)), pairPrice(pool))).toBe(true);
  });

  it('gives no reserves for another route, another size or an older policy', async () => {
    vi.useFakeTimers({ now });
    const bot = pairBot(now, PAIR_ASSETS[1]);
    expect((await snapshot(bot, PAIR_POOL, () => undefined)).pool).toBeDefined();
    const stray = (quote: ReturnType<typeof pairQuote>) =>
      Object.assign((quote.distribution as object[][])[0][0], { market: 'MulticollateralBondingCurvePool' });
    expect((await snapshot(bot, PAIR_POOL, stray).catch(() => ({ pool: undefined }))).pool).toBeUndefined();
    bot.policy.maxTradeCodec[XOR.address] = units('9');
    expect((await snapshot(bot, PAIR_POOL, () => undefined)).pool).toBeUndefined();
    const older = pairBot(now);
    older.strategy = { ...older.strategy, quotePolicy: 'smart-v22' };
    expect((await snapshot(older, PAIR_POOL, () => undefined)).pool).toBeUndefined();
    const unlisted = pairBot(now, { address: PSWAP.address, symbol: PSWAP.symbol, decimals: PSWAP.decimals });
    expect((await snapshot(unlisted, PAIR_POOL, () => undefined)).pool).toBeUndefined();
  });

  it('asks the XOR pool itself, so that a better split elsewhere cannot hide its reserves', async () => {
    vi.useFakeTimers({ now });
    const bot = pairBot(now);
    await snapshot(bot, PAIR_POOL, () => undefined);
    expect(asked).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ amount: '8', dexId: 0, liquiditySource: 'XYKPool' })
    );
    bot.strategy = { ...bot.strategy, quotePolicy: 'smart-v22' };
    await snapshot(bot, PAIR_POOL, () => undefined);
    expect(asked.mock.calls[0][0]).not.toHaveProperty('dexId');
    expect(asked.mock.calls[0][0]).not.toHaveProperty('liquiditySource');
  });

  it('passes the real quote of a decided purchase and sale through the shared quote checks', () => {
    vi.useFakeTimers({ now });
    const bot = pairBot(now);
    const { proposal } = decide(bot, 20);
    const buy = pairQuote(bot, 'buy', proposal.amount);
    expect(() => assertQuote(bot, proposal, buy)).not.toThrow();
    expect(passesPaperQuotePolicy(bot, proposal, buy)).toBe(true);
    const held = pairHolding(now - HOUR);
    const sale = decide(held, -1).proposal;
    expect(() => assertQuote(held, sale, pairQuote(held, 'sell', sale.amount))).not.toThrow();
  });
});
