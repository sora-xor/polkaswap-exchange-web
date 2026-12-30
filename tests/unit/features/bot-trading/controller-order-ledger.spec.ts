/**
 * The controller against the shipped ledger: `createBotStorage` runs its real reducers (allocation, reservation,
 * settlement, save and stop) over an in-memory database. Only the chain and the signing executor are replaced.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watch } from 'vue';
import { encodeAddress } from '@polkadot/util-crypto';
import { toCodec } from '@/features/bot-trading/amounts';
import {
  createBotTradingController,
  NO_PROGRESS_MS,
  PENDING_ATTENTION_MS,
  PENDING_RECONCILE_MS,
} from '@/features/bot-trading/controller';
import type { AgentStatus } from '@/features/agent-trading/types';
import { BotFlagged } from '@/features/bot-trading/execution-faults';
import { copyBotGoal } from '@/features/bot-trading/goals';
import { BOT_LEGACY_EXPIRY_BLOCKS } from '@/features/bot-trading/order-expiry';
import { reviewedSettings } from '@/features/bot-trading/policy';
import { botRunState, continuesOnItsOwn, manualPauseId, pausedByUser } from '@/features/bot-trading/run-continuity';
import { addUsageRecord, createBotStorage, type BotSettlement } from '@/features/bot-trading/storage';
import type { BotDefinition, BotOrder, TradeProposal } from '@/features/bot-trading/types';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { executionBot, executionOrder } from './execution-fixtures';
import { smartCandles, smartExecutionBot } from './smart-execution-fixtures';

vi.unmock('@polkadot/util-crypto');
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: { signer: null } }));
vi.mock('@/features/agent-trading', () => ({ installPolkaswapAgentApi: vi.fn() }));
vi.mock('@/features/bot-trading/live', () => ({ createBotLiveExecutor: vi.fn() }));
vi.mock('@/features/bot-trading/history', () => ({ fetchBotHistory: vi.fn() }));

const MINUTE = 60_000;
const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 15, 14, 7);
const ACCOUNT = encodeAddress(new Uint8Array(32).fill(7), 69);
const NETWORK = smartExecutionBot(START).network;
const DIGEST = 'b'.repeat(64);
const SIGNED_AT = 100;
const FEE = toCodec('0.1', 18);
type Ledger = { bots: BotDefinition[]; orders: BotOrder[] };
let controller: ReturnType<typeof createBotTradingController>;

beforeEach(() => {
  // Only the clock is simulated: the ledger stamps settlements with it, and promises must run normally.
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(() => {
  controller.dispose();
  vi.useRealTimers();
});

/** The one ledger record that the storage reads and writes, with transaction order and rollback. */
function memoryDatabase(ledger: Ledger) {
  let saved: unknown = structuredClone(ledger);
  const transaction = () => {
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
            // A transaction that only read must not store anything over a later write.
            if (written && !aborted) saved = next;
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
  return { factory: { open } as unknown as IDBFactory, read: () => saved as Ledger };
}

/** A daily purchase bot: after one fill, its cooldown is the only thing that prevents the next purchase. */
function dailyBot(id = 'bot-1', changes: Partial<BotDefinition> = {}): BotDefinition {
  const bot = executionBot();
  return {
    ...bot,
    id,
    account: ACCOUNT,
    network: NETWORK,
    status: 'idle',
    sessionExpiresAt: 0,
    strategy: { ...bot.strategy, intervalMs: DAY },
    policy: { ...bot.policy, sessionDurationMs: DAY },
    ...changes,
  };
}
/** The record of a run whose tab closed: it would continue on its own with an external wallet. */
const interrupted = (id = 'bot-1'): BotDefinition =>
  dailyBot(id, { status: 'running', sessionExpiresAt: START + 12 * 60 * MINUTE });

/** Controller, shipped storage and an executor that sends orders and settles them only when a test says so. */
function setup(bots: BotDefinition[], orders: BotOrder[] = []) {
  const db = memoryDatabase({ bots, orders });
  const storage = createBotStorage(db.factory);
  const status = {
    wallet: { connected: true, address: ACCOUNT, source: 'polkadot-js' },
    node: { connected: true, genesisHash: NETWORK },
  } as unknown as AgentStatus;
  const balances = Object.fromEntries(
    bots.flatMap((bot) => Object.keys(bot.portfolio.initial)).map((asset) => [asset, toCodec('1000', 18)])
  );
  const hash = (id: string) => `0x${Buffer.from(id).toString('hex').padStart(64, '0').slice(-64)}`;
  /** Reserve, sign and send through the ledger, as the executor does. The order stays unfinished. */
  const send = async (bot: BotDefinition, changes: Partial<BotOrder> = {}, broadcast = true) => {
    const id = `order-${db.read().orders.length + 1}`;
    await storage.reserve(
      {
        ...executionOrder(),
        id,
        intentId: id,
        botId: bot.id,
        account: bot.account,
        network: bot.network,
        inputAsset: bot.assetIn.address,
        outputAsset: bot.assetOut.address,
        createdAt: Date.now(),
        ...changes,
      },
      balances
    );
    await storage.markSigned(id, hash(id), SIGNED_AT, DIGEST);
    if (!broadcast) return id;
    await storage.markSubmitted(id);
    storage.markBroadcastAttempted?.(id);
    return id;
  };
  const inBlock = (id: string): NonNullable<BotSettlement['finalized']> => ({
    blockHash: `0x${'c'.repeat(64)}`,
    blockNumber: SIGNED_AT + 1,
    extrinsicIndex: 1,
    blockTimestamp: Date.now(),
    txHash: hash(id),
    signedEnvelopeDigest: DIGEST,
  });
  const order = (id: string) => db.read().orders.find((item) => item.id === id)!;
  const live = {
    authorize: vi.fn(async (bot: BotDefinition, _password?: string, options?: { endsAt?: number }) => {
      const reviewed = (await storage.listBots()).find((item) => item.id === bot.id);
      const sessionExpiresAt = options?.endsAt ?? Date.now() + bot.policy.sessionDurationMs;
      await storage.allocate({ ...structuredClone(bot), status: 'running', sessionExpiresAt }, balances, reviewed);
    }),
    execute: vi.fn(
      async (bot: BotDefinition, _proposal: TradeProposal, _watch?: { withdrawn(): boolean }) => void (await send(bot))
    ),
    reconcile: vi.fn(async (_bot: BotDefinition) => undefined as void),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  const deps = {
    agent: { status: () => status, ready: async () => status, assets: async () => [], planSwap: vi.fn() },
    storage,
    live,
    market: vi.fn(async () => ({ timestamp: Date.now(), close: '2', feeClose: '1', guardedImpactPercent: '1' })),
    history: vi.fn(async (bot: BotDefinition) => ({
      candles: smartCandles(Date.now()),
      missing: 0,
      denominationVerified: true,
      identity: { genesisHash: bot.network, denominator: bot.smartDenominator! },
    })),
    identity: vi.fn(async () => ({
      key: 'unit-test',
      genesisHash: NETWORK,
      currentDenominator: smartExecutionBot(START).smartDenominator!,
      assertCurrent: () => undefined,
    })),
    now: () => Date.now(),
    isExternal: () => true,
  };
  const create = () => createBotTradingController(deps as unknown as Parameters<typeof createBotTradingController>[0]);
  controller = create();
  /** The ledger's own methods, for a writer that a test's spy must not see. */
  const ledger = { ...storage };
  const h = {
    deps,
    ledger,
    storage,
    live,
    market: deps.market,
    send,
    order,
    bot: (id = 'bot-1') => db.read().bots.find((item) => item.id === id)!,
    /** The records as stored. A change made here is one that nothing can come between. */
    records: () => db.read(),
    /** What the run list and automatic continuation see, with no session in any tab. */
    context: () => ({
      now: Date.now(),
      active: new Set<string>(),
      elsewhere: new Set<string>(),
      wallet: { connected: true, address: ACCOUNT, external: true },
    }),
    fill: (id: string, outputCodec = order(id).minOutputCodec, actualFeeCodec = FEE) =>
      storage.settle(id, { success: true, outputCodec, actualFeeCodec, finalized: inBlock(id) }),
    failOnChain: (id: string) =>
      storage.settle(id, { success: false, outputCodec: '0', actualFeeCodec: FEE, finalized: inBlock(id) }),
    /** Give up an order that was signed and never sent. */
    release: (id: string) =>
      storage.settle(id, { success: false, outputCodec: '0', actualFeeCodec: '0', unbroadcast: true }),
    expire: (id: string) => {
      const through = SIGNED_AT + BOT_LEGACY_EXPIRY_BLOCKS + 10;
      const expired = { finalizedBlock: through, scannedFrom: 1, scannedThrough: through };
      return storage.settle(id, { success: false, outputCodec: '0', actualFeeCodec: '0', expired });
    },
    /** Run something between two reads of a tick: just before the next order read answers. */
    beforeNextOrderRead: (action: () => Promise<unknown>) => {
      const read = storage.listOrders;
      vi.spyOn(storage, 'listOrders').mockImplementationOnce(async (id) => {
        await action();
        return read(id);
      });
    },
    /** Commit something after a record was read and just before its next save. */
    beforeNextSave: (action: () => Promise<unknown>) => {
      const save = storage.saveBot;
      vi.spyOn(storage, 'saveBot').mockImplementationOnce(async (...args) => {
        await action();
        return save(...args);
      });
    },
    /** Commit something just before the next pause is stored, by whichever way this ledger offers. */
    beforeNextPause: (action: () => Promise<unknown>) => {
      const { pauseBot } = storage;
      if (!pauseBot) return h.beforeNextSave(action);
      vi.spyOn(storage, 'pauseBot').mockImplementationOnce(async (...args) => {
        await action();
        return pauseBot(...args);
      });
    },
    /** Every pause fails with this message. */
    refusePauses: (message: string) =>
      storage.pauseBot
        ? vi.spyOn(storage, 'pauseBot').mockRejectedValue(new Error(message))
        : vi.spyOn(storage, 'saveBot').mockRejectedValue(new Error(message)),
    /** Change the ledger record directly, for a state whose own path this suite does not replay. */
    edit: (change: (bot: BotDefinition) => void, id = 'bot-1') =>
      change(db.read().bots.find((item) => item.id === id)!),
    /** Close the tab and open the app again on the same database. */
    reopen: async () => {
      controller.dispose();
      controller = create();
      await controller.initialize();
    },
  };
  return h;
}
/** A ledger without the pause transaction: the scheduler reads the record and saves it whole. */
function withoutPauseTransaction(h: ReturnType<typeof setup>) {
  delete h.storage.pauseBot;
  return h;
}
type Save = (
  bot: BotDefinition,
  options?: { resetGoal?: true; expected?: Partial<Record<keyof ReturnType<typeof control>, unknown>> }
) => Promise<void>;
type Flag = (
  id: string,
  reason: string,
  options?: {
    pendingOrderId?: string;
    onlyRunning?: true;
    cost?: { usage: BotDefinition['apiUsage']; evaluatedAt?: number };
  }
) => Promise<'flagged' | 'logged' | 'unchanged'>;
/** Who may run a stored bot, and until when. */
const control = (bot: BotDefinition) => ({
  mode: bot.mode,
  status: bot.status,
  pausedByUser: pausedByUser(bot),
  pauseId: manualPauseId(bot),
  sessionExpiresAt: bot.sessionExpiresAt,
});
/**
 * A ledger that takes a save only over the control state it names, and the cost of an answer along with a flag. It
 * does so itself, whatever the shipped ledger does with these options.
 */
function knowing<H extends ReturnType<typeof setup>>(h: H): H {
  const { saveBot, flagBot } = h.ledger;
  const save: Save = async (bot, { expected, ...options } = {}) => {
    const stored = h.bot(bot.id);
    if (
      expected &&
      (!stored || JSON.stringify(control(stored)) !== JSON.stringify({ ...control(stored), ...expected }))
    )
      throw new Error('bots.errors.stale');
    await saveBot(bot, { ...options, expected: expected && stored ? control(stored) : undefined });
  };
  const flag: Flag = async (id, reason, { cost, ...options } = {}) => {
    const stored = h.bot(id);
    if (cost && stored?.mode === 'live' && stored.status === 'running')
      addUsageRecord(h.records(), id, cost.usage, { evaluatedAt: cost.evaluatedAt });
    return flagBot!(id, reason, options);
  };
  return Object.assign(h, { storage: Object.assign(h.storage, { saveBot: save, flagBot: flag }) });
}
/** A ledger that knows neither of the two and ignores them. */
function unknowing<H extends ReturnType<typeof setup>>(h: H): H {
  const { saveBot, flagBot } = h.ledger;
  const save: Save = (bot, { expected: _expected, ...options } = {}) => saveBot(bot, options);
  const flag: Flag = (id, reason, { cost: _cost, ...options } = {}) => flagBot!(id, reason, options);
  return Object.assign(h, { storage: Object.assign(h.storage, { saveBot: save, flagBot: flag }) });
}
/** The two ways the scheduler stores a pause. */
const PAUSE_PATHS = [
  ['in the pause transaction', (h: ReturnType<typeof setup>) => h],
  ['with a full save', withoutPauseTransaction],
] as const;
const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);
const messages = (bot: BotDefinition) => bot.activity.map((item) => item.message);
/** How often the log says that the user paused the bot. */
const pauses = (bot: BotDefinition) => messages(bot).filter((message) => message === 'bots.events.paused').length;
/** A promise that the test resolves. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}
/** A Smart bot that sends its purchase, and the terms its executor would reserve. */
const smartBot = (): BotDefinition => ({ ...smartExecutionBot(START), account: ACCOUNT });
const purchase = (proposal: TradeProposal): Partial<BotOrder> => ({
  inputCodec: toCodec(proposal.amount, 18),
  minOutputCodec: toCodec('1.6', 18),
  feeAsset: XOR.address,
});

describe('a fill that settles while a tick is reading the ledger', () => {
  it.each([
    ['polling', undefined],
    ['finalized blocks', 200],
  ])('does not buy twice within one cooldown (%s)', async (_name, block) => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    await controller.tick(block);
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(messages(h.bot())[0]).toBe('bots.events.orderPending');
    advance(MINUTE);
    // The tick has already read the bot without this fill.
    h.beforeNextOrderRead(() => h.fill('order-1'));
    await controller.tick(block && block + 10);
    const filledAt = Date.now();
    expect(h.bot()).toMatchObject({ status: 'running', state: { lastTradeAt: filledAt }, portfolio: { trades: 1 } });
    for (let minute = 2; minute < 10; minute++) {
      advance(MINUTE);
      await controller.tick(block && block + minute * 10);
    }
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(h.bot()).toMatchObject({ status: 'running', state: { lastTradeAt: filledAt }, portfolio: { trades: 1 } });
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });

  it('keeps a Smart run and its new lot instead of failing on the old record', async () => {
    const h = setup([smartBot()]);
    await controller.startBot('bot-1', { continueRun: true });
    h.live.execute.mockImplementationOnce(
      async (current, proposal) => void (await h.send(current, purchase(proposal)))
    );
    await controller.tick();
    expect(h.order('order-1').status).toBe('submitted');
    advance(MINUTE);
    h.beforeNextOrderRead(() => h.fill('order-1'));
    await controller.tick();
    expect(controller.error.value).toBe('');
    expect(h.bot()).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
    expect(h.bot().portfolio.openLotPrincipalCodec).toBe(h.order('order-1').inputCodec);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });

  it('leaves a bot that the same fill flagged to the next tick', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    await controller.tick();
    advance(MINUTE);
    // A real fee above the reserved one flags the bot in the ledger.
    h.beforeNextOrderRead(() => h.fill('order-1', undefined, toCodec('0.2', 18)));
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(messages(h.bot())[0]).toBe('bots.events.confirmed');
    // The flagged record is not priced or evaluated: the one market read is the first tick's.
    expect(h.market).toHaveBeenCalledOnce();
    await controller.tick();
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
    expect(h.live.execute).toHaveBeenCalledOnce();
  });

  it('does nothing more when the session ended during that read', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    // The record still says running here, so only the session shows that the user stopped the bot.
    let stopped!: Promise<void>;
    h.beforeNextOrderRead(async () => {
      stopped = controller.stopBot('bot-1');
    });
    const pause = gate();
    h.beforeNextPause(() => pause.opened);
    await controller.tick();
    expect(h.bot().status).toBe('running');
    expect(h.market).not.toHaveBeenCalled();
    pause.open();
    await stopped;
    expect(h.bot().status).toBe('stopped');
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it('does not log an order as waiting when it settled just before the note', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementationOnce(async (bot) => {
      const id = await h.send(bot);
      const read = h.storage.listOrders;
      vi.spyOn(h.storage, 'listOrders').mockImplementationOnce(async (botId) => {
        const orders = await read(botId);
        await h.fill(id);
        return orders;
      });
    });
    await controller.tick();
    expect(messages(h.bot())).not.toContain('bots.events.orderPending');
    expect(messages(h.bot())[0]).toBe('bots.events.confirmed');
    advance(MINUTE);
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
  });
});

describe("a Smart bot that the scheduler reaches after another bot's slow order", () => {
  const BEFORE = Date.UTC(2026, 11, 15, 14, 59, 45);
  const CLOSE = Date.UTC(2026, 11, 15, 15);
  /**
   * One tick from `from`: the first bot's order is final only after `open` ms, and then it is the Smart bot's turn.
   * While the order is open the page ticks once a second, which only records that it is awake. With `asleep` the
   * clock jumps instead, as it does when the computer sleeps.
   */
  async function tickBehind(open: number, from = BEFORE, asleep = false) {
    vi.setSystemTime(from);
    const h = setup([dailyBot('slow'), { ...smartBot(), id: 'smart' }]);
    await controller.startBot('slow');
    await controller.startBot('smart', { continueRun: true });
    h.live.execute
      .mockImplementationOnce(async (current) => {
        const id = await h.send(current);
        if (asleep) advance(open);
        else
          for (let waited = 0; waited < open; waited += 1_000) {
            advance(1_000);
            await controller.tick();
          }
        await h.fill(id);
      })
      .mockImplementationOnce(async (current, proposal) => void (await h.send(current, purchase(proposal))));
    await controller.tick();
    expect(controller.error.value).toBe('');
    return { ...h, handedOver: () => h.live.execute.mock.calls.map(([bot, proposal]) => [bot.id, proposal.action]) };
  }
  /** The Smart bot's record after its order was handed over behind an order that was open for `open` ms. */
  async function behind(open: number, from = BEFORE) {
    const h = await tickBehind(open, from);
    expect(h.handedOver()).toEqual([
      ['slow', 'buy'],
      ['smart', 'buy'],
    ]);
    expect(h.bot('smart').status).toBe('running');
    return h.bot('smart').state;
  }

  // The executor refuses a Smart decision whose evaluation is older than the close it consumed.
  it.each([24_000, 72_000])('records the evaluation after the close when the hour changed (%s ms)', async (open) => {
    expect(await behind(open)).toMatchObject({ lastRuleObservationAt: CLOSE, lastEvaluatedAt: BEFORE + open });
  });

  it('keeps the start of the tick, which sets the pace, when the hour did not change', async () => {
    expect(await behind(9_000)).toMatchObject({ lastRuleObservationAt: CLOSE - 60 * MINUTE, lastEvaluatedAt: BEFORE });
  });

  it('keeps the start of a tick that began exactly on the close', async () => {
    expect(await behind(9_000, CLOSE)).toMatchObject({ lastRuleObservationAt: CLOSE, lastEvaluatedAt: CLOSE });
  });

  it('hands over no order after a sleep in the middle of the tick, and pauses both bots', async () => {
    const h = await tickBehind(60_001, BEFORE, true);
    expect(h.handedOver()).toEqual([['slow', 'buy']]);
    await vi.waitFor(() => expect([h.bot('slow').status, h.bot('smart').status]).toEqual(['paused', 'paused']));
    expect(messages(h.bot('smart'))[0]).toBe('bots.events.sessionPaused');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.order('order-1').status).toBe('confirmed');
  });

  it('keeps the close of a Smart bot that slept in its own read, and buys on it once it continues', async () => {
    vi.setSystemTime(BEFORE - 30 * MINUTE);
    const h = setup([{ ...smartBot(), id: 'smart' }]);
    await controller.startBot('smart', { continueRun: true });
    h.live.execute.mockImplementation(async (current, proposal) => void (await h.send(current, purchase(proposal))));
    const read = h.market.getMockImplementation()!;
    h.market.mockImplementationOnce(async (...args) => {
      advance(60_001);
      return read(...args);
    });
    await controller.tick();
    await vi.waitFor(() => expect(h.bot('smart').status).toBe('paused'));
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(messages(h.bot('smart'))).toEqual(['bots.events.sessionPaused']);
    expect(h.bot('smart').state.lastRuleObservationAt).toBeUndefined();

    await controller.startBot('smart', { continueRun: true });
    advance(1_000);
    await controller.tick();
    expect(controller.error.value).toBe('');
    expect(h.live.execute.mock.calls.map(([bot, proposal]) => [bot.id, proposal.action])).toEqual([['smart', 'buy']]);
    expect(h.bot('smart').state.lastRuleObservationAt).toBe(CLOSE - 60 * MINUTE);
  });

  it('hands over no Smart order when the sleep falls between the evaluation and the hand-over', async () => {
    vi.setSystemTime(BEFORE - 30 * MINUTE);
    const h = setup([{ ...smartBot(), id: 'smart' }]);
    await controller.startBot('smart', { continueRun: true });
    const save = h.storage.saveBot.bind(h.storage);
    // The record with the consumed close is saved after the evaluation.
    const saving = vi.spyOn(h.storage, 'saveBot').mockImplementationOnce(async (bot) => {
      advance(60_001);
      return save(bot);
    });
    await controller.tick();
    expect(saving).toHaveBeenCalled();
    expect(h.live.execute).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(h.bot('smart').status).toBe('paused'));
    // The close is used here: the bot waits for the next one.
    expect(h.bot('smart').state.lastRuleObservationAt).toBe(CLOSE - 60 * MINUTE);
    expect(controller.error.value).toBe('');
  });

  it('answers the executor that the computer slept only after more than a minute, and pauses every bot', async () => {
    vi.setSystemTime(BEFORE);
    const h = setup([dailyBot('slow'), { ...smartBot(), id: 'smart' }]);
    await controller.startBot('slow');
    await controller.startBot('smart', { continueRun: true });
    const answers: boolean[] = [];
    let activeAfterYes: string[] | undefined;
    h.live.execute.mockImplementationOnce(async (_bot, _proposal, watch) => {
      // Asking is no sign of life: the silence is counted from the start of the tick.
      for (const wait of [40_000, 20_000, 1]) {
        advance(wait);
        answers.push(watch!.withdrawn());
      }
      activeAfterYes = [...controller.sessionActiveIds.value];
    });
    await controller.tick();
    expect(answers).toEqual([false, false, true]);
    // The sessions of both bots end before the answer, and the stored status follows.
    expect(activeAfterYes).toEqual([]);
    expect(h.live.execute).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect([h.bot('slow').status, h.bot('smart').status]).toEqual(['paused', 'paused']));
    expect(controller.error.value).toBe('');
  });

  it.each(['pauseBot', 'stopBot'] as const)(
    'answers the executor that the run was withdrawn after %s, without a sleep and for that bot only',
    async (press) => {
      vi.setSystemTime(BEFORE);
      const h = setup([dailyBot('slow'), dailyBot('other')]);
      await controller.startBot('slow');
      await controller.startBot('other');
      const answers: boolean[] = [];
      let pressed: Promise<void> | undefined;
      h.live.execute
        .mockImplementationOnce(async (bot, _proposal, watch) => {
          answers.push(watch!.withdrawn());
          pressed = controller[press](bot.id);
          answers.push(watch!.withdrawn());
        })
        .mockImplementationOnce(async (_bot, _proposal, watch) => void answers.push(watch!.withdrawn()));
      await controller.tick();
      await pressed;
      // The other bot is handed over in the same tick, and its run still stands.
      expect(answers).toEqual([false, true, false]);
      expect(h.live.execute).toHaveBeenCalledTimes(2);
      const first = h.live.execute.mock.calls[0][0].id;
      const second = h.live.execute.mock.calls[1][0].id;
      expect(controller.sessionActiveIds.value).toEqual([second]);
      expect(h.bot(first).status).toBe(press === 'pauseBot' ? 'paused' : 'stopped');
      expect(h.bot(second).status).toBe('running');
      expect(controller.error.value).toBe('');
    }
  );

  it.each(['pauseBot', 'stopBot'] as const)(
    'does not flag a bot whose step fails after %s, on a page that is awake',
    async (press) => {
      const h = setup([dailyBot()]);
      await controller.startBot('bot-1');
      let pressed: Promise<void> | undefined;
      h.live.execute.mockImplementationOnce(async (bot) => {
        pressed = controller[press](bot.id);
        throw new Error('bots.errors.network');
      });
      await controller.tick();
      await pressed;
      // The decision of the user stands. The failure of a run that was ended is not the bot's.
      expect(h.bot().status).toBe(press === 'pauseBot' ? 'paused' : 'stopped');
      expect(h.bot().activity.some((item) => item.kind === 'error')).toBe(false);
      expect(controller.error.value).toBe('');
    }
  );

  it('refuses to delete a live bot that runs, and leaves its session and its record as they are', async () => {
    const h = setup([dailyBot('slow'), dailyBot('idle')]);
    await controller.startBot('slow');
    await expect(controller.deleteBot('slow')).rejects.toThrow('bots.errors.pending');
    expect(controller.sessionActiveIds.value).toEqual(['slow']);
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(h.bot('slow').status).toBe('running');
    // A live bot that never ran can still be deleted.
    await controller.deleteBot('idle');
    expect(h.bot('idle')).toBeUndefined();
  });

  it.each([
    ['after a sleep is paused and not logged as a refused quote', 60_001, 'paused', 'bots.events.sessionPaused'],
    ['on an awake page is logged as a refused quote', 60_000, 'running', 'bots.events.quoteSkipped'],
  ])('a Smart order that the executor refuses without asking %s', async (_name, silence, status, logged) => {
    vi.setSystemTime(BEFORE);
    const h = setup([{ ...smartBot(), id: 'smart' }]);
    await controller.startBot('smart', { continueRun: true });
    // Fresh depth can change the size. The executor then returns before it prepares anything or asks.
    h.live.execute.mockImplementationOnce(async () => void advance(silence));
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(h.bot('smart').status).toBe(status));
    expect(messages(h.bot('smart'))[0]).toBe(logged);
    expect(messages(h.bot('smart')).includes('bots.events.quoteSkipped')).toBe(status === 'running');
  });

  it.each([
    ['the tick', false],
    ['another event', true],
  ])('says why the executor flagged a bot after a sleep that %s notices first', async (_name, offlineFirst) => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    // As the executor does for an order that was sent and that it then cannot follow: it flags the bot and says so.
    h.live.execute.mockImplementationOnce(async (bot) => {
      await h.send(bot);
      advance(60_001);
      if (offlineFirst) window.dispatchEvent(new Event('offline'));
      h.edit((stored) => void (stored.status = 'attention'));
      throw new BotFlagged('bots.errors.receipt', false);
    });
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(h.bot().activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.receipt' });
    expect(controller.error.value).toBe('bots.errors.receipt');
    expect(h.order('order-1').status).toBe('submitted');
    // Said once, also when a later failure of the same bot is put down to the same sleep.
    expect(h.bot().activity.filter((item) => item.kind === 'error')).toHaveLength(1);
  });

  it.each([
    ['on an awake page', 0, 'attention'],
    ['after a sleep', 60_001, 'attention'],
    ['after the user paused the bot', -1, 'paused'],
  ])('writes nothing for a fault that the executor stored itself: %s', async (_name, silence, status) => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    const save = vi.spyOn(h.storage, 'saveBot');
    const flag = vi.spyOn(h.storage, 'flagBot');
    let stored: BotDefinition | undefined;
    h.live.execute.mockImplementationOnce(async (bot) => {
      await h.send(bot);
      if (silence < 0) await controller.pauseBot('bot-1');
      else advance(silence);
      await h.storage.flagBot!('bot-1', 'bots.errors.receipt', { pendingOrderId: 'order-1' });
      stored = structuredClone(h.bot());
      save.mockClear();
      flag.mockClear();
      throw new BotFlagged('bots.errors.receipt', true);
    });
    await controller.tick();
    // The pause that a sleep starts writes later than the tick. It must not write either.
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(stored!.status).toBe(status);
    expect(stored!.activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.receipt' });
    expect(h.bot()).toEqual(stored);
    expect(save).not.toHaveBeenCalled();
    expect(flag).not.toHaveBeenCalled();
    expect(controller.error.value).toBe('bots.errors.receipt');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.order('order-1').status).toBe('submitted');
  });

  it('adds the reason itself when the executor stored only the flag of a run that stood', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementationOnce(async (bot) => {
      await h.send(bot);
      h.edit((stored) => void (stored.status = 'attention'));
      throw new BotFlagged('bots.errors.receipt');
    });
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(
      h
        .bot()
        .activity.filter((item) => item.kind === 'error')
        .map((item) => item.message)
    ).toEqual(['bots.errors.receipt']);
    expect(controller.error.value).toBe('bots.errors.receipt');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  describe('a fault that the executor could not store, of a run that had ended', () => {
    const REASON = 'bots.errors.intent';
    const errors = (bot: BotDefinition) => messages(bot).filter((message) => message.startsWith('bots.errors.'));
    /** One tick whose executor sees the run end and then reports a fault. Neither its flag nor its save worked. */
    async function unstored(end: (h: ReturnType<typeof setup>) => unknown) {
      const h = setup([dailyBot()]);
      await controller.initialize();
      await controller.startBot('bot-1');
      h.live.execute.mockImplementationOnce(async () => {
        await end(h);
        throw new BotFlagged(REASON, false);
      });
      await controller.tick();
      // The pause that a sleep starts can be written later than the tick.
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(h.live.execute).toHaveBeenCalledOnce();
      expect(controller.error.value).toBe(REASON);
      expect(controller.sessionActiveIds.value).toEqual([]);
      return h;
    }
    /** The connection is back and the page is awake: whatever may continue by itself does so now. */
    async function continued(h: ReturnType<typeof setup>) {
      window.dispatchEvent(new Event('online'));
      await controller.tick();
      expect(continuesOnItsOwn(h.bot(), h.context())).toBe(false);
      return controller.continueRuns();
    }

    it.each([
      [
        'whose pause is stored already',
        async (h: ReturnType<typeof setup>) => {
          advance(60_001);
          window.dispatchEvent(new Event('offline'));
          await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
          expect(pausedByUser(h.bot())).toBe(false);
        },
      ],
      ['that this fault is the first to meet', async () => advance(60_001)],
    ])('flags the bot after a sleep %s, and it does not continue by itself', async (_name, sleep) => {
      const h = await unstored(sleep);
      expect(h.bot().status).toBe('attention');
      expect(errors(h.bot())).toEqual([REASON]);
      expect(await continued(h)).toEqual([]);
      expect(h.bot().status).toBe('attention');
    });

    it.each([
      ['pauseBot', 'paused'],
      ['stopBot', 'stopped'],
    ] as const)('keeps the decision of the user and logs the reason once: %s', async (press, status) => {
      const h = await unstored(() => controller[press]('bot-1'));
      expect(h.bot().status).toBe(status);
      expect(pausedByUser(h.bot())).toBe(press === 'pauseBot');
      expect(errors(h.bot())).toEqual([REASON]);
      expect(await continued(h)).toEqual([]);
      expect(h.bot().status).toBe(status);
    });

    it('adds no second entry when the log already ends with this reason', async () => {
      let stored: BotDefinition | undefined;
      const h = await unstored(async (current) => {
        advance(60_001);
        await current.storage.flagBot!('bot-1', REASON);
        stored = structuredClone(current.bot());
      });
      expect(stored).toMatchObject({ status: 'attention', activity: [{ kind: 'error', message: REASON }, {}] });
      expect(h.bot()).toEqual(stored);
    });
  });

  it('does not blame a failure after a sleep for a flag that something else set', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementationOnce(async (bot) => {
      // The fill settles with a fee above the budget, which flags the bot. Then the sleep cuts off a read.
      await h.fill(await h.send(bot), undefined, toCodec('0.2', 18));
      advance(60_001);
      throw new Error('bots.errors.network');
    });
    await controller.tick();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(h.bot()).toMatchObject({ status: 'attention', portfolio: { trades: 1 } });
    expect(messages(h.bot())).not.toContain('bots.errors.network');
    expect(controller.error.value).toBe('');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('looks for a sleep after a failure even when the run of that bot was already over', async () => {
    const h = setup([dailyBot('other'), dailyBot()]);
    await controller.startBot('other');
    await controller.startBot('bot-1');
    h.live.execute
      .mockImplementationOnce(async (bot) => void (await h.fill(await h.send(bot))))
      .mockImplementationOnce(async () => {
        await controller.pauseBot('bot-1');
        advance(60_001);
        throw new Error('bots.errors.network');
      });
    // The other bot had its turn before. Only this look can find the sleep: no timer or block follows.
    await controller.tick();
    expect(h.live.execute.mock.calls.map(([bot]) => bot.id)).toEqual(['other', 'bot-1']);
    expect(controller.sessionActiveIds.value).toEqual([]);
    await vi.waitFor(() => expect(h.bot('other').status).toBe('paused'));
    expect(pausedByUser(h.bot('other'))).toBe(false);
    expect(pausedByUser(h.bot())).toBe(true);
    expect(controller.error.value).toBe('');
  });

  it('gives no reason for a failure after a sleep that flagged nothing, and pauses the bot', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementationOnce(async () => {
      advance(60_001);
      throw new Error('bots.errors.network');
    });
    await controller.tick();
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    expect(h.bot().activity.some((item) => item.kind === 'error')).toBe(false);
    expect(controller.error.value).toBe('');
  });

  it.each(
    PAUSE_PATHS.flatMap(([path, prepare]) => [
      [path, 'is saved by a second try when the first write fails', prepare, 1, 'paused', ''] as const,
      [path, 'is reported when the second write fails too', prepare, 2, 'running', 'bots.errors.stale'] as const,
    ])
  )('the pause after a sleep, stored %s, %s', async (_path, _name, prepare, failures, status, reported) => {
    const h = prepare(setup([dailyBot()]));
    await controller.startBot('bot-1');
    const { saveBot: write, pauseBot } = h.storage;
    let left = failures;
    const tries = vi.fn();
    const refuse = () => {
      tries();
      if (left-- > 0) throw new Error('bots.errors.stale');
    };
    // Only the pause is refused, as when the record changed after the pause read it.
    if (pauseBot)
      vi.spyOn(h.storage, 'pauseBot').mockImplementation(async (id, by) => {
        expect([id, by]).toEqual(['bot-1', 'session']);
        refuse();
        return pauseBot(id, by);
      });
    else
      vi.spyOn(h.storage, 'saveBot').mockImplementation(async (bot, ...rest) => {
        if (bot.status === 'paused') refuse();
        return write(bot, ...rest);
      });
    // A read that the sleep cut off: the tick meets the sleep in its own failure and pauses the bots.
    h.live.execute.mockImplementationOnce(async () => {
      advance(60_001);
      throw new Error('bots.errors.network');
    });
    await controller.tick();
    await vi.waitFor(() => expect(tries).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(controller.error.value).toBe(reported));
    expect(h.bot().status).toBe(status);
    expect(pausedByUser(h.bot())).toBe(false);
  });

  it('does not take a silence of exactly one minute for a sleep', async () => {
    const h = await tickBehind(60_000, BEFORE, true);
    expect(h.handedOver()).toEqual([
      ['slow', 'buy'],
      ['smart', 'buy'],
    ]);
    expect(h.bot('smart').status).toBe('running');
  });
});

describe('Stop while an order is not final', () => {
  /** A running bot whose order was sent and whose Stop could not complete. */
  async function refusedStop(failure?: Error) {
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.tick();
    if (failure) h.live.reconcile.mockRejectedValueOnce(failure);
    await expect(controller.stopBot('bot-1')).rejects.toThrow(failure?.message ?? 'bots.errors.pending');
    return h;
  }

  it.each([undefined, new Error('bots.errors.network')])(
    'saves the decision of the user, so nothing continues the run by itself (%s)',
    async (failure) => {
      const h = await refusedStop(failure);
      expect(h.bot().status).toBe('paused');
      expect(pausedByUser(h.bot())).toBe(true);
      expect(controller.bots.value[0].status).toBe('paused');
      expect(controller.error.value).toBe(failure?.message ?? 'bots.errors.pending');
      expect(await controller.continueRuns()).toEqual([]);
      await h.reopen();
      expect(await controller.continueRuns()).toEqual([]);
      expect(h.live.authorize).toHaveBeenCalledOnce();
    }
  );

  it.each(['fill', 'failOnChain', 'expire'] as const)(
    'stays paused when the order is resolved later: %s',
    async (resolve) => {
      const h = await refusedStop();
      advance(MINUTE);
      await h[resolve]('order-1');
      expect(botRunState(h.bot(), h.context())).toBe('paused');
      expect(continuesOnItsOwn(h.bot(), h.context())).toBe(false);
      expect(await controller.continueRuns()).toEqual([]);
      await h.reopen();
      expect(await controller.continueRuns()).toEqual([]);
      expect(h.live.authorize).toHaveBeenCalledOnce();
      expect(h.live.execute).toHaveBeenCalledOnce();
      // The user can now finish the stop.
      await controller.stopBot('bot-1');
      expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0 });
    }
  );

  it('completes as before when its own reconciliation resolves the order', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    await controller.tick();
    h.live.reconcile.mockImplementationOnce(() => h.expire('order-1'));
    await controller.stopBot('bot-1');
    expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0 });
    expect(controller.error.value).toBe('');
  });

  it('leaves a bot that needs attention as it is', async () => {
    const h = await refusedStop();
    await h.storage.saveBot({ ...h.bot(), status: 'attention' });
    const before = structuredClone(h.bot());
    await expect(controller.stopBot('bot-1')).rejects.toThrow('bots.errors.pending');
    expect(h.bot()).toEqual(before);
  });
});

