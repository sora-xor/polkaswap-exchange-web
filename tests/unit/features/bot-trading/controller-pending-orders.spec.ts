import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import {
  createBotTradingController,
  NO_PROGRESS_MS,
  ORDER_READ_ATTEMPTS,
  PENDING_ATTENTION_MS,
  PENDING_RECONCILE_MS,
  UNREAD_GAP_MS,
} from '@/features/bot-trading/controller';
import type { BotDefinition, BotOrder } from '@/features/bot-trading/types';
import { executionOrder } from './execution-fixtures';
import { botFixture } from './fixtures';

vi.unmock('@polkadot/util-crypto');
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: { signer: null } }));
vi.mock('@/features/agent-trading', () => ({ installPolkaswapAgentApi: vi.fn() }));
vi.mock('@/features/bot-trading/live', () => ({ createBotLiveExecutor: vi.fn() }));
vi.mock('@/features/bot-trading/history', () => ({ fetchBotHistory: vi.fn() }));

const KEY = new Uint8Array(32).fill(7);
/** One wallet written with the SORA and the generic Substrate prefix. */
const ACCOUNT = encodeAddress(KEY, 69);
const SAME_ACCOUNT = encodeAddress(KEY, 42);
const OTHER_ACCOUNT = encodeAddress(new Uint8Array(32).fill(8), 69);
const PENDING_EVENT = 'bots.events.orderPending';
/** The first reading of the test clock, and the creation time of every order unless a test moves it. */
const START = 1_000_000;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
let controller: ReturnType<typeof createBotTradingController>;

beforeEach(() => Object.defineProperty(document, 'hidden', { configurable: true, value: false }));
afterEach(() => controller.dispose());

/** A live one-minute DCA bot: it proposes a purchase at every evaluation whose cooldown has passed. */
const liveBot = (id = 'bot-1', account = ACCOUNT): BotDefinition => ({ ...botFixture(), id, account, mode: 'live' });
/** An order that was sent and has no finalized result yet. */
const sentOrder = (botId = 'bot-1', account = ACCOUNT, id = `order-${botId}`): BotOrder => ({
  ...executionOrder(),
  id,
  intentId: id,
  botId,
  account,
  network: 'genesis',
  status: 'submitted',
  signedAtBlock: 100,
  createdAt: START,
});

