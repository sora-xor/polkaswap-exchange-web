/**
 * The scheduler, the executor and the ledger of the bots at work together, as `useBotTrading` composes them.
 *
 * Real here: the controller, the live executor with its own receipt scan, balances, signer adapter and account
 * lease, the storage with its transactions, the run lock, and the agent API that quotes and prepares swaps.
 * Under the test's control: the extension wallet, a small chain that makes one block every six seconds, the AI
 * provider, the clock, the reads of price history, and single ledger transactions, which can be made to abort.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hexToU8a, stringToHex, u8aToHex } from '@polkadot/util';
import { blake2AsHex, cryptoWaitReady, encodeAddress } from '@polkadot/util-crypto';
import { mount } from '@vue/test-utils';
import { of } from 'rxjs';
import { defineComponent, h as node } from 'vue';
import { createPolkaswapAgentApi, type AgentTradingDependencies } from '@/features/agent-trading/service';
import { toCodec } from '@/features/bot-trading/amounts';
import type { AiUsage } from '@/features/bot-trading/ai';
import { createBotTradingController } from '@/features/bot-trading/controller';
import { evaluateBotGoal } from '@/features/bot-trading/goals';
import {
  BOT_FINALITY_WAIT_MS,
  createBotLiveExecutor,
  type BotChainEvent,
  type BotLiveDependencies,
} from '@/features/bot-trading/live';
import { fetchBotMarketSnapshot } from '@/features/bot-trading/market';
import { pendingOrder } from '@/features/bot-trading/policy';
import { pausedByUser } from '@/features/bot-trading/run-continuity';
import { acquireRunLock } from '@/features/bot-trading/run-lock';
import { createBotStorage, type BotStorage } from '@/features/bot-trading/storage';
import type { BotDefinition, BotOrder, StrategyConfig, TradeProposal } from '@/features/bot-trading/types';
import { useAutopilot } from '@/features/bot-trading/useAutopilot';
import { FPNumber } from '@/lib/substrate/math';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { executionBot } from './execution-fixtures';
import { smartCandles, smartExecutionBot } from './smart-execution-fixtures';

const sdk = vi.hoisted(() => ({}) as Record<string, unknown>);
const extension = vi.hoisted(() => ({ getWallet: vi.fn() }));
vi.unmock('@polkadot/util-crypto');
// The concrete wallet modules, as tests/README.md allows: no wallet, key or connection is created.
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: sdk, connection: {} }));
vi.mock('@/lib/soraneo-wallet/src/services/wallet', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/soraneo-wallet/src/services/wallet')>()),
  getWallet: extension.getWallet,
}));

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const BLOCK_MS = 6 * SECOND;
const START = Date.UTC(2026, 11, 15, 14, 7);
const ACCOUNT = encodeAddress(new Uint8Array(32).fill(7), 69);
/** The SORA mainnet: a reviewed Smart bot is accepted on no other network. */
const NETWORK = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';
const FEE = toCodec('0.1', 18);
const ONE = toCodec('1', 18);
const TWO = toCodec('2', 18);
const USAGE: AiUsage = { requests: 1, inputTokens: 100, outputTokens: 10 };
const BUY: TradeProposal = { action: 'buy', amount: '1', reason: 'bots.events.intervalReached' };

/** The clock of the machine itself, which fake timers do not stop. */
const nextTurn = globalThis.setImmediate;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const hex = (value: string) => ({ toHex: () => value, toString: () => value });
const integer = (value: number) => ({ toNumber: () => value });
const messages = (bot: BotDefinition | undefined) => (bot?.activity ?? []).map((item) => item.message);
/** Something that a test holds back until it calls `open`. */
const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
};

type Who = 'scheduler' | 'executor' | 'other tab';
type Ledger = { bots: BotDefinition[]; orders: BotOrder[] };
type Method = keyof BotStorage;

/**
 * One database that several tabs open. The storage is the shipped one, and each of its transactions belongs to the
 * call that opened it. `fail` makes the next transactions of one caller and method abort when they would commit: they
 * save nothing and their call rejects, as after a failure of the disk.
 */
function createDatabase(bots: BotDefinition[]) {
  let saved: Ledger = { bots: clone(bots), orders: [] };
  const caller = new AsyncLocalStorage<{ name: string; abort: boolean }>();
  const planned: Array<{ name: string; times: number }> = [];
  const aborted: string[] = [];
  const stored: string[] = [];
  const holds = new Map<string, () => Promise<unknown>>();
  const transaction = (_store: string, mode: string) => {
    const call = caller.getStore();
    let next: Ledger | undefined;
    let cancelled = false;
    const tx: Record<string, unknown> = {
      abort: () => (cancelled = true),
      objectStore: () => ({
        get: () => {
          const request: { result?: Ledger; onsuccess?: () => void } = {};
          queueMicrotask(() => {
            request.result = structuredClone(saved);
            request.onsuccess?.();
            const lost = !cancelled && call?.abort;
            if (lost) aborted.push(call.name);
            if (!cancelled && !lost && mode === 'readwrite') {
              if (next) saved = next;
              stored.push(call?.name ?? 'unknown');
            }
            queueMicrotask(() => (tx[cancelled || lost ? 'onabort' : 'oncomplete'] as () => void)());
          });
          return request;
        },
        put: (value: Ledger) => (next = structuredClone(value)),
      }),
    };
    return tx;
  };
  const factory = {
    open: () => {
      const request: { result?: unknown; onsuccess?: () => void } = {};
      queueMicrotask(() => {
        request.result = { transaction, close: () => undefined };
        request.onsuccess?.();
      });
      return request;
    },
  } as unknown as IDBFactory;
  /** The same storage under a caller's name. Everything else about it stays as it is. */
  const seenBy = (storage: BotStorage, who: Who): BotStorage =>
    Object.fromEntries(
      Object.entries(storage).map(([method, member]) => {
        if (typeof member !== 'function') return [method, member];
        const name = `${who} ${method}`;
        const action = member as (...args: unknown[]) => unknown;
        return [
          method,
          (...args: unknown[]) => {
            const plan = planned.find((item) => item.name === name && item.times > 0);
            if (plan) plan.times--;
            const answer = caller.run({ name, abort: Boolean(plan) }, () => action(...args));
            const hold = holds.get(name);
            if (!hold) return answer;
            holds.delete(name);
            return Promise.resolve(answer).then(async (value) => {
              await hold();
              return value;
            });
          },
        ];
      })
    ) as unknown as BotStorage;
  return {
    tab: () => createBotStorage(factory),
    seenBy,
    fail: (who: Who, method: Method, times = 1) => void planned.push({ name: `${who} ${method}`, times }),
    /** Hold back the answer of the next such call, whose transaction is complete by then. */
    holdAfter: (who: Who, method: Method, until: () => Promise<unknown>) => void holds.set(`${who} ${method}`, until),
    /** Aborted transactions, and committed writes, in their order. */
    aborted,
    stored,
    bot: (id: string) => saved.bots.find((bot) => bot.id === id),
    orders: (id?: string) => saved.orders.filter((order) => !id || order.botId === id),
  };
}

type SwapInput = { WithDesiredInput: { desiredAmountIn: string; minAmountOut: string } };
interface Swap {
  input: string;
  output: string;
  inputCodec: string;
  outputCodec: string;
}
interface Sent extends Swap {
  extrinsic: ReturnType<ReturnType<typeof createChain>['swap']>;
  until: number;
  block?: number;
  notify(result: unknown): void;
}

/**
 * A chain with one honest node: linked blocks, two of them not final yet, balances, and swaps that are included in the
 * next block unless `accepting` is off. Its transactions have the shape and the order of calls of polkadot-js.
 */