describe('Stop without a pending order', () => {
  it('keeps the bot paused when the node cannot be reached', async () => {
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.network'));
    await expect(controller.stopBot('bot-1')).rejects.toThrow('bots.errors.network');
    expect(pausedByUser(h.bot())).toBe(true);
    expect(controller.bots.value[0].status).toBe('paused');
    expect(continuesOnItsOwn(h.bot(), h.context())).toBe(false);
    expect(await controller.continueRuns()).toEqual([]);
    await h.reopen();
    expect(await controller.continueRuns()).toEqual([]);
    advance(MINUTE);
    await controller.tick();
    expect(h.live.authorize).toHaveBeenCalledOnce();
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it('logs one decision when Stop is pressed twice', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    await Promise.all([controller.stopBot('bot-1'), controller.stopBot('bot-1')]);
    expect(h.bot().status).toBe('stopped');
    expect(pauses(h.bot())).toBe(1);
  });
});

describe('Stop while a tick or a start still works on the bot', () => {
  it('completes when the Smart order it waited for settles', async () => {
    const h = setup([smartBot()]);
    await controller.startBot('bot-1', { continueRun: true });
    const sent = gate();
    const result = gate();
    h.live.execute.mockImplementationOnce(async (current, proposal) => {
      const id = await h.send(current, purchase(proposal));
      sent.open();
      await result.opened;
      await h.fill(id);
    });
    const tick = controller.tick();
    await sent.opened;
    // The account queue answers a reconciliation only after the order that is being sent.
    h.live.reconcile.mockImplementationOnce(() => tick);
    const stop = controller.stopBot('bot-1');
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    result.open();
    await stop;
    expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0, portfolio: { trades: 1 } });
    expect(controller.error.value).toBe('');
  });

  it('keeps the closing chart point of a final Smart sale and completes', async () => {
    const h = setup([smartBot()]);
    await controller.startBot('bot-1', { continueRun: true });
    const sent = gate();
    const result = gate();
    h.live.execute.mockImplementationOnce(async () => {
      sent.open();
      await result.opened;
      // What the ledger writes when a stressed exit has sold everything.
      h.edit((bot) => {
        bot.status = 'stopped';
        bot.portfolio.stressedExit = true;
        bot.portfolio.holdings[XOR.address] = toCodec('9.5', 18);
      });
    });
    const tick = controller.tick();
    await sent.opened;
    h.live.reconcile.mockImplementationOnce(() => tick);
    const stop = controller.stopBot('bot-1');
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    expect(h.bot().equity.at(-1)?.value).toBe('10');
    result.open();
    await stop;
    expect(h.bot().equity.at(-1)?.value).toBe('9.5');
    expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0 });
  });

  it('completes for a second bot of the wallet while the tick waits for the first', async () => {
    const h = setup([dailyBot(), dailyBot('second')]);
    await controller.startBot('bot-1');
    await controller.startBot('second');
    const sent = gate();
    const result = gate();
    h.live.execute.mockImplementationOnce(async () => {
      sent.open();
      await result.opened;
    });
    const tick = controller.tick();
    await sent.opened;
    h.live.reconcile.mockImplementationOnce(() => tick);
    const stop = controller.stopBot('second');
    await vi.waitFor(() => expect(h.bot('second').status).toBe('paused'));
    result.open();
    await stop;
    expect(h.bot('second')).toMatchObject({ status: 'stopped', sessionExpiresAt: 0 });
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });

  it.each(['Stop', 'Pause'])(
    '%s during an automatic continuation is not lost when that start fails',
    async (action) => {
      const h = setup([interrupted()]);
      await controller.initialize();
      const asked = gate();
      const wallet = gate();
      h.live.authorize.mockImplementationOnce(async () => {
        asked.open();
        await wallet.opened;
        // The executor refuses the grant once the bot was stopped.
        throw new Error('bots.errors.session');
      });
      const continued = controller.continueRuns();
      await asked.opened;
      if (action === 'Stop') {
        h.live.reconcile.mockImplementationOnce(async () => void (await continued));
        const stop = controller.stopBot('bot-1');
        await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
        wallet.open();
        await stop;
        expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0 });
      } else {
        // The start fails between the click and the read of the record.
        const read = h.storage.listBots;
        vi.spyOn(h.storage, 'listBots').mockImplementationOnce(async () => {
          wallet.open();
          await continued;
          return read();
        });
        await controller.pauseBot('bot-1');
        expect(pausedByUser(h.bot())).toBe(true);
      }
      expect(await continued).toEqual([]);
      expect(await controller.continueRuns()).toEqual([]);
    }
  );
});

describe.each(PAUSE_PATHS)('Stop or Pause when the record changes before the pause is saved %s', (_path, prepare) => {
  /** A running Smart bot whose purchase was sent and is not final. */
  async function sentPurchase() {
    const h = prepare(setup([smartBot()]));
    await controller.initialize();
    await controller.startBot('bot-1', { continueRun: true });
    h.live.execute.mockImplementationOnce(
      async (current, proposal) => void (await h.send(current, purchase(proposal)))
    );
    await controller.tick();
    return h;
  }

  it('Pause keeps the new fill and stays paused', async () => {
    const h = await sentPurchase();
    h.beforeNextPause(() => h.fill('order-1'));
    await controller.pauseBot('bot-1');
    expect(controller.error.value).toBe('');
    expect(pausedByUser(h.bot())).toBe(true);
    expect(pauses(h.bot())).toBe(1);
    expect(h.bot().portfolio.trades).toBe(1);
    expect(controller.bots.value[0].status).toBe('paused');
    expect(await controller.continueRuns()).toEqual([]);
    await h.reopen();
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.live.authorize).toHaveBeenCalledOnce();
  });

  it('Pause is kept when an order that is taken back logs its release before the pause is saved', async () => {
    const h = prepare(setup([dailyBot()]));
    await controller.initialize();
    await controller.startBot('bot-1');
    // An order that was signed and never sent, as the executor holds it when Pause is pressed.
    await h.send(h.bot(), {}, false);
    h.beforeNextPause(async () => {
      advance(1);
      await h.release('order-1');
    });
    await controller.pauseBot('bot-1');
    expect(controller.error.value).toBe('');
    // The release is logged as a session pause. With a full save it is even later than the user's first pause.
    expect(messages(h.bot())).toContain('bots.events.sessionPaused');
    expect(h.bot().status).toBe('paused');
    expect(pausedByUser(h.bot())).toBe(true);
    expect(await controller.continueRuns()).toEqual([]);
    await h.reopen();
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.live.authorize).toHaveBeenCalledOnce();
  });

  it('Pause keeps the flag of a fill that needs attention', async () => {
    const h = await sentPurchase();
    h.beforeNextPause(() => h.fill('order-1', undefined, toCodec('0.2', 18)));
    await controller.pauseBot('bot-1');
    expect(h.bot()).toMatchObject({ status: 'attention', portfolio: { trades: 1 } });
    expect(await controller.continueRuns()).toEqual([]);
  });

  it('Stop completes with the new fill', async () => {
    const h = await sentPurchase();
    h.beforeNextPause(() => h.fill('order-1'));
    await controller.stopBot('bot-1');
    expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0, portfolio: { trades: 1 } });
    expect(messages(h.bot())).toContain('bots.events.confirmed');
    expect(controller.error.value).toBe('');
  });

  it('Stop leaves the bot paused after that fill when the node cannot be reached', async () => {
    const h = await sentPurchase();
    h.beforeNextPause(() => h.fill('order-1'));
    h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.network'));
    await expect(controller.stopBot('bot-1')).rejects.toThrow('bots.errors.network');
    expect(pausedByUser(h.bot())).toBe(true);
    expect(h.bot().portfolio.trades).toBe(1);
    expect(await controller.continueRuns()).toEqual([]);
  });

  it('Stop keeps the flag of a fill that needs attention', async () => {
    const h = await sentPurchase();
    // A real fee above the reserved one flags the bot in the ledger.
    h.beforeNextPause(() => h.fill('order-1', undefined, toCodec('0.2', 18)));
    h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.network'));
    await expect(controller.stopBot('bot-1')).rejects.toThrow('bots.errors.network');
    expect(h.bot().status).toBe('attention');
    expect(pauses(h.bot())).toBe(0);
  });

  it('Pause reports a second failure', async () => {
    const h = await sentPurchase();
    const pause = h.refusePauses('bots.errors.stale');
    pause.mockClear();
    await expect(controller.pauseBot('bot-1')).rejects.toThrow('bots.errors.stale');
    expect(pause).toHaveBeenCalledTimes(2);
    expect(controller.error.value).toBe('bots.errors.stale');
  });

  it('Stop completes when its pause can never be saved', async () => {
    const h = prepare(setup([dailyBot()]));
    await controller.startBot('bot-1');
    h.refusePauses('bots.errors.balance');
    await controller.stopBot('bot-1');
    expect(h.live.reconcile).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'bot-1' }));
    expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0 });
    expect(controller.error.value).toBe('');
  });

  it.each([
    ['its reconciliation', new Error('bots.errors.network')],
    ['the ledger', undefined],
  ])('Stop then still reports a refusal of %s', async (_name, failure) => {
    const h = await sentPurchase();
    h.refusePauses('bots.errors.balance');
    if (failure) h.live.reconcile.mockRejectedValueOnce(failure);
    await expect(controller.stopBot('bot-1')).rejects.toThrow(failure?.message ?? 'bots.errors.pending');
  });
});

describe('a session pause by the app during a start', () => {
  /** Let writes that the app does not wait for reach the ledger. */
  const idle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const setHidden = (value: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  };

  /** The user presses Stop or Pause while an automatic start scans for its own order; then the app pauses all sessions. */
  async function decide(
    action: 'stopBot' | 'pauseBot',
    event: 'hidden' | 'offline',
    timing: 'before the pause is saved' | 'after the pause is saved',
    resolved: boolean
  ) {
    const h = setup([interrupted()]);
    await h.send(h.bot());
    await controller.initialize();
    const scanning = gate();
    const scan = gate();
    h.live.reconcile.mockImplementationOnce(async () => {
      scanning.open();
      await scan.opened;
      if (resolved) await h.expire('order-1');
    });
    const run = controller.continueRuns();
    await scanning.opened;
    // The account queue answers the reconciliation of Stop only after the scan of the start.
    h.live.reconcile.mockImplementationOnce(async () => void (await run));
    const decision = controller[action]('bot-1').then(
      () => 'done',
      (failure: Error) => failure.message
    );
    if (timing === 'after the pause is saved') await vi.waitFor(() => expect(pausedByUser(h.bot())).toBe(true));
    else expect(h.bot().status).toBe('running');
    if (event === 'hidden') setHidden(true);
    else window.dispatchEvent(new Event('offline'));
    await idle();
    scan.open();
    expect(await run).toEqual([]);
    const result = await decision;
    await idle();
    setHidden(false);
    return { h, result };
  }
  /** No automatic path starts the bot again, in this tab or after a reload. */
  async function staysOff(h: Awaited<ReturnType<typeof decide>>['h']) {
    expect(continuesOnItsOwn(h.bot(), h.context())).toBe(false);
    expect(await controller.continueRuns()).toEqual([]);
    await h.reopen();
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.live.authorize).not.toHaveBeenCalled();
  }
  const interruptions = [
    ['hidden', 'before the pause is saved'],
    ['hidden', 'after the pause is saved'],
    ['offline', 'before the pause is saved'],
    ['offline', 'after the pause is saved'],
  ] as const;

  it.each(interruptions)('Stop completes when the tab goes %s %s', async (event, timing) => {
    const { h, result } = await decide('stopBot', event, timing, true);
    expect(result).toBe('done');
    expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0 });
    await staysOff(h);
  });

  it.each(interruptions)('a refused Stop leaves the pause of the user: %s %s', async (event, timing) => {
    const { h, result } = await decide('stopBot', event, timing, false);
    expect(result).toBe('bots.errors.pending');
    expect(pausedByUser(h.bot())).toBe(true);
    await staysOff(h);
  });

  it.each(interruptions)('Pause is kept when the tab goes %s %s', async (event, timing) => {
    const { h, result } = await decide('pauseBot', event, timing, false);
    expect(result).toBe('done');
    expect(pausedByUser(h.bot())).toBe(true);
    await staysOff(h);
  });

  it.each([
    ['attention', { ...interrupted(), status: 'attention' as const }, { continueRun: true }],
    ['idle', dailyBot(), {}],
  ])('leaves a bot that was %s alone when the browser slept during its start', async (status, bot, options) => {
    const h = setup([bot]);
    await controller.initialize();
    h.live.reconcile.mockImplementationOnce(async () => void advance(MINUTE + 1));
    await expect(controller.startBot('bot-1', options)).rejects.toThrow('bots.errors.session');
    await idle();
    expect(h.bot().status).toBe(status);
    expect(messages(h.bot())).not.toContain('bots.events.sessionPaused');
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.live.authorize).not.toHaveBeenCalled();
  });

  it('still pauses an interrupted run, which then continues on its own', async () => {
    const h = setup([interrupted()]);
    await controller.initialize();
    h.live.reconcile.mockImplementationOnce(async () => void advance(MINUTE + 1));
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.session');
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    expect(pausedByUser(h.bot())).toBe(false);
    await controller.tick();
    expect(await controller.continueRuns()).toEqual(['bot-1']);
  });
});

describe('Start and Continue with an order that was not final', () => {
  /** An interrupted run whose order was sent before the tab closed. */
  async function lateOrder() {
    const h = setup([interrupted()]);
    await h.send(h.bot());
    await controller.initialize();
    advance(MINUTE);
    return h;
  }

  it.each(['Continue', 'automatic continuation'])('%s keeps the cooldown and the log of a late fill', async (path) => {
    const h = await lateOrder();
    h.live.reconcile.mockImplementationOnce(() => h.fill('order-1'));
    if (path === 'Continue') await controller.startBot('bot-1', { continueRun: true });
    else expect(await controller.continueRuns()).toEqual(['bot-1']);
    const filledAt = Date.now();
    expect(h.bot()).toMatchObject({ status: 'running', state: { lastTradeAt: filledAt }, portfolio: { trades: 1 } });
    expect(messages(h.bot())).toContain('bots.events.confirmed');
    for (let minute = 0; minute < 5; minute++) {
      await controller.tick();
      advance(MINUTE);
    }
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(h.bot().state.lastTradeAt).toBe(filledAt);
  });

  it('refuses while its own order is open, before a later fill could be missed', async () => {
    const h = await lateOrder();
    // Another reconciliation of this account can settle the order while the allocation waits for its turn.
    const allocate = h.live.authorize.getMockImplementation()!;
    h.live.authorize.mockImplementation(async (...args) => {
      await h.fill('order-1');
      return allocate(...args);
    });
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.pending');
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.bot().state.lastTradeAt).toBe(0);
    expect(h.order('order-1').status).toBe('submitted');
  });

  it('does not continue by itself when the late fill flagged the bot', async () => {
    const h = await lateOrder();
    h.live.reconcile.mockImplementationOnce(() => h.fill('order-1', undefined, toCodec('0.2', 18)));
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.bot()).toMatchObject({ status: 'attention', portfolio: { trades: 1 } });
    expect(h.live.authorize).not.toHaveBeenCalled();
  });

  it('flags the bot when an automatic check rejects its order, and does not try again', async () => {
    const h = await lateOrder();
    h.live.reconcile.mockRejectedValue(new Error('bots.errors.receipt'));
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.bot().status).toBe('attention');
    expect(h.bot().activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.receipt' });
    expect(controller.error.value).toBe('bots.errors.receipt');
    advance(PENDING_RECONCILE_MS);
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.order('order-1').status).toBe('submitted');
  });

  /** The check of an automatic continuation, made for the owner itself or for a bot that waits for its order. */
  const checkers = [
    ['its own', ['bot-1', 'waiting']],
    ['another bot of the account', ['waiting', 'bot-1']],
  ] as const;
  async function checkedFor(order: readonly string[]) {
    const h = setup(order.map((id) => interrupted(id)));
    await h.send(h.bot());
    await controller.initialize();
    advance(MINUTE);
    return h;
  }

  it.each(checkers)('continues after a check that the ledger did not answer once: %s', async (_name, order) => {
    const h = await checkedFor(order);
    const before = structuredClone(h.bot());
    h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.storage'));
    expect(await controller.continueRuns()).toEqual([]);
    // Only the owner is reconciled, for whichever bot was first.
    expect(h.live.reconcile.mock.calls.map(([bot]) => bot.id)).toEqual(['bot-1']);
    expect(h.bot()).toEqual(before);
    expect(h.bot().activity.some((item) => item.kind === 'error')).toBe(false);
    expect(controller.error.value).toBe('');
    expect(continuesOnItsOwn(h.bot(), h.context())).toBe(true);
    // The ledger answers again, and the order turns out to be filled.
    await controller.tick();
    advance(PENDING_RECONCILE_MS);
    h.live.reconcile.mockImplementationOnce(() => h.fill('order-1'));
    expect(await controller.continueRuns()).toEqual([...order]);
    expect(h.bot()).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
    expect(messages(h.bot())).toContain('bots.events.confirmed');
  });

  it.each(checkers)('does not continue after a check that rejects the order once: %s', async (_name, order) => {
    const h = await checkedFor(order);
    h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.receipt'));
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.bot().status).toBe('attention');
    expect(h.bot().activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.receipt' });
    await controller.tick();
    advance(PENDING_RECONCILE_MS);
    h.live.reconcile.mockImplementationOnce(() => h.fill('order-1'));
    expect(await controller.continueRuns()).toEqual(['waiting']);
    expect(h.bot().status).toBe('attention');
  });

  it.each(['pauseBot', 'stopBot'] as const)(
    'keeps the %s of the user during a check that rejects the order, and logs the reason once',
    async (action) => {
      const h = setup([dailyBot(), dailyBot('waiting')]);
      await controller.startBot('bot-1');
      await controller.startBot('waiting');
      await h.send(h.bot());
      const decided = vi.fn();
      h.live.reconcile.mockImplementationOnce(async () => {
        // A Stop is refused while the order is open, and leaves the user's pause.
        await controller[action]('bot-1').catch((failure: Error) => decided(failure.message));
        throw new Error('bots.errors.receipt');
      });
      await controller.tick();
      expect(decided.mock.calls).toEqual(action === 'stopBot' ? [['bots.errors.pending']] : []);
      expect(h.bot().status).toBe('paused');
      expect(pausedByUser(h.bot())).toBe(true);
      const errors = () => h.bot().activity.filter((item) => item.kind === 'error');
      expect(errors()).toMatchObject([{ message: 'bots.errors.receipt' }]);
      expect(controller.error.value).toBe('bots.errors.receipt');
      expect(controller.sessionActiveIds.value).toEqual(['waiting']);
      // The other bot of the wallet repeats the check. That says nothing new.
      advance(PENDING_RECONCILE_MS);
      h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.receipt'));
      const checks = h.live.reconcile.mock.calls.length;
      await controller.tick();
      expect(h.live.reconcile).toHaveBeenCalledTimes(checks + 1);
      expect(errors()).toHaveLength(1);
      expect(pausedByUser(h.bot())).toBe(true);
      expect(h.bot('waiting').status).toBe('running');
      expect(h.order('order-1').status).toBe('submitted');
      // A check that finds nothing wrong leaves no old rejection behind that would flag the bot when it resumes.
      h.live.reconcile.mockResolvedValue(undefined);
      await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.pending');
      expect(pausedByUser(h.bot())).toBe(true);
    }
  );

  it('refuses to start or continue a bot that already runs here, and leaves its run alone', async () => {
    const h = setup([dailyBot()]);
    const unlock = vi.fn();
    const lockRun = vi.fn(async () => unlock);
    Object.assign(h.deps, { lockRun });
    await controller.startBot('bot-1');
    await h.send(h.bot());
    const before = structuredClone(h.bot());
    h.live.stop.mockClear();
    h.live.reconcile.mockClear();
    // Each would be refused later as well, because of the open order. That must not end the run that stands.
    for (const options of [{}, { continueRun: true }])
      await expect(controller.startBot('bot-1', options)).rejects.toThrow('bots.errors.busy');
    expect(h.bot()).toEqual(before);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(lockRun).toHaveBeenCalledOnce();
    expect(unlock).not.toHaveBeenCalled();
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(h.live.reconcile).not.toHaveBeenCalled();
    expect(h.live.authorize).toHaveBeenCalledOnce();
    // The run goes on: it looks for its order at the next tick.
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.bot().status).toBe('running');
  });

  it('a first start that fails still releases what it took', async () => {
    const h = setup([dailyBot()]);
    const unlock = vi.fn();
    Object.assign(h.deps, { lockRun: vi.fn(async () => unlock) });
    h.live.authorize.mockRejectedValueOnce(new Error('bots.errors.balance'));
    await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.balance');
    expect(unlock).toHaveBeenCalledOnce();
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
    expect(controller.sessionActiveIds.value).toEqual([]);
    // It is not listed as starting any more.
    await controller.startBot('bot-1');
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });

  it('automatic continuation skips a bot that was started after its list was read', async () => {
    const h = setup([interrupted(), interrupted('second')]);
    await controller.initialize();
    const read = h.storage.listBots;
    let raced = false;
    vi.spyOn(h.storage, 'listBots').mockImplementation(async () => {
      const listed = await read();
      if (!raced) {
        raced = true;
        await controller.startBot('second', { continueRun: true });
        h.live.stop.mockClear();
      }
      return listed;
    });
    const operations = vi.fn();
    const unwatch = watch(controller.busy, (busy) => void (busy && operations()), { flush: 'sync' });
    expect(await controller.continueRuns()).toEqual(['bot-1']);
    unwatch();
    // The start of `second` during the read, and the one of `bot-1`: the skipped bot does not even take a turn.
    expect(operations).toHaveBeenCalledTimes(2);
    expect(controller.sessionActiveIds.value).toEqual(['second', 'bot-1']);
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(h.live.authorize.mock.calls.map(([bot]) => bot.id)).toEqual(['second', 'bot-1']);
  });

  it('flags by a read and a save when the one-step flag fails', async () => {
    const h = await lateOrder();
    vi.spyOn(h.storage, 'flagBot').mockRejectedValueOnce(new Error('bots.errors.storage'));
    h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.receipt'));
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.storage.flagBot).toHaveBeenCalledOnce();
    expect(h.bot().status).toBe('attention');
    expect(h.bot().activity.filter((item) => item.kind === 'error')).toMatchObject([
      { message: 'bots.errors.receipt' },
    ]);
    expect(h.order('order-1').status).toBe('submitted');
  });

  /** Another bot of the wallet left an order behind and has no session. */
  async function otherOwner() {
    const h = setup([dailyBot(), interrupted('owner')]);
    await h.send(h.bot('owner'));
    advance(MINUTE);
    return h;
  }

  it('resolves the order of another bot that would block the allocation', async () => {
    const h = await otherOwner();
    h.live.reconcile.mockImplementation(async (bot) => {
      if (bot.id === 'owner') await h.expire('order-1');
    });
    await controller.startBot('bot-1');
    expect(h.live.reconcile.mock.calls.map(([bot]) => bot.id)).toEqual(['bot-1', 'owner']);
    expect(h.bot().status).toBe('running');
    expect(h.order('order-1').status).toBe('failed');
  });

  it('reconciles the owner once per automatic run, however many bots wait for it', async () => {
    const h = setup([interrupted(), interrupted('owner'), interrupted('third')]);
    await h.send(h.bot('owner'));
    await controller.initialize();
    const owner = () => h.live.reconcile.mock.calls.filter(([bot]) => bot.id === 'owner').length;
    expect(await controller.continueRuns()).toEqual([]);
    expect(owner()).toBe(1);
    // The ledger still refused the two bots without an order of their own.
    expect(h.live.authorize.mock.calls.map(([bot]) => bot.id)).toEqual(['bot-1', 'third']);
    h.live.reconcile.mockImplementation(async (bot) => {
      if (bot.id === 'owner' && h.order('order-1').status === 'submitted') await h.expire('order-1');
    });
    advance(PENDING_RECONCILE_MS);
    expect(await controller.continueRuns()).toEqual(['bot-1', 'owner', 'third']);
    expect(owner()).toBe(2);
  });

  it.each(['fill', 'failOnChain', 'expire', 'release'] as const)(
    'resolves the order of a bot the user paused, without continuing that bot: %s',
    async (resolve) => {
      const h = setup([interrupted(), interrupted('owner'), interrupted('third')]);
      await h.send(h.bot('owner'), {}, resolve !== 'release');
      await controller.initialize();
      await controller.pauseBot('owner');
      const reconciled = () => h.live.reconcile.mock.calls.map(([bot]) => bot.id);
      // The scan is slow. The limit counts from its end, so the next bot of the same run does not repeat it.
      h.live.reconcile.mockImplementationOnce(async () => void advance(PENDING_RECONCILE_MS + 1));
      expect(await controller.continueRuns()).toEqual([]);
      expect(reconciled()).toEqual(['owner']);
      // Another focus or reconnect right away adds no scan.
      expect(await controller.continueRuns()).toEqual([]);
      expect(reconciled()).toEqual(['owner']);
      expect(pausedByUser(h.bot('owner'))).toBe(true);

      await controller.tick();
      advance(PENDING_RECONCILE_MS);
      h.live.reconcile.mockImplementationOnce(() => h[resolve]('order-1'));
      expect(await controller.continueRuns()).toEqual(['bot-1', 'third']);
      expect(reconciled()).toEqual(['owner', 'owner']);
      expect(pausedByUser(h.bot('owner'))).toBe(true);
      expect(continuesOnItsOwn(h.bot('owner'), h.context())).toBe(false);
      await h.reopen();
      expect(await controller.continueRuns()).toEqual(['bot-1', 'third']);
      expect(pausedByUser(h.bot('owner'))).toBe(true);
    }
  );

  it('a manual Start checks the account again without waiting for the limit', async () => {
    const h = setup([interrupted(), interrupted('owner')]);
    await h.send(h.bot('owner'));
    await controller.initialize();
    await controller.pauseBot('owner');
    expect(await controller.continueRuns()).toEqual([]);
    h.live.reconcile.mockImplementation(async (bot) => {
      if (bot.id === 'owner') await h.expire('order-1');
    });
    await controller.startBot('bot-1', { continueRun: true });
    expect(h.bot().status).toBe('running');
    expect(pausedByUser(h.bot('owner'))).toBe(true);
  });

  it.each([undefined, new Error('disconnected'), new Error('bots.errors.receipt')])(
    'is still refused by the ledger when that order stays unresolved (%s)',
    async (failure) => {
      const h = await otherOwner();
      h.live.reconcile.mockImplementation(async (bot) => {
        if (bot.id === 'owner' && failure) throw failure;
      });
      await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.pending');
      expect(h.live.authorize).toHaveBeenCalledOnce();
      expect(h.bot().status).toBe('idle');
      expect(h.order('order-1').status).toBe('submitted');
      expect(controller.sessionActiveIds.value).toEqual([]);
    }
  );
});

/** What another tab of this browser can store about the bot while this tab still works on it. */
const DECISIONS = [
  ['a pause by the user', 'paused', (h: ReturnType<typeof setup>) => h.storage.pauseBot!('bot-1', 'user')],
  ['a stop', 'stopped', (h: ReturnType<typeof setup>) => h.storage.stopBot('bot-1')],
  ['a flag', 'attention', (h: ReturnType<typeof setup>) => h.storage.flagBot!('bot-1', 'bots.errors.receipt')],
] as const;
const errorsOf = (bot: BotDefinition) =>
  bot.activity.filter((item) => item.kind === 'error').map((item) => item.message);

describe('Continue while another tab decides about the bot', () => {
  const sessionPaused = (): BotDefinition => ({
    ...interrupted(),
    status: 'paused',
    activity: [{ id: 'slept', timestamp: START - MINUTE, kind: 'status', message: 'bots.events.sessionPaused' }],
  });
  const userPaused = (): BotDefinition => ({
    ...interrupted(),
    status: 'paused',
    activity: [{ id: 'pressed', timestamp: START - MINUTE, kind: 'status', message: 'bots.events.paused' }],
  });
  /** Continue a bot whose own order is settled by the check, together with whatever else happens during it. */
  async function during(bot: BotDefinition, happens: (h: ReturnType<typeof setup>) => Promise<unknown>, sent = true) {
    // The order was sent while the bot ran, before any pause.
    const h = setup([interrupted()]);
    await h.send(h.bot(), {}, sent);
    h.edit((stored) => void Object.assign(stored, { status: bot.status, activity: bot.activity }));
    await controller.initialize();
    advance(MINUTE);
    let stored: BotDefinition | undefined;
    h.live.reconcile.mockImplementationOnce(async () => {
      await happens(h);
      stored = structuredClone(h.bot());
    });
    return { h, stored: () => stored! };
  }

  it.each(
    DECISIONS.flatMap(([name, status, decide]) => [
      [name, 'Continue', status, decide] as const,
      [name, 'automatic continuation', status, decide] as const,
    ])
  )('%s wins over a run that was only interrupted: %s', async (_name, path, status, decide) => {
    const { h, stored } = await during(interrupted(), async (current) => {
      await current.expire('order-1');
      await decide(current);
    });
    if (path === 'Continue')
      await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.session');
    else expect(await controller.continueRuns()).toEqual([]);
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.bot().status).toBe(status);
    expect(h.bot()).toEqual(stored());
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe(path === 'Continue' ? 'bots.errors.session' : '');
    expect(await controller.continueRuns()).toEqual([]);
  });

  // A record that the session paused may continue by itself, so only the comparison with the first read refuses here.
  it('a pause of the session that is stored meanwhile refuses this continuation, and the next check continues', async () => {
    const { h, stored } = await during(interrupted(), async (current) => {
      await current.expire('order-1');
      expect(await current.storage.pauseBot!('bot-1', 'session')).toBe('paused');
    });
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.bot()).toEqual(stored());
    expect(messages(h.bot())[0]).toBe('bots.events.sessionPaused');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(await controller.continueRuns()).toEqual(['bot-1']);
  });

  it('the pause of the user wins also when the session had paused the run before, so the status is the same', async () => {
    const { h, stored } = await during(sessionPaused(), async (current) => {
      await current.expire('order-1');
      expect(await current.storage.pauseBot!('bot-1', 'user')).toBe('paused');
    });
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.session');
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(pausedByUser(h.bot())).toBe(true);
    expect(h.bot()).toEqual(stored());
    // The user can still continue the bot: nothing changes during this check.
    await controller.tick();
    await controller.startBot('bot-1', { continueRun: true });
    expect(h.bot().status).toBe('running');
  });

  it.each(
    (['fill', 'failOnChain', 'expire', 'release'] as const).flatMap((resolve) => [
      [resolve, 'running', interrupted] as const,
      [resolve, 'paused by the session', sessionPaused] as const,
      [resolve, 'paused by the user', userPaused] as const,
    ])
  )('goes on when the check only settles the order: %s, %s', async (resolve, _name, record) => {
    const { h, stored } = await during(record(), (current) => current[resolve]('order-1'), resolve !== 'release');
    await controller.startBot('bot-1', { continueRun: true });
    expect(controller.error.value).toBe('');
    expect(stored().status).toBe(record().status);
    expect(h.bot()).toMatchObject({ status: 'running', sessionExpiresAt: START + 12 * 60 * MINUTE });
    expect(h.bot().portfolio).toEqual(stored().portfolio);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });
});

