/** A Start or Continue pressed on a page that still shows an older record of the bot. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { BotDefinition } from '@/features/bot-trading/types';
import { browser, drawdownBot, interruptedBot } from './browser-window-fixtures';

vi.mock('@polkadot/util-crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@polkadot/util-crypto')>()),
  cryptoWaitReady: async () => true,
  sha256AsU8a: () => new Uint8Array(32),
}));

let app: ReturnType<typeof browser>;
beforeEach(() => {
  // Promises and the executor's own timers run normally; the scheduler runs only when a test calls it.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval'], now: Date.UTC(2026, 11, 15, 14, 7) });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(() => {
  app.close();
  vi.useRealTimers();
});

const PAPER = { mode: 'paper', account: 'paper', network: 'paper' } as const;
const neverRan = { status: 'idle', sessionExpiresAt: 0 } as const;
const CONTINUED = { continueRun: true } as const;
/** A live bot that may spend this much IN on one order. */
const spending = (amount: string, changes: Partial<BotDefinition> = {}): BotDefinition => {
  const bot = interruptedBot(changes);
  return {
    ...bot,
    strategy: { ...bot.strategy, amount },
    policy: { ...bot.policy, maxTradeCodec: { ...bot.policy.maxTradeCodec, '0xin': toCodec(amount, 18) } },
  };
};