/** The controller over an in-memory ledger. `reconcile` finds nothing until a test settles the order. */
function setup(...stored: BotDefinition[]) {
  let now = START;
  const bots = new Map(stored.map((bot) => [bot.id, clone(bot)]));
  const ledger = { orders: [] as BotOrder[] };
  const status = {
    wallet: { connected: true, address: ACCOUNT, source: 'internal' },
    node: { connected: true, genesisHash: 'genesis' },
  };
  const storage = {
    listBots: vi.fn(async () => clone([...bots.values()])),
    listOrders: vi.fn(async (id?: string) => clone(ledger.orders.filter((order) => !id || order.botId === id))),
    saveBot: vi.fn(async (bot: BotDefinition) => void bots.set(bot.id, clone(bot))),
  };
  const live = {
    authorize: vi.fn(async (bot: BotDefinition) => {
      bots.set(bot.id, { ...clone(bot), status: 'running', sessionExpiresAt: now + 3_600_000 });
    }),
    execute: vi.fn(async (_bot: BotDefinition) => undefined as void),
    reconcile: vi.fn(async (_bot: BotDefinition) => undefined as void),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  const market = vi.fn(async (_agent: unknown, _bot: BotDefinition) => ({ timestamp: now, close: '2' }));
  const agent = {
    status: () => status,
    ready: async () => status,
    planSwap: vi.fn(async () => {
      throw new Error('bots.errors.quote');
    }),
  };
  const deps = { agent, storage, live, market, history: vi.fn(), now: () => now, isExternal: () => false };
  controller = createBotTradingController(deps as unknown as Parameters<typeof createBotTradingController>[0]);
  return {
    deps,
    ledger,
    live,
    market,
    storage,
    bot: (id = 'bot-1') => bots.get(id)!,
    advance: (ms: number) => {
      now += ms;
    },
    /** Apply a finalized result the way the ledger does: the fill clock is the time of settlement. */
    settle: (id: string, result: 'confirmed' | 'failed') => {
      const order = ledger.orders.find((item) => item.id === id)!;
      order.status = result;
      if (result !== 'confirmed') return;
      const bot = bots.get(order.botId)!;
      bot.portfolio.trades++;
      bot.state.lastTradeAt = now;
    },
    /** Start bots in the given order, then forget the calls that Start itself makes. */
    start: async (...ids: string[]) => {
      for (const id of ids) await controller.startBot(id);
      for (const mock of [live.reconcile, live.stop, storage.saveBot, storage.listOrders, market]) mock.mockClear();
    },
  };
}
const messages = (bot: BotDefinition) => bot.activity.map((item) => item.message);

describe('live bots with an order that is not final', () => {
  it('keeps the session, logs a sent order once and evaluates nothing while it waits', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.live.execute.mockImplementationOnce(async () => void h.ledger.orders.push(sentOrder()));
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(h.bot()).toMatchObject({ status: 'running', portfolio: { trades: 0, feesPaidCodec: '0' } });
    expect(h.bot().activity[0]).toMatchObject({ kind: 'hold', message: PENDING_EVENT });
    expect(messages(h.bot())).not.toContain('bots.events.quoteSkipped');

    const before = clone(h.bot());
    h.storage.saveBot.mockClear();
    h.market.mockClear();
    for (let i = 0; i < 20; i++) {
      h.advance(30_000);
      await controller.tick();
    }
    expect(h.bot()).toEqual(before);
    expect(h.storage.saveBot).not.toHaveBeenCalled();
    expect(h.market).not.toHaveBeenCalled();
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(controller.error.value).toBe('');
  });

  it('reconciles at once, then at most every 30 seconds counted from the end of the last scan', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder());
    // A slow scan uses 20 of the seconds itself.
    h.live.reconcile.mockImplementationOnce(async () => h.advance(20_000));
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.live.reconcile).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'bot-1' }));
    h.advance(PENDING_RECONCILE_MS - 1);
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    h.advance(1);
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledTimes(2);
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledTimes(2);
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it('leaves the tick that settles an order to the next one, and forgets the throttle', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder());
    h.live.reconcile.mockImplementationOnce(async () => h.settle('order-bot-1', 'failed'));
    await controller.tick();
    expect(h.live.execute).not.toHaveBeenCalled();
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
    // A new order must not inherit the earlier order's 30 seconds.
    h.ledger.orders.push(sentOrder('bot-1', ACCOUNT, 'order-2'));
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledTimes(2);
  });

  it('waits for another bot of the same wallet, whatever its address prefix, after that session ended', async () => {
    const owner: BotDefinition = { ...liveBot('owner', SAME_ACCOUNT), status: 'paused' };
    expect(SAME_ACCOUNT).not.toBe(ACCOUNT);
    const h = setup(liveBot(), owner);
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder('owner', SAME_ACCOUNT));
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.live.reconcile).toHaveBeenCalledWith(expect.objectContaining({ id: 'owner', account: SAME_ACCOUNT }));
    expect(h.live.execute).not.toHaveBeenCalled();
    h.settle('order-owner', 'failed');
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(h.bot('owner').status).toBe('paused');
  });

  it('waits only for orders of its own wallet and network', async () => {
    const elsewhere = { ...liveBot('elsewhere'), network: 'other-genesis' };
    const h = setup(liveBot(), liveBot('stranger', OTHER_ACCOUNT), elsewhere);
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder('stranger', OTHER_ACCOUNT), {
      ...sentOrder('elsewhere'),
      network: 'other-genesis',
    });
    await controller.tick();
    expect(h.live.reconcile).not.toHaveBeenCalled();
    expect(h.live.execute).toHaveBeenCalledOnce();
    // The same foreign orders next to one of this wallet and network: only that one counts.
    h.ledger.orders.push(sentOrder('elsewhere', ACCOUNT, 'same-network'));
    h.advance(60_000);
    await controller.tick();
    expect(h.live.reconcile.mock.calls.map(([bot]) => bot.id)).toEqual(['elsewhere']);
    expect(h.live.execute).toHaveBeenCalledOnce();
  });

  it('shares one reconciliation between the waiting bots of an account', async () => {
    const h = setup(liveBot(), liveBot('bot-2', SAME_ACCOUNT));
    await h.start('bot-1', 'bot-2');
    // Start stores the wallet's current spelling; a stored record can still use the other prefix.
    h.bot('bot-2').account = SAME_ACCOUNT;
    h.ledger.orders.push(sentOrder());
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual(['bot-1', 'bot-2']);
  });

  it.each([
    new Error('bots.errors.pending'),
    new Error('bots.errors.busy'),
    new Error('bots.errors.network'),
    new Error('bots.errors.session'),
    new Error('bots.errors.storage'),
    new Error('disconnected'),
    'bots.errors.receipt',
    undefined,
  ])('keeps waiting when its own reconciliation gives no answer about the order: %s', async (failure) => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder());
    h.live.reconcile.mockRejectedValue(failure);
    for (let i = 0; i < 3; i++) {
      await controller.tick();
      h.advance(PENDING_RECONCILE_MS);
    }
    expect(h.live.reconcile).toHaveBeenCalledTimes(3);
    expect(h.bot()).toMatchObject({ status: 'running', activity: [] });
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(controller.error.value).toBe('');
  });

  it.each(['bots.errors.receipt', 'bots.errors.policy'])(
    'ends the session when its own order fails with %s',
    async (message) => {
      const h = setup(liveBot());
      await h.start('bot-1');
      h.ledger.orders.push(sentOrder());
      h.live.reconcile.mockRejectedValue(new Error(message));
      await controller.tick();
      expect(h.bot().status).toBe('attention');
      expect(h.bot().activity[0]).toMatchObject({ kind: 'error', message });
      expect(h.live.stop).toHaveBeenCalledWith('bot-1');
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(h.live.execute).not.toHaveBeenCalled();
    }
  );

  it('reports a failed order to its owner even when another bot made the check', async () => {
    const h = setup(liveBot('waiting'), liveBot('owner'));
    // The waiting bot runs first in every tick and would otherwise use up each reconciliation.
    await h.start('waiting', 'owner');
    h.ledger.orders.push(sentOrder('owner'));
    h.live.reconcile.mockRejectedValue(new Error('bots.errors.receipt'));
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.bot('owner').status).toBe('attention');
    expect(h.bot('waiting')).toMatchObject({ status: 'running', activity: [] });
    expect(controller.sessionActiveIds.value).toEqual(['waiting']);
    h.advance(PENDING_RECONCILE_MS);
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledTimes(2);
    expect(h.bot('waiting').status).toBe('running');
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  /** Tick once a minute so that the sessions stay awake, and finish at this age of the order. */
  async function waitUntil(h: ReturnType<typeof setup>, age: number) {
    for (let at = 0; at < age; at += 60_000) {
      await controller.tick();
      h.advance(Math.min(60_000, age - at));
    }
  }

  it.each([
    ['the owner', 'bot-1'],
    ['another bot of the account', 'bot-2'],
  ])('stops waiting after half an hour: %s', async (_name, id) => {
    const h = setup(liveBot(), liveBot('bot-2'));
    await h.start(id);
    h.ledger.orders.push(sentOrder());
    await waitUntil(h, PENDING_ATTENTION_MS - 1);
    await controller.tick();
    expect(h.bot(id)).toMatchObject({ status: 'running', activity: [] });
    expect(controller.sessionActiveIds.value).toEqual([id]);
    h.advance(1);
    // The limit holds between two reconciliations as well.
    const checks = h.live.reconcile.mock.calls.length;
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledTimes(checks);
    expect(h.bot(id).status).toBe('attention');
    expect(h.bot(id).activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.pending' });
    expect(h.live.stop).toHaveBeenCalledWith(id);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.live.execute).not.toHaveBeenCalled();
    // The order itself is untouched: only a receipt or an expiry proof can release it.
    expect(h.ledger.orders).toEqual([sentOrder()]);
  });

  it('stops waiting after half an hour when the ledger never answers a check', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder());
    h.live.reconcile.mockRejectedValue(new Error('bots.errors.storage'));
    await waitUntil(h, PENDING_ATTENTION_MS - 1);
    await controller.tick();
    expect(h.live.reconcile.mock.calls.length).toBeGreaterThan(1);
    expect(h.bot()).toMatchObject({ status: 'running', activity: [] });
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    h.advance(1);
    await controller.tick();
    // The age of the order is the reason, and not the storage.
    expect(h.bot().status).toBe('attention');
    expect(h.bot().activity).toMatchObject([{ kind: 'error', message: 'bots.errors.pending' }]);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(h.ledger.orders).toEqual([sentOrder()]);
  });

  it('takes the age of the oldest pending order', async () => {
    const h = setup(liveBot(), liveBot('bot-2'));
    await h.start('bot-1');
    const recent = { ...sentOrder(), createdAt: START + PENDING_ATTENTION_MS };
    h.ledger.orders.push(recent, sentOrder('bot-2'));
    await waitUntil(h, PENDING_ATTENTION_MS);
    expect(h.bot().status).toBe('running');
    await controller.tick();
    expect(h.bot().status).toBe('attention');
  });

  it('does not count an order that the same check settles', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push({ ...sentOrder(), createdAt: START - PENDING_ATTENTION_MS });
    h.live.reconcile.mockImplementationOnce(async () => h.settle('order-bot-1', 'failed'));
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'running', activity: [] });
    expect(h.live.execute).not.toHaveBeenCalled();
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
  });

  it('reports the failed check of an old order rather than its age', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push({ ...sentOrder(), createdAt: START - PENDING_ATTENTION_MS });
    h.live.reconcile.mockRejectedValue(new Error('bots.errors.receipt'));
    await controller.tick();
    expect(h.bot().activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.receipt' });
  });

  it.each([Number.NaN, -Infinity, START - PENDING_ATTENTION_MS - 0.5, START + PENDING_ATTENTION_MS])(
    'does not measure a wait from the unusable creation time %s',
    async (createdAt) => {
      const h = setup(liveBot());
      await h.start('bot-1');
      // The stored copy is JSON, which has no NaN or infinity: hand the raw record to the controller.
      h.storage.listOrders.mockResolvedValue([{ ...sentOrder(), createdAt }]);
      await controller.tick();
      expect(h.live.reconcile).toHaveBeenCalledOnce();
      expect(h.bot().status).toBe('running');
    }
  );

  it('waits for an exact-goal order without reconciling it', async () => {
    const h = setup(liveBot(), { ...liveBot('goal'), goalExecution: {} } as BotDefinition);
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder('goal'));
    await controller.tick();
    expect(h.live.reconcile).not.toHaveBeenCalled();
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(h.bot().status).toBe('running');
  });

  it('holds back the live bot of a wallet but not its paper bot', async () => {
    const h = setup({ ...liveBot('paper'), mode: 'paper' }, liveBot());
    await h.start('paper', 'bot-1');
    h.ledger.orders.push(sentOrder());
    await controller.tick();
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(h.market.mock.calls.map(([, bot]) => bot.id)).toEqual(['paper']);
  });

  it('reconciles the other owners of its wallet at Start, but no foreign wallet and no exact goal', async () => {
    const goal = { ...liveBot('goal'), goalExecution: {} } as BotDefinition;
    const h = setup(liveBot(), liveBot('owner', SAME_ACCOUNT), liveBot('stranger', OTHER_ACCOUNT), goal);
    h.ledger.orders.push(sentOrder('owner', SAME_ACCOUNT), sentOrder('stranger', OTHER_ACCOUNT), sentOrder('goal'), {
      ...sentOrder('owner', SAME_ACCOUNT, 'other-network'),
      network: 'other-genesis',
    });
    h.live.reconcile.mockImplementation(async (bot) => {
      if (bot.id === 'owner') throw new Error('bots.errors.receipt');
    });
    await controller.startBot('bot-1');
    expect(h.live.reconcile.mock.calls.map(([bot]) => bot.id)).toEqual(['bot-1', 'owner']);
    // The ledger decides whether the start is allowed; this fixture has no such rule.
    expect(h.live.authorize).toHaveBeenCalledOnce();
    // The rejected order is reported for its owner, which was never started and keeps its status.
    expect(h.bot('owner')).toMatchObject({
      status: 'idle',
      activity: [{ kind: 'error', message: 'bots.errors.receipt' }],
    });
    expect(h.bot()).toMatchObject({ status: 'running', activity: [] });
    expect(controller.error.value).toBe('bots.errors.receipt');
  });

  it('counts the block cooldown from a fill that is confirmed late', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    const next = (block: number, ms = 60_000) => {
      h.advance(ms);
      return controller.tick(block);
    };
    h.live.execute.mockImplementationOnce(async () => {
      h.ledger.orders.push(sentOrder('bot-1', ACCOUNT, 'first'));
      h.settle('first', 'confirmed');
    });
    await controller.tick(100);
    h.live.execute.mockImplementationOnce(async () => void h.ledger.orders.push(sentOrder()));
    await next(110);
    expect(h.live.execute).toHaveBeenCalledTimes(2);
    h.live.reconcile.mockImplementationOnce(async () => h.settle('order-bot-1', 'confirmed'));
    await next(120);
    // One block later the ten-block interval has not passed since this fill, only since the first one.
    await next(121, 6_000);
    await next(130, 54_000);
    expect(h.live.execute).toHaveBeenCalledTimes(2);
    await next(131, 6_000);
    expect(h.live.execute).toHaveBeenCalledTimes(3);
  });

  // The pause was safe before this feature too. Kept because the new note is one more write after `execute`.
  it('guard against over-reach: the waiting note does not write over a pause that arrives while sending', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.live.execute.mockImplementationOnce(async () => {
      h.ledger.orders.push(sentOrder());
      await controller.pauseBot('bot-1');
    });
    await controller.tick();
    expect(h.bot().status).toBe('paused');
    expect(messages(h.bot())[0]).toBe('bots.events.paused');
    expect(messages(h.bot())).not.toContain(PENDING_EVENT);
  });

  it('ends its session when another tab stopped the run while the order was sent', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.live.execute.mockImplementationOnce(async () => {
      h.ledger.orders.push(sentOrder());
      h.bot().status = 'attention';
    });
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(messages(h.bot())).not.toContain(PENDING_EVENT);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
  });
});