describe('a failure in a tick after another tab decided about the bot', () => {
  const FAILURE = 'bots.errors.network';
  /** Two bots with a run in this tab. `bot-1` has the last turn of a tick, after a purchase of the other bot. */
  async function twoRuns() {
    const h = setup([dailyBot('other'), dailyBot()]);
    h.live.execute.mockImplementationOnce(async (bot) => void (await h.fill(await h.send(bot))));
    await controller.startBot('other');
    await controller.startBot('bot-1');
    h.live.stop.mockClear();
    const save = vi.spyOn(h.storage, 'saveBot');
    const flag = vi.spyOn(h.storage, 'flagBot');
    return { ...h, save, flag };
  }
  /** The next price read of `bot-1` fails, after this. */
  function failingRead(h: ReturnType<typeof setup>, before: () => Promise<unknown>) {
    const read = h.market.getMockImplementation()!;
    h.market.mockImplementationOnce(read).mockImplementationOnce(async () => {
      await before();
      throw new Error(FAILURE);
    });
  }
  /** A guarded Smart run that holds a lot and is due for its next decision. */
  async function heldLot() {
    const h = setup([smartBot()]);
    await controller.startBot('bot-1', { continueRun: true });
    h.live.execute.mockImplementationOnce(
      async (current, proposal) => void (await h.fill(await h.send(current, purchase(proposal))))
    );
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
    // The purchase is an hour old, so the bot is due again.
    h.edit((bot) => void (bot.state.lastTradeAt -= 60 * MINUTE));
    advance(MINUTE);
    return h;
  }

  it.each(DECISIONS)('keeps %s, writes nothing and shows the failure', async (_name, status, decide) => {
    const h = await twoRuns();
    let stored: BotDefinition | undefined;
    failingRead(h, async () => {
      await decide(h);
      stored = structuredClone(h.bot());
      h.save.mockClear();
      h.flag.mockClear();
    });
    await controller.tick();
    expect(stored!.status).toBe(status);
    expect(h.bot()).toEqual(stored);
    expect(h.save).not.toHaveBeenCalled();
    expect(h.flag).not.toHaveBeenCalled();
    expect(controller.error.value).toBe(FAILURE);
    // Only this bot's run ends here, and the page shows what is stored.
    expect(controller.sessionActiveIds.value).toEqual(['other']);
    expect(h.live.stop.mock.calls).toEqual([['bot-1']]);
    expect(controller.bots.value.find((bot) => bot.id === 'bot-1')!.status).toBe(status);
    expect(h.bot('other').status).toBe('running');
  });

  it.each(DECISIONS)('keeps %s that is stored just before the flag', async (_name, status, decide) => {
    const h = await twoRuns();
    const flagBot = h.ledger.flagBot!;
    let stored: BotDefinition | undefined;
    failingRead(h, async () => undefined);
    h.flag.mockImplementationOnce(async (...args) => {
      await decide(h);
      stored = structuredClone(h.bot());
      return flagBot(...args);
    });
    await controller.tick();
    expect(h.flag.mock.calls[0]).toEqual(['bot-1', FAILURE, { onlyRunning: true }]);
    expect(stored!.status).toBe(status);
    expect(h.bot()).toEqual(stored);
    expect(controller.error.value).toBe(FAILURE);
    expect(controller.sessionActiveIds.value).toEqual(['other']);
  });

  it('flags a run that nobody else touched, once', async () => {
    const h = await twoRuns();
    failingRead(h, async () => undefined);
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual([FAILURE]);
    expect(controller.error.value).toBe(FAILURE);
    expect(controller.sessionActiveIds.value).toEqual(['other']);
    expect(controller.bots.value.find((bot) => bot.id === 'bot-1')!.status).toBe('attention');
  });

  it.each([
    ['a run', 'attention', undefined, [FAILURE]],
    ['no bot that the user paused meanwhile', 'paused', DECISIONS[0][2], []],
  ] as const)('flags %s by a read and a save when the one-step flag fails', async (_name, status, decide, logged) => {
    const h = await twoRuns();
    failingRead(h, async () => undefined);
    h.flag.mockImplementationOnce(async () => {
      await decide?.(h);
      throw new Error('bots.errors.storage');
    });
    await controller.tick();
    expect(h.bot().status).toBe(status);
    expect(errorsOf(h.bot())).toEqual(logged);
    expect(controller.error.value).toBe(FAILURE);
  });

  it('keeps the chart point of the held lot when it flags the run', async () => {
    const h = await heldLot();
    const before = structuredClone(h.bot());
    h.market.mockRejectedValueOnce(new Error(FAILURE));
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual([FAILURE]);
    expect(before.equity.at(-1)!.timestamp).toBe(START);
    expect(h.bot().equity.at(-1)!.timestamp).toBe(START + MINUTE);
    expect(h.bot().portfolio).toEqual(before.portfolio);
  });

  it('that chart point does not undo a pause of the user which is stored just before it', async () => {
    const h = await heldLot();
    h.market.mockRejectedValueOnce(new Error(FAILURE));
    h.beforeNextSave(() => h.storage.pauseBot!('bot-1', 'user'));
    await controller.tick();
    expect(h.bot().status).toBe('paused');
    expect(pausedByUser(h.bot())).toBe(true);
    expect(errorsOf(h.bot())).toEqual([]);
    expect(controller.error.value).toBe(FAILURE);
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('flags the run also when that chart point cannot be saved', async () => {
    const h = await heldLot();
    const { equity } = structuredClone(h.bot());
    h.market.mockRejectedValueOnce(new Error(FAILURE));
    vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error('bots.errors.stale'));
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual([FAILURE]);
    expect(h.bot().equity).toEqual(equity);
    expect(controller.error.value).toBe(FAILURE);
  });

  it.each([
    ['a pause by the user', 'paused', DECISIONS[0][2]],
    ['a stop', 'stopped', DECISIONS[1][2]],
    ['nothing', 'attention', undefined],
  ] as const)(
    'adds the fault that the executor could not store after %s in another tab, and keeps that decision',
    async (_name, status, decide) => {
      const h = await twoRuns();
      h.live.execute.mockImplementationOnce(async () => {
        await decide?.(h);
        throw new BotFlagged('bots.errors.intent', false);
      });
      await controller.tick();
      expect(h.live.execute.mock.calls.map(([bot]) => bot.id)).toEqual(['other', 'bot-1']);
      expect(h.bot().status).toBe(status);
      expect(pausedByUser(h.bot())).toBe(status === 'paused');
      expect(errorsOf(h.bot())).toEqual(['bots.errors.intent']);
      expect(controller.error.value).toBe('bots.errors.intent');
      expect(controller.sessionActiveIds.value).toEqual(['other']);
    }
  );

  it('only ends the run and reads the list again when the executor has flagged a running record', async () => {
    const h = await heldLot();
    const save = vi.spyOn(h.storage, 'saveBot');
    let stored: BotDefinition | undefined;
    h.market.mockImplementationOnce(async () => {
      // As the executor does for an ordinary failure before it sends anything.
      expect(await h.storage.flagBot!('bot-1', FAILURE, { onlyRunning: true })).toBe('flagged');
      stored = structuredClone(h.bot());
      save.mockClear();
      throw new BotFlagged(FAILURE, true);
    });
    await controller.tick();
    expect(stored!.status).toBe('attention');
    expect(errorsOf(stored!)).toEqual([FAILURE]);
    // Nothing is added to it, not even a chart point of the held lot.
    expect(h.bot()).toEqual(stored);
    expect(save).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe(FAILURE);
    expect(controller.bots.value[0].status).toBe('attention');
  });
});

describe('who a stored pause belongs to', () => {
  /** A run in this tab, and what this tab does to pause it by itself. */
  async function run() {
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    const full = vi.spyOn(h.storage, 'saveBot');
    const pause = vi.spyOn(h.storage, 'pauseBot');
    return { ...h, full, pause };
  }
  const offline = async (h: Awaited<ReturnType<typeof run>>) => {
    window.dispatchEvent(new Event('offline'));
    await vi.waitFor(() => expect(h.pause.mock.settledResults.at(-1)?.type).toBe('fulfilled'));
  };
  const disconnected = async (h: Awaited<ReturnType<typeof run>>) => {
    h.deps.agent.status().wallet.connected = false;
    await controller.tick();
    h.deps.agent.status().wallet.connected = true;
  };
  const sessionPauses = [
    ['a lost connection', offline],
    ['a tick without the wallet', disconnected],
  ] as const;

  it.each(sessionPauses)('%s pauses for the session, which then continues by itself', async (_name, pauseHere) => {
    const h = await run();
    await pauseHere(h);
    expect(h.pause.mock.calls).toEqual([['bot-1', 'session']]);
    expect(h.full).not.toHaveBeenCalled();
    expect(h.bot().status).toBe('paused');
    expect(messages(h.bot())[0]).toBe('bots.events.sessionPaused');
    expect(pausedByUser(h.bot())).toBe(false);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(await controller.continueRuns()).toEqual(['bot-1']);
  });

  it.each(
    sessionPauses.flatMap(([name, pauseHere]) => DECISIONS.map((item) => [name, item[0], item[2], pauseHere] as const))
  )('%s changes nothing after %s in another tab', async (_name, _decision, decide, pauseHere) => {
    const h = await run();
    let stored: BotDefinition | undefined;
    h.beforeNextPause(async () => {
      await decide(h);
      stored = structuredClone(h.bot());
    });
    await pauseHere(h);
    expect(h.pause.mock.calls[0]).toEqual(['bot-1', 'session']);
    expect(stored).toBeDefined();
    expect(h.bot()).toEqual(stored);
    expect(h.full).not.toHaveBeenCalled();
    expect(await controller.continueRuns()).toEqual([]);
  });

  const over = async (h: Awaited<ReturnType<typeof run>>) => {
    h.edit((bot) => void (bot.sessionExpiresAt = Date.now()));
    await controller.tick();
  };
  it.each([
    ['its wallet is gone', disconnected, ['bot-1']],
    ['its time is over', over, []],
  ] as const)('a tick stores its own pause at the second try when %s', async (_name, pauseHere, continued) => {
    const h = await run();
    h.pause.mockRejectedValueOnce(new Error('bots.errors.storage'));
    await pauseHere(h);
    expect(h.pause.mock.calls).toEqual([
      ['bot-1', 'session'],
      ['bot-1', 'session'],
    ]);
    expect(h.bot().status).toBe('paused');
    expect(messages(h.bot())).toEqual(['bots.events.sessionPaused']);
    expect(controller.error.value).toBe('');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(await controller.continueRuns()).toEqual(continued);
  });

  it('a tick that cannot store its own pause twice flags the bot and says so', async () => {
    const h = await run();
    h.pause.mockRejectedValueOnce(new Error('bots.errors.storage')).mockRejectedValueOnce(new Error('db failed'));
    await disconnected(h);
    expect(h.pause).toHaveBeenCalledTimes(2);
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual(['bots.errors.operation']);
    expect(controller.error.value).toBe('bots.errors.operation');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('Pause takes over a pause of the session, so nothing continues the run', async () => {
    const h = await run();
    await offline(h);
    expect(continuesOnItsOwn(h.bot(), h.context())).toBe(true);
    h.pause.mockClear();
    await controller.pauseBot('bot-1');
    // The second call looks once more whether the record shows the user's pause.
    expect(h.pause.mock.calls).toEqual([
      ['bot-1', 'user'],
      ['bot-1', 'user'],
    ]);
    expect(h.full).not.toHaveBeenCalled();
    expect(pausedByUser(h.bot())).toBe(true);
    expect(pauses(h.bot())).toBe(1);
    expect(controller.bots.value[0]).toEqual(h.bot());
    expect(await controller.continueRuns()).toEqual([]);
  });

  it('a Stop that a later Stop replaced stores no pause of its own', async () => {
    const h = await run();
    await Promise.all([controller.stopBot('bot-1'), controller.stopBot('bot-1')]);
    // Both calls are the later Stop's: its pause, and its second look.
    expect(h.pause.mock.calls).toEqual([
      ['bot-1', 'user'],
      ['bot-1', 'user'],
    ]);
    expect(pauses(h.bot())).toBe(1);
    expect(h.bot().status).toBe('stopped');
  });

  it('Pause marks the record again when another writer replaced it right after the pause', async () => {
    const h = await run();
    const stale = structuredClone(h.bot());
    h.pause.mockImplementationOnce(async (...args) => {
      const result = await h.ledger.pauseBot!(...args);
      advance(1);
      // A tab with an older release of the app saves its session pause as a whole record.
      const entry = {
        id: 'slept',
        timestamp: Date.now(),
        kind: 'status',
        message: 'bots.events.sessionPaused',
      } as const;
      await h.ledger.saveBot({ ...stale, status: 'paused', activity: [entry, ...stale.activity] });
      expect(pausedByUser(h.bot())).toBe(false);
      return result;
    });
    await controller.pauseBot('bot-1');
    expect(pausedByUser(h.bot())).toBe(true);
    expect(await controller.continueRuns()).toEqual([]);
  });

  it.each(PAUSE_PATHS)(
    'Pause is not sorted below an older entry after the clock was set back, stored %s',
    async (_path, prepare) => {
      const slept = {
        id: 'slept',
        timestamp: START + 60 * MINUTE,
        kind: 'status',
        message: 'bots.events.sessionPaused',
      };
      const h = prepare(setup([{ ...interrupted(), activity: [slept] as BotDefinition['activity'] }]));
      await controller.initialize();
      await controller.pauseBot('bot-1');
      expect(h.bot().activity.slice(0, 2)).toMatchObject([
        { kind: 'status', message: 'bots.events.paused', timestamp: START + 60 * MINUTE + 1 },
        { id: 'slept' },
      ]);
      expect(pausedByUser(h.bot())).toBe(true);
      expect(await controller.continueRuns()).toEqual([]);
    }
  );
});

const UNAVAILABLE = 'bots.errors.storage';
type Step = 'listBots' | 'listOrders' | 'saveBot' | 'saveGoalProgress' | 'pauseBot' | 'stopBot' | 'flagBot';
/** These steps of the ledger fail until the returned function is called. A step that it does not offer is left out. */
function unavailable(h: Pick<ReturnType<typeof setup>, 'storage'>, ...steps: Step[]) {
  const failing = steps
    .filter((step) => h.storage[step])
    .map((step) => vi.spyOn(h.storage as Required<typeof h.storage>, step).mockRejectedValue(new Error(UNAVAILABLE)));
  return () => failing.forEach((spy) => void spy.mockRestore());
}
/** The page's own check, half a minute later. */
const nextCheck = () => {
  advance(30_000);
  return controller.continueRuns();
};
const CLOCKS = [
  ['on the timer', undefined],
  ['on blocks', 1_000],
] as const;
/** Ticks at any time from now, with the number of the block that is final then, or without one as from the timer. */
const clock = (first?: number) => {
  const start = Date.now();
  return (ms = 0) => {
    advance(ms);
    return controller.tick(first && first + Math.floor((Date.now() - start) / 6_000));
  };
};

describe('a Pause or a Stop that could not be stored', () => {
  const press = { Pause: () => controller.pauseBot('bot-1'), Stop: () => controller.stopBot('bot-1') };
  /** A run whose button was pressed while the ledger took no pause and no stop. Its record still says `running`. */
  async function pressed(
    button: keyof typeof press,
    { bots = [dailyBot()], prepare = (h: ReturnType<typeof setup>) => h } = {}
  ) {
    const h = prepare(setup(bots));
    await controller.initialize();
    await controller.startBot('bot-1');
    const recover = unavailable(h, h.storage.pauseBot ? 'pauseBot' : 'saveBot', 'stopBot');
    await expect(press[button]()).rejects.toThrow(UNAVAILABLE);
    expect(h.bot().status).toBe('running');
    expect(controller.sessionActiveIds.value).toEqual([]);
    h.live.authorize.mockClear();
    return { ...h, recover };
  }

  it.each(
    (['Pause', 'Stop'] as const).flatMap((button) =>
      PAUSE_PATHS.map(([name, prepare]) => [button, name, prepare] as const)
    )
  )('%s is not undone, and is stored as soon as the ledger works again, %s', async (button, _path, prepare) => {
    const h = await pressed(button, { prepare });
    // By its record alone the run would continue.
    expect(continuesOnItsOwn(h.bot(), h.context())).toBe(true);
    expect(await nextCheck()).toEqual([]);
    await controller.tick();
    expect(await nextCheck()).toEqual([]);
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'running', activity: [] });
    expect(controller.busy.value).toBe(false);
    h.recover();
    expect(await nextCheck()).toEqual([]);
    expect(pausedByUser(h.bot())).toBe(true);
    expect(messages(h.bot())).toEqual(['bots.events.paused']);
    expect(controller.bots.value[0].status).toBe('paused');
    // The stored pause decides from here on.
    expect(await controller.continueRuns()).toEqual([]);
    expect(messages(h.bot())).toEqual(['bots.events.paused']);
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it.each([
    ['Pause', 'the bot list cannot be read', ['listBots']],
    ['Stop', 'the bot list cannot be read', ['listBots']],
  ] as const)('%s counts from the click, also when %s', async (button, _name, steps) => {
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    const recover = unavailable(h, ...steps);
    await expect(press[button]()).rejects.toThrow(UNAVAILABLE);
    recover();
    expect(h.bot().status).toBe('running');
    expect(await nextCheck()).toEqual([]);
    expect(pausedByUser(h.bot())).toBe(true);
    expect(h.live.authorize).toHaveBeenCalledOnce();
  });

  it('a paper bot whose Stop failed is paused at the next check instead of continuing', async () => {
    const h = setup([dailyBot('bot-1', { mode: 'paper' })]);
    await controller.initialize();
    await controller.startBot('bot-1');
    const recover = unavailable(h, 'stopBot');
    await expect(controller.stopBot('bot-1')).rejects.toThrow(UNAVAILABLE);
    expect(h.bot().status).toBe('running');
    recover();
    expect(await nextCheck()).toEqual([]);
    expect(pausedByUser(h.bot())).toBe(true);
  });

  it('is stored without a node, and the other bots continue meanwhile', async () => {
    const h = await pressed('Pause', { bots: [dailyBot(), interrupted('other')] });
    expect(await nextCheck()).toEqual(['other']);
    expect(h.bot().status).toBe('running');
    h.deps.agent.status().node.connected = false;
    h.recover();
    expect(await nextCheck()).toEqual([]);
    expect(pausedByUser(h.bot())).toBe(true);
  });

  it('is given up when the stored record no longer allows it', async () => {
    const h = await pressed('Pause');
    h.recover();
    await h.ledger.flagBot!('bot-1', 'bots.errors.receipt');
    const stored = structuredClone(h.bot());
    const pause = vi.spyOn(h.storage, 'pauseBot');
    expect(await nextCheck()).toEqual([]);
    expect(await nextCheck()).toEqual([]);
    expect(pause.mock.calls).toEqual([['bot-1', 'user']]);
    expect(h.bot()).toEqual(stored);
  });

  it('is replaced by a manual Continue', async () => {
    const h = await pressed('Pause');
    await controller.startBot('bot-1', { continueRun: true });
    h.recover();
    const pause = vi.spyOn(h.storage, 'pauseBot');
    expect(await nextCheck()).toEqual([]);
    expect(pause).not.toHaveBeenCalled();
    expect(h.bot().status).toBe('running');
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
    // Nothing is left of the old decision: a later interruption continues by itself again.
    window.dispatchEvent(new Event('offline'));
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    await h.fill('order-1');
    expect(await controller.continueRuns()).toEqual(['bot-1']);
  });

  it('stays in force when a manual Continue is refused', async () => {
    const h = await pressed('Pause');
    h.live.authorize.mockRejectedValueOnce(new Error('bots.errors.wallet'));
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.wallet');
    expect(await nextCheck()).toEqual([]);
    h.recover();
    expect(await nextCheck()).toEqual([]);
    expect(pausedByUser(h.bot())).toBe(true);
    expect(h.live.authorize).toHaveBeenCalledOnce();
  });

  it('lets no manual Continue begin while it is being stored', async () => {
    const h = await pressed('Pause');
    h.recover();
    const pause = gate();
    h.beforeNextPause(() => pause.opened);
    const check = controller.continueRuns();
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.busy');
    pause.open();
    expect(await check).toEqual([]);
    expect(pausedByUser(h.bot())).toBe(true);
    expect(controller.busy.value).toBe(false);
    await controller.startBot('bot-1', { continueRun: true });
    expect(h.bot().status).toBe('running');
  });

  it.each([
    ['a Stop that went through after all', dailyBot(), () => controller.stopBot('bot-1')],
    ['Delete', dailyBot('bot-1', { mode: 'paper' }), () => controller.deleteBot('bot-1')],
  ])('ends with %s', async (_name, bot, end) => {
    const h = setup([bot]);
    await controller.initialize();
    await controller.startBot('bot-1');
    unavailable(h, 'pauseBot');
    await expect(controller.pauseBot('bot-1')).rejects.toThrow(UNAVAILABLE);
    await end();
    const pause = vi.mocked(h.storage.pauseBot!).mockClear();
    expect(await nextCheck()).toEqual([]);
    expect(pause).not.toHaveBeenCalled();
    expect(h.bot()?.status).toBe(bot.mode === 'live' ? 'stopped' : undefined);
  });

  it('is not kept for a bot that turns out to belong to a campaign', async () => {
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    h.edit((bot) => void (bot.discoveryCampaignId = 'campaign-1'));
    await expect(controller.stopBot('bot-1')).rejects.toThrow('bots.discovery.memberNote');
    const pause = vi.spyOn(h.storage, 'pauseBot');
    expect(await nextCheck()).toEqual([]);
    expect(pause).not.toHaveBeenCalled();
    expect(h.bot().status).toBe('running');
  });
});

describe('a Pause whose second look at the record fails', () => {
  it.each(PAUSE_PATHS)('is stored and reported as done, and the page shows it, %s', async (_path, prepare) => {
    const h = prepare(setup([dailyBot()]));
    await controller.initialize();
    await controller.startBot('bot-1');
    if (h.storage.pauseBot)
      vi.spyOn(h.storage, 'pauseBot')
        .mockImplementationOnce(h.ledger.pauseBot!)
        .mockRejectedValueOnce(new Error(UNAVAILABLE));
    else {
      const save = h.ledger.saveBot;
      vi.spyOn(h.storage, 'saveBot').mockImplementationOnce(async (...args) => {
        await save(...args);
        vi.spyOn(h.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));
      });
    }
    await controller.pauseBot('bot-1');
    expect(controller.error.value).toBe('');
    expect(pausedByUser(h.bot())).toBe(true);
    expect(controller.bots.value[0]).toEqual(h.bot());
    expect(await nextCheck()).toEqual([]);
    expect(pauses(h.bot())).toBe(1);
    // The transaction has answered that the pause is stored, so nothing is left to try again.
    if (h.storage.pauseBot) expect(h.storage.pauseBot).toHaveBeenCalledTimes(2);
  });

  it('is stored once more at the next check when a full save was replaced before that look', async () => {
    const h = withoutPauseTransaction(setup([dailyBot()]));
    await controller.initialize();
    await controller.startBot('bot-1');
    vi.spyOn(h.storage, 'saveBot').mockImplementationOnce(async (bot) => {
      await h.ledger.saveBot(bot);
      // As when an order that is taken back at this moment logs its release.
      h.edit((stored) => {
        const entry = {
          id: 'released',
          timestamp: Date.now() + 1,
          kind: 'status',
          message: 'bots.events.sessionPaused',
        };
        stored.activity.unshift(entry as BotDefinition['activity'][number]);
      });
      vi.spyOn(h.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));
    });
    await controller.pauseBot('bot-1');
    expect(continuesOnItsOwn(h.bot(), h.context())).toBe(true);
    expect(await nextCheck()).toEqual([]);
    expect(pausedByUser(h.bot())).toBe(true);
    expect(h.live.authorize).toHaveBeenCalledOnce();
  });
});

describe('a failure in a turn while the ledger does not work', () => {
  const FAILURE = 'bots.errors.network';
  /** `bot-1` fails in its turn; `other` has its turn after it. `fail` runs right before the failure. */
  async function failingTurn(failure: Error, fail: (h: ReturnType<typeof setup>) => unknown, bot = dailyBot()) {
    const h = setup([bot, dailyBot('other', { mode: 'paper' })]);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.startBot('other');
    // The other bot has nothing to do.
    h.edit((stored) => void (stored.state.lastEvaluatedAt = Date.now() + DAY), 'other');
    h.live.authorize.mockClear();
    const run = async () => {
      await fail(h);
      throw failure;
    };
    if (failure instanceof BotFlagged) h.live.execute.mockImplementationOnce(run);
    else h.market.mockImplementationOnce(run);
    await controller.tick();
    // Only this run ends, and the page shows the reason, whatever failed while it was handled.
    expect(controller.sessionActiveIds.value).toEqual(['other']);
    expect(controller.error.value).toBe(failure.message);
    expect(h.bot('other').status).toBe('running');
    return h;
  }
  const once = (h: ReturnType<typeof setup>) =>
    vi.spyOn(h.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));

  it.each([
    ['an ordinary failure', new Error(FAILURE), { onlyRunning: true }],
    ['a fault that the executor could not store', new BotFlagged('bots.errors.intent', false), {}],
  ] as const)('stores %s without the record when that cannot be read', async (_name, failure, options) => {
    const h = await failingTurn(failure, (current) => {
      vi.spyOn(current.storage, 'flagBot');
      once(current);
    });
    expect(vi.mocked(h.storage.flagBot!).mock.calls).toEqual([['bot-1', failure.message, options]]);
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual([failure.message]);
    expect(await nextCheck()).toEqual([]);
    expect(h.live.authorize).not.toHaveBeenCalled();
  });

  it.each([
    ['an ordinary failure', new Error(FAILURE), []],
    ['a fault of the executor', new BotFlagged('bots.errors.intent', false), ['bots.errors.intent']],
  ] as const)(
    'keeps a pause that another tab stored, although the record cannot be read: %s',
    async (_name, failure, logged) => {
      const h = await failingTurn(failure, async (current) => {
        await current.ledger.pauseBot!('bot-1', 'user');
        once(current);
      });
      expect(pausedByUser(h.bot())).toBe(true);
      expect(errorsOf(h.bot())).toEqual(logged);
    }
  );

  it.each([
    ['nothing can be read or written', ['listBots', 'flagBot', 'saveBot']],
    ['nothing can be written', ['flagBot', 'saveBot']],
  ] as const)('does not continue the bot while its fault is not stored: %s', async (_name, steps) => {
    let recover!: () => void;
    const h = await failingTurn(new BotFlagged('bots.errors.intent', false), (current) => {
      recover = unavailable(current, ...steps);
    });
    expect(h.bot().status).toBe('running');
    expect(errorsOf(h.bot())).toEqual([]);
    // The page reads the list again before this check, so only the writes still fail here.
    recover();
    recover = unavailable(h, 'flagBot', 'saveBot');
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().status).toBe('running');
    recover();
    controller.error.value = '';
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual(['bots.errors.intent']);
    expect(controller.error.value).toBe('bots.errors.intent');
    expect(controller.bots.value.find((bot) => bot.id === 'bot-1')!.status).toBe('attention');
    // It is stored, so nothing is tried again.
    const flag = vi.spyOn(h.storage, 'flagBot');
    expect(await nextCheck()).toEqual([]);
    expect(flag).not.toHaveBeenCalled();
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.live.execute).toHaveBeenCalledOnce();
  });

  it('stores an ordinary failure later only where the run is still open', async () => {
    let recover!: () => void;
    const h = await failingTurn(new Error(FAILURE), (current) => {
      recover = unavailable(current, 'flagBot', 'saveBot');
    });
    recover();
    await h.ledger.pauseBot!('bot-1', 'user');
    const stored = structuredClone(h.bot());
    expect(await nextCheck()).toEqual([]);
    expect(h.bot()).toEqual(stored);
    const flag = vi.spyOn(h.storage, 'flagBot');
    expect(await nextCheck()).toEqual([]);
    expect(flag).not.toHaveBeenCalled();
  });

  it('keeps both a pause and a fault that could not be stored', async () => {
    let recover!: () => void;
    let paused!: Promise<string>;
    const h = await failingTurn(new BotFlagged('bots.errors.intent', false), async (current) => {
      recover = unavailable(current, 'pauseBot', 'flagBot', 'saveBot');
      paused = controller.pauseBot('bot-1').then(
        () => 'paused',
        (failure: Error) => failure.message
      );
      expect(await paused).toBe(UNAVAILABLE);
    });
    expect(h.bot().status).toBe('running');
    recover();
    expect(await nextCheck()).toEqual([]);
    expect(pausedByUser(h.bot())).toBe(true);
    expect(errorsOf(h.bot())).toEqual(['bots.errors.intent']);
  });

  it.each([
    ['still open', false],
    ['final by then', true],
  ])('a rejected order that could not be recorded holds its bot while the order is %s', async (_name, final) => {
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.tick();
    expect(h.order('order-1').status).toBe('submitted');
    advance(PENDING_RECONCILE_MS);
    const recover = unavailable(h, 'flagBot', 'saveBot');
    h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.receipt'));
    await controller.tick();
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe('bots.errors.receipt');
    expect(h.bot().status).toBe('running');
    recover();
    if (final) await h.fill('order-1');
    // A fault of an order that is over says nothing about the run any more.
    expect(await nextCheck()).toEqual(final ? ['bot-1'] : []);
    expect(h.bot().status).toBe(final ? 'running' : 'attention');
    expect(errorsOf(h.bot())).toEqual(final ? [] : ['bots.errors.receipt']);
  });

  it.each([
    ['its record cannot be read', (h: ReturnType<typeof setup>) => void once(h)],
    ['its record cannot be saved', (h: ReturnType<typeof setup>) => void unavailable(h, 'saveBot')],
  ])('ends only the run of a paper bot and stores nothing when %s', async (_name, fail) => {
    let stored: BotDefinition | undefined;
    const h = await failingTurn(
      new Error(FAILURE),
      (current) => {
        stored = structuredClone(current.bot());
        fail(current);
      },
      dailyBot('bot-1', { mode: 'paper' })
    );
    expect(h.bot()).toEqual(stored);
  });

  it('ends only the run of a finished goal whose result could not be stored', async () => {
    const goal = { title: 'Grow', targetReturnPercent: '5', maxLossPercent: '5', durationMs: 12 * 60 * MINUTE };
    const goalState = {
      startedAt: START,
      baselineValue: '11',
      lastValue: '11',
      returnPercent: '0',
      outcome: 'active',
    } as const;
    const h = await failingTurn(
      new BotFlagged('bots.errors.goalComplete', false),
      (current) => {
        current.edit((bot) => void Object.assign(bot.goalState!, { lastValue: '9', returnPercent: '-18.18' }));
        vi.spyOn(current.storage, 'saveGoalProgress').mockRejectedValue(new Error(UNAVAILABLE));
      },
      dailyBot('bot-1', { goal, goalState })
    );
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual(['bots.errors.goalComplete']);
  });
});

describe('a ledger read that fails once in a turn', () => {
  type List = 'listBots' | 'listOrders';
  /** Count the reads of one list from here on, and fail the `nth` one. */
  function failRead(h: ReturnType<typeof setup>, list: List, nth: number) {
    let made = 0;
    vi.spyOn(h.storage, list).mockImplementation(async (id?: string) => {
      made += 1;
      if (made === nth) throw new Error(UNAVAILABLE);
      return h.ledger[list](id) as never;
    });
    return () => made;
  }
  const RUN = { status: 'running', sessions: ['bot-1'], errors: [] as string[], shown: '' };
  const state = (h: ReturnType<typeof setup>) => ({
    status: h.bot().status,
    sessions: [...controller.sessionActiveIds.value],
    errors: errorsOf(h.bot()),
    shown: controller.error.value,
  });
  const handedOver = (h: ReturnType<typeof setup>) => h.live.execute.mock.calls.length;
  /** Purchases every ten minutes. The first is final and started the cooldown; the second is due in the next minute. */
  async function schedule(blocks: boolean, inTime: boolean, goal?: BotDefinition['goal']) {
    vi.setSystemTime(START);
    const base = dailyBot();
    const h = setup([dailyBot('bot-1', { goal, strategy: { ...base.strategy, intervalMs: 10 * MINUTE } })]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementation(async (bot) => {
      const id = await h.send(bot);
      if (inTime || id === 'order-1') await h.fill(id);
    });
    let block = blocks ? 1_000 : undefined;
    await controller.tick(block);
    const minutes = async (count: number) => {
      for (let i = 0; i < count; i++) {
        advance(MINUTE);
        // An order that was not final in time is so one minute later.
        for (const { id, status, createdAt } of await h.ledger.listOrders())
          if (status === 'submitted' && createdAt < Date.now()) await h.fill(id);
        if (block !== undefined) block += 10;
        await controller.tick(block);
      }
    };
    await minutes(9);
    expect(handedOver(h)).toBe(1);
    return { h, minutes };
  }
  /** One hourly close of a Smart bot. Its purchase is due in the first minute. */
  async function smart(blocks: boolean, inTime: boolean) {
    vi.setSystemTime(START);
    const h = setup([smartBot()]);
    await controller.startBot('bot-1', { continueRun: true });
    h.live.execute.mockImplementation(async (bot, proposal) => {
      const id = await h.send(bot, purchase(proposal));
      if (inTime) await h.fill(id);
    });
    let block = blocks ? 1_000 : undefined;
    const minutes = async (count: number) => {
      for (let i = 0; i < count; i++) {
        advance(MINUTE);
        for (const { id, status, createdAt } of await h.ledger.listOrders())
          if (status === 'submitted' && createdAt < Date.now()) await h.fill(id);
        if (block !== undefined) block += 10;
        await controller.tick(block);
      }
    };
    return { h, minutes };
  }
  const clocks = [
    ['a time cooldown', false],
    ['a block cooldown', true],
  ] as const;
  const results = [
    ['final in time', true],
    ['still open', false],
  ] as const;
  const cases = clocks.flatMap(([clock, blocks]) =>
    results.map(([result, inTime]) => [clock, result, blocks, inTime] as const)
  );

  // Every read of both lists in the minute of the purchase, one at a time: before the order, right after it, and
  // the page's own read at the end.
  // A goal with a drawdown limit reads the ledger more often, before the order and after its result.
  const drawdown: BotDefinition['goal'] = {
    title: 'Grow',
    targetReturnPercent: '500',
    maxLossPercent: '50',
    lossMetric: 'drawdown',
    durationMs: 12 * 60 * MINUTE,
  };
  it.each([
    ...cases.map((item) => [...item, undefined] as const),
    ...cases.map(([clock, ...item]) => [`${clock} of a goal`, ...item, drawdown] as const),
  ])(
    'keeps the run, and no second purchase follows within %s: the order is %s',
    async (_clock, _result, blocks, inTime, goal) => {
      for (const list of ['listBots', 'listOrders'] as const) {
        const control = await schedule(blocks, inTime, goal);
        const reads = failRead(control.h, list, 0);
        await control.minutes(1);
        const total = reads();
        expect(total).toBeGreaterThan(list === 'listBots' ? 5 : 1);
        controller.dispose();
        for (let nth = 1; nth <= total; nth++) {
          const { h, minutes } = await schedule(blocks, inTime, goal);
          failRead(h, list, nth);
          await minutes(1);
          expect({ list, nth, ...state(h) }).toEqual({ list, nth, ...RUN });
          await minutes(9);
          expect({ list, nth, orders: handedOver(h), ...state(h) }).toEqual({ list, nth, orders: 2, ...RUN });
          expect(h.bot().portfolio.trades).toBe(2);
          // The run goes on: the next purchase comes after the cooldown.
          await minutes(3);
          expect({ list, nth, orders: handedOver(h), ...state(h) }).toEqual({ list, nth, orders: 3, ...RUN });
          controller.dispose();
        }
      }
    }
  );

  it.each(cases)(
    'keeps a Smart run, which orders once at one hourly close, with %s: the order is %s',
    async (_clock, _result, blocks, inTime) => {
      for (const list of ['listBots', 'listOrders'] as const) {
        const control = await smart(blocks, inTime);
        const reads = failRead(control.h, list, 0);
        await control.minutes(1);
        expect(handedOver(control.h)).toBe(1);
        const total = reads();
        expect(total).toBeGreaterThan(list === 'listBots' ? 5 : 1);
        controller.dispose();
        for (let nth = 1; nth <= total; nth++) {
          const { h, minutes } = await smart(blocks, inTime);
          failRead(h, list, nth);
          await minutes(1);
          expect({ list, nth, ...state(h) }).toEqual({ list, nth, ...RUN });
          // Until the last minute of this hour.
          await minutes(51);
          expect({ list, nth, orders: handedOver(h), ...state(h) }).toEqual({ list, nth, orders: 1, ...RUN });
          expect(h.bot().portfolio.trades).toBe(1);
          controller.dispose();
        }
      }
    }
  );

  it.each(results)(
    'leaves the cooldown of an order that is %s to the first tick that can read it',
    async (_r, inTime) => {
      const { h, minutes } = await schedule(true, inTime);
      h.live.execute.mockImplementationOnce(async (bot) => {
        const id = await h.send(bot);
        if (inTime) await h.fill(id);
        // Every read of the bot list fails for the rest of this tick and in the next two.
        unavailable(h, 'listBots');
      });
      await minutes(1);
      advance(6_000);
      await controller.tick(1_101);
      if (!inTime) await h.fill('order-2');
      advance(6_000);
      await controller.tick(1_102);
      expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
      vi.mocked(h.storage.listBots).mockRestore();
      advance(6_000);
      await controller.tick(1_103);
      for (let block = 1_113; block < 1_203; block += 10) {
        advance(MINUTE);
        await controller.tick(block);
      }
      expect(handedOver(h)).toBe(2);
      advance(MINUTE);
      await controller.tick(1_203);
      expect(handedOver(h)).toBe(3);
      expect(state(h)).toEqual(RUN);
    }
  );

  it('the first read of a turn costs no other bot its run', async () => {
    const h = setup([dailyBot(), dailyBot('other')]);
    await controller.startBot('bot-1');
    await controller.startBot('other');
    const save = vi.spyOn(h.storage, 'saveBot');
    vi.spyOn(h.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));
    await controller.tick();
    // The other bot has its turn in the same tick.
    expect(h.live.execute.mock.calls.map(([bot]) => bot.id)).toEqual(['other']);
    expect(save.mock.calls.every(([bot]) => bot.id === 'other')).toBe(true);
    expect(h.bot()).toMatchObject({ status: 'running', activity: [] });
    expect(controller.sessionActiveIds.value).toEqual(['bot-1', 'other']);
    expect(controller.error.value).toBe('');
  });

  it.each(['live', 'paper'] as const)(
    'a %s bot that another tab deleted is an answer: only its session ends, and the page says so',
    async (mode) => {
      const h = setup([dailyBot('bot-1', { mode }), dailyBot('other')]);
      await controller.startBot('bot-1');
      await controller.startBot('other');
      await h.ledger.stopBot('bot-1');
      await h.ledger.deleteBot('bot-1');
      await controller.tick();
      expect(controller.sessionActiveIds.value).toEqual(['other']);
      expect(controller.error.value).toBe('bots.errors.config');
      expect(controller.bots.value.map((bot) => bot.id)).toEqual(['other']);
      // The other bot has its turn in the same tick.
      expect(h.live.execute.mock.calls.map(([bot]) => bot.id)).toEqual(['other']);
      expect(h.bot('other').status).toBe('running');
      expect(h.live.stop.mock.calls).toEqual([['bot-1']]);
    }
  );

  it('a check of an open order that could not name the owners is made again in the next tick', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    await controller.tick();
    expect(h.order('order-1').status).toBe('submitted');
    advance(PENDING_RECONCILE_MS);
    h.live.reconcile.mockClear();
    const before = structuredClone(h.bot());
    // The turn's own read answers; the next one names the owner of the order.
    failRead(h, 'listBots', 2);
    await controller.tick();
    expect(h.live.reconcile).not.toHaveBeenCalled();
    expect(h.bot()).toEqual(before);
    expect(state(h)).toEqual(RUN);
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    // Now it counts as done for this half minute.
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
  });

  it('a run that the order ended is ended by the next tick when its record could not be read', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementationOnce(async (bot) => {
      const id = await h.send(bot);
      // A real fee above the reserved one flags the bot in the ledger.
      await h.fill(id, undefined, toCodec('0.2', 18));
      vi.spyOn(h.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));
    });
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    const stored = structuredClone(h.bot());
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    advance(MINUTE);
    await controller.tick();
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot()).toEqual(stored);
    expect(h.live.execute).toHaveBeenCalledOnce();
  });

  it('a goal that the order decided is finished at the next evaluation, before another order', async () => {
    const goal = { title: 'Grow', targetReturnPercent: '5', maxLossPercent: '5', durationMs: 12 * 60 * MINUTE };
    const base = dailyBot();
    const h = setup([dailyBot('bot-1', { goal, strategy: { ...base.strategy, intervalMs: MINUTE } })]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementationOnce(async (bot) => {
      await h.fill(await h.send(bot));
      // What was bought loses most of its value, and the read that would lead to a new valuation fails.
      h.market.mockImplementation(async () => ({
        timestamp: Date.now(),
        close: '0.1',
        feeClose: '1',
        guardedImpactPercent: '1',
      }));
      vi.spyOn(h.storage, 'listOrders').mockRejectedValueOnce(new Error(UNAVAILABLE));
    });
    await controller.tick();
    expect(state(h)).toEqual(RUN);
    expect(h.bot().goalState).toMatchObject({ outcome: 'active' });
    advance(MINUTE);
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { outcome: 'loss' }, portfolio: { trades: 1 } });
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.live.execute).toHaveBeenCalledOnce();
  });
});

describe('a ledger that stays unreadable', () => {
  /** Two runs, and a tick every six seconds. */
  async function outage() {
    const h = setup([dailyBot(), dailyBot('other')]);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.startBot('other');
    const stored = structuredClone([h.bot(), h.bot('other')]);
    const recover = unavailable(h, 'listBots', 'listOrders');
    const ticks = async (count: number) => {
      for (let i = 0; i < count; i++) {
        await controller.tick();
        advance(6_000);
      }
    };
    return { h, stored, recover, ticks };
  }

  it('keeps every run for half a minute, and then goes on', async () => {
    const { h, stored, recover, ticks } = await outage();
    await ticks(5);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1', 'other']);
    expect(controller.error.value).toBe('');
    expect([h.bot(), h.bot('other')]).toEqual(stored);
    recover();
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(controller.sessionActiveIds.value).toEqual(['bot-1', 'other']);
  });

  it('ends every run after that and says so, stores nothing, and lets them continue later', async () => {
    const { h, stored, recover, ticks } = await outage();
    await ticks(6);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe(UNAVAILABLE);
    expect([h.bot(), h.bot('other')]).toEqual(stored);
    recover();
    expect(await controller.continueRuns()).toEqual(['bot-1', 'other']);
    // The reads of that start ended the run of failures: one more failure is the first of a new one.
    vi.spyOn(h.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));
    await controller.tick();
    expect(controller.sessionActiveIds.value).toEqual(['bot-1', 'other']);
    expect(h.live.execute.mock.calls.map(([bot]) => bot.id)).toEqual(['other']);
  });

  it('a single failed refresh of the page at the end of a tick ends nothing', async () => {
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    h.edit((bot) => void (bot.state.lastEvaluatedAt = Date.now()));
    const read = vi.spyOn(h.storage, 'listBots');
    await controller.tick();
    // The turn's read, the one after the order check, and the page's.
    expect(read).toHaveBeenCalledTimes(3);
    read
      .mockImplementationOnce(h.ledger.listBots)
      .mockImplementationOnce(h.ledger.listBots)
      .mockRejectedValueOnce(new Error(UNAVAILABLE));
    await controller.tick();
    expect(read).toHaveBeenCalledTimes(6);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(controller.error.value).toBe('');
    expect(controller.bots.value).toHaveLength(1);
  });
});

