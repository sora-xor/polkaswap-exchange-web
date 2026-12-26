/** An order that a closed window left behind is confirmed while a live bot starts: the bot goes on from that trade. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { BotDefinition } from '@/features/bot-trading/types';
import { browser, interruptedBot, leftoverOrder } from './browser-window-fixtures';

vi.mock('@polkadot/util-crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@polkadot/util-crypto')>()),
  cryptoWaitReady: async () => true,
  sha256AsU8a: () => new Uint8Array(32),
}));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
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

type Page = Awaited<ReturnType<ReturnType<typeof browser>['openPage']>>;
/** A bot that buys once an hour, and last did so two hours ago. */
const hourly = (changes: Partial<BotDefinition> = {}): BotDefinition => {
  const bot = interruptedBot({ state: { lastEvaluatedAt: 0, lastTradeAt: Date.now() - 2 * HOUR }, ...changes });
  return { ...bot, strategy: { ...bot.strategy, intervalMs: HOUR } };
};
const withLeftOver = { orders: [leftoverOrder('submitted')], leftoverFee: '0.1' };
/** Let the scheduler run once a minute, and report the minutes in which the wallet signed an order. */
const signedIn = async (page: Page, minutes: number) => {
  const found: number[] = [];
  for (let minute = 1; minute <= minutes; minute++) {
    vi.setSystemTime(Date.now() + MINUTE);
    const before = page.sign.mock.calls.length;
    await page.controller.tick();
    if (page.sign.mock.calls.length > before) found.push(minute);
  }
  return found;
};

describe('an order that is confirmed while the bot starts', () => {
  it.each([
    ['the page continues by itself', (page: Page) => page.controller.continueRuns()],
    ['the user presses Continue', (page: Page) => page.controller.startBot('bot-1', { continueRun: true })],
    ['the user starts a new session', (page: Page) => page.controller.startBot('bot-1')],
  ])('holds back the next one for the whole interval when %s', async (_name, start) => {
    app = browser(hourly(), withLeftOver);
    const page = await app.openPage();
    await start(page);
    expect(app.bot()!).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
    expect(await signedIn(page, 65)).toEqual([60]);
  });

  it('stays in the log, with its holdings and its count', async () => {
    app = browser(hourly(), withLeftOver);
    const page = await app.openPage();
    await page.controller.pauseBot('bot-1');
    vi.setSystemTime(Date.now() + MINUTE);
    // The page is awake during recovery. A two-minute silence would trigger the sleep guard.
    await page.controller.tick();
    await page.controller.startBot('bot-1', { continueRun: true });
    const log = () => app.bot()!.activity.map((entry) => [entry.kind, entry.message]);
    const kept = [
      ['trade', 'bots.events.confirmed'],
      ['status', 'bots.events.paused'],
    ];
    expect(log()).toEqual(kept);
    expect(app.bot()!.activity[0].id).toBe('left-over');
    vi.setSystemTime(Date.now() + MINUTE);
    // The next evaluation adds that the interval is not over, and keeps the rest.
    await page.controller.tick();
    expect(log()).toEqual([['hold', 'bots.events.interval'], ...kept]);
    expect(app.bot()!.portfolio).toMatchObject({
      trades: 1,
      holdings: { '0xin': toCodec('48', 18), '0xout': toCodec('25.4', 18) },
    });
  });
});

describe('a start that finds no such order', () => {
  it('brings back no log and no trade time of the time before a change of the mode', async () => {
    const old = { id: 'old', timestamp: 1, kind: 'trade', message: 'bots.events.confirmed' } as const;
    app = browser(hourly({ status: 'paused', activity: [old] }));
    const page = await app.openPage();
    await page.controller.stopBot('bot-1');
    await page.controller.updateBot({ ...app.bot()!, mode: 'paper' });
    await page.controller.updateBot({ ...app.bot()!, mode: 'live' });
    await page.controller.startBot('bot-1');
    expect(app.bot()!).toMatchObject({ status: 'running', activity: [], state: { lastTradeAt: 0 } });
  });
});

describe('another bot of the same account', () => {
  it('keeps its own log and trade time, and gives nothing to the bot that starts', async () => {
    const own = { id: 'own', timestamp: 1, kind: 'status', message: 'bots.events.sessionPaused' } as const;
    const other = { ...hourly({ status: 'paused', activity: [own] }), id: 'bot-2' };
    app = browser(hourly(), withLeftOver);
    const before = app.db.read();
    app.db.write({ ...before, bots: [other, ...before.bots] });
    const page = await app.openPage();
    await page.controller.startBot('bot-1', { continueRun: true });
    expect(app.bot('bot-2')).toEqual(other);
    expect(app.bot()!.activity.map((entry) => entry.id)).toEqual(['left-over']);
    expect(app.bot()!.state.lastTradeAt).toBe(Date.now());
  });
});