function createChain(quote: (swap: Pick<Swap, 'input' | 'output' | 'inputCodec'>) => string) {
  let best = 1_000;
  const blockHash = (height: number) => `0x${height.toString(16).padStart(64, '0')}`;
  const heightOf = (hash: unknown) =>
    Number.parseInt((typeof hash === 'string' ? hash : (hash as { toHex(): string }).toHex()).slice(2), 16);
  const blocks = new Map<number, { time: number; sent: Sent[]; events: BotChainEvent[] }>();
  const balances = new Map<string, bigint>(
    ['0xin', '0xout', XOR.address, DAI.address].map((address) => [address, BigInt(toCodec('1000', 18))])
  );
  const pool: Sent[] = [];
  const sent: Sent[] = [];
  const heads = new Set<(height: number) => void>();
  const headerOf = (height: number) => ({
    hash: hex(blockHash(height)),
    number: integer(height),
    parentHash: hex(blockHash(height - 1)),
  });
  const chain = {
    accepting: true,
    /** What the swap event of the next included order reports instead of the amount that was paid. */
    contradiction: undefined as string | undefined,
    /** What a node that refuses the next transaction answers. It keeps the transaction all the same. */
    refusal: undefined as Error | undefined,
    sent,
    height: () => best,
    finalized: () => best - 2,
    balance: (address: string) => (balances.get(address) ?? 0n).toString(),
    /** Make one block, then tell what became final. */
    mine: () => {
      best++;
      const included = chain.accepting ? pool.splice(0).filter((item) => best < item.until) : [];
      const events = included.flatMap((item, index) => {
        item.block = best;
        balances.set(item.input, balances.get(item.input)! - BigInt(item.inputCodec));
        balances.set(item.output, balances.get(item.output)! + BigInt(item.outputCodec));
        balances.set(XOR.address, balances.get(XOR.address)! - BigInt(FEE));
        const event = (section: string, method: string, data: unknown[]): BotChainEvent => ({
          phase: { isApplyExtrinsic: true, asApplyExtrinsic: integer(index) },
          event: { section, method, data },
        });
        const paid = chain.contradiction ?? item.inputCodec;
        chain.contradiction = undefined;
        return [
          event('xorFee', 'FeeWithdrawn', [ACCOUNT, XOR.address, FEE]),
          event('liquidityProxy', 'Exchange', [ACCOUNT, '0', item.input, item.output, paid, item.outputCodec]),
          event('system', 'ExtrinsicSuccess', []),
        ];
      });
      blocks.set(best, { time: Date.now(), sent: included, events });
      const final = best - 2;
      for (const item of sent)
        if (item.block === final) item.notify({ status: { isFinalized: true, asFinalized: hex(blockHash(final)) } });
      for (const listener of [...heads]) listener(final);
    },
    subscribe: (listener: (height: number) => void) => {
      heads.add(listener);
      return () => void heads.delete(listener);
    },
    /** An unsigned swap. Signing asks the wallet only after a read of the chain, as the SDK does. */
    swap: (dexId: number, input: string, output: string, amount: SwapInput, sources: string[], filter: string) => {
      const { desiredAmountIn: inputCodec, minAmountOut } = amount.WithDesiredInput;
      const callHex: string = stringToHex(
        JSON.stringify([dexId, input, output, inputCodec, minAmountOut, sources, filter])
      );
      const unsigned = {
        method: { section: 'liquidityProxy', method: 'swap', toHex: () => callHex },
        isSigned: false,
        signer: hex(''),
        era: { isMortalEra: false, asMortalEra: { period: integer(0), phase: integer(0) } },
        hash: hex(''),
        toHex: () => callHex,
        paymentInfo: vi.fn(async (_address: string) => ({ partialFee: { toString: () => FEE } })),
        send: async (_notify: (result: unknown) => void): Promise<() => void> => {
          throw new Error('an unsigned transaction cannot be sent');
        },
        signAsync: async (
          address: string,
          {
            nonce,
            era,
            signer,
          }: { nonce: number; era: number; signer: { signPayload(payload: unknown): Promise<{ signature: string }> } }
        ) => {
          await Promise.resolve();
          const born = best;
          const { signature } = await signer.signPayload({ address, method: callHex, nonce, era, blockNumber: born });
          const bytes = `${callHex}${signature.slice(2)}`;
          const signed: typeof unsigned = {
            ...unsigned,
            isSigned: true,
            signer: hex(address),
            era: { isMortalEra: true, asMortalEra: { period: integer(era), phase: integer(born % era) } },
            hash: hex(blake2AsHex(hexToU8a(bytes), 256)),
            toHex: () => bytes,
            send: async (notify) => {
              const outputCodec = quote({ input, output, inputCodec });
              const item: Sent = {
                input,
                output,
                inputCodec,
                outputCodec,
                extrinsic: signed,
                until: born + era,
                notify,
              };
              sent.push(item);
              pool.push(item);
              const { refusal } = chain;
              chain.refusal = undefined;
              if (refusal) {
                item.notify = () => undefined;
                throw refusal;
              }
              return () => {
                item.notify = () => undefined;
              };
            },
          };
          return signed;
        },
      };
      return unsigned;
    },
    client: {
      isConnected: true,
      genesisHash: hex(NETWORK),
      runtimeVersion: { specVersion: 123 },
      tx: { liquidityProxy: { swap: undefined as unknown } },
      rpc: {
        system: { accountNextIndex: async () => sent.length },
        chain: {
          getFinalizedHead: async () => hex(blockHash(best - 2)),
          getHeader: async (hash?: unknown) => headerOf(hash === undefined ? best : heightOf(hash)),
          getBlockHash: async (height: number) => hex(blockHash(height)),
          getBlock: async (hash: unknown) => {
            const height = heightOf(hash);
            const extrinsics = (blocks.get(height)?.sent ?? []).map((item) => item.extrinsic);
            return { block: { header: headerOf(height), extrinsics } };
          },
        },
      },
      at: async (hash: unknown) => ({
        query: {
          system: { events: async () => blocks.get(heightOf(hash))?.events ?? [] },
          timestamp: { now: async () => String(blocks.get(heightOf(hash))?.time ?? 0) },
        },
      }),
    },
  };
  chain.client.tx.liquidityProxy.swap = chain.swap;
  return chain;
}

/** The browser's Web Locks for one tab, with a record of what was taken and given back. */
function createLocks() {
  const held = new Set<string>();
  const log: string[] = [];
  return {
    held,
    log,
    manager: {
      request: async (name: string, _options: unknown, action: (lock: { name: string } | null) => Promise<void>) => {
        if (held.has(name)) return action(null);
        held.add(name);
        log.push(`take ${name}`);
        try {
          await action({ name });
        } finally {
          held.delete(name);
          log.push(`release ${name}`);
        }
      },
      query: async () => ({ held: [...held].map((name) => ({ name })) }),
    },
  };
}

/** A live bot of the test account that has not been started. It spends IN, buys OUT and pays its fees in XOR. */
const liveBot = (
  id: string,
  strategy: Partial<StrategyConfig> = {},
  rest: Partial<BotDefinition> = {}
): BotDefinition => {
  const bot = executionBot();
  return {
    ...bot,
    id,
    name: id,
    account: ACCOUNT,
    network: NETWORK,
    status: 'idle',
    sessionExpiresAt: 0,
    createdAt: START,
    strategy: { ...bot.strategy, ...strategy },
    ...rest,
  };
};
const paperBot = (id: string, strategy: Partial<StrategyConfig> = {}): BotDefinition =>
  liveBot(id, strategy, { mode: 'paper', account: 'paper', network: 'paper' });