describe('a setting that another tab saves while a bot starts', () => {
  const goal = { title: 'Grow', targetReturnPercent: '500', maxLossPercent: '50', durationMs: 12 * 60 * MINUTE };
  const goalState = {
    startedAt: START - MINUTE,
    baselineValue: '11',
    lastValue: '11',
    returnPercent: '0',
    outcome: 'active',
  } as const;
  const EDITS = [
    ['lowers the trade limit', (bot: BotDefinition) => void (bot.policy.maxTradeCodec['0xin'] = toCodec('2', 18)), {}],
    ['changes the slippage', (bot: BotDefinition) => void (bot.policy.slippagePercent = '1.0'), {}],
    ['changes the strategy', (bot: BotDefinition) => void (bot.strategy.amount = '2'), {}],
    ['changes the goal', (bot: BotDefinition) => void (bot.goal!.maxLossPercent = '10'), { goal, goalState }],
  ] as const;
  const PATHS = [
    ['Start', () => dailyBot(), () => controller.startBot('bot-1')],
    ['Continue', interrupted, () => controller.startBot('bot-1', { continueRun: true })],
    ['automatic continuation', interrupted, () => controller.continueRuns()],
  ] as const;

  it.each(
    PATHS.flatMap(([path, record, begin]) =>
      EDITS.map(([name, edit, changes]) => [path, name, record, begin, edit, changes] as const)
    )
  )('%s is refused when another tab %s, and keeps that edit', async (path, _name, record, begin, edit, changes) => {
    const h = setup([structuredClone({ ...record(), ...changes })]);
    await controller.initialize();
    const authorize = h.live.authorize.getMockImplementation()!;
    let stored: BotDefinition | undefined;
    // After the start's first read and before its second one.
    h.beforeNextOrderRead(async () => {
      const edited = structuredClone(h.bot());
      if (edited.status === 'running') await h.ledger.stopBot('bot-1');
      edit(edited);
      await h.ledger.saveBot({ ...edited, status: 'idle', sessionExpiresAt: 0 });
      // The other tab starts the edited bot again, so its status is the same as before.
      if (edited.status === 'running') await authorize(edited, undefined, { endsAt: edited.sessionExpiresAt });
      stored = structuredClone(h.bot());
    });
    const started = begin();
    if (path === 'automatic continuation') expect(await started).toEqual([]);
    else await expect(started).rejects.toThrow('bots.errors.session');
    expect(stored).toMatchObject({ status: record().status });
    expect(h.bot()).toEqual(stored);
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  const unreadable = (bot: BotDefinition) => void (bot.policy.maxPriceImpactPercent = '0');
  it.each([
    [
      'any longer',
      'bots.errors.session',
      (h: ReturnType<typeof setup>) => void h.beforeNextOrderRead(async () => h.edit(unreadable)),
    ],
    // The page shows them as they are stored. The check of the strategy, which comes first, refuses these.
    [
      'at all',
      'bots.errors.strategy',
      (h: ReturnType<typeof setup>) => {
        h.edit(unreadable);
        return controller.reload();
      },
    ],
  ])('refuses settings that cannot be read %s', async (_name, message, change) => {
    const h = setup([smartBot()]);
    await controller.initialize();
    await change(h);
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow(message);
    expect(h.live.authorize).not.toHaveBeenCalled();
  });

  it.each([
    ['a draft without an account and a network', { account: 'paper', network: 'paper' }],
    ['an account that is written in another format', { account: encodeAddress(new Uint8Array(32).fill(7), 42) }],
  ])('does not refuse the first start of %s', async (_name, stored) => {
    const h = setup([dailyBot('bot-1', stored)]);
    await controller.startBot('bot-1');
    expect(h.bot()).toMatchObject({ status: 'running', account: ACCOUNT, network: NETWORK });
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });

  it('does not refuse a goal in progress whose order the check settles', async () => {
    const h = setup([{ ...interrupted(), goal, goalState }]);
    await h.send(h.bot());
    h.live.reconcile.mockImplementationOnce(() => h.fill('order-1'));
    await controller.startBot('bot-1', { continueRun: true });
    expect(h.bot()).toMatchObject({ status: 'running', portfolio: { trades: 1 }, goalState: { baselineValue: '11' } });
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });
});

/** What the provider of `asking` charges for an answer. */
const USAGE = { inputTokens: 100, outputTokens: 10, requests: 1 };
/** A bot that asks a provider, every hour if not told otherwise. `answered` runs while the answer is on its way. */
async function asking(
  {
    mode = 'live',
    goal,
    action = 'hold',
    intervalMs = 60 * MINUTE,
  }: { mode?: 'live' | 'paper'; goal?: BotDefinition['goal']; action?: 'hold' | 'buy'; intervalMs?: number } = {},
  answered: (h: Awaited<ReturnType<typeof asked>>) => unknown = () => undefined
) {
  const h = asked(
    setup([dailyBot('bot-1', { mode, goal, strategy: { ...dailyBot().strategy, kind: 'ai', intervalMs } })])
  );
  h.propose.mockImplementation(async () => {
    await answered(h);
    return { proposal: { action, amount: action === 'hold' ? '0' : '1', reason: 'Answer' }, usage: USAGE };
  });
  Object.assign(h.deps, { ai: () => ({ propose: h.propose, suggest: h.suggest, disconnect: vi.fn() }) });
  await controller.initialize();
  await controller.connectProvider('bot-1', { apiKey: 'test-only', model: 'x', endpoint: '' });
  await controller.startBot('bot-1');
  return h;
}
/** The same controller with the two questions that a provider answers. */
const asked = (h: ReturnType<typeof setup>) => ({
  ...h,
  propose: vi.fn<() => Promise<{ proposal: TradeProposal; usage: typeof USAGE }>>(),
  suggest: vi.fn(async () => ({ strategy: { kind: 'dca' }, usage: { inputTokens: 7, outputTokens: 5, requests: 1 } })),
});

/** The node answers with an unsigned plan that the paper account can fill. */
const planned = (h: Pick<ReturnType<typeof setup>, 'deps' | 'bot'>) =>
  h.deps.agent.planSwap.mockImplementation(async () => {
    const { assetIn, assetOut, policy } = h.bot();
    return {
      quote: {
        assetIn,
        assetOut,
        request: { side: 'input', slippageTolerance: policy.slippagePercent },
        amountIn: '1',
        amountInMeta: { codec: toCodec('1', 18) },
        amountOut: '0.5',
        minMaxCodec: toCodec('0.475', 18),
        priceImpact: '0.1',
      },
      expiresAt: Date.now() + MINUTE,
      warnings: [],
      fees: [{ asset: policy.feeAsset, amountCodec: FEE, source: 'static' }],
    };
  });

/** Another tab stops and deletes the bot, as its buttons do it. */
const remove = async (h: ReturnType<typeof setup>) => {
  await h.ledger.stopBot('bot-1');
  await h.ledger.deleteBot('bot-1');
};

describe('a ledger read that fails after the turn has used something up', () => {
  const HOUR = 60 * MINUTE;
  /** Count the reads of the bot list from here on. The `nth` one fails, and so do the ones right after it. */
  function failReads(h: ReturnType<typeof setup>, nth: number, inARow = 1) {
    let made = 0;
    vi.spyOn(h.storage, 'listBots').mockImplementation(async () => {
      made += 1;
      if (made >= nth && made < nth + inARow) throw new Error(UNAVAILABLE);
      return h.ledger.listBots();
    });
    return () => made;
  }
  const handedOver = (h: ReturnType<typeof setup>) => h.live.execute.mock.calls.map(([, proposal]) => proposal.action);
  /** A Smart run whose purchase is due in the first tick. */
  async function buying() {
    vi.setSystemTime(START);
    const h = setup([smartBot()]);
    h.live.execute.mockImplementation(
      async (bot, proposal) => void (await h.fill(await h.send(bot, purchase(proposal))))
    );
    await controller.startBot('bot-1', { continueRun: true });
    return h;
  }
  /** A Smart run that holds a lot for three hours, with this last close. `late`: the newest close is that old. */
  async function holding(last: string, late = 0) {
    const h = await buying();
    h.live.execute.mockImplementation(async (bot, proposal) => {
      if (proposal.action === 'buy') await h.fill(await h.send(bot, purchase(proposal)));
    });
    await controller.tick();
    expect(h.bot().portfolio.trades).toBe(1);
    vi.setSystemTime(Math.floor(Date.now() / HOUR) * HOUR + 3 * HOUR + MINUTE);
    h.deps.history.mockImplementation(async (bot) => ({
      candles: smartCandles(Date.now() - late).map((candle, i) => (i === 167 ? { ...candle, close: last } : candle)),
      missing: 0,
      denominationVerified: true,
      identity: { genesisHash: bot.network, denominator: bot.smartDenominator! },
    }));
    h.market.mockImplementation(async () => ({
      timestamp: Date.now(),
      close: last,
      feeClose: '1',
      guardedImpactPercent: '1',
    }));
    // The tab was closed meanwhile.
    await h.reopen();
    await controller.startBot('bot-1', { continueRun: true });
    h.live.execute.mockClear();
    return h;
  }
  const signals = [
    ['a purchase', 'buy', buying],
    ['the sale of a held lot', 'sell', () => holding('3')],
  ] as const;
  /** The reads of a Smart turn up to the one that follows the consumed close, and the next one. */
  const AFTER_USE = [6, 7];
  const everySignal = CLOCKS.flatMap(([name, first]) => signals.map((signal) => [name, ...signal, first] as const));

  it.each(everySignal)(
    'is tried again and does not cost a Smart run, %s: %s',
    async (_on, _name, action, begin, first) => {
      const used: number[] = [];
      for (let nth = 1; nth <= 7; nth++) {
        const h = await begin();
        const failed = failReads(h, nth);
        const tick = clock(first);
        await tick();
        expect(failed()).toBeGreaterThanOrEqual(nth);
        // What the turn does is the same as without the failure, or it is made up for in the next minutes.
        if (handedOver(h).length) used.push(nth);
        for (let minute = 0; minute < 40; minute++) await tick(MINUTE);
        expect({ nth, orders: handedOver(h).slice(0, 1) }).toEqual({ nth, orders: [action] });
        expect(handedOver(h)).toHaveLength(1);
        expect(h.bot().status).toBe('running');
        expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
        expect(controller.error.value).toBe('');
        controller.dispose();
      }
      expect(used).toEqual(AFTER_USE);
    }
  );

  it.each(everySignal)('that fails twice there flags the bot and says so, %s: %s', async (...test) => {
    const [, , , begin, first] = test;
    for (let nth = 1; nth <= 7; nth++) {
      const h = await begin();
      failReads(h, nth, 2);
      const tick = clock(first);
      await tick();
      const flagged = AFTER_USE.includes(nth);
      expect({ nth, status: h.bot().status, shown: controller.error.value }).toEqual({
        nth,
        status: flagged ? 'attention' : 'running',
        shown: flagged ? UNAVAILABLE : '',
      });
      expect(errorsOf(h.bot())).toEqual(flagged ? [UNAVAILABLE] : []);
      expect(controller.sessionActiveIds.value).toEqual(flagged ? [] : ['bot-1']);
      expect(handedOver(h)).toEqual([]);
      // The close is used up. Nothing acts on it again.
      for (let i = 0; flagged && i < 12; i++) await tick(6_000);
      expect(handedOver(h)).toEqual([]);
      controller.dispose();
    }
  });

  it('ends the turn without a word where only the price of a held lot is lost', async () => {
    const outcome: number[] = [];
    for (let nth = 0; nth <= 6; nth++) {
      // The newest hourly close is missing, so the turn can only value the lot.
      const h = await holding('2', HOUR);
      const points = h.bot().equity.length;
      const made = failReads(h, nth);
      await controller.tick();
      if (!nth) expect(made()).toBe(7);
      expect(h.bot().status).toBe('running');
      expect(errorsOf(h.bot())).toEqual([]);
      expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
      expect(controller.error.value).toBe('');
      expect(handedOver(h)).toEqual([]);
      outcome.push(h.bot().equity.length - points);
      controller.dispose();
    }
    // Read 6 comes right after the valuation, and read 7 is the page's own.
    expect(outcome).toEqual([1, 0, 0, 0, 0, 0, 0]);
  });

  const goal = { title: 'Grow', targetReturnPercent: '500', maxLossPercent: '50', durationMs: 12 * HOUR };

  it.each(CLOCKS)('asks a provider once an hour and keeps what the answer cost, %s', async (_name, first) => {
    // The first read after every answer fails.
    const h = await asking({}, (current) => {
      vi.spyOn(current.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));
    });
    let block = first;
    const minutes = async (count: number) => {
      for (let i = 0; i < count * 10; i++) {
        advance(6_000);
        if (block !== undefined) block += 1;
        await controller.tick(block);
      }
    };
    await minutes(59);
    expect(h.propose).toHaveBeenCalledOnce();
    expect(h.bot().apiUsage).toEqual(USAGE);
    expect(messages(h.bot())).toEqual(['Answer']);
    await minutes(2);
    expect(h.propose).toHaveBeenCalledTimes(2);
    expect(h.bot()).toMatchObject({ status: 'running', apiUsage: { requests: 2 } });
    expect(controller.error.value).toBe('');
  });

  it.each(CLOCKS.flatMap(([name, first]) => (['live', 'paper'] as const).map((mode) => [name, mode, first] as const)))(
    'keeps the cost of an answer that it cannot use, and does not ask again, %s: %s',
    async (_name, mode, first) => {
      const h = await asking({ mode, intervalMs: MINUTE }, (current) => {
        vi.spyOn(current.storage, 'listBots')
          .mockRejectedValueOnce(new Error(UNAVAILABLE))
          .mockRejectedValueOnce(new Error(UNAVAILABLE));
      });
      const tick = clock(first);
      for (let i = 0; i < 12; i++) await tick(i && 6_000);
      expect(h.propose).toHaveBeenCalledOnce();
      expect(h.bot()).toMatchObject({ status: 'attention', apiUsage: USAGE });
      expect(errorsOf(h.bot())).toEqual([UNAVAILABLE]);
      expect(controller.error.value).toBe(UNAVAILABLE);
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(h.live.execute).not.toHaveBeenCalled();
    }
  );

  it('flags a bot when a write after its answer fails, and keeps the cost', async () => {
    const h = await asking({ action: 'buy' }, (current) => {
      vi.spyOn(current.storage, 'saveBot').mockRejectedValueOnce(new Error(UNAVAILABLE));
    });
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'attention', apiUsage: USAGE });
    expect(errorsOf(h.bot())).toEqual([UNAVAILABLE]);
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it('stores the cost and the time of an answer before the turn goes on', async () => {
    const h = await asking({ goal, action: 'buy' });
    const price = h.market.getMockImplementation()!;
    let before: BotDefinition | undefined;
    h.propose.mockImplementationOnce(async () => {
      // The next price is read for the order. Another tab pauses the bot during that read.
      h.market.mockImplementationOnce(async () => {
        before = structuredClone(h.bot());
        await h.ledger.pauseBot!('bot-1', 'user');
        return price();
      });
      return { proposal: { action: 'buy', amount: '1', reason: 'Answer' }, usage: USAGE };
    });
    advance(MINUTE);
    await controller.tick();
    expect(before).toMatchObject({ status: 'running', apiUsage: USAGE, state: { lastEvaluatedAt: Date.now() } });
    expect(pausedByUser(h.bot())).toBe(true);
    expect(h.bot().apiUsage).toEqual(USAGE);
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it.each([
    ['live', 'pauses', (h: ReturnType<typeof setup>) => h.ledger.pauseBot!('bot-1', 'user')],
    ['live', 'stops', (h: ReturnType<typeof setup>) => h.ledger.stopBot('bot-1')],
    [
      'live',
      'stops and deletes',
      async (h: ReturnType<typeof setup>) => {
        await h.ledger.stopBot('bot-1');
        await h.ledger.deleteBot('bot-1');
      },
    ],
    [
      'live',
      'stops and changes',
      async (h: ReturnType<typeof setup>) => {
        await h.ledger.stopBot('bot-1');
        const edited = structuredClone(h.bot());
        await h.ledger.saveBot({ ...edited, status: 'idle', policy: { ...edited.policy, slippagePercent: '1.0' } });
      },
    ],
    ['paper', 'pauses', (h: ReturnType<typeof setup>) => h.ledger.pauseBot!('bot-1', 'user')],
    ['paper', 'stops', (h: ReturnType<typeof setup>) => h.ledger.stopBot('bot-1')],
    ['paper', 'deletes', (h: ReturnType<typeof setup>) => h.ledger.deleteBot('bot-1')],
  ] as const)(
    'adds only the cost to a %s bot that another tab %s while the provider answers',
    async (mode, _name, decide) => {
      let stored: BotDefinition | undefined;
      const h = await asking({ mode, action: 'buy' }, async (current) => {
        await decide(current);
        stored = structuredClone(current.bot()) && { ...structuredClone(current.bot()), apiUsage: USAGE };
      });
      await controller.tick();
      expect(h.propose).toHaveBeenCalledOnce();
      expect(h.bot()).toEqual(stored);
      expect(controller.error.value).toBe(stored ? '' : 'bots.errors.config');
      expect(h.live.execute).not.toHaveBeenCalled();
      advance(MINUTE);
      await controller.tick();
      expect(h.bot()).toEqual(stored);
      expect(controller.sessionActiveIds.value).toEqual([]);
    }
  );
});

describe('an automatic continuation while a fault is being stored', () => {
  const FAULT = 'bots.errors.quote';
  /** A turn that failed and still asks the ledger to flag the bot. That will not work, by either way. */
  async function failing() {
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    h.live.authorize.mockClear();
    const [asked, answer] = [gate(), gate()];
    h.live.execute.mockRejectedValueOnce(new Error(FAULT));
    vi.spyOn(h.storage as Required<typeof h.storage>, 'flagBot').mockImplementationOnce(async () => {
      asked.open();
      await answer.opened;
      vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error(UNAVAILABLE));
      throw new Error(UNAVAILABLE);
    });
    const tick = controller.tick();
    await asked.opened;
    return { h, fail: async () => (answer.open(), await tick) };
  }
  /** The next check stores the fault. The bot has sent nothing since it failed. */
  const flaggedLater = async (h: ReturnType<typeof setup>) => {
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe(FAULT);
    expect(h.bot().status).toBe('running');
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual([FAULT]);
    expect(h.live.authorize).toHaveBeenCalledOnce();
  };

  it('is refused when the fault turns out not to be stored, and the fault stays held', async () => {
    const { h, fail } = await failing();
    const [reached, wallet] = [gate(), gate()];
    const authorize = h.live.authorize.getMockImplementation()!;
    h.live.authorize.mockImplementationOnce(async (...args) => {
      reached.open();
      await wallet.opened;
      return authorize(...args);
    });
    const check = controller.continueRuns();
    await reached.opened;
    await fail();
    wallet.open();
    expect(await check).toEqual([]);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
    await flaggedLater(h);
  });

  it('is ended again when it was done before that', async () => {
    const { h, fail } = await failing();
    expect(await controller.continueRuns()).toEqual(['bot-1']);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    await fail();
    await flaggedLater(h);
  });
});

describe('a start whose last refresh of the page fails', () => {
  it.each([
    ['Start', dailyBot, () => controller.startBot('bot-1')],
    ['Continue', interrupted, () => controller.startBot('bot-1', { continueRun: true })],
    ['automatic continuation', interrupted, () => controller.continueRuns()],
    ['Start of a paper bot', () => dailyBot('bot-1', { mode: 'paper' }), () => controller.startBot('bot-1')],
  ] as const)('is done: %s', async (_name, record, begin) => {
    const h = setup([record()]);
    await controller.initialize();
    const fail = () => void vi.spyOn(h.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));
    const authorize = h.live.authorize.getMockImplementation()!;
    h.live.authorize.mockImplementationOnce(async (...args) => {
      await authorize(...args);
      fail();
    });
    if (record().mode === 'paper')
      vi.spyOn(h.storage, 'saveBot').mockImplementationOnce(async (...args) => {
        await h.ledger.saveBot(...args);
        fail();
      });
    await begin();
    expect(h.storage.listBots).toHaveBeenCalled();
    expect(controller.error.value).toBe('');
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(h.bot().status).toBe('running');
    // The next tick shows it. Nothing is due in it.
    h.edit((bot) => void (bot.state.lastEvaluatedAt = Date.now()));
    await controller.tick();
    expect(controller.bots.value[0].status).toBe('running');
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });
});

describe('a fill that a tick without a block number finds', () => {
  const BLOCK = 6_000;
  /** Purchases every 100 blocks. The first was final at block 1000. */
  async function run() {
    const base = dailyBot();
    const h = setup([dailyBot('bot-1', { strategy: { ...base.strategy, intervalMs: 100 * BLOCK } })]);
    h.live.execute.mockImplementationOnce(async (bot) => void (await h.fill(await h.send(bot))));
    await controller.startBot('bot-1');
    await controller.tick(1_000);
    let block = 1_000;
    /** Blocks up to this one, six seconds apart. Returns those that led to an order. */
    const blocks = async (last: number) => {
      const orders: number[] = [];
      while (block < last) {
        block += 1;
        advance(BLOCK);
        const before = h.live.execute.mock.calls.length;
        await controller.tick(block);
        if (h.live.execute.mock.calls.length > before) orders.push(block);
      }
      return orders;
    };
    /** As many blocks go by unreported. The timer ticks instead. `last` runs before the last of these ticks. */
    const unreported = async (count: number, last: () => unknown = () => undefined) => {
      for (let i = 1; i <= count; i++) {
        block += 1;
        advance(BLOCK);
        if (i === count) await last();
        await controller.tick();
      }
    };
    expect(await blocks(1_099)).toEqual([]);
    return { h, blocks, unreported };
  }

  it('starts the cooldown at once, so the next block does not buy again', async () => {
    const { h, blocks, unreported } = await run();
    h.live.execute.mockImplementationOnce(async (bot) => void (await h.fill(await h.send(bot))));
    // The time of block 1100.
    await unreported(1);
    expect(h.live.execute).toHaveBeenCalledTimes(2);
    // Due at 1200. The bot looks every ten blocks, counted from the first block after the timer's look.
    expect(await blocks(1_250)).toEqual([1_200]);
  });

  it('counts the cooldown of a late fill from the time in the ledger', async () => {
    const { h, blocks, unreported } = await run();
    expect(await blocks(1_100)).toEqual([1_100]);
    expect(h.order('order-2').status).toBe('submitted');
    // Final at the time of block 1150. No block was reported since 1100, so the timer finds it.
    await unreported(50, () => h.fill('order-2'));
    expect(h.live.execute).toHaveBeenCalledTimes(2);
    // Due at 1250, and neither at once (from the first fill) nor at 1200 (from the last known block).
    const [next, ...more] = await blocks(1_300);
    expect(more).toEqual([]);
    expect(next).toBeGreaterThanOrEqual(1_250);
    expect(next).toBeLessThan(1_260);
  });
});

describe('a ledger read that a sleep cuts off', () => {
  it('pauses the bot in the same tick, like any other step that a sleep cuts off', async () => {
    // The only bot: the turn of another one would notice the sleep as well.
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    let reads = 0;
    vi.spyOn(h.storage, 'listBots').mockImplementation(async () => {
      reads += 1;
      if (reads !== 2) return h.ledger.listBots();
      advance(MINUTE + 1);
      throw new Error(UNAVAILABLE);
    });
    await controller.tick();
    expect(controller.sessionActiveIds.value).toEqual([]);
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    expect(messages(h.bot())).toEqual(['bots.events.sessionPaused']);
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(controller.error.value).toBe('');
  });
});

describe('an AI bot whose purchase was final late', () => {
  /** A bot that buys at every answer, and the times of its requests. A tick every six seconds. */
  async function buying(intervalMs: number) {
    vi.setSystemTime(START);
    const asked: number[] = [];
    const h = await asking({ action: 'buy', intervalMs }, () => void asked.push(Date.now()));
    let block = 1_000;
    const ticks = async (ms: number, numbered: boolean) => {
      for (let passed = 0; passed < ms; passed += 6_000) {
        advance(6_000);
        block += 1;
        await controller.tick(numbered ? block : undefined);
      }
    };
    await controller.tick(block);
    expect(asked).toEqual([START]);
    return { h, asked, ticks };
  }
  it.each([
    ['one minute, found by the timer', 60_000, false, false, 60_000],
    ['one minute, found by the timer before the next block', 60_000, false, true, 60_000],
    ['90 seconds, found by the timer', 90_000, false, false, 90_000],
    // Counted from the block that found the fill.
    ['90 seconds, found on a block', 90_000, true, true, 96_000],
    ['100 seconds, which is no whole number of blocks', 100_000, true, true, 102_000],
  ])('is asked again when its interval is over: %s', async (_name, intervalMs, foundOnBlock, thenBlocks, after) => {
    const { h, asked, ticks } = await buying(intervalMs);
    await ticks(120_000, foundOnBlock);
    expect(asked).toHaveLength(1);
    await h.fill('order-1');
    const filled = Date.now();
    await ticks(6_000, foundOnBlock);
    await ticks(intervalMs + 6_000, thenBlocks);
    expect(asked.map((at) => at - filled)).toEqual([-120_000, after]);
    expect(h.live.execute).toHaveBeenCalledTimes(2);
  });

  it('waits as long after a Pause and a Continue', async () => {
    const { h, asked, ticks } = await buying(MINUTE);
    await ticks(120_000, true);
    await controller.pauseBot('bot-1');
    await h.fill('order-1');
    const filled = Date.now();
    await controller.startBot('bot-1', { continueRun: true });
    await ticks(72_000, true);
    expect(asked.map((at) => at - filled)).toEqual([-120_000, MINUTE]);
  });

  it('goes by the blocks alone where it has them, although they come early', async () => {
    const { h, asked } = await buying(MINUTE);
    await h.fill('order-1');
    for (let block = 1_001; block <= 1_011; block++) {
      advance(5_000);
      await controller.tick(block);
    }
    // The first block found the fill. Ten blocks later the bot is due, 50 seconds after it.
    expect(asked).toEqual([START, START + 55_000]);
  });
});

describe('a price that crosses the limit of a goal once', () => {
  const goal = { title: 'Grow', targetReturnPercent: '50', maxLossPercent: '5', durationMs: 12 * 60 * MINUTE };
  /** The next price is another one, and as many reads of the bot list after it fail. */
  const crash = (h: ReturnType<typeof setup>, failures: number, close: string) =>
    void h.market.mockImplementationOnce(async () => {
      const list = vi.spyOn(h.storage, 'listBots');
      for (let i = 0; i < failures; i++) list.mockRejectedValueOnce(new Error(UNAVAILABLE));
      return { timestamp: Date.now(), close, feeClose: '1', guardedImpactPercent: '1' };
    });
  /** A run that buys every minute. The price jumps once: before the second order, or in the look after the first. */
  async function jumping(
    where: 'before an order' | 'after an order',
    failures: number,
    changes: typeof goal,
    close: string
  ) {
    vi.setSystemTime(START);
    const base = dailyBot();
    const h = setup([dailyBot('bot-1', { goal: changes, strategy: { ...base.strategy, intervalMs: MINUTE } })]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementation(async (bot) => {
      await h.fill(await h.send(bot));
      if (where === 'after an order') crash(h, failures, close);
    });
    await controller.tick();
    if (where === 'before an order') {
      advance(MINUTE);
      crash(h, failures, close);
      await controller.tick();
    }
    // The price is back to normal.
    h.live.execute.mockImplementation(async (bot) => void (await h.fill(await h.send(bot))));
    for (let i = 0; i < 2; i++) {
      advance(MINUTE);
      await controller.tick();
    }
    return h;
  }
  const PLACES = ['before an order', 'after an order'] as const;
  const LIMITS = [
    ['a loss', goal, '0.1', 'loss'],
    ['a drawdown', { ...goal, lossMetric: 'drawdown' as const }, '0.1', 'loss'],
    ['a target', goal, '100', 'target'],
  ] as const;
  const cases = PLACES.flatMap((where) => LIMITS.map(([name, ...rest]) => [name, where, ...rest] as const));

  it.each(cases)('ends the run for %s %s, although the next read fails once', async (...test) => {
    const [, where, limits, close, outcome] = test;
    const h = await jumping(where, 1, limits, close);
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { outcome }, portfolio: { trades: 1 } });
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(errorsOf(h.bot())).toEqual([]);
  });

  it.each(cases)('ends the run with the reason when that read fails twice: %s %s', async (...test) => {
    const [, where, limits, close] = test;
    const h = await jumping(where, 2, limits, close);
    expect(h.bot()).toMatchObject({ status: 'attention', portfolio: { trades: 1 } });
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(errorsOf(h.bot())).toEqual([UNAVAILABLE]);
    expect(controller.error.value).toBe(UNAVAILABLE);
  });

  it.each([
    ['once', 1, 'paused', 'expired', []],
    ['twice', 2, 'attention', 'active', [UNAVAILABLE]],
  ] as const)('a goal that expires while its price is read, when the next read fails %s', async (...test) => {
    const [, failures, status, outcome, errors] = test;
    vi.setSystemTime(START);
    const base = dailyBot();
    // It ends half a second after an evaluation begins.
    const short = { ...goal, durationMs: 60 * MINUTE + 500 };
    const h = setup([dailyBot('bot-1', { goal: short, strategy: { ...base.strategy, intervalMs: MINUTE } })]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementation(async () => undefined);
    for (let minute = 0; minute < 60; minute++) {
      await controller.tick();
      advance(MINUTE);
    }
    expect(h.bot()).toMatchObject({ status: 'running', goalState: { outcome: 'active' } });
    h.live.execute.mockClear();
    const price = h.market.getMockImplementation()!;
    h.market.mockImplementationOnce(async () => {
      const list = vi.spyOn(h.storage, 'listBots');
      for (let i = 0; i < failures; i++) list.mockRejectedValueOnce(new Error(UNAVAILABLE));
      advance(1_000);
      return price();
    });
    await controller.tick();
    expect(h.bot()).toMatchObject({ status, goalState: { outcome } });
    expect(errorsOf(h.bot())).toEqual(errors);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it.each(CLOCKS)('an outage of two seconds after any other price costs nothing, %s', async (_name, first) => {
    vi.setSystemTime(START);
    const h = setup([dailyBot('bot-1', { goal })]);
    await controller.startBot('bot-1');
    const stored = structuredClone(h.bot());
    // The ledger stops answering while the pool is asked for its price.
    let recover = () => undefined as void;
    h.market.mockImplementationOnce(async () => {
      recover = unavailable(h, 'listBots');
      return { timestamp: Date.now(), close: '2', feeClose: '1', guardedImpactPercent: '1' };
    });
    const tick = clock(first);
    await tick();
    recover();
    expect(h.bot()).toEqual(stored);
    expect(controller.error.value).toBe('');
    expect(h.live.execute).not.toHaveBeenCalled();
    await tick(2_000);
    await tick(4_000);
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(h.bot()).toMatchObject({ status: 'running', goalState: { outcome: 'active' } });
    expect(errorsOf(h.bot())).toEqual([]);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });
});

/** Worth 100 at a price of 2: 49 and the fee token's 1, and 25 of the other asset. */
const HOLDINGS = { '0xin': toCodec('49', 18), '0xout': toCodec('25', 18), [XOR.address]: toCodec('1', 18) };
const DRAWDOWN: NonNullable<BotDefinition['goal']> = {
  title: 'Grow',
  targetReturnPercent: '20',
  maxLossPercent: '5',
  lossMetric: 'drawdown',
  durationMs: 12 * 60 * MINUTE,
};
/** A bot with these holdings and a limit of 5% below the highest value seen. */
const drawdownBot = (changes: Partial<BotDefinition> = {}): BotDefinition => {
  const base = dailyBot();
  return dailyBot('bot-1', {
    goal: DRAWDOWN,
    strategy: { ...base.strategy, intervalMs: MINUTE },
    portfolio: { ...base.portfolio, initial: { ...HOLDINGS }, holdings: { ...HOLDINGS } },
    ...changes,
  });
};
/** Values of these holdings: 110, 105, 103.4 and 100. */
const [PEAK, NEAR, FALLEN, OPENING] = ['2.4', '2.2', '2.136', '2'];
const priced = (h: ReturnType<typeof setup>, close: string) =>
  h.market.mockImplementation(async () => ({
    timestamp: Date.now(),
    close,
    feeClose: '1',
    guardedImpactPercent: '1',
  }));

type Watched = ReturnType<typeof asked>;
/** The next price is this one, and `then` runs right after it was read. */
const seenOnce = (h: ReturnType<typeof setup>, close: string, then: () => unknown) =>
  h.market.mockImplementationOnce(async () => {
    const candle = { timestamp: Date.now(), close, feeClose: '1', guardedImpactPercent: '1' };
    await then();
    return candle;
  });
/** Another window of the app on the same ledger, with its page loaded. */
async function otherWindow(h: Pick<ReturnType<typeof setup>, 'deps' | 'ledger'>) {
  const deps = { ...h.deps, storage: { ...h.ledger } };
  const other = createBotTradingController(deps as unknown as Parameters<typeof createBotTradingController>[0]);
  await other.initialize();
  return other;
}
/** The next two calls of this step fail. */
const failTwice = (h: Pick<ReturnType<typeof setup>, 'storage'>, step: 'listBots' | 'saveGoalProgress') =>
  void vi
    .spyOn(h.storage, step)
    .mockRejectedValueOnce(new Error(UNAVAILABLE))
    .mockRejectedValueOnce(new Error(UNAVAILABLE));
const offline = () => void window.dispatchEvent(new Event('offline'));
/** How the user goes on with this run of the goal: only a new start is offered after a Stop. */
const resuming = (h: Pick<ReturnType<typeof setup>, 'bot'>) =>
  h.bot().status === 'stopped' ? {} : { continueRun: true };
/** A bot with a drawdown limit that runs here, at a value of 100. Its orders are declined. */
async function watched(changes: Partial<BotDefinition>): Promise<Watched> {
  vi.setSystemTime(START);
  const h = asked(setup([drawdownBot(changes)]));
  Object.assign(h.deps, { ai: () => ({ propose: h.propose, suggest: h.suggest, disconnect: vi.fn() }) });
  h.live.execute.mockImplementation(async () => undefined);
  await controller.initialize();
  if (changes.strategy?.kind === 'ai')
    await controller.connectProvider('bot-1', { apiKey: 'test-only', model: 'x', endpoint: '' });
  await controller.startBot('bot-1');
  return h;
}
/** How a turn can lose what a price of it showed of the goal: the first price, or one that follows something else. */
const LOST_PRICES: [string, Partial<BotDefinition>, (h: Watched, close: string) => unknown][] = [
  ...(['live', 'paper'] as const).map((mode): (typeof LOST_PRICES)[number] => [
    `its write fails twice: ${mode}`,
    { mode },
    (h, close) => seenOnce(h, close, () => failTwice(h, 'saveGoalProgress')),
  ]),
  [
    'both reads after the price that follows an order fail',
    {},
    (h, close) =>
      h.live.execute.mockImplementationOnce(async () => void seenOnce(h, close, () => failTwice(h, 'listBots'))),
  ],
  [
    'both reads after the price that comes before a paper fill fail',
    { mode: 'paper' },
    (h, close) => {
      planned(h);
      const plan = h.deps.agent.planSwap.getMockImplementation()!;
      h.deps.agent.planSwap.mockImplementationOnce(async () => {
        seenOnce(h, close, () => failTwice(h, 'listBots'));
        return plan();
      });
    },
  ],
  [
    'both reads after the price that follows a paid answer fail',
    { strategy: { ...dailyBot().strategy, kind: 'ai', intervalMs: MINUTE } },
    (h, close) =>
      h.propose.mockImplementationOnce(async () => {
        seenOnce(h, close, () => failTwice(h, 'listBots'));
        return { proposal: { action: 'buy', amount: '1', reason: 'Answer' }, usage: USAGE };
      }),
  ],
  ...(['live', 'paper'] as const).map((mode): (typeof LOST_PRICES)[number] => [
    `the user pauses the bot right after the price: ${mode}`,
    { mode },
    (h, close) => seenOnce(h, close, () => void controller.pauseBot('bot-1')),
  ]),
  [
    'the user stops the bot right after the price',
    {},
    (h, close) => seenOnce(h, close, () => void controller.stopBot('bot-1')),
  ],
  ['the connection is lost right after the price', {}, (h, close) => seenOnce(h, close, offline)],
];

describe('a new peak of a goal with a drawdown limit that a turn could not store', () => {
  /** A run whose next price is the peak. As many reads of the bot list after that price fail. */
  async function peaked(failures: number, first?: number, changes: Partial<BotDefinition> = {}) {
    vi.setSystemTime(START);
    const h = setup([drawdownBot(changes)]);
    h.live.execute.mockImplementation(async () => undefined);
    await controller.initialize();
    await controller.startBot('bot-1');
    expect(h.bot().goalState).toMatchObject({ baselineValue: '100', peakValue: '100', outcome: 'active' });
    const stored = structuredClone(h.bot());
    priced(h, PEAK);
    const price = h.market.getMockImplementation()!;
    h.market.mockImplementationOnce(async () => {
      const list = vi.spyOn(h.storage, 'listBots');
      for (let i = 0; i < failures; i++) list.mockRejectedValueOnce(new Error(UNAVAILABLE));
      return price();
    });
    const tick = clock(first);
    await tick();
    if (failures > 1) expect(h.bot()).toEqual(stored);
    else expect(h.bot().goalState).toMatchObject({ peakValue: '110' });
    expect(controller.error.value).toBe('');
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    h.live.execute.mockClear();
    return { ...h, tick };
  }

  it.each(CLOCKS.flatMap(([name, first]) => [2, 0].map((failures) => [name, failures, first] as const)))(
    'counts for the next price, %s, after %i failed reads',
    async (_name, failures, first) => {
      const h = await peaked(failures, first);
      priced(h, FALLEN);
      await h.tick(MINUTE);
      expect(h.bot()).toMatchObject({
        status: 'paused',
        goalState: {
          baselineValue: '100',
          peakValue: '110',
          lastValue: '103.4',
          returnPercent: '3.4',
          outcome: 'loss',
        },
      });
      expect(h.live.execute).not.toHaveBeenCalled();
      expect(errorsOf(h.bot())).toEqual([]);
      expect(controller.error.value).toBe('');
    }
  );

  it.each(CLOCKS)('is stored by the next turn, which goes on above the limit, %s', async (_name, first) => {
    const h = await peaked(2, first);
    priced(h, NEAR);
    await h.tick(MINUTE);
    expect(h.bot()).toMatchObject({
      status: 'running',
      goalState: { peakValue: '110', lastValue: '105', outcome: 'active' },
    });
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(errorsOf(h.bot())).toEqual([]);
  });

  it('is stored before the next price is read, and only once', async () => {
    const h = await peaked(2);
    const progress = vi.spyOn(h.storage, 'saveGoalProgress');
    h.market.mockImplementationOnce(async () => {
      expect(h.bot().goalState).toMatchObject({ peakValue: '110', lastValue: '110', outcome: 'active' });
      throw new Error('bots.errors.network');
    });
    await h.tick(MINUTE);
    expect(h.bot()).toMatchObject({ status: 'attention', goalState: { peakValue: '110' } });
    // The user continues at a price above the limit. Nothing of the old observation is left to be written.
    priced(h, NEAR);
    await controller.startBot('bot-1', { continueRun: true });
    expect(progress).toHaveBeenCalledOnce();
  });

  it.each(['live', 'paper'] as const)('counts for a Continue of the same run: %s', async (mode) => {
    const h = await peaked(2, undefined, { mode });
    window.dispatchEvent(new Event('offline'));
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    priced(h, FALLEN);
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { peakValue: '110', outcome: 'loss' } });
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('is dropped when the goal is reset in between', async () => {
    const h = await peaked(2);
    await controller.stopBot('bot-1');
    await controller.resetGoal('bot-1');
    priced(h, OPENING);
    advance(1_000);
    await controller.startBot('bot-1');
    await h.tick(5_000);
    expect(h.bot()).toMatchObject({
      status: 'running',
      goalState: { baselineValue: '100', peakValue: '100', lastValue: '100', outcome: 'active' },
    });
    expect(h.live.execute).toHaveBeenCalledOnce();
  });

  it('gives way to a higher peak and to an end of the goal that the ledger holds by now', async () => {
    for (const [close, lastValue, peakValue, returnPercent, outcome] of [
      ['2.44', '111', '111', '11', 'active'],
      ['2', '94', '100', '-6', 'loss'],
    ] as const) {
      const h = await peaked(2);
      const { goal, goalState } = h.bot();
      await h.ledger.saveGoalProgress('bot-1', goal!, {
        ...goalState!,
        lastValue,
        peakValue,
        returnPercent,
        ...(outcome === 'active' ? { outcome } : { outcome, completedAt: Date.now() }),
      });
      priced(h, close);
      await h.tick(MINUTE);
      expect(h.bot()).toMatchObject({ goalState: { lastValue, peakValue, outcome } });
      expect(errorsOf(h.bot())).toEqual([]);
      expect(controller.error.value).toBe('');
      controller.dispose();
    }
  });

  it('gives way to another run of the goal that another tab has begun', async () => {
    const h = await peaked(2);
    window.dispatchEvent(new Event('offline'));
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    // Reset and started there, and paused by a sleep since. It began at a value of 100 as well.
    h.edit((bot) => void (bot.goalState!.startedAt += 1_000));
    advance(2_000);
    priced(h, OPENING);
    // This page still shows the run of the goal that it knew: the user is asked again, on what is stored.
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.session');
    expect(controller.bots.value[0].goalState).toEqual(h.bot().goalState);
    await controller.startBot('bot-1', { continueRun: true });
    expect(h.bot()).toMatchObject({ status: 'running', goalState: { peakValue: '100', outcome: 'active' } });
  });

  it('is kept until it is stored, also when its own write fails twice', async () => {
    const h = await peaked(2);
    failTwice(h, 'saveGoalProgress');
    priced(h, NEAR);
    await h.tick(MINUTE);
    expect(h.bot()).toMatchObject({ status: 'attention', goalState: { peakValue: '100' } });
    priced(h, FALLEN);
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
    expect(h.bot().goalState).toMatchObject({ peakValue: '110', lastValue: '103.4', outcome: 'loss' });
  });

  it('is told from the stored one exactly: a price that only reaches it again is not kept', async () => {
    const h = await peaked(2);
    priced(h, NEAR);
    await h.tick(MINUTE);
    const stored = structuredClone(h.bot().goalState);
    expect(stored).toMatchObject({ peakValue: '110', lastValue: '105' });
    seenOnce(h, PEAK, () => failTwice(h, 'listBots'));
    await h.tick(MINUTE);
    // The next turn has no price of its own, so it could store only what was kept.
    const progress = vi.spyOn(h.storage, 'saveGoalProgress');
    h.market.mockRejectedValueOnce(new Error('bots.errors.network'));
    await h.tick(MINUTE);
    expect(h.bot().status).toBe('attention');
    expect(progress).not.toHaveBeenCalled();
    expect(h.bot().goalState).toEqual(stored);
  });

  it('counts when it is higher by less than one', async () => {
    const h = await peaked(0);
    // 110.4, and then 104.8: 5.07% below that, and 4.7% below 110.
    seenOnce(h, '2.416', () => failTwice(h, 'listBots'));
    await h.tick(MINUTE);
    expect(h.bot().goalState).toMatchObject({ peakValue: '110' });
    h.live.execute.mockClear();
    priced(h, '2.192');
    await h.tick(MINUTE);
    expect(h.bot()).toMatchObject({
      status: 'paused',
      goalState: { peakValue: '110.4', lastValue: '104.8', outcome: 'loss' },
    });
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it.each(LOST_PRICES)('is kept when %s', async (_name, changes, cut) => {
    const h = await watched(changes);
    await cut(h, PEAK);
    await controller.tick();
    // Each of them ends the run before the value is stored.
    await vi.waitFor(() => expect(h.bot().status).not.toBe('running'));
    await vi.waitFor(() => expect(controller.busy.value).toBe(false));
    expect(h.bot().goalState).toMatchObject({ peakValue: '100', outcome: 'active' });
    h.live.execute.mockClear();
    const { trades } = h.bot().portfolio;
    priced(h, FALLEN);
    await expect(controller.startBot('bot-1', resuming(h))).rejects.toThrow('bots.errors.goalComplete');
    expect(h.bot().goalState).toMatchObject({ peakValue: '110', lastValue: '103.4', outcome: 'loss' });
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(h.bot().portfolio.trades).toBe(trades);
  });

  it.each([
    ['live', 'running', 'by hand'],
    ['live', 'running', 'by itself'],
    ['live', 'paused', 'by hand'],
    ['live', 'paused', 'by itself'],
    ['live', 'attention', 'by hand'],
    ['paper', 'running', 'by itself'],
    ['paper', 'paused', 'by hand'],
    ['paper', 'attention', 'by hand'],
  ] as const)('counts from the Continue that saw it: %s, stored as %s, %s', async (mode, status, how) => {
    vi.setSystemTime(START);
    const h = setup([
      drawdownBot({
        mode,
        status,
        sessionExpiresAt: START + 12 * 60 * MINUTE,
        goalState: {
          startedAt: START - MINUTE,
          baselineValue: '100',
          lastValue: '100',
          peakValue: '100',
          returnPercent: '0',
          outcome: 'active',
        },
        activity:
          status === 'paused'
            ? [{ id: 'slept', timestamp: START - 1, kind: 'status', message: 'bots.events.sessionPaused' }]
            : [],
      }),
    ]);
    await controller.initialize();
    priced(h, PEAK);
    if (how === 'by itself') expect(await controller.continueRuns()).toEqual(['bot-1']);
    else await controller.startBot('bot-1', { continueRun: true });
    expect(h.bot()).toMatchObject({ status: 'running', goalState: { peakValue: '110', outcome: 'active' } });
    // The first price of a turn is already 6% below it.
    priced(h, FALLEN);
    advance(MINUTE / 2);
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { peakValue: '110', outcome: 'loss' } });
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(h.bot().portfolio.trades).toBe(0);
  });

  it.each([
    [
      'live',
      'the wallet refuses',
      'bots.errors.wallet',
      (h: Watched) => h.live.authorize.mockRejectedValueOnce(new Error('bots.errors.wallet')),
    ],
    [
      'paper',
      'the ledger does not store',
      UNAVAILABLE,
      (h: Watched) => vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error(UNAVAILABLE)),
    ],
  ] as const)('is kept when a %s Continue saw it that %s', async (mode, _name, reason, refuse) => {
    const h = await watched({ mode });
    offline();
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    priced(h, PEAK);
    refuse(h);
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow(reason);
    // A new high on the existing run is durable before authorization or a whole-record save.
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { peakValue: '110', outcome: 'active' } });
    priced(h, FALLEN);
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
    expect(h.bot().goalState).toMatchObject({ peakValue: '110', outcome: 'loss' });
  });
});