/** This suite's storage has no `flagBot`, so these cases also cover the flag by a read and a save. */
describe('a check that rejects an order that was already sent', () => {
  const REASON = 'bots.errors.receipt';
  const errors = (bot: BotDefinition) => bot.activity.filter((item) => item.kind === 'error').map((e) => e.message);
  /** Run `during` in the next check, which then rejects the order. */
  const reject = (h: ReturnType<typeof setup>, during: () => unknown = () => undefined) =>
    h.live.reconcile.mockImplementationOnce(async () => {
      await during();
      throw new Error(REASON);
    });

  describe.each([
    ['its owner', ['bot-1', 'bot-2']],
    ['another bot of the wallet', ['bot-2', 'bot-1']],
  ])('made by %s', (_name, order) => {
    it.each([
      ['on an awake page', async () => undefined],
      ['with a sleep during the check', async (h: ReturnType<typeof setup>) => h.advance(60_001)],
      [
        'with a sleep during the read after the check',
        async (h: ReturnType<typeof setup>) => {
          const read = h.storage.listOrders.getMockImplementation()!;
          h.storage.listOrders.mockImplementation(async (id) => {
            if (!id) {
              h.advance(60_001);
              h.storage.listOrders.mockImplementation(read);
            }
            return read(id);
          });
        },
      ],
      [
        'when the timer ended the run first',
        async (h: ReturnType<typeof setup>) => {
          h.advance(60_001);
          await controller.tick();
          await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
        },
      ],
      [
        'when the tab went offline first',
        async (h: ReturnType<typeof setup>) => {
          window.dispatchEvent(new Event('offline'));
          await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
        },
      ],
    ])('flags the owner with the reason, once: %s', async (_case, during) => {
      const h = setup(liveBot(), liveBot('bot-2'));
      await controller.initialize();
      await h.start(...order);
      h.ledger.orders.push(sentOrder());
      reject(h, () => during(h));
      await controller.tick();
      expect(h.bot().status).toBe('attention');
      expect(errors(h.bot())).toEqual([REASON]);
      expect(h.bot().activity[0].message).toBe(REASON);
      expect(h.live.stop).toHaveBeenCalledWith('bot-1');
      expect(controller.sessionActiveIds.value).not.toContain('bot-1');
      expect(controller.error.value).toBe(REASON);
      // The other bot is not to blame, and the order still holds back the wallet.
      expect(errors(h.bot('bot-2'))).toEqual([]);
      expect(h.live.execute).not.toHaveBeenCalled();
      expect(h.ledger.orders).toEqual([sentOrder()]);
    });
  });

  it('flags a run that an automatic start was about to continue, and does not try it again', async () => {
    const h = setup({ ...liveBot(), status: 'running', sessionExpiresAt: START + 3_600_000 });
    h.deps.isExternal = () => true;
    await controller.initialize();
    h.ledger.orders.push(sentOrder());
    h.live.reconcile.mockRejectedValue(new Error(REASON));
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.bot()).toMatchObject({ status: 'attention', activity: [{ kind: 'error', message: REASON }] });
    h.advance(PENDING_RECONCILE_MS);
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.live.authorize).not.toHaveBeenCalled();
  });

  it.each([
    ['a pause by the user', async () => controller.pauseBot('bot-1'), 'paused', 'bots.events.paused'],
    ['a stop in another tab', undefined, 'stopped', undefined],
  ])('keeps %s and logs the reason once', async (_name, decide, status, marker) => {
    const h = setup(liveBot(), liveBot('bot-2'));
    await h.start('bot-1', 'bot-2');
    h.ledger.orders.push(sentOrder());
    reject(h, async () => (decide ? decide() : void (h.bot().status = 'stopped')));
    await controller.tick();
    // The second bot makes the next check, which rejects the order again.
    h.advance(PENDING_RECONCILE_MS);
    reject(h);
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledTimes(2);
    expect(h.bot().status).toBe(status);
    expect(errors(h.bot())).toEqual([REASON]);
    expect(h.bot().activity.find((item) => item.kind === 'status')?.message).toBe(marker);
    expect(controller.sessionActiveIds.value).toEqual(['bot-2']);
    expect(h.ledger.orders).toEqual([sentOrder()]);
  });

  it('flags nothing when the order was settled during the check that rejected it', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder());
    reject(h, () => h.settle('order-bot-1', 'failed'));
    await controller.tick();
    await controller.tick();
    expect(h.bot().status).toBe('running');
    expect(errors(h.bot())).toEqual([]);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(controller.error.value).toBe('');
  });

  it('names the oldest order that is still open, and flags nothing once that order is settled', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push(
      { ...sentOrder('bot-1', ACCOUNT, 'newer'), createdAt: START + 5 },
      sentOrder('bot-1', ACCOUNT, 'older'),
      { ...sentOrder('bot-1', ACCOUNT, 'settled'), createdAt: START - 5 }
    );
    const flagBot = vi.fn(async () => 'unchanged');
    Object.assign(h.storage, { flagBot });
    reject(h, () => h.settle('settled', 'failed'));
    await controller.tick();
    expect(flagBot.mock.calls).toEqual([['bot-1', REASON, { pendingOrderId: 'older' }]]);
    // The ledger found nothing to flag. Then the session stands, and the rejection is not kept for later.
    await controller.tick();
    expect(flagBot).toHaveBeenCalledOnce();
    expect(h.bot().status).toBe('running');
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(controller.error.value).toBe('');
  });

  /** Two running bots, the first of which makes the check, and writes of the owner's record that can fail. */
  async function unstored(...order: string[]) {
    const h = setup(liveBot(), liveBot('bot-2'));
    await h.start(...order);
    h.ledger.orders.push(sentOrder());
    let writes = 0;
    const save = h.storage.saveBot.getMockImplementation()!;
    h.storage.saveBot.mockImplementation(async (bot) => {
      if (bot.id === 'bot-1' && writes-- > 0) throw new Error('db failed');
      await save(bot);
    });
    return { h, failWrites: (count: number) => void (writes = count) };
  }

  it.each([
    // The owner's turn follows in the same tick, and its first read of the account's orders is the third.
    ["another bot's check, on an awake page", ['bot-2', 'bot-1'], 3, 'attention', async () => undefined],
    ['its own check, on an awake page', ['bot-1', 'bot-2'], 2, 'attention', async () => undefined],
    [
      'its own check, with a sleep that nothing noticed before',
      ['bot-1', 'bot-2'],
      2,
      'attention',
      async (h: ReturnType<typeof setup>) => h.advance(60_001),
    ],
    [
      'its own check, with a run that the user paused meanwhile',
      ['bot-1', 'bot-2'],
      2,
      'paused',
      async () => controller.pauseBot('bot-1'),
    ],
  ])(
    'tells the owner in its turn when its flag could not be stored at first: %s',
    async (_name, order, at, status, during) => {
      const { h, failWrites } = await unstored(...order);
      reject(h, () => failWrites(1));
      const read = h.storage.listOrders.getMockImplementation()!;
      let scans = 0;
      h.storage.listOrders.mockImplementation(async (id) => {
        if (!id && ++scans === at) await during(h);
        return read(id);
      });
      await controller.tick();
      expect(scans).toBeGreaterThanOrEqual(at);
      expect(h.bot().status).toBe(status);
      expect(errors(h.bot())).toEqual([REASON]);
      expect(controller.sessionActiveIds.value).not.toContain('bot-1');
      expect(controller.error.value).toBe(REASON);
      expect(h.ledger.orders).toEqual([sentOrder()]);
    }
  );

  it('drops a kept rejection when the order was settled before the turn of its owner', async () => {
    const { h, failWrites } = await unstored('bot-2', 'bot-1');
    reject(h, () => failWrites(1));
    const read = h.storage.listOrders.getMockImplementation()!;
    h.ledger.orders.push(sentOrder('bot-2'));
    let scans = 0;
    h.storage.listOrders.mockImplementation(async (id) => {
      if (!id && ++scans === 3) h.settle('order-bot-1', 'failed');
      return read(id);
    });
    await controller.tick();
    expect(scans).toBe(3);
    expect(h.bot().status).toBe('running');
    expect(errors(h.bot())).toEqual([]);
    expect(controller.sessionActiveIds.value).toEqual(['bot-2', 'bot-1']);
  });

  it('ends only the session of the owner when its reason can never be stored, and shows it', async () => {
    const { h, failWrites } = await unstored('bot-2', 'bot-1');
    reject(h, () => failWrites(Infinity));
    await controller.tick();
    expect(controller.sessionActiveIds.value).toEqual(['bot-2']);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
    expect(controller.error.value).toBe(REASON);
    expect(h.bot()).toMatchObject({ status: 'running', activity: [] });
    expect(h.ledger.orders).toEqual([sentOrder()]);
  });

  it.each([
    [60_001, 'paused', ['bots.events.sessionPaused'], ''],
    [60_000, 'attention', ['bots.errors.pending'], 'bots.errors.pending'],
  ])(
    'does not count the age limit as a rejection: crossed in %s ms the bot ends %s',
    async (silence, status, log, shown) => {
      const h = setup(liveBot());
      await h.start('bot-1');
      const order = { ...sentOrder(), createdAt: START - PENDING_ATTENTION_MS + 30_000 };
      h.ledger.orders.push(order);
      h.live.reconcile.mockImplementationOnce(async () => h.advance(silence));
      await controller.tick();
      await vi.waitFor(() => expect(h.bot().status).toBe(status));
      expect(messages(h.bot())).toEqual(log);
      expect(controller.error.value).toBe(shown);
      expect(controller.sessionActiveIds.value).toEqual([]);
      expect(h.ledger.orders).toEqual([order]);
    }
  );
});