/** Every minute the provider decides. */
const AI: Partial<StrategyConfig> = { kind: 'ai', intervalMs: MINUTE, prompt: 'Buy when it looks right.' };
/** Looks at the price every minute and never finds a reason to trade. */
const QUIET: Partial<StrategyConfig> = { kind: 'threshold', threshold: '0.1', direction: 'below' };

let dispose: Array<() => void> = [];
/** Digests of the browser that have not answered. Everything else in this file settles without leaving the thread. */
let digests = 0;

/** Wait until nothing moves any more, without moving the clock. */
async function settled() {
  for (let quiet = 0; quiet < 4;) {
    await new Promise<void>((resolve) => nextTurn(() => resolve()));
    quiet = digests ? 0 : quiet + 1;
  }
}

/** The parts composed as the application composes them, over one database, one wallet and one chain. */
function setup(bots: BotDefinition[], options: { smart?: BotDefinition; blocks?: boolean } = {}) {
  const { smart } = options;
  const database = createDatabase(bots);
  const storage = database.tab();
  const smartQuote = { buyOutput: '1.6', sellOutput: '3.976' };
  /** What the pool pays: two OUT for one IN, or the reviewed prices of the Smart pair. */
  const payout = (input: string, amount: string): string => {
    if (!smart) return new FPNumber(amount).mul(new FPNumber(input === '0xin' ? '2' : '0.5')).toString();
    if (input !== XOR.address) return smartQuote.sellOutput;
    return amount === '3' ? '1.98' : smartQuote.buyOutput;
  };
  const chain = createChain(({ input, inputCodec }) =>
    toCodec(payout(input, FPNumber.fromCodecValue(inputCodec, 18).toString()), 18)
  );
  const assets = (smart ? [XOR, DAI] : [bots[0].assetIn, bots[0].assetOut, XOR]).map((asset) => ({
    ...asset,
    name: asset.symbol,
    type: 'Regular',
    isMintable: true,
    balance: { transferable: toCodec('1000', 18) },
  }));
  const quotes = {
    isAvailable: true,
    liquiditySources: ['XYKPool'],
    quote: (input: string, output: string, amount: string) => {
      const outcome = payout(input, amount);
      const swapFee = smart ? new FPNumber(amount).mul(new FPNumber('0.006')).toString() : '0';
      const fee = smart && input !== XOR.address ? '0.024' : swapFee;
      const route = [input, output];
      const step = { market: 'XYKPool', income: amount, outcome, fee, input, output };
      return {
        dexId: 0,
        result: {
          amount: toCodec(outcome, 18),
          amountWithoutImpact: toCodec(smart && amount === '3' ? '2' : outcome, 18),
          fee: toCodec(fee, 18),
          rewards: [],
          route,
          distribution: smart ? [[step]] : [],
        },
      };
    },
  };
  Object.assign(sdk, {
    accountPair: { address: ACCOUNT },
    api: chain.client,
    system: { specVersion: 123 },
    formatAddress: (address: string) => address,
    dex: { publicDexes: [{ dexId: 0 }], poolBaseAssetsIds: ['0xin'], baseAssetsIds: ['0xin'] },
    assets: { getAccountAsset: async (address: string) => ({ balance: { transferable: chain.balance(address) } }) },
    swap: {
      update: async () => undefined,
      checkSwap: async () => true,
      getDexesSwapQuoteObservable: () => of(quotes),
      getSwapQuoteObservable: () => of(quotes),
      getMinMaxValue: (_in: unknown, _out: unknown, _from: string, to: string, _side: boolean, slippage: string) =>
        new FPNumber(to).mul(new FPNumber('1').sub(new FPNumber(slippage).div(new FPNumber('100')))).toCodecString(),
      getPriceImpact: () => '-1.00',
    },
  });
  const agent = createPolkaswapAgentApi({
    api: sdk,
    getSettingsStore: () => ({
      nodeIsConnected: true,
      blockNumber: chain.height(),
      isWalletLoaded: true,
      slippageTolerance: '5',
      appConnection: { node: { address: 'wss://example.test' } },
    }),
    getWalletStore: () => ({
      address: ACCOUNT,
      source: 'polkadot-js',
      isLoggedIn: true,
      availableWallets: [],
      assets,
      accountAssetsAddressTable: Object.fromEntries(assets.map((asset) => [asset.address, asset])),
      networkFees: { Swap: FEE },
    }),
    getAssetsStore: () => ({ assetDataByAddress: (address: string) => assets.find((a) => a.address === address) }),
    getWalletProvider: async () => ({}),
    now: () => Date.now(),
    delay: async () => undefined,
  } as unknown as AgentTradingDependencies);
  const prepared = vi.spyOn(agent, 'prepareSwap');

  /** The extension. `prompt` is what the user does with the question before it is approved. */
  const wallet = {
    connect: async (): Promise<void> => undefined,
    prompt: async (): Promise<void> => undefined,
    signPayload: vi.fn(async (_payload: unknown) => {
      const signature = u8aToHex(new Uint8Array(65).fill(wallet.signPayload.mock.calls.length));
      await wallet.prompt();
      return { signature };
    }),
  };
  extension.getWallet.mockImplementation(async () => {
    await wallet.connect();
    return { getAccounts: async () => [{ address: ACCOUNT }], signer: { signPayload: wallet.signPayload } };
  });

  /** The provider. It is paid for every question and proposes to buy unless a test says otherwise. */
  const provider = {
    askedAt: [] as number[],
    think: async (): Promise<void> => undefined,
    propose: vi.fn(async () => {
      provider.askedAt.push(Date.now());
      await provider.think();
      return { proposal: { ...BUY }, usage: { ...USAGE } };
    }),
    suggest: vi.fn(async () => {
      await provider.think();
      return { strategy: clone(executionBot().strategy), usage: { ...USAGE } };
    }),
    listModels: vi.fn(async () => []),
    selectModel: vi.fn(),
    disconnect: vi.fn(),
  };

  /** Prices that the next observations show, before the usual one. */
  const nextCloses: Array<{ close: string; seen(): void }> = [];
  const market = vi.fn(async (...args: Parameters<typeof fetchBotMarketSnapshot>) => {
    if (smart) return fetchBotMarketSnapshot(...args);
    const next = nextCloses.shift();
    next?.seen();
    return { timestamp: Date.now(), close: next?.close ?? '0.5', feeClose: '1', guardedImpactPercent: '1' };
  }) as typeof fetchBotMarketSnapshot;
  const denominator = smart?.smartDenominator ?? '1';
  const network = {
    market,
    history: (async () => ({
      candles: smartCandles(Date.now()),
      missing: 0,
      denominationVerified: true,
      identity: { genesisHash: NETWORK, denominator },
    })) as BotLiveDependencies['history'],
    identity: (async () => ({
      key: 'test',
      genesisHash: NETWORK,
      currentDenominator: denominator,
      finalizedAt: Date.now(),
      assertCurrent: () => undefined,
    })) as BotLiveDependencies['identity'],
  };
  const live = createBotLiveExecutor(database.seenBy(storage, 'executor'), agent, network);
  const locks = createLocks();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks.manager });
  const controller = createBotTradingController({
    agent,
    storage: database.seenBy(storage, 'scheduler'),
    live,
    ...network,
    ai: () => provider,
    now: () => Date.now(),
    isExternal: () => true,
    lockRun: acquireRunLock,
    ...(options.blocks === false ? {} : { subscribeBlocks: async (listener) => chain.subscribe(listener) }),
  });
  dispose.push(() => controller.dispose());
  /** One second goes by, with the block that is due, and everything that it sets off. */
  const step = async () => {
    await vi.advanceTimersByTimeAsync(SECOND);
    await settled();
    if (Date.now() % BLOCK_MS) return;
    chain.mine();
    await settled();
  };
  const pass = async (ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end;) await step();
  };
  /** Let time go by until something is seen, for at most `limit`. */
  const until = async (seen: () => boolean, limit = 2 * MINUTE) => {
    for (const end = Date.now() + limit; !seen();) {
      if (Date.now() >= end) throw new Error(`not seen: ${seen.toString()}`);
      await step();
    }
  };
  return {
    chain,
    controller,
    database,
    /** The lease of the test account: whether it is held, and how often it was taken and released since `start`. */
    lease: () => {
      const count = (what: string) => locks.log.filter((item) => item.startsWith(`${what} polkaswap-bot:`)).length;
      const held = [...locks.held].some((item) => item.startsWith('polkaswap-bot:'));
      return { held, taken: count('take'), released: count('release') };
    },
    nextCloses,
    other: database.seenBy(database.tab(), 'other tab'),
    pass,
    prepared,
    provider,
    smartQuote,
    until,
    wallet,
    /** The errors that the bot's log shows. */
    faults: (id: string) =>
      (database.bot(id)?.activity ?? []).filter((item) => item.kind === 'error').map((item) => item.message),
    /** Nothing is left of a bot that another tab deleted, and nothing was traded for it. */
    expectGone: (id: string) => {
      expect(database.bot(id)).toBeUndefined();
      expect(database.orders()).toEqual([]);
      expect(controller.bots.value).toEqual([]);
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(controller.error.value).toBe('bots.errors.config');
      expect(wallet.signPayload).not.toHaveBeenCalled();
      expect(chain.sent).toEqual([]);
      expect([...locks.held]).toEqual([]);
    },
    /** Review, save and start the Smart bot as its launch page does. */
    startSmart: async (): Promise<string> => {
      const { smartDenominator, extendedSession: _extended, research, ...reviewed } = clone(smart!);
      await controller.initialize();
      const draft = await controller.prepareLiveBot(
        { ...reviewed, mode: 'paper', network: 'paper', account: 'paper' },
        research!,
        { genesisHash: NETWORK, denominator: smartDenominator! },
        { sessionDurationMs: reviewed.policy.sessionDurationMs }
      );
      const id = await controller.saveLiveBot(draft);
      await controller.startBot(id, { expectedConnection: controller.readConnectionIdentity() });
      expect(controller.sessionActiveIds.value).toEqual([id]);
      return id;
    },
    start: async (...ids: string[]) => {
      await controller.initialize();
      for (const id of ids) {
        if (database.bot(id)!.strategy.kind === 'ai') await controller.connectProvider(id, {} as never);
        await controller.startBot(id);
      }
      expect(controller.sessionActiveIds.value).toEqual(ids);
      expect(controller.error.value).toBe('');
      // Each start also looks for open orders first, with a lease of its own.
      locks.log.length = 0;
    },
  };
}