describe('a Continue by hand that is given up while the price for its goal is on its way', () => {
  const hide = () => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const CUTS = [
    ['the user stops the bot', 'stopped', true, () => controller.stopBot('bot-1')],
    ['the user pauses the bot', 'paused', true, () => controller.pauseBot('bot-1')],
    ['the connection is lost', 'paused', false, offline],
    ['the tab is hidden', 'paused', false, hide],
  ] as const;

  it.each(
    (['live', 'paper'] as const).flatMap((mode) =>
      CUTS.map(([name, status, byUser, cut]) => [name, mode, status, byUser, cut] as const)
    )
  )('asks no wallet and stores no run when %s: %s', async (_name, mode, status, byUser, cut) => {
    const h = await watched({ mode });
    offline();
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    h.live.authorize.mockClear();
    const saves = vi.spyOn(h.storage, 'saveBot');
    let decided: unknown;
    // The price itself is harmless.
    seenOnce(h, NEAR, () => void (decided = cut()));
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.session');
    await decided;
    expect(h.live.authorize).not.toHaveBeenCalled();
    // Stored as running, the bot would count as interrupted and go on by itself.
    expect(saves.mock.calls.map(([bot]) => bot.status)).not.toContain('running');
    expect(h.bot().status).toBe(status);
    expect(pausedByUser(h.bot())).toBe(byUser && status === 'paused');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });
});

describe('the end of a goal that a start sees and cannot store', () => {
  /** An interrupted run whose value has fallen by 6% from its peak of 110. The ledger takes no goal progress. */
  async function ended(mode: BotDefinition['mode'], status: 'running' | 'paused') {
    vi.setSystemTime(START);
    const h = setup([
      drawdownBot({
        mode,
        status,
        sessionExpiresAt: START + 12 * 60 * MINUTE,
        activity:
          status === 'paused'
            ? [{ id: 'pause', timestamp: START - 1, kind: 'status', message: 'bots.events.sessionPaused' }]
            : [],
        goalState: {
          startedAt: START - MINUTE,
          baselineValue: '100',
          lastValue: '110',
          peakValue: '110',
          returnPercent: '10',
          outcome: 'active',
        },
      }),
    ]);
    await controller.initialize();
    const recover = unavailable(h, 'saveGoalProgress');
    priced(h, FALLEN);
    return { ...h, recover, stored: structuredClone(h.bot()) };
  }
  const RUNS = (['live', 'paper'] as const).flatMap((mode) =>
    (['running', 'paused'] as const).map((status) => [mode, status] as const)
  );

  it.each(RUNS)('keeps a %s bot stored as %s from continuing until it is stored', async (mode, status) => {
    const h = await ended(mode, status);
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.bot()).toEqual(h.stored);
    // Nobody pressed anything, so the page says nothing. The log tells about the end once it is stored.
    expect(controller.error.value).toBe('');
    // The price is back above the limit.
    priced(h, PEAK);
    expect(await nextCheck()).toEqual([]);
    expect(h.bot()).toEqual(h.stored);
    h.recover();
    expect(await nextCheck()).toEqual([]);
    expect(h.bot()).toMatchObject({
      status: 'paused',
      goalState: { lastValue: '103.4', peakValue: '110', outcome: 'loss', completedAt: START },
    });
    expect(messages(h.bot())[0]).toBe('bots.goals.events.loss');
    expect(errorsOf(h.bot())).toEqual([]);
    // Stored once. From here on the record decides, also for a start by hand: the goal needs a reset first.
    const progress = vi.spyOn(h.storage, 'saveGoalProgress');
    expect(await nextCheck()).toEqual([]);
    expect(progress).not.toHaveBeenCalled();
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
    expect(h.live.authorize).not.toHaveBeenCalled();
  });

  it.each(['live', 'paper'] as const)('is kept after a Continue by hand as well: %s', async (mode) => {
    const h = await ended(mode, 'running');
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow(UNAVAILABLE);
    expect(controller.error.value).toBe(UNAVAILABLE);
    priced(h, PEAK);
    expect(await nextCheck()).toEqual([]);
    h.recover();
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().goalState).toMatchObject({ outcome: 'loss' });
  });

  it.each(['live', 'paper'] as const)(
    'is stored first by a Continue by hand, which is then refused, also at a better price: %s',
    async (mode) => {
      const h = await ended(mode, 'running');
      expect(await controller.continueRuns()).toEqual([]);
      priced(h, PEAK);
      h.recover();
      await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
      expect(h.bot()).toMatchObject({
        status: 'paused',
        goalState: { lastValue: '103.4', peakValue: '110', outcome: 'loss', completedAt: START },
      });
      expect(messages(h.bot())[0]).toBe('bots.goals.events.loss');
      expect(errorsOf(h.bot())).toEqual([]);
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(h.live.authorize).not.toHaveBeenCalled();
      // Nothing is left to be stored, and the page shows the end.
      expect(controller.bots.value[0].goalState).toMatchObject({ outcome: 'loss' });
      const progress = vi.spyOn(h.storage, 'saveGoalProgress');
      expect(await nextCheck()).toEqual([]);
      expect(progress).not.toHaveBeenCalled();
    }
  );

  it.each(['live', 'paper'] as const)(
    'refuses a Continue by hand while the ledger does not take it, and stays held: %s',
    async (mode) => {
      const h = await ended(mode, 'running');
      expect(await controller.continueRuns()).toEqual([]);
      priced(h, PEAK);
      const progress = vi.spyOn(h.storage, 'saveGoalProgress').mockClear();
      await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow(UNAVAILABLE);
      // One failed write is tried again, as in a turn.
      expect(progress).toHaveBeenCalledTimes(2);
      expect(h.bot().goalState).toEqual(h.stored.goalState);
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(h.live.authorize).not.toHaveBeenCalled();
      // Still held: nothing continues the bot at the better price, and the end is stored as soon as that works.
      expect(await nextCheck()).toEqual([]);
      expect(h.bot().goalState).toEqual(h.stored.goalState);
      h.recover();
      expect(await nextCheck()).toEqual([]);
      expect(h.bot()).toMatchObject({
        status: 'paused',
        goalState: { lastValue: '103.4', peakValue: '110', outcome: 'loss', completedAt: START },
      });
      await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
    }
  );

  it.each(['live', 'paper'] as const)(
    'is given up by a Start by hand once the goal was reset, and the new period runs: %s',
    async (mode) => {
      const h = await ended(mode, 'running');
      expect(await controller.continueRuns()).toEqual([]);
      await controller.stopBot('bot-1');
      await controller.resetGoal('bot-1');
      h.recover();
      priced(h, PEAK);
      const progress = vi.spyOn(h.storage, 'saveGoalProgress');
      await controller.startBot('bot-1', {});
      // The ledger was asked once and took nothing: the old period is over.
      expect(progress.mock.calls[0]?.[2]).toMatchObject({ outcome: 'loss' });
      expect(await progress.mock.results[0]?.value).toBe(false);
      expect(h.bot()).toMatchObject({ status: 'running', goalState: { outcome: 'active', peakValue: '110' } });
      expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
      progress.mockClear();
      expect(await nextCheck()).toEqual([]);
      expect(progress.mock.calls.every(([, , state]) => state.outcome === 'active')).toBe(true);
      expect(h.bot()).toMatchObject({ status: 'running', goalState: { outcome: 'active' } });
    }
  );

  it('names the end to a Continue by hand although the list cannot be read right after the write', async () => {
    const h = await ended('live', 'running');
    expect(await controller.continueRuns()).toEqual([]);
    h.recover();
    priced(h, PEAK);
    const save = h.ledger.saveGoalProgress;
    vi.spyOn(h.storage, 'saveGoalProgress').mockImplementationOnce(async (...args) => {
      const known = await save(...args);
      vi.spyOn(h.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));
      return known;
    });
    // The end is stored. The start then fails at its own read of the record, and says so.
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.storage');
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { outcome: 'loss' } });
    expect(h.live.authorize).not.toHaveBeenCalled();
    // The page shows the end by now, and the next press names it.
    expect(controller.bots.value[0].goalState).toMatchObject({ outcome: 'loss' });
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
    expect(h.live.authorize).not.toHaveBeenCalled();
  });

  it('leaves the comparison with the page as it was at the press, although the list is read again', async () => {
    const h = await ended('live', 'running');
    expect(await controller.continueRuns()).toEqual([]);
    // Another window stops the bot, resets its goal and raises an order limit. This page still shows the old run.
    await h.ledger.stopBot('bot-1');
    const { goalState: _ended, ...fresh } = structuredClone(h.bot());
    fresh.policy.maxTradeCodec['0xin'] = toCodec('9', 18);
    await h.ledger.saveBot({ ...fresh, status: 'idle' }, { resetGoal: true });
    const theirs = structuredClone(h.bot());
    h.recover();
    priced(h, PEAK);
    await expect(controller.startBot('bot-1', {})).rejects.toThrow('bots.errors.session');
    expect(h.bot()).toEqual(theirs);
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual([]);
    // The page shows the new limit now, and the next press decides on it.
    expect(controller.bots.value[0].policy.maxTradeCodec['0xin']).toBe(toCodec('9', 18));
    await controller.startBot('bot-1', {});
    expect(h.bot()).toMatchObject({ status: 'running', goalState: { outcome: 'active' } });
  });

  it('is given up once the goal was reset, and stays beside a Pause that could not be stored', async () => {
    const h = await ended('live', 'running');
    expect(await controller.continueRuns()).toEqual([]);
    const allow = unavailable(h, 'pauseBot');
    await expect(controller.pauseBot('bot-1')).rejects.toThrow(UNAVAILABLE);
    allow();
    priced(h, PEAK);
    // The pause goes through, the end of the goal does not.
    expect(await nextCheck()).toEqual([]);
    expect(pausedByUser(h.bot())).toBe(true);
    expect(h.bot().goalState).toEqual(h.stored.goalState);
    await controller.stopBot('bot-1');
    await controller.resetGoal('bot-1');
    h.recover();
    const reset = structuredClone(h.bot());
    const progress = vi.spyOn(h.storage, 'saveGoalProgress');
    await nextCheck();
    expect(progress).toHaveBeenCalledOnce();
    expect(h.bot()).toEqual(reset);
    await nextCheck();
    expect(progress).toHaveBeenCalledOnce();
  });

  it.each(RUNS)('is none, and nothing is shown, once another tab has reset the goal: %s, %s', async (mode, status) => {
    const h = await ended(mode, status);
    h.recover();
    const save = h.ledger.saveGoalProgress;
    let reset: BotDefinition | undefined;
    // Right before the end is written.
    const progress = vi.spyOn(h.storage, 'saveGoalProgress').mockImplementation(async (...args) => {
      if (!reset) {
        await h.ledger.stopBot('bot-1');
        const { goalState: _ended, ...fresh } = structuredClone(h.bot());
        await h.ledger.saveBot({ ...fresh, status: 'idle' }, { resetGoal: true });
        reset = structuredClone(h.bot());
      }
      return save(...args);
    });
    expect(await controller.continueRuns()).toEqual([]);
    expect(controller.error.value).toBe('');
    expect(await nextCheck()).toEqual([]);
    expect(h.bot()).toEqual(reset);
    expect(progress).toHaveBeenCalledOnce();
    expect(controller.error.value).toBe('');
  });

  it('is stored together with a fault that was held before the Continue that saw it', async () => {
    const h = await watched({});
    priced(h, PEAK);
    await controller.tick();
    // The next turn fails at a value of 105, and nothing about it can be stored.
    const recover = unavailable(h, 'saveBot', 'flagBot', 'saveGoalProgress');
    priced(h, NEAR);
    advance(MINUTE);
    await controller.tick();
    expect(h.bot().status).toBe('running');
    expect(controller.sessionActiveIds.value).toEqual([]);
    priced(h, FALLEN);
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow(UNAVAILABLE);
    recover();
    priced(h, PEAK);
    expect(await nextCheck()).toEqual([]);
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { lastValue: '103.4', outcome: 'loss' } });
    expect(messages(h.bot()).slice(0, 2)).toEqual(['bots.goals.events.loss', UNAVAILABLE]);
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
  });

  it.each(
    RUNS.flatMap(([mode, status]) =>
      [
        ['is too old', 'bots.errors.stale', { timestamp: -5_000, close: PEAK }] as const,
        ['is none', 'bots.errors.history', { timestamp: 0, close: '0' }] as const,
      ].map(([price, reason, candle]) => [price, mode, status, reason, candle] as const)
    )
  )('is not taken from a price that %s: a %s bot stored as %s', async (_price, mode, status, reason, candle) => {
    const h = await ended(mode, status);
    h.recover();
    const odd = async () => ({
      timestamp: Date.now() + candle.timestamp,
      close: candle.close,
      feeClose: '1',
      guardedImpactPercent: '1',
    });
    h.market.mockImplementationOnce(odd);
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow(reason);
    controller.error.value = '';
    h.market.mockImplementationOnce(odd);
    expect(await controller.continueRuns()).toEqual([]);
    expect(controller.error.value).toBe('');
    // The goal goes on, so the next check continues the run and has nothing to store before.
    priced(h, PEAK);
    const progress = vi.spyOn(h.storage, 'saveGoalProgress');
    expect(await nextCheck()).toEqual(['bot-1']);
    expect(progress).not.toHaveBeenCalled();
  });
});

describe('the end of a goal that a turn sees and cannot store', () => {
  const LOSS = { lastValue: '103.4', peakValue: '110', outcome: 'loss' };
  const ENDED = 'bots.goals.events.loss';
  /** A run that has stored its peak of 110. */
  async function high(changes: Partial<BotDefinition>) {
    const h = await watched(changes);
    planned(h);
    priced(h, PEAK);
    const { goal, goalState } = h.bot();
    await h.ledger.saveGoalProgress('bot-1', goal!, {
      ...goalState!,
      lastValue: '110',
      peakValue: '110',
      returnPercent: '10',
    });
    return h;
  }
  /** The next check stores the end and continues nothing, although the price is above the limit again. */
  async function settles(h: Watched) {
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot().goalState).toMatchObject({ peakValue: '110', outcome: 'active' });
    h.live.execute.mockClear();
    const { trades } = h.bot().portfolio;
    priced(h, PEAK);
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().goalState).toMatchObject(LOSS);
    const stored = structuredClone(h.bot());
    const progress = vi.spyOn(h.storage, 'saveGoalProgress').mockClear();
    expect(await nextCheck()).toEqual([]);
    expect(progress).not.toHaveBeenCalled();
    await expect(controller.startBot('bot-1', resuming(h))).rejects.toThrow('bots.errors.goalComplete');
    expect(h.bot().goalState).toEqual(stored.goalState);
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(h.bot().portfolio.trades).toBe(trades);
    return stored;
  }

  it.each(LOST_PRICES)('is stored by the next check when %s', async (_name, changes, cut) => {
    const h = await high(changes);
    await cut(h, FALLEN);
    await controller.tick();
    await vi.waitFor(() => expect(h.bot().status).not.toBe('running'));
    await vi.waitFor(() => expect(controller.busy.value).toBe(false));
    const before = h.bot();
    const stored = await settles(h);
    // What had ended the run stays in the log, and a bot that was stopped stays stopped.
    expect(stored.status).toBe(before.status === 'stopped' ? 'stopped' : 'paused');
    expect(messages(stored)).toEqual([ENDED, ...messages(before)]);
  });

  it.each([
    // The fault of a live bot is held as well. It is stored first, so its reason is not lost.
    ['live', 'nothing can be written', ['saveGoalProgress', 'saveBot', 'flagBot'], [ENDED, UNAVAILABLE]],
    [
      'live',
      'nothing can be read or written',
      ['listBots', 'saveGoalProgress', 'saveBot', 'flagBot'],
      [ENDED, UNAVAILABLE],
    ],
    // Nothing more is known of a paper bot: its failure is shown on the page only.
    ['paper', 'nothing can be written', ['saveGoalProgress', 'saveBot'], [ENDED]],
    ['paper', 'nothing can be read', ['listBots'], [ENDED]],
  ] as const)('does not let a %s bot continue that is still stored as running: %s', async (mode, _name, steps, log) => {
    const h = await high({ mode });
    let recover = () => undefined as void;
    seenOnce(h, FALLEN, () => void (recover = unavailable(h, ...steps)));
    await controller.tick();
    expect(h.bot().status).toBe('running');
    expect(controller.error.value).toBe(UNAVAILABLE);
    const known = messages(h.bot());
    recover();
    const stored = await settles(h);
    expect(stored.status).toBe('paused');
    expect(messages(stored)).toEqual([...log, ...known]);
  });

  it('stands beside a Pause that could not be stored either', async () => {
    const h = await high({});
    let recover = () => undefined as void;
    let paused!: Promise<string>;
    seenOnce(h, FALLEN, () => {
      recover = unavailable(h, 'saveGoalProgress', 'pauseBot', 'saveBot');
      paused = controller.pauseBot('bot-1').then(
        () => 'paused',
        (failure: Error) => failure.message
      );
    });
    await controller.tick();
    expect(await paused).toBe(UNAVAILABLE);
    expect(h.bot().status).toBe('running');
    recover();
    const stored = await settles(h);
    expect(stored.status).toBe('paused');
    expect(messages(stored).slice(0, 2)).toEqual([ENDED, 'bots.events.paused']);
  });

  it('is given up when another tab has reset the goal by then', async () => {
    const h = await high({});
    seenOnce(h, FALLEN, () => failTwice(h, 'saveGoalProgress'));
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    await h.ledger.stopBot('bot-1');
    const { goalState: _ended, ...fresh } = structuredClone(h.bot());
    await h.ledger.saveBot({ ...fresh, status: 'idle' }, { resetGoal: true });
    const reset = structuredClone(h.bot());
    controller.error.value = '';
    await nextCheck();
    expect(h.bot()).toEqual(reset);
    expect(controller.error.value).toBe('');
    priced(h, PEAK);
    await controller.startBot('bot-1');
    expect(h.bot()).toMatchObject({ status: 'running', goalState: { baselineValue: '110', outcome: 'active' } });
  });

  it('is held also when only the last look before a paper fill shows it', async () => {
    const h = await watched({ mode: 'paper' });
    planned(h);
    const plan = h.deps.agent.planSwap.getMockImplementation()!;
    h.deps.agent.planSwap.mockImplementationOnce(async () => {
      // This tab knows of a peak of 100. Right after its own look, another one has stored 110.
      seenOnce(h, FALLEN, () => {
        const list = vi.spyOn(h.storage, 'listBots').mockImplementationOnce(h.ledger.listBots);
        list.mockImplementationOnce(async () => {
          h.edit(
            (bot) => void Object.assign(bot.goalState!, { peakValue: '110', lastValue: '110', returnPercent: '10' })
          );
          return h.ledger.listBots();
        });
        vi.spyOn(h.storage, 'saveGoalProgress')
          .mockImplementationOnce(h.ledger.saveGoalProgress)
          .mockRejectedValueOnce(new Error(UNAVAILABLE))
          .mockRejectedValueOnce(new Error(UNAVAILABLE));
      });
      return plan();
    });
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    const stored = await settles(h);
    expect(stored.status).toBe('paused');
    expect(messages(stored).slice(0, 2)).toEqual([ENDED, UNAVAILABLE]);
  });

  it.each(['live', 'paper'] as const)('is not made of a goal that goes on: %s', async (mode) => {
    const h = await high({ mode });
    // Above the limit, and neither this value nor a failure that follows it can be stored.
    let recover = () => undefined as void;
    seenOnce(h, NEAR, () => void (recover = unavailable(h, 'saveGoalProgress', 'saveBot', 'flagBot')));
    await controller.tick();
    expect(h.bot().status).toBe('running');
    recover();
    controller.error.value = '';
    const progress = vi.spyOn(h.storage, 'saveGoalProgress');
    priced(h, NEAR);
    expect(await nextCheck()).toEqual(mode === 'paper' ? ['bot-1'] : []);
    expect(h.bot().goalState).toMatchObject({ peakValue: '110', outcome: 'active' });
    // Only the fault of the live bot was held.
    expect(controller.error.value).toBe(mode === 'paper' ? '' : UNAVAILABLE);
    expect(progress).not.toHaveBeenCalled();
  });
});

describe('the end of a goal that a turn stores at once', () => {
  it.each([
    ['target', (h: Watched) => priced(h, '3')],
    [
      'expired',
      (h: Watched) => {
        // The period of the goal ends while the price is on its way.
        h.edit((bot) => void (bot.goalState!.startedAt = Date.now() + 1_000 - DRAWDOWN.durationMs));
        seenOnce(h, OPENING, () => advance(2_000));
      },
    ],
  ] as const)('leaves nothing that the next check would write: %s', async (outcome, prepare) => {
    const h = await watched({});
    advance(MINUTE / 2);
    prepare(h);
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { outcome } });
    const stored = structuredClone(h.bot());
    const progress = vi.spyOn(h.storage, 'saveGoalProgress');
    expect(await nextCheck()).toEqual([]);
    expect(progress).not.toHaveBeenCalled();
    expect(h.bot()).toEqual(stored);
  });
});

describe('what a paid answer costs', () => {
  const HOUR = 60 * MINUTE;
  const ADVICE = { inputTokens: 7, outputTokens: 5, requests: 1 };
  const BOTH = { inputTokens: 107, outputTokens: 15, requests: 2 };
  /** Something another tab does in the moment before the cost of the next answer is written, however it is written. */
  const beforeCost = (h: ReturnType<typeof setup>, action: () => Promise<unknown>) => {
    const { addUsage } = h.storage;
    if (!addUsage) return h.beforeNextSave(action);
    vi.spyOn(h.storage as Required<typeof h.storage>, 'addUsage').mockImplementationOnce(async (...args) => {
      await action();
      return addUsage(...args);
    });
  };
  const MODES = ['live', 'paper'] as const;

  it.each(MODES)('counts a suggestion that is asked for and answered during a turn: %s', async (mode) => {
    const h = await asking({ mode }, async (current) => {
      if (current.propose.mock.calls.length > 1) return;
      advance(1_000);
      expect(await controller.suggestStrategy('bot-1')).toEqual({ kind: 'dca' });
    });
    await controller.tick();
    expect(h.bot().apiUsage).toEqual(BOTH);
    expect(h.bot().state.lastEvaluatedAt).toBe(START);
  });

  it.each(MODES)('counts a suggestion that outlasts the turn, and keeps what the turn stored: %s', async (mode) => {
    const [asked, answer] = [gate(), gate()];
    let advice!: Promise<unknown>;
    const h = await asking({ mode }, async (current) => {
      if (current.propose.mock.calls.length > 1) return;
      advice = controller.suggestStrategy('bot-1');
      await asked.opened;
    });
    h.suggest.mockImplementationOnce(async () => {
      asked.open();
      await answer.opened;
      return { strategy: { kind: 'dca' }, usage: ADVICE };
    });
    await controller.tick();
    const turn = structuredClone(h.bot());
    expect(turn.apiUsage).toEqual(USAGE);
    answer.open();
    await advice;
    expect(h.bot()).toEqual({ ...turn, apiUsage: BOTH });
  });

  it.each(MODES.flatMap((mode) => (['Pause', 'Stop'] as const).map((button) => [button, mode] as const)))(
    'is stored, and a %s of another tab in the moment before that stands: %s',
    async (button, mode) => {
      let stored: BotDefinition | undefined;
      const h = await asking(
        { mode, action: 'buy' },
        (current) =>
          void beforeCost(current, async () => {
            await (button === 'Pause' ? current.ledger.pauseBot!('bot-1', 'user') : current.ledger.stopBot('bot-1'));
            stored = structuredClone(current.bot());
          })
      );
      await controller.tick();
      advance(MINUTE);
      await controller.tick();
      expect(h.bot()).toEqual({ ...stored, apiUsage: USAGE });
      expect(h.propose).toHaveBeenCalledOnce();
      expect(h.live.execute).not.toHaveBeenCalled();
      expect(controller.sessionActiveIds.value).toEqual([]);
    }
  );

  it.each(MODES)('does not bring back a bot that another tab deletes in the moment before that: %s', async (mode) => {
    const h = await asking({ mode, action: 'buy' }, (current) => void beforeCost(current, () => remove(current)));
    await controller.tick();
    expect(h.bot()).toBeUndefined();
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe('bots.errors.config');
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it.each(
    MODES.flatMap((mode) => [
      ['that another tab stops', mode, (h: ReturnType<typeof setup>) => h.ledger.stopBot('bot-1')] as const,
      ['that goes on', mode, async () => undefined] as const,
    ])
  )('a suggestion changes nothing but the cost of a bot %s: %s', async (_name, mode, decide) => {
    const h = await asking({ mode });
    let stored: BotDefinition | undefined;
    h.suggest.mockImplementationOnce(async () => {
      await decide(h);
      stored = structuredClone(h.bot());
      return { strategy: { kind: 'dca' }, usage: ADVICE };
    });
    await controller.suggestStrategy('bot-1');
    expect(h.bot()).toEqual({ ...stored, apiUsage: ADVICE });
  });

  it.each(MODES)('a suggestion does not bring back a bot that another tab deletes: %s', async (mode) => {
    const h = await asking({ mode });
    h.suggest.mockImplementationOnce(async () => {
      await remove(h);
      return { strategy: { kind: 'dca' }, usage: ADVICE };
    });
    await expect(controller.suggestStrategy('bot-1')).rejects.toThrow('bots.errors.config');
    expect(h.bot()).toBeUndefined();
  });

  it.each(MODES)(
    'is stored with its time when the reads after it fail, so a Continue does not ask: %s',
    async (mode) => {
      const h = await asking({ mode }, (current) => {
        if (current.propose.mock.calls.length > 1) return;
        vi.spyOn(current.storage, 'listBots')
          .mockRejectedValueOnce(new Error(UNAVAILABLE))
          .mockRejectedValueOnce(new Error(UNAVAILABLE));
      });
      await controller.tick();
      expect(h.bot()).toMatchObject({ status: 'attention', apiUsage: USAGE, state: { lastEvaluatedAt: START } });
      await controller.startBot('bot-1', { continueRun: true });
      for (let minute = 1; minute < 60; minute++) {
        advance(MINUTE);
        await controller.tick();
      }
      expect(h.propose).toHaveBeenCalledOnce();
      advance(MINUTE);
      await controller.tick();
      expect(h.propose).toHaveBeenCalledTimes(2);
      expect(h.bot().apiUsage).toEqual({ inputTokens: 200, outputTokens: 20, requests: 2 });
    }
  );

  it.each([
    ['live', 'hold'],
    ['live', 'buy'],
    ['paper', 'hold'],
    ['live', 'fail'],
    ['paper', 'fail'],
  ] as const)('comes with a time that no later save of the turn moves back: %s, %s', async (mode, then) => {
    const h = await asking({ mode, action: then === 'hold' ? 'hold' : 'buy' });
    const saved: number[] = [];
    const save = h.storage.saveBot;
    vi.spyOn(h.storage, 'saveBot').mockImplementation(async (bot) => {
      saved.push(bot.state.lastEvaluatedAt);
      await save(bot);
    });
    h.live.execute.mockImplementationOnce(async (bot) => {
      if (then === 'fail') throw new Error('bots.errors.quote');
      await h.fill(await h.send(bot));
    });
    // The provider answers after two seconds. The evaluation keeps the time at which it began.
    const answer = h.propose.getMockImplementation()!;
    h.propose.mockImplementation(async () => {
      advance(2_000);
      return answer();
    });
    await controller.tick();
    expect(saved.length).toBeGreaterThan(0);
    expect(new Set(saved)).toEqual(new Set([START]));
    expect(h.bot()).toMatchObject({
      status: then === 'fail' ? 'attention' : 'running',
      state: { lastEvaluatedAt: START },
      apiUsage: USAGE,
    });
  });

  it('is stored when the user pauses the bot here while the provider answers', async () => {
    const h = await asking({}, () => controller.pauseBot('bot-1'));
    await controller.tick();
    expect(pausedByUser(h.bot())).toBe(true);
    expect(h.bot().apiUsage).toEqual(USAGE);
    expect(controller.error.value).toBe('');
  });

  it.each(MODES)('a pause pressed here during the read after the answer is the last word: %s', async (mode) => {
    let paused: BotDefinition | undefined;
    const h = await asking({ mode, action: 'buy' }, (current) => {
      // The read answers with the record from before the pause.
      vi.spyOn(current.storage, 'listBots').mockImplementationOnce(async () => {
        const before = await current.ledger.listBots();
        await controller.pauseBot('bot-1');
        paused = structuredClone(current.bot());
        return before;
      });
    });
    await controller.tick();
    expect(pausedByUser(paused!)).toBe(true);
    expect(h.bot()).toEqual(paused);
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(h.deps.agent.planSwap).not.toHaveBeenCalled();
    expect(controller.error.value).toBe('');
  });

  it('says nothing about a bot that the user deletes here while the provider answers', async () => {
    const h = await asking({ mode: 'paper' }, async () => {
      await controller.stopBot('bot-1');
      await controller.deleteBot('bot-1');
    });
    await controller.tick();
    expect(h.bot()).toBeUndefined();
    expect(controller.error.value).toBe('');
  });

  it.each([
    ['once', 1, 'running', USAGE, 1],
    ['twice', 2, 'attention', USAGE, 0],
  ] as const)('is written exactly once when the write fails %s', async (_name, failures, status, usage, orders) => {
    const h = await asking({ action: 'buy' }, (current) => {
      const write = vi.spyOn(current.storage as Required<typeof current.storage>, 'addUsage');
      for (let i = 0; i < failures; i++) write.mockRejectedValueOnce(new Error(UNAVAILABLE));
    });
    await controller.tick();
    expect(h.bot()).toMatchObject({ status, apiUsage: usage });
    expect(errorsOf(h.bot())).toEqual(orders ? [] : [UNAVAILABLE]);
    expect(h.live.execute).toHaveBeenCalledTimes(orders);
    expect(h.bot().state.lastEvaluatedAt).toBe(usage.requests ? START : 0);
  });

  const NOTHING = { inputTokens: 0, outputTokens: 0, requests: 0 };
  /** The write of the cost fails in the turn that asked, as often as the turn tries it. */
  const refused = (current: ReturnType<typeof setup>) => {
    const write = vi.spyOn(current.storage as Required<typeof current.storage>, 'addUsage');
    for (let i = 0; i < 3; i++) write.mockRejectedValueOnce(new Error(UNAVAILABLE));
  };

  it.each([
    ['takes it along with the flag', knowing, USAGE, START, 1],
    ['is the shipped one', (h: ReturnType<typeof setup>) => h, USAGE, START, 1],
    ['does not know of it', unknowing, NOTHING, 0, 2],
  ] as const)(
    'that could not be stored goes with the flag of the live bot, to a ledger that %s',
    async (_name, prepare, usage, lastEvaluatedAt, questions) => {
      const h = await asking({}, (current) => {
        if (current.propose.mock.calls.length === 1) refused(current);
      });
      prepare(h);
      const flag = vi.spyOn(h.storage as Required<typeof h.storage>, 'flagBot');
      await controller.tick();
      expect(flag.mock.calls).toEqual([
        ['bot-1', UNAVAILABLE, { onlyRunning: true, cost: { usage: USAGE, evaluatedAt: START } }],
      ]);
      expect(h.bot()).toMatchObject({ status: 'attention', apiUsage: usage, state: { lastEvaluatedAt } });
      expect(errorsOf(h.bot())).toEqual([UNAVAILABLE]);
      // With its time, a Continue does not ask and pay again at once.
      await controller.startBot('bot-1', { continueRun: true });
      advance(MINUTE);
      await controller.tick();
      expect(h.propose).toHaveBeenCalledTimes(questions);
    }
  );

  it('that goes with a flag which fails is counted once with the record that is saved instead', async () => {
    const h = knowing(await asking({}, refused));
    const flag = vi.spyOn(h.storage as Required<typeof h.storage>, 'flagBot').mockRejectedValue(new Error(UNAVAILABLE));
    await controller.tick();
    expect(flag).toHaveBeenCalledOnce();
    expect(h.bot()).toMatchObject({ status: 'attention', apiUsage: USAGE, state: { lastEvaluatedAt: START } });
    expect(errorsOf(h.bot())).toEqual([UNAVAILABLE]);
  });

  it('does not go with a fault that is held and stored later', async () => {
    const h = knowing(await asking({}, refused));
    const flag = vi.spyOn(h.storage as Required<typeof h.storage>, 'flagBot');
    flag.mockRejectedValueOnce(new Error(UNAVAILABLE));
    vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error(UNAVAILABLE));
    await controller.tick();
    expect(h.bot().status).toBe('running');
    await nextCheck();
    expect(flag.mock.calls.map(([, , options]) => options)).toEqual([
      { onlyRunning: true, cost: { usage: USAGE, evaluatedAt: START } },
      { onlyRunning: true },
    ]);
    expect(h.bot()).toMatchObject({ status: 'attention', apiUsage: NOTHING });
  });

  it('is tried once more after the turn, whose run another tab has stopped', async () => {
    const h = await asking({ mode: 'paper' }, async (current) => {
      vi.spyOn(current.storage as Required<typeof current.storage>, 'addUsage')
        .mockRejectedValueOnce(new Error(UNAVAILABLE))
        .mockRejectedValueOnce(new Error(UNAVAILABLE));
      await current.ledger.stopBot('bot-1');
    });
    await controller.tick();
    // No flag and no save of the turn can carry it: the run is over.
    expect(h.bot()).toMatchObject({ status: 'stopped', apiUsage: USAGE, state: { lastEvaluatedAt: 0 } });
    expect(errorsOf(h.bot())).toEqual([]);
  });

  it('is no part of a flag once the ledger has it', async () => {
    const h = knowing(await asking({ action: 'buy' }));
    h.live.execute.mockRejectedValueOnce(new Error('bots.errors.quote'));
    const flag = vi.spyOn(h.storage as Required<typeof h.storage>, 'flagBot');
    await controller.tick();
    expect(flag.mock.calls).toEqual([['bot-1', 'bots.errors.quote', { onlyRunning: true }]]);
    expect(h.bot()).toMatchObject({ status: 'attention', apiUsage: USAGE });
  });

  it.each([
    ['a paper bot', 'paper', () => undefined],
    ['a ledger that cannot flag', 'live', (h: ReturnType<typeof setup>) => void delete h.storage.flagBot],
    ['a flag that is saved by hand', 'live', (h: ReturnType<typeof setup>) => void unavailable(h, 'flagBot')],
  ] as const)('goes along with the record that is saved with the failure: %s', async (_name, mode, prepare) => {
    for (const failures of [2, 3]) {
      vi.setSystemTime(START);
      const h = await asking({ mode }, (current) => {
        if (current.propose.mock.calls.length > 1) return;
        const write = vi.spyOn(current.storage as Required<typeof current.storage>, 'addUsage');
        for (let i = 0; i < failures; i++) write.mockRejectedValueOnce(new Error(UNAVAILABLE));
      });
      prepare(h);
      await controller.tick();
      expect({ failures, ...h.bot() }).toMatchObject({ failures, status: 'attention', apiUsage: USAGE });
      expect(errorsOf(h.bot())).toEqual([UNAVAILABLE]);
      // The time of the question is stored too, so a Continue does not ask and pay again at once.
      await controller.startBot('bot-1', { continueRun: true });
      advance(MINUTE);
      await controller.tick();
      expect(h.propose).toHaveBeenCalledOnce();
      controller.dispose();
    }
  });

  it.each([
    ['once', 1, { strategy: { kind: 'dca' } }, ADVICE],
    ['twice', 2, UNAVAILABLE, { inputTokens: 0, outputTokens: 0, requests: 0 }],
  ] as const)('of a suggestion is written once when the write fails %s', async (_name, failures, answer, usage) => {
    const h = await asking({ mode: 'paper' });
    const write = vi.spyOn(h.storage as Required<typeof h.storage>, 'addUsage');
    for (let i = 0; i < failures; i++) write.mockRejectedValueOnce(new Error(UNAVAILABLE));
    const ended = await controller.suggestStrategy('bot-1').then(
      (strategy) => ({ strategy }),
      (failure: Error) => failure.message
    );
    expect(ended).toEqual(answer);
    expect(h.bot().apiUsage).toEqual(usage);
    expect(h.suggest).toHaveBeenCalledOnce();
  });

  it.each([
    ['goes on', 'attention', START, async () => undefined],
    ['is paused by another tab', 'paused', 0, (h: ReturnType<typeof setup>) => h.ledger.pauseBot!('bot-1', 'user')],
  ] as const)(
    'comes with its time from a ledger without that step only if the run %s',
    async (_name, status, lastEvaluatedAt, decide) => {
      const h = await asking({}, async (current) => {
        await decide(current);
        // The first read is for the cost. The two after it fail.
        vi.spyOn(current.storage, 'listBots')
          .mockImplementationOnce(current.ledger.listBots)
          .mockRejectedValueOnce(new Error(UNAVAILABLE))
          .mockRejectedValueOnce(new Error(UNAVAILABLE));
      });
      delete h.storage.addUsage;
      await controller.tick();
      expect(h.bot()).toMatchObject({ status, apiUsage: USAGE, state: { lastEvaluatedAt } });
    }
  );

  it.each(MODES)('is added to a fresh record by a ledger without that step: %s', async (mode) => {
    const h = await asking({ mode }, async (current) => {
      if (current.propose.mock.calls.length > 1) return;
      await controller.suggestStrategy('bot-1');
      vi.spyOn(current.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));
    });
    delete h.storage.addUsage;
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'running', apiUsage: BOTH, state: { lastEvaluatedAt: START } });
    // A bot that is gone stays gone here as well.
    h.suggest.mockImplementationOnce(async () => {
      await remove(h);
      return { strategy: { kind: 'dca' }, usage: ADVICE };
    });
    await expect(controller.suggestStrategy('bot-1')).rejects.toThrow('bots.errors.config');
    expect(h.bot()).toBeUndefined();
  });
});

