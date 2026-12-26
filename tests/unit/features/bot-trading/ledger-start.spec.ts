/** The ledger's own rules: what a start may write over, and goal progress that the browser refused to store. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBotStorage } from '@/features/bot-trading/storage';
import type { BotDefinition, BotGoalState } from '@/features/bot-trading/types';
import { drawdownBot, interruptedBot, memoryDatabase } from './browser-window-fixtures';

vi.mock('@polkadot/util-crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@polkadot/util-crypto')>()),
  cryptoWaitReady: async () => true,
  sha256AsU8a: () => new Uint8Array(32),
}));

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 15, 14, 7) }));
afterEach(() => void vi.useRealTimers());

const statusEvent = (id: string, message: string) => ({ id, timestamp: 1, kind: 'status', message }) as const;
const pausedByHand = (id: string) => statusEvent(id, 'bots.events.paused');
const pausedByBrowser = statusEvent('S', 'bots.events.sessionPaused');
const ended = (bot: BotDefinition): BotGoalState => ({
  ...bot.goalState!,
  lastValue: '90',
  returnPercent: '-10',
  outcome: 'loss',
  completedAt: Date.now(),
});
const withPeak = (bot: BotDefinition, peakValue: string): BotDefinition => ({
  ...bot,
  goalState: { ...bot.goalState!, peakValue },
});

describe('a start against the record that another window left', () => {
  const balances = new Proxy({}, { get: () => '1000000000000000000000' }) as Record<string, string>;
  /** Start the bot as this window read it, while the ledger holds something else by now. */
  async function start(read: BotDefinition, stored: BotDefinition | null) {
    const db = memoryDatabase({ bots: stored ? [stored] : [], orders: [] });
    const result = await createBotStorage(db.factory)
      .allocate({ ...structuredClone(read), status: 'running' }, balances, structuredClone(read))
      .then(
        () => 'started',
        (failure: Error) => failure.message
      );
    return { result, bot: db.read().bots[0] as BotDefinition | undefined };
  }
  const refused = async (read: BotDefinition, stored: BotDefinition | null) =>
    expect(await start(read, stored)).toEqual({ result: 'bots.errors.session', bot: stored ?? undefined });

  it('refuses a fault that was stored meanwhile, and starts over one that was there before', async () => {
    const read = interruptedBot();
    await refused(read, { ...read, status: 'attention' });
    const flagged = interruptedBot({ status: 'attention' });
    expect((await start(flagged, flagged)).result).toBe('started');
  });

  it('refuses a second pause by hand, and starts over the first one', async () => {
    const read = interruptedBot({ status: 'paused', activity: [pausedByHand('first')] });
    await refused(read, { ...read, activity: [pausedByHand('second'), pausedByHand('first')] });
    expect((await start(read, read)).result).toBe('started');
  });

  it('refuses a run that another window started anew and closed', async () => {
    const read = interruptedBot({ status: 'paused', activity: [pausedByBrowser] });
    await refused(read, { ...read, sessionExpiresAt: read.sessionExpiresAt + 3_600_000 });
  });

  it('refuses a run whose goal ended in another window', async () => {
    const read = drawdownBot({ status: 'paused' });
    const stored = { ...read, goalState: ended(read) };
    expect(await start(read, stored)).toEqual({ result: 'bots.errors.goalComplete', bot: stored });
  });

  it('refuses a run whose goal was reset, though it is paused as before', async () => {
    const read = drawdownBot({ status: 'paused' });
    const { goalState: _old, ...reset } = read;
    await refused(read, reset);
  });

  it('refuses a deleted bot', async () => {
    await refused(interruptedBot(), null);
  });

  it.each([
    ['name', { name: 'New name' }],
    ['AI provider', { provider: 'claude' }],
    ['AI model', { model: 'cheap-model' }],
    ['AI address', { endpoint: 'https://new.example' }],
  ] as const)('refuses a bot with another %s', async (_name, edit) => {
    const read = interruptedBot({ status: 'stopped' });
    await refused(read, { ...read, ...edit });
  });

  it.each(['idle', 'stopped', 'paused'] as const)(
    'keeps a higher value of the goal of a bot that is %s',
    async (status) => {
      const read = drawdownBot({ status });
      const { result, bot } = await start(withPeak(read, '102'), withPeak(read, '104'));
      expect({ result, peak: bot!.goalState!.peakValue }).toEqual({ result: 'started', peak: '104' });
    }
  );
});

describe('a late evaluation of a paper bot', () => {
  it.each(['stopped', 'paused', 'idle', 'attention'] as const)('cannot set it running over "%s"', async (status) => {
    const paper = interruptedBot({ mode: 'paper', account: 'paper', network: 'paper' });
    const db = memoryDatabase({ bots: [{ ...paper, status }], orders: [] });
    await expect(createBotStorage(db.factory).saveBot(paper)).rejects.toThrow('bots.errors.stale');
    expect(db.read().bots[0].status).toBe(status);
  });
});

