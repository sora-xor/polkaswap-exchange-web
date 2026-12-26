import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.unmock('@polkadot/util-crypto');
vi.unmock('@/lib/substrate/sdk/assets/consts');
import { encodeAddress } from '@polkadot/util-crypto';
import { toCodec } from '@/features/bot-trading/amounts';
import { createBotDefinition, createPaperBotFromTemplate } from '@/features/bot-trading/controller';
import { evaluateBotGoal, validateBotGoalState } from '@/features/bot-trading/goals';
import { canSplitSale, partialInput } from '@/features/bot-trading/liquidation';
import { consentIdentity } from '@/features/bot-trading/policy';
import { nextStatusTime, pausedByUser, runWasInterrupted } from '@/features/bot-trading/run-continuity';
import {
  addUsageRecord,
  assertLiveControl,
  assertSmartAllocation,
  boundActivity,
  createBotStorage,
  flagBotRecord,
  pauseBotRecord,
  recordGoalProgress,
  reserveOrder,
  saveBotRecord,
  settleOrder,
  type BotControl,
  type BotSettlement,
  type BotStorage,
  type BotUsageDelta,
} from '@/features/bot-trading/storage';
import type { BotActivity, BotDefinition, BotGoal, BotGoalState, BotOrder } from '@/features/bot-trading/types';
import { VAL, XOR } from '@/lib/substrate/sdk/assets/consts';
import { executionBot, executionOrder } from './execution-fixtures';
import { smartBuyReceipt, smartExecutionBot } from './smart-execution-fixtures';

type TestLedger = { bots: BotDefinition[]; orders: BotOrder[] };

const ACCOUNT = encodeAddress(new Uint8Array(32).fill(1), 69);
const NETWORK = `0x${'d'.repeat(64)}`;
const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const TX = `0x${'a'.repeat(64)}`;
const DIGEST = 'b'.repeat(64);

const entry = (id: string, timestamp: number, message: string, kind: BotActivity['kind'] = 'status'): BotActivity => ({
  id,
  timestamp,
  kind,
  message,
});
const userPause = (timestamp = NOW - MINUTE) => entry('user-pause', timestamp, 'bots.events.paused');
const sessionPause = (timestamp = NOW - MINUTE) => entry('session-pause', timestamp, 'bots.events.sessionPaused');
/** Errors, newest first. The last one is the oldest. */
const errors = (count: number, newest = NOW - 1_000) =>
  Array.from({ length: count }, (_, index) => entry(`error-${index}`, newest - index, 'bots.errors.stale', 'error'));

/** Every control state that a stored record can have. */
const STATES = {
  running: { status: 'running', activity: [entry('started', NOW - 5 * MINUTE, 'bots.events.started')] },
  'paused by the session': { status: 'paused', activity: [sessionPause()] },
  'paused without any status entry': { status: 'paused', activity: [] },
  'paused by the user': { status: 'paused', activity: [userPause()] },
  attention: { status: 'attention', activity: [entry('fault', NOW - MINUTE, 'bots.errors.receipt', 'error')] },
  stopped: { status: 'stopped', activity: [userPause()], sessionExpiresAt: 0 },
  idle: { status: 'idle', activity: [], sessionExpiresAt: 0 },
} satisfies Record<string, Partial<BotDefinition>>;
type State = keyof typeof STATES;

function botIn(state: State, changes: Partial<BotDefinition> = {}): BotDefinition {
  return {
    ...executionBot(),
    account: ACCOUNT,
    network: NETWORK,
    sessionExpiresAt: NOW + 60 * MINUTE,
    ...structuredClone(STATES[state]),
    ...changes,
  };
}

/** One ledger record behind a browser database, with its order of transactions and its rollback. */
function memoryDatabase(ledger: TestLedger) {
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
  return {
    factory: { open } as unknown as IDBFactory,
    read: () => structuredClone(saved) as TestLedger,
    /** Change the stored record directly, past the ledger. */
    edit: (change: (ledger: TestLedger) => void) => change(saved as TestLedger),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a pause decided in the ledger', () => {
  const allowed = {
    user: ['running', 'paused by the session', 'paused without any status entry'],
    session: ['running'],
  } as const satisfies Record<'user' | 'session', readonly State[]>;
  const message = { user: 'bots.events.paused', session: 'bots.events.sessionPaused' };
  const cases = (['live', 'paper'] as const).flatMap((mode) =>
    (['user', 'session'] as const).flatMap((by) =>
      (Object.keys(STATES) as State[]).map((state) => ({
        mode,
        by,
        state,
        result: (allowed[by] as readonly State[]).includes(state) ? ('paused' as const) : ('unchanged' as const),
      }))
    )
  );

  it.each(cases)('$by pause of a $mode bot, $state: $result', ({ mode, by, state, result }) => {
    const ledger: TestLedger = { bots: [botIn(state, { mode }), botIn('running', { id: 'other' })], orders: [] };
    const before = structuredClone(ledger);
    expect(pauseBotRecord(ledger, 'bot-1', by, NOW)).toBe(result);
    if (result === 'unchanged') return expect(ledger).toEqual(before);
    // The status and one new entry in front. Nothing else in the record or the ledger moved.
    expect(ledger).toEqual({
      ...before,
      bots: [
        {
          ...before.bots[0],
          status: 'paused',
          activity: [
            { id: expect.any(String), timestamp: NOW, kind: 'status', message: message[by] },
            ...before.bots[0].activity,
          ],
        },
        before.bots[1],
      ],
    });
    expect(pausedByUser(ledger.bots[0])).toBe(by === 'user');
    expect(runWasInterrupted(ledger.bots[0])).toBe(by === 'session');
  });

  it('gives every pause its own entry', () => {
    const ledger = { bots: [botIn('running')], orders: [] };
    pauseBotRecord(ledger, 'bot-1', 'session', NOW);
    pauseBotRecord(ledger, 'bot-1', 'user', NOW);
    const ids = ledger.bots[0].activity.map((item) => item.id);
    expect(new Set(ids).size).toBe(3);
  });

  it('leaves the ledger as it is when the bot has no record', () => {
    const ledger = { bots: [botIn('running')], orders: [] };
    const before = structuredClone(ledger);
    expect(pauseBotRecord(ledger, 'nobody', 'user')).toBe('unchanged');
    expect(pauseBotRecord(ledger, 'nobody', 'session')).toBe('unchanged');
    expect(ledger).toEqual(before);
  });

  it('refuses a record of the exact-goal protocol, as a flag does', () => {
    const goal = { ...botIn('running'), goalExecution: undefined } as BotDefinition;
    const ledger = { bots: [goal], orders: [] };
    const before = structuredClone(ledger);
    for (const by of ['user', 'session'] as const)
      expect(() => pauseBotRecord(ledger, 'bot-1', by)).toThrow('bots.errors.policy');
    expect(ledger).toEqual(before);
  });

  it.each([
    ['an earlier entry', NOW - 1, NOW],
    ['an entry of the same millisecond', NOW, NOW + 1],
    ['an entry from before the clock was set back ten minutes', NOW + 10 * MINUTE, NOW + 10 * MINUTE + 1],
  ])('sorts after %s', (_name, last, expected) => {
    const ledger = { bots: [botIn('running', { activity: [sessionPause(last)] })], orders: [] };
    pauseBotRecord(ledger, 'bot-1', 'user', NOW);
    expect(ledger.bots[0].activity.map((item) => item.timestamp)).toEqual([expected, last]);
  });

  describe('and a later save of an older snapshot', () => {
    /** Everything the scheduler still held from before the pause, saved over the pause. */
    const saveOver = (ledger: TestLedger, snapshot: BotDefinition, changes: Partial<BotDefinition> = {}) =>
      saveBotRecord(ledger, { ...structuredClone(snapshot), ...changes });

    it.each([
      ['the clock runs on', NOW + MINUTE],
      ['both pauses fall in one millisecond', NOW],
      ['the clock was set back ten minutes between the pauses', NOW - 10 * MINUTE],
    ])('keeps the pause by the user the newest status entry when %s', (_name, now) => {
      const ledger: TestLedger = { bots: [botIn('running')], orders: [] };
      const running = structuredClone(ledger.bots[0]);
      expect(pauseBotRecord(ledger, 'bot-1', 'session', NOW)).toBe('paused');
      const paused = structuredClone(ledger.bots[0]);
      expect(pauseBotRecord(ledger, 'bot-1', 'user', now)).toBe('paused');
      const [pause] = ledger.bots[0].activity;

      for (const snapshot of [running, paused, { ...paused, status: 'running' as const }]) {
        saveOver(ledger, snapshot);
        const statuses = ledger.bots[0].activity.filter((item) => item.kind === 'status');
        expect(statuses.map((item) => item.message)).toEqual([
          'bots.events.paused',
          'bots.events.sessionPaused',
          'bots.events.started',
        ]);
        expect(statuses[0]).toEqual(pause);
        expect(ledger.bots[0].status).toBe('paused');
        expect(pausedByUser(ledger.bots[0])).toBe(true);
      }
    });

    it('keeps it also when an order was released after the clock was set back', () => {
      // The release is logged first in the list with an earlier time than the entry below it.
      const started = entry('started', NOW + 10 * MINUTE, 'bots.events.started');
      const order = { ...executionOrder(), account: ACCOUNT, network: NETWORK };
      const ledger: TestLedger = { bots: [botIn('running', { activity: [started] })], orders: [order] };
      const snapshot = structuredClone(ledger.bots[0]);
      settleOrder(ledger, 'order-1', { success: false, outputCodec: '0', actualFeeCodec: '0', unbroadcast: true });
      expect(ledger.bots[0].activity.map((item) => item.timestamp)).toEqual([NOW, NOW + 10 * MINUTE]);
      pauseBotRecord(ledger, 'bot-1', 'user', NOW + 1_000);
      saveOver(ledger, snapshot);
      expect(ledger.bots[0].activity[0]).toMatchObject({
        timestamp: NOW + 10 * MINUTE + 1,
        message: 'bots.events.paused',
      });
      expect(pausedByUser(ledger.bots[0])).toBe(true);
    });
  });

  it('keeps 200 entries when the log was full', () => {
    const ledger = { bots: [botIn('running', { activity: [...errors(199), sessionPause()] })], orders: [] };
    expect(pauseBotRecord(ledger, 'bot-1', 'user', NOW)).toBe('paused');
    expect(ledger.bots[0].activity).toHaveLength(200);
    expect(ledger.bots[0].activity[0].message).toBe('bots.events.paused');
    expect(ledger.bots[0].activity.slice(1)).toEqual(errors(199));
  });

  it('decides against the stored record when two tabs write', async () => {
    const db = memoryDatabase({ bots: [botIn('running')], orders: [] });
    const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
    await expect(there.pauseBot!('bot-1', 'user')).resolves.toBe('paused');
    const paused = db.read();
    expect(paused.bots[0]).toMatchObject({ status: 'paused', activity: [{ message: 'bots.events.paused' }, {}] });
    await expect(here.pauseBot!('bot-1', 'session')).resolves.toBe('unchanged');
    await expect(here.pauseBot!('bot-1', 'user')).resolves.toBe('unchanged');
    expect(db.read()).toEqual(paused);

    await there.stopBot('bot-1');
    const stopped = db.read();
    await expect(here.pauseBot!('bot-1', 'user')).resolves.toBe('unchanged');
    expect(db.read()).toEqual(stopped);
  });
});