describe('a run that the scheduler ends itself and cannot store', () => {
  const failNextSave = (h: ReturnType<typeof setup>) =>
    h.storage.saveBot.mockRejectedValueOnce(new Error('bots.errors.storage'));
  const ends = [
    ['its time is over', (h: ReturnType<typeof setup>) => void (h.bot().sessionExpiresAt = h.deps.now())],
    ['its wallet is gone', (h: ReturnType<typeof setup>) => void (h.deps.agent.status().wallet.connected = false)],
  ] as const;
  const reported = (h: ReturnType<typeof setup>) => {
    expect(h.bot().status).toBe('attention');
    expect(h.bot().activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.storage' });
    expect(controller.error.value).toBe('bots.errors.storage');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
  };

  it.each(ends)('is reported when %s and two saves fail, without any sleep', async (_name, end) => {
    const h = setup(liveBot());
    await h.start('bot-1');
    end(h);
    failNextSave(h);
    failNextSave(h);
    await controller.tick();
    reported(h);
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it.each(ends)('is stored by the second save when %s and one save fails', async (_name, end) => {
    const h = setup(liveBot());
    await h.start('bot-1');
    end(h);
    failNextSave(h);
    await controller.tick();
    expect(h.storage.saveBot).toHaveBeenCalledTimes(2);
    expect(h.bot().status).toBe('paused');
    expect(messages(h.bot())).toEqual(['bots.events.sessionPaused']);
    expect(controller.error.value).toBe('');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
  });

  it.each(['paused', 'stopped'] as const)(
    'keeps what another tab stored as %s between the two saves',
    async (status) => {
      const h = setup(liveBot());
      await h.start('bot-1');
      h.bot().sessionExpiresAt = h.deps.now();
      h.storage.saveBot.mockImplementationOnce(async () => {
        h.bot().status = status;
        throw new Error('bots.errors.storage');
      });
      await controller.tick();
      expect(h.storage.saveBot).toHaveBeenCalledOnce();
      expect(h.bot()).toMatchObject({ status, activity: [] });
      expect(controller.error.value).toBe('');
    }
  );

  /** The final sale of a stressed exit. `stored` is the status that the settlement left in the ledger. */
  async function finalSale(stored: BotDefinition['status']) {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.live.execute.mockImplementationOnce(async () => {
      Object.assign(h.bot().portfolio, { stressedExit: true, trades: 1 });
      h.bot().portfolio.holdings.out = '0';
      h.bot().status = stored;
      failNextSave(h);
    });
    await controller.tick();
    return h;
  }

  it('is reported when a stressed exit completes, without any sleep', async () => {
    const h = await finalSale('running');
    reported(h);
    expect(h.bot().portfolio.trades).toBe(1);
  });

  it('only shows the failure when the ledger already holds the end of the run', async () => {
    const h = await finalSale('stopped');
    expect(h.bot()).toMatchObject({ status: 'stopped', portfolio: { trades: 1 } });
    expect(h.bot().activity.some((item) => item.kind === 'error')).toBe(false);
    expect(controller.error.value).toBe('bots.errors.storage');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('does not carry the end of one run over to a later run of the bot', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.bot().sessionExpiresAt = h.deps.now();
    failNextSave(h);
    failNextSave(h);
    await controller.tick();
    reported(h);
    await controller.startBot('bot-1');
    h.bot().activity = [];
    // This time the user ends the run, and the failure that follows belongs to that decision.
    h.live.execute.mockImplementationOnce(async () => {
      await controller.pauseBot('bot-1');
      throw new Error('bots.errors.network');
    });
    h.advance(60_000);
    await controller.tick();
    expect(messages(h.bot())).toEqual(['bots.events.paused', 'bots.events.scheduled']);
    expect(h.bot().status).toBe('paused');
    expect(controller.error.value).toBe('');
  });
});

/**
 * The cases above call `tick` by hand, which hides the app's own clockwork. Here the controller runs as it does in
 * the page: the one-second timer of `initialize`, a block subscription, and an order whose sending does not return.
 */
describe('a live bot whose order stays open for more than a minute', () => {
  afterEach(() => vi.useRealTimers());

  /** Start `bot-1` on the app's timer, by default with a block subscription, and send an order that stays open. */
  async function sending(h: ReturnType<typeof setup>, subscribed = true) {
    vi.useFakeTimers();
    /** One callback for each subscription the controller made. The tests deliver through the first. */
    const subscriptions: ((height?: number) => void)[] = [];
    if (subscribed)
      Object.assign(h.deps, {
        subscribeBlocks: vi.fn(async (callback: (height?: number) => void) => {
          subscriptions.push(callback);
          return vi.fn();
        }),
      });
    // `initialize` selects the bot and loads its chart, which the cases above never do.
    h.deps.history.mockResolvedValue({ candles: [], denominationVerified: true });
    await controller.initialize();
    await h.start('bot-1');
    let height = 100;
    let finish!: () => void;
    h.live.execute.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            h.ledger.orders.push(sentOrder());
            resolve();
          };
        })
    );
    const app = {
      /** The clock and the one-second timer move together, as they do while the computer is awake. */
      awake: async (ms: number) => {
        for (let passed = 0; passed < ms; passed += 1_000) {
          h.advance(1_000);
          await vi.advanceTimersByTimeAsync(1_000);
        }
      },
      subscriptions,
      /** A finalized block arrives: a new one, or the last one once more. */
      block: async (newer = true) => {
        subscriptions[0](newer ? ++height : height);
        await vi.advanceTimersByTimeAsync(0);
      },
      /** The executor gives up waiting for the block and leaves the order as sent. */
      finish: async () => {
        finish();
        await vi.advanceTimersByTimeAsync(0);
      },
    };
    // The first evaluation comes with a block. Without a subscription the timer itself ticks.
    await (subscribed ? app.block() : app.awake(1_000));
    expect(h.live.execute).toHaveBeenCalledOnce();
    return app;
  }

  it('keeps running while blocks arrive, then checks the order', async () => {
    const h = setup(liveBot());
    const app = await sending(h);
    // The executor waits up to 90 seconds for a final block. A block arrives every six seconds meanwhile.
    for (let waited = 0; waited < 90_000; waited += 6_000) {
      await app.awake(6_000);
      await app.block();
    }
    expect(h.live.stop).not.toHaveBeenCalled();
    await app.finish();
    await app.awake(1_000);
    expect(h.bot().status).toBe('running');
    expect(messages(h.bot())).not.toContain('bots.events.sessionPaused');
    expect(messages(h.bot())).toContain(PENDING_EVENT);
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(controller.error.value).toBe('');
    // The block that waited behind the long tick is worked on, and the bot looks for its order.
    expect(h.live.reconcile).toHaveBeenCalledWith(expect.objectContaining({ id: 'bot-1' }));
    expect(h.live.execute).toHaveBeenCalledOnce();
  });

  it('keeps running without a block subscription, where the timer itself ticks every second', async () => {
    const h = setup(liveBot());
    const app = await sending(h, false);
    await app.awake(90_000);
    expect(h.live.stop).not.toHaveBeenCalled();
    await app.finish();
    await app.awake(1_000);
    expect(h.bot().status).toBe('running');
    expect(messages(h.bot())).not.toContain('bots.events.sessionPaused');
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });

  it.each([
    ['a block', async (app: Awaited<ReturnType<typeof sending>>) => app.block()],
    ['the timer', async (_app: Awaited<ReturnType<typeof sending>>) => void (await vi.advanceTimersByTimeAsync(1_000))],
  ])('still pauses after a sleep of more than a minute when %s comes first', async (_name, wake) => {
    const h = setup(liveBot());
    const app = await sending(h);
    await app.awake(6_000);
    await app.block();
    // Asleep: the clock moves on, and neither the timer nor the subscription runs.
    h.advance(60_001);
    expect(h.live.stop).not.toHaveBeenCalled();
    await wake(app);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot().status).toBe('paused');
    expect(messages(h.bot())[0]).toBe('bots.events.sessionPaused');
  });

  it('does not take a wait of exactly one minute for a sleep', async () => {
    const h = setup(liveBot());
    const app = await sending(h);
    h.advance(60_000);
    await app.block();
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });

  it('does not take a block that is not newer for a sign of life', async () => {
    const h = setup(liveBot());
    const app = await sending(h);
    for (let waited = 0; waited < 60_000; waited += 6_000) {
      await app.awake(6_000);
      await app.block(false);
    }
    expect(h.live.stop).not.toHaveBeenCalled();
    await app.awake(1_000);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
    expect(h.bot().status).toBe('paused');
  });

  it('does not take a block of an earlier connection for a sign of life', async () => {
    const h = setup(liveBot());
    const app = await sending(h);
    // The wallet moves to another node, and the first subscription keeps delivering new blocks.
    Object.assign(h.deps.agent.status().node, { endpoint: 'wss://other.invalid' });
    for (let waited = 0; waited < 60_000; waited += 6_000) {
      await app.awake(6_000);
      await app.block();
    }
    expect(app.subscriptions).toHaveLength(2);
    expect(h.live.stop).not.toHaveBeenCalled();
    // The timer ticked once itself, one second in, while it bound the new subscription.
    await app.awake(2_000);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
    expect(h.bot().status).toBe('paused');
  });

  it('pauses when no block arrives for more than a minute', async () => {
    const h = setup(liveBot());
    const app = await sending(h);
    await app.awake(60_000);
    expect(h.live.stop).not.toHaveBeenCalled();
    await app.awake(1_000);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
    expect(h.bot().status).toBe('paused');
  });
});