describe('goal progress that the browser refused to store', () => {
  const setup = (bot = drawdownBot()) => {
    const db = memoryDatabase({ bots: [bot], orders: [] });
    const storage = createBotStorage(db.factory);
    const high: BotGoalState = { ...bot.goalState!, lastValue: '110', peakValue: '110', returnPercent: '10' };
    return { bot, db, storage, high, peak: () => db.read().bots[0].goalState!.peakValue };
  };
  const shownPeak = async (storage: ReturnType<typeof createBotStorage>) =>
    (await storage.listBots())[0].goalState!.peakValue;

  it('is seen by the next read while writes still fail, and stored by the first one that works', async () => {
    const { bot, db, storage, high, peak } = setup();
    db.failWrites(2);
    await expect(storage.saveGoalProgress(bot.id, bot.goal!, high)).rejects.toThrow('bots.errors.storage');
    expect({ shown: await shownPeak(storage), stored: peak() }).toEqual({ shown: '110', stored: '100' });
    expect({ shown: await shownPeak(storage), stored: peak() }).toEqual({ shown: '110', stored: '110' });
  });

  it('is written once, not again at every read', async () => {
    const { bot, db, storage, high } = setup();
    db.failWrites(1);
    await expect(storage.saveGoalProgress(bot.id, bot.goal!, high)).rejects.toThrow('bots.errors.storage');
    for (let read = 0; read < 3; read++) await storage.listBots();
    expect(db.writes()).toBe(1);
  });

  it('is not kept when the ledger itself refuses it', async () => {
    const { bot, db, storage, high } = setup();
    // An active goal cannot be worth its target.
    const impossible = { ...high, lastValue: '120', peakValue: '120', returnPercent: '19' };
    await expect(storage.saveGoalProgress(bot.id, bot.goal!, impossible)).rejects.toThrow('bots.errors.goal');
    await storage.listBots();
    expect(db.writes()).toBe(0);
  });

  it.each([1, 2])('is kept after %i closed database connections', async (failures) => {
    const { bot, db, high } = setup();
    let closed = failures;
    const { factory } = db;
    const closing = {
      open: () => {
        const request = factory.open('ledger') as unknown as {
          result: { transaction: (...args: unknown[]) => unknown };
          onsuccess?: () => void;
        };
        const outer: { result?: unknown; onsuccess?: () => void } = {};
        request.onsuccess = () => {
          const { transaction } = request.result;
          outer.result = {
            transaction: (...args: unknown[]) => {
              if (!closed) return transaction(...args);
              closed--;
              throw new DOMException('The connection is closing.', 'InvalidStateError');
            },
          };
          outer.onsuccess?.();
        };
        return outer;
      },
    } as unknown as IDBFactory;
    const storage = createBotStorage(closing);
    const write = storage.saveGoalProgress(bot.id, bot.goal!, high);
    if (failures === 1) await expect(write).resolves.toBe(true);
    else await expect(write).rejects.toThrow('bots.errors.storage');
    expect(await shownPeak(storage)).toBe('110');
    expect(db.read().bots[0].goalState?.peakValue).toBe('110');
  });

  it('does not hide the bots when it no longer fits a bot that was edited meanwhile', async () => {
    const plain = drawdownBot();
    const idleHoldings = { ...plain.portfolio.holdings };
    const { bot, db, storage, high } = setup({
      ...plain,
      goal: { ...plain.goal!, targetRequiresIdleOutperformance: true },
      goalState: { ...plain.goalState!, idleHoldings, idleLastValue: '100' },
    });
    db.failWrites(1);
    await expect(
      storage.saveGoalProgress(bot.id, bot.goal!, { ...high, idleHoldings, idleLastValue: '110' })
    ).rejects.toThrow('bots.errors.storage');
    const { goalState: _old, ...edited } = bot;
    db.write({ bots: [{ ...edited, assetOut: { ...bot.assetOut, address: '0xnew' } }], orders: [] });
    await expect(storage.listBots()).resolves.toHaveLength(1);
  });

  it('ends the goal of a bot that was stopped meanwhile, and leaves the bot stopped', async () => {
    const { bot, db, storage } = setup();
    db.failWrites(1);
    await expect(storage.saveGoalProgress(bot.id, bot.goal!, ended(bot))).rejects.toThrow('bots.errors.storage');
    db.write({ bots: [{ ...bot, status: 'stopped' }], orders: [] });
    await storage.listBots();
    expect(db.read().bots[0]).toMatchObject({ status: 'stopped', goalState: { outcome: 'loss' } });
  });

  it('does not bring back a bot that was deleted meanwhile, and forgets it', async () => {
    const { bot, db, storage } = setup();
    db.failWrites(1);
    await expect(storage.saveGoalProgress(bot.id, bot.goal!, ended(bot))).rejects.toThrow('bots.errors.storage');
    db.write({ bots: [], orders: [] });
    expect(await storage.listBots()).toEqual([]);
    expect(await storage.listBots()).toEqual([]);
    expect({ bots: db.read().bots, writes: db.writes() }).toEqual({ bots: [], writes: 1 });
  });
});