describe('a flag that is meant for a running bot only', () => {
  const REASON = 'bots.errors.balance';
  const others = (Object.keys(STATES) as State[]).filter((state) => state !== 'running');

  it('flags a running bot with the reason, as a flag without the condition does', () => {
    const conditional = { bots: [botIn('running')], orders: [] as BotOrder[] };
    const plain = structuredClone(conditional);
    expect(flagBotRecord(conditional, 'bot-1', REASON, { onlyRunning: true })).toBe('flagged');
    expect(flagBotRecord(plain, 'bot-1', REASON)).toBe('flagged');
    expect(conditional.bots[0]).toEqual({
      ...plain.bots[0],
      activity: [{ ...plain.bots[0].activity[0], id: expect.any(String) }, ...plain.bots[0].activity.slice(1)],
    });
    expect(conditional.bots[0]).toMatchObject({
      status: 'attention',
      activity: [{ kind: 'error', message: REASON }, {}],
    });
  });

  it.each(others)('writes and logs nothing for a bot that is %s', (state) => {
    const ledger = { bots: [botIn(state)], orders: [] };
    const before = structuredClone(ledger);
    expect(flagBotRecord(ledger, 'bot-1', REASON, { onlyRunning: true })).toBe('unchanged');
    expect(ledger).toEqual(before);
    // Without the condition the same record gets at least the reason.
    expect(flagBotRecord(ledger, 'bot-1', REASON)).not.toBe('unchanged');
  });

  it('writes nothing for a paper bot or a missing record', () => {
    const ledger = { bots: [botIn('running', { mode: 'paper' })], orders: [] };
    const before = structuredClone(ledger);
    expect(flagBotRecord(ledger, 'bot-1', REASON, { onlyRunning: true })).toBe('unchanged');
    expect(flagBotRecord(ledger, 'nobody', REASON, { onlyRunning: true })).toBe('unchanged');
    expect(ledger).toEqual(before);
  });

  it('still needs the unfinished order when one is named', () => {
    const order = { ...executionOrder(), account: ACCOUNT, network: NETWORK };
    const options = { pendingOrderId: 'order-1', onlyRunning: true } as const;
    const finished = { bots: [botIn('running')], orders: [{ ...order, status: 'failed' as const }] };
    expect(flagBotRecord(finished, 'bot-1', REASON, options)).toBe('unchanged');
    expect(finished.bots[0].status).toBe('running');
    const paused = { bots: [botIn('paused by the session')], orders: [order] };
    expect(flagBotRecord(paused, 'bot-1', REASON, options)).toBe('unchanged');
    expect(paused.bots[0]).toEqual(botIn('paused by the session'));
    const open = { bots: [botIn('running')], orders: [order] };
    expect(flagBotRecord(open, 'bot-1', REASON, options)).toBe('flagged');
  });

  it('is passed on by the shipped storage', async () => {
    const db = memoryDatabase({ bots: [botIn('paused by the session')], orders: [] });
    await expect(createBotStorage(db.factory).flagBot!('bot-1', REASON, { onlyRunning: true })).resolves.toBe(
      'unchanged'
    );
    expect(db.read().bots[0]).toEqual(botIn('paused by the session'));
  });
});

