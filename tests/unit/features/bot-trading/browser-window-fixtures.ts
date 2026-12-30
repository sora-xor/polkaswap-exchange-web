/**
 * Several windows of one browser on one bot ledger. Every window has the shipped storage, the shipped live
 * executor and the shipped controller; only the chain, the wallet, prices and the AI provider are simulated.
 * A spec that uses these windows mocks `@polkadot/util-crypto` as `live.spec.ts` does.
 */
import { of } from 'rxjs';
import { vi } from 'vitest';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { createPolkaswapAgentApi, type AgentTradingDependencies } from '@/features/agent-trading/service';
import { toCodec } from '@/features/bot-trading/amounts';
import { createBotTradingController } from '@/features/bot-trading/controller';
import { createBotLiveExecutor, type BotLiveDependencies } from '@/features/bot-trading/live';
import { createBotStorage } from '@/features/bot-trading/storage';
import type { BotDefinition, BotGoalState, BotOrder } from '@/features/bot-trading/types';
import { executionBot } from './execution-fixtures';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const units = (value: string) => toCodec(value, 18);
type Ledger = { bots: BotDefinition[]; orders: BotOrder[] };

/** The one ledger record behind a browser database, with its order of transactions and its rollback. */
export function memoryDatabase(ledger: Ledger) {
  let saved: unknown = structuredClone(ledger);
  let failures = 0;
  let writes = 0;
  const transaction = (_store: string, mode: IDBTransactionMode) => {
    const refused = mode === 'readwrite' && failures > 0;
    if (refused) failures--;
    let next: unknown;
    let written = false;
    let aborted = false;
    const tx: Record<string, unknown> = {
      abort: () => {
        aborted = true;
      },
      objectStore: () => ({
        get: () => {
          const request: { result?: unknown; onsuccess?: () => void } = {};
          queueMicrotask(() => {
            request.result = structuredClone(saved);
            request.onsuccess?.();
            // A refused write reports an abort, as a browser does when its disk quota is used up.
            aborted ||= refused;
            if (written && !aborted) {
              saved = next;
              writes++;
            }
            queueMicrotask(() => (tx[aborted ? 'onabort' : 'oncomplete'] as () => void)());
          });
          return request;
        },
        put: (value: unknown) => {
          next = structuredClone(value);
          written = true;
        },
      }),
    };
    return tx;
  };
  const open = () => {
    const request: { result?: unknown; onsuccess?: () => void } = {};
    queueMicrotask(() => {
      request.result = { transaction, close: () => undefined };
      request.onsuccess?.();
    });
    return request;
  };
  return {
    factory: { open } as unknown as IDBFactory,
    read: () => structuredClone(saved) as Ledger,
    /** Replace the record, as another window that did several things since would leave it. */
    write: (ledger: Ledger) => {
      saved = structuredClone(ledger);
    },
    /** How many writes the database has stored. */
    writes: () => writes,
    /** Refuse the next writes; reads still answer. */
    failWrites: (count: number) => {
      failures = count;
    },
  };
}

/**
 * A live bot that buys for 1 IN every minute. It holds 49 IN, 25 OUT and 1 XOR, worth 100 IN at a price of 2,
 * so the price alone moves its value. The record is that of a run whose window closed.
 */
export function interruptedBot(changes: Partial<BotDefinition> = {}): BotDefinition {
  const bot = executionBot();
  const holdings = { '0xin': units('49'), '0xout': units('25'), [XOR.address]: units('1') };
  return {
    ...bot,
    createdAt: Date.now() - HOUR,
    status: 'running',
    sessionExpiresAt: Date.now() + 6 * HOUR,
    policy: { ...bot.policy, sessionDurationMs: 24 * HOUR },
    portfolio: { ...bot.portfolio, initial: { ...holdings }, holdings: { ...holdings } },
    ...changes,
  };
}

/** The same bot with a goal of +20 % and a loss limit of 5 % below its highest value, started at 100. */
export function drawdownBot(changes: Partial<BotDefinition> = {}): BotDefinition {
  const goalState: BotGoalState = {
    startedAt: Date.now() - HOUR,
    baselineValue: '100',
    lastValue: '100',
    peakValue: '100',
    returnPercent: '0',
    outcome: 'active',
  };
  return interruptedBot({
    goal: {
      title: 'Grow',
      targetReturnPercent: '20',
      maxLossPercent: '5',
      durationMs: 12 * HOUR,
      lossMetric: 'drawdown',
    },
    goalState,
    ...changes,
  });
}