describe('a computer that sleeps in the middle of a tick', () => {
  afterEach(() => vi.useRealTimers());
  /**
   * The next price read answers only after `during` has run, which moves the clock. It stands for any read of the
   * bot's turn that still answers after a sleep, such as its history. The app's own price read gives up after 5 s.
   */
  const slowRead = (h: ReturnType<typeof setup>, during: () => unknown) =>
    h.market.mockImplementationOnce(async () => {
      await during();
      return { timestamp: h.deps.now(), close: '2' };
    });

  /** A paper copy of the bot. The controller fills its orders itself. */
  const paperBot = (id: string): BotDefinition => ({ ...liveBot(id), mode: 'paper' });
  /** The actions that were handed to the executor. */
  const handedOver = (h: ReturnType<typeof setup>) =>
    (h.live.execute.mock.calls as unknown[][]).map((call) => (call[1] as { action: string }).action);
  const statuses = (h: ReturnType<typeof setup>, ...ids: string[]) => ids.map((id) => h.bot(id).status);

  it('hands over no order, keeps the signal and pauses every bot of the tab', async () => {
    const h = setup(liveBot(), liveBot('bot-2'), paperBot('bot-3'));
    await h.start('bot-1', 'bot-2', 'bot-3');
    const before = clone(h.bot().state);
    // No timer runs in this test: the tick itself has to notice the sleep.
    slowRead(h, () => h.advance(60_001));
    await controller.tick();
    expect(h.live.execute).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(statuses(h, 'bot-1', 'bot-2', 'bot-3')).toEqual(['paused', 'paused', 'paused']));
    expect(messages(h.bot())).toEqual(['bots.events.sessionPaused']);
    // The bot that was being read has not used its signal, and the others were not read at all.
    expect(h.bot().state).toEqual(before);
    expect(h.market).toHaveBeenCalledOnce();
    expect(h.bot('bot-3').portfolio.trades).toBe(0);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe('');
  });

  it.each([
    ['buy', -1, ['1', '1', '1', '2', '3']],
    ['sell', 1, ['3', '3', '3', '2', '1']],
  ] as const)(
    'keeps a %s crossing for after Resume when the bot slept in its own read',
    async (side, signal, closes) => {
      const crossing = liveBot();
      Object.assign(crossing.strategy, { kind: 'sma', fastWindow: 2, slowWindow: 3 });
      crossing.state = { lastEvaluatedAt: 0, lastTradeAt: 0, previousSignal: signal };
      if (side === 'sell') crossing.portfolio.holdings.out = '500';
      const h = setup(crossing);
      h.deps.history.mockImplementation(async () => ({
        candles: closes.map((close, i) => ({ timestamp: h.deps.now() - (4 - i) * 1_000, close })),
        denominationVerified: true,
      }));
      await h.start('bot-1');
      slowRead(h, () => h.advance(60_001));
      await controller.tick();
      await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
      expect(h.bot().state.previousSignal).toBe(signal);
      expect(h.live.execute).not.toHaveBeenCalled();

      await controller.startBot('bot-1', { continueRun: true });
      h.advance(1_000);
      await controller.tick();
      expect(handedOver(h)).toEqual([side]);
    }
  );

  it('pauses a bot whose run ended during the sleep, as the timer does, and does not flag it', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    const before = clone(h.bot().state);
    slowRead(h, () => h.advance(h.bot().sessionExpiresAt - h.deps.now() + 1));
    await controller.tick();
    await vi.waitFor(() => expect(h.bot().status).toBe('paused'));
    expect(messages(h.bot())).toEqual(['bots.events.sessionPaused']);
    expect(h.bot().state).toEqual(before);
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(controller.error.value).toBe('');
  });

  it('hands over no order when the sleep falls between the evaluation and the hand-over', async () => {
    const h = setup(liveBot(), liveBot('bot-2'));
    await h.start('bot-1', 'bot-2');
    const save = h.storage.saveBot.getMockImplementation()!;
    // The evaluated record is saved just before the hand-over.
    h.storage.saveBot.mockImplementationOnce(async (bot) => {
      h.advance(60_001);
      await save(bot);
    });
    await controller.tick();
    expect(h.live.execute).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(statuses(h, 'bot-1', 'bot-2')).toEqual(['paused', 'paused']));
    expect(messages(h.bot())).toEqual(['bots.events.sessionPaused', 'bots.events.scheduled']);
    expect(controller.error.value).toBe('');
  });

  it.each([
    [60_000, 1],
    [60_001, 0],
  ])('goes on to the quote of a paper bot whose read took %s ms %s time(s)', async (read, quotes) => {
    const h = setup(paperBot('bot-1'));
    await h.start('bot-1');
    slowRead(h, () => h.advance(read));
    await controller.tick();
    // The stand-in refuses every quote, so the request itself shows whether the bot was evaluated.
    expect(h.deps.agent.planSwap).toHaveBeenCalledTimes(quotes);
    // Only the bot that slept is paused.
    await vi.waitFor(() => expect(h.bot().status === 'paused').toBe(quotes === 0));
  });

  it('refuses a start that was in flight across the sleep', async () => {
    const h = setup(liveBot(), liveBot('bot-2'));
    await h.start('bot-1');
    const authorize = h.live.authorize.getMockImplementation()!;
    let releaseStart!: () => void;
    let releaseRead!: () => void;
    h.live.authorize.mockImplementationOnce(async (bot) => {
      await new Promise<void>((resolve) => (releaseStart = resolve));
      await authorize(bot);
    });
    h.market.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (releaseRead = resolve));
      return { timestamp: h.deps.now(), close: '2' };
    });
    const ticking = controller.tick();
    await vi.waitFor(() => expect(releaseRead).toBeTypeOf('function'));
    const starting = controller.startBot('bot-2').then(
      () => 'started',
      (error: Error) => error.message
    );
    await vi.waitFor(() => expect(releaseStart).toBeTypeOf('function'));
    h.advance(600_000);
    releaseRead();
    await ticking;
    releaseStart();
    expect(await starting).toBe('bots.errors.session');
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('does not take a silence of exactly one minute for a sleep', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    slowRead(h, () => h.advance(60_000));
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(h.bot().status).toBe('running');
  });

  it('does not take a long read for a sleep while the page keeps ticking', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    slowRead(h, async () => {
      for (let second = 0; second < 90; second++) {
        h.advance(1_000);
        await controller.tick();
      }
    });
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect(h.bot().status).toBe('running');
  });

  it('does not count the hand-over itself as a sign of life', async () => {
    vi.useFakeTimers();
    const h = setup(liveBot());
    let deliver!: (height?: number) => void;
    Object.assign(h.deps, {
      subscribeBlocks: vi.fn(async (callback: (height?: number) => void) => {
        deliver = callback;
        return vi.fn();
      }),
    });
    h.deps.history.mockResolvedValue({ candles: [], denominationVerified: true });
    await controller.initialize();
    await h.start('bot-1');
    const awake = async (ms: number) => {
      for (let passed = 0; passed < ms; passed += 1_000) {
        h.advance(1_000);
        await vi.advanceTimersByTimeAsync(1_000);
      }
    };
    let answer!: () => void;
    h.market.mockImplementation(async () => {
      await new Promise<void>((resolve) => (answer = resolve));
      return { timestamp: h.deps.now(), close: '2' };
    });
    h.live.execute.mockImplementationOnce(() => new Promise<void>(() => undefined));
    deliver(101);
    await vi.advanceTimersByTimeAsync(0);
    // The price read takes 50 seconds, and the order is handed over then. No block arrives.
    await awake(50_000);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.live.execute).toHaveBeenCalledOnce();
    await awake(10_000);
    expect(h.live.stop).not.toHaveBeenCalled();
    // 61 seconds after the block, which was the last sign of life.
    await awake(1_000);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
  });

  it.each([
    ['still hides nothing 61 seconds after the last sign of life', 6_000, false, 0],
    ['goes on after exactly 60 seconds', 5_000, false, 1],
    ['goes on when a tick in between recorded that the page is awake', 6_000, true, 1],
  ])('a start 55 seconds into a silence is no sign of life: the order %s', async (_name, rest, awake, orders) => {
    const h = setup(liveBot(), paperBot('paper'));
    await h.start('bot-1');
    slowRead(h, async () => {
      h.advance(55_000);
      await controller.startBot('paper');
      if (awake) await controller.tick();
      h.advance(rest);
    });
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledTimes(orders);
    await vi.waitFor(() => expect(statuses(h, 'bot-1')).toEqual([orders ? 'running' : 'paused']));
    if (!orders) expect(controller.sessionActiveIds.value).toEqual([]);
  });
});