describe('the control state at a live start', () => {
  const start = (bot: BotDefinition): BotDefinition => ({
    ...structuredClone(bot),
    status: 'running',
    sessionExpiresAt: NOW + 60 * MINUTE,
  });
  const read = async (storage: BotStorage) => (await storage.listBots())[0];

  /** What another tab can store while the wallet is asked, through the shipped storage. */
  const writes: [string, State, (storage: BotStorage) => Promise<unknown>][] = [
    ['a pause by the user', 'running', (storage) => storage.pauseBot!('bot-1', 'user')],
    ['a pause by the user over a session pause', 'paused by the session', (s) => s.pauseBot!('bot-1', 'user')],
    ['a stop', 'paused by the user', (storage) => storage.stopBot('bot-1')],
    ['a flag', 'running', (storage) => storage.flagBot!('bot-1', 'bots.errors.receipt')],
    ['a flag on a session pause', 'paused by the session', (s) => s.flagBot!('bot-1', 'bots.errors.receipt')],
    ['the removal of the bot', 'idle', (storage) => storage.deleteBot('bot-1')],
  ];
  it.each(writes)('refuses the start after %s and keeps the record', async (_name, state, write) => {
    const bot = botIn(state);
    const db = memoryDatabase({ bots: [bot], orders: [] });
    const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
    const reviewed = await read(here);
    await write(there);
    const before = db.read();
    await expect(here.allocate(start(reviewed), bot.portfolio.holdings, reviewed)).rejects.toThrow(
      'bots.errors.session'
    );
    expect(db.read()).toEqual(before);
  });

  it.each(Object.keys(STATES) as State[])('starts a bot that is still %s', async (state) => {
    const bot = botIn(state);
    const db = memoryDatabase({ bots: [bot], orders: [] });
    const storage = createBotStorage(db.factory);
    const reviewed = await read(storage);
    await storage.allocate(start(reviewed), bot.portfolio.holdings, reviewed);
    expect(db.read().bots).toEqual([start(bot)]);
  });

  it('starts although a signal and a reason in the log were stored meanwhile', async () => {
    const bot = botIn('paused by the user');
    const db = memoryDatabase({ bots: [bot], orders: [] });
    const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
    const reviewed = await read(here);
    // Neither changes anything about the user's pause or what the user approved.
    await expect(there.flagBot!('bot-1', 'bots.errors.receipt')).resolves.toBe('logged');
    await there.saveBot({ ...(await read(there)), state: { ...bot.state, lastEvaluatedAt: NOW } });
    await here.allocate(start(reviewed), bot.portfolio.holdings, reviewed);
    expect(db.read().bots[0].status).toBe('running');
  });

  describe('and what the user approved', () => {
    const changed: [string, (bot: BotDefinition) => void][] = [
      ['a lower trade limit', (bot) => (bot.policy.maxTradeCodec[bot.assetIn.address] = '1000')],
      ['a lower slippage', (bot) => (bot.policy.slippagePercent = '0.1')],
      ['another strategy', (bot) => (bot.strategy.amount = '0.5')],
      ['another asset', (bot) => (bot.assetOut.address = '0xother')],
      ['another allocation', (bot) => (bot.portfolio.initial[bot.assetIn.address] = '5')],
      ['another account', (bot) => (bot.account = encodeAddress(new Uint8Array(32).fill(2), 69))],
      ['another network', (bot) => (bot.network = `0x${'e'.repeat(64)}`)],
      ['paper mode', (bot) => (bot.mode = 'paper')],
      ['another name', (bot) => (bot.name = 'Renamed')],
      ['another AI provider', (bot) => (bot.provider = 'claude')],
      ['another AI model', (bot) => (bot.model = 'another-model')],
      ['another AI endpoint', (bot) => (bot.endpoint = 'https://ai.example.test')],
    ];
    it.each(
      changed.flatMap(([name, change]) => (['idle', 'stopped'] as const).map((state) => ({ name, state, change })))
    )(
      'refuses the start of a bot that is $state after another tab saved $name, and keeps the edit',
      async ({ state, change }) => {
        const bot = botIn(state);
        const db = memoryDatabase({ bots: [bot], orders: [] });
        const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
        const reviewed = await read(here);
        const edited = await read(there);
        change(edited);
        await there.saveBot(edited);
        expect(db.read().bots).toEqual([edited]);
        await expect(here.allocate(start(reviewed), bot.portfolio.holdings, reviewed)).rejects.toThrow(
          'bots.errors.session'
        );
        expect(db.read().bots).toEqual([edited]);
      }
    );

    it.each<[string, Partial<BotDefinition>]>([
      ['name', { name: 'Renamed' }],
      ['AI provider', { provider: 'claude' }],
      ['AI model', { model: 'another-model' }],
      ['AI endpoint', { endpoint: 'https://ai.example.test' }],
      ['AI endpoint, which was cleared', { endpoint: '' }],
    ])(
      'refuses a start whose copy is older than an edit of the %s, although the review saw it',
      async (_name, edit) => {
        const strategy = { ...executionBot().strategy, kind: 'ai' as const, prompt: 'Trade' };
        const connection = { model: 'model', endpoint: 'https://one.example.test' };
        const { db, here, there } = twoTabs([botIn('stopped', { strategy, ...connection })]);
        const [older] = await here.listBots();
        await there.saveBot({ ...older, ...edit });
        const [reviewed] = await here.listBots();
        expect(reviewed).toMatchObject(edit);
        await expect(here.allocate(start(older), older.portfolio.holdings, reviewed)).rejects.toThrow(
          'bots.errors.session'
        );
        expect(db.read().bots).toEqual([reviewed]);
        // The same start on the edited copy goes through.
        await here.allocate(start(reviewed), older.portfolio.holdings, reviewed);
        expect(db.read().bots).toEqual([start(reviewed)]);
      }
    );

    it('does not hold against the start what it fills in itself: the network, the address format and a goal', async () => {
      const bot = botIn('idle', { network: 'paper' });
      bot.goal = { title: 'Goal', targetReturnPercent: '5', maxLossPercent: '3', durationMs: 3_600_000 };
      const db = memoryDatabase({ bots: [bot], orders: [] });
      const storage = createBotStorage(db.factory);
      const reviewed = await read(storage);
      const next = { ...start(reviewed), network: NETWORK, account: encodeAddress(new Uint8Array(32).fill(1), 42) };
      next.goalState = evaluateBotGoal(next, NOW, { timestamp: NOW, close: '2', feeClose: '1' });
      await storage.allocate(next, bot.portfolio.holdings, reviewed);
      expect(db.read().bots).toEqual([next]);
    });

    it('refuses a record whose settings cannot be read, with the same error', () => {
      // The identity of such a record cannot be formed: its price impact limit is outside every valid range.
      const broken = botIn('idle', { mode: 'paper' });
      broken.strategy.quotePolicy = 'smart-v10';
      broken.policy.maxPriceImpactPercent = '0';
      expect(() => consentIdentity(broken)).toThrow('bots.errors.policy');
      const intact = botIn('idle');
      for (const [previous, reviewed] of [
        [broken, intact],
        [intact, broken],
        [broken, structuredClone(broken)],
      ])
        expect(() => assertLiveControl(previous, start(intact), reviewed)).toThrow('bots.errors.session');
      expect(() => assertLiveControl(intact, start(intact), structuredClone(intact))).not.toThrow();
    });
  });

  describe('and the log that was stored meanwhile', () => {
    const messages = (bot: BotDefinition) => bot.activity.map((item) => item.message);

    it.each(['running', 'paused by the session', 'paused by the user', 'attention'] as const)(
      'keeps a hold and an error of another tab when a run is continued that was %s',
      async (state) => {
        const bot = botIn(state);
        const db = memoryDatabase({ bots: [bot], orders: [] });
        const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
        const reviewed = await read(here);
        const hold = entry('hold', NOW - 2, 'bots.events.waiting', 'hold');
        const error = entry('error', NOW - 1, 'bots.errors.intent', 'error');
        await there.saveBot({ ...(await read(there)), activity: [error, hold, ...bot.activity] });
        await here.allocate(start(reviewed), bot.portfolio.holdings, reviewed);
        // The shipped start adds no entry of its own to a live bot: the status alone says that it runs.
        expect(db.read().bots).toEqual([{ ...start(bot), activity: [error, hold, ...bot.activity] }]);
      }
    );

    it('keeps a reason that was only logged because the user had paused the bot', async () => {
      const bot = botIn('paused by the user');
      const db = memoryDatabase({ bots: [bot], orders: [] });
      const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
      const reviewed = await read(here);
      await expect(there.flagBot!('bot-1', 'bots.errors.intent')).resolves.toBe('logged');
      await here.allocate(start(reviewed), bot.portfolio.holdings, reviewed);
      expect(messages(db.read().bots[0])).toEqual(['bots.errors.intent', 'bots.events.paused']);
      expect(db.read().bots[0].status).toBe('running');
      expect(pausedByUser(db.read().bots[0])).toBe(false);
    });

    it.each([
      ['the clock runs on', NOW + MINUTE],
      ['the clock was set back ten minutes after the other tab wrote', NOW - 10 * MINUTE],
    ])('keeps an error, a hold and a trade, and the start as the newest status entry, when %s', async (_name, now) => {
      const bot = botIn('paused by the session');
      const order = { ...executionOrder(), account: ACCOUNT, network: NETWORK };
      const db = memoryDatabase({ bots: [bot], orders: [order] });
      const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
      const reviewed = await read(here);
      // The order fills for the other tab, which then logs a hold and an error.
      await there.settle('order-1', { success: true, outputCodec: '2000000000000000000', actualFeeCodec: '7' });
      const filled = await read(there);
      const hold = entry('hold', NOW + 1, 'bots.events.waiting', 'hold');
      const error = entry('error', NOW + 2, 'bots.errors.intent', 'error');
      await there.saveBot({ ...filled, activity: [error, hold, ...filled.activity] });

      // This caller logs its start, stamped after every status entry that it had read.
      vi.setSystemTime(now);
      const next = start(reviewed);
      const own = entry('own', nextStatusTime(reviewed.activity, now), 'bots.events.continued');
      next.activity.unshift(own);
      await here.allocate(next, filled.portfolio.holdings, reviewed);

      const [after] = db.read().bots;
      const others = ['bots.errors.intent', 'bots.events.waiting', 'bots.events.confirmed'];
      expect(messages(after)).toEqual(
        now > NOW
          ? ['bots.events.continued', ...others, 'bots.events.sessionPaused']
          : [...others, 'bots.events.continued', 'bots.events.sessionPaused']
      );
      expect(after.activity.find((item) => item.kind === 'status')).toEqual(own);
      expect(after).toMatchObject({ status: 'running', sessionExpiresAt: next.sessionExpiresAt });
      // The fill is kept with its log entry.
      expect(after.portfolio).toEqual(filled.portfolio);
      expect(after.state.lastTradeAt).toBe(filled.state.lastTradeAt);
      expect(after.portfolio.trades).toBe(1);
    });

    // A start may add entries to the log of a continued run, but not rewrite one. The ledger writes an entry once, so
    // the stored copy is the one that every tab has seen. Only the time of a repeated hold may move on: see "a hold
    // that the scheduler logs again".
    it.each<[string, State, string, Partial<BotActivity>]>([
      ['a hold that has an earlier time in the snapshot', 'paused by the session', 'hold', { timestamp: NOW - MINUTE }],
      [
        'a hold that has another reason in the snapshot',
        'paused by the session',
        'hold',
        { timestamp: NOW, message: 'bots.events.noSignal' },
      ],
      [
        'a pause by the session that the snapshot calls a start',
        'paused by the session',
        'session-pause',
        { timestamp: NOW, message: 'bots.events.continued' },
      ],
      [
        'a pause by the user that the snapshot calls one by the session',
        'paused by the user',
        'user-pause',
        { timestamp: NOW - 2 * MINUTE, message: 'bots.events.sessionPaused' },
      ],
    ])('keeps the stored copy of %s', async (_name, state, id, other) => {
      const hold = entry('hold', NOW - 30_000, 'bots.events.waiting', 'hold');
      const bot = botIn(state, { activity: [hold, ...STATES[state].activity] });
      const db = memoryDatabase({ bots: [bot], orders: [] });
      const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
      const reviewed = await read(here);
      const error = entry('error', NOW - 10_000, 'bots.errors.intent', 'error');
      await there.saveBot({ ...(await read(there)), activity: [error, ...bot.activity] });

      const next = start(reviewed);
      Object.assign(
        next.activity.find((item) => item.id === id)!,
        other
      );
      expect(next.activity).not.toEqual(reviewed.activity);
      await here.allocate(next, bot.portfolio.holdings, reviewed);
      expect(db.read().bots).toEqual([{ ...start(bot), activity: [error, ...bot.activity] }]);
    });

    it('takes the later time of a hold that was logged again before the start', async () => {
      const hold = entry('hold', NOW - 30_000, 'bots.events.waiting', 'hold');
      const bot = botIn('paused by the session', { activity: [hold, sessionPause()] });
      const db = memoryDatabase({ bots: [bot], orders: [] });
      const here = createBotStorage(db.factory);
      const reviewed = await read(here);
      const next = start(reviewed);
      next.activity[0].timestamp = NOW;
      await here.allocate(next, bot.portfolio.holdings, reviewed);
      expect(db.read().bots[0].activity).toEqual([{ ...hold, timestamp: NOW }, sessionPause()]);
    });

    it('keeps the entry of a fill, which was written together with the holdings, over another one of its order', async () => {
      const bot = botIn('paused by the session');
      const order = { ...executionOrder(), account: ACCOUNT, network: NETWORK };
      const db = memoryDatabase({ bots: [bot], orders: [order] });
      const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
      const reviewed = await read(here);
      await there.settle('order-1', { success: true, outputCodec: '2000000000000000000', actualFeeCodec: '7' });
      const filled = await read(there);
      expect(filled.activity[0]).toMatchObject({ id: 'order-1', kind: 'trade', message: 'bots.events.confirmed' });

      const next = start(reviewed);
      next.activity.unshift(entry('order-1', NOW + 1, 'bots.events.quoteSkipped', 'hold'));
      await here.allocate(next, filled.portfolio.holdings, reviewed);
      const [after] = db.read().bots;
      expect(after.activity).toEqual(filled.activity);
      expect(after.portfolio).toEqual(filled.portfolio);
    });

    it('keeps 200 entries and the newest status entry when the log was full', async () => {
      const marker = userPause(NOW - 60 * MINUTE);
      const bot = botIn('paused by the user', { activity: [...errors(199), marker] });
      const db = memoryDatabase({ bots: [bot], orders: [] });
      const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
      const reviewed = await read(here);
      await there.flagBot!('bot-1', 'bots.errors.intent');
      await here.allocate(start(reviewed), bot.portfolio.holdings, reviewed);
      const [after] = db.read().bots;
      expect(after.activity).toHaveLength(200);
      expect(after.activity[0].message).toBe('bots.errors.intent');
      expect(after.activity.slice(1, 199)).toEqual(errors(198));
      expect(after.activity[199]).toEqual(marker);
    });

    it.each(['idle', 'stopped'] as const)(
      'takes the log of the start as it is when a bot that is %s starts anew',
      async (state) => {
        const bot = botIn(state);
        const db = memoryDatabase({ bots: [bot], orders: [] });
        const [here, there] = [createBotStorage(db.factory), createBotStorage(db.factory)];
        const reviewed = await read(here);
        await expect(there.flagBot!('bot-1', 'bots.errors.intent')).resolves.toBe('logged');
        await here.allocate(start(reviewed), bot.portfolio.holdings, reviewed);
        expect(db.read().bots).toEqual([start(bot)]);
      }
    );
  });

  it('compares nothing for a new bot, a caller without a review and a paper bot', async () => {
    const holdings = executionBot().portfolio.holdings;
    const fresh = memoryDatabase({ bots: [], orders: [] });
    await createBotStorage(fresh.factory).allocate(start(botIn('idle')), holdings, undefined);
    expect(fresh.read().bots).toEqual([start(botIn('idle'))]);

    const unreviewed = memoryDatabase({ bots: [botIn('paused by the user')], orders: [] });
    await createBotStorage(unreviewed.factory).allocate(start(botIn('running')), holdings);
    expect(unreviewed.read().bots[0].status).toBe('running');

    const paper = memoryDatabase({ bots: [botIn('paused by the user', { mode: 'paper' })], orders: [] });
    const running = botIn('running', { mode: 'paper' });
    await createBotStorage(paper.factory).allocate(start(running), holdings, running);
    expect(paper.read().bots[0].status).toBe('running');
  });

  it('gives the same answers as a pure check', () => {
    const states = Object.keys(STATES) as State[];
    for (const stored of states)
      for (const seen of states) {
        const [previous, reviewed] = [botIn(stored), botIn(seen)];
        const check = () => assertLiveControl(previous, start(reviewed), reviewed);
        if (previous.status === reviewed.status && pausedByUser(previous) === pausedByUser(reviewed))
          expect(check).not.toThrow();
        else expect(check).toThrow('bots.errors.session');
        expect(() => assertLiveControl(undefined, start(reviewed), reviewed)).toThrow('bots.errors.session');
        expect(() => assertLiveControl(previous, start(reviewed))).not.toThrow();
        expect(() => assertLiveControl(previous, { ...start(reviewed), mode: 'paper' }, reviewed)).not.toThrow();
      }
  });

  describe('of a Smart bot', () => {
    const smart = (status: BotDefinition['status'] = 'paused') => {
      const bot = smartExecutionBot(NOW);
      return { ...bot, account: ACCOUNT, status, activity: [sessionPause()] };
    };
    const allocate = async (stored: BotDefinition, reviewed?: BotDefinition) => {
      const db = memoryDatabase({ bots: [stored], orders: [] });
      const next = { ...structuredClone(stored), status: 'running' as const };
      await createBotStorage(db.factory).allocate(next, stored.portfolio.holdings, reviewed);
      return db.read().bots[0];
    };

    it('starts on the exact record that was reviewed', async () => {
      await expect(allocate(smart(), smart())).resolves.toMatchObject({ status: 'running' });
    });

    it('is still refused for any other change of the record, and without a review', async () => {
      const seen = smart();
      const later = { ...smart(), state: { ...seen.state, lastEvaluatedAt: NOW } };
      expect(() => assertLiveControl(later, later, seen)).not.toThrow();
      expect(() => assertSmartAllocation(later, { ...later, status: 'running' }, seen)).toThrow('bots.errors.session');
      await expect(allocate(later, seen)).rejects.toThrow('bots.errors.session');
      await expect(allocate(smart())).rejects.toThrow('bots.errors.session');
      await expect(allocate(smart('stopped'), smart('stopped'))).rejects.toThrow('bots.errors.session');
    });
  });
});