describe('a bot that another window changed since', () => {
  it('does not trade for real while this page shows it as a simulation', async () => {
    app = browser(interruptedBot({ ...PAPER, ...neverRan }));
    const here = await app.openPage();
    const there = await app.openPage();
    await there.controller.updateBot({ ...app.bot()!, mode: 'live' });
    expect(here.controller.bots.value[0].mode).toBe('paper');
    await expect(here.controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
    // The refusal shows the user at once what the bot is now.
    expect(here.controller.bots.value[0].mode).toBe('live');
    await here.controller.tick();
    expect({ status: app.bot()!.status, signed: here.sign.mock.calls.length }).toEqual({ status: 'idle', signed: 0 });
  });

  it.each([
    ['Start', {}, neverRan],
    ['Continue', CONTINUED, { status: 'paused' }],
  ] as const)('does not trade over the limit that this page shows after %s', async (_name, options, changes) => {
    app = browser(spending('1', changes));
    const here = await app.openPage();
    // As left by a window in which the user stopped, edited, started and paused the bot.
    const before = app.db.read();
    app.db.write({ ...before, bots: [spending('9', changes)] });
    await expect(here.controller.startBot('bot-1', options)).rejects.toThrow('bots.errors.session');
    expect(here.controller.bots.value[0].strategy.amount).toBe('9');
    await here.controller.tick();
    expect({ status: app.bot()!.status, signed: here.sign.mock.calls.length }).toEqual({
      status: changes.status,
      signed: 0,
    });
    // The page shows the new limit now, and the next press agrees to it.
    await here.controller.startBot('bot-1', options);
    await here.controller.tick();
    expect(app.db.read().orders).toMatchObject([{ inputCodec: toCodec('9', 18), status: 'confirmed' }]);
  });

  it.each([
    ['mode', { ...PAPER, ...neverRan }, (bot: BotDefinition) => ({ ...bot, mode: 'live' as const })],
    ['order limit', neverRan, () => spending('9', neverRan)],
  ] as const)(
    'is compared with what the page showed when the user pressed Start (%s)',
    async (_name, changes, edit) => {
      app = browser(spending('1', changes));
      const here = await app.openPage();
      const there = await app.openPage();
      await there.controller.updateBot(edit(app.bot()!));
      // The page reads its list again at the moment of the press, and has it before the start has its own record.
      const list = here.controller.reload();
      const start = here.controller.startBot('bot-1');
      await expect(start).rejects.toThrow('bots.errors.session');
      await list;
      await here.controller.tick();
      expect({ status: app.bot()!.status, signed: here.sign.mock.calls.length }).toEqual({ status: 'idle', signed: 0 });
    }
  );

  it('leaves the page with the new record when the change comes during the start', async () => {
    app = browser(spending('1', neverRan));
    const here = await app.openPage();
    const there = await app.openPage();
    here.next.wallet = () => there.controller.updateBot(spending('9', neverRan));
    await expect(here.controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
    expect(here.controller.bots.value[0].strategy.amount).toBe('9');
    // So the next press agrees to it, and is not refused again.
    await here.controller.startBot('bot-1');
    expect(app.bot()!).toMatchObject({ status: 'running', strategy: { amount: '9' } });
  });
});

describe('a bot that differs from the page only in what a run fills in by itself', () => {
  const unopenedGoal = (): BotDefinition => {
    const { goalState: _none, ...bot } = drawdownBot(neverRan);
    return bot;
  };
  /** The page cannot read its list, so it goes on showing the old record. */
  const loseList = (page: Awaited<ReturnType<typeof app.openPage>>) => {
    const list = page.storage.listBots;
    let armed = false;
    page.storage.listBots = async () => {
      if (armed) throw new Error('bots.errors.storage');
      return list();
    };
    const { allocate } = page.storage;
    page.storage.allocate = async (...args) => {
      await allocate(...args);
      armed = true;
    };
    return () => {
      page.storage.listBots = list;
      page.storage.allocate = allocate;
    };
  };

  it.each([
    ['Start', {}],
    ['Continue', CONTINUED],
  ] as const)('refuses a second %s while the live goal runs despite a failed list refresh', async (_name, options) => {
    app = browser({ ...unopenedGoal(), account: 'paper', network: 'paper' });
    const here = await app.openPage();
    const restore = loseList(here);
    await here.controller.startBot('bot-1');
    restore();
    expect(here.controller.sessionActiveIds.value).toEqual(['bot-1']);
    // The start is stored with its account, its network and the opening of its goal; the page shows none of them.
    expect(app.bot()!).toMatchObject({ status: 'running', network: '0xgenesis', goalState: { baselineValue: '100' } });
    expect(here.controller.bots.value[0]).toMatchObject({ status: 'idle', network: 'paper' });
    expect(here.controller.bots.value[0].goalState).toBeUndefined();
    await expect(here.controller.startBot('bot-1', options)).rejects.toThrow('bots.errors.busy');
    await here.controller.tick();
    expect(app.bot()!).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
  });

  it('requires confirmation of a new opening value after another window started and stopped the goal', async () => {
    app = browser(unopenedGoal());
    const here = await app.openPage();
    const there = await app.openPage();
    await there.controller.startBot('bot-1');
    await there.controller.stopBot('bot-1');
    expect(app.bot()!.goalState).toBeDefined();
    expect(here.controller.bots.value[0].goalState).toBeUndefined();
    await expect(here.controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
    expect(here.controller.bots.value[0].goalState).toEqual(app.bot()!.goalState);
    expect(here.sign).not.toHaveBeenCalled();
    await here.controller.startBot('bot-1');
    expect(app.bot()!.status).toBe('running');
  });

  it('starts as a simulation that got its network from a run in another window', async () => {
    app = browser(interruptedBot({ ...PAPER, ...neverRan }));
    const here = await app.openPage();
    const there = await app.openPage();
    await there.controller.startBot('bot-1');
    await there.controller.stopBot('bot-1');
    expect(app.bot()!.network).toBe('0xgenesis');
    expect(here.controller.bots.value[0].network).toBe('paper');
    await here.controller.startBot('bot-1');
    expect(app.bot()!.status).toBe('running');
  });
});

describe('a start that does not depend on what this page shows', () => {
  it('is the one that the page makes by itself, for a run that another window approved', async () => {
    app = browser(spending('1'));
    const here = await app.openPage();
    app.db.write({ ...app.db.read(), bots: [spending('9')] });
    expect(here.controller.bots.value[0].strategy.amount).toBe('1');
    expect(await here.controller.continueRuns()).toEqual(['bot-1']);
    await here.controller.tick();
    expect(app.db.read().orders).toMatchObject([{ inputCodec: toCodec('9', 18), status: 'confirmed' }]);
  });

  it('is one after a change of the name only', async () => {
    app = browser(spending('1', neverRan));
    const here = await app.openPage();
    const there = await app.openPage();
    await there.controller.updateBot({ ...app.bot()!, name: 'New name' });
    await here.controller.startBot('bot-1');
    expect(app.bot()!).toMatchObject({ name: 'New name', status: 'running' });
  });
});