beforeAll(async () => {
  await cryptoWaitReady();
  const { digest } = globalThis.crypto.subtle;
  vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async (...args) => {
    digests++;
    try {
      return await digest.apply(globalThis.crypto.subtle, args);
    } finally {
      digests--;
    }
  });
});
afterAll(() => vi.restoreAllMocks());
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(async () => {
  for (const end of dispose) end();
  dispose = [];
  await settled();
  Reflect.deleteProperty(navigator, 'locks');
  for (const key of Object.keys(sdk)) delete sdk[key];
  vi.useRealTimers();
});

describe('1. a paid answer, then a failed read as the executor begins to prepare the order', () => {
  /** An AI bot that got its first answer, after which this many reads of the executor fail. */
  async function answered(failures: number) {
    const h = setup([liveBot('a', AI)]);
    await h.start('a');
    h.provider.think = async () => {
      h.provider.think = async () => undefined;
      h.database.fail('executor', 'listBots', failures);
    };
    await h.until(() => h.provider.askedAt.length === 1);
    await h.pass(30 * SECOND);
    expect(h.database.aborted).toEqual(Array(failures).fill('executor listBots'));
    // Whatever became of the order: one question, paid and counted once, at the time of its evaluation.
    expect(h.provider.propose).toHaveBeenCalledTimes(1);
    expect(h.database.stored.filter((write) => write === 'scheduler addUsage')).toHaveLength(1);
    expect(h.database.bot('a')!.apiUsage).toEqual(USAGE);
    expect(h.database.bot('a')!.state.lastEvaluatedAt).toBe(h.provider.askedAt[0]);
    return h;
  }

  it('reads once more and places the one order that the answer asked for', async () => {
    const h = await answered(1);
    expect(h.wallet.signPayload).toHaveBeenCalledTimes(1);
    expect(h.chain.sent).toHaveLength(1);
    expect(h.database.orders()).toMatchObject([{ status: 'confirmed', inputCodec: ONE, actualFeeCodec: FEE }]);
    expect(h.database.bot('a')).toMatchObject({ status: 'running', portfolio: { trades: 1, feesPaidCodec: FEE } });
    expect(h.faults('a')).toEqual([]);
    expect(h.controller.sessionActiveIds.value).toEqual(['a']);
    expect(h.controller.error.value).toBe('');
  });

  it('flags the bot when the second read fails too, and places nothing', async () => {
    const h = await answered(2);
    expect(h.database.orders()).toEqual([]);
    expect(h.wallet.signPayload).not.toHaveBeenCalled();
    expect(h.chain.sent).toEqual([]);
    expect(h.database.bot('a')).toMatchObject({ status: 'attention', portfolio: { trades: 0, feesPaidCodec: '0' } });
    expect(h.faults('a')).toEqual(['bots.errors.storage']);
    expect(h.controller.sessionActiveIds.value).toEqual([]);
    expect(h.controller.error.value).toBe('bots.errors.storage');
    expect(h.lease()).toEqual({ held: false, taken: 0, released: 1 });
  });
});

describe('2. a Smart order that is declined after signing, with one failed release', () => {
  it('releases the order at the second try and leaves the bot running', async () => {
    const h = setup([], { smart: smartExecutionBot(START) });
    const id = await h.startSmart();
    const before = clone(h.database.bot(id)!.portfolio);
    h.wallet.prompt = async () => {
      // While the wallet asks, the pool gets worse: the fresh minimum is below the signed one.
      h.smartQuote.buyOutput = '1.59';
      h.database.fail('executor', 'settle');
    };
    await h.until(() => h.database.orders().length === 1 && !pendingOrder(h.database.orders()[0]));
    const after = () => {
      expect(h.database.aborted).toEqual(['executor settle']);
      expect(h.wallet.signPayload).toHaveBeenCalledTimes(1);
      expect(h.chain.sent).toEqual([]);
      expect(h.database.orders()).toHaveLength(1);
      expect(h.database.orders()[0]).toMatchObject({
        botId: id,
        status: 'failed',
        unbroadcast: true,
        outputCodec: '0',
        actualFeeCodec: '0',
      });
      expect(h.database.bot(id)).toMatchObject({ status: 'running', portfolio: before });
      expect(messages(h.database.bot(id)).filter((item) => item === 'bots.events.quoteSkipped')).toHaveLength(1);
      expect(h.faults(id)).toEqual([]);
      expect(h.controller.sessionActiveIds.value).toEqual([id]);
      expect(h.controller.error.value).toBe('');
      expect(h.prepared).toHaveBeenCalledTimes(1);
    };
    after();
    // The price is good again. The close was used up all the same, and the next one is an hour away.
    h.smartQuote.buyOutput = '1.6';
    await h.pass(5 * MINUTE);
    after();
  });
});