describe('a full log', () => {
  const marker = userPause(NOW - 60 * MINUTE);
  /** 199 errors came after the user's pause. */
  const full = (changes: Partial<BotDefinition> = {}) =>
    botIn('paused by the user', { activity: [...errors(199), marker], ...changes });
  const sent = (): BotOrder => ({
    ...executionOrder(),
    account: ACCOUNT,
    network: NETWORK,
    status: 'submitted',
    txHash: TX,
    signedEnvelopeDigest: DIGEST,
    signedAtBlock: 98,
    expiresAtBlock: 170,
  });
  const receipt = { blockHash: `0x${'c'.repeat(64)}`, blockNumber: 99, extrinsicIndex: 1, txHash: TX };
  const finalized = { ...receipt, signedEnvelopeDigest: DIGEST };
  /** One new entry in front, the oldest error gone, the pause in the last place. */
  const expectKept = (bot: BotDefinition, message: string) => {
    expect(bot.activity).toHaveLength(200);
    expect(bot.activity[0].message).toBe(message);
    expect(bot.activity.slice(1, 199)).toEqual(errors(198));
    expect(bot.activity[199]).toEqual(marker);
    expect(pausedByUser(bot)).toBe(true);
  };

  it.each<[string, BotSettlement, string]>([
    [
      'a fill',
      { success: true, outputCodec: '2000000000000000000', actualFeeCodec: '1', finalized },
      'bots.events.confirmed',
    ],
    [
      'a failure on the chain',
      { success: false, outputCodec: '0', actualFeeCodec: '1', finalized },
      'bots.errors.transaction',
    ],
    [
      'an expiry',
      {
        success: false,
        outputCodec: '0',
        actualFeeCodec: '0',
        expired: { finalizedBlock: 172, scannedFrom: 26, scannedThrough: 172 },
      },
      'bots.events.orderExpired',
    ],
  ])('keeps the pause by the user through %s', (_name, settlement, message) => {
    const ledger = { bots: [full()], orders: [sent()] };
    settleOrder(ledger, 'order-1', settlement);
    expectKept(ledger.bots[0], message);
  });

  it.each([
    [undefined, 'bots.events.sessionPaused'],
    [true, 'bots.events.quoteSkipped'],
  ] as const)('keeps it through the release of an unsent order, declined: %s', (declined, message) => {
    const order = { ...executionOrder(), account: ACCOUNT, network: NETWORK };
    const ledger = { bots: [full()], orders: [order] };
    settleOrder(ledger, 'order-1', {
      success: false,
      outputCodec: '0',
      actualFeeCodec: '0',
      unbroadcast: true,
      ...(declined ? { declined } : {}),
    });
    expectKept(ledger.bots[0], message);
  });

  it('keeps it through a flag', () => {
    const ledger = { bots: [full()], orders: [] };
    expect(flagBotRecord(ledger, 'bot-1', 'bots.errors.receipt')).toBe('logged');
    expectKept(ledger.bots[0], 'bots.errors.receipt');
  });

  it('keeps it through the merge of a snapshot with newer entries', () => {
    const ledger: TestLedger = { bots: [full()], orders: [] };
    const snapshot = structuredClone(ledger.bots[0]);
    snapshot.activity = [entry('hold', NOW, 'bots.events.hold', 'hold'), ...snapshot.activity.slice(0, 50)];
    saveBotRecord(ledger, snapshot);
    expectKept(ledger.bots[0], 'bots.events.hold');
    expect(ledger.bots[0].status).toBe('paused');
  });

  it('keeps it through the merge into a stopped bot with a settled order', () => {
    const settled = { ...sent(), status: 'confirmed' as const, outputCodec: '1', actualFeeCodec: '1' };
    const ledger: TestLedger = { bots: [full({ status: 'stopped', sessionExpiresAt: 0 })], orders: [settled] };
    const snapshot = structuredClone(ledger.bots[0]);
    snapshot.activity = [entry('hold', NOW, 'bots.events.hold', 'hold')];
    saveBotRecord(ledger, snapshot);
    expect(ledger.bots[0].activity).toHaveLength(200);
    expect(ledger.bots[0].activity[0].message).toBe('bots.events.hold');
    expect(ledger.bots[0].activity[199]).toEqual(marker);
  });

  it('keeps 200 entries when a goal ends, with its result first', () => {
    const bot = full({ status: 'running' });
    bot.goal = { title: 'Goal', targetReturnPercent: '5', maxLossPercent: '3', durationMs: 3_600_000 };
    bot.goalState = evaluateBotGoal(bot, NOW, { timestamp: NOW, close: '2', feeClose: '1' });
    const expired = evaluateBotGoal(bot, NOW + 3_600_001)!;
    const ledger = { bots: [bot], orders: [] };
    expect(recordGoalProgress(ledger, 'bot-1', bot.goal, expired)).toBe(true);
    expect(bot.activity).toHaveLength(200);
    expect(bot.activity[0].message).toBe('bots.goals.events.expired');
    expect(bot.activity.slice(1)).toEqual(errors(199));
  });

  it('is cut to 200 entries with the newest status entry, and nothing else is moved', () => {
    const short = [...errors(199), marker];
    expect(boundActivity(short)).toEqual(short);
    // The marker is the last entry that still fits: a plain cut is right.
    expect(boundActivity([...errors(199), marker, ...errors(5)])).toEqual([...errors(199), marker]);
    expect(boundActivity([...errors(200), marker, sessionPause(1)])).toEqual([...errors(199), marker]);
    expect(boundActivity([...errors(250), marker])).toEqual([...errors(199), marker]);
    expect(boundActivity(errors(201))).toEqual(errors(200));
  });
});

describe('a partial sale of a later Smart purchase', () => {
  const units = (amount: string) => toCodec(amount, 18);
  /** The second purchase after one closed lot, as the ledger books it. */
  function secondLot() {
    const bot = smartExecutionBot(NOW - 1_440 * MINUTE);
    const [xor, dai] = [bot.assetIn.address, bot.assetOut.address];
    bot.strategy.quotePolicy = 'smart-v10';
    bot.state.lastTradeAt = NOW - 60 * MINUTE;
    Object.assign(bot.portfolio, {
      holdings: { [xor]: units('10.11'), [dai]: units('1.6') },
      guardPeakCodec: units('12.075'),
      trades: 3,
      feesPaidCodec: units('0.29'),
      openLotBlockTime: bot.state.lastTradeAt,
      openLotPrincipalCodec: units('1.875'),
      openLotFeeCodec: units('0.09'),
    });
    const sale = (inputCodec: string, changes: Partial<BotOrder> = {}): BotOrder => ({
      ...executionOrder(),
      network: bot.network,
      createdAt: NOW,
      inputAsset: dai,
      inputCodec,
      outputAsset: xor,
      minOutputCodec: units('3'),
      smartSaleImpactPercent: '1',
      ...changes,
    });
    return { bot, sale, ledger: { bots: [bot], orders: [smartBuyReceipt(bot)] } };
  }

  // The receipt check counts the sales of a lot from the lifetime trade count, which is right only for the first
  // purchase. No later purchase can be sold in parts, so that count is never used for one.
  it('is never planned, and is refused by the sale rules before it could reach the receipt check', () => {
    const { bot, sale, ledger } = secondLot();
    expect(canSplitSale(bot)).toBe(false);
    for (const impact of ['5.01', '5.5', '6', '10', '14.99']) expect(partialInput(bot, impact)).toBe(0n);
    for (const part of ['0.88', '0.8', '0.000000000000000001'])
      expect(() =>
        reserveOrder(ledger, sale(units(part), { fullSaleImpactPercent: '6' }), bot.portfolio.holdings)
      ).toThrow('bots.errors.policy');
    expect(ledger.orders).toHaveLength(1);
    // The same lot can be sold whole.
    reserveOrder(ledger, sale(units('1.6')), bot.portfolio.holdings);
    expect(ledger.orders).toHaveLength(2);
  });
});

const usage = (requests: number, inputTokens = requests * 100, outputTokens = requests * 10) => ({
  requests,
  inputTokens,
  outputTokens,
});
const eachState = (['live', 'paper'] as const).flatMap((mode) =>
  (Object.keys(STATES) as State[]).map((state) => [mode, state] as const)
);
const twoTabs = (bots: BotDefinition[], orders: BotOrder[] = []) => {
  const db = memoryDatabase({ bots, orders });
  return { db, here: createBotStorage(db.factory), there: createBotStorage(db.factory) };
};

describe('the usage of a paid AI answer', () => {
  const answer = usage(1, 700, 30);

  it.each(['live', 'paper'] as const)(
    'of two tabs that started from the same count is counted twice (%s)',
    async (mode) => {
      const { db, here, there } = twoTabs([botIn('running', { mode, apiUsage: usage(10) })]);
      await Promise.all([here.listBots(), there.listBots()]);
      await expect(here.addUsage!('bot-1', answer)).resolves.toBe(true);
      await expect(there.addUsage!('bot-1', usage(1, 50, 0))).resolves.toBe(true);
      expect(db.read().bots[0].apiUsage).toEqual({ requests: 12, inputTokens: 1750, outputTokens: 130 });
    }
  );

  it.each(eachState)('is added to a %s bot that is %s, and only a running one takes the time', async (mode, state) => {
    // A member of a campaign is counted like any other bot.
    for (const changes of [{}, { discoveryCampaignId: 'campaign-1' }]) {
      const bot = botIn(state, { mode, apiUsage: usage(10), ...changes });
      const other = { ...botIn('running'), id: 'bot-2' };
      const { db, here } = twoTabs([bot, other]);
      await expect(here.addUsage!('bot-1', answer, { evaluatedAt: NOW })).resolves.toBe(true);
      const lastEvaluatedAt = state === 'running' ? NOW : bot.state.lastEvaluatedAt;
      const apiUsage = { requests: 11, inputTokens: 1700, outputTokens: 130 };
      expect(db.read()).toEqual({
        bots: [{ ...bot, apiUsage, state: { ...bot.state, lastEvaluatedAt } }, other],
        orders: [],
      });
    }
  });

  it('never moves the time of the last evaluation back, and leaves it alone when none is given', async () => {
    const bot = botIn('running', { state: { lastEvaluatedAt: NOW - 5, lastTradeAt: 3 } });
    const { db, here } = twoTabs([bot]);
    for (const [options, expected] of [
      [undefined, NOW - 5],
      [{}, NOW - 5],
      [{ evaluatedAt: NOW - 6 }, NOW - 5],
      [{ evaluatedAt: NOW - 4 }, NOW - 4],
      [{ evaluatedAt: 1 }, NOW - 4],
    ] as const) {
      await here.addUsage!('bot-1', answer, options);
      expect(db.read().bots[0].state).toEqual({ lastEvaluatedAt: expected, lastTradeAt: 3 });
    }
  });

  it('has nowhere to go when the bot was deleted meanwhile, and creates nothing', async () => {
    const { db, here, there } = twoTabs([botIn('stopped')]);
    await here.listBots();
    await there.deleteBot('bot-1');
    await expect(here.addUsage!('bot-1', answer, { evaluatedAt: NOW })).resolves.toBe(false);
    expect(db.read()).toEqual({ bots: [], orders: [] });
  });

  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '1', undefined])(
    'is refused with nothing stored when a number is %s',
    async (value) => {
      const bot = botIn('running', { apiUsage: usage(10) });
      const { db, here } = twoTabs([bot]);
      for (const key of ['requests', 'inputTokens', 'outputTokens'] as const) {
        const wrong = { ...answer, [key]: value as number };
        await expect(here.addUsage!('bot-1', wrong)).rejects.toThrow('bots.errors.policy');
        await expect(here.addUsage!('unknown', wrong)).rejects.toThrow('bots.errors.policy');
      }
      if (value !== undefined)
        await expect(here.addUsage!('bot-1', answer, { evaluatedAt: value as number })).rejects.toThrow(
          'bots.errors.policy'
        );
      await expect(here.addUsage!('bot-1', answer, { evaluatedAt: 0 })).rejects.toThrow('bots.errors.policy');
      expect(db.read().bots).toEqual([bot]);
    }
  );

  it('may be zero, and is refused as a whole when one sum is no longer a safe number', () => {
    for (const key of ['requests', 'inputTokens', 'outputTokens'] as const) {
      const bot = botIn('running', { apiUsage: { ...usage(10), [key]: Number.MAX_SAFE_INTEGER } });
      const ledger: TestLedger = { bots: [structuredClone(bot)], orders: [] };
      expect(() => addUsageRecord(ledger, 'bot-1', usage(1), { evaluatedAt: NOW })).toThrow('bots.errors.policy');
      expect(ledger.bots).toEqual([bot]);
      expect(addUsageRecord(ledger, 'bot-1', usage(0))).toBe(true);
      expect(ledger.bots).toEqual([bot]);
    }
  });

  it('is refused for an exact goal, and does not wait for an exact goal of the same account', async () => {
    const goal = { ...botIn('running'), id: 'goal-1', goalExecution: {} } as BotDefinition;
    const { db, here } = twoTabs([goal, botIn('running', { apiUsage: usage(10) })]);
    await expect(here.addUsage!('goal-1', answer)).rejects.toThrow('bots.errors.policy');
    // The account cannot be checked with this record in it, so no bot of it may be saved. A paid answer still counts.
    await expect(here.saveBot(botIn('running'))).rejects.toThrow('bots.errors');
    await expect(here.addUsage!('bot-1', answer)).resolves.toBe(true);
    expect(db.read().bots[0]).toEqual(goal);
    expect(db.read().bots[1].apiUsage.requests).toBe(11);
  });
});

