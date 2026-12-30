import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@polkadot/util-crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@polkadot/util-crypto')>()),
  cryptoWaitReady: async () => true,
  sha256AsU8a: () => new Uint8Array(32),
  blake2AsHex: () => `0x${'1'.repeat(64)}`,
}));
import { of } from 'rxjs';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { SwapModule } from '@/lib/substrate/sdk/swap';
import { createPolkaswapAgentApi, type AgentTradingDependencies } from '@/features/agent-trading/service';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { createBotTradingController } from '@/features/bot-trading/controller';
import { createBotLiveExecutor, type BotLiveDependencies } from '@/features/bot-trading/live';
import { fetchBotMarketSnapshot } from '@/features/bot-trading/market';
import { PAIR_ASSETS, validPairLedger } from '@/features/bot-trading/pair-policy';
import { pairBuy, pairSell, type PairPool } from '@/features/bot-trading/pair-rule';
import {
  assertSmartAllocation,
  flagBotRecord,
  recordGoalProgress,
  reserveOrder,
  saveBotRecord,
  settleOrder,
  type BotStorage,
} from '@/features/bot-trading/storage';
import type { BotAsset, BotCandle, BotDefinition, BotOrder } from '@/features/bot-trading/types';
import { PAIR_POOL, pairBot, pairCandles, pairQuote, units } from './pair-fixtures';

const HOUR = 3_600_000;
const at = Date.UTC(2026, 11, 15, 14, 7);
const early = Date.UTC(2026, 11, 15, 14, 1);
const E18 = 10n ** 18n;
const FEE = '100000000000000000';
/** The same liquidity after other traders brought the price back up by a quarter. */
const RECOVERED: PairPool = { xor: 135n * E18, token: (120n * 480n * E18) / 135n };
const clone = <T>(item: T): T => JSON.parse(JSON.stringify(item));

