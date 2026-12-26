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
const E18 = 10n ** 18n;
const FEE = '100000000000000000';
/** The same liquidity after other traders brought the price back up by a quarter. */
const RECOVERED: PairPool = { xor: 135n * E18, token: (120n * 480n * E18) / 135n };
const clone = <T>(item: T): T => JSON.parse(JSON.stringify(item));

/** The real agent, controller, executor and ledger reducers over one scripted pool. Nothing is signed for real. */
function harness(asset: BotAsset = PAIR_ASSETS[0]) {
  const bot = pairBot(at, asset);
  bot.status = 'idle';
  bot.sessionExpiresAt = 0;
  const chain = { pool: PAIR_POOL, candles: pairCandles(at, 20) as BotCandle[], slip: 1000n };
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
    missing: 0,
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
  const executor = createBotLiveExecutor(storage, agent, {
    agent,
    market,
    history,
    identity,
    signer: async () => ({ sign: async () => tx, lock: vi.fn() }),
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
          ...(buying ? { blockTimestamp: Date.now() } : {}),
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
  return { bot, chain, ledger, storage, tx, market, controller, executor, start, saved };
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