describe('usage counters in a snapshot', () => {
  it.each(eachState)('are not taken back in a %s bot that is %s', async (mode, state) => {
    const { db, here, there } = twoTabs([botIn(state, { mode, apiUsage: usage(10) })]);
    const [older] = await here.listBots();
    await there.addUsage!('bot-1', usage(2));
    const equity = [{ timestamp: NOW, value: '1', benchmark: '1' }];
    await here.saveBot({ ...older, equity });
    // The rest of the snapshot is saved as before.
    expect(db.read().bots[0]).toMatchObject({ apiUsage: usage(12), equity });
  });

  it.each(['live', 'paper'] as const)('grow one by one, whichever copy has the larger one (%s)', async (mode) => {
    const { db, here } = twoTabs([
      botIn('running', { mode, apiUsage: { requests: 12, inputTokens: 1000, outputTokens: 90 } }),
    ]);
    const [bot] = await here.listBots();
    await here.saveBot({ ...bot, apiUsage: { requests: 11, inputTokens: 1300, outputTokens: 80 } });
    expect(db.read().bots[0].apiUsage).toEqual({ requests: 12, inputTokens: 1300, outputTokens: 90 });
    await here.saveBot({ ...bot, apiUsage: { requests: 13, inputTokens: 900, outputTokens: 95 } });
    expect(db.read().bots[0].apiUsage).toEqual({ requests: 13, inputTokens: 1300, outputTokens: 95 });
  });

  it.each(['idle', 'stopped', 'paused by the session'] as const)(
    'are not taken back by a start from %s',
    async (state) => {
      const { db, here, there } = twoTabs([botIn(state, { apiUsage: usage(10) })]);
      const [reviewed] = await here.listBots();
      await there.addUsage!('bot-1', usage(2));
      const next = { ...structuredClone(reviewed), status: 'running' as const, sessionExpiresAt: NOW + 60 * MINUTE };
      await here.allocate(next, reviewed.portfolio.holdings, reviewed);
      expect(db.read().bots[0]).toMatchObject({ apiUsage: usage(12), status: 'running' });
    }
  );
});

describe('a save of a bot that is not stored', () => {
  it.each(eachState)('creates a %s bot that is %s only if it is idle or stopped', async (mode, state) => {
    const bot = botIn(state, { mode });
    const { db, here } = twoTabs([]);
    if (['idle', 'stopped'].includes(bot.status)) {
      await here.saveBot(bot);
      expect(db.read().bots).toEqual([bot]);
    } else {
      await expect(here.saveBot(bot)).rejects.toThrow('bots.errors.stale');
      expect(db.read().bots).toEqual([]);
    }
    // A member of a campaign is stored with its campaign only.
    const member = { ...bot, id: 'bot-2', discoveryCampaignId: 'campaign-1' };
    await expect(here.saveBot(member)).rejects.toThrow('bots.errors.policy');
  });

  it.each(['live', 'paper'] as const)(
    'does not bring back a deleted %s bot that was running when it was read',
    async (mode) => {
      const { db, here, there } = twoTabs([botIn('running', { mode })]);
      const [late] = await here.listBots();
      await there.stopBot('bot-1');
      await there.deleteBot('bot-1');
      await expect(here.saveBot({ ...late, apiUsage: usage(1) })).rejects.toThrow('bots.errors.stale');
      expect(db.read().bots).toEqual([]);
    }
  );

  it('stores what the page creates: a new bot, a copy of a template and a reviewed live bot', async () => {
    const { db, here } = twoTabs([]);
    const assets = [XOR, VAL].map(({ address, symbol, decimals }) => ({ address, symbol, decimals }));
    const draft = {
      name: 'New bot',
      assetInAddress: XOR.address,
      assetOutAddress: VAL.address,
      allocation: '10',
      feeBudget: '1',
      strategyKind: 'dca' as const,
    };
    const created = createBotDefinition(draft, assets, NOW);
    // The template may be running. Its copy has not started.
    const copied = createPaperBotFromTemplate({ ...created, status: 'running' }, assets, NOW);
    const live = {
      ...structuredClone(copied),
      id: 'live-1',
      mode: 'live' as const,
      account: ACCOUNT,
      network: NETWORK,
    };
    for (const bot of [created, copied, live]) await here.saveBot(bot);
    expect(db.read().bots).toEqual([created, copied, live]);
    // A paper run starts by saving the stored bot as running.
    await here.saveBot(
      { ...copied, status: 'running' },
      {
        expected: {
          mode: copied.mode,
          status: copied.status,
          sessionExpiresAt: copied.sessionExpiresAt,
          pausedByUser: false,
        },
        reviewed: copied,
      }
    );
    expect(db.read().bots.find((bot) => bot.id === copied.id)?.status).toBe('running');
  });
});

describe('a late save after another tab stopped the bot and saved an edit', () => {
  const order = (): BotOrder => ({ ...executionOrder(), account: ACCOUNT, network: NETWORK });
  const OPEN = [
    'running',
    'paused by the session',
    'paused without any status entry',
    'paused by the user',
    'attention',
  ] as const satisfies readonly State[];
  /** This page holds a copy of a live bot from before the stop. The other tab has stored `idle` with new settings. */
  const edited = async (state: State, mode: BotDefinition['mode'] = 'live') => {
    const tabs = twoTabs([botIn(state)]);
    const [older] = await tabs.here.listBots();
    await tabs.there.stopBot('bot-1');
    const [stopped] = await tabs.there.listBots();
    const policy = { ...stopped.policy, slippagePercent: '1' };
    await tabs.there.saveBot({ ...stopped, name: 'Edited', mode, policy, status: 'idle' });
    return { ...tabs, older, before: tabs.db.read() };
  };

  it.each((['live', 'paper'] as const).flatMap((mode) => OPEN.map((state) => [state, mode] as const)))(
    'is refused for a copy that is %s, and the edit stays: now an idle %s bot',
    async (state, mode) => {
      const { db, here, older, before } = await edited(state, mode);
      expect(before.bots[0]).toMatchObject({ name: 'Edited', mode, status: 'idle', policy: { slippagePercent: '1' } });
      // The status of the copy may also have changed since it was read, for example by a fault of its turn.
      for (const status of [older.status, 'attention'] as const)
        await expect(here.saveBot({ ...older, status, apiUsage: usage(1) })).rejects.toThrow('bots.errors.stale');
      expect(db.read()).toEqual(before);
      // So no order of the stopped run can follow.
      await expect(here.reserve(order(), older.portfolio.holdings)).rejects.toThrow('bots.errors.session');
      expect(db.read()).toEqual(before);
    }
  );

  it('leaves a new start of the edited bot alone, and the saves of that run', async () => {
    const { db, here, older } = await edited('running');
    await expect(here.saveBot(older)).rejects.toThrow('bots.errors.stale');
    const [reviewed] = await here.listBots();
    const run = { ...structuredClone(reviewed), status: 'running' as const, sessionExpiresAt: NOW + 60 * MINUTE };
    await here.allocate(run, reviewed.portfolio.holdings, reviewed);
    const equity = [{ timestamp: NOW, value: '1', benchmark: '1' }];
    await here.saveBot({ ...run, equity });
    expect(db.read().bots[0]).toEqual({ ...run, equity });
    await here.reserve(order(), run.portfolio.holdings);
    expect(db.read().orders).toEqual([order()]);
  });

  it.each(['idle', 'stopped'] as const)('still saves a copy that is %s over an idle bot', async (status) => {
    const { db, here } = await edited('running');
    const [stored] = await here.listBots();
    await here.saveBot({ ...stored, name: 'Edited again', status });
    expect(db.read().bots).toEqual([{ ...stored, name: 'Edited again', status }]);
  });

  it('keeps the rule for a bot that is only stopped: the save goes through and the stop stays', async () => {
    const { db, here, there } = twoTabs([botIn('running')]);
    const [older] = await here.listBots();
    await there.stopBot('bot-1');
    const equity = [{ timestamp: NOW, value: '1', benchmark: '1' }];
    await here.saveBot({ ...older, equity });
    expect(db.read().bots[0]).toMatchObject({ status: 'stopped', equity });
  });

  it.each(Object.keys(STATES) as State[])('is refused also when the paper bot is %s by then', async (state) => {
    const { db, here } = twoTabs([botIn(state, { mode: 'paper' })]);
    const before = db.read();
    for (const open of OPEN) await expect(here.saveBot(botIn(open))).rejects.toThrow('bots.errors.stale');
    expect(db.read()).toEqual(before);
  });

  it.each(['idle', 'stopped', 'paused by the user'] as const)(
    'leaves a paper bot that is %s its way to a live run: an edit, then a start',
    async (state) => {
      const { db, here } = twoTabs([botIn(state, { mode: 'paper' })]);
      const [paper] = await here.listBots();
      await here.saveBot({ ...paper, mode: 'live', status: 'idle', activity: [] });
      const [reviewed] = await here.listBots();
      expect(reviewed).toMatchObject({ mode: 'live', status: 'idle' });
      const run = { ...structuredClone(reviewed), status: 'running' as const, sessionExpiresAt: NOW + 60 * MINUTE };
      await here.allocate(run, reviewed.portfolio.holdings, reviewed);
      expect(db.read().bots).toEqual([run]);
      await here.reserve(order(), run.portfolio.holdings);
      expect(db.read().orders).toEqual([order()]);
    }
  );

  it.each(Object.keys(STATES) as State[])(
    'saves a paper copy that is %s and requires a reviewed start to begin a run',
    async (state) => {
      const next = botIn(state, { mode: 'paper' });
      for (const stored of Object.keys(STATES) as State[]) {
        const reviewed = botIn(stored, { mode: 'paper' });
        const { db, here } = twoTabs([reviewed]);
        if (next.status === 'running' && reviewed.status !== 'running') {
          await expect(here.saveBot(next)).rejects.toThrow('bots.errors.stale');
          expect(db.read().bots).toEqual([reviewed]);
          const { mode, status, sessionExpiresAt } = reviewed;
          await here.saveBot(next, {
            expected: { mode, status, sessionExpiresAt, pausedByUser: pausedByUser(reviewed) },
            reviewed,
          });
        } else await here.saveBot(next);
        expect(db.read().bots).toEqual([next]);
      }
    }
  );

  it('lets a stopped live copy replace a paper bot, which loses the change of the mode but starts nothing', async () => {
    const { db, here, older } = await edited('running', 'paper');
    const stopped = { ...older, status: 'stopped' as const, sessionExpiresAt: 0 };
    await here.saveBot(stopped);
    expect(db.read().bots).toEqual([stopped]);
    await expect(here.reserve(order(), older.portfolio.holdings)).rejects.toThrow('bots.errors.session');
  });
});

describe('taking back an order that was not sent', () => {
  it('is not possible by a second try when sending began during the first one, which the ledger refused', async () => {
    const order = { ...executionOrder(), account: ACCOUNT, network: NETWORK, status: 'signed' as const };
    const db = memoryDatabase({ bots: [botIn('running')], orders: [order] });
    const storage = createBotStorage(db.factory);
    const setStatus = (status: BotOrder['status']) => db.edit((ledger) => void (ledger.orders[0].status = status));
    await storage.markSubmitted('order-1');
    setStatus('signed');
    const first = storage.cancelUnbroadcastSubmitted!('order-1');
    storage.markBroadcastAttempted!('order-1');
    await expect(first).rejects.toThrow('bots.errors.pending');
    setStatus('submitted');
    const before = db.read();
    await expect(storage.cancelUnbroadcastSubmitted!('order-1')).rejects.toThrow('bots.errors.pending');
    expect(db.read()).toEqual(before);
  });
});

