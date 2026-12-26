/** A goal's highest value and its end must survive a start and a browser that refuses to store them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser, drawdownBot } from './browser-window-fixtures';

vi.mock('@polkadot/util-crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@polkadot/util-crypto')>()),
  cryptoWaitReady: async () => true,
  sha256AsU8a: () => new Uint8Array(32),
}));

/** The bot is worth 100 at 2. It ends at 120, or 5 % below the highest value seen. */
const PEAK = '2.4'; // 110
const BELOW_PEAK = '2.2'; // 105
const PAST_LIMIT = '2.136'; // 103.4: 6 % below 110, and above every lower value seen
const LOSS = '1.8'; // 95
const TARGET = '2.8'; // 120

let app: ReturnType<typeof browser>;
beforeEach(() => {
  // Promises and the executor's own timers run normally; the scheduler runs only when a test calls it.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval'], now: Date.UTC(2026, 11, 15, 14, 7) });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  app = browser(drawdownBot());
});
afterEach(() => {
  app.close();
  vi.useRealTimers();
});
type Page = Awaited<ReturnType<typeof app.openPage>>;
/** What the ledger holds, and how many orders the wallet signed. */
const result = (page: Page) => ({
  status: app.bot()!.status,
  outcome: app.bot()!.goalState!.outcome,
  peak: app.bot()!.goalState!.peakValue,
  signed: page.sign.mock.calls.length,
});
const endedAtPeakLimit = { status: 'paused', outcome: 'loss', peak: '110', signed: 0 };

describe('the highest value, from which the loss limit is measured', () => {
  it.each([
    ['its owner', (page: Page) => page.controller.startBot('bot-1', { continueRun: true })],
    ['the page itself', (page: Page) => page.controller.continueRuns()],
  ])('is kept when %s continues the run at a new high', async (_name, continueRun) => {
    const page = await app.openPage();
    app.setPrice(PEAK);
    await continueRun(page);
    expect(app.bot()!.status).toBe('running');
    app.setPrice(PAST_LIMIT);
    await page.controller.tick();
    expect(result(page)).toEqual(endedAtPeakLimit);
  });

  it('commits the peak on a successful retry before the wallet can sign', async () => {
    const page = await app.openPage();
    await page.controller.continueRuns();
    app.setPrice(PEAK);
    app.db.failWrites(1);
    let storedBeforeSigning: string | undefined;
    page.next.signature = async () => {
      storedBeforeSigning = app.bot()!.goalState!.peakValue;
    };
    await page.controller.tick();
    expect(storedBeforeSigning).toBe('110');
    expect(page.sign).toHaveBeenCalledOnce();
    expect(app.bot()!.portfolio.trades).toBe(1);
    app.setPrice(PAST_LIMIT);
    vi.setSystemTime(Date.now() + 60_000);
    await page.controller.tick();
    expect(result(page)).toEqual({ ...endedAtPeakLimit, signed: 1 });
  });

  it.each([
    ['twice, including the retry', 2, 'attention'],
    ['again, along with the fault', Infinity, 'running'],
  ] as const)('is kept when the browser fails to store it %s', async (_name, failures, status) => {
    const page = await app.openPage();
    await page.controller.continueRuns();
    app.setPrice(PEAK);
    app.db.failWrites(failures);
    await page.controller.tick();
    app.db.failWrites(0);
    // The session ended. A fault that could not be stored must still prevent an automatic restart.
    expect(page.controller.sessionActiveIds.value).toEqual([]);
    expect(app.bot()!.status).toBe(status);
    app.setPrice(BELOW_PEAK);
    expect(await page.controller.continueRuns()).toEqual([]);
    expect(result(page)).toEqual({ status: 'attention', outcome: 'active', peak: '110', signed: 0 });
    await page.controller.startBot('bot-1', { continueRun: true });
    expect(app.bot()!.status).toBe('running');
    app.setPrice(PAST_LIMIT);
    await page.controller.tick();
    expect(result(page)).toEqual(endedAtPeakLimit);
  });
});