/** An order that a closed window left behind, two minutes old. Only a submitted one can be on the chain. */
export function leftoverOrder(status: 'reserved' | 'submitted'): BotOrder {
  const bot = interruptedBot();
  return {
    id: 'left-over',
    botId: bot.id,
    account: bot.account,
    network: bot.network,
    intentId: 'left-over',
    status,
    inputAsset: '0xin',
    inputCodec: units('1'),
    outputAsset: '0xout',
    minOutputCodec: units('0.4'),
    feeAsset: XOR.address,
    feeCodec: units('0.1'),
    createdAt: Date.now() - 2 * MINUTE,
    ...(status === 'submitted'
      ? {
          txHash: `0x${'a'.repeat(64)}`,
          signedAtBlock: 41,
          signedEnvelopeDigest: 'b'.repeat(64),
          signedCallHex: '0x1234',
        }
      : {}),
  };
}

interface BrowserOptions {
  orders?: BotOrder[];
  /** The fee that a left-over order turns out to have cost. */
  leftoverFee?: string;
}

/** One browser: its database, its locks, the market that all windows see, and the windows themselves. */
export function browser(bot: BotDefinition, options: BrowserOptions = {}) {
  const db = memoryDatabase({ bots: [bot], orders: options.orders ?? [] });
  // The chain and the wallet are the same for a bot that has not met them yet.
  const genesis = bot.network === 'paper' ? '0xgenesis' : bot.network;
  const owner = bot.account === 'paper' ? 'cn-account' : bot.account;
  const locks = new Set<string>();
  const windows: Array<{ close(): void }> = [];
  let price = '2';
  /** Web Locks with `ifAvailable`: a second holder is refused at once. */
  const take = (name: string) => {
    if (locks.has(name)) return null;
    locks.add(name);
    return () => void locks.delete(name);
  };
  const candle = () => ({ timestamp: Date.now(), close: price, feeClose: '1', guardedImpactPercent: '1' });

  const open = () => {
    /** Each of these runs once, at the next wait of that kind. */
    const next: Partial<
      Record<'node' | 'wallet' | 'price' | 'save' | 'signature' | 'suggestion', () => Promise<unknown>>
    > = {};
    const during = async (kind: keyof typeof next) => {
      const action = next[kind];
      delete next[kind];
      await action?.();
    };
    const assets = [bot.assetIn, bot.assetOut, XOR].map((asset) => ({
      ...asset,
      name: asset.symbol,
      type: 'Regular',
      isMintable: true,
      balance: { transferable: units('1000') },
    }));
    const settings = {
      nodeIsConnected: true,
      blockNumber: 42,
      isWalletLoaded: true,
      slippageTolerance: '5',
      appConnection: { node: { address: 'wss://example.test' } },
    };
    const wallet = {
      address: owner,
      source: 'polkadot-js',
      isLoggedIn: true,
      availableWallets: [],
      assets,
      accountAssetsAddressTable: Object.fromEntries(assets.map((asset) => [asset.address, asset])),
      networkFees: { Swap: units('0.1') },
    };
    const partialFee = { partialFee: { toString: () => units('0.1') } };
    const quote = {
      isAvailable: true,
      liquiditySources: ['XYKPool'],
      quote: (input: string, output: string, amount: string) => {
        const sent = BigInt(units(amount));
        const one = 10n ** 18n;
        const rate = BigInt(units(price));
        const received = (input === bot.assetIn.address ? (sent * one) / rate : (sent * rate) / one).toString();
        return {
          dexId: 0,
          result: {
            amount: received,
            amountWithoutImpact: received,
            fee: '0',
            rewards: [],
            route: [input, output],
            distribution: [],
          },
        };
      },
    };
    const chain = {
      accountPair: { address: owner },
      api: {
        genesisHash: genesis,
        runtimeVersion: { specVersion: 123 },
        tx: { liquidityProxy: { swap: () => ({ paymentInfo: async () => partialFee }) } },
      },
      system: { specVersion: 123 },
      formatAddress: (address: string) => address,
      dex: {
        publicDexes: [{ dexId: 0 }],
        poolBaseAssetsIds: [bot.assetIn.address],
        baseAssetsIds: [bot.assetIn.address],
      },
      assets: { getAccountAsset: async (address: string) => assets.find((asset) => asset.address === address) },
      swap: {
        update: async () => undefined,
        checkSwap: async () => true,
        getDexesSwapQuoteObservable: () => of(quote),
        getSwapQuoteObservable: () => of(quote),
        // The SDK cuts the deduction to whole units before it subtracts it.
        getMinMaxValue: (_a: unknown, _b: unknown, _in: string, out: string, _side: boolean, slippage: string) =>
          (BigInt(units(out)) - (BigInt(units(out)) * BigInt(slippage.replace('.0', ''))) / 100n).toString(),
        getPriceImpact: () => '-1.00',
      },
    };
    const agent = createPolkaswapAgentApi({
      api: chain,
      getSettingsStore: () => settings,
      getWalletStore: () => wallet,
      getAssetsStore: () => ({
        assetDataByAddress: (address: string) => assets.find((asset) => asset.address === address),
      }),
      getWalletProvider: async () => ({}),
      now: () => Date.now(),
      delay: () => during('node'),
    } as unknown as AgentTradingDependencies);

    const storage = createBotStorage(db.factory);
    const { saveBot, pauseBot, addUsage } = storage;
    storage.saveBot = async (...args) => {
      await during('save');
      return saveBot(...args);
    };
    // Pause and provider costs now have their own atomic paths in the ledger.
    storage.pauseBot = async (...args) => {
      await during('save');
      return pauseBot!(...args);
    };
    storage.addUsage = async (...args) => {
      await during('save');
      return addUsage!(...args);
    };
    let signed = 0;
    const tx = {
      toHex: () => '0x1234',
      method: { section: 'liquidityProxy', method: 'swap', toHex: () => '0x1234' },
      paymentInfo: async () => partialFee,
      isSigned: true,
      era: { isMortalEra: true, asMortalEra: { period: { toNumber: () => 64 }, phase: { toNumber: () => 42 } } },
      signer: { toString: () => owner },
      hash: { toHex: () => `0x${signed.toString(16).padStart(64, '0')}` },
      send: async (callback: (result: unknown) => void) => {
        callback({ status: { isFinalized: true, asFinalized: { toHex: () => `0x${'2'.repeat(64)}` } } });
        return () => undefined;
      },
    };
    /** Every call is one order that the wallet signs. */
    const sign = vi.fn(async () => {
      await during('signature');
      signed++;
      return tx;
    });
    /** Every call is one request that the AI provider charges for. */
    const propose = vi.fn(async (_bot: BotDefinition) => ({
      proposal: { action: 'hold', amount: '0', reason: 'bots.events.jevHold' },
      usage: { requests: 1, inputTokens: 100, outputTokens: 10 },
    }));
    /** The same for a request to suggest another strategy. */
    const suggest = vi.fn(async (bot: BotDefinition) => {
      await during('suggestion');
      return { strategy: bot.strategy, usage: { requests: 1, inputTokens: 100, outputTokens: 10 } };
    });
    const identity = async () => ({
      assertCurrent: () => undefined,
      genesisHash: genesis,
      currentDenominator: bot.smartDenominator,
      finalizedAt: Date.now(),
    });
    const market = async () => {
      await during('price');
      return candle();
    };
    const executor = createBotLiveExecutor(storage, agent, {
      agent,
      market: async () => candle(),
      identity,
      signer: async () => {
        await during('wallet');
        return { sign, lock: () => undefined };
      },
      build: () => tx,
      balances: async () => Object.fromEntries(assets.map((asset) => [asset.address, units('1000')])),
      block: async () => 42,
      receipt: async (order: BotOrder, blockHash?: string) =>
        blockHash || options.leftoverFee
          ? {
              success: true,
              outputCodec: order.minOutputCodec,
              actualFeeCodec: units(blockHash ? '0.1' : options.leftoverFee!),
              finalized: {
                blockHash: blockHash ?? `0x${'2'.repeat(64)}`,
                blockNumber: 43,
                extrinsicIndex: 0,
                txHash: order.txHash!,
                signedEnvelopeDigest: order.signedEnvelopeDigest!,
              },
            }
          : null,
      // The account lease of `live.ts`: one window of a browser trades for an account.
      acquire: async (key: string) => {
        const release = take(`account:${key}`);
        if (!release) throw new Error('bots.errors.busy');
        return release;
      },
    } as unknown as Partial<BotLiveDependencies>);
    const controller = createBotTradingController({
      agent,
      storage,
      live: executor,
      market,
      identity,
      history: async () => ({ candles: [candle()], missing: 0, denominationVerified: true }),
      ai: () => ({ propose, suggest, disconnect: () => undefined }),
      now: () => Date.now(),
      isExternal: () => true,
      lockRun: async (id: string) => take(`run:${id}`),
    } as unknown as Parameters<typeof createBotTradingController>[0]);
    const page = {
      controller,
      executor,
      storage,
      sign,
      propose,
      suggest,
      /** Run something while this window waits: for its node, wallet, price, signature or suggestion, or before a save. */
      next,
      /** Lose the node, so that a start has to wait for it; the action runs in that wait. */
      reconnectsDuring: (action: () => Promise<unknown>) => {
        settings.nodeIsConnected = false;
        next.node = async () => {
          await action();
          settings.nodeIsConnected = true;
        };
      },
      close: () => {
        controller.dispose();
        executor.dispose();
      },
    };
    windows.push(page);
    return page;
  };
  return {
    db,
    open,
    /** Open the Bots page in a new window and let its scheduler run once. */
    openPage: async () => {
      const page = open();
      await page.controller.initialize();
      await page.controller.tick();
      return page;
    },
    bot: (id = bot.id) => db.read().bots.find((item) => item.id === id),
    setPrice: (value: string) => {
      price = value;
    },
    close: () => {
      for (const page of windows.splice(0)) page.close();
    },
  };
}