describe('3. Pause after an order was marked as sent, with a reservation that cannot be released', () => {
  it('sends nothing, keeps the reservation and the pause of the user, and tells the reason once', async () => {
    const h = setup([liveBot('a')]);
    await h.start('a');
    const mark = gate();
    h.database.holdAfter('executor', 'markSubmitted', () => mark.opened);
    await h.until(() => h.database.orders()[0]?.status === 'submitted');
    await h.controller.pauseBot('a');
    expect(pausedByUser(h.database.bot('a')!)).toBe(true);
    h.database.fail('executor', 'cancelUnbroadcastSubmitted', 2);
    h.database.fail('executor', 'flagBot');
    mark.open();
    await settled();
    const after = () => {
      expect(h.database.aborted).toEqual([
        'executor cancelUnbroadcastSubmitted',
        'executor cancelUnbroadcastSubmitted',
        'executor flagBot',
      ]);
      expect(h.wallet.signPayload).toHaveBeenCalledTimes(1);
      expect(h.chain.sent).toEqual([]);
      expect(h.database.orders()).toHaveLength(1);
      expect(h.database.orders()[0]).toMatchObject({ status: 'submitted' });
      expect(h.database.orders()[0].unbroadcast).toBeUndefined();
      const bot = h.database.bot('a')!;
      expect(bot).toMatchObject({ status: 'paused', portfolio: { trades: 0, feesPaidCodec: '0' } });
      expect(pausedByUser(bot)).toBe(true);
      expect(messages(bot).filter((item) => item === 'bots.events.paused')).toHaveLength(1);
      expect(h.faults('a')).toEqual(['bots.errors.pending']);
      expect(h.controller.error.value).toBe('bots.errors.pending');
      expect(h.controller.sessionActiveIds.value).toEqual([]);
    };
    after();
    for (let round = 0; round < 4; round++) {
      await h.pass(30 * SECOND);
      expect(await h.controller.continueRuns()).toEqual([]);
      after();
    }
    // Once the signature is too old for any block, the user can continue. The scan of the chain proves it.
    await h.pass(7 * MINUTE);
    await h.controller.startBot('a', { continueRun: true });
    expect(h.database.orders()).toMatchObject([{ status: 'failed', outputCodec: '0', actualFeeCodec: '0' }]);
    expect(h.database.orders()[0].expired).toBeDefined();
    expect(h.database.bot('a')).toMatchObject({ status: 'running', portfolio: { trades: 0, feesPaidCodec: '0' } });
    expect(h.controller.sessionActiveIds.value).toEqual(['a']);
    expect(h.chain.sent).toEqual([]);
  });
});

describe('4. a receipt that cannot be booked, then an unreadable ledger', () => {
  it.each([
    ['block ticks', true],
    ['timer ticks', false],
  ])('books the purchase at the next check and buys again one interval later, with %s', async (_name, blocks) => {
    const interval = 10 * MINUTE;
    /** What is stored and shown between the tick that failed and the next one. */
    let between: unknown;
    const h = setup([liveBot('a', { intervalMs: interval })], { blocks });
    await h.start('a');
    h.wallet.prompt = async () => {
      h.wallet.prompt = async () => undefined;
      // From here to the end of `execute` the scheduler reads nothing. Its first read after that fails, and the
      // tick ends with a read of the bots: a queued block begins the next tick right behind it.
      h.database.fail('executor', 'settle');
      h.database.fail('scheduler', 'listOrders');
      h.database.holdAfter('scheduler', 'listBots', async () => {
        between = {
          aborted: [...h.database.aborted],
          orders: clone(h.database.orders()),
          bot: clone(h.database.bot('a')!),
          sessions: [...h.controller.sessionActiveIds.value],
          error: h.controller.error.value,
        };
      });
    };
    await h.until(() => h.database.orders().length === 1 && !pendingOrder(h.database.orders()[0]));
    expect(between).toMatchObject({
      aborted: ['executor settle', 'scheduler listOrders'],
      orders: [{ status: 'submitted' }],
      bot: { status: 'running', portfolio: { trades: 0, feesPaidCodec: '0' } },
      sessions: ['a'],
      error: '',
    });
    expect(h.faults('a')).toEqual([]);

    expect(h.wallet.signPayload).toHaveBeenCalledTimes(1);
    expect(h.database.stored.filter((write) => write === 'executor settle')).toHaveLength(1);
    expect(h.database.orders()).toMatchObject([{ status: 'confirmed', outputCodec: TWO, actualFeeCodec: FEE }]);
    const booked = h.database.bot('a')!;
    expect(booked.portfolio).toMatchObject({
      trades: 1,
      feesPaidCodec: FEE,
      holdings: { '0xin': toCodec('9', 18), '0xout': TWO, [XOR.address]: toCodec('0.9', 18) },
    });
    const filledAt = booked.state.lastTradeAt;
    expect(filledAt).toBe(Date.now());

    await h.until(() => h.database.orders().length === 2, interval + 2 * MINUTE);
    const waited = h.database.orders()[1].createdAt - filledAt;
    expect(waited).toBeGreaterThanOrEqual(interval);
    // A bot is evaluated once a minute, so the purchase can come up to one minute after it is due.
    expect(waited).toBeLessThanOrEqual(interval + MINUTE);
    await h.pass(30 * SECOND);
    expect(h.chain.sent).toHaveLength(2);
    expect(h.database.bot('a')!.portfolio).toMatchObject({ trades: 2, feesPaidCodec: toCodec('0.2', 18) });
    expect(h.faults('a')).toEqual([]);
    expect(h.controller.error.value).toBe('');
  });
});

describe('5. a rejected receipt whose flag cannot be stored at first', () => {
  it.each([
    ["in the turn of the order's own bot", ['a', 'b']],
    ['in the turn of the other bot', ['b', 'a']],
  ])('flags only the owner, when the check runs %s', async (_name, order) => {
    // The other bot bought just before the start, so its next purchase is due while the account is blocked.
    const other = liveBot('b', {}, { state: { lastEvaluatedAt: 0, lastTradeAt: START } });
    const h = setup([liveBot('a'), other]);
    await h.start(...order);
    h.chain.accepting = false;
    await h.until(() => h.chain.sent.length === 1);
    await h.pass(BOT_FINALITY_WAIT_MS + 30 * SECOND);
    expect(h.database.orders()).toMatchObject([{ botId: 'a', status: 'submitted' }]);
    expect(h.controller.sessionActiveIds.value).toEqual(order);
    h.database.fail('scheduler', 'flagBot');
    h.database.fail('scheduler', 'saveBot');
    h.chain.contradiction = '999';
    h.chain.accepting = true;
    // The scheduler tries again in the same tick, when it comes to the owner.
    await h.until(() => h.database.aborted.length === 2);
    const after = () => {
      expect(h.database.aborted).toEqual(['scheduler flagBot', 'scheduler saveBot']);
      expect(h.database.orders()).toHaveLength(1);
      expect(h.database.orders()[0]).toMatchObject({ botId: 'a', status: 'submitted' });
      expect(h.database.bot('a')).toMatchObject({ status: 'attention', portfolio: { trades: 0, feesPaidCodec: '0' } });
      expect(h.faults('a')).toEqual(['bots.errors.receipt']);
      expect(h.database.bot('b')).toMatchObject({ status: 'running', portfolio: { trades: 0, feesPaidCodec: '0' } });
      expect(h.faults('b')).toEqual([]);
      expect(h.controller.sessionActiveIds.value).toEqual(['b']);
      expect(h.controller.error.value).toBe('bots.errors.receipt');
      expect(h.wallet.signPayload).toHaveBeenCalledTimes(1);
      expect(h.chain.sent).toHaveLength(1);
    };
    after();
    // The chain is checked again every 30 seconds, with the same answer.
    await h.pass(3 * MINUTE);
    after();
  });
});