/** The real agent, controller, executor and ledger reducers over one scripted pool. Nothing is signed for real. */
function harness(asset: BotAsset = PAIR_ASSETS[0], startAt = at) {
  const bot = pairBot(startAt, asset);
  bot.status = 'idle';
  bot.sessionExpiresAt = 0;
  const chain = { missing: 0, pool: PAIR_POOL, candles: pairCandles(startAt, 20) as BotCandle[], slip: 1000n };
  const ledger = { bots: [clone(bot)], orders: [] as BotOrder[] };
  const assets = [bot.assetOut, XOR].map((item) => ({
    ...item,
    name: item.symbol,
    type: 'Regular',
    isMintable: true,
    balance: { transferable: units('1000') },
  }));
  const quote = {
    isAvailable: true,
    liquiditySources: ['XYKPool'],
    quote: (input: string, _output: string, amount: string) => {
      const { dexId, route, distribution, raw } = pairQuote(
        bot,
        input === XOR.address ? 'buy' : 'sell',
        amount,
        chain.pool
      );
      return { dexId, result: { ...raw, rewards: [], route, distribution } };
    },
  };
  const sdk = new SwapModule({} as never);
  const api = {
    accountPair: { address: bot.account },
    api: {
      genesisHash: bot.network,
      runtimeVersion: { specVersion: 123 },
      tx: {
        liquidityProxy: { swap: vi.fn(() => ({ paymentInfo: async () => ({ partialFee: { toString: () => FEE } }) })) },
      },
    },
    system: { specVersion: 123 },
    formatAddress: (a: string) => a,
    dex: { publicDexes: [{ dexId: 0 }], poolBaseAssetsIds: [XOR.address], baseAssetsIds: [XOR.address] },
    assets: { getAccountAsset: async (a: string) => assets.find((item) => item.address === a) },
    swap: {
      update: async () => undefined,
      checkSwap: async () => true,
      getDexesSwapQuoteObservable: () => of(quote),
      getSwapQuoteObservable: () => of(quote),
      getMinMaxValue: sdk.getMinMaxValue.bind(sdk),
      getPriceImpact: sdk.getPriceImpact.bind(sdk),
    },
  };
  const agent = createPolkaswapAgentApi({
    api,
    getSettingsStore: () => ({
      nodeIsConnected: true,
      blockNumber: 42,
      isWalletLoaded: true,
      slippageTolerance: '0.5',
      appConnection: { node: { address: 'wss://example.test' } },
    }),
    getWalletStore: () => ({
      address: bot.account,
      source: 'polkadot-js',
      isLoggedIn: true,
      availableWallets: [],
      assets,
      accountAssetsAddressTable: Object.fromEntries(assets.map((a) => [a.address, a])),
      networkFees: { Swap: FEE },
    }),
    getAssetsStore: () => ({ assetDataByAddress: (a: string) => assets.find((item) => item.address === a) }),
    getWalletProvider: async () => ({}),
    now: () => Date.now(),
    delay: async () => undefined,
  } as unknown as AgentTradingDependencies);
  const order = (id: string) => ledger.orders.find((item) => item.id === id)!;
  const storage = {
    listBots: async () => clone(ledger.bots),
    saveGoalProgress: async (id, goal, state) => recordGoalProgress(ledger, id, goal, state),
    saveBot: async (item) => void saveBotRecord(ledger, item),
    deleteBot: vi.fn(),
    listOrders: async () => clone(ledger.orders),
    allocate: async (b, _balances, reviewed) => {
      assertSmartAllocation(
        ledger.bots.find((item) => item.id === b.id),
        b,
        reviewed,
        ledger.orders
      );
      ledger.bots = [clone(b), ...ledger.bots.filter((item) => item.id !== b.id)];
    },
    reserve: async (item, balances) => void reserveOrder(ledger, item, balances),
    markSigned: async (id, txHash, signedAtBlock, signedEnvelopeDigest, signedCallHex, expiresAtBlock) =>
      void Object.assign(order(id), {
        status: 'signed',
        txHash,
        signedAtBlock,
        signedEnvelopeDigest,
        signedCallHex,
        expiresAtBlock,
      }),
    markSubmitted: async (id) => void (order(id).status = 'submitted'),
    settle: async (id, receipt) => void settleOrder(ledger, id, receipt),
    flagBot: async (id, reason, options) => flagBotRecord(ledger, id, reason, options),
    stopBot: vi.fn(),
  } as BotStorage;
  let sent = 0;
  const tx = {
    toHex: () => '0x1234',
    method: { section: 'liquidityProxy', method: 'swap', toHex: () => '0x1234' },
    paymentInfo: async () => ({ partialFee: { toString: () => FEE } }),
    isSigned: true,
    era: { isMortalEra: true, asMortalEra: { period: { toNumber: () => 64 }, phase: { toNumber: () => 40 } } },
    signer: { toString: () => bot.account },
    hash: { toHex: () => `0x${String(sent + 1).repeat(64)}` },
    send: vi.fn(async (callback) => {
      sent++;
      callback({
        status: { isFinalized: true, asFinalized: { toHex: () => `0x${'2'.repeat(64)}` } },
        txIndex: 0,
        events: [],
      });
      return vi.fn();
    }),
  };
  const market = vi.fn(fetchBotMarketSnapshot);
  const history = vi.fn(async () => ({
    candles: clone(chain.candles),
    missing: chain.missing,
    denominationVerified: true,
    identity: { genesisHash: bot.network, denominator: bot.smartDenominator },
  }));
  const identity = vi.fn(async () => ({
    key: 'test',
    genesisHash: bot.network,
    currentDenominator: bot.smartDenominator,
    finalizedAt: Date.now(),
    assertCurrent: () => undefined,
  }));
  const nonceRead = vi.fn();
  const walletPrompt = vi.fn();
  const executor = createBotLiveExecutor(storage, agent, {
    agent,
    market,
    history,
    identity,
    signer: async () => ({
      sign: async (_tx: unknown, beforeSigning?: () => void) => {
        nonceRead();
        beforeSigning?.();
        walletPrompt();
        return tx;
      },
      lock: vi.fn(),
    }),
    build: () => tx,
    balances: async () => clone(ledger.bots[0].portfolio.holdings),
    block: async () => 42,
    receipt: async (item: BotOrder, hash: string | undefined) => {
      if (!hash) return null;
      const buying = item.inputAsset === XOR.address;
      const input = codec(item.inputCodec);
      return {
        success: true,
        outputCodec: (((buying ? pairBuy : pairSell)(chain.pool, input) * chain.slip) / 1000n).toString(),
        actualFeeCodec: FEE,
        finalized: {
          blockHash: hash,
          blockNumber: 43,
          extrinsicIndex: 0,
          ...(buying
            ? { blockTimestamp: Date.now() }
            : bot.strategy.quotePolicy === 'pair-v17' ||
                bot.strategy.quotePolicy === 'pair-v18' ||
                bot.strategy.quotePolicy === 'pair-v19' ||
                bot.strategy.quotePolicy === 'pair-v20' ||
                bot.strategy.quotePolicy === 'pair-v21' ||
                bot.strategy.quotePolicy === 'pair-v22' ||
                bot.strategy.quotePolicy === 'pair-v23' ||
                bot.strategy.quotePolicy === 'pair-v24' ||
                bot.strategy.quotePolicy === 'pair-v25' ||
                bot.strategy.quotePolicy === 'pair-v26' ||
                bot.strategy.quotePolicy === 'pair-v27' ||
                bot.strategy.quotePolicy === 'pair-v28'
              ? { blockTimestamp: Date.now() - 15_000 }
              : {}),
          txHash: item.txHash!,
          signedEnvelopeDigest: item.signedEnvelopeDigest!,
        },
      };
    },
    acquire: async () => vi.fn(),
  } as unknown as BotLiveDependencies);
  const controller = createBotTradingController({
    agent,
    storage,
    live: executor,
    history,
    identity,
    market,
    ai: vi.fn(),
    now: () => Date.now(),
    isExternal: () => true,
  } as never);
  /** Review, save and start the bot through the same steps as the page. */
  const start = async () => {
    const template = clone(bot);
    Object.assign(template, { mode: 'paper', network: 'paper', account: 'paper' });
    delete template.smartDenominator;
    delete template.extendedSession;
    delete template.research;
    await controller.tick();
    const draft = await controller.prepareLiveBot(
      template,
      bot.research!,
      { genesisHash: bot.network, denominator: bot.smartDenominator! },
      { sessionDurationMs: bot.policy.sessionDurationMs }
    );
    const id = await controller.saveLiveBot(draft);
    await controller.startBot(id, { expectedConnection: controller.readConnectionIdentity() });
    return id;
  };
  const saved = () => ledger.bots[0] as BotDefinition;
  return { bot, chain, ledger, storage, tx, market, controller, executor, start, saved, nonceRead, walletPrompt };
}