describe('a new high that a refused start has seen', () => {
  it('is visible to another window before the wallet answers and still limits its next start', async () => {
    app = browser(drawdownBot({ status: 'paused' }));
    const here = await app.openPage();
    const there = await app.openPage();
    app.setPrice(PEAK);
    let observed: string | undefined;
    here.next.wallet = async () => {
      const [stored] = await there.storage.listBots();
      observed = stored.goalState?.peakValue;
      throw new Error('Cancelled');
    };
    await expect(here.controller.startBot('bot-1', { continueRun: true })).rejects.toThrow();
    expect(observed).toBe('110');
    app.setPrice(PAST_LIMIT);
    await expect(there.controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.goalComplete');
    expect(result(there)).toEqual(endedAtPeakLimit);
    expect(here.sign).not.toHaveBeenCalled();
  });

  it.each([
    ['the browser fails to store it', async () => app.db.failWrites(1)],
    [
      'the owner closes the wallet window',
      async (page: Page) => {
        page.next.wallet = async () => {
          throw new Error('Cancelled');
        };
      },
    ],
  ] as const)('is kept when %s', async (_name, refuse) => {
    app = browser(drawdownBot({ status: 'paused' }));
    const page = await app.openPage();
    app.setPrice(PEAK);
    await refuse(page);
    await expect(page.controller.startBot('bot-1', { continueRun: true })).rejects.toThrow();
    app.setPrice(BELOW_PEAK);
    await page.controller.startBot('bot-1', { continueRun: true });
    expect(app.bot()!).toMatchObject({ status: 'running', goalState: { peakValue: '110' } });
    app.setPrice(PAST_LIMIT);
    await page.controller.tick();
    expect(result(page)).toEqual(endedAtPeakLimit);
  });

  it('of a paper bot is kept when the browser fails to store it', async () => {
    app = browser(drawdownBot({ mode: 'paper', account: 'paper', network: 'paper', status: 'paused' }));
    const page = await app.openPage();
    app.setPrice(PEAK);
    app.db.failWrites(1);
    await expect(page.controller.startBot('bot-1', { continueRun: true })).rejects.toThrow();
    app.setPrice(BELOW_PEAK);
    await page.controller.startBot('bot-1', { continueRun: true });
    expect(app.bot()!).toMatchObject({ status: 'running', goalState: { peakValue: '110' } });
  });
});

describe('a goal whose bot is stopped', () => {
  it('keeps the high that another window stores while this one starts the bot', async () => {
    const there = await app.openPage();
    await there.controller.continueRuns();
    app.setPrice(PEAK);
    app.db.failWrites(Infinity);
    await there.controller.tick();
    app.db.failWrites(0);
    const here = await app.openPage();
    await here.controller.stopBot('bot-1');
    app.setPrice(BELOW_PEAK);
    // The other window can store again what it saw; the bot stays stopped in it.
    here.next.wallet = () => there.controller.reload();
    await here.controller.startBot('bot-1');
    expect(app.bot()!).toMatchObject({ status: 'running', goalState: { peakValue: '110' } });
    app.setPrice(PAST_LIMIT);
    await here.controller.tick();
    expect(result(here)).toEqual(endedAtPeakLimit);
  });
});

describe('the end of a goal that the browser fails to store', () => {
  const ends = [
    ['loss limit', LOSS, 'loss'],
    ['target', TARGET, 'target'],
  ] as const;

  it.each(ends)('still ends the run when the page finds the %s while continuing it', async (_name, price, outcome) => {
    const page = await app.openPage();
    app.setPrice(price);
    app.db.failWrites(1);
    expect(await page.controller.continueRuns()).toEqual([]);
    app.setPrice('2');
    // The page tries again half a minute later.
    const continued = await page.controller.continueRuns();
    await page.controller.tick();
    expect({ continued, ...result(page) }).toMatchObject({ continued: [], status: 'paused', outcome, signed: 0 });
  });

  it.each(ends)('still ends the run when the scheduler finds the %s', async (_name, price, outcome) => {
    const page = await app.openPage();
    await page.controller.continueRuns();
    app.setPrice(price);
    app.db.failWrites(1);
    await page.controller.tick();
    expect(page.controller.sessionActiveIds.value).toEqual([]);
    app.setPrice('2');
    const continued = await page.controller.continueRuns();
    await page.controller.tick();
    expect({ continued, ...result(page) }).toMatchObject({ continued: [], status: 'paused', outcome, signed: 0 });
  });
});

describe('the activity', () => {
  it('shows the end of a goal once, though the browser failed to store it and a Pause', async () => {
    const page = await app.openPage();
    await page.controller.continueRuns();
    app.setPrice(LOSS);
    app.db.failWrites(3);
    await page.controller.tick();
    app.db.failWrites(1);
    await page.controller.pauseBot('bot-1').catch(() => undefined);
    await page.controller.reload();
    const ends = app.bot()!.activity.filter((entry) => entry.message.startsWith('bots.goals.events'));
    expect(ends).toHaveLength(1);
  });

  it('shows the ends of two goals of one bot', async () => {
    const page = await app.openPage();
    app.setPrice(LOSS);
    expect(await page.controller.continueRuns()).toEqual([]);
    await page.controller.stopBot('bot-1');
    await page.controller.resetGoal('bot-1');
    vi.setSystemTime(Date.now() + 60_000);
    await page.controller.tick();
    await page.controller.startBot('bot-1');
    app.setPrice('1.5');
    vi.setSystemTime(Date.now() + 60_000);
    await page.controller.tick();
    const ends = app.bot()!.activity.filter((entry) => entry.message === 'bots.goals.events.loss');
    expect(ends).toHaveLength(2);
    expect(ends[0].id).not.toBe(ends[1].id);
  });
});

describe('a goal that nothing disturbs', () => {
  it.each(['live', 'paper'] as const)(
    'opens at the current value when a %s bot starts for the first time',
    async (mode) => {
      const { goalState: _none, ...bot } = drawdownBot({ status: 'idle', sessionExpiresAt: 0 });
      app = browser(mode === 'live' ? bot : { ...bot, mode, account: 'paper', network: 'paper' });
      const page = await app.openPage();
      app.setPrice(LOSS);
      await page.controller.startBot('bot-1');
      await page.controller.tick();
      expect(app.bot()!).toMatchObject({
        status: 'running',
        goalState: { baselineValue: '95', peakValue: '95', outcome: 'active' },
        portfolio: { trades: 1 },
      });
    }
  );

  it('opens at the current value when it was edited while the bot was stopped', async () => {
    const page = await app.openPage();
    await page.controller.stopBot('bot-1');
    const bot = app.bot()!;
    await page.controller.updateBot({ ...bot, goal: { ...bot.goal!, maxLossPercent: '10' } });
    app.setPrice(LOSS);
    await page.controller.startBot('bot-1');
    await page.controller.tick();
    expect(app.bot()!).toMatchObject({
      status: 'running',
      goal: { maxLossPercent: '10' },
      goalState: { baselineValue: '95', peakValue: '95', outcome: 'active' },
      portfolio: { trades: 1 },
    });
  });

  it('goes on from its stored high when a stopped bot starts again', async () => {
    app = browser(drawdownBot({ status: 'stopped', sessionExpiresAt: 0 }));
    const page = await app.openPage();
    app.setPrice(PEAK);
    await page.controller.startBot('bot-1');
    await page.controller.stopBot('bot-1');
    app.setPrice(BELOW_PEAK);
    await page.controller.startBot('bot-1');
    expect(app.bot()!).toMatchObject({ status: 'running', goalState: { baselineValue: '100', peakValue: '110' } });
    app.setPrice(PAST_LIMIT);
    await page.controller.tick();
    expect(result(page)).toEqual(endedAtPeakLimit);
  });

  it('ends at the limit below its stored high', async () => {
    const page = await app.openPage();
    await page.controller.continueRuns();
    app.setPrice(PEAK);
    await page.controller.tick();
    const signed = page.sign.mock.calls.length;
    expect(app.bot()!.status).toBe('running');
    vi.setSystemTime(Date.now() + 60_000);
    app.setPrice(PAST_LIMIT);
    await page.controller.tick();
    expect(app.bot()!).toMatchObject({ status: 'paused', goalState: { outcome: 'loss' } });
    expect(page.sign).toHaveBeenCalledTimes(signed);
  });

  it('starts a new goal from the current value after a reset', async () => {
    const page = await app.openPage();
    app.setPrice(LOSS);
    expect(await page.controller.continueRuns()).toEqual([]);
    expect(app.bot()!.goalState!.outcome).toBe('loss');
    await page.controller.stopBot('bot-1');
    await page.controller.resetGoal('bot-1');
    await page.controller.startBot('bot-1');
    await page.controller.tick();
    expect(app.bot()!).toMatchObject({ status: 'running', goalState: { baselineValue: '95', outcome: 'active' } });
    expect(page.sign).toHaveBeenCalledOnce();
  });

  it('keeps the new goal of another window over an end that this window could not store', async () => {
    const page = await app.openPage();
    const other = await app.openPage();
    app.setPrice(LOSS);
    app.db.failWrites(1);
    expect(await page.controller.continueRuns()).toEqual([]);
    vi.setSystemTime(Date.now() + 60_000);
    await other.controller.stopBot('bot-1');
    await other.controller.resetGoal('bot-1');
    await other.controller.startBot('bot-1');
    await page.controller.initialize();
    await other.controller.tick();
    expect(app.bot()!).toMatchObject({ status: 'running', goalState: { baselineValue: '95', outcome: 'active' } });
    expect(other.sign).toHaveBeenCalledOnce();
  });
});