describe('a hold that the scheduler logs again', () => {
  const hold = (changes: Partial<BotActivity> = {}): BotActivity => ({
    ...entry('hold', NOW - 30 * MINUTE, 'bots.events.noSignal', 'hold'),
    ...changes,
  });
  /** What is stored after a tab has saved `seen` over a live bot whose log holds `stored`. */
  const saved = async (
    stored: BotActivity[],
    seen: BotActivity[],
    changes: Partial<BotDefinition> = {},
    orders: BotOrder[] = []
  ) => {
    const { db, here } = twoTabs([botIn('running', { activity: stored, ...changes })], orders);
    const [bot] = await here.listBots();
    await here.saveBot({ ...bot, activity: seen });
    return db.read().bots[0];
  };

  it('shows the time of the last look, above what was stored in between', async () => {
    const error = entry('error', NOW - MINUTE, 'bots.errors.stale', 'error');
    const started = entry('started', NOW - 60 * MINUTE, 'bots.events.started');
    const after = await saved([error, hold(), started], [hold({ timestamp: NOW }), started]);
    expect(after.activity).toEqual([hold({ timestamp: NOW }), error, started]);
    // Another look moves the same entry on, so days of quiet looks do not fill the log.
    const again = await saved(after.activity, [hold({ timestamp: NOW + 6_000 }), error, started]);
    expect(again.activity).toEqual([hold({ timestamp: NOW + 6_000 }), error, started]);
  });

  it.each([NOW - 30 * MINUTE, NOW - 31 * MINUTE, 0, -1, NOW + 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, `${NOW}`])(
    'keeps its time when the other one is %s',
    async (timestamp) => {
      expect((await saved([hold()], [hold({ timestamp: timestamp as number })])).activity).toEqual([hold()]);
    }
  );

  it.each<[string, BotActivity, Partial<BotActivity>]>([
    ['the reason is another one', hold(), { message: 'bots.events.waiting' }],
    ['the snapshot calls it an error', hold(), { kind: 'error' }],
    ['the snapshot calls an error a hold', hold({ kind: 'error' }), { kind: 'hold' }],
    ['it is an error', hold({ kind: 'error' }), {}],
    ['it is a trade', hold({ kind: 'trade' }), {}],
    ['it is a status entry', hold({ kind: 'status' }), {}],
    ['it names a transaction', hold({ txHash: TX }), {}],
    ['only the snapshot names a transaction', hold(), { txHash: TX }],
    ['only the stored entry names a transaction', hold({ txHash: TX }), { txHash: undefined }],
  ])('is left as it is stored when %s', async (_name, stored, other) => {
    const after = await saved([stored], [{ ...stored, timestamp: NOW, ...other }]);
    expect(after.activity).toEqual([stored]);
  });

  it.each(['a save during the run', 'a start', 'a save after the stop'] as const)(
    'is left as it is stored by %s when it is the entry of an order that was never signed',
    async (writer) => {
      const order = { ...executionOrder(), account: ACCOUNT, network: NETWORK };
      const filled = { ...order, id: 'order-0', status: 'confirmed' as const, actualFeeCodec: '1' };
      const { db, here } = twoTabs([botIn('running')], [filled, order]);
      const nothing = { success: false, outputCodec: '0', actualFeeCodec: '0' };
      await here.settle('order-1', { ...nothing, unbroadcast: true, declined: true });
      if (writer === 'a save after the stop') await here.stopBot('bot-1');
      const [bot] = await here.listBots();
      expect(bot.activity[0]).toEqual(entry('order-1', NOW, 'bots.events.quoteSkipped', 'hold'));
      const next = structuredClone(bot);
      next.activity[0].timestamp = NOW + MINUTE;
      if (writer === 'a start') await here.allocate(next, bot.portfolio.holdings, bot);
      else await here.saveBot(next);
      expect(db.read().bots[0].activity).toEqual(bot.activity);
    }
  );

  it.each(['paused by the user', 'paused by the session', 'paused without any status entry'] as const)(
    'does not change who paused a bot that is %s',
    async (state) => {
      const statuses = STATES[state].activity;
      for (const [before, now] of [
        [NOW - 30 * MINUTE, NOW],
        [NOW - 30 * MINUTE, NOW - 2 * MINUTE],
        [NOW - 30_000, NOW],
      ]) {
        const stored = [...statuses, hold({ timestamp: before })].sort((a, b) => b.timestamp - a.timestamp);
        const after = await saved(stored, [hold({ timestamp: now })], { status: 'paused' });
        expect(after.activity.find((item) => item.kind === 'hold')?.timestamp).toBe(now);
        expect(after.activity.filter((item) => item.kind === 'status')).toEqual(statuses);
        expect(pausedByUser(after)).toBe(state === 'paused by the user');
      }
    }
  );

  it('keeps 200 entries and the newest status entry of a full log', async () => {
    const marker = userPause(NOW - 60 * MINUTE);
    const stored = [...errors(198), hold(), marker];
    const fresh = entry('fresh', NOW - 1, 'bots.errors.intent', 'error');
    const seen = hold({ timestamp: NOW });
    const same = await saved(stored, [seen, marker], { status: 'paused' });
    expect(same.activity).toEqual([seen, ...errors(198), marker]);
    const more = await saved(stored, [seen, fresh, marker], { status: 'paused' });
    expect(more.activity).toEqual([seen, fresh, ...errors(197), marker]);
    expect(pausedByUser(more)).toBe(true);
  });
});