describe('Smart pairs from the review to a settled round trip', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at);
  });
  afterEach(() => vi.useRealTimers());

  it.each(PAIR_ASSETS.map((asset) => [asset.symbol, asset] as const))(
    'buys a dip in XOR/%s, keeps the position over a pause and sells it at the average',
    async (_symbol, asset) => {
      const h = harness(asset);
      try {
        const id = await h.start();
        await h.controller.tick();
        expect(h.controller.error.value).toBe('');
        expect(h.tx.send).toHaveBeenCalledTimes(1);
        const [buy] = h.ledger.orders;
        expect(buy).toMatchObject({ botId: id, status: 'confirmed', inputAsset: XOR.address });
        expect(codec(buy.inputCodec)).toBeGreaterThan(4n * E18);
        expect(h.saved().portfolio).toMatchObject({
          trades: 1,
          openLotPrincipalCodec: buy.inputCodec,
          openLotFeeCodec: FEE,
          openLotBlockTime: at,
        });
        expect(validPairLedger(h.saved())).toBe(true);

        // Nothing happens while the pool stays down, however often the bot looks.
        vi.setSystemTime(at + HOUR);
        h.chain.candles = pairCandles(at + HOUR, 18);
        await h.controller.tick();
        expect(h.tx.send).toHaveBeenCalledTimes(1);
        await h.controller.pauseBot(id);

        vi.setSystemTime(at + 2 * HOUR);
        h.chain.pool = RECOVERED;
        h.chain.candles = pairCandles(at + 2 * HOUR, -1, RECOVERED);
        await h.controller.tick();
        await h.controller.startBot(id, { continueRun: true });
        await h.controller.tick();
        expect(h.controller.error.value).toBe('');
        expect(h.tx.send).toHaveBeenCalledTimes(2);
        const { portfolio } = h.saved();
        expect(portfolio.trades).toBe(2);
        expect(portfolio.holdings[asset.address]).toBe('0');
        expect(codec(portfolio.holdings[XOR.address])).toBeGreaterThan(codec(units('10.1')));
        for (const key of ['openLotPrincipalCodec', 'openLotFeeCodec', 'openLotBlockTime'] as const)
          expect(portfolio[key]).toBeUndefined();
        expect(validPairLedger(h.saved())).toBe(true);
      } finally {
        h.controller.dispose();
      }
    }
  );

  it.each([
    ['pair-v3', '3.46'],
    ['pair-v4', '3.46'],
    ['pair-v5', '3.81'],
    ['pair-v6', '3.81'],
    ['pair-v7', '3.81'],
    ['pair-v8', '4.33'],
    ['pair-v9', '4.33'],
    ['pair-v10', '4.33'],
    ['pair-v11', '4.33'],
    ['pair-v12', '4.33'],
    ['pair-v13', '4.33'],
    ['pair-v14', '4.33'],
    ['pair-v15', '4.33'],
    ['pair-v16', '4.33'],
    ['pair-v17', '4.33'],
    ['pair-v18', '4.33'],
    ['pair-v19', '4.33'],
    ['pair-v20', '4.33'],
    ['pair-v21', '4.33'],
    ['pair-v22', '4.33'],
    ['pair-v23', '4.33'],
    ['pair-v24', '4.33'],
    ['pair-v25', '4.33'],
    ['pair-v26', '4.33'],
    ['pair-v27', '4.33'],
    ['pair-v28', '4.33'],
  ] as const)('settles the reviewed %s size and whole sale through the executor and ledger', async (policy, amount) => {
    const startAt =
      policy === 'pair-v9' ||
      policy === 'pair-v10' ||
      policy === 'pair-v11' ||
      policy === 'pair-v12' ||
      policy === 'pair-v13' ||
      policy === 'pair-v14' ||
      policy === 'pair-v15' ||
      policy === 'pair-v16' ||
      policy === 'pair-v17' ||
      policy === 'pair-v18' ||
      policy === 'pair-v19' ||
      policy === 'pair-v20' ||
      policy === 'pair-v21' ||
      policy === 'pair-v22' ||
      policy === 'pair-v23' ||
      policy === 'pair-v24' ||
      policy === 'pair-v25' ||
      policy === 'pair-v26' ||
      policy === 'pair-v27' ||
      policy === 'pair-v28'
        ? early
        : at;
    vi.setSystemTime(startAt);
    const h = harness(PAIR_ASSETS[0], startAt);
    try {
      h.bot.strategy.quotePolicy = policy;
      h.chain.candles = pairCandles(startAt, 0);
      for (const candle of [...h.chain.candles.slice(0, 10), ...h.chain.candles.slice(-11, -1)])
        candle.close = '0.3125';
      // Keep the sale below a prior high so it can settle on the first recovery hour.
      if (policy !== 'pair-v3' && policy !== 'pair-v4') h.chain.candles[2].close = '0.325';
      const id = await h.start();
      await h.controller.tick();
      expect(h.controller.error.value).toBe('');
      if (
        policy === 'pair-v18' ||
        policy === 'pair-v19' ||
        policy === 'pair-v20' ||
        policy === 'pair-v21' ||
        policy === 'pair-v22' ||
        policy === 'pair-v23' ||
        policy === 'pair-v24' ||
        policy === 'pair-v25' ||
        policy === 'pair-v26' ||
        policy === 'pair-v27' ||
        policy === 'pair-v28'
      ) {
        // A steep pullback in this example needs a second quote at minute two.
        expect(h.tx.send).not.toHaveBeenCalled();
        vi.setSystemTime(startAt + 60000);
        await h.controller.tick();
      }
      expect(h.saved().strategy.quotePolicy).toBe(policy);
      expect(h.ledger.orders[0]).toMatchObject({
        status: 'confirmed',
        inputCodec: units(amount),
      });
      const bought = h.saved().portfolio.holdings[h.bot.assetOut.address];
      vi.setSystemTime(startAt + HOUR);
      h.chain.pool = RECOVERED;
      h.chain.candles = [...h.chain.candles.slice(1), pairCandles(startAt + HOUR, 0, RECOVERED).at(-1)!];
      // A one-hour clock jump simulates a sleeping browser. Resume the approved run before signing again.
      await h.controller.tick();
      expect(h.saved().status).toBe('paused');
      expect(h.tx.send).toHaveBeenCalledTimes(1);
      await h.controller.startBot(id, { continueRun: true });
      await h.controller.tick();
      expect(h.tx.send).toHaveBeenCalledTimes(2);
      expect(h.ledger.orders).toContainEqual(expect.objectContaining({ status: 'confirmed', inputCodec: bought }));
      expect(h.saved().portfolio).toMatchObject({ trades: 2, feesPaidCodec: units('0.2') });
      expect(codec(h.saved().portfolio.holdings[XOR.address])).toBeGreaterThan(codec(units('10.1')));
      expect(validPairLedger(h.saved())).toBe(true);
      if (
        policy === 'pair-v17' ||
        policy === 'pair-v18' ||
        policy === 'pair-v19' ||
        policy === 'pair-v20' ||
        policy === 'pair-v21' ||
        policy === 'pair-v22' ||
        policy === 'pair-v23' ||
        policy === 'pair-v24' ||
        policy === 'pair-v25' ||
        policy === 'pair-v26' ||
        policy === 'pair-v27' ||
        policy === 'pair-v28'
      ) {
        const flat = h.saved();
        expect(flat.portfolio.lastSaleBlockTime).toBe(startAt + HOUR - 15_000);
        expect(flat.state.lastTradeAt).toBe(startAt + HOUR);
        expect(() => assertSmartAllocation(flat, flat, flat, h.ledger.orders)).not.toThrow();
        const altered = clone(h.ledger.orders);
        altered.at(-1)!.finalized!.blockTimestamp = startAt + HOUR;
        expect(() => assertSmartAllocation(flat, flat, flat, altered)).toThrow('bots.errors.receipt');
        delete altered.at(-1)!.finalized!.blockTimestamp;
        expect(() => assertSmartAllocation(flat, flat, flat, altered)).toThrow('bots.errors.receipt');
      } else expect(h.saved().portfolio.lastSaleBlockTime).toBeUndefined();
    } finally {
      h.controller.dispose();
    }
  });

  it('settles a smaller viable buy and a profitable full exit without retrying the same hour', async () => {
    const h = harness();
    try {
      h.chain.candles = pairCandles(at, 18);
      h.chain.slip = 996n;
      const id = await h.start();
      await h.controller.tick();
      await h.controller.tick();
      expect(h.controller.error.value).toBe('');
      expect(h.tx.send).toHaveBeenCalledTimes(1);
      const [buy] = h.ledger.orders;
      expect(buy.status).toBe('confirmed');
      expect(codec(buy.inputCodec)).toBeLessThan(codec(units('4')));
      expect(codec(buy.inputCodec)).toBeGreaterThan(codec(units('3')));
      await h.controller.pauseBot(id);
      vi.setSystemTime(at + HOUR);
      h.chain.pool = RECOVERED;
      h.chain.candles = pairCandles(at + HOUR, -1, RECOVERED);
      await h.controller.tick();
      await h.controller.startBot(id, { continueRun: true });
      await h.controller.tick();
      expect(h.tx.send).toHaveBeenCalledTimes(2);
      const sale = h.ledger.orders[1];
      expect(sale).toMatchObject({ inputCodec: buy.outputCodec, status: 'confirmed' });
      const paid = codec(buy.inputCodec) + codec(buy.actualFeeCodec!);
      expect((codec(sale.minOutputCodec) - codec(sale.feeCodec)) * 100n).toBeGreaterThanOrEqual(paid * 103n);
      expect(codec(h.saved().portfolio.holdings[XOR.address])).toBeGreaterThan(codec(units('10')));
      expect(validPairLedger(h.saved())).toBe(true);
    } finally {
      h.controller.dispose();
    }
  });

  it('rechecks the full requested history before signing an exit after an interruption', async () => {
    vi.setSystemTime(early);
    const h = harness(PAIR_ASSETS[0], early);
    try {
      h.bot.strategy.quotePolicy = 'pair-v21';
      h.chain.candles = pairCandles(early, 0);
      for (const c of [...h.chain.candles.slice(0, 10), ...h.chain.candles.slice(-11, -1)]) c.close = '0.3125';
      h.chain.candles[2].close = '0.325';
      const id = await h.start();
      await h.controller.tick();
      vi.setSystemTime(early + 60000);
      await h.controller.tick();
      expect(h.saved().portfolio.trades).toBe(1);
      await h.controller.pauseBot(id);
      const after = early + 8 * HOUR;
      vi.setSystemTime(after);
      h.chain.pool = RECOVERED;
      h.chain.missing = 1;
      h.chain.candles = pairCandles(after, 0, RECOVERED).filter((_, i) => i !== 44);
      await h.controller.tick();
      await h.controller.startBot(id, { continueRun: true });
      await h.controller.tick();
      expect(h.controller.error.value).toBe('');
      expect(h.tx.send).toHaveBeenCalledTimes(2);
      expect(h.saved().portfolio.trades).toBe(2);
      expect(h.saved().portfolio.holdings[h.bot.assetOut.address]).toBe('0');
    } finally {
      h.controller.dispose();
    }
  });

  it('checks a fresh dip after an hourly hold, confirms it against the live pool and consumes the close once', async () => {
    const h = harness(PAIR_ASSETS[0], at);
    try {
      h.bot.strategy.quotePolicy = 'pair-v12';
      h.chain.candles = pairCandles(at, 0);
      for (const candle of h.chain.candles) candle.close = '0.2775';
      h.chain.candles[0].close = '0.2525';
      await h.start();
      await h.controller.tick();
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.saved().state.lastRuleObservationAt).toBeUndefined();
      // Keep the scheduler awake until the dip window. A single 43-minute jump pauses a live bot.
      for (let minute = 1; minute < 43; minute++) {
        vi.setSystemTime(at + minute * 60_000);
        await h.controller.tick();
        expect(h.saved().status).toBe('running');
        expect(h.tx.send).not.toHaveBeenCalled();
        expect(h.saved().state.lastRuleObservationAt).toBeUndefined();
      }
      vi.setSystemTime(at + 43 * 60_000);
      await h.controller.tick();
      expect(h.tx.send).toHaveBeenCalledOnce();
      expect(h.saved().portfolio.trades).toBe(1);
      expect(h.saved().state.lastRuleObservationAt).toBe(at - 7 * 60_000);
      vi.setSystemTime(at + 44 * 60_000);
      await h.controller.tick();
      expect(h.tx.send).toHaveBeenCalledOnce();
      expect(validPairLedger(h.saved())).toBe(true);
    } finally {
      h.controller.dispose();
    }
  });

  it.each([
    ['pair-v13', 10_000],
    ['pair-v13', 30_000],
    ['pair-v14', 10_000],
    ['pair-v15', 10_000],
    ['pair-v16', 10_000],
    ['pair-v17', 10_000],
    ['pair-v18', 10_000],
    ['pair-v19', 10_000],
    ['pair-v20', 10_000],
    ['pair-v21', 10_000],
    ['pair-v22', 10_000],
    ['pair-v23', 10_000],
    ['pair-v24', 10_000],
    ['pair-v25', 10_000],
    ['pair-v26', 10_000],
    ['pair-v27', 10_000],
    ['pair-v28', 10_000],
    ['pair-v14', 30_000],
    ['pair-v15', 30_000],
    ['pair-v16', 30_000],
    ['pair-v17', 30_000],
    ['pair-v18', 30_000],
    ['pair-v19', 30_000],
    ['pair-v20', 30_000],
    ['pair-v21', 30_000],
    ['pair-v22', 30_000],
    ['pair-v23', 30_000],
    ['pair-v24', 30_000],
    ['pair-v25', 30_000],
    ['pair-v26', 30_000],
    ['pair-v27', 30_000],
    ['pair-v28', 30_000],
  ] as const)(
    'rechecks the %s monitored sale after %i ms at the wallet, including across the hour',
    async (policy, delay) => {
      const h = harness(PAIR_ASSETS[0], at);
      try {
        h.bot.strategy.quotePolicy = policy;
        h.chain.candles = pairCandles(at, 0);
        for (const candle of [...h.chain.candles.slice(24, 36), ...h.chain.candles.slice(42, 46)])
          candle.close = '0.285';
        const id = await h.start();
        await h.controller.tick();
        expect(h.saved().portfolio.openLotBlockTime).toBe(at);
        const saleAt = at - 7 * 60_000 + 2 * HOUR - 6_000;
        vi.setSystemTime(saleAt);
        h.chain.candles = [...h.chain.candles.slice(1), pairCandles(saleAt, 0).at(-1)!];
        h.chain.pool = RECOVERED;
        await h.controller.tick();
        await h.controller.startBot(id, { continueRun: true });
        h.walletPrompt.mockImplementationOnce(() => vi.setSystemTime(saleAt + delay));
        await h.controller.tick();
        expect(h.walletPrompt).toHaveBeenCalledTimes(2);
        expect(h.tx.send).toHaveBeenCalledTimes(delay === 10_000 ? 2 : 1);
        expect(h.saved().portfolio.trades).toBe(delay === 10_000 ? 2 : 1);
        expect(validPairLedger(h.saved())).toBe(true);
      } finally {
        h.controller.dispose();
      }
    }
  );

  it('checks fresh prices for a late v11 purchase without resubmitting a sell in the same hour', async () => {
    const h = harness(PAIR_ASSETS[0], at);
    try {
      h.bot.strategy.quotePolicy = 'pair-v11';
      h.chain.candles = pairCandles(at, 0);
      for (const candle of [...h.chain.candles.slice(24, 36), ...h.chain.candles.slice(42, 46)]) candle.close = '0.285';
      const id = await h.start();
      await h.controller.tick();
      expect(h.saved().portfolio.openLotBlockTime).toBe(at);
      vi.setSystemTime(at + HOUR);
      h.chain.candles = [...h.chain.candles.slice(1), pairCandles(at + HOUR, 0).at(-1)!];
      await h.controller.tick();
      await h.controller.startBot(id, { continueRun: true });
      await h.controller.tick();
      expect(h.tx.send).toHaveBeenCalledOnce();
      const reads = h.market.mock.calls.length;
      h.chain.pool = RECOVERED;
      vi.setSystemTime(at + HOUR + 6_000);
      await h.controller.tick();
      expect(h.market.mock.calls.length).toBe(reads);
      vi.setSystemTime(at + HOUR + 60_000);
      await h.controller.tick();
      expect(h.tx.send).toHaveBeenCalledTimes(2);
      expect(h.saved().portfolio.trades).toBe(2);
      vi.setSystemTime(at + HOUR + 120_000);
      await h.controller.tick();
      expect(h.tx.send).toHaveBeenCalledTimes(2);
    } finally {
      h.controller.dispose();
    }
  });

  it('uses the slow-fill approval from the first quote through a settled buy', async () => {
    const h = harness(PAIR_ASSETS[0], at);
    try {
      h.bot.strategy.quotePolicy = 'pair-v10-slow';
      h.chain.candles = pairCandles(at, 0);
      for (const candle of [...h.chain.candles.slice(24, 36), ...h.chain.candles.slice(42, 46)]) candle.close = '0.285';
      await h.start();
      await h.controller.tick();
      expect(h.saved().strategy.quotePolicy).toBe('pair-v10-slow');
      expect(h.tx.send).toHaveBeenCalledOnce();
      expect(h.ledger.orders[0]).toMatchObject({ inputCodec: units('6.92'), status: 'confirmed' });
      expect(validPairLedger(h.saved())).toBe(true);
    } finally {
      h.controller.dispose();
    }
  });

  it('releases an unsent v9 buy without prompting the wallet if the nonce read outlasts the quote', async () => {
    const cutoff = Date.UTC(2026, 11, 15, 14, 3);
    vi.setSystemTime(cutoff - 1);
    const h = harness(PAIR_ASSETS[0], cutoff - 1);
    try {
      h.bot.strategy.quotePolicy = 'pair-v9';
      h.chain.candles = pairCandles(cutoff - 1, 0);
      for (const candle of h.chain.candles.slice(0, -1)) candle.close = '0.3125';
      await h.start();
      h.nonceRead.mockImplementationOnce(() => vi.setSystemTime(cutoff));
      await h.controller.tick();
      expect(h.nonceRead).toHaveBeenCalledOnce();
      expect(h.walletPrompt).not.toHaveBeenCalled();
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.orders[0]).toMatchObject({ actualFeeCodec: '0' });
      expect(h.saved().portfolio.feesPaidCodec).toBe('0');
      expect(h.saved().status).toBe('running');
      expect(h.controller.error.value).toBe('');
    } finally {
      h.controller.dispose();
    }
  });

  it.each([
    ['pair-v8', 1],
    ['pair-v9', 0],
    ['pair-v10', 0],
    ['pair-v11', 0],
    ['pair-v12', 0],
    ['pair-v13', 0],
    ['pair-v14', 0],
    ['pair-v15', 0],
    ['pair-v16', 0],
    ['pair-v17', 0],
    ['pair-v18', 0],
    ['pair-v19', 0],
    ['pair-v20', 0],
    ['pair-v21', 0],
    ['pair-v22', 0],
    ['pair-v23', 0],
    ['pair-v24', 0],
    ['pair-v25', 0],
    ['pair-v26', 0],
    ['pair-v27', 0],
    ['pair-v28', 0],
  ] as const)(
    'rechecks a %s buy when the executor reads the same price three minutes after the close',
    async (policy, orders) => {
      const cutoff = Date.UTC(2026, 11, 15, 14, 3);
      vi.setSystemTime(cutoff - 1);
      const h = harness(PAIR_ASSETS[0], cutoff - 1);
      try {
        h.bot.strategy.quotePolicy = policy;
        h.chain.candles = pairCandles(cutoff - 1, 0);
        for (const candle of h.chain.candles.slice(0, -1)) candle.close = '0.3125';
        await h.start();
        let reads = 0;
        h.market.mockImplementation(async (...args) => {
          if (++reads === 2) vi.setSystemTime(cutoff);
          return fetchBotMarketSnapshot(...args);
        });
        await h.controller.tick();
        expect(reads).toBeGreaterThan(1);
        expect(h.tx.send).toHaveBeenCalledTimes(orders);
        expect(h.ledger.orders).toHaveLength(orders);
        expect(h.saved().portfolio.feesPaidCodec).toBe(units(orders ? '0.1' : '0'));
        expect(h.saved().status).toBe('running');
        expect(h.controller.error.value).toBe('');
      } finally {
        h.controller.dispose();
      }
    }
  );

  it.each([
    ['pair-v7', 1],
    ['pair-v8', 0],
    ['pair-v9', 0],
    ['pair-v10', 0],
    ['pair-v11', 0],
    ['pair-v12', 0],
    ['pair-v13', 0],
    ['pair-v14', 0],
    ['pair-v15', 0],
    ['pair-v16', 0],
    ['pair-v17', 0],
    ['pair-v18', 0],
    ['pair-v19', 0],
    ['pair-v20', 0],
    ['pair-v21', 0],
    ['pair-v22', 0],
    ['pair-v23', 0],
    ['pair-v24', 0],
    ['pair-v25', 0],
    ['pair-v26', 0],
    ['pair-v27', 0],
    ['pair-v28', 0],
  ] as const)('checks a further drop between signal and submission under %s', async (policy, orders) => {
    const startAt =
      policy === 'pair-v9' ||
      policy === 'pair-v10' ||
      policy === 'pair-v11' ||
      policy === 'pair-v12' ||
      policy === 'pair-v13' ||
      policy === 'pair-v14' ||
      policy === 'pair-v15' ||
      policy === 'pair-v16' ||
      policy === 'pair-v17' ||
      policy === 'pair-v18' ||
      policy === 'pair-v19' ||
      policy === 'pair-v20' ||
      policy === 'pair-v21' ||
      policy === 'pair-v22' ||
      policy === 'pair-v23' ||
      policy === 'pair-v24' ||
      policy === 'pair-v25' ||
      policy === 'pair-v26' ||
      policy === 'pair-v27' ||
      policy === 'pair-v28'
        ? early
        : at;
    vi.setSystemTime(startAt);
    const h = harness(PAIR_ASSETS[0], startAt);
    try {
      h.bot.strategy.quotePolicy = policy;
      await h.start();
      if (
        policy === 'pair-v21' ||
        policy === 'pair-v22' ||
        policy === 'pair-v23' ||
        policy === 'pair-v24' ||
        policy === 'pair-v25' ||
        policy === 'pair-v26' ||
        policy === 'pair-v27' ||
        policy === 'pair-v28'
      ) {
        // A break from a flat range must hold until minute two before the executor can recheck it.
        await h.controller.tick();
        expect(h.tx.send).not.toHaveBeenCalled();
        expect(h.ledger.orders).toHaveLength(0);
        vi.setSystemTime(startAt + 60_000);
      }
      let reads = 0;
      h.market.mockImplementation(async (...args) => {
        // About 1% lower on the executor's fresh pool. The original dip still qualifies under v7.
        if (++reads > 1)
          h.chain.pool = { xor: (PAIR_POOL.xor * 995n) / 1000n, token: (PAIR_POOL.token * 1000n) / 995n };
        return fetchBotMarketSnapshot(...args);
      });
      await h.controller.tick();
      expect(reads).toBeGreaterThan(1);
      expect(h.tx.send).toHaveBeenCalledTimes(orders);
      expect(h.ledger.orders).toHaveLength(orders);
      expect(h.saved().portfolio.feesPaidCodec).toBe(units(orders ? '0.1' : '0'));
      expect(h.saved().status).toBe('running');
      expect(h.controller.error.value).toBe('');
    } finally {
      h.controller.dispose();
    }
  });

  it('takes the size of the last quote when another swap moves the pool after the signal', async () => {
    const h = harness();
    try {
      await h.start();
      let reads = 0;
      h.market.mockImplementation(async (...args) => {
        // The controller reads first. A small swap follows before the executor reads the pool again.
        if (++reads > 1)
          h.chain.pool = { xor: (PAIR_POOL.xor * 995n) / 1000n, token: (PAIR_POOL.token * 1000n) / 995n };
        return fetchBotMarketSnapshot(...args);
      });
      await h.controller.tick();
      expect(h.controller.error.value).toBe('');
      expect(reads).toBeGreaterThan(1);
      expect(h.tx.send).toHaveBeenCalledTimes(1);
      const [order] = h.ledger.orders;
      const other = harness();
      await other.start();
      await other.controller.tick();
      const steady = codec(other.ledger.orders[0].inputCodec);
      other.controller.dispose();
      // A lower price asks for a larger order, still inside the approved ceiling.
      expect(codec(order.inputCodec)).toBeGreaterThan(steady);
      expect(codec(order.inputCodec)).toBeLessThanOrEqual(codec(toCodec('8', 18)));
    } finally {
      h.controller.dispose();
    }
  });

  describe('when the size of the executor is larger than the signalled one', () => {
    /** Run one hour in which `between` happens after the signal and before the executor's own reading. */
    async function resized(
      between: (h: ReturnType<typeof harness>) => void = () => undefined,
      pool: PairPool = { xor: (PAIR_POOL.xor * 97n) / 100n, token: (PAIR_POOL.token * 100n) / 97n }
    ) {
      const h = harness();
      const steady = harness();
      try {
        await steady.start();
        await steady.controller.tick();
        const signalled = codec(steady.ledger.orders[0].inputCodec);
        await h.start();
        let reads = 0;
        h.market.mockImplementation(async (...args) => {
          if (++reads === 2) {
            h.chain.pool = pool;
            between(h);
          }
          return fetchBotMarketSnapshot(...args);
        });
        await h.controller.tick();
        expect(reads).toBeGreaterThan(1);
        return { h, signalled };
      } finally {
        h.controller.dispose();
        steady.controller.dispose();
      }
    }

    it('books the executed amount in the order, and the activity names no amount', async () => {
      const { h, signalled } = await resized();
      const [order] = h.ledger.orders;
      expect(codec(order.inputCodec)).toBeGreaterThan(signalled);
      expect(codec(order.inputCodec)).toBeLessThanOrEqual(8n * E18);
      expect(h.saved().portfolio.openLotPrincipalCodec).toBe(order.inputCodec);
      const natural = (value: bigint) => fromCodec(value.toString(), 18);
      const log = JSON.stringify(h.saved().activity);
      for (const amount of [signalled, codec(order.inputCodec)]) {
        expect(log).not.toContain(natural(amount));
        expect(log).not.toContain(amount.toString());
      }
    });

    it('never exceeds the approved 8 XOR, however large the pool has become', async () => {
      const deep = { xor: PAIR_POOL.xor * 20n, token: PAIR_POOL.token * 20n };
      const { h, signalled } = await resized(undefined, deep);
      expect(signalled).toBeLessThan(8n * E18);
      expect(h.ledger.orders.map(({ inputCodec }) => inputCodec)).toEqual([units('8')]);
    });

    // The ledger adds up in every row, so only the rule's own checks can stop or shrink the purchase.
    it.each([
      ['0.2', '9.8', 'full'],
      ['1.7', '8.3', 'full'],
      ['1.8', '8.2', 'none'],
      ['0.2', '4.5', '2.7'],
      ['0.2', '3.5', 'none'],
      ['0.2', '15', 'full'],
    ])('with %s XOR of fees paid and %s XOR left it orders: %s', async (fees, cash, expected) => {
      const h = harness();
      const steady = harness();
      try {
        await steady.start();
        await steady.controller.tick();
        const full = steady.ledger.orders[0].inputCodec;
        await h.start();
        // The books change right after the scheduler's last save, before the executor reads them.
        const save = h.storage.saveBot;
        let saves = 0;
        h.storage.saveBot = async (item) => {
          await save(item);
          if (!item.state.lastRuleObservationAt || ++saves !== 2) return;
          const { portfolio } = h.ledger.bots[0];
          Object.assign(portfolio, {
            trades: 2,
            guardPeakCodec: units(Number(cash) > 10 ? cash : '10'),
            feesPaidCodec: units(fees),
            holdings: { ...portfolio.holdings, [XOR.address]: units(cash) },
          });
        };
        await h.controller.tick();
        expect(saves).toBeGreaterThan(1);
        expect(validPairLedger(h.ledger.bots[0])).toBe(true);
        const sent = h.ledger.orders.map(({ inputCodec }) => inputCodec);
        expect(sent).toEqual(expected === 'none' ? [] : [expected === 'full' ? full : units(expected)]);
        expect(h.tx.send).toHaveBeenCalledTimes(sent.length);
      } finally {
        h.controller.dispose();
        steady.controller.dispose();
      }
    });

    it('never starts a bot whose approved limits were changed', async () => {
      const h = harness();
      try {
        await h.start();
        h.ledger.bots[0].policy.maxTradeCodec[XOR.address] = units('9');
        await h.controller.tick();
        expect(h.tx.send).not.toHaveBeenCalled();
        expect(h.ledger.orders).toEqual([]);
      } finally {
        h.controller.dispose();
      }
    });
  });

  it('sells only the exact position that was signalled', async () => {
    const h = harness();
    try {
      const id = await h.start();
      await h.controller.tick();
      expect(h.tx.send).toHaveBeenCalledTimes(1);
      await h.controller.pauseBot(id);
      vi.setSystemTime(at + HOUR);
      h.chain.pool = RECOVERED;
      h.chain.candles = pairCandles(at + HOUR, -1, RECOVERED);
      const token = h.bot.assetOut.address;
      const held = h.saved().portfolio.holdings[token];
      await h.controller.tick();
      await h.controller.startBot(id, { continueRun: true });
      // The stored position changes in the moment between the scheduler's save and the executor's own reading.
      const save = h.storage.saveBot;
      let changed = false;
      h.storage.saveBot = async (item) => {
        await save(item);
        if (changed || item.activity[0]?.message !== 'bots.rules.exitMatch') return;
        changed = true;
        h.ledger.bots[0].portfolio.holdings[token] = (codec(held) - 1n).toString();
      };
      h.market.mockClear();
      await h.controller.tick();
      expect(changed).toBe(true);
      expect(h.market).toHaveBeenCalledTimes(2);
      expect(h.tx.send).toHaveBeenCalledTimes(1);
      expect(h.ledger.orders).toHaveLength(1);
      // Nothing failed: the executor just does not sell another amount than the signalled one.
      expect(h.saved().status).toBe('running');
      expect(h.controller.error.value).toBe('');
    } finally {
      h.controller.dispose();
    }
  });

  it('sends nothing when the dip is gone by the time the executor checks', async () => {
    const h = harness();
    try {
      await h.start();
      let reads = 0;
      h.market.mockImplementation(async (...args) => {
        if (++reads > 1) h.chain.pool = RECOVERED;
        return fetchBotMarketSnapshot(...args);
      });
      await h.controller.tick();
      expect(reads).toBeGreaterThan(1);
      expect(h.tx.send).not.toHaveBeenCalled();
      expect(h.ledger.orders).toHaveLength(0);
      expect(h.saved().status).toBe('running');
    } finally {
      h.controller.dispose();
    }
  });

  it('refuses to sell a position whose purchase is not the last confirmed order', async () => {
    const h = harness();
    try {
      await h.start();
      await h.controller.tick();
      expect(h.saved().portfolio.trades).toBe(1);
      const held = h.saved().portfolio.holdings;
      const sale: BotOrder = {
        ...clone(h.ledger.orders[0]),
        id: 'sale',
        intentId: 'sale',
        status: 'reserved',
        inputAsset: h.bot.assetOut.address,
        inputCodec: held[h.bot.assetOut.address],
        outputAsset: XOR.address,
        minOutputCodec: units('9'),
      };
      for (const key of ['txHash', 'finalized', 'actualFeeCodec', 'outputCodec', 'signedEnvelopeDigest'] as const)
        delete sale[key];
      const altered = clone(h.ledger);
      altered.orders[0].outputCodec = units('1');
      expect(() => reserveOrder(altered, clone(sale), clone(held))).toThrow('bots.errors.receipt');
      const part = { ...clone(sale), inputCodec: units('1') };
      expect(() => reserveOrder(clone(h.ledger), part, clone(held))).toThrow('bots.errors.policy');
      expect(() => reserveOrder(clone(h.ledger), clone(sale), clone(held))).not.toThrow();
    } finally {
      h.controller.dispose();
    }
  });
});