describe('a bot that another tab deletes in the middle of its turn', () => {
  /** The turn ends the run in this tab, creates nothing and shows what the first read of the next turn would show. */
  const gone = async (h: ReturnType<typeof setup>, orders = 0) => {
    for (let i = 0; i < 2; i++) {
      expect(h.bot()).toBeUndefined();
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(controller.bots.value).toEqual([]);
      expect(controller.error.value).toBe('bots.errors.config');
      expect(h.live.execute).toHaveBeenCalledTimes(orders);
      advance(MINUTE);
      await controller.tick();
    }
  };

  it.each(['live', 'paper'] as const)('after the cost of its answer was stored: %s', async (mode) => {
    const h = await asking({ mode, action: 'buy' }, (current) => {
      const { addUsage } = current.storage;
      vi.spyOn(current.storage as Required<typeof current.storage>, 'addUsage').mockImplementationOnce(
        async (...args) => {
          const known = await addUsage!(...args);
          await remove(current);
          return known;
        }
      );
    });
    await controller.tick();
    await gone(h);
  });

  it.each(['live', 'paper'] as const)('although the reads after that get no answer: %s', async (mode) => {
    const h = await asking({ mode, action: 'buy' }, async (current) => {
      await remove(current);
      const list = vi.spyOn(current.storage, 'listBots');
      for (let i = 0; i < 3; i++) list.mockRejectedValueOnce(new Error(UNAVAILABLE));
    });
    await controller.tick();
    expect(controller.error.value).toBe('bots.errors.config');
    // The page's list could not be read again either. The third failure is for this tick.
    await controller.tick();
    await controller.tick();
    await gone(h);
  });

  it.each([
    ['live', 'hold', 'the last save'],
    ['live', 'buy', 'the save before its order'],
  ] as const)('right before a save: %s, %s (%s)', async (mode, action, _where) => {
    const h = await asking({ mode, action }, (current) => current.beforeNextSave(() => remove(current)));
    await controller.tick();
    await gone(h);
  });

  it('right before the save that follows its order', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementationOnce(async (bot) => {
      await h.fill(await h.send(bot));
      h.beforeNextSave(() => remove(h));
    });
    await controller.tick();
    await gone(h, 1);
  });

  it('keeps the reason of the executor, which may concern an order', async () => {
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementationOnce(async () => {
      await remove(h);
      throw new BotFlagged('bots.errors.receipt');
    });
    await controller.tick();
    expect(h.bot()).toBeUndefined();
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe('bots.errors.receipt');
  });
});

describe('a bot that another tab stops and edits in the moment before a save of its turn', () => {
  const goal = { title: 'Grow', targetReturnPercent: '500', maxLossPercent: '50', durationMs: 12 * 60 * MINUTE };
  type Harness = ReturnType<typeof setup>;
  it.each([
    ['the save before its order', 0, async () => setup([dailyBot()]), undefined],
    ['the save of the signal of a Smart bot', 0, async () => setup([smartBot()]), undefined],
    ['the last save of a turn that places no order', 0, () => asking(), undefined],
    [
      'the save after its order',
      1,
      async () => setup([dailyBot('bot-1', { goal })]),
      async (h: Harness, bot: BotDefinition) => void (await h.fill(await h.send(bot))),
    ],
  ] as const)('keeps the edit, sends nothing more and says why it stopped: %s', async (_name, orders, begin, order) => {
    const h: Harness = await begin();
    if (!controller.sessionActiveIds.value.length)
      await controller.startBot('bot-1', { continueRun: !!h.bot().smartDenominator });
    let edited: BotDefinition | undefined;
    const interfere = () =>
      h.beforeNextSave(async () => {
        await h.ledger.stopBot('bot-1');
        await h.ledger.saveBot({ ...structuredClone(h.bot()), name: 'Edited', status: 'idle' });
        edited = structuredClone(h.bot());
      });
    if (order)
      h.live.execute.mockImplementationOnce(async (bot) => {
        await order(h, bot);
        interfere();
      });
    else interfere();
    await controller.tick();
    expect(edited).toMatchObject({ name: 'Edited', status: 'idle', portfolio: { trades: orders } });
    expect(controller.error.value).toBe('bots.errors.stale');
    for (let i = 0; i < 3; i++) {
      expect(h.bot()).toEqual(edited);
      expect(h.live.execute).toHaveBeenCalledTimes(orders);
      expect(controller.sessionActiveIds.value).toEqual([]);
      advance(MINUTE);
      await controller.tick();
      await controller.continueRuns();
    }
  });
});

describe('a paper bot that another tab decides about while this tab works on it', () => {
  type Harness = ReturnType<typeof setup>;
  const goal = { title: 'Grow', targetReturnPercent: '500', maxLossPercent: '50', durationMs: 12 * 60 * MINUTE };
  const edit = async (h: Harness, changes: Partial<BotDefinition>) => {
    await h.ledger.stopBot('bot-1');
    await h.ledger.saveBot({ ...structuredClone(h.bot()), name: 'Theirs', status: 'idle', ...changes });
  };
  const OTHERS = [
    ['pauses', (h: Harness) => h.ledger.pauseBot!('bot-1', 'user')],
    ['stops', (h: Harness) => h.ledger.stopBot('bot-1')],
    ['edits', (h: Harness) => edit(h, {})],
    ['switches to live', (h: Harness) => edit(h, { mode: 'live' })],
    ['deletes', remove],
    [
      'starts a new run of',
      async (h: Harness) => {
        await edit(h, {});
        await h.ledger.saveBot(
          { ...structuredClone(h.bot()), status: 'running', sessionExpiresAt: Date.now() + 2 * DAY },
          { expected: control(h.bot()), reviewed: structuredClone(h.bot()) }
        );
      },
    ],
  ] as const;
  /** Which save of a turn the other tab comes before, and how that turn is reached. */
  const SAVES: Record<string, (act: (h: Harness) => Promise<unknown>) => ReturnType<typeof asking>> = {
    'the last save': async (act) => asking({ mode: 'paper' }, (h) => h.beforeNextSave(() => act(h))),
    'the save of its cost': async (act) => {
      const h = await asking({ mode: 'paper' }, (current) => current.beforeNextSave(() => act(current)));
      delete h.storage.addUsage;
      return h;
    },
    'the save of its fill': async (act) => {
      const h = await asking({ mode: 'paper', action: 'buy', goal }, (current) =>
        current.beforeNextSave(() => act(current))
      );
      planned(h);
      return h;
    },
    'the save of its failure': async (act) => {
      const h = await asking({ mode: 'paper', action: 'buy' });
      h.deps.agent.planSwap.mockImplementation(async () => {
        h.beforeNextSave(() => act(h));
        throw new Error('bots.errors.quote');
      });
      return h;
    },
  };

  it.each(
    Object.keys(SAVES)
      .filter((where) => where !== 'the save of its cost')
      .flatMap((where) => OTHERS.map(([name, act]) => [name, where, act] as const))
  )('writes nothing and says nothing when that tab %s it just before %s', async (_name, where, act) => {
    let theirs: BotDefinition | undefined;
    const h = await SAVES[where](async (current) => {
      await act(current);
      theirs = structuredClone(current.bot());
    });
    knowing(h);
    await controller.tick();
    expect(h.bot()).toEqual(theirs);
    expect(controller.error.value).toBe('');
    expect(controller.sessionActiveIds.value).toEqual([]);
    advance(2 * 60 * MINUTE);
    await controller.tick();
    expect(h.bot()).toEqual(theirs);
    expect(h.propose).toHaveBeenCalledOnce();
    expect(controller.error.value).toBe('');
  });

  it.each(OTHERS)('counts a paid answer beside what that tab did when it %s it', async (name, act) => {
    let theirs: BotDefinition | undefined;
    const h = knowing(
      await SAVES['the save of its cost'](async (current) => {
        await act(current);
        theirs = structuredClone(current.bot());
      })
    );
    await controller.tick();
    // A read shows the end of the run, not a refused save. Then the next turn ends the session.
    await controller.tick();
    if (theirs) expect(h.bot()).toEqual({ ...theirs, apiUsage: USAGE, state: h.bot().state });
    else expect(h.bot()).toBeUndefined();
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.propose).toHaveBeenCalledOnce();
    if (!['deletes', 'starts a new run of'].includes(name)) expect(controller.error.value).toBe('');
  });

  it.each([
    ['Continue', { continueRun: true }, 'stopped', (h: Harness) => h.ledger.stopBot('bot-1')],
    ['Continue', { continueRun: true }, 'idle', (h: Harness) => edit(h, {})],
    ['Continue', { continueRun: true }, undefined, remove],
    ['Start', {}, 'stopped', (h: Harness) => h.ledger.stopBot('bot-1')],
    ['Start', {}, 'running', OTHERS[5][1]],
  ] as const)('a waiting %s does not bring back the run: %o, now %s', async (_name, options, status, act) => {
    const h = await asking({ mode: 'paper' });
    knowing(h);
    await controller.tick();
    await controller.pauseBot('bot-1');
    advance(MINUTE);
    let theirs: BotDefinition | undefined;
    const { ready } = h.deps.agent;
    h.deps.agent.ready = async () => {
      await act(h);
      theirs = structuredClone(h.bot());
      return ready();
    };
    await expect(controller.startBot('bot-1', options)).rejects.toThrow('bots.errors.session');
    expect(theirs?.status).toBe(status);
    expect(h.bot()).toEqual(theirs);
    // The page shows the authoritative decision and reports the rejected start.
    expect(controller.bots.value).toEqual(theirs ? [theirs] : []);
    expect(controller.error.value).toBe('bots.errors.session');
    expect(controller.busy.value).toBe(false);
    expect(controller.sessionActiveIds.value).toEqual([]);
    advance(2 * 60 * MINUTE);
    await controller.tick();
    expect(h.bot()).toEqual(theirs);
    expect(h.propose).toHaveBeenCalledOnce();
  });

  it.each(OTHERS)('the shipped ledger refuses the last save of a turn once that tab %s it', async (_name, act) => {
    let theirs: BotDefinition | undefined;
    const h = await SAVES['the last save'](async (current) => {
      await act(current);
      theirs = structuredClone(current.bot());
    });
    await controller.tick();
    expect(h.bot()).toEqual(theirs);
    expect(controller.error.value).toBe('');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it.each([
    ['a stand-in', knowing],
    ['the shipped one', (h: Harness) => h],
  ] as const)('an automatic continuation of it does not count as continued, with %s', async (_name, prepare) => {
    const h = prepare(setup([{ ...interrupted(), mode: 'paper' }]));
    await controller.initialize();
    const { ready } = h.deps.agent;
    h.deps.agent.ready = async () => {
      await h.ledger.pauseBot!('bot-1', 'user');
      return ready();
    };
    expect(await controller.continueRuns()).toEqual([]);
    expect(pausedByUser(h.bot())).toBe(true);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe('');
  });

  it.each(['the last save', 'the save of its fill'])(
    'keeps a pause even when a wrapper drops the control state: %s',
    async (w) => {
      const h = unknowing(await SAVES[w]((current) => current.ledger.pauseBot!('bot-1', 'user')));
      await controller.tick();
      expect(h.bot().status).toBe('paused');
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(controller.error.value).toBe('');
    }
  );

  /**
   * A paper lot of 3.8 DAI, bought for 2 XOR, in a pool where selling all of it moves the price by 10%. Its strategy
   * then sells 1.8 DAI first. `quoted` runs when the node answers for that part, and `priced` when it is asked about
   * the 2 DAI left, for which it has no answer.
   */
  async function splitting(
    prepare: (h: Harness) => Harness,
    { quoted, priced }: { quoted?: (h: Harness) => void; priced?: (h: Harness) => void }
  ) {
    const base = smartBot();
    const h = prepare(
      setup([
        {
          ...base,
          mode: 'paper',
          status: 'idle',
          sessionExpiresAt: 0,
          strategy: { ...base.strategy, quotePolicy: 'smart-v4' },
          state: { lastEvaluatedAt: 0, lastTradeAt: START - 2 * 60 * MINUTE },
          portfolio: {
            ...base.portfolio,
            holdings: { [XOR.address]: toCodec('7.9', 18), [DAI.address]: toCodec('3.8', 18) },
            feesPaidCodec: FEE,
            trades: 1,
            openLotPrincipalCodec: toCodec('2', 18),
            openLotFeeCodec: FEE,
          },
        },
      ])
    );
    const network = { genesisHash: NETWORK, runtimeSpecVersion: 142, blockNumber: 1_000 };
    Object.assign(h.deps.agent.status().node, { ...network, endpoint: 'wss://node.example' });
    const meta = (asset: typeof XOR, value: string) => ({ asset, value, codec: toCodec(value, 18), decimals: 18 });
    const plan = (amountIn: string, amountOut: string, ideal: string, priceImpact: string) => ({
      mode: 'unsigned',
      requiresWallet: false,
      canExecute: false,
      plannedAt: Date.now(),
      expiresAt: Date.now() + MINUTE,
      network,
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
        raw: { amount: toCodec(amountOut, 18), amountWithoutImpact: toCodec(ideal, 18) },
        minMaxCodec: ((BigInt(toCodec(amountOut, 18)) * 995n) / 1000n).toString(),
        priceImpact,
      },
      warnings: [],
      fees: [{ asset: XOR, amount: '0.1', amountCodec: FEE, source: 'static' }],
    });
    h.deps.agent.planSwap.mockImplementation(async ({ amount }: { amount: string }) => {
      if (amount === '3.8') return plan('3.8', '3.6', '4', '-10.00');
      if (amount === '1.8') {
        quoted?.(h);
        return plan('1.8', '1.8', '1.875', '-4.00');
      }
      priced?.(h);
      throw new Error('bots.errors.network');
    });
    await controller.initialize();
    await controller.startBot('bot-1');
    return h;
  }
  const amounts = (h: Harness) => h.deps.agent.planSwap.mock.calls.map(([request]) => request.amount);
  const LEDGERS = [
    ['a stand-in', knowing],
    ['the shipped one', (h: Harness) => h],
  ] as const;

  it.each(
    LEDGERS.flatMap(([ledger, prepare]) =>
      OTHERS.slice(0, 2).map(([name, act]) => [name, ledger, prepare, act] as const)
    )
  )(
    'a part of its lot is not sold once that tab %s it before the save of the sale, with %s',
    async (_name, _ledger, prepare, act) => {
      let theirs: BotDefinition | undefined;
      const h = await splitting(prepare, {
        quoted: (current) =>
          current.beforeNextSave(async () => {
            await act(current);
            theirs = structuredClone(current.bot());
          }),
      });
      await controller.tick();
      expect(theirs!.status).not.toBe('running');
      expect(theirs!.portfolio.trades).toBe(1);
      expect(h.bot()).toEqual(theirs);
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(controller.error.value).toBe('');
      // What is left of a sale that nobody stored is not priced either.
      expect(amounts(h)).toEqual(['3.8', '1.8']);
      advance(2 * 60 * MINUTE);
      await controller.tick();
      expect(h.bot()).toEqual(theirs);
      expect(controller.error.value).toBe('');
    }
  );

  it.each(LEDGERS)('a part of its lot is stored as sold before the rest is priced, with %s', async (_name, prepare) => {
    let before: BotDefinition | undefined;
    const h = await splitting(prepare, { priced: (current) => (before = structuredClone(current.bot())) });
    await controller.tick();
    expect(amounts(h)).toEqual(['3.8', '1.8', '2']);
    // 1.8 XOR less 0.5% slippage and the fee.
    const sold = {
      trades: 2,
      holdings: { [XOR.address]: toCodec('9.591', 18), [DAI.address]: toCodec('2', 18) },
      feesPaidCodec: toCodec('0.2', 18),
      openLotDaiCodec: toCodec('3.8', 18),
      partialSaleInputCodec: toCodec('1.8', 18),
      partialSaleFullImpactPercent: '10.00',
      stressedExit: true,
    };
    expect(before).toMatchObject({ status: 'running', portfolio: sold });
    expect(h.bot()).toMatchObject({ status: 'running', portfolio: sold });
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(controller.error.value).toBe('');
  });

  it('a save that is refused for another reason still flags it and shows why', async () => {
    const h = knowing(await asking({ mode: 'paper' }));
    vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error('bots.errors.stale'));
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual(['bots.errors.stale']);
    expect(controller.error.value).toBe('bots.errors.stale');
  });

  it.each([
    ['once', 1, 'attention', ['bots.errors.stale']],
    ['twice', 2, 'attention', ['bots.errors.stale']],
    // The turn looks once more at the record before it flags the bot.
    ['three times', 3, 'running', []],
  ] as const)(
    'such a refusal is told also when the read after it fails %s',
    async (_name, failures, status, errors) => {
      const h = await asking({ mode: 'paper' });
      // The last save of the turn. The other tab has done nothing: the ledger has a reason of its own.
      vi.spyOn(h.storage, 'saveBot').mockImplementationOnce(async () => {
        const list = vi.spyOn(h.storage, 'listBots');
        for (let i = 0; i < failures; i++) list.mockRejectedValueOnce(new Error(UNAVAILABLE));
        throw new Error('bots.errors.stale');
      });
      await controller.tick();
      expect(controller.error.value).toBe('bots.errors.stale');
      expect(h.bot().status).toBe(status);
      expect(errorsOf(h.bot())).toEqual(errors);
      expect(controller.sessionActiveIds.value).toEqual([]);
    }
  );

  it.each(OTHERS)('one failed read does not turn it into a fault when that tab %s it', async (_name, act) => {
    let theirs: BotDefinition | undefined;
    const h = await SAVES['the last save'](async (current) => {
      await act(current);
      theirs = structuredClone(current.bot());
      vi.spyOn(current.storage, 'listBots').mockRejectedValueOnce(new Error(UNAVAILABLE));
    });
    await controller.tick();
    expect(h.bot()).toEqual(theirs);
    expect(controller.error.value).toBe('');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('shows why a turn failed when neither that nor a read after it goes through', async () => {
    const h = await asking({ mode: 'paper', action: 'buy' });
    h.deps.agent.planSwap.mockImplementation(async () => {
      vi.spyOn(h.storage, 'saveBot').mockImplementationOnce(async () => {
        failTwice(h, 'listBots');
        throw new Error(UNAVAILABLE);
      });
      throw new Error('bots.errors.quote');
    });
    await controller.tick();
    expect(h.bot().status).toBe('running');
    expect(controller.error.value).toBe('bots.errors.quote');
  });

  it('shows a failure whose record could not be saved', async () => {
    const h = knowing(await asking({ mode: 'paper', action: 'buy' }));
    h.deps.agent.planSwap.mockImplementation(async () => {
      vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error(UNAVAILABLE));
      throw new Error('bots.errors.quote');
    });
    await controller.tick();
    expect(h.bot().status).toBe('running');
    expect(controller.error.value).toBe('bots.errors.quote');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('a live bot is saved without it', async () => {
    const h = setup([dailyBot()]);
    const save = vi.spyOn(h.storage, 'saveBot');
    await controller.startBot('bot-1');
    await controller.tick();
    expect(save.mock.calls.length).toBeGreaterThan(0);
    for (const [, options] of save.mock.calls) expect(options).toBeUndefined();
  });
});

describe('ticks with and without a block number', () => {
  it('an AI bot is asked once per interval when they alternate', async () => {
    const h = await asking({ intervalMs: 12_000 });
    const at = async (ms: number, block?: number) => {
      vi.setSystemTime(START + ms);
      await controller.tick(block);
      return h.propose.mock.calls.length;
    };
    expect(await at(0, 1_000)).toBe(1);
    expect(await at(6_000, 1_001)).toBe(1);
    // Due, and the timer comes before the block.
    expect(await at(12_000)).toBe(2);
    expect(await at(18_000, 1_003)).toBe(2);
    expect(await at(24_000, 1_004)).toBe(3);
    // From here on by blocks again.
    expect(await at(29_000, 1_005)).toBe(3);
    expect(await at(35_000, 1_006)).toBe(4);
  });
});

describe('a turn that fails after another tab has stopped the bot and made something else of it', () => {
  type Harness = ReturnType<typeof setup>;
  /** The other tab stops the bot and saves it as an idle one in this mode. */
  const switched = async (h: Harness, mode: BotDefinition['mode']) => {
    await h.ledger.stopBot('bot-1');
    await h.ledger.saveBot({ ...structuredClone(h.bot()), name: 'Theirs', mode, status: 'idle' });
  };
  const paperRun = async (h: Harness) => {
    await switched(h, 'paper');
    await h.ledger.saveBot(
      { ...structuredClone(h.bot()), status: 'running', sessionExpiresAt: Date.now() + DAY },
      { expected: control(h.bot()), reviewed: structuredClone(h.bot()) }
    );
  };
  const liveRun = async (h: Harness) => {
    await switched(h, 'live');
    advance(1_000);
    await h.live.authorize(structuredClone(h.bot()));
  };
  it.each([
    ['live', 'an idle paper bot', (h: Harness) => switched(h, 'paper'), 'bots.errors.stale'],
    ['live', 'a paper run', paperRun, 'bots.errors.stale'],
    ['live', 'another live run', liveRun, 'bots.errors.session'],
    ['paper', 'a live run', liveRun, 'bots.errors.quote'],
    ['paper', 'another paper run', (h: Harness) => (advance(1_000), paperRun(h)), 'bots.errors.quote'],
  ] as const)('ends the %s run of this tab and leaves %s alone', async (mode, _name, act, reason) => {
    vi.setSystemTime(START);
    const h = setup([dailyBot('bot-1', { mode })]);
    await controller.startBot('bot-1');
    let theirs: BotDefinition | undefined;
    const interfere = async () => {
      await act(h);
      theirs = structuredClone(h.bot());
    };
    if (mode === 'live') h.beforeNextSave(interfere);
    else
      h.deps.agent.planSwap.mockImplementationOnce(async () => {
        await interfere();
        throw new Error('bots.errors.quote');
      });
    // What the executor says about a run that is not the one it was authorized for.
    h.live.execute.mockRejectedValueOnce(new Error('bots.errors.session'));
    await controller.tick();
    expect(theirs).toMatchObject({ name: 'Theirs' });
    const { name, status, sessionExpiresAt, portfolio } = theirs!;
    expect(h.bot()).toMatchObject({ name, mode: theirs!.mode, status, sessionExpiresAt, portfolio });
    expect(errorsOf(h.bot())).toEqual([]);
    expect(controller.error.value).toBe(reason);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.order('order-1')).toBeUndefined();
  });

  it.each([
    // It can concern an order, whichever live run is open by now.
    ['another live run', liveRun, 'attention', ['bots.errors.receipt']],
    ['a paper run', paperRun, 'running', []],
  ] as const)('a fault of the executor that it could not store meets %s', async (_name, act, status, errors) => {
    vi.setSystemTime(START);
    const h = setup([dailyBot()]);
    await controller.startBot('bot-1');
    h.live.execute.mockImplementationOnce(async () => {
      await act(h);
      throw new BotFlagged('bots.errors.receipt', false);
    });
    await controller.tick();
    expect(h.bot()).toMatchObject({ name: 'Theirs', status });
    expect(errorsOf(h.bot())).toEqual(errors);
    expect(controller.error.value).toBe('bots.errors.receipt');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });
});

describe('time and blocks that pass during a tick', () => {
  const CLOCK = [
    ['on the timer', false],
    ['on blocks', true],
  ] as const;
  /** A page that hears of every block, or one that has only its timer. Both go on during a tick. */
  function page(h: ReturnType<typeof setup>, blocks: boolean) {
    let report = (_height: number) => void controller.tick();
    const subscribeBlocks = async (heard: typeof report) => {
      report = heard;
      return () => undefined;
    };
    if (blocks) Object.assign(h.deps, { subscribeBlocks });
    let height = 1_000;
    const pass = (ms: number) => {
      for (let passed = 0; passed < ms; passed += 6_000) {
        advance(6_000);
        report((height += 1));
      }
    };
    return {
      height: () => height,
      pass,
      /** A tick every six seconds, up to this time after the start. Each one ends before the next begins. */
      run: async (until: number) => {
        while (Date.now() < START + until) {
          pass(6_000);
          await new Promise((resolve) => setTimeout(resolve));
        }
      },
    };
  }
  /** This bot comes second in every tick. In the first one the order of the bot before it needs 54 seconds. */
  async function reachedLate(strategy: Partial<BotDefinition['strategy']>, blocks: boolean) {
    vi.setSystemTime(START);
    const base = dailyBot();
    const h = asked(setup([dailyBot('slow'), dailyBot('bot-1', { strategy: { ...base.strategy, ...strategy } })]));
    Object.assign(h.deps, { ai: () => ({ propose: h.propose, suggest: h.suggest, disconnect: vi.fn() }) });
    const app = page(h, blocks);
    await controller.initialize();
    await controller.connectProvider('bot-1', { apiKey: 'test-only', model: 'x', endpoint: '' });
    await controller.startBot('slow');
    await controller.startBot('bot-1');
    h.live.execute.mockImplementationOnce(async (bot) => {
      const id = await h.send(bot);
      app.pass(54_000);
      await h.fill(id);
    });
    return { h, ...app };
  }

  it('the cooldown of an order counts from the newest block, not from the one that the tick began with', async () => {
    vi.setSystemTime(START);
    const base = dailyBot();
    const h = setup([dailyBot('bot-1', { strategy: { ...base.strategy, intervalMs: 10 * MINUTE } })]);
    const { height, pass, run } = page(h, true);
    await controller.initialize();
    await controller.startBot('bot-1');
    const ordered: number[] = [];
    h.live.execute.mockImplementation(async (bot) => {
      ordered.push(height());
      const id = await h.send(bot);
      if (ordered.length === 1) pass(84_000);
      await h.fill(id);
    });
    await run(6_000);
    expect(ordered).toEqual([1_001]);
    // Final in block 1015, and due again a hundred blocks later.
    expect(height()).toBe(1_015);
    await run(114 * 6_000);
    expect(ordered).toHaveLength(1);
    await run(115 * 6_000);
    expect(ordered).toEqual([1_001, 1_115]);
  });

  it.each(CLOCK)('a bot that asks a provider counts its interval from the question, %s', async (_name, blocks) => {
    const { h, pass, run } = await reachedLate({ kind: 'ai', intervalMs: MINUTE }, blocks);
    const at: number[] = [];
    h.propose.mockImplementation(async () => {
      at.push(Date.now() - START);
      // Not from the answer, which takes a while.
      pass(12_000);
      return { proposal: { action: 'hold', amount: '0', reason: 'Answer' }, usage: USAGE };
    });
    await run(150_000);
    expect(at).toEqual([60_000, 120_000]);
    expect(h.bot().state.lastEvaluatedAt).toBe(START + 120_000);
  });

  it.each(CLOCK)('every other bot counts it from the start of the tick, %s', async (_name, blocks) => {
    const { h, run } = await reachedLate({ kind: 'threshold', threshold: '100', direction: 'above' }, blocks);
    const at: number[] = [];
    const price = h.market.getMockImplementation() as (...args: unknown[]) => ReturnType<typeof h.market>;
    h.market.mockImplementation((async (_agent: unknown, bot: BotDefinition) => {
      if (bot.id === 'bot-1') at.push(Date.now() - START);
      return price();
    }) as never);
    await run(150_000);
    expect(at).toEqual([60_000, 66_000, 126_000]);
    expect(h.bot().state.lastEvaluatedAt).toBe(START + 126_000);
  });
});

describe('a manual Continue while a fault is being stored', () => {
  const FAULT = 'bots.errors.quote';
  /** A turn whose fault cannot be stored by either way, and a Continue that waits for the wallet meanwhile. */
  async function overlapping() {
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    const [asked, answer, reached, wallet] = [gate(), gate(), gate(), gate()];
    h.live.execute.mockRejectedValueOnce(new Error(FAULT));
    vi.spyOn(h.storage as Required<typeof h.storage>, 'flagBot').mockImplementationOnce(async () => {
      asked.open();
      await answer.opened;
      vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error(UNAVAILABLE));
      throw new Error(UNAVAILABLE);
    });
    const authorize = h.live.authorize.getMockImplementation()!;
    h.live.authorize.mockImplementationOnce(async (...args) => {
      reached.open();
      await wallet.opened;
      return authorize(...args);
    });
    const tick = controller.tick();
    await asked.opened;
    const start = controller.startBot('bot-1', { continueRun: true }).then(
      () => 'started',
      (failure: Error) => failure.message
    );
    await reached.opened;
    return {
      h,
      fail: async () => (answer.open(), await tick),
      finish: async () => (wallet.open(), await start),
    };
  }
  /** The fault is stored by the next check, and nothing was sent since. */
  const storedLater = async (h: ReturnType<typeof setup>) => {
    expect(controller.sessionActiveIds.value).toEqual([]);
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual([FAULT]);
  };

  it('is refused when the fault comes to be held during it', async () => {
    const { h, fail, finish } = await overlapping();
    await fail();
    expect(await finish()).toBe('bots.errors.session');
    await storedLater(h);
  });

  it('is ended when the fault comes to be held after it', async () => {
    const { h, fail, finish } = await overlapping();
    expect(await finish()).toBe('started');
    await fail();
    expect(controller.error.value).toBe(FAULT);
    await storedLater(h);
  });

  it('replaces the fault that was held when it began', async () => {
    const { h, fail, finish } = await overlapping();
    await fail();
    await finish();
    await controller.startBot('bot-1', { continueRun: true });
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().status).toBe('running');
    expect(errorsOf(h.bot())).toEqual([]);
  });
});

describe('a rejected order whose reason could not be stored', () => {
  const REASON = 'bots.errors.receipt';
  /**
   * A check rejects the open order while the ledger takes no fault. The next read of the order list fails as well, so
   * the owner's turn does not hear of it.
   */
  async function unheard() {
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.tick();
    advance(PENDING_RECONCILE_MS);
    const recover = unavailable(h, 'flagBot', 'saveBot');
    h.live.reconcile.mockClear();
    h.live.reconcile.mockImplementationOnce(async () => {
      vi.spyOn(h.storage, 'listOrders')
        // For the oldest open order, and for the attempt to flag the bot by hand.
        .mockImplementationOnce(h.ledger.listOrders)
        .mockImplementationOnce(h.ledger.listOrders)
        .mockRejectedValueOnce(new Error(UNAVAILABLE));
      throw new Error(REASON);
    });
    await controller.tick();
    recover();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.bot().status).toBe('running');
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    return h;
  }

  it('is kept over the next check of the order when that gets no answer', async () => {
    const h = await unheard();
    advance(PENDING_RECONCILE_MS + 1_000);
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledTimes(2);
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual([REASON]);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe(REASON);
  });

  it('is dropped when the next check settles the order', async () => {
    const h = await unheard();
    advance(PENDING_RECONCILE_MS + 1_000);
    h.live.reconcile.mockImplementationOnce(() => h.fill('order-1'));
    await controller.tick();
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
    expect(errorsOf(h.bot())).toEqual([]);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });

  it('is stored once when the next check rejects the order again', async () => {
    const h = await unheard();
    advance(PENDING_RECONCILE_MS + 1_000);
    h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.policy'));
    await controller.tick();
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual(['bots.errors.policy']);
  });

  it('is dropped when the order is settled before an automatic continuation can store it', async () => {
    const h = setup([interrupted()]);
    await controller.initialize();
    await h.send(h.bot());
    const { flagBot } = h.ledger;
    h.live.reconcile.mockImplementationOnce(async () => {
      const recover = unavailable(h, 'flagBot', 'saveBot');
      vi.spyOn(h.storage, 'listOrders')
        .mockImplementationOnce(h.ledger.listOrders)
        .mockImplementationOnce(h.ledger.listOrders)
        .mockImplementationOnce(async (id) => {
          recover();
          vi.spyOn(h.storage as Required<typeof h.storage>, 'flagBot').mockImplementationOnce(async (...args) => {
            await h.fill('order-1');
            return flagBot!(...args);
          });
          return h.ledger.listOrders(id);
        });
      throw new Error(REASON);
    });
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.bot().portfolio.trades).toBe(1);
    expect(errorsOf(h.bot())).toEqual([]);
    expect(h.bot().status).not.toBe('attention');
  });

  it('is dropped when the check of a later automatic continuation settles the order', async () => {
    const h = setup([interrupted()]);
    await controller.initialize();
    await h.send(h.bot());
    h.live.reconcile.mockImplementationOnce(async () => {
      const recover = unavailable(h, 'flagBot', 'saveBot');
      vi.spyOn(h.storage, 'listOrders')
        .mockImplementationOnce(h.ledger.listOrders)
        .mockImplementationOnce(h.ledger.listOrders)
        // The list after the check fails as well, so this start hears nothing of the rejection.
        .mockImplementationOnce(async () => {
          recover();
          throw new Error(UNAVAILABLE);
        });
      throw new Error(REASON);
    });
    expect(await controller.continueRuns()).toEqual([]);
    h.live.reconcile.mockImplementationOnce(() => h.fill('order-1'));
    expect(await nextCheck()).toEqual(['bot-1']);
    expect(h.bot()).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
    expect(errorsOf(h.bot())).toEqual([]);
  });

  it.each([
    ['at once', false],
    ['at the next check', true],
  ])('is kept when an automatic continuation finds it, and is stored %s', async (_name, stillFailing) => {
    const h = setup([interrupted()]);
    await controller.initialize();
    await h.send(h.bot());
    h.live.reconcile.mockImplementationOnce(async () => {
      const recover = unavailable(h, 'flagBot', 'saveBot');
      vi.spyOn(h.storage, 'listOrders')
        .mockImplementationOnce(h.ledger.listOrders)
        .mockImplementationOnce(h.ledger.listOrders)
        // The ledger works again when the start has failed, or only later.
        .mockImplementationOnce(async (id) => {
          if (!stillFailing) recover();
          else setTimeout(recover, 20);
          return h.ledger.listOrders(id);
        });
      throw new Error(REASON);
    });
    expect(await controller.continueRuns()).toEqual([]);
    expect(controller.error.value).toBe(REASON);
    expect(h.bot().status).toBe(stillFailing ? 'running' : 'attention');
    await new Promise((resolve) => setTimeout(resolve, 30));
    // The next check of the order gets no answer from the chain.
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().status).toBe('attention');
    expect(errorsOf(h.bot())).toEqual([REASON]);
    expect(h.live.authorize).not.toHaveBeenCalled();
  });
});