describe('the warning that the scheduler makes no progress', () => {
  afterEach(() => vi.useRealTimers());
  type Harness = ReturnType<typeof setup>;
  const hold = () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    return { held, release };
  };
  /** The page as it runs: timer, clock and, if wanted, a block every six seconds, which shows that it is awake. */
  async function page(h: Harness, blocks: boolean) {
    vi.useFakeTimers();
    let deliver: ((height?: number) => void) | undefined;
    if (blocks)
      Object.assign(h.deps, {
        subscribeBlocks: vi.fn(async (callback: (height?: number) => void) => {
          deliver = callback;
          return vi.fn();
        }),
      });
    h.deps.history.mockResolvedValue({ candles: [], denominationVerified: true });
    await controller.initialize();
    let height = 100;
    let sinceBlock = 0;
    return {
      block: async () => {
        deliver?.(++height);
        await vi.advanceTimersByTimeAsync(0);
      },
      awake: async (ms: number) => {
        for (let passed = 0; passed < ms; passed += 1_000) {
          h.advance(1_000);
          if (deliver && (sinceBlock += 1_000) >= 6_000) {
            sinceBlock = 0;
            deliver(++height);
          }
          await vi.advanceTimersByTimeAsync(1_000);
        }
      },
      flush: () => vi.advanceTimersByTimeAsync(0),
    };
  }

  describe.each([
    ['with a block subscription', true],
    ['without one', false],
  ])('%s', (_name, blocks) => {
    it.each(['a wallet prompt', 'a history read', 'a check of an order'])(
      'appears after three minutes behind %s, only warns, and ends when that step returns',
      async (step) => {
        const bot = liveBot();
        if (step === 'a history read') Object.assign(bot.strategy, { kind: 'sma', fastWindow: 2, slowWindow: 3 });
        const h = setup(bot);
        // The chart's own request fails. Otherwise the turn would find that history in the cache and read nothing.
        h.deps.history.mockRejectedValueOnce(new Error('bots.errors.network'));
        const app = await page(h, blocks);
        await h.start('bot-1');
        h.deps.history.mockClear();
        const { held, release } = hold();
        if (step === 'a wallet prompt') h.live.execute.mockImplementationOnce(() => held);
        if (step === 'a check of an order') {
          h.ledger.orders.push(sentOrder());
          h.live.reconcile.mockImplementationOnce(() => held);
        }
        if (step === 'a history read')
          h.deps.history.mockImplementationOnce(async () => {
            await held;
            return { candles: [], denominationVerified: true };
          });
        const calls = () =>
          [h.live.execute, h.live.reconcile, h.deps.history].map((mock) => mock.mock.calls.length).join();
        // The first turn. Without a subscription the timer ticks one second later.
        await (blocks ? app.block() : app.awake(1_000));
        const before = calls();
        expect(before).not.toBe('0,0,0');
        await app.awake(NO_PROGRESS_MS - 1_000);
        // One millisecond short of three minutes: the timer looks once more.
        h.advance(999);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(controller.noProgress.value).toBe(false);
        h.advance(1);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(controller.noProgress.value).toBe(true);
        await app.awake(60_000);
        expect(controller.noProgress.value).toBe(true);
        // Nothing was ended, repeated or released, and the page's error is left alone.
        expect(calls()).toBe(before);
        expect(h.live.stop).not.toHaveBeenCalled();
        expect(h.storage.saveBot.mock.calls.every(([saved]) => saved.status === 'running')).toBe(true);
        expect(h.ledger.orders).toEqual(step === 'a check of an order' ? [sentOrder()] : []);
        expect(controller.error.value).toBe('');
        expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
        release();
        await app.flush();
        expect(controller.noProgress.value).toBe(false);
      }
    );
  });

  it('does not appear while the executor reports its steps', async () => {
    const h = setup(liveBot());
    const app = await page(h, true);
    await h.start('bot-1');
    const { held, release } = hold();
    let progress: (() => void) | undefined;
    h.live.execute.mockImplementationOnce((async (_bot: unknown, _order: unknown, watch: { progress(): void }) => {
      progress = watch.progress;
      await held;
    }) as never);
    await app.block();
    await app.awake(NO_PROGRESS_MS - 1_000);
    progress!();
    await app.awake(NO_PROGRESS_MS - 1_000);
    expect(controller.noProgress.value).toBe(false);
    await app.awake(1_000);
    expect(controller.noProgress.value).toBe(true);
    // A step of the executor ends the warning at once, without waiting for the timer.
    progress!();
    expect(controller.noProgress.value).toBe(false);
    release();
    await app.flush();
  });

  it('does not appear during several slow turns that take more than three minutes together', async () => {
    const h = setup(liveBot(), liveBot('bot-2'), liveBot('bot-3'));
    const app = await page(h, true);
    await h.start('bot-1', 'bot-2', 'bot-3');
    let release = () => undefined as void;
    h.live.execute.mockImplementation(() => new Promise<void>((resolve) => (release = resolve)));
    const seen: boolean[] = [];
    await app.block();
    for (let turn = 1; turn <= 3; turn++) {
      expect(h.live.execute).toHaveBeenCalledTimes(turn);
      for (let second = 0; second < 100; second++) {
        await app.awake(1_000);
        seen.push(controller.noProgress.value);
      }
      if (turn === 3) h.live.execute.mockResolvedValue(undefined);
      release();
      await app.flush();
    }
    expect(seen).toHaveLength(300);
    expect(seen).not.toContain(true);
  });

  describe('counts from the last finished step, so two steps of 100 seconds give no warning', () => {
    type Mock = { getMockImplementation(): unknown; mockImplementationOnce(run: never): unknown };
    /** Each held call waits here until the test lets it go on. */
    const waiting: (() => void)[] = [];
    /** The next call of this mock takes as long as the test wants, and then does what it always does. */
    const slow = (mock: Mock) => {
      const run = mock.getMockImplementation() as (...args: unknown[]) => unknown;
      mock.mockImplementationOnce((async (...args: unknown[]) => {
        await new Promise<void>((resolve) => waiting.push(resolve));
        return run(...args);
      }) as never);
    };
    it.each([
      [
        'a quote that is refused, then the price of the next bot',
        (h: Harness) => {
          slow(h.deps.agent.planSwap);
          // The first price is read at once.
          h.market.mockImplementationOnce(h.market.getMockImplementation()!);
          slow(h.market);
        },
        ['paper', 'bot-1'],
      ],
      [
        'the save of the signal, then the executor',
        (h: Harness) => {
          slow(h.storage.saveBot);
          slow(h.live.execute);
        },
        ['bot-1'],
      ],
      [
        'the executor, then the read of its orders',
        (h: Harness) => {
          const execute = h.live.execute.getMockImplementation()!;
          h.live.execute.mockImplementationOnce(async (bot) => {
            await new Promise<void>((resolve) => waiting.push(resolve));
            slow(h.storage.listOrders);
            return execute(bot);
          });
        },
        ['bot-1'],
      ],
      [
        'the last save of the turn, then the read of the page',
        (h: Harness) => {
          h.live.execute.mockImplementationOnce(async () => {
            const save = h.storage.saveBot.getMockImplementation()!;
            h.storage.saveBot.mockImplementationOnce(async (bot) => {
              await new Promise<void>((resolve) => waiting.push(resolve));
              await save(bot);
              slow(h.storage.listBots);
            });
          });
        },
        ['bot-1'],
      ],
      [
        'the checks of two owners',
        (h: Harness) => {
          h.ledger.orders.push(sentOrder(), sentOrder('paper'));
          slow(h.live.reconcile);
          slow(h.live.reconcile);
        },
        ['bot-1'],
      ],
    ])('%s', async (_name, prepare, ids) => {
      waiting.length = 0;
      const h = setup(liveBot(), { ...liveBot('paper'), mode: 'paper' });
      const app = await page(h, true);
      await h.start(...ids);
      prepare(h);
      await app.block();
      const seen: boolean[] = [];
      for (let step = 0; step < 2; step++) {
        expect(waiting).toHaveLength(1);
        for (let second = 0; second < 100; second++) {
          await app.awake(1_000);
          seen.push(controller.noProgress.value);
        }
        waiting.shift()!();
        await app.flush();
      }
      expect(seen).toHaveLength(200);
      expect(seen).not.toContain(true);
    });

    it.each([
      ['the price, then the history', 'sma', (h: Harness) => (slow(h.market), slow(h.deps.history))],
      [
        'the history, then the save of the signal',
        'sma',
        (h: Harness) => (slow(h.deps.history), slow(h.storage.saveBot)),
      ],
      ['the answer of the AI provider, then the save of the turn', 'ai', (h: Harness) => slow(h.storage.saveBot)],
    ] as const)('reads: %s', async (_name, kind, prepare) => {
      waiting.length = 0;
      const bot = liveBot();
      Object.assign(bot.strategy, { kind, fastWindow: 2, slowWindow: 3 });
      if (kind === 'sma') bot.state.previousSignal = -1;
      const h = setup(bot);
      const propose = vi.fn(async () => ({
        proposal: { action: 'hold', amount: '0', reason: 'No signal' },
        usage: { inputTokens: 0, outputTokens: 0, requests: 1 },
      }));
      Object.assign(h.deps, { ai: () => ({ propose, disconnect: vi.fn() }) });
      // As above: the turn has to read the history itself.
      h.deps.history.mockRejectedValueOnce(new Error('bots.errors.network'));
      const app = await page(h, true);
      h.deps.history.mockImplementation(async () => ({
        candles: ['1', '1', '1', '2', '3'].map((close, i) => ({ timestamp: h.deps.now() - (5 - i) * 1_000, close })),
        denominationVerified: true,
      }));
      if (kind === 'ai') await controller.connectProvider('bot-1', { apiKey: 'test-only', model: 'x', endpoint: '' });
      await h.start('bot-1');
      if (kind === 'ai') slow(propose);
      prepare(h);
      await app.block();
      const seen: boolean[] = [];
      for (let step = 0; step < 2; step++) {
        expect(waiting).toHaveLength(1);
        for (let second = 0; second < 100; second++) {
          await app.awake(1_000);
          seen.push(controller.noProgress.value);
        }
        waiting.shift()!();
        await app.flush();
      }
      expect(seen).not.toContain(true);
      expect(controller.error.value).toBe('');
    });
  });

  it('ends at once when the held step fails', async () => {
    const h = setup(liveBot());
    const app = await page(h, true);
    await h.start('bot-1');
    let fail!: (reason: Error) => void;
    h.live.execute.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    await app.block();
    await app.awake(NO_PROGRESS_MS);
    expect(controller.noProgress.value).toBe(true);
    // The save of the failure is the last thing this tick does. No later tick has begun.
    Object.assign(h.deps, { market: vi.fn(() => new Promise(() => undefined)) });
    fail(new Error('bots.errors.receipt'));
    await app.flush();
    expect(h.bot().status).toBe('attention');
    expect(controller.noProgress.value).toBe(false);
  });

  describe.each([
    ['with a block subscription', true],
    ['without one', false],
  ])('while a start waits for the wallet and no tick can run, %s', (_name, blocks) => {
    /** A bot that asks a provider every minute runs and has been asked once. Then the start of another one waits. */
    async function waiting(running = true) {
      const bot = liveBot();
      bot.strategy.kind = 'ai';
      const h = setup(bot, liveBot('bot-2'));
      const propose = vi.fn(async () => ({
        proposal: { action: 'hold', amount: '0', reason: 'No signal' },
        usage: { inputTokens: 0, outputTokens: 0, requests: 1 },
      }));
      Object.assign(h.deps, { ai: () => ({ propose, disconnect: vi.fn() }) });
      const app = await page(h, blocks);
      await controller.connectProvider('bot-1', { apiKey: 'test-only', model: 'x', endpoint: '' });
      if (running) await h.start('bot-1');
      await app.awake(6_000);
      expect(propose).toHaveBeenCalledTimes(running ? 1 : 0);
      const { held, release } = hold();
      const authorize = h.live.authorize.getMockImplementation()!;
      h.live.authorize.mockImplementationOnce(async (started) => {
        await held;
        await authorize(started);
      });
      const starting = controller.startBot('bot-2');
      const seen: boolean[] = [];
      const wait = async (ms: number) => {
        for (let passed = 0; passed < ms; passed += 1_000) {
          await app.awake(1_000);
          seen.push(controller.noProgress.value);
        }
      };
      return { h, propose, release, starting, seen, wait };
    }

    it('appears after three minutes, and ends when the ticks run again', async () => {
      const { propose, release, starting, seen, wait } = await waiting();
      await wait(NO_PROGRESS_MS);
      expect(seen).not.toContain(true);
      // The count began with the first tick that could not run.
      await wait(6_000);
      expect(controller.noProgress.value).toBe(true);
      await wait(60_000);
      expect(controller.noProgress.value).toBe(true);
      expect(controller.busy.value).toBe(true);
      expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
      expect(controller.error.value).toBe('');
      expect(propose).toHaveBeenCalledOnce();
      release();
      await starting;
      await wait(6_000);
      expect(controller.noProgress.value).toBe(false);
      expect(propose).toHaveBeenCalledTimes(2);
      await wait(48_000);
      expect(propose).toHaveBeenCalledTimes(2);
    });

    it('does not appear for a shorter start', async () => {
      const { propose, release, starting, seen, wait } = await waiting();
      await wait(NO_PROGRESS_MS - 10_000);
      release();
      await starting;
      await wait(NO_PROGRESS_MS);
      expect(seen).not.toContain(true);
      expect(propose.mock.calls.length).toBeGreaterThan(2);
    });

    it('does not appear for a start that the computer sleeps through', async () => {
      const { h, release, starting, seen, wait } = await waiting();
      await wait(NO_PROGRESS_MS - 10_000);
      h.advance(3_600_000);
      await wait(NO_PROGRESS_MS + 10_000);
      expect(seen).not.toContain(true);
      expect(controller.sessionActiveIds.value).toEqual([]);
      release();
      await starting.catch(() => undefined);
      await wait(10_000);
      expect(seen).not.toContain(true);
    });

    it('does not appear while no bot runs here, nor for that time once the bot runs', async () => {
      const { release, starting, seen, wait } = await waiting(false);
      await wait(NO_PROGRESS_MS + 60_000);
      release();
      await starting;
      expect(controller.sessionActiveIds.value).toEqual(['bot-2']);
      await wait(60_000);
      expect(seen).not.toContain(true);
    });

    it('is counted anew after the clock was set back, and ends when the last bot is paused', async () => {
      const { h, release, starting, seen, wait } = await waiting();
      await wait(NO_PROGRESS_MS - 10_000);
      h.advance(-30_000);
      await wait(NO_PROGRESS_MS - 1_000);
      expect(seen).not.toContain(true);
      await wait(2_000);
      expect(controller.noProgress.value).toBe(true);
      await controller.pauseBot('bot-1');
      expect(controller.noProgress.value).toBe(false);
      await wait(10_000);
      expect(controller.noProgress.value).toBe(false);
      release();
      await starting.catch(() => undefined);
    });
  });

  it('counts again after a sleep, and after a clock that went back', async () => {
    const h = setup(liveBot());
    const app = await page(h, true);
    await h.start('bot-1');
    const { held, release } = hold();
    h.live.execute.mockImplementationOnce(() => held);
    await app.block();
    await app.awake(170_000);
    // Asleep: no timer runs. A block comes first after it, and the bot is started again behind the held tick.
    h.advance(3_600_000);
    await app.block();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.noProgress.value).toBe(false);
    await controller.startBot('bot-1', { continueRun: true }).catch(() => controller.startBot('bot-1'));
    await app.awake(NO_PROGRESS_MS - 2_000);
    expect(controller.noProgress.value).toBe(false);
    h.advance(-30_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await app.awake(NO_PROGRESS_MS - 1_000);
    expect(controller.noProgress.value).toBe(false);
    await app.awake(1_000);
    expect(controller.noProgress.value).toBe(true);
    release();
    await app.flush();
  });

  it.each([
    ['the last session ends', async () => controller.pauseBot('bot-1')],
    ['the page closes', async () => controller.dispose()],
  ])('ends when %s, and does not come back', async (_name, end) => {
    const h = setup(liveBot());
    const app = await page(h, true);
    await h.start('bot-1');
    const { held, release } = hold();
    h.live.execute.mockImplementationOnce(() => held);
    await app.block();
    await app.awake(NO_PROGRESS_MS);
    expect(controller.noProgress.value).toBe(true);
    await end();
    expect(controller.noProgress.value).toBe(false);
    await app.awake(2_000);
    expect(controller.noProgress.value).toBe(false);
    release();
    await app.flush();
  });

  it('does not appear between ticks, however long nothing is due', async () => {
    const h = setup(liveBot());
    const app = await page(h, true);
    await h.start('bot-1');
    await app.awake(NO_PROGRESS_MS + 60_000);
    expect(controller.noProgress.value).toBe(false);
    expect(h.bot().status).toBe('running');
  });
});