describe("6. an AI bot's purchase that settles late, on a tick without a block number", () => {
  it('asks the provider again only one interval after the fill', async () => {
    const h = setup([liveBot('a', AI)], { blocks: false });
    await h.start('a');
    h.chain.accepting = false;
    await h.until(() => h.chain.sent.length === 1);
    await h.pass(BOT_FINALITY_WAIT_MS + 10 * SECOND);
    expect(h.database.orders()).toMatchObject([{ status: 'submitted' }]);
    h.chain.accepting = true;
    await h.until(() => h.database.bot('a')!.portfolio.trades === 1);
    const filledAt = h.database.bot('a')!.state.lastTradeAt;
    expect(filledAt).toBe(Date.now());
    expect(filledAt - h.provider.askedAt[0]).toBeGreaterThan(MINUTE);
    // The next evaluation has been due for a while. The purchase it would add is not.
    await h.pass(MINUTE - SECOND);
    expect(h.provider.askedAt).toHaveLength(1);
    expect(h.wallet.signPayload).toHaveBeenCalledTimes(1);
    expect(h.database.orders()).toHaveLength(1);
    await h.until(() => h.database.orders().length === 2);
    expect(h.provider.askedAt).toEqual([h.provider.askedAt[0], filledAt + MINUTE]);
    expect(h.database.orders()[1].createdAt).toBe(filledAt + MINUTE);
    expect(h.controller.error.value).toBe('');
  });
});

describe('7. two bots of one account: the first run ends while the second is being authorized', () => {
  /** The session of A has ended while the wallet has not yet answered the start of B. */
  async function expired(answer: () => void) {
    const first = liveBot('a', QUIET);
    first.policy.sessionDurationMs = 2 * MINUTE;
    const h = setup([first, liveBot('b', QUIET)]);
    await h.start('a');
    expect(h.lease()).toEqual({ held: true, taken: 0, released: 0 });
    const wallet = gate();
    h.wallet.connect = async () => {
      await wallet.opened;
      answer();
    };
    const start = h.controller.startBot('b').then(
      () => 'started',
      (failure: Error) => failure.message
    );
    await h.pass(3 * MINUTE);
    expect(Date.now()).toBeGreaterThan(h.database.bot('a')!.sessionExpiresAt);
    expect(h.lease()).toEqual({ held: true, taken: 0, released: 0 });
    wallet.open();
    return { ...h, started: await start };
  }

  it('keeps the account for the second bot until that one ends', async () => {
    const h = await expired(() => undefined);
    expect(h.started).toBe('started');
    await h.pass(MINUTE);
    expect(h.controller.sessionActiveIds.value).toEqual(['b']);
    expect(h.database.bot('a')!.status).toBe('paused');
    expect(h.database.bot('b')!.status).toBe('running');
    expect(h.lease()).toEqual({ held: true, taken: 0, released: 0 });
    await h.controller.pauseBot('b');
    await h.pass(10 * SECOND);
    expect(h.lease()).toEqual({ held: false, taken: 0, released: 1 });
  });

  it('gives the account back when the wallet refuses the second bot', async () => {
    const h = await expired(() => {
      throw new Error('Rejected by user');
    });
    expect(h.started).toBe('bots.errors.operation');
    await h.pass(10 * SECOND);
    expect(h.controller.sessionActiveIds.value).toEqual([]);
    expect(h.database.bot('b')!.status).toBe('idle');
    expect(h.lease()).toEqual({ held: false, taken: 0, released: 1 });
  });
});

describe('8. a deleted bot is not brought back', () => {
  const kinds = [
    ['paper', paperBot],
    ['live', liveBot],
  ] as const;

  it.each(kinds)('by a strategy suggestion that arrives late, for a %s bot', async (_name, create) => {
    const h = setup([create('a', QUIET)]);
    await h.controller.initialize();
    await h.controller.connectProvider('a', {} as never);
    await h.start('a');
    const thought = gate();
    h.provider.think = () => thought.opened;
    const suggestion = h.controller.suggestStrategy('a').then(
      () => 'suggested',
      (failure: Error) => failure.message
    );
    await settled();
    expect(h.provider.suggest).toHaveBeenCalledTimes(1);
    await h.other.stopBot('a');
    await h.other.deleteBot('a');
    thought.open();
    const answer = await suggestion;
    await h.pass(2 * MINUTE);
    h.expectGone('a');
    expect(answer).toBe('bots.errors.config');
  });

  it.each(kinds)('by an evaluation whose answer arrives late, for a %s bot', async (_name, create) => {
    const h = setup([create('a', AI)]);
    await h.start('a');
    const thought = gate();
    h.provider.think = () => thought.opened;
    await h.until(() => h.provider.askedAt.length === 1);
    await h.other.stopBot('a');
    await h.other.deleteBot('a');
    thought.open();
    await settled();
    h.expectGone('a');
    await h.pass(2 * MINUTE);
    h.expectGone('a');
    expect(h.provider.propose).toHaveBeenCalledTimes(1);
  });
});