describe('an automatic start that checks the open orders of an account while a tick does', () => {
  const REASON = 'bots.errors.receipt';
  /** `bot-1` runs here and `other` was interrupted. Both have an open order that is due for a check. */
  async function overlapping() {
    const h = setup([dailyBot(), interrupted('other')]);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.tick();
    // The ledger allows one open order per account. The other one is of an earlier run.
    const { orders } = h.records();
    orders.push({ ...structuredClone(orders[0]), id: 'order-2', intentId: 'order-2', botId: 'other' });
    advance(PENDING_RECONCILE_MS);
    h.live.reconcile.mockReset();
    return h;
  }
  const settled = () => new Promise((resolve) => setTimeout(resolve, 10));

  it.each([
    ['the start', 'the tick', 'other'],
    ['the tick', 'the start', 'bot-1'],
  ] as const)(
    'keeps a rejection although the check of %s ends after that of %s: %s',
    async (last, _first, rejected) => {
      const h = await overlapping();
      const [ofTick, ofStart] = [gate(), gate()];
      /** The executor tells a rejection only once. A second check of the same order hears nothing. */
      let told = false;
      let checks = 0;
      h.live.reconcile.mockImplementation(async (bot) => {
        if (bot.id === 'other') await (checks++ ? ofStart : ofTick).opened;
        if (bot.id !== rejected || told) return;
        told = true;
        throw new Error(REASON);
      });
      const recover = unavailable(h, 'flagBot', 'saveBot');
      const tick = controller.tick();
      await settled();
      const start = controller.continueRuns();
      await settled();
      const ends = last === 'the start' ? [ofTick, ofStart] : [ofStart, ofTick];
      ends[0].open();
      await settled();
      ends[1].open();
      await Promise.all([tick, start]);
      expect(told).toBe(true);
      recover();
      await nextCheck();
      await controller.tick();
      expect(h.bot(rejected).status).toBe('attention');
      expect(errorsOf(h.bot(rejected))).toEqual([REASON]);
      expect(errorsOf(h.bot(rejected === 'other' ? 'bot-1' : 'other'))).toEqual([]);
    }
  );

  it('asks about each order once', async () => {
    const h = await overlapping();
    const answer = gate();
    h.live.reconcile.mockImplementation(() => answer.opened);
    const both = [controller.tick(), controller.continueRuns()];
    await settled();
    answer.open();
    await Promise.all(both);
    expect(h.live.reconcile.mock.calls.map(([bot]) => bot.id)).toEqual(['other', 'bot-1']);
    // Half a minute after that check both ask again.
    advance(PENDING_RECONCILE_MS);
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledTimes(4);
  });

  it('checks again after one that both could not finish', async () => {
    const h = await overlapping();
    const answer = gate();
    const list = h.storage.listBots;
    // The tick has read its own record. The read that names the owners gets no answer.
    const reads = vi.spyOn(h.storage, 'listBots').mockImplementationOnce(list);
    reads.mockImplementationOnce(async () => {
      await answer.opened;
      throw new Error(UNAVAILABLE);
    });
    const both = [controller.tick(), settled().then(() => controller.continueRuns())];
    await settled();
    await settled();
    answer.open();
    await Promise.all(both);
    expect(h.live.reconcile).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(controller.error.value).toBe('');
    await controller.tick();
    expect(h.live.reconcile.mock.calls.map(([bot]) => bot.id)).toEqual(['other', 'bot-1']);
  });
});

describe('a bot whose turns keep ending at a read without an answer', () => {
  /** Reads of the bot list in one turn of `schedule`: the first, the one after the order check, and three more. */
  const READS = [1, 2, 3, 4, 5];
  /** The last of a paper bot with a drawdown goal, which compares the record before it fills an offer. */
  const LAST_READ = 7;
  const goal = { title: 'Grow', targetReturnPercent: '50', maxLossPercent: '50', durationMs: 12 * 60 * MINUTE };
  /**
   * A bot that is due. In every tick the `nth` read of the bot list fails, as long as `failing` is on. With a goal the
   * read after it fails as well.
   */
  async function stuck(nth: number, first?: number, changes: Partial<BotDefinition> = {}) {
    vi.setSystemTime(START);
    const h = setup([dailyBot('bot-1', changes)]);
    await controller.initialize();
    await controller.startBot('bot-1');
    const stored = structuredClone(h.bot());
    const faulty = { failing: true };
    let made = 0;
    vi.spyOn(h.storage, 'listBots').mockImplementation(async () => {
      made += 1;
      if (faulty.failing && (made === nth || (changes.goal && made === nth + 1))) throw new Error(UNAVAILABLE);
      return h.ledger.listBots();
    });
    const tick = clock(first);
    /** A tick now, and one every six seconds for as long. */
    const ticks = async (ms: number) => {
      for (let passed = 0; passed <= ms; passed += 6_000) {
        made = 0;
        await tick(passed && 6_000);
      }
    };
    return { h, stored, faulty, ticks };
  }

  it.each([
    ...CLOCKS.flatMap(([name, first]) => READS.map((nth) => [name, nth, first, {}] as const)),
    ...CLOCKS.map(([name, first]) => [`with a goal, ${name}`, 3, first, { goal }] as const),
  ])(
    'is shown after three minutes, and nothing else happens to it, %s: read %i',
    async (_name, nth, first, changes) => {
      const { h, stored, faulty, ticks } = await stuck(nth, first, changes);
      await ticks(NO_PROGRESS_MS - 6_000);
      expect(controller.noProgress.value).toBe(false);
      advance(6_000);
      await ticks(0);
      expect(controller.noProgress.value).toBe(true);
      expect(h.bot()).toEqual(stored);
      expect(controller.error.value).toBe('');
      expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
      expect(h.live.execute).not.toHaveBeenCalled();
      faulty.failing = false;
      advance(6_000);
      await ticks(0);
      expect(controller.noProgress.value).toBe(false);
      expect(h.live.execute).toHaveBeenCalledOnce();
    }
  );

  it.each(CLOCKS)(
    'is shown for a paper bot whose last read before its fill gets no answer, %s',
    async (_name, first) => {
      const { h, stored, faulty, ticks } = await stuck(LAST_READ, first, { ...drawdownBot(), mode: 'paper' });
      planned(h);
      await ticks(NO_PROGRESS_MS - 6_000);
      // Each turn got as far as the admission of the fill, which reads the price once more.
      expect(h.deps.agent.planSwap).toHaveBeenCalledTimes(NO_PROGRESS_MS / 6_000);
      expect(h.market).toHaveBeenCalledTimes(1 + (2 * NO_PROGRESS_MS) / 6_000);
      expect(controller.noProgress.value).toBe(false);
      advance(6_000);
      await ticks(0);
      expect(controller.noProgress.value).toBe(true);
      expect(h.bot()).toEqual(stored);
      expect(controller.error.value).toBe('');
      expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
      faulty.failing = false;
      advance(6_000);
      await ticks(0);
      expect(controller.noProgress.value).toBe(false);
      expect(h.bot()).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
      // From here on it waits for its interval again.
      advance(6_000);
      await ticks(0);
      expect(h.bot().portfolio.trades).toBe(1);
    }
  );

  it('is not shown when one turn in between gets through', async () => {
    const { h, faulty, ticks } = await stuck(3);
    // The executor finds nothing to send, so the bot is due again at once.
    h.live.execute.mockImplementationOnce(async () => undefined);
    await ticks(NO_PROGRESS_MS - 12_000);
    faulty.failing = false;
    advance(6_000);
    await ticks(0);
    expect(h.live.execute).toHaveBeenCalledOnce();
    h.edit((bot) => void (bot.state.lastEvaluatedAt = 0));
    faulty.failing = true;
    advance(6_000);
    await ticks(NO_PROGRESS_MS - 6_000);
    expect(controller.noProgress.value).toBe(false);
  });

  it.each([
    ['the run ends', () => controller.pauseBot('bot-1')],
    ['the other tab stops the bot', (h: ReturnType<typeof setup>) => h.ledger.stopBot('bot-1')],
  ])('is no longer shown once %s', async (_name, end) => {
    const { h, ticks } = await stuck(3);
    await ticks(NO_PROGRESS_MS);
    expect(controller.noProgress.value).toBe(true);
    await end(h);
    await ticks(0);
    expect(controller.noProgress.value).toBe(false);
  });

  it.each([
    // The check then does not count as done, and the limit is asked for only after a check.
    ['the bot list of the check', 'running', true],
    ['the order list after the check', 'attention', false],
    ['the executor', 'attention', false],
  ] as const)('an order that stays open for 30 minutes: %s never answers', async (which, status, warned) => {
    vi.setSystemTime(START);
    const h = setup([dailyBot()]);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.tick();
    expect(h.order('order-1').status).toBe('submitted');
    let reads = 0;
    if (which === 'the executor') h.live.reconcile.mockRejectedValue(new Error('bots.errors.network'));
    else
      vi.spyOn(h.storage, which === 'the bot list of the check' ? 'listBots' : 'listOrders').mockImplementation(
        async (id?: string) => {
          reads += 1;
          if (reads === 2) throw new Error(UNAVAILABLE);
          return (id === undefined ? h.ledger.listBots() : h.ledger.listOrders(id)) as never;
        }
      );
    for (let passed = 0; passed < PENDING_ATTENTION_MS + MINUTE; passed += 6_000) {
      advance(6_000);
      reads = 0;
      await controller.tick();
    }
    expect(h.bot().status).toBe(status);
    expect(errorsOf(h.bot())).toEqual(status === 'attention' ? ['bots.errors.pending'] : []);
    expect(controller.noProgress.value).toBe(warned);
  });

  it('is shown while another bot has its turns', async () => {
    vi.setSystemTime(START);
    const h = setup([dailyBot(), dailyBot('other', { mode: 'paper' })]);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.startBot('other');
    h.edit((bot) => void (bot.state.lastEvaluatedAt = Date.now() + DAY), 'other');
    let made = 0;
    vi.spyOn(h.storage, 'listBots').mockImplementation(async () => {
      made += 1;
      if (made === 3) throw new Error(UNAVAILABLE);
      return h.ledger.listBots();
    });
    for (let passed = 0; passed <= NO_PROGRESS_MS; passed += 6_000) {
      made = 0;
      await controller.tick();
      expect(controller.noProgress.value).toBe(passed >= NO_PROGRESS_MS);
      advance(6_000);
    }
    expect(controller.sessionActiveIds.value).toEqual(['bot-1', 'other']);
  });

  it.each([
    ['the clock was set back', async () => advance(-60 * MINUTE)],
    [
      'the ticks waited for more than a minute behind an operation of the user',
      async (h: ReturnType<typeof setup>) => {
        const answer = gate();
        h.deps.history.mockImplementationOnce(async () => {
          await answer.opened;
          throw new Error('bots.errors.history');
        });
        const operation = controller.backtestBot('bot-1', { days: 1, interval: '1h' } as never).catch(() => undefined);
        for (let i = 0; i < 12; i++) {
          advance(6_000);
          await controller.tick();
        }
        answer.open();
        await operation;
      },
    ],
  ])('is counted anew after %s', async (_name, interrupt) => {
    const { h, ticks } = await stuck(3);
    await ticks(NO_PROGRESS_MS - 6_000);
    await interrupt(h);
    await ticks(NO_PROGRESS_MS - 6_000);
    expect(controller.noProgress.value).toBe(false);
    advance(6_000);
    await ticks(0);
    expect(controller.noProgress.value).toBe(true);
  });
});

describe('an AI connection of this tab whose bot names another provider by now', () => {
  const NAMED = { provider: 'claude', model: 'model-1', endpoint: '' } as const;
  type Named = Partial<Pick<BotDefinition, 'provider' | 'model' | 'endpoint'>>;
  const CHANGES: [string, Named][] = [
    ['provider', { provider: 'openai' }],
    ['model', { model: 'model-2' }],
    ['endpoint', { endpoint: 'https://two.example/v1' }],
  ];
  const MODES = ['live', 'paper'] as const;
  /** An AI bot, connected here. `asked` names every bot record that a client was asked about, by its connection. */
  async function connected(mode: BotDefinition['mode'], named: Named = NAMED) {
    const h = setup([
      dailyBot('bot-1', { ...named, mode, strategy: { ...dailyBot().strategy, kind: 'ai', intervalMs: MINUTE } }),
    ]);
    const questions: string[] = [];
    const disconnect = vi.fn();
    const answers = (connection: string) => ({
      propose: async () => {
        questions.push(connection);
        return { proposal: { action: 'hold', amount: '0', reason: 'Answer' }, usage: USAGE };
      },
      suggest: async () => {
        questions.push(connection);
        return { strategy: { kind: 'dca' }, usage: USAGE };
      },
      disconnect: () => disconnect(connection),
    });
    Object.assign(h.deps, { ai: (provider: string, { model }: { model: string }) => answers(`${provider} ${model}`) });
    const connect = () => {
      const { provider, model, endpoint } = h.bot();
      return controller
        .connectProvider('bot-1', { apiKey: 'test-only', model, endpoint } as never)
        .then(() => `${provider} ${model}`);
    };
    await controller.initialize();
    return { ...h, questions, disconnect, answers, connect, first: await connect() };
  }
  /** Another tab stops the bot and saves other settings. */
  const edit = async (h: ReturnType<typeof setup>, named: Named) => {
    await h.ledger.stopBot('bot-1');
    await h.ledger.saveBot({ ...structuredClone(h.bot()), ...named, status: 'idle' });
  };

  it.each(CHANGES.flatMap(([setting, change]) => MODES.map((mode) => [setting, mode, change] as const)))(
    'is not asked after a Start, and is given up: another %s, %s',
    async (_setting, mode, change) => {
      const h = await connected(mode);
      await edit(h, change);
      const stored = structuredClone(h.bot());
      expect(controller.providerConnectedIds.value).toEqual(['bot-1']);
      await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.provider');
      expect(h.bot()).toEqual(stored);
      expect(h.live.authorize).not.toHaveBeenCalled();
      // The page offers the connection again only when there is none.
      expect(controller.providerConnectedIds.value).toEqual([]);
      expect(h.disconnect.mock.calls).toEqual([[h.first]]);
      const second = await h.connect();
      await controller.startBot('bot-1');
      await controller.tick();
      expect(h.questions).toEqual([second]);
      expect(h.bot()).toMatchObject({ ...change, status: 'running', apiUsage: USAGE });
    }
  );

  it.each(CHANGES)('is not asked for a strategy: another %s', async (_setting, change) => {
    const h = await connected('paper');
    await edit(h, change);
    await expect(controller.suggestStrategy('bot-1')).rejects.toThrow('bots.errors.provider');
    expect(h.questions).toEqual([]);
    expect(h.bot().apiUsage.requests).toBe(0);
    expect(controller.providerConnectedIds.value).toEqual([]);
  });

  it.each(CHANGES)('is not asked for a strategy when the %s changes while the prices are read', async (_s, change) => {
    const h = await connected('paper');
    const prices = h.market.getMockImplementation()!;
    h.market.mockImplementationOnce(async () => {
      await edit(h, change);
      return prices();
    });
    await expect(controller.suggestStrategy('bot-1')).rejects.toThrow('bots.errors.provider');
    expect(h.questions).toEqual([]);
    expect(h.bot().apiUsage.requests).toBe(0);
    expect(controller.providerConnectedIds.value).toEqual([]);
  });

  it.each(CHANGES)('is kept while an edit of the %s cannot be stored, and given up once it is', async (_s, change) => {
    const h = await connected('paper');
    const stored = structuredClone(h.bot());
    vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error(UNAVAILABLE));
    await expect(controller.updateBot({ ...structuredClone(stored), ...change })).rejects.toThrow(UNAVAILABLE);
    // The bot still names the connection that this tab holds: the key need not be entered again.
    expect(h.bot()).toEqual(stored);
    expect(h.disconnect).not.toHaveBeenCalled();
    expect(controller.providerConnectedIds.value).toEqual(['bot-1']);
    await controller.updateBot({ ...structuredClone(stored), ...change });
    expect(h.bot()).toMatchObject(change);
    expect(h.disconnect.mock.calls).toEqual([[h.first]]);
    expect(controller.providerConnectedIds.value).toEqual([]);
  });

  it.each(CHANGES)('answers for the settings of its latest connection: another %s', async (_setting, change) => {
    const h = await connected('paper');
    await edit(h, change);
    // Connected again before anything asked the first connection.
    const second = await h.connect();
    expect(h.disconnect.mock.calls).toEqual([[h.first]]);
    expect(controller.providerConnectedIds.value).toEqual(['bot-1']);
    await controller.startBot('bot-1');
    await controller.tick();
    expect(h.questions).toEqual([second]);
    expect(controller.error.value).toBe('');
  });

  it.each(CHANGES)('answers for the settings of its latest client from the page: another %s', async (_s, change) => {
    const h = await connected('paper');
    await edit(h, change);
    await controller.connectProviderClient('bot-1', h.answers('handed over') as never, { ...NAMED, ...change });
    expect(h.disconnect.mock.calls).toEqual([[h.first]]);
    await controller.startBot('bot-1');
    await controller.tick();
    expect(h.questions).toEqual(['handed over']);
    expect(controller.providerConnectedIds.value).toEqual(['bot-1']);
    expect(controller.error.value).toBe('');
  });

  it.each(MODES)('is not asked by a run that goes on with other settings: %s', async (mode) => {
    const h = await connected(mode);
    await controller.startBot('bot-1');
    await controller.tick();
    expect(h.questions).toEqual([h.first]);
    // Another tab stopped it, changed the model and started it again between two turns of this one.
    h.edit((bot) => void Object.assign(bot, { model: 'model-2' }));
    advance(MINUTE);
    await controller.tick();
    expect(h.questions).toEqual([h.first]);
    expect(h.bot()).toMatchObject({ status: 'attention', apiUsage: USAGE });
    expect(errorsOf(h.bot())).toEqual(['bots.errors.provider']);
    expect(controller.error.value).toBe('bots.errors.provider');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it.each(MODES)('is asked while the settings are the same: %s', async (mode) => {
    const h = await connected(mode);
    await controller.suggestStrategy('bot-1');
    await controller.startBot('bot-1');
    await controller.tick();
    expect(h.questions).toEqual([h.first, h.first]);
    await controller.pauseBot('bot-1');
    await controller.startBot('bot-1', { continueRun: true });
    // Everything else about the bot may change.
    await controller.pauseBot('bot-1');
    h.edit((bot) => void Object.assign(bot, { name: 'Renamed', strategy: { ...bot.strategy, prompt: 'New' } }));
    // The page shows the new settings before the user continues: a start by hand is refused until it does.
    await controller.reload();
    await controller.startBot('bot-1', { continueRun: true });
    advance(MINUTE);
    await controller.tick();
    expect(h.questions).toHaveLength(3);
    expect(h.disconnect).not.toHaveBeenCalled();
    expect(controller.error.value).toBe('');
  });

  it('is asked for a strategy when the record has no endpoint at all', async () => {
    // Such a record cannot be started: the check of its settings refuses it.
    const h = await connected('paper', { ...NAMED, endpoint: undefined });
    expect(h.bot().endpoint).toBeUndefined();
    await controller.suggestStrategy('bot-1');
    expect(h.questions).toEqual([h.first]);
  });

  it('is replaced by the one that follows an edit in this tab', async () => {
    const h = await connected('paper');
    await controller.updateBot({ ...structuredClone(h.bot()), model: 'model-2' });
    expect(h.disconnect.mock.calls).toEqual([[h.first]]);
    expect(controller.providerConnectedIds.value).toEqual([]);
    const second = await h.connect();
    await controller.startBot('bot-1');
    await controller.tick();
    expect(h.questions).toEqual([second]);
    expect(h.disconnect).toHaveBeenCalledOnce();
  });

  it('is compared the same way when the page hands over a client that is connected already', async () => {
    const h = await connected('paper');
    const client = h.answers('handed over');
    await controller.connectProviderClient('bot-1', client as never, NAMED);
    expect(h.disconnect.mock.calls).toEqual([[h.first]]);
    await controller.suggestStrategy('bot-1');
    expect(h.questions).toEqual(['handed over']);
    await edit(h, { model: 'model-2' });
    await expect(controller.suggestStrategy('bot-1')).rejects.toThrow('bots.errors.provider');
    expect(h.questions).toEqual(['handed over']);
    expect(h.disconnect).toHaveBeenLastCalledWith('handed over');
  });
});

describe('an AI connection of this tab that its bot does not need any more', () => {
  /** Two AI bots with a connection each, named by its model. `closed` lists the connections that were closed. */
  async function connected() {
    const ai = { strategy: { ...dailyBot().strategy, kind: 'ai' as const } };
    const h = setup([dailyBot('bot-1', ai), dailyBot('bot-2', ai)]);
    const closed: string[] = [];
    Object.assign(h.deps, {
      ai: (_provider: string, { model }: { model: string }) => ({
        propose: vi.fn(),
        suggest: vi.fn(),
        disconnect: () => void closed.push(model),
      }),
    });
    await controller.initialize();
    await connect('bot-1', 'first');
    await connect('bot-2', 'other');
    expect(controller.providerConnectedIds.value).toEqual(['bot-1', 'bot-2']);
    return { ...h, closed };
  }
  const connect = (id: string, model: string) =>
    controller.connectProvider(id, { apiKey: 'test-only', model, endpoint: '' });

  it.each([
    ['a Stop', () => controller.stopBot('bot-1'), ['bot-2']],
    ['a deletion', () => controller.deleteBot('bot-1'), ['bot-2']],
    ['a new connection', () => connect('bot-1', 'second'), ['bot-1', 'bot-2']],
  ] as const)('is closed by %s, and the one of another bot stays', async (_name, act, left) => {
    const h = await connected();
    await act();
    expect(h.closed).toEqual(['first']);
    expect(controller.providerConnectedIds.value).toEqual(left);
  });
});

describe('an edit and a strategy suggestion of an AI bot on paper', () => {
  /** A paper bot that asks a provider. Nothing is connected yet. */
  async function aiBot() {
    const strategy = { ...dailyBot().strategy, kind: 'ai' as const, intervalMs: MINUTE };
    const h = asked(setup([dailyBot('bot-1', { mode: 'paper', strategy })]));
    Object.assign(h.deps, { ai: () => ({ propose: h.propose, suggest: h.suggest, disconnect: vi.fn() }) });
    await controller.initialize();
    return h;
  }
  const connect = () => controller.connectProvider('bot-1', { apiKey: 'test-only', model: 'x', endpoint: '' });

  it('reads no price for a suggestion while no provider is connected', async () => {
    const h = await aiBot();
    h.market.mockClear();
    await expect(controller.suggestStrategy('bot-1')).rejects.toThrow('bots.errors.provider');
    expect(h.market).not.toHaveBeenCalled();
    expect(h.suggest).not.toHaveBeenCalled();
  });

  it('keeps the connection through an edit that leaves the provider, the model and the endpoint', async () => {
    const h = await aiBot();
    await connect();
    await controller.updateBot({ ...structuredClone(h.bot()), name: 'Other' });
    expect(h.bot().name).toBe('Other');
    expect(controller.providerConnectedIds.value).toEqual(['bot-1']);
  });

  it('asks for the suggestion with the bot as it is stored after the prices were read', async () => {
    const h = await aiBot();
    await connect();
    // Another window saves another amount while the prices for the suggestion are on their way.
    const edit = () => void h.edit((bot) => void (bot.strategy.amount = '7'));
    h.market.mockImplementation(async () => {
      edit();
      return { timestamp: Date.now(), close: '2', feeClose: '1', guardedImpactPercent: '1' };
    });
    h.deps.history.mockImplementation(async (bot: BotDefinition) => {
      edit();
      return {
        candles: smartCandles(Date.now()),
        missing: 0,
        denominationVerified: true,
        identity: { genesisHash: bot.network, denominator: '1' },
      } as never;
    });
    await controller.suggestStrategy('bot-1');
    expect(h.suggest).toHaveBeenCalledOnce();
    const [about] = h.suggest.mock.calls[0] as unknown as [BotDefinition];
    expect(about.strategy.amount).toBe('7');
  });
});

describe('an edit that another tab saves while a paper bot waits to start', () => {
  const goal = { title: 'Grow', targetReturnPercent: '50', maxLossPercent: '20', durationMs: 12 * 60 * MINUTE };
  const EDITS: [string, (bot: BotDefinition) => void][] = [
    ['name', (bot) => void (bot.name = 'Theirs')],
    ['provider', (bot) => void (bot.provider = 'claude')],
    ['model', (bot) => void (bot.model = 'model-2')],
    ['endpoint', (bot) => void (bot.endpoint = 'https://two.example/v1')],
    ['strategy', (bot) => void (bot.strategy.prompt = 'New')],
    ['trade limit', (bot) => void (bot.policy.maxTradeCodec['0xin'] = toCodec('2', 18))],
    ['slippage', (bot) => void (bot.policy.slippagePercent = '1.0')],
    ['goal', (bot) => void (bot.goal!.maxLossPercent = '10')],
  ];
  const log = (message: string): BotDefinition['activity'] => [
    { id: 'pause', timestamp: START - 1, kind: 'status', message },
  ];
  /** Every state from which a paper bot starts: how, and whether the user hears of a refusal. */
  const PATHS: [string, Partial<BotDefinition>, () => Promise<unknown>, boolean][] = [
    ['Start', { status: 'idle' }, () => controller.startBot('bot-1'), true],
    ['Start after a Stop', { status: 'stopped' }, () => controller.startBot('bot-1'), true],
    [
      'Continue',
      { status: 'paused', activity: log('bots.events.paused') },
      () => controller.startBot('bot-1', { continueRun: true }),
      true,
    ],
    [
      'automatic continuation',
      { status: 'paused', activity: log('bots.events.sessionPaused') },
      () => controller.continueRuns(),
      false,
    ],
  ];
  const waiting = (changes: Partial<BotDefinition>) =>
    setup([
      dailyBot('bot-1', {
        mode: 'paper',
        goal: { ...goal },
        ...changes,
        sessionExpiresAt: changes.status === 'paused' ? START + 12 * 60 * MINUTE : 0,
      }),
    ]);

  it.each(
    PATHS.flatMap(([path, changes, begin, told]) =>
      EDITS.map(([setting, edit]) => [setting, path, changes, begin, told, edit] as const)
    )
  )('stands, and nothing starts: its %s, %s', async (_setting, _path, changes, begin, told, edit) => {
    const h = waiting(changes);
    await controller.initialize();
    let theirs: BotDefinition | undefined;
    // While the start waits for a price.
    seenOnce(h, '2', async () => {
      const edited = structuredClone(h.bot());
      edit(edited);
      await h.ledger.saveBot(edited);
      theirs = structuredClone(h.bot());
    });
    if (told) await expect(begin()).rejects.toThrow('bots.errors.session');
    else expect(await begin()).toEqual([]);
    expect(theirs).toBeDefined();
    expect(h.bot()).toEqual(theirs);
    expect(controller.error.value).toBe(told ? 'bots.errors.session' : '');
    expect(controller.sessionActiveIds.value).toEqual([]);
    // The next one starts with the new settings.
    await controller.reload();
    expect(told ? await begin() : await nextCheck()).toEqual(told ? undefined : ['bot-1']);
    expect(h.bot().status).toBe('running');
    const kept = (bot: BotDefinition) => [
      bot.name,
      bot.provider,
      bot.model,
      bot.endpoint,
      bot.strategy,
      bot.policy,
      bot.goal,
    ];
    expect(kept(h.bot())).toEqual(kept(theirs!));
  });

  it.each(PATHS)('stands as well when the bot has no goal: %s', async (_path, changes, begin, told) => {
    const h = waiting({ ...changes, goal: undefined });
    await controller.initialize();
    let theirs: BotDefinition | undefined;
    // Such a start reads no price. It waits for the node.
    const { ready } = h.deps.agent;
    h.deps.agent.ready = async () => {
      h.deps.agent.ready = ready;
      const edited = structuredClone(h.bot());
      edited.policy.maxTradeCodec['0xin'] = toCodec('2', 18);
      await h.ledger.saveBot(edited);
      theirs = structuredClone(h.bot());
      return ready();
    };
    if (told) await expect(begin()).rejects.toThrow('bots.errors.session');
    else expect(await begin()).toEqual([]);
    expect(theirs).toBeDefined();
    expect(h.bot()).toEqual(theirs);
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('keeps the other tab’s Stop and tells the caller that the start was refused', async () => {
    const h = waiting({ status: 'idle' });
    await controller.initialize();
    let theirs: BotDefinition | undefined;
    seenOnce(h, '2', async () => {
      await h.ledger.saveBot({ ...structuredClone(h.bot()), name: 'Theirs' });
      await h.ledger.stopBot('bot-1');
      theirs = structuredClone(h.bot());
    });
    await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
    expect(h.bot()).toEqual(theirs);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe('bots.errors.session');
    expect(controller.bots.value).toEqual([theirs]);
  });

  it.each(PATHS)('does not stand in the way when there is none: %s', async (_path, changes, begin) => {
    for (const settings of [{}, { goal: undefined }, { account: 'paper', network: 'paper' }]) {
      const h = waiting({ ...changes, ...settings });
      await controller.initialize();
      const { ready } = h.deps.agent;
      h.deps.agent.ready = async () => {
        // No edit: another tab has asked for a suggestion, and stores what that cost.
        await h.ledger.addUsage!('bot-1', USAGE, {});
        return ready();
      };
      await begin();
      expect(h.bot().status).toBe('running');
      expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
      expect(controller.error.value).toBe('');
      controller.dispose();
    }
  });

  it.each(PATHS)(
    'is not looked for in vain: %s, when the ledger does not answer',
    async (_path, changes, begin, told) => {
      const h = waiting(changes);
      await controller.initialize();
      const stored = structuredClone(h.bot());
      let recover = () => undefined as void;
      seenOnce(h, '2', () => void (recover = unavailable(h, 'listBots')));
      if (told) await expect(begin()).rejects.toThrow(UNAVAILABLE);
      else expect(await begin()).toEqual([]);
      expect(h.bot()).toEqual(stored);
      expect(controller.sessionActiveIds.value).toEqual([]);
      recover();
    }
  );
});

describe('an edit of a bot that another tab starts in the moment before it is saved', () => {
  type Harness = ReturnType<typeof setup>;
  /** The other tab starts or continues the bot. */
  const begin = async (h: Harness) => {
    const bot = structuredClone(h.bot());
    const run = { ...bot, status: 'running', sessionExpiresAt: START + 6 * 60 * MINUTE } as const;
    if (bot.mode === 'paper') await h.ledger.saveBot(run, { expected: control(bot), reviewed: bot });
    else
      await h.ledger.allocate(run, { '0xin': toCodec('99', 18), '0xout': '0', [XOR.address]: toCodec('99', 18) }, bot);
  };
  const edited = (h: Harness): BotDefinition => {
    const bot = structuredClone(h.bot());
    bot.name = 'Edited';
    bot.policy.maxTradeCodec['0xin'] = toCodec('2', 18);
    return bot;
  };
  const EDITABLE = [
    ['live', 'idle'],
    ['live', 'stopped'],
    ['paper', 'idle'],
    ['paper', 'stopped'],
    ['paper', 'paused'],
    ['paper', 'attention'],
  ] as const;

  it.each(EDITABLE)('is refused and reported, and the run goes on as it was: %s, %s', async (mode, status) => {
    const h = setup([dailyBot('bot-1', { mode, status })]);
    await controller.initialize();
    let running: BotDefinition | undefined;
    h.beforeNextSave(async () => {
      await begin(h);
      running = structuredClone(h.bot());
    });
    await expect(controller.updateBot(edited(h))).rejects.toThrow('bots.errors.stopToEdit');
    expect(running).toMatchObject({ status: 'running', name: 'Bot' });
    expect(h.bot()).toEqual(running);
    expect(controller.error.value).toBe('bots.errors.stopToEdit');
    // The page shows the run, and with it the Stop that the message asks for.
    expect(controller.bots.value).toEqual([running]);
  });

  it.each(EDITABLE)('keeps the reason of the ledger when the bot does not run: %s, %s', async (mode, status) => {
    const h = setup([dailyBot('bot-1', { mode, status })]);
    await controller.initialize();
    vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error(UNAVAILABLE));
    await expect(controller.updateBot(edited(h))).rejects.toThrow(UNAVAILABLE);
    expect(h.bot()).toMatchObject({ status, name: 'Bot' });
    await controller.updateBot(edited(h));
    expect(h.bot().name).toBe('Edited');
  });

  /** Another tab does this right after an edit here has read the bot. Resolves what that tab stored. */
  const afterRead = (h: Harness, act: () => Promise<unknown>) =>
    new Promise<BotDefinition>((resolve) => {
      vi.spyOn(h.storage, 'listBots').mockImplementationOnce(async () => {
        const read = await h.ledger.listBots();
        await act();
        resolve(structuredClone(h.bot()));
        return read;
      });
    });

  it.each(EDITABLE)('is refused also when the bot was read right before that: %s, %s', async (mode, status) => {
    const h = setup([dailyBot('bot-1', { mode, status })]);
    await controller.initialize();
    const change = edited(h);
    const running = afterRead(h, () => begin(h));
    await expect(controller.updateBot(change)).rejects.toThrow('bots.errors.stopToEdit');
    expect(await running).toMatchObject({ status: 'running', name: 'Bot' });
    expect(h.bot()).toEqual(await running);
    expect(controller.bots.value).toEqual([await running]);
  });

  it.each([
    ['has paused the bot for the user', (h: Harness) => h.ledger.pauseBot!('bot-1', 'user')],
    [
      'has begun another run, which a sleep paused',
      async (h: Harness) => {
        await h.ledger.stopBot('bot-1');
        await begin(h);
        await h.ledger.pauseBot!('bot-1', 'session');
      },
    ],
  ])('is refused as well when that tab %s', async (_name, act) => {
    const h = setup([dailyBot('bot-1', { mode: 'paper', status: 'paused', sessionExpiresAt: START + 60 * MINUTE })]);
    await controller.initialize();
    const change = edited(h);
    const theirs = afterRead(h, () => act(h));
    await expect(controller.updateBot(change)).rejects.toThrow('bots.errors.stale');
    expect(await theirs).toMatchObject({ status: 'paused', name: 'Bot' });
    expect(h.bot()).toEqual(await theirs);
    expect(controller.bots.value).toEqual([await theirs]);
    expect(controller.error.value).toBe('bots.errors.stale');
  });

  it('keeps the reason of the ledger while the list cannot be read', async () => {
    const h = setup([dailyBot('bot-1', { mode: 'paper', status: 'stopped' })]);
    await controller.initialize();
    h.beforeNextSave(async () => {
      await begin(h);
      vi.spyOn(h.storage, 'listBots').mockRejectedValue(new Error(UNAVAILABLE));
    });
    await expect(controller.updateBot(edited(h))).rejects.toThrow('bots.errors.stale');
    expect(h.bot()).toMatchObject({ status: 'running', name: 'Bot' });
  });

  it.each([
    ['paper', 'live'],
    ['live', 'paper'],
  ] as const)('is saved when it changes the mode: %s to %s', async (from, to) => {
    const h = setup([dailyBot('bot-1', { mode: from, status: 'stopped' })]);
    await controller.initialize();
    await controller.updateBot({ ...edited(h), mode: to });
    expect(h.bot()).toMatchObject({ name: 'Edited', mode: to, status: 'idle' });
    expect(controller.bots.value).toEqual([h.bot()]);
    expect(controller.error.value).toBe('');
  });

  it.each(EDITABLE)('is saved when no other tab does: %s, %s', async (mode, status) => {
    const h = setup([dailyBot('bot-1', { mode, status })]);
    await controller.initialize();
    await controller.updateBot(edited(h));
    expect(h.bot()).toMatchObject({
      name: 'Edited',
      mode,
      status,
      policy: { maxTradeCodec: { '0xin': toCodec('2', 18) } },
    });
    expect(controller.bots.value).toEqual([h.bot()]);
    expect(controller.error.value).toBe('');
  });

  it.each(['live', 'paper'] as const)('a new run of the goal is refused as well: %s', async (mode) => {
    const goal = { title: 'Grow', targetReturnPercent: '50', maxLossPercent: '5', durationMs: 12 * 60 * MINUTE };
    const h = setup([dailyBot('bot-1', { mode, goal })]);
    await controller.initialize();
    let running: BotDefinition | undefined;
    h.beforeNextSave(async () => {
      await begin(h);
      running = structuredClone(h.bot());
    });
    await expect(controller.resetGoal('bot-1')).rejects.toThrow('bots.errors.stopToEdit');
    expect(running?.status).toBe('running');
    expect(h.bot()).toEqual(running);
    expect(controller.bots.value).toEqual([running]);
  });
});

describe('a paper Start or Continue that a pause overtakes', () => {
  const run = async () => {
    const h = setup([dailyBot('bot-1', { mode: 'paper' })]);
    await controller.initialize();
    await controller.startBot('bot-1');
    return h;
  };
  type Harness = Awaited<ReturnType<typeof run>>;
  /** Something happens to the record while the next start waits for the node. */
  const during = (h: Harness, happens: () => Promise<unknown>) => {
    const { ready } = h.deps.agent;
    h.deps.agent.ready = async () => {
      h.deps.agent.ready = ready;
      await happens();
      return ready();
    };
  };
  const BUTTONS = [
    ['Start', {}],
    ['Continue', { continueRun: true }],
  ] as const;

  it.each(BUTTONS)(
    "a %s says so when it is this tab's own session pause, and works the next time",
    async (_name, how) => {
      const h = await run();
      const pause = gate();
      h.beforeNextPause(() => pause.opened);
      // Offline and back.
      offline();
      during(h, async () => {
        pause.open();
        await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
      });
      await expect(controller.startBot('bot-1', how)).rejects.toThrow('bots.errors.session');
      expect(controller.error.value).toBe('bots.errors.session');
      expect(messages(h.bot())[0]).toBe('bots.events.sessionPaused');
      expect(controller.bots.value.map((bot) => bot.status)).toEqual(['paused']);
      expect(controller.sessionActiveIds.value).toEqual([]);
      await controller.startBot('bot-1', how);
      expect(h.bot().status).toBe('running');
      expect(controller.error.value).toBe('');
    }
  );

  it.each([
    ['Pause', 'paused', (h: Harness) => h.ledger.pauseBot!('bot-1', 'user')],
    ['Stop', 'stopped', (h: Harness) => h.ledger.stopBot('bot-1')],
    ['deletion', undefined, remove],
  ] as const)("a Continue reports a refusal after the user's %s in another tab", async (_name, status, act) => {
    const h = await run();
    offline();
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    await controller.reload();
    during(h, () => act(h));
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.session');
    expect(h.bot()?.status).toBe(status);
    // The page shows what that tab has decided.
    expect(controller.bots.value.map((bot) => bot.status)).toEqual(status ? [status] : []);
    expect(controller.error.value).toBe('bots.errors.session');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('a Continue takes nothing from a list that could not be read again', async () => {
    const h = await run();
    offline();
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    await controller.reload();
    during(h, async () => {
      await h.ledger.stopBot('bot-1');
      const list = vi.spyOn(h.storage, 'listBots');
      // The start reads the record once more, and then the page its list.
      list.mockImplementationOnce(h.ledger.listBots).mockRejectedValue(new Error(UNAVAILABLE));
    });
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.session');
    expect(controller.error.value).toBe('bots.errors.session');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot().status).toBe('stopped');
  });

  it('an automatic continuation stays silent', async () => {
    const h = await run();
    offline();
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    h.edit((bot) => void Object.assign(bot, { status: 'running' }));
    during(h, () => h.ledger.pauseBot!('bot-1', 'session'));
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.bot().status).toBe('paused');
    expect(controller.error.value).toBe('');
    expect(await nextCheck()).toEqual(['bot-1']);
  });
});

describe('a bot that this page shows in another mode than the ledger', () => {
  const SESSION = START + 12 * 60 * MINUTE;
  /** Another window stops the bot and changes its mode. For Continue it also starts it there and pauses it. */
  const changeMode = async (h: ReturnType<typeof setup>, mode: BotDefinition['mode'], paused: boolean) => {
    await h.ledger.stopBot('bot-1');
    const { initial } = h.bot().portfolio;
    const portfolio = { initial, holdings: { ...initial }, feesPaidCodec: '0', trades: 0 };
    await h.ledger.saveBot({ ...structuredClone(h.bot()), mode, portfolio, activity: [], status: 'idle' });
    if (!paused) return;
    h.edit((bot) => void Object.assign(bot, { status: 'running', sessionExpiresAt: SESSION }));
    await h.ledger.pauseBot!('bot-1', 'user');
  };
  const BUTTONS = [
    ['Start', {}],
    ['Continue', { continueRun: true }],
  ] as const;
  const cases = (['live', 'paper'] as const).flatMap((mode) =>
    BUTTONS.map(([name, how]) => [name, mode, how] as const)
  );

  it.each(cases)('is not started by a %s that was meant for the other one: now %s', async (name, mode, how) => {
    const shown = mode === 'live' ? 'paper' : 'live';
    const h = setup([dailyBot('bot-1', { mode: shown, status: 'stopped' })]);
    await controller.initialize();
    await changeMode(h, mode, name === 'Continue');
    const stored = structuredClone(h.bot());
    expect(controller.bots.value.map((bot) => bot.mode)).toEqual([shown]);
    await expect(controller.startBot('bot-1', how)).rejects.toThrow('bots.errors.session');
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.bot()).toEqual(stored);
    expect(controller.error.value).toBe('bots.errors.session');
    expect(controller.sessionActiveIds.value).toEqual([]);
    // Now the page shows it, and asks for the consent that a live run needs.
    expect(controller.bots.value.map((bot) => bot.mode)).toEqual([mode]);
    await controller.startBot('bot-1', how);
    expect(h.bot()).toMatchObject({ mode, status: 'running' });
    expect(h.live.authorize).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0);
  });

  it('is refused although the page reads its list again while the start waits', async () => {
    const h = setup([dailyBot('bot-1', { mode: 'paper', status: 'stopped' })]);
    await controller.initialize();
    await changeMode(h, 'live', false);
    const stored = structuredClone(h.bot());
    // The page reads its list every 30 seconds, and the user presses Start in that moment.
    const reload = controller.reload();
    await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
    await reload;
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.bot()).toEqual(stored);
  });

  it('is refused also while the list cannot be read again', async () => {
    const h = setup([dailyBot('bot-1', { mode: 'paper', status: 'stopped' })]);
    await controller.initialize();
    await changeMode(h, 'live', false);
    vi.spyOn(h.storage, 'listBots').mockImplementationOnce(h.ledger.listBots).mockRejectedValue(new Error(UNAVAILABLE));
    await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
    expect(h.live.authorize).not.toHaveBeenCalled();
  });

  it('does not concern an automatic continuation, which never asked this page', async () => {
    const h = setup([dailyBot('bot-1', { mode: 'paper', status: 'stopped' })]);
    await controller.initialize();
    await changeMode(h, 'live', false);
    // A run of the other window that lost its page.
    h.edit((bot) => void Object.assign(bot, { status: 'running', sessionExpiresAt: SESSION }));
    expect(await controller.continueRuns()).toEqual(['bot-1']);
  });

  it('is started when this page does not show it yet', async () => {
    const h = setup([dailyBot('other')]);
    await controller.initialize();
    await h.ledger.saveBot(dailyBot('bot-1'));
    expect(controller.bots.value.map((bot) => bot.id)).toEqual(['other']);
    await controller.startBot('bot-1');
    expect(h.bot().status).toBe('running');
  });
});