describe('an order list that cannot be read', () => {
  /** Fail the reads of the whole order list in this order: `true` fails. Later ones answer. */
  function scans(h: ReturnType<typeof setup>, plan: boolean[], message = 'bots.errors.storage') {
    const read = h.storage.listOrders.getMockImplementation()!;
    h.storage.listOrders.mockImplementation(async (id) => {
      if (id === undefined && plan.shift()) throw new Error(message);
      return read(id);
    });
  }
  const running = (h: ReturnType<typeof setup>, id = 'bot-1') => {
    expect(h.bot(id)).toMatchObject({ status: 'running', activity: [] });
    expect(controller.sessionActiveIds.value).toContain(id);
    expect(controller.error.value).toBe('');
  };

  it('makes the bot wait for one tick, and nothing is evaluated, stored or shown', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    scans(h, [true]);
    await controller.tick();
    running(h);
    expect(h.storage.saveBot).not.toHaveBeenCalled();
    expect(h.live.reconcile).not.toHaveBeenCalled();
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(h.market).not.toHaveBeenCalled();
    expect(h.live.execute).not.toHaveBeenCalled();
    await controller.tick();
    expect(h.live.execute).toHaveBeenCalledOnce();
  });

  it.each([
    ['bots.errors.storage', 'bots.errors.storage'],
    ['transaction aborted', 'bots.errors.operation'],
  ])('is reported at the third failure in a row when the first is half a minute old: %s', async (message, shown) => {
    expect([ORDER_READ_ATTEMPTS, PENDING_RECONCILE_MS]).toEqual([3, 30_000]);
    const h = setup(liveBot());
    await h.start('bot-1');
    scans(h, [true, true, true], message);
    await controller.tick();
    h.advance(15_000);
    await controller.tick();
    running(h);
    h.advance(15_000);
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'attention', activity: [{ kind: 'error', message: shown }] });
    expect(controller.error.value).toBe(shown);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.live.stop).toHaveBeenCalledWith('bot-1');
    expect(h.live.execute).not.toHaveBeenCalled();
  });

  it('is not reported in the first half minute, however often it fails', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    scans(h, Array<boolean>(40).fill(true));
    for (let i = 0; i < 30; i++) {
      await controller.tick();
      h.advance(1_000);
    }
    h.advance(-1);
    await controller.tick();
    running(h);
    h.advance(1);
    await controller.tick();
    expect(h.bot().status).toBe('attention');
  });

  it('is not reported before the third failure, however long the first two are apart', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    scans(h, [true, true, true]);
    await controller.tick();
    h.advance(45_000);
    await controller.tick();
    running(h);
    h.advance(1);
    await controller.tick();
    expect(h.bot().status).toBe('attention');
  });

  it('counts only failures in a row: one answer starts the count and its time again', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    scans(h, [true, true, false, true, true, false]);
    for (let i = 0; i < 6; i++) {
      await controller.tick();
      expect(h.bot().status).toBe('running');
      expect(controller.error.value).toBe('');
      h.advance(20_000);
    }
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
  });

  it.each([
    ['at most a minute', UNREAD_GAP_MS, 'attention'],
    ['more than a minute', UNREAD_GAP_MS + 1, 'running'],
  ] as const)('counts a failure that is %s after the last one accordingly', async (_name, gap, status) => {
    expect(UNREAD_GAP_MS).toBe(60_000);
    const paper: BotDefinition = { ...liveBot('paper'), mode: 'paper' };
    const h = setup(liveBot(), paper);
    await h.start('bot-1', 'paper');
    h.bot('paper').state.lastEvaluatedAt = START;
    scans(h, [true, true, true]);
    await controller.tick();
    h.advance(30_000);
    // The second tick waits for another bot, with the page awake. No tick reads the order list meanwhile.
    h.bot('paper').state.lastEvaluatedAt = 0;
    const read = h.market.getMockImplementation()!;
    h.market.mockImplementationOnce(async (...args) => {
      for (let waited = 0; waited < gap; waited += 20_000) {
        h.advance(Math.min(20_000, gap - waited));
        await controller.tick();
      }
      return read(...args);
    });
    await controller.tick();
    expect(h.deps.now()).toBe(START + 30_000 + gap);
    expect(h.bot().status).toBe('running');
    await controller.tick();
    expect(h.bot().status).toBe(status);
    expect(h.storage.listOrders).toHaveBeenCalledTimes(3);
  });

  it('counts from the beginning when the clock was set back', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    scans(h, Array<boolean>(5).fill(true));
    await controller.tick();
    h.advance(15_000);
    await controller.tick();
    h.advance(-5_000);
    await controller.tick();
    h.advance(15_000);
    await controller.tick();
    h.advance(14_999);
    await controller.tick();
    running(h);
    scans(h, [true]);
    h.advance(1);
    await controller.tick();
    expect(h.bot().status).toBe('attention');
  });

  it('starts the count again also when a new start could read the list', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    scans(h, [true, true, true]);
    for (let i = 0; i < 3; i++) {
      if (i) h.advance(15_000);
      await controller.tick();
    }
    expect(h.bot().status).toBe('attention');
    // The user starts the bot again, and soon one read fails.
    await h.start('bot-1');
    h.bot().activity = [];
    scans(h, [true]);
    await controller.tick();
    running(h);
  });

  it('counts for the account, whichever of its bots reads and however its address is written', async () => {
    const h = setup(liveBot(), liveBot('bot-2'));
    await h.start('bot-1', 'bot-2');
    h.bot('bot-2').account = SAME_ACCOUNT;
    scans(h, [true, true, true, false]);
    await controller.tick();
    running(h);
    running(h, 'bot-2');
    h.advance(PENDING_RECONCILE_MS);
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(h.bot('bot-2').status).toBe('running');
    expect(controller.sessionActiveIds.value).toEqual(['bot-2']);
  });

  it('counts another account for itself', async () => {
    const h = setup(liveBot(), liveBot('stranger', OTHER_ACCOUNT));
    const { wallet } = h.deps.agent.status();
    await h.start('bot-1');
    wallet.address = OTHER_ACCOUNT;
    await h.start('stranger');
    // The wallet changes in the middle of each tick, so both bots have their turn and no read in between answers.
    h.storage.listOrders.mockImplementation(async () => {
      wallet.address = OTHER_ACCOUNT;
      throw new Error('bots.errors.storage');
    });
    for (let i = 0; i < 2; i++) {
      wallet.address = ACCOUNT;
      await controller.tick();
      h.advance(PENDING_RECONCILE_MS);
    }
    expect(h.storage.listOrders).toHaveBeenCalledTimes(4);
    running(h);
    running(h, 'stranger');
    wallet.address = ACCOUNT;
    await controller.tick();
    expect([h.bot().status, h.bot('stranger').status]).toEqual(['attention', 'attention']);
  });

  it('waits as well when the read after the reconciliation fails, and takes the settled order from the next one', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder());
    h.live.reconcile.mockImplementationOnce(async () => h.settle('order-bot-1', 'failed'));
    scans(h, [false, true]);
    await controller.tick();
    running(h);
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.live.execute).not.toHaveBeenCalled();
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.live.execute).toHaveBeenCalledOnce();
  });

  it('does not lose a rejected order that could not be recorded when that second read fails too', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder());
    h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.receipt'));
    h.storage.saveBot.mockRejectedValueOnce(new Error('bots.errors.storage'));
    scans(h, [false, true]);
    await controller.tick();
    expect(h.bot()).toMatchObject({ status: 'running', activity: [] });
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
    expect(h.bot()).toMatchObject({
      status: 'attention',
      activity: [{ kind: 'error', message: 'bots.errors.receipt' }],
    });
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('keeps an interrupted run from continuing by itself, and says nothing', async () => {
    const h = setup({ ...liveBot(), status: 'running', sessionExpiresAt: START + 3_600_000 });
    h.deps.isExternal = () => true;
    // The page reads the chart of its first bot when it opens.
    h.deps.history.mockResolvedValue({ candles: [], missing: 0, denominationVerified: true });
    await controller.initialize();
    scans(h, [true]);
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.live.authorize).not.toHaveBeenCalled();
    expect(h.bot()).toMatchObject({ status: 'running', activity: [] });
    expect(controller.error.value).toBe('');
    expect(await controller.continueRuns()).toEqual(['bot-1']);
  });

  it('waits as well when the list of bots, which names the owner of the order, cannot be read', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.ledger.orders.push(sentOrder());
    // It fails right after the bot was read.
    const read = h.storage.listBots.getMockImplementation()!;
    h.storage.listBots.mockImplementationOnce(read).mockRejectedValueOnce(new Error('bots.errors.storage'));
    await controller.tick();
    running(h);
    expect(h.live.reconcile).not.toHaveBeenCalled();
    // The check was not made, so the next tick does not wait half a minute for it.
    await controller.tick();
    expect(h.live.reconcile).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'an order that a check rejects',
      'bots.errors.receipt',
      (h: ReturnType<typeof setup>) => {
        h.ledger.orders.push(sentOrder());
        h.live.reconcile.mockRejectedValueOnce(new Error('bots.errors.receipt'));
      },
    ],
    [
      'a save that fails',
      'bots.errors.storage',
      (h: ReturnType<typeof setup>) => void h.storage.saveBot.mockRejectedValueOnce(new Error('bots.errors.storage')),
    ],
  ] as const)('is the only failure that a turn passes over: %s still flags the bot', async (_name, message, fail) => {
    const h = setup(liveBot());
    await h.start('bot-1');
    fail(h);
    await controller.tick();
    expect(h.bot().status).toBe('attention');
    expect(h.bot().activity[0]).toMatchObject({ kind: 'error', message });
    expect(controller.error.value).toBe(message);
    expect(controller.sessionActiveIds.value).toEqual([]);
  });
});