describe('the drawdown goal of a run that is continued', () => {
  const STARTED = NOW - 30 * MINUTE;
  /** A goal over 100 OUT and nothing else, so that a price of 1.1 is a value of 110. */
  const goalBot = (state: State = 'paused by the user', goal: Partial<BotGoal> = {}) => {
    const { portfolio } = executionBot();
    const bot = botIn(state, {
      goal: {
        title: 'Goal',
        targetReturnPercent: '20',
        maxLossPercent: '5',
        durationMs: 24 * 60 * MINUTE,
        lossMetric: 'drawdown',
        ...goal,
      },
      portfolio: { ...portfolio, holdings: { '0xin': '0', '0xout': toCodec('100', 18), [XOR.address]: '0' } },
    });
    return { ...bot, goalState: at(bot, '1', STARTED) };
  };
  const at = (bot: BotDefinition, price: string, now = NOW) =>
    evaluateBotGoal(bot, now, { timestamp: now, close: price, feeClose: '1' })!;
  /** Continue the stored bot with a goal state that the start has in memory. Returns the bot that is stored then. */
  const continued = async (stored: BotDefinition, goalState: BotGoalState) => {
    const { db, here } = twoTabs([stored]);
    const [reviewed] = await here.listBots();
    const next = { ...structuredClone(reviewed), status: 'running' as const, goalState };
    await here.allocate(next, reviewed.portfolio.holdings, reviewed);
    // Reading checks nothing about this goal, so the state is checked here as the next turn checks it.
    const [bot] = db.read().bots;
    expect(() => validateBotGoalState(bot)).not.toThrow();
    expect(bot.status).toBe('running');
    return bot;
  };

  it.each(['running', 'paused by the session', 'paused by the user', 'attention'] as const)(
    'keeps a higher peak that the start of a bot that is %s has seen, and measures the next fall from it',
    async (state) => {
      const stored = goalBot(state);
      const seen = at(stored, '1.1');
      expect([stored.goalState.peakValue, seen.peakValue]).toEqual(['100', '110']);
      const bot = await continued(stored, seen);
      expect(bot.goalState).toEqual(seen);
      // 103.4 is 6% below 110, and above the opening value.
      expect(at(bot, '1.034').outcome).toBe('loss');
    }
  );

  it('keeps it to the last of 36 decimals', async () => {
    const stored = goalBot();
    const seen = { ...stored.goalState, peakValue: `100.${'0'.repeat(35)}1` };
    expect((await continued(stored, seen)).goalState?.peakValue).toBe(seen.peakValue);
  });

  it('keeps the stored state when the start has seen no higher peak', async () => {
    const stored = goalBot();
    const peak = { ...stored, goalState: at(stored, '1.1') };
    // Another tab has stored 108 after the peak. The start still had the copy from before, and saw 105 and then 110.
    const goalState = at(peak, '1.08');
    for (const price of ['1.05', '1.1'])
      expect((await continued({ ...stored, goalState }, at(stored, price))).goalState).toEqual(goalState);
  });

  it.each<[string, Partial<BotGoalState>]>([
    ['began later', { startedAt: STARTED + 1 }],
    ['began with another value', { baselineValue: '100.5', lastValue: '100.5', peakValue: '100.5' }],
  ])('keeps the stored state of another goal period, which %s', async (_name, changes) => {
    const stored = goalBot();
    const goalState = { ...stored.goalState, ...changes };
    expect((await continued({ ...stored, goalState }, at(stored, '1.1'))).goalState).toEqual(goalState);
  });

  it('does not take over an end of the goal that only the start has seen', async () => {
    const stored = goalBot();
    const seen = at(stored, '1.3');
    expect(seen).toMatchObject({ outcome: 'target', peakValue: '130' });
    expect((await continued(stored, seen)).goalState).toEqual(stored.goalState);
  });

  it('keeps the stored state of a goal without a peak', async () => {
    const stored = goalBot('paused by the user', { lossMetric: 'baseline' });
    expect(stored.goalState.peakValue).toBeUndefined();
    expect((await continued(stored, at(stored, '1.1'))).goalState).toEqual(stored.goalState);
  });

  it('never changes the frozen holdings of a goal that is compared with doing nothing', async () => {
    const stored = goalBot('paused by the user', { targetRequiresIdleOutperformance: true });
    const seen = at(stored, '1.1');
    expect((await continued(stored, seen)).goalState).toEqual(seen);
    const other = { ...seen, idleHoldings: { ...seen.idleHoldings, '0xin': '1' } };
    expect((await continued(stored, other)).goalState).toEqual(stored.goalState);
  });

  describe('or of any start, and what another tab stores of the goal meanwhile', () => {
    const everyState = Object.keys(STATES) as State[];
    const closed = ['idle', 'stopped'] as const;
    const DAY = 24 * 60 * MINUTE;
    /** The ends of a goal over 100 that began at `STARTED`, as another tab sees them. */
    const ends: Record<string, (bot: BotDefinition) => BotGoalState> = {
      loss: (bot) => at(bot, '0.94'),
      target: (bot) => at(bot, '1.2'),
      expired: (bot) => at(bot, '1.01', STARTED + DAY),
    };
    /**
     * One tab reads the bot and starts it with `seen`. Another one stores `theirs` before or after the record is
     * reviewed for the start. Returns the answer, and the ledger before and after the start.
     */
    const overtaken = async (
      stored: BotDefinition,
      seen: BotGoalState,
      theirs: BotGoalState,
      when: 'before the review' | 'after the review'
    ) => {
      const { db, here, there } = twoTabs([stored]);
      const [copy] = await here.listBots();
      let [reviewed] = await here.listBots();
      await expect(there.saveGoalProgress('bot-1', stored.goal!, theirs)).resolves.toBe(true);
      if (when === 'before the review') [reviewed] = await here.listBots();
      const before = db.read();
      const next = { ...copy, status: 'running' as const, goalState: seen, sessionExpiresAt: NOW + 60 * MINUTE };
      const answer = await here.allocate(next, copy.portfolio.holdings, reviewed).then(
        () => 'started',
        (error: Error) => error.message
      );
      return { answer, before, after: db.read() };
    };

    it.each(
      everyState.flatMap((state) =>
        Object.keys(ends).flatMap((end) =>
          (['before the review', 'after the review'] as const).map((when) => [state, end, when] as const)
        )
      )
    )('refuses the start of a bot that is %s when the goal ended as %s %s', async (state, end, when) => {
      const stored = goalBot(state);
      const theirs = ends[end](stored);
      expect(theirs.outcome).toBe(end);
      // The start has the goal as active, and perhaps a higher peak than anybody else has seen.
      for (const seen of [stored.goalState, at(stored, '1.1')]) {
        const { answer, before, after } = await overtaken(stored, seen, theirs, when);
        expect(answer).toBe('bots.errors.goalComplete');
        expect(before.bots[0].goalState).toEqual(theirs);
        expect(after).toEqual(before);
      }
    });

    it.each(
      everyState.flatMap((state) =>
        (['before the review', 'after the review'] as const).map((when) => [state, when] as const)
      )
    )('refuses it as well for a goal that must do better than holding: %s, %s', async (state, when) => {
      const stored = goalBot(state, { targetRequiresIdleOutperformance: true });
      expect(stored.goalState.idleHoldings).toBeDefined();
      const theirs = ends.loss(stored);
      expect(theirs.outcome).toBe('loss');
      const { answer, before, after } = await overtaken(stored, stored.goalState, theirs, when);
      expect(answer).toBe('bots.errors.goalComplete');
      expect(before.bots[0].goalState).toEqual(theirs);
      expect(after).toEqual(before);
    });

    it.each(everyState)('names an open order of the account before the end of the goal: %s', async (state) => {
      const stored = goalBot(state);
      const ended = { ...stored, goalState: ends.loss(stored) };
      const open = {
        ...executionOrder(),
        id: 'theirs',
        botId: 'other',
        account: stored.account,
        network: stored.network,
      };
      const { db, here } = twoTabs([ended], [open]);
      const [reviewed] = await here.listBots();
      const before = db.read();
      const next = { ...reviewed, status: 'running' as const, sessionExpiresAt: NOW + 60 * MINUTE };
      await expect(here.allocate(next, reviewed.portfolio.holdings, reviewed)).rejects.toThrow('bots.errors.pending');
      expect(db.read()).toEqual(before);
    });

    it.each(everyState.filter((state) => !closed.some((word) => state.startsWith(word))))(
      'opens the goal of an open run that has none stored yet: %s',
      async (state) => {
        const { goalState, ...stored } = goalBot(state);
        const { db, here } = twoTabs([stored]);
        const [reviewed] = await here.listBots();
        const next = { ...reviewed, status: 'running' as const, goalState, sessionExpiresAt: NOW + 60 * MINUTE };
        await expect(here.allocate(next, reviewed.portfolio.holdings, reviewed)).resolves.toBeUndefined();
        expect(db.read().bots[0]).toMatchObject({ status: 'running', goalState });
      }
    );

    it.each(everyState)('keeps the highest peak of all for a bot that is %s', async (state) => {
      const stored = goalBot(state);
      for (const [mine, theirs] of [
        ['1.1', '1.15'],
        ['1.15', '1.1'],
      ]) {
        const states = { mine: at(stored, mine), theirs: at(stored, theirs) };
        const { answer, after } = await overtaken(stored, states.mine, states.theirs, 'after the review');
        expect(answer).toBe('started');
        expect(after.bots[0]).toMatchObject({ status: 'running', goalState: { peakValue: '115', lastValue: '115' } });
        // 109 is 5.2% below 115, and less than 1% below 110.
        expect(at(after.bots[0], '1.09').outcome).toBe('loss');
      }
    });

    it.each(closed)('keeps the later value of a goal without a peak for a bot that is %s', async (state) => {
      const stored = goalBot(state, { lossMetric: 'baseline' });
      const theirs = at(stored, '0.97');
      const { answer, after } = await overtaken(stored, stored.goalState, theirs, 'after the review');
      expect(answer).toBe('started');
      expect(after.bots[0].goalState).toEqual(theirs);
      const end = await overtaken(stored, stored.goalState, at(stored, '0.94'), 'after the review');
      expect(end.answer).toBe('bots.errors.goalComplete');
    });

    it('refuses to continue an open run over the end of a later goal period, which its older copy does not know', async () => {
      const older = goalBot('paused by the session');
      const goalState = ends.loss({ ...older, goalState: at({ ...older, goalState: undefined }, '1', STARTED + 1) });
      expect(goalState).toMatchObject({ startedAt: STARTED + 1, outcome: 'loss' });
      const { db, here } = twoTabs([{ ...older, goalState }]);
      const [reviewed] = await here.listBots();
      await expect(here.allocate({ ...older, status: 'running' }, older.portfolio.holdings, reviewed)).rejects.toThrow(
        'bots.errors.goalComplete'
      );
      expect(db.read().bots).toEqual([reviewed]);
    });

    describe('but begins a new goal period as before', () => {
      /** Start the stored bot with a goal that opens now, at a value of 100. */
      const opened = async (tabs: ReturnType<typeof twoTabs>) => {
        const [bot] = await tabs.here.listBots();
        const goalState = at({ ...bot, goalState: undefined }, '1');
        const next = { ...bot, status: 'running' as const, goalState, sessionExpiresAt: NOW + 60 * MINUTE };
        await expect(tabs.here.allocate(next, bot.portfolio.holdings, bot)).resolves.toBeUndefined();
        expect(tabs.db.read().bots).toEqual([next]);
        expect(goalState).toMatchObject({ startedAt: NOW, baselineValue: '100', outcome: 'active' });
      };

      it('for a first start', async () => {
        const { goalState: _state, ...bot } = goalBot('idle');
        await opened(twoTabs([bot]));
      });

      it.each(Object.keys(ends))('after a goal that ended as %s was reset', async (end) => {
        const bot = goalBot('stopped');
        const tabs = twoTabs([{ ...bot, goalState: ends[end](bot) }]);
        const { goalState: _state, ...reset } = { ...bot, status: 'idle' as const };
        await tabs.here.saveBot(reset, { resetGoal: true });
        await opened(tabs);
      });

      it.each(closed)('after the goal of a bot that is %s was edited', async (state) => {
        const bot = goalBot(state);
        const tabs = twoTabs([{ ...bot, goalState: ends.loss(bot) }]);
        const { goalState: _state, ...edited } = { ...bot, goal: { ...bot.goal!, maxLossPercent: '10' } };
        await tabs.here.saveBot(edited);
        await opened(tabs);
      });

      it.each(closed.flatMap((state) => ['active', ...Object.keys(ends)].map((outcome) => [state, outcome] as const)))(
        'over the one that a bot that is %s still has, which is %s',
        async (state, outcome) => {
          const bot = goalBot(state);
          await opened(twoTabs([{ ...bot, goalState: outcome === 'active' ? at(bot, '1.1') : ends[outcome](bot) }]));
        }
      );

      it('over a paper run, whose goal says nothing about a live one', async () => {
        const bot = goalBot('running');
        const { db, here } = twoTabs([{ ...bot, mode: 'paper', goalState: ends.loss(bot) }]);
        const next = { ...bot, goalState: at({ ...bot, goalState: undefined }, '1') };
        // As below, only a caller without a review can come here.
        await expect(here.allocate(next, bot.portfolio.holdings)).resolves.toBeUndefined();
        expect(db.read().bots).toEqual([next]);
      });

      it('for another goal, although it opened at the same time with the same value', async () => {
        const bot = goalBot('stopped');
        const { db, here } = twoTabs([{ ...bot, goalState: ends.loss(bot) }]);
        const next = { ...bot, status: 'running' as const, goal: { ...bot.goal!, maxLossPercent: '10' } };
        // Only a caller without a review can come here: another one is refused for the changed goal.
        await expect(here.allocate(next, bot.portfolio.holdings)).resolves.toBeUndefined();
        expect(db.read().bots).toEqual([next]);
      });
    });
  });
});

describe('a flag that carries the cost of a paid answer', () => {
  const cost = { usage: usage(1, 700, 30), evaluatedAt: NOW - 1 };
  const spent = { requests: 11, inputTokens: 1700, outputTokens: 130 };
  const stored = (state: State, changes: Partial<BotDefinition> = {}) =>
    botIn(state, { apiUsage: usage(10), state: { lastEvaluatedAt: NOW - MINUTE, lastTradeAt: 5 }, ...changes });
  const flag = (ledger: TestLedger, options: Parameters<typeof flagBotRecord>[3]) =>
    flagBotRecord(ledger, 'bot-1', 'bots.errors.storage', options);

  it.each(['running', 'paused by the session', 'paused without any status entry'] as const)(
    'stores both together for a run that is %s',
    async (state) => {
      const bot = stored(state);
      const { db, here } = twoTabs([bot, stored('running', { id: 'other' })]);
      await expect(here.flagBot!('bot-1', 'bots.errors.storage', { cost })).resolves.toBe('flagged');
      expect(db.read().bots).toEqual([
        {
          ...bot,
          status: 'attention',
          apiUsage: spent,
          state: { lastEvaluatedAt: NOW - 1, lastTradeAt: 5 },
          activity: [
            { id: expect.any(String), timestamp: NOW, kind: 'error', message: 'bots.errors.storage' },
            ...bot.activity,
          ],
        },
        stored('running', { id: 'other' }),
      ]);
    }
  );

  it.each<[string, State, Partial<BotDefinition>, BotOrder[], Parameters<typeof flagBotRecord>[3]]>([
    [
      'the same reason is the newest entry already',
      'running',
      { activity: [entry('fault', NOW - MINUTE, 'bots.errors.storage', 'error')] },
      [],
      {},
    ],
    [
      'the flag names an unfinished order',
      'running',
      {},
      [{ ...executionOrder(), account: ACCOUNT, network: NETWORK }],
      { pendingOrderId: 'order-1' },
    ],
    [
      'the session paused a bot that has not traded yet',
      'paused by the session',
      { state: { lastEvaluatedAt: NOW - MINUTE, lastTradeAt: 0 } },
      [],
      {},
    ],
  ])('counts it also when %s', (_name, state, changes, orders, options) => {
    const ledger = { bots: [stored(state, changes)], orders };
    expect(flag(ledger, { ...options, cost })).toBe('flagged');
    expect(ledger.bots[0]).toMatchObject({
      status: 'attention',
      apiUsage: spent,
      state: { lastEvaluatedAt: NOW - 1 },
    });
    expect(ledger.bots[0].activity.filter((item) => item.message === 'bots.errors.storage')).toHaveLength(1);
  });

  it.each(['paused by the user', 'attention', 'stopped', 'idle'] as const)(
    'writes nothing of the cost for a bot that is %s, and answers as without it',
    (state) => {
      for (const onlyRunning of [undefined, true] as const) {
        const [ledger, plain] = [
          { bots: [stored(state)], orders: [] },
          { bots: [stored(state)], orders: [] },
        ];
        expect(flag(ledger, { onlyRunning, cost })).toBe(onlyRunning ? 'unchanged' : 'logged');
        flag(plain, { onlyRunning });
        const { activity, ...bot } = ledger.bots[0];
        expect(activity.map(({ message }) => message)).toEqual(plain.bots[0].activity.map(({ message }) => message));
        expect({ ...bot, activity: [] }).toEqual({ ...plain.bots[0], activity: [] });
        expect(bot).toMatchObject({ apiUsage: usage(10), state: { lastEvaluatedAt: NOW - MINUTE } });
      }
    }
  );

  it('writes nothing for a session pause under `onlyRunning`, a paper bot, a missing one or a finished order', () => {
    const order = { ...executionOrder(), account: ACCOUNT, network: NETWORK, status: 'confirmed' as const };
    const ledgers: [TestLedger, Parameters<typeof flagBotRecord>[3]][] = [
      [
        { bots: [stored('paused by the session')], orders: [] },
        { onlyRunning: true, cost },
      ],
      [{ bots: [stored('running', { mode: 'paper' })], orders: [] }, { cost }],
      [{ bots: [stored('running', { id: 'other' })], orders: [] }, { cost }],
      [
        { bots: [stored('running')], orders: [order] },
        { pendingOrderId: order.id, cost },
      ],
    ];
    for (const [ledger, options] of ledgers) {
      const before = structuredClone(ledger);
      expect(flag(ledger, options)).toBe('unchanged');
      expect(ledger).toEqual(before);
    }
  });

  it('is counted once when the same flag comes again: only the first answer is `flagged`', async () => {
    const { db, here, there } = twoTabs([stored('running')]);
    await expect(here.flagBot!('bot-1', 'bots.errors.storage', { cost })).resolves.toBe('flagged');
    const once = db.read().bots[0];
    await expect(there.flagBot!('bot-1', 'bots.errors.storage', { cost })).resolves.toBe('unchanged');
    expect(db.read().bots[0]).toEqual(once);
    await expect(here.flagBot!('bot-1', 'bots.errors.receipt', { cost })).resolves.toBe('logged');
    expect(db.read().bots[0]).toMatchObject({ apiUsage: spent, state: once.state });
  });

  it('never moves the time of the last evaluation back, and leaves it alone when none is given', () => {
    for (const evaluatedAt of [NOW - 2 * MINUTE, NOW - MINUTE, undefined]) {
      const ledger = { bots: [stored('running')], orders: [] };
      expect(flag(ledger, { onlyRunning: true, cost: { usage: cost.usage, evaluatedAt } })).toBe('flagged');
      expect(ledger.bots[0]).toMatchObject({ apiUsage: spent, state: { lastEvaluatedAt: NOW - MINUTE } });
    }
  });

  it.each<[string, BotUsageDelta, number | undefined]>([
    ...[-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER, '1', undefined].map(
      (inputTokens) =>
        [`${inputTokens} tokens`, { ...cost.usage, inputTokens: inputTokens as number }, cost.evaluatedAt] as [
          string,
          BotUsageDelta,
          number,
        ]
    ),
    ...[0, -1, 0.5, Number.NaN].map(
      (evaluatedAt) => [`the time ${evaluatedAt}`, cost.usage, evaluatedAt] as [string, BotUsageDelta, number]
    ),
    ['no usage at all', undefined as unknown as BotUsageDelta, cost.evaluatedAt],
  ])('is stored without a cost that cannot be added: %s', (_name, delta, evaluatedAt) => {
    const ledger = { bots: [stored('running')], orders: [] };
    expect(flag(ledger, { onlyRunning: true, cost: { usage: delta, evaluatedAt } })).toBe('flagged');
    expect(ledger.bots[0]).toMatchObject({
      status: 'attention',
      apiUsage: usage(10),
      state: { lastEvaluatedAt: NOW - MINUTE, lastTradeAt: 5 },
      activity: [{ message: 'bots.errors.storage' }, { message: 'bots.events.started' }],
    });
  });
});