describe('a bot whose approved settings another window has changed since this page read them', () => {
  const SESSION = START + 12 * 60 * MINUTE;
  const RAISED = toCodec('9', 18);
  const limit = (bot: BotDefinition) => bot.policy.maxTradeCodec['0xin'];
  /** Another window stops the bot and raises its order limit. For Continue it also starts it there and pauses it. */
  const raise = async (h: ReturnType<typeof setup>, paused: boolean) => {
    await h.ledger.stopBot('bot-1');
    const edited = structuredClone(h.bot());
    edited.policy.maxTradeCodec['0xin'] = RAISED;
    await h.ledger.saveBot({ ...edited, status: 'idle' });
    if (!paused) return;
    h.edit((bot) => void Object.assign(bot, { status: 'running', sessionExpiresAt: SESSION }));
    await h.ledger.pauseBot!('bot-1', 'user');
  };
  const BUTTONS = [
    ['Start', {}],
    ['Continue', { continueRun: true }],
  ] as const;
  const cases = (['live', 'paper'] as const).flatMap((mode) =>
    BUTTONS.map(([name, how]) => [name, mode, how] as const)
  );

  it.each(cases)('is not started by a %s that was asked for with the old ones: %s', async (name, mode, how) => {
    const h = setup([dailyBot('bot-1', { mode, status: 'stopped' })]);
    await controller.initialize();
    const shown = limit(h.bot());
    expect(shown).not.toBe(RAISED);
    await raise(h, name === 'Continue');
    const stored = structuredClone(h.bot());
    expect(controller.bots.value.map(limit)).toEqual([shown]);
    await expect(controller.startBot('bot-1', how)).rejects.toThrow('bots.errors.session');
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.bot()).toEqual(stored);
    expect(controller.error.value).toBe('bots.errors.session');
    expect(controller.sessionActiveIds.value).toEqual([]);
    // Now the page shows the limit that an order would have, and the user decides on that.
    expect(controller.bots.value.map(limit)).toEqual([RAISED]);
    await controller.startBot('bot-1', how);
    expect(h.bot()).toMatchObject({ mode, status: 'running' });
    expect(limit(h.bot())).toBe(RAISED);
    expect(h.live.authorize).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0);
  });

  it('is refused although the page reads its list again while the start waits', async () => {
    const h = setup([dailyBot('bot-1', { mode: 'live', status: 'stopped' })]);
    await controller.initialize();
    await raise(h, false);
    const stored = structuredClone(h.bot());
    // The page reads its list every 30 seconds, and the user presses Start in that moment.
    const reload = controller.reload();
    await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
    await reload;
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.bot()).toEqual(stored);
  });

  it('is refused also while the list cannot be read again', async () => {
    const h = setup([dailyBot('bot-1', { mode: 'live', status: 'stopped' })]);
    await controller.initialize();
    await raise(h, false);
    vi.spyOn(h.storage, 'listBots').mockImplementationOnce(h.ledger.listBots).mockRejectedValue(new Error(UNAVAILABLE));
    await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
    expect(h.live.authorize).not.toHaveBeenCalled();
  });

  it('does not concern an automatic continuation, which never asked this page', async () => {
    const h = setup([dailyBot('bot-1', { mode: 'live', status: 'stopped' })]);
    await controller.initialize();
    await raise(h, false);
    // A run of the other window that lost its page.
    h.edit((bot) => void Object.assign(bot, { status: 'running', sessionExpiresAt: SESSION }));
    expect(await controller.continueRuns()).toEqual(['bot-1']);
  });

  const GROW = { title: 'Grow', targetReturnPercent: '50', maxLossPercent: '20', durationMs: 12 * 60 * MINUTE };
  /** Another window starts the bot and stops it again. This page still shows the bot as it was before that run. */
  const ranElsewhere = async (changes: Partial<BotDefinition>) => {
    const h = setup([dailyBot('bot-1', { status: 'idle', ...changes })]);
    await controller.initialize();
    const other = await otherWindow(h);
    await other.startBot('bot-1');
    await other.stopBot('bot-1');
    other.dispose();
    expect(h.bot().status).toBe('stopped');
    return h;
  };

  it.each([
    ['live', { mode: 'live' }],
    ['paper', { mode: 'paper' }],
    ['paper, made without an account and a network', { mode: 'paper', account: 'paper', network: 'paper' }],
  ] as [string, Partial<BotDefinition>][])(
    'is started at the first press after a run that another window started and stopped: %s',
    async (_name, changes) => {
      const h = await ranElsewhere(changes);
      // That run filled in the account and the network of its start, which the user decides nothing about.
      expect(reviewedSettings(h.bot())).toBe(reviewedSettings(controller.bots.value[0]));
      await controller.startBot('bot-1');
      expect(h.bot().status).toBe('running');
      expect(controller.error.value).toBe('');
    }
  );

  it.each(['live', 'paper'] as const)(
    'is started at the second press when that run began a goal, which this page has not shown: %s',
    async (mode) => {
      const h = await ranElsewhere({ mode, goal: { ...GROW } });
      // The goal goes on over a Stop. Where its loss limit ends the next run depends on the value that it began at.
      const { goalState } = structuredClone(h.bot());
      expect(goalState).toMatchObject({ outcome: 'active' });
      expect(controller.bots.value[0].goalState).toBeUndefined();
      h.live.authorize.mockClear();
      await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
      expect(h.live.authorize).not.toHaveBeenCalled();
      expect(controller.bots.value[0].goalState).toEqual(goalState);
      await controller.startBot('bot-1');
      expect(h.bot()).toMatchObject({ status: 'running', goalState: { startedAt: goalState!.startedAt } });
    }
  );

  it('is started at the second press after a first one that failed after its allocation, with a goal', async () => {
    const h = setup([dailyBot('bot-1', { mode: 'live', status: 'idle', goal: { ...GROW } })]);
    await controller.initialize();
    const authorize = h.live.authorize.getMockImplementation()!;
    h.live.authorize.mockImplementationOnce(async (...args) => {
      await authorize(...args);
      throw new Error('bots.errors.wallet');
    });
    await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.wallet');
    // The allocation has stored the opening of the goal. The page shows it by now: the second press is no other
    // decision.
    expect(h.bot().goalState).toMatchObject({ outcome: 'active' });
    expect(controller.bots.value).toEqual([h.bot()]);
    await controller.startBot('bot-1');
    expect(h.bot().status).toBe('running');
    expect(controller.error.value).toBe('');
  });

  it.each(['live', 'paper'] as const)('is started when only its name and its log differ: %s', async (mode) => {
    const h = setup([dailyBot('bot-1', { mode, status: 'stopped' })]);
    await controller.initialize();
    const edited = structuredClone(h.bot());
    edited.name = 'Renamed there';
    edited.activity.unshift({ id: 'there', timestamp: START, kind: 'status', message: 'bots.events.stopped' });
    await h.ledger.saveBot(edited);
    expect(controller.bots.value.map((bot) => [bot.name, bot.activity.length])).toEqual([[dailyBot().name, 0]]);
    await controller.startBot('bot-1');
    expect(h.bot()).toMatchObject({ name: 'Renamed there', status: 'running' });
    expect(controller.error.value).toBe('');
  });
});

describe('a Continue after a mode change', () => {
  it('ends the paused paper run even when another window switches back to the same settings', async () => {
    const h = await asking({ mode: 'paper', intervalMs: MINUTE });
    await controller.pauseBot('bot-1');
    const end = h.bot().sessionExpiresAt;
    const other = await otherWindow(h);
    try {
      await other.updateBot({ ...structuredClone(h.bot()), mode: 'live' });
      expect(h.bot()).toMatchObject({ mode: 'live', status: 'idle', sessionExpiresAt: 0 });
      await other.updateBot({ ...structuredClone(h.bot()), mode: 'paper' });
    } finally {
      other.dispose();
    }
    const idle = structuredClone(h.bot());
    expect(idle).toMatchObject({ mode: 'paper', status: 'idle', sessionExpiresAt: 0 });
    expect(controller.bots.value[0]).toMatchObject({ status: 'paused', sessionExpiresAt: end });
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.runEnded');
    advance(MINUTE);
    await controller.tick();
    expect(h.bot()).toEqual(idle);
    expect(controller.bots.value).toEqual([idle]);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.propose).not.toHaveBeenCalled();

    await controller.startBot('bot-1');
    expect(h.bot()).toMatchObject({ status: 'running', sessionExpiresAt: end + MINUTE });
    await controller.tick();
    expect(h.propose).toHaveBeenCalledTimes(1);
  });

  it.each(['idle', 'stopped'] as const)('rejects an older %s record with time left', async (status) => {
    const saved = dailyBot('bot-1', { mode: 'paper', status, sessionExpiresAt: START + DAY });
    const h = setup([saved]);
    await controller.initialize();
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.runEnded');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot()).toEqual(saved);
  });
});

describe('a Continue of a run that another window has replaced by a later one', () => {
  /** This page shows a paused run. Hours later another window does something else with the bot. */
  const shownPaused = async (mode: BotDefinition['mode'], elsewhere: 'a new run' | 'a Stop') => {
    const h = setup([dailyBot('bot-1', { mode })]);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.pauseBot('bot-1');
    const shown = controller.bots.value[0].sessionExpiresAt;
    advance(10 * 60 * MINUTE);
    await controller.tick();
    const other = await otherWindow(h);
    await other.stopBot('bot-1');
    if (elsewhere === 'a new run') {
      await other.startBot('bot-1');
      await other.pauseBot('bot-1');
      expect(h.bot().sessionExpiresAt).toBe(shown + 10 * 60 * MINUTE);
    }
    other.dispose();
    expect(controller.bots.value[0]).toMatchObject({ status: 'paused', sessionExpiresAt: shown });
    h.live.authorize.mockClear();
    return h;
  };

  it.each(['live', 'paper'] as const)('is refused once, since the page shows an earlier end: %s', async (mode) => {
    const h = await shownPaused(mode, 'a new run');
    const stored = structuredClone(h.bot());
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.session');
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.bot()).toEqual(stored);
    expect(controller.sessionActiveIds.value).toEqual([]);
    // Now the page shows the end of the run that is stored, and the user decides on that.
    expect(controller.bots.value[0].sessionExpiresAt).toBe(stored.sessionExpiresAt);
    await controller.startBot('bot-1', { continueRun: true });
    expect(h.bot()).toMatchObject({ status: 'running', sessionExpiresAt: stored.sessionExpiresAt });
    expect(h.live.authorize).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0);
  });

  /** The same with nothing but the end of the stored run moved, as a new run of another window leaves it. */
  const moved = async (mode: BotDefinition['mode'], by: number) => {
    const h = setup([dailyBot('bot-1', { mode })]);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.pauseBot('bot-1');
    h.live.authorize.mockClear();
    h.edit((bot) => void (bot.sessionExpiresAt += by));
    return h;
  };
  const refused = async (h: ReturnType<typeof setup>) => {
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.session');
    expect(h.live.authorize).not.toHaveBeenCalled();
  };

  it.each(['live', 'paper'] as const)('is refused also while the page reads its list: %s', async (mode) => {
    const h = await moved(mode, 60 * MINUTE);
    // The page reads its list every 30 seconds, and the user presses Continue in that moment.
    const reload = controller.reload();
    await refused(h);
    await reload;
    expect(h.bot().status).toBe('paused');
  });

  it.each([
    ['an hour earlier', -60 * MINUTE],
    ['a minute later', MINUTE],
  ] as const)('is refused for a stored run that ends %s than the page shows', async (_name, by) => {
    await refused(await moved('live', by));
  });

  it.each(['live', 'paper'] as const)('is refused when the other window left its run open: %s', async (mode) => {
    const h = await moved(mode, 60 * MINUTE);
    h.edit((bot) => void (bot.status = 'running'));
    await refused(h);
  });

  it('is refused when the run that the page shows is over and a later one is stored', async () => {
    const h = await moved('live', 48 * 60 * MINUTE);
    advance(25 * 60 * MINUTE);
    // The page could not read its list since, and still shows the run that is over.
    const { listBots } = h.storage;
    h.storage.listBots = vi.fn(async () => Promise.reject(new Error(UNAVAILABLE)));
    await controller.tick().catch(() => undefined);
    h.storage.listBots = listBots;
    await refused(h);
  });

  it.each(['live', 'paper'] as const)('is told that the run has ended after a Stop there: %s', async (mode) => {
    const h = await shownPaused(mode, 'a Stop');
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.runEnded');
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0 });
  });

  it.each(['live', 'paper'] as const)('does not concern a Start, which shows a length and no end: %s', async (mode) => {
    const h = await shownPaused(mode, 'a new run');
    await controller.startBot('bot-1');
    expect(h.bot()).toMatchObject({
      status: 'running',
      sessionExpiresAt: Date.now() + h.bot().policy.sessionDurationMs,
    });
  });
});

describe('a run that a sleep has paused, and a Start that is refused', () => {
  const MODES = ['live', 'paper'] as const;
  it.each(MODES.flatMap((mode) => (['by hand', 'by itself'] as const).map((how) => [mode, how] as const)))(
    'goes on in the same session: %s, %s',
    async (mode, how) => {
      const h = setup([dailyBot('bot-1', { mode, strategy: { ...dailyBot().strategy, intervalMs: MINUTE } })]);
      planned(h);
      await controller.initialize();
      await controller.startBot('bot-1');
      const { sessionExpiresAt } = h.bot();
      advance(10 * MINUTE);
      await controller.tick();
      await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
      expect(messages(h.bot())[0]).toBe('bots.events.sessionPaused');
      await controller.tick();
      if (how === 'by hand') await controller.startBot('bot-1', { continueRun: true });
      else expect(await controller.continueRuns()).toEqual(['bot-1']);
      expect(h.bot()).toMatchObject({ status: 'running', sessionExpiresAt });
      expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
      expect(controller.error.value).toBe('');
      // Its turns are stored as well.
      const market = h.market.mock.calls.length;
      advance(MINUTE);
      await controller.tick();
      expect(h.market.mock.calls.length).toBeGreaterThan(market);
      expect(h.bot().status).toBe('running');
      expect(controller.error.value).toBe('');
    }
  );

  it.each([
    ['Start', 'idle', {}],
    ['Continue', 'paused', { continueRun: true }],
  ] as const)('a live %s that the ledger refuses says so', async (_name, status, how) => {
    const h = setup([dailyBot('bot-1', { status, sessionExpiresAt: status === 'idle' ? 0 : START + 60 * MINUTE })]);
    await controller.initialize();
    // Another tab has changed the bot since the executor read it.
    h.live.authorize.mockRejectedValueOnce(new Error('bots.errors.stale'));
    await expect(controller.startBot('bot-1', how)).rejects.toThrow('bots.errors.stale');
    expect(controller.error.value).toBe('bots.errors.stale');
    expect(h.bot().status).toBe(status);
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('a paper Start that the ledger refuses says so, whatever the state of another bot', async () => {
    const h = setup([dailyBot('other', { mode: 'paper', status: 'paused' }), dailyBot('bot-1', { mode: 'paper' })]);
    await controller.initialize();
    const stored = structuredClone(h.bot());
    // Nobody has decided anything about this bot, so the refusal has another cause.
    vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error('bots.errors.stale'));
    await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.stale');
    expect(controller.error.value).toBe('bots.errors.stale');
    expect(h.bot()).toEqual(stored);
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('a paper Start that no price allows says so', async () => {
    const h = setup([drawdownBot({ mode: 'paper' })]);
    await controller.initialize();
    const old = Date.now() - MINUTE;
    h.market.mockImplementation(async () => ({
      timestamp: old,
      close: OPENING,
      feeClose: '1',
      guardedImpactPercent: '1',
    }));
    await expect(controller.startBot('bot-1')).rejects.toThrow('bots.errors.stale');
    expect(controller.error.value).toBe('bots.errors.stale');
    expect(h.bot().status).toBe('idle');
  });
});

describe('the end of a goal that the ledger does not take for one', () => {
  /**
   * A paper run of a goal whose target counts only with a fill in this run. This tab sees the target and cannot store
   * it. Then another window stops the bot and makes it live, which begins its record anew: no fill, no run of the goal.
   */
  async function refusedTarget() {
    vi.setSystemTime(START);
    const bot = drawdownBot({ mode: 'paper', goal: { ...DRAWDOWN, targetRequiresIdleOutperformance: true } });
    bot.state.lastTradeAt = START;
    bot.portfolio.trades = 1;
    const idleHoldings = { '0xin': toCodec('99', 18), '0xout': '0', [XOR.address]: toCodec('1', 18) };
    const goalState = {
      startedAt: START - MINUTE,
      baselineValue: '100',
      lastValue: '100',
      peakValue: '100',
      returnPercent: '0',
      outcome: 'active' as const,
      idleHoldings,
      idleLastValue: '100',
    };
    const h = asked(setup([{ ...bot, status: 'running', sessionExpiresAt: START + 6 * 60 * MINUTE, goalState }]));
    await controller.initialize();
    planned(h);
    let recover = () => undefined as void;
    seenOnce(h, '3', () => void (recover = unavailable(h, 'saveGoalProgress')));
    expect(await controller.continueRuns()).toEqual([]);
    recover();
    await h.ledger.stopBot('bot-1');
    const { goalState: _run, ...rest } = structuredClone(h.bot());
    const { initial } = rest.portfolio;
    await h.ledger.saveBot({
      ...rest,
      mode: 'live',
      status: 'idle',
      state: { lastEvaluatedAt: 0, lastTradeAt: 0 },
      portfolio: { initial, holdings: { ...initial }, feesPaidCodec: '0', trades: 0 },
    });
    const writes = vi.spyOn(h.storage, 'saveGoalProgress').mockClear();
    return { ...h, writes };
  }

  it('is tried at a check, and refused: this is the state that a start by hand has to end', async () => {
    const h = await refusedTarget();
    await nextCheck();
    expect(h.writes).toHaveBeenCalledOnce();
    await expect(h.writes.mock.results[0].value).rejects.toThrow('bots.errors.goal');
  });

  it('is given up by a Start by hand, which then runs the bot as it is stored', async () => {
    const h = await refusedTarget();
    // The page shows the bot as the other window stored it.
    await controller.reload();
    await controller.startBot('bot-1');
    expect(h.bot()).toMatchObject({ mode: 'live', status: 'running' });
    expect(h.live.authorize).toHaveBeenCalledOnce();
    expect(controller.error.value).toBe('');
    // Nothing is left that a later check would write.
    h.writes.mockClear();
    await nextCheck();
    expect(h.writes).not.toHaveBeenCalled();
  });
});

describe('a target that a turn saw and could not store, at a Continue by hand', () => {
  /** A bot that runs here. A turn sees its target while the ledger does not answer. The next price is the opening. */
  async function heldTarget(mode: BotDefinition['mode']) {
    vi.setSystemTime(START);
    const h = setup([drawdownBot({ mode })]);
    h.live.execute.mockImplementation(async (bot) => void (await h.fill(await h.send(bot))));
    if (mode === 'paper') planned(h);
    await controller.initialize();
    await controller.startBot('bot-1');
    await controller.tick();
    advance(MINUTE);
    const recover = unavailable(h, 'saveGoalProgress');
    priced(h, '9');
    await controller.tick();
    expect(h.bot().goalState?.outcome).toBe('active');
    recover();
    priced(h, OPENING);
    await controller.reload();
    return h;
  }

  it.each(['live', 'paper'] as const)('is stored first, and the Continue is told that: %s', async (mode) => {
    const h = await heldTarget(mode);
    h.live.authorize.mockClear();
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { outcome: 'target' } });
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('leaves the comparison with what the page showed at the press as it was', async () => {
    const h = await heldTarget('live');
    h.live.authorize.mockClear();
    // The ledger does not take the end. While it answers, the page reads its list, with another window's limit.
    vi.spyOn(h.storage, 'saveGoalProgress').mockImplementation(async () => {
      h.edit((bot) => void (bot.policy.maxTradeCodec['0xin'] = toCodec('99', 18)));
      await controller.reload();
      throw new Error('bots.errors.goal');
    });
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.session');
    expect(h.live.authorize).not.toHaveBeenCalled();
  });

  it('keeps a Pause that is held beside an end that the ledger does not take', async () => {
    vi.setSystemTime(START);
    const h = setup([drawdownBot()]);
    h.live.execute.mockImplementation(async () => undefined);
    await controller.initialize();
    await controller.startBot('bot-1');
    // The end is seen and cannot be stored, and then the Pause cannot be stored either.
    const goal = unavailable(h, 'saveGoalProgress');
    const pause = unavailable(h, 'pauseBot');
    const flag = unavailable(h, 'flagBot');
    seenOnce(h, '0.3', () => void controller.pauseBot('bot-1').catch(() => undefined));
    await controller.tick();
    await controller.reload();
    goal();
    // The ledger does not take the end for one, and the wallet refuses the start after that.
    const save = h.storage.saveGoalProgress;
    vi.spyOn(h.storage, 'saveGoalProgress').mockRejectedValue(new Error('bots.errors.goal'));
    h.live.authorize.mockRejectedValueOnce(new Error('bots.errors.wallet'));
    priced(h, OPENING);
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.wallet');
    vi.mocked(h.storage.saveGoalProgress).mockImplementation(save);
    pause();
    flag();
    // The user's Pause still stands: nothing continues this bot by itself.
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.bot().status).toBe('paused');
  });
});

describe('a Start that is refused for something that another window stored', () => {
  it.each(['live', 'paper'] as const)('shows it on the page: the end of the goal, %s', async (mode) => {
    const h = await watched({ mode });
    await controller.pauseBot('bot-1');
    const { goal, goalState } = structuredClone(h.bot());
    const end = { ...goalState!, lastValue: '90', returnPercent: '-10', outcome: 'loss' as const };
    await expect(h.ledger.saveGoalProgress('bot-1', goal!, { ...end, completedAt: Date.now() })).resolves.toBe(true);
    expect(h.bot().goalState!.outcome).toBe('loss');
    expect(controller.bots.value[0].goalState!.outcome).toBe('active');
    await expect(controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
    expect(h.live.authorize).toHaveBeenCalledTimes(mode === 'live' ? 1 : 0);
    // Without this the page would offer Continue for a goal that it shows as active.
    expect(controller.bots.value).toEqual([h.bot()]);
    expect(controller.bots.value[0].goalState!.outcome).toBe('loss');
  });
});

describe('a new run of a goal that has ended', () => {
  /** The goal of this bot has ended by itself, which leaves the bot paused. */
  const ended = async (mode: BotDefinition['mode']) => {
    const h = await watched({ mode });
    priced(h, FALLEN);
    h.edit((bot) => void Object.assign(bot.goalState!, { lastValue: '110', peakValue: '110', returnPercent: '10' }));
    advance(MINUTE);
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { outcome: 'loss' } });
    return h;
  };

  it('needs no Stop first on paper', async () => {
    const h = await ended('paper');
    const { portfolio } = structuredClone(h.bot());
    await controller.resetGoal('bot-1');
    expect(h.bot()).toMatchObject({ status: 'idle', sessionExpiresAt: 0, portfolio });
    expect(h.bot().goalState).toBeUndefined();
    expect(controller.bots.value).toEqual([h.bot()]);
    await controller.startBot('bot-1');
    expect(h.bot()).toMatchObject({ status: 'running', goalState: { baselineValue: '103.4', outcome: 'active' } });
    expect(controller.error.value).toBe('');
  });

  it('needs no Stop first on paper after a fault either', async () => {
    const h = await ended('paper');
    h.edit((bot) => void (bot.status = 'attention'));
    await controller.resetGoal('bot-1');
    expect(h.bot()).toMatchObject({ status: 'idle', sessionExpiresAt: 0 });
    expect(h.bot().goalState).toBeUndefined();
    expect(controller.error.value).toBe('');
  });

  it('is offered for a live bot only after a Stop', async () => {
    const h = await ended('live');
    const stored = structuredClone(h.bot());
    await expect(controller.resetGoal('bot-1')).rejects.toThrow('bots.errors.stopToEdit');
    expect(h.bot()).toEqual(stored);
    await controller.stopBot('bot-1');
    await controller.resetGoal('bot-1');
    expect(h.bot().status).toBe('idle');
    expect(h.bot().goalState).toBeUndefined();
  });

  it('is refused for a paper bot that runs, and the run goes on', async () => {
    const h = await watched({ mode: 'paper' });
    const stored = structuredClone(h.bot());
    expect(stored).toMatchObject({ status: 'running', goalState: { outcome: 'active' } });
    await expect(controller.resetGoal('bot-1')).rejects.toThrow('bots.errors.stopToEdit');
    expect(h.bot()).toEqual(stored);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });

  it('does not give up a run that another window began after the one that this page shows', async () => {
    const h = await ended('paper');
    const shown: BotDefinition['goalState'] = JSON.parse(JSON.stringify(controller.bots.value[0].goalState));
    expect(shown?.outcome).toBe('loss');
    const other = await otherWindow(h);
    await other.resetGoal('bot-1');
    await other.startBot('bot-1');
    await other.pauseBot('bot-1');
    const theirs = structuredClone(h.bot());
    expect(theirs).toMatchObject({ status: 'paused', goalState: { outcome: 'active' } });
    expect(theirs.goalState!.startedAt).toBeGreaterThanOrEqual(shown!.startedAt);
    expect(controller.bots.value[0].goalState).toEqual(shown);
    // "New run" was offered for the run that lost. The one that is stored is another, and it has not ended.
    await expect(controller.resetGoal('bot-1')).rejects.toThrow('bots.errors.session');
    expect(h.bot()).toEqual(theirs);
    expect(controller.bots.value).toEqual([theirs]);
    other.dispose();
    // The page shows that run now, and the user goes on with it.
    await controller.startBot('bot-1', { continueRun: true });
    expect(h.bot()).toMatchObject({ status: 'running', goalState: theirs.goalState });
  });

  it('is begun although another window has stored a later value of the same run', async () => {
    const h = await ended('paper');
    const { goalState } = structuredClone(h.bot());
    // The same run as the page shows, with a later value and time than the page has.
    h.edit((bot) => void Object.assign(bot.goalState!, { lastValue: '1', completedAt: goalState!.completedAt! + 1 }));
    expect(controller.bots.value[0].goalState).toEqual(goalState);
    await controller.resetGoal('bot-1');
    expect(h.bot().status).toBe('idle');
    expect(h.bot().goalState).toBeUndefined();
  });

  /** The goal as the app stores it: with its fields in the order that an edit compares. */
  const asStored = (h: ReturnType<typeof setup>) => h.edit((bot) => void (bot.goal = copyBotGoal(bot.goal!)));

  it('is not begun by an edit of the goal: the paper bot is stopped, and waits for a Start', async () => {
    const h = await ended('paper');
    asStored(h);
    const edited = structuredClone(h.bot());
    edited.goal!.maxLossPercent = '50';
    await controller.updateBot(edited);
    // Without its result nothing would tell this run from one that a sleep has paused, which goes on by itself.
    expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0, goal: { maxLossPercent: '50' } });
    expect(h.bot().goalState).toBeUndefined();
    expect(controller.bots.value).toEqual([h.bot()]);
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().status).toBe('stopped');
    await controller.startBot('bot-1');
    expect(h.bot()).toMatchObject({ status: 'running', goalState: { outcome: 'active' } });
  });

  it('is not begun by that edit over a run that another window starts right after the stop', async () => {
    const h = await ended('paper');
    asStored(h);
    const { goal, strategy } = structuredClone(h.bot());
    const edited = structuredClone(h.bot());
    edited.goal!.maxLossPercent = '50';
    edited.strategy.amount = '7';
    priced(h, OPENING);
    const other = await otherWindow(h);
    const { stopBot } = h.storage;
    vi.spyOn(h.storage, 'stopBot').mockImplementationOnce(async (id) => {
      await stopBot(id);
      // The other window shows the end of the goal too. Its user begins a new run there and starts it.
      await other.reload();
      await other.resetGoal('bot-1');
      await other.startBot('bot-1');
    });
    await expect(controller.updateBot(edited)).rejects.toThrow('bots.errors.stopToEdit');
    // That run keeps the settings and the goal that it was started with, and this page shows it.
    const theirs = structuredClone(h.bot());
    expect(theirs).toMatchObject({ status: 'running', goal, strategy, goalState: { outcome: 'active' } });
    expect(other.sessionActiveIds.value).toEqual(['bot-1']);
    expect(controller.bots.value).toEqual([theirs]);
    other.dispose();
  });

  it('is not begun by the removal of the goal either: the paper bot is stopped', async () => {
    const h = await ended('paper');
    asStored(h);
    const { goal: _goal, ...edited } = structuredClone(h.bot());
    await controller.updateBot(edited as BotDefinition);
    expect(h.bot()).toMatchObject({ status: 'stopped', sessionExpiresAt: 0 });
    expect(h.bot().goal).toBeUndefined();
    expect(h.bot().goalState).toBeUndefined();
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().status).toBe('stopped');
  });

  it('is not begun by an edit of the goal of a flagged paper bot: it is stopped as well', async () => {
    const h = await ended('paper');
    asStored(h);
    const edited = structuredClone(h.bot());
    edited.goal!.maxLossPercent = '50';
    // A fault has flagged the bot since the page read it.
    h.edit((bot) => void (bot.status = 'attention'));
    await controller.updateBot(edited);
    expect(h.bot()).toMatchObject({ status: 'stopped', goal: { maxLossPercent: '50' } });
    expect(h.bot().goalState).toBeUndefined();
  });

  it.each(['idle', 'stopped'] as const)('needs no stop for that edit when the bot is %s', async (status) => {
    const h = await ended('paper');
    asStored(h);
    await controller.stopBot('bot-1');
    h.edit((bot) => void (bot.status = status));
    await controller.reload();
    const stop = vi.spyOn(h.storage, 'stopBot');
    const edited = structuredClone(h.bot());
    edited.goal!.maxLossPercent = '50';
    await controller.updateBot(edited);
    expect(stop).not.toHaveBeenCalled();
    expect(h.bot()).toMatchObject({ status, goal: { maxLossPercent: '50' } });
    expect(h.bot().goalState).toBeUndefined();
  });

  it('is refused for a run that the page never showed, also while the page reads its list', async () => {
    const h = await ended('paper');
    await controller.stopBot('bot-1');
    // Another window begins a new run, starts it and stops it.
    const other = await otherWindow(h);
    await other.resetGoal('bot-1');
    priced(h, '2.2');
    await other.startBot('bot-1');
    await other.stopBot('bot-1');
    other.dispose();
    const theirs = structuredClone(h.bot());
    expect(theirs.goalState?.outcome).toBe('active');
    // The page reads its list every 30 seconds, and the user presses "New run" in that moment.
    const reload = controller.reload();
    await expect(controller.resetGoal('bot-1')).rejects.toThrow('bots.errors.session');
    await reload;
    expect(h.bot()).toEqual(theirs);
  });

  it('is refused with the same words when the list cannot be read after that', async () => {
    const h = await ended('paper');
    asStored(h);
    const { goal, strategy } = structuredClone(h.bot());
    const edited = structuredClone(h.bot());
    edited.goal!.maxLossPercent = '50';
    edited.strategy.amount = '7';
    priced(h, OPENING);
    const other = await otherWindow(h);
    const { stopBot, listBots } = h.storage;
    vi.spyOn(h.storage, 'stopBot').mockImplementationOnce(async (id) => {
      await stopBot(id);
      await other.reload();
      await other.resetGoal('bot-1');
      await other.startBot('bot-1');
      // This window reads the bot once more, and then its ledger does not answer.
      let reads = 0;
      h.storage.listBots = vi.fn(async () => (++reads > 1 ? Promise.reject(new Error(UNAVAILABLE)) : listBots()));
    });
    await expect(controller.updateBot(edited)).rejects.toThrow('bots.errors.stopToEdit');
    expect(controller.error.value).toBe('bots.errors.stopToEdit');
    expect(controller.busy.value).toBe(false);
    expect(h.bot()).toMatchObject({ status: 'running', goal, strategy });
    other.dispose();
  });

  it('stays ended through an edit of something else', async () => {
    const h = await ended('paper');
    asStored(h);
    const { goalState } = structuredClone(h.bot());
    const edited = structuredClone(h.bot());
    edited.policy.slippagePercent = '4';
    await controller.updateBot(edited);
    expect(h.bot()).toMatchObject({ status: 'paused', goalState, policy: { slippagePercent: '4' } });
    expect(await nextCheck()).toEqual([]);
    expect(h.bot().status).toBe('paused');
  });

  it('leaves a paper bot paused when its goal is edited before it has ended', async () => {
    const h = await watched({ mode: 'paper' });
    await controller.pauseBot('bot-1');
    expect(h.bot()).toMatchObject({ status: 'paused', goalState: { outcome: 'active' } });
    const edited = structuredClone(h.bot());
    edited.goal!.maxLossPercent = '50';
    await controller.updateBot(edited);
    // The user paused this run, and it waits for a Continue as before. Only the run of the goal begins anew then.
    expect(h.bot()).toMatchObject({ status: 'paused', goal: { maxLossPercent: '50' } });
    expect(h.bot().goalState).toBeUndefined();
    expect(pausedByUser(h.bot())).toBe(true);
  });

  it('does not give up a run that began at the same time with another opening value', async () => {
    const h = await ended('paper');
    const shown = structuredClone(h.bot().goalState!);
    expect(shown).toMatchObject({ baselineValue: '100', lastValue: '103.4' });
    // Another run than the page shows: the same start, and an opening value of 94 instead of 100.
    h.edit((bot) => void Object.assign(bot.goalState!, { baselineValue: '94', returnPercent: '10' }));
    const theirs = structuredClone(h.bot());
    await expect(controller.resetGoal('bot-1')).rejects.toThrow('bots.errors.session');
    expect(h.bot()).toEqual(theirs);
    expect(controller.bots.value).toEqual([theirs]);
  });

  it('leaves the bot stopped, with its result, when it cannot be stored', async () => {
    const h = await ended('paper');
    const { goalState } = structuredClone(h.bot());
    vi.spyOn(h.storage, 'saveBot').mockRejectedValueOnce(new Error(UNAVAILABLE));
    await expect(controller.resetGoal('bot-1')).rejects.toThrow(UNAVAILABLE);
    expect(h.bot()).toMatchObject({ status: 'stopped', goalState });
    await controller.resetGoal('bot-1');
    expect(h.bot().status).toBe('idle');
    expect(h.bot().goalState).toBeUndefined();
  });
});