describe('a failed step over a ledger without one-step methods', () => {
  it.each(['paused', 'stopped', 'attention'] as const)(
    'writes nothing over a record that another tab stored as %s',
    async (status) => {
      const h = setup(liveBot(), liveBot('bot-2'));
      await h.start('bot-1', 'bot-2');
      let stored: BotDefinition | undefined;
      h.market.mockImplementationOnce(async () => {
        const bot = h.bot();
        bot.status = status;
        bot.activity.unshift({ id: 'other-tab', timestamp: START, kind: 'status', message: 'bots.events.paused' });
        stored = clone(bot);
        h.storage.saveBot.mockClear();
        throw new Error('bots.errors.network');
      });
      await controller.tick();
      expect(h.bot()).toEqual(stored);
      expect(h.storage.saveBot.mock.calls.filter(([bot]) => bot.id === 'bot-1')).toEqual([]);
      expect(controller.error.value).toBe('bots.errors.network');
      expect(controller.sessionActiveIds.value).toEqual(['bot-2']);
      expect(h.live.stop).toHaveBeenCalledWith('bot-1');
      expect(controller.bots.value.find((bot) => bot.id === 'bot-1')!.status).toBe(status);
    }
  );

  it('flags a run with one save', async () => {
    const h = setup(liveBot());
    await h.start('bot-1');
    h.market.mockRejectedValueOnce(new Error('bots.errors.network'));
    await controller.tick();
    expect(h.storage.saveBot).toHaveBeenCalledOnce();
    expect(h.bot()).toMatchObject({
      status: 'attention',
      activity: [{ kind: 'error', message: 'bots.errors.network' }],
    });
    expect(controller.error.value).toBe('bots.errors.network');
    expect(controller.sessionActiveIds.value).toEqual([]);
  });
});