describe('a save that names the control state it expects', () => {
  const control = (bot: BotDefinition): BotControl => ({
    mode: bot.mode,
    status: bot.status,
    pausedByUser: pausedByUser(bot),
    sessionExpiresAt: bot.sessionExpiresAt,
  });
  const paper = (state: State, changes: Partial<BotDefinition> = {}) => botIn(state, { mode: 'paper', ...changes });
  const TURN: BotControl = {
    mode: 'paper',
    status: 'running',
    pausedByUser: false,
    sessionExpiresAt: NOW + 60 * MINUTE,
  };

  it('is stored at the end of a paper turn, also after the turn has stored usage and goal progress itself', async () => {
    const goal = { title: 'Goal', targetReturnPercent: '20', maxLossPercent: '5', durationMs: 24 * 60 * MINUTE };
    const bot = paper('running', { goal });
    bot.goalState = evaluateBotGoal(bot, NOW - MINUTE, { timestamp: NOW - MINUTE, close: '2', feeClose: '1' });
    const { db, here } = twoTabs([bot]);
    const [turn] = await here.listBots();
    turn.goalState = evaluateBotGoal(turn, NOW, { timestamp: NOW, close: '2', feeClose: '1.1' });
    await expect(here.saveGoalProgress('bot-1', goal, turn.goalState!)).resolves.toBe(true);
    turn.apiUsage = usage(1);
    turn.state.lastEvaluatedAt = NOW;
    await here.addUsage!('bot-1', usage(1), { evaluatedAt: NOW });
    turn.activity.unshift(entry('hold', NOW, 'bots.events.waiting', 'hold'));
    await here.saveBot(turn, { expected: TURN });
    expect(db.read().bots).toEqual([turn]);
    // The same turn may end the run: the ledger compares the stored record, not the one that is saved.
    await here.saveBot({ ...turn, status: 'attention' }, { expected: TURN });
    expect(db.read().bots[0].status).toBe('attention');
  });

  const others: [string, (storage: BotStorage, bot: BotDefinition) => Promise<unknown>][] = [
    ['a pause by the user', (storage) => storage.pauseBot!('bot-1', 'user')],
    ['a pause by the session', (storage) => storage.pauseBot!('bot-1', 'session')],
    ['a stop', (storage) => storage.stopBot('bot-1')],
    [
      'a stop and an edit',
      async (storage, bot) => {
        await storage.stopBot('bot-1');
        await storage.saveBot({ ...bot, name: 'Edited', status: 'stopped', sessionExpiresAt: 0 });
      },
    ],
    [
      'a stop and a change to live',
      async (storage, bot) => {
        await storage.stopBot('bot-1');
        await storage.saveBot({ ...bot, mode: 'live', status: 'idle', sessionExpiresAt: 0 });
      },
    ],
    [
      'a start as a live bot with the same end',
      async (storage, bot) => {
        await storage.stopBot('bot-1');
        await storage.saveBot({ ...bot, mode: 'live', status: 'idle', sessionExpiresAt: 0 });
        const [reviewed] = await storage.listBots();
        const run = { ...reviewed, status: 'running' as const, sessionExpiresAt: bot.sessionExpiresAt };
        await storage.allocate(run, bot.portfolio.holdings, reviewed);
      },
    ],
    [
      'a stop and a new paper run',
      async (storage, bot) => {
        await storage.stopBot('bot-1');
        const [reviewed] = await storage.listBots();
        await storage.saveBot(
          { ...bot, sessionExpiresAt: bot.sessionExpiresAt + 1 },
          { expected: control(reviewed), reviewed }
        );
      },
    ],
    ['the removal of the bot', (storage) => storage.deleteBot('bot-1')],
  ];
  it.each(others)('is refused after %s by another tab, and writes nothing', async (_name, write) => {
    const { db, here, there } = twoTabs([paper('running')]);
    const [turn] = await here.listBots();
    await write(there, structuredClone(turn));
    const before = db.read();
    // A turn ends in one of these: it goes on, it failed, or it sold everything for good.
    for (const status of ['running', 'attention', 'stopped'] as const)
      await expect(here.saveBot({ ...turn, status, apiUsage: usage(1) }, { expected: TURN })).rejects.toThrow(
        'bots.errors.stale'
      );
    expect(db.read()).toEqual(before);
  });

  it.each(Object.keys(STATES) as State[])('starts a paper bot that was %s only if it still is', async (seen) => {
    const expected = control(paper(seen));
    for (const state of Object.keys(STATES) as State[]) {
      const { db, here } = twoTabs([paper(state)]);
      const run = { ...paper(seen), status: 'running' as const, sessionExpiresAt: NOW + 30 * MINUTE };
      // The log does not matter beyond who paused the bot, and both of these are pauses that the user did not ask for.
      const sessions: State[] = ['paused by the session', 'paused without any status entry'];
      if (state === seen || (sessions.includes(state) && sessions.includes(seen))) {
        await here.saveBot(run, { expected });
        expect(db.read().bots).toEqual([run]);
      } else {
        await expect(here.saveBot(run, { expected })).rejects.toThrow('bots.errors.stale');
        expect(db.read().bots).toEqual([paper(state)]);
      }
    }
  });

  it.each<[string, Partial<BotControl>]>([
    ['mode', { mode: 'live' }],
    ['status', { status: 'attention' }],
    ['answer to who paused the bot', { pausedByUser: false }],
    ['end of the run', { sessionExpiresAt: NOW + 60 * MINUTE + 1 }],
  ])('is refused for another %s alone', async (_name, change) => {
    const bot = paper('paused by the user');
    const { db, here } = twoTabs([bot]);
    const save = (expected: BotControl) => here.saveBot({ ...bot, name: 'Later' }, { expected });
    await expect(save({ ...control(bot), ...change })).rejects.toThrow('bots.errors.stale');
    expect(db.read().bots).toEqual([bot]);
    await save(control(bot));
    expect(db.read().bots).toEqual([{ ...bot, name: 'Later' }]);
  });

  it('compares a live bot in the same way, and before a goal is reset', async () => {
    const goal = { title: 'Goal', targetReturnPercent: '20', maxLossPercent: '5', durationMs: 24 * 60 * MINUTE };
    const bot = botIn('stopped', { goal });
    bot.goalState = evaluateBotGoal(bot, NOW, { timestamp: NOW, close: '2', feeClose: '1' });
    const { db, here } = twoTabs([bot]);
    const { goalState, ...reset } = { ...bot, status: 'idle' as const };
    expect(goalState).toBeDefined();
    const save = (expected: BotControl) => here.saveBot(reset, { resetGoal: true, expected });
    await expect(save({ ...control(bot), status: 'idle' })).rejects.toThrow('bots.errors.stale');
    expect(db.read().bots).toEqual([bot]);
    await save(control(bot));
    expect(db.read().bots).toEqual([reset]);
  });

  it('refuses a late paper save after a stop even when the caller omits the control state', async () => {
    for (const options of [undefined, {}, { expected: undefined }]) {
      const { db, here, there } = twoTabs([paper('running')]);
      const [turn] = await here.listBots();
      await there.stopBot('bot-1');
      const stopped = db.read();
      await expect(here.saveBot(turn, options)).rejects.toThrow('bots.errors.stale');
      expect(db.read()).toEqual(stopped);
    }
  });
});

describe('the time of the last evaluation of an open live run', () => {
  const kinds = [
    'dca',
    'threshold',
    'sma',
    'ai',
    'rules',
  ] as const satisfies readonly BotDefinition['strategy']['kind'][];
  it.each(
    kinds.flatMap((kind) => (['running', 'paused by the user', 'attention'] as const).map((s) => [kind, s] as const))
  )('is not moved back by a late save of an older copy: %s bot, %s', async (kind, state) => {
    const strategy = { ...executionBot().strategy, kind };
    const evaluated = (lastEvaluatedAt: number) => ({ lastEvaluatedAt, lastTradeAt: 5 });
    const { db, here, there } = twoTabs([botIn(state, { strategy, state: evaluated(NOW - 60 * MINUTE) })]);
    const [older] = await here.listBots();
    await there.saveBot({ ...older, state: evaluated(NOW) });
    expect(db.read().bots[0].state).toEqual(evaluated(NOW));
    const equity = [{ timestamp: NOW, value: '1', benchmark: '1' }];
    await here.saveBot({ ...older, name: 'Edited', equity });
    expect(db.read().bots[0]).toMatchObject({ state: evaluated(NOW), equity });
    await here.saveBot({ ...older, state: evaluated(NOW + 1) });
    expect(db.read().bots[0].state).toEqual(evaluated(NOW + 1));
  });
});