describe('9. a goal limit that is seen once', () => {
  /** A bot that holds what it bought. The price halves for one observation, after which this many reads fail. */
  async function crossed(failures: number) {
    const goal = {
      title: 'Grow',
      targetReturnPercent: '50',
      maxLossPercent: '5',
      durationMs: 24 * HOUR,
      lossMetric: 'drawdown' as const,
    };
    const h = setup([liveBot('a', { amount: '5' }, { goal })]);
    await h.start('a');
    await h.until(() => h.database.bot('a')!.portfolio.trades === 1);
    expect(h.database.bot('a')).toMatchObject({ status: 'running', goalState: { outcome: 'active' } });
    h.nextCloses.push({ close: '0.25', seen: () => h.database.fail('scheduler', 'listBots', failures) });
    await h.until(() => !h.nextCloses.length);
    expect(h.database.aborted).toEqual(Array(failures).fill('scheduler listBots'));
    return h;
  }

  it('ends the goal when the ledger answers the second time', async () => {
    const h = await crossed(1);
    const after = () => {
      const bot = h.database.bot('a')!;
      expect(bot).toMatchObject({ status: 'paused', goalState: { outcome: 'loss' }, portfolio: { trades: 1 } });
      expect(messages(bot).filter((item) => item === 'bots.goals.events.loss')).toHaveLength(1);
      expect(h.controller.sessionActiveIds.value).toEqual([]);
      expect(h.wallet.signPayload).toHaveBeenCalledTimes(1);
      expect(h.chain.sent).toHaveLength(1);
      expect(h.lease()).toEqual({ held: false, taken: 0, released: 1 });
    };
    after();
    await h.pass(5 * MINUTE);
    expect(await h.controller.continueRuns()).toEqual([]);
    after();
  });

  it('stops trading with a reason when the ledger does not answer, and stores the end at the next check', async () => {
    const h = await crossed(2);
    const after = (status: string, outcome: string) => {
      expect(h.database.bot('a')).toMatchObject({ status, goalState: { outcome }, portfolio: { trades: 1 } });
      expect(h.faults('a')).toEqual(['bots.errors.storage']);
      expect(h.controller.error.value).toBe('bots.errors.storage');
      expect(h.controller.sessionActiveIds.value).toEqual([]);
      expect(h.wallet.signPayload).toHaveBeenCalledTimes(1);
      expect(h.chain.sent).toHaveLength(1);
    };
    after('attention', 'active');
    await h.pass(5 * MINUTE);
    expect(await h.controller.continueRuns()).toEqual([]);
    after('paused', 'loss');
    await expect(h.controller.startBot('a', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
    expect(h.chain.sent).toHaveLength(1);
  });
});

describe('three more seams between the parts', () => {
  it('books an order that the node refused and included all the same, when the user continues the bot', async () => {
    const interval = 10 * MINUTE;
    const h = setup([liveBot('a', { intervalMs: interval })]);
    await h.start('a');
    h.chain.refusal = new Error('1006: Abnormal Closure');
    await h.until(() => h.chain.sent.length === 1);
    expect(h.database.orders()).toMatchObject([{ status: 'submitted' }]);
    expect(h.database.bot('a')!.status).toBe('attention');
    expect(h.faults('a')).toEqual(['bots.errors.pending']);
    expect(h.controller.error.value).toBe('bots.errors.pending');
    expect(h.controller.sessionActiveIds.value).toEqual([]);
    await h.pass(MINUTE);
    // Nobody looks at the order while the bot rests, and nothing continues it.
    expect(await h.controller.continueRuns()).toEqual([]);
    expect(h.database.orders()).toMatchObject([{ status: 'submitted' }]);

    const foundAt = Date.now();
    await h.controller.startBot('a', { continueRun: true });
    expect(h.database.orders()).toMatchObject([{ status: 'confirmed', outputCodec: TWO, actualFeeCodec: FEE }]);
    const bot = h.database.bot('a')!;
    expect(bot).toMatchObject({ status: 'running', portfolio: { trades: 1, feesPaidCodec: FEE } });
    expect(bot.portfolio.holdings['0xout']).toBe(TWO);
    // The purchase counts for the pace of the bot, although it was found only now.
    await h.until(() => h.database.orders().length === 2, interval + 2 * MINUTE);
    expect(h.database.orders()[1].createdAt - foundAt).toBeGreaterThanOrEqual(interval);
    expect(h.wallet.signPayload).toHaveBeenCalledTimes(2);
    expect(h.controller.error.value).toBe('');
  });

  it('books a purchase that settles after Pause, and the bot stays paused', async () => {
    const h = setup([liveBot('a')]);
    await h.start('a');
    h.chain.accepting = false;
    await h.until(() => h.chain.sent.length === 1);
    await h.pass(10 * SECOND);
    await h.controller.pauseBot('a');
    h.chain.accepting = true;
    await h.until(() => !pendingOrder(h.database.orders()[0]));
    const after = () => {
      expect(h.database.orders()).toMatchObject([{ status: 'confirmed', outputCodec: TWO, actualFeeCodec: FEE }]);
      const bot = h.database.bot('a')!;
      expect(bot).toMatchObject({ status: 'paused', portfolio: { trades: 1, feesPaidCodec: FEE } });
      expect(pausedByUser(bot)).toBe(true);
      expect(h.faults('a')).toEqual([]);
      expect(h.controller.error.value).toBe('');
      expect(h.controller.sessionActiveIds.value).toEqual([]);
      expect(h.wallet.signPayload).toHaveBeenCalledTimes(1);
      expect(h.lease()).toEqual({ held: false, taken: 0, released: 1 });
    };
    after();
    await h.pass(2 * MINUTE);
    expect(await h.controller.continueRuns()).toEqual([]);
    after();
  });

  it('does not send an order whose wallet question outlasted a sleep, and goes on afterwards', async () => {
    const h = setup([liveBot('a')]);
    await h.start('a');
    const question = gate();
    h.wallet.prompt = () => question.opened;
    await h.until(() => h.wallet.signPayload.mock.calls.length === 1);
    // The computer sleeps: ten minutes pass and no timer runs.
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    question.open();
    await settled();
    expect(h.chain.sent).toEqual([]);
    expect(h.database.orders()).toMatchObject([{ status: 'failed', unbroadcast: true, actualFeeCodec: '0' }]);
    const bot = h.database.bot('a')!;
    expect(bot).toMatchObject({ status: 'paused', portfolio: { trades: 0, feesPaidCodec: '0' } });
    expect(pausedByUser(bot)).toBe(false);
    expect(h.faults('a')).toEqual([]);
    expect(h.controller.error.value).toBe('');
    expect(h.controller.sessionActiveIds.value).toEqual([]);

    h.wallet.prompt = async () => undefined;
    await h.pass(10 * SECOND);
    expect(await h.controller.continueRuns()).toEqual(['a']);
    await h.until(() => h.database.bot('a')!.portfolio.trades === 1);
    expect(h.wallet.signPayload).toHaveBeenCalledTimes(2);
    expect(h.chain.sent).toHaveLength(1);
    expect(h.controller.error.value).toBe('');
  });
});

describe('10. the Autopilot review of a bot that has run before', () => {
  const TEN = toCodec('10', 18);
  const TWENTY = toCodec('20', 18);
  const GOAL = {
    title: 'Grow',
    targetReturnPercent: '50',
    maxLossPercent: '15',
    durationMs: 24 * HOUR,
    lossMetric: 'drawdown' as const,
  };
  type Rested = Awaited<ReturnType<typeof rested>>;
  /** The two figures of the review that bound one order. */
  const figures = (bot: BotDefinition | null) => bot && [bot.strategy.amount, bot.policy.maxTradeCodec['0xin']];

  /** A bot that bought for one IN, or not yet, and rests now as `end` leaves it. The real Autopilot looks at it. */
  async function rested(end: 'stopBot' | 'pauseBot' = 'stopBot', bought = true) {
    const h = setup([liveBot('a', {}, { goal: { ...GOAL } })]);
    await h.start('a');
    if (bought) await h.until(() => h.database.bot('a')!.portfolio.trades === 1);
    await h.controller[end]('a');
    let autopilot!: ReturnType<typeof useAutopilot>;
    const view = mount(
      defineComponent({
        setup() {
          autopilot = useAutopilot({
            trading: h.controller,
            loadHistory: vi.fn(),
            loadFees: vi.fn(),
            validationExposureStore: {
              read: async () => null,
              reserve: async () => undefined,
              saveDiagnostics: async () => undefined,
            },
          });
          return () => node('div');
        },
      })
    );
    dispose.push(() => view.unmount());
    /** What was signed, sent and allocated so far. */
    const authorized = () => [
      h.wallet.signPayload.mock.calls.length,
      h.chain.sent.length,
      h.database.stored.filter((write) => write === 'executor allocate').length,
    ];
    /** Another window saves other figures for the bot. */
    const editElsewhere = async () => {
      const edited = clone(h.database.bot('a')!);
      edited.strategy.amount = '9';
      edited.policy.maxTradeCodec['0xin'] = TWENTY;
      await h.other.saveBot(edited);
    };
    return { ...h, autopilot, authorized, editElsewhere };
  }
  const whether = [
    ['has not read its list again', false],
    ['has read its list again', true],
  ] as const;

  it.each(whether)(
    'orders what it showed at the press that started the bot, when the page %s',
    async (_name, again) => {
      const h = await rested();
      await h.autopilot.resume('a');
      await h.editElsewhere();
      if (again) await h.controller.reload();
      let shown = '';
      for (let press = 0; press < 3 && !h.controller.sessionActiveIds.value.length; press++) {
        shown = h.autopilot.reviewBot.value!.strategy.amount;
        await h.autopilot.start({ password: '' });
      }
      await h.until(() => h.database.orders().length === 2, 4 * MINUTE);
      expect(h.database.orders()[1].inputCodec).toBe(toCodec(shown, 18));
    }
  );

  it.each(whether)('refuses once and shows the new figures, when the page %s', async (_name, again) => {
    const h = await rested();
    await h.autopilot.resume('a');
    expect(figures(h.autopilot.reviewBot.value)).toEqual(['1', TEN]);
    await h.editElsewhere();
    if (again) await h.controller.reload();
    // The list may have the new figures by now. The review keeps its own until the user has pressed.
    expect(figures(h.controller.bots.value[0])).toEqual(again ? ['9', TWENTY] : ['1', TEN]);
    expect(figures(h.autopilot.reviewBot.value)).toEqual(['1', TEN]);

    const stored = clone(h.database.bot('a')!);
    const before = h.authorized();
    await h.autopilot.start({ password: '' });
    expect(h.controller.sessionActiveIds.value).toEqual([]);
    expect(h.authorized()).toEqual(before);
    expect(h.database.bot('a')).toEqual(stored);
    expect(h.autopilot.error.value).toBe('bots.errors.session');
    expect(h.autopilot.stage.value).toBe('review');
    expect(figures(h.autopilot.reviewBot.value)).toEqual(['9', TWENTY]);

    await h.autopilot.start({ password: '' });
    expect(h.autopilot.error.value).toBe('');
    expect(h.autopilot.stage.value).toBe('running');
    expect(h.controller.sessionActiveIds.value).toEqual(['a']);
  });

  it('shows the new figures too when the edit comes while the wallet is asked', async () => {
    const h = await rested();
    await h.autopilot.resume('a');
    const wallet = gate();
    h.wallet.connect = () => wallet.opened;
    const press = h.autopilot.start({ password: '' });
    await h.pass(5 * SECOND);
    await h.editElsewhere();
    const before = h.authorized();
    wallet.open();
    await press;
    expect(h.autopilot.error.value).toBe('bots.errors.session');
    expect(h.controller.sessionActiveIds.value).toEqual([]);
    expect(h.authorized()).toEqual(before);
    expect(h.autopilot.stage.value).toBe('review');
    expect(figures(h.autopilot.reviewBot.value)).toEqual(['9', TWENTY]);
  });

  describe('starts at the first press', () => {
    const starts = async (h: Rested) => {
      await h.autopilot.start({ password: '' });
      expect(h.autopilot.error.value).toBe('');
      expect(h.autopilot.stage.value).toBe('running');
      expect(h.controller.sessionActiveIds.value).toEqual(['a']);
    };

    it('right after a pause', async () => {
      const h = await rested('pauseBot');
      await h.autopilot.resume('a');
      await starts(h);
    });

    it('after the page read its list again and nothing had changed', async () => {
      const h = await rested();
      await h.autopilot.resume('a');
      const [listed] = h.controller.bots.value;
      await h.controller.reload();
      expect(h.controller.bots.value[0]).not.toBe(listed);
      await starts(h);
    });

    it('after a purchase of the paused bot has settled, with another log and other holdings', async () => {
      const h = await rested('pauseBot');
      await h.controller.startBot('a', { continueRun: true });
      h.chain.accepting = false;
      await h.until(() => h.chain.sent.length === 2);
      await h.pass(10 * SECOND);
      await h.controller.pauseBot('a');
      await h.autopilot.resume('a');
      const shown = clone(h.autopilot.reviewBot.value!);
      h.chain.accepting = true;
      await h.until(() => h.database.bot('a')!.portfolio.trades === 2);
      await h.controller.reload();
      const [listed] = h.controller.bots.value;
      expect(listed.portfolio.holdings).not.toEqual(shown.portfolio.holdings);
      expect(listed.activity.length).toBeGreaterThan(shown.activity.length);
      await starts(h);
    });

    it.each(whether)('after a run in another window, when the page %s', async (_name, again) => {
      const h = await rested();
      await h.autopilot.resume('a');
      const bot = clone(h.database.bot('a')!);
      const assets = ['0xin', '0xout', XOR.address];
      const balances = Object.fromEntries(assets.map((asset) => [asset, h.chain.balance(asset)]));
      await h.other.allocate({ ...bot, status: 'running', sessionExpiresAt: Date.now() + HOUR }, balances, bot);
      // The price rises there, and with it the highest value of the goal, from which its loss is counted.
      const higher = evaluateBotGoal(bot, Date.now(), { timestamp: Date.now(), close: '0.7', feeClose: '1' })!;
      expect(higher.peakValue).not.toBe(bot.goalState!.peakValue);
      expect(await h.other.saveGoalProgress('a', bot.goal!, higher)).toBe(true);
      await h.other.addUsage!('a', { ...USAGE });
      await h.other.pauseBot!('a', 'user');
      if (again) await h.controller.reload();
      await starts(h);
    });
  });

  it('knows the goal that its own first press opened, although that press failed', async () => {
    const h = await rested();
    await h.controller.resetGoal('a');
    await h.autopilot.resume('a');
    expect(h.autopilot.reviewBot.value!.goalState).toBeUndefined();
    const hide = (hidden: boolean) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    h.database.holdAfter('executor', 'allocate', async () => hide(true));
    await h.autopilot.start({ password: '' });
    expect(h.autopilot.error.value).toBe('bots.errors.session');
    expect(h.controller.sessionActiveIds.value).toEqual([]);
    expect(h.autopilot.reviewBot.value!.goalState).toBeDefined();
    hide(false);
    await h.pass(2 * SECOND);
    await h.autopilot.start({ password: '' });
    expect(h.autopilot.error.value).toBe('');
    expect(h.controller.sessionActiveIds.value).toEqual(['a']);
  });

  describe('closes at the press when the bot cannot be started from it any more', () => {
    type Change = (h: Rested) => Promise<unknown>;
    /** What another window did, whether the bot had bought by then, the stage after the press, and its error. */
    const cases: Array<[string, Change, boolean, string, string]> = [
      ['deleted the bot', (h) => h.other.deleteBot('a'), true, 'welcome', 'bots.errors.session'],
      [
        'made it trade with virtual money',
        (h) => {
          const { goalState: _goalState, ...bot } = clone(h.database.bot('a')!);
          return h.other.saveBot({ ...bot, mode: 'paper', status: 'idle' });
        },
        false,
        'running',
        'bots.errors.session',
      ],
      [
        'stored the end of its goal',
        async (h) => {
          const bot = clone(h.database.bot('a')!);
          const lost = evaluateBotGoal(bot, Date.now(), { timestamp: Date.now(), close: '0.01', feeClose: '0.01' })!;
          expect(lost.outcome).toBe('loss');
          expect(await h.other.saveGoalProgress('a', bot.goal!, lost)).toBe(true);
        },
        true,
        'running',
        'bots.errors.goalComplete',
      ],
    ];
    describe.each(whether)('when the page %s', (_page, again) => {
      it.each(cases)('since another window %s', async (_name, change, bought, stage, error) => {
        const h = await rested('stopBot', bought);
        await h.autopilot.resume('a');
        await change(h);
        if (again) await h.controller.reload();
        const stored = clone(h.database.bot('a') ?? null);
        const before = h.authorized();
        await h.autopilot.start({ password: '' });
        await settled();
        // The scheduler has its own word for a bot that it does not find.
        expect(h.autopilot.error.value).toBe(stored || again ? error : 'bots.errors.config');
        expect(h.autopilot.reviewBot.value).toBeNull();
        expect(h.autopilot.funding.value).toBeNull();
        expect(h.autopilot.stage.value).toBe(stage);
        expect(h.autopilot.busy.value).toBe(false);
        expect(h.controller.sessionActiveIds.value).toEqual([]);
        expect(h.authorized()).toEqual(before);
        // Closing the review stops nothing: the bot may be running in the other window.
        expect(h.database.bot('a') ?? null).toEqual(stored);
      });
    });
  });
});
