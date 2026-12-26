/** A late answer of an AI provider must not undo what the user decided meanwhile, nor cause another paid request. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { BotDefinition } from '@/features/bot-trading/types';
import { browser, drawdownBot, interruptedBot } from './browser-window-fixtures';

vi.mock('@polkadot/util-crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@polkadot/util-crypto')>()),
  cryptoWaitReady: async () => true,
  sha256AsU8a: () => new Uint8Array(32),
}));

const MINUTE = 60_000;
let app: ReturnType<typeof browser>;
beforeEach(() => {
  // Promises run normally; the scheduler runs only when a test calls it.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval'], now: Date.UTC(2026, 11, 15, 14, 7) });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(() => {
  app.close();
  vi.useRealTimers();
});

/** A paper bot that asks its AI provider once a minute. */
function paperAiBot(changes: Partial<BotDefinition> = {}): BotDefinition {
  const bot = interruptedBot(changes);
  return {
    ...bot,
    mode: 'paper',
    account: 'paper',
    network: 'paper',
    model: 'test-model',
    strategy: { ...bot.strategy, kind: 'ai', prompt: 'Trade carefully.' },
  };
}
const connect = async (bot: BotDefinition) => {
  app = browser(bot);
  const here = await app.openPage();
  const there = await app.openPage();
  await here.controller.connectProvider('bot-1', { key: 'unit-test' } as unknown as Parameters<
    typeof here.controller.connectProvider
  >[1]);
  return { here, there };
};
const neverRan = { status: 'idle', sessionExpiresAt: 0 } as const;
const paused = { status: 'paused' } as const;
const controls = [
  ['Stop', 'stopped', 'stopBot'],
  ['Pause', 'paused', 'pauseBot'],
] as const;

describe.each(controls)('%s in another window', (_name, status, press) => {
  it.each([
    ['a new start', neverRan, {}],
    ['a continued run', paused, { continueRun: true }],
  ] as const)('is kept while %s waits for the node', async (_start, changes, options) => {
    const { here, there } = await connect(paperAiBot(changes));
    here.reconnectsDuring(() => there.controller[press]('bot-1'));
    const start = await here.controller.startBot('bot-1', options).then(
      () => 'started',
      () => 'refused'
    );
    await here.controller.tick();
    expect({ start, status: app.bot()!.status, paid: here.propose.mock.calls.length }).toEqual({
      start: 'refused',
      status,
      paid: 0,
    });
  });

  it('is kept when it comes just before the scheduler stores its evaluation', async () => {
    const { here, there } = await connect(paperAiBot(paused));
    await here.controller.startBot('bot-1', { continueRun: true });
    here.next.save = () => there.controller[press]('bot-1');
    await here.controller.tick();
    // This answer was already paid for when the user pressed the button.
    const paid = here.propose.mock.calls.length;
    for (let minute = 0; minute < 3; minute++) {
      vi.setSystemTime(Date.now() + MINUTE);
      await here.controller.tick();
    }
    expect({ status: app.bot()!.status, paidLater: here.propose.mock.calls.length - paid }).toEqual({
      status,
      paidLater: 0,
    });
    expect(here.controller.sessionActiveIds.value).toEqual([]);
  });

  it('is kept while this window waits for a suggested strategy', async () => {
    const { here, there } = await connect(paperAiBot(paused));
    await here.controller.startBot('bot-1', { continueRun: true });
    here.next.save = () => there.controller[press]('bot-1');
    await here.controller.suggestStrategy('bot-1').catch(() => undefined);
    await here.controller.tick();
    expect({ status: app.bot()!.status, paidLater: here.propose.mock.calls.length }).toEqual({ status, paidLater: 0 });
  });
});

describe('an edit in another window', () => {
  it('keeps an edit that arrives just before the start is written', async () => {
    const { here, there } = await connect(paperAiBot(neverRan));
    here.next.save = () => there.controller.updateBot({ ...app.bot()!, name: 'Another name' });
    await expect(here.controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
    await here.controller.tick();
    expect(app.bot()).toMatchObject({ ...neverRan, name: 'Another name' });
    expect(here.propose).not.toHaveBeenCalled();
  });

  it('ends the paused run when the other window switches to live and back to paper', async () => {
    const bot = paperAiBot(paused);
    const { here, there } = await connect(bot);
    await there.controller.updateBot({ ...app.bot()!, mode: 'live' });
    expect(app.bot()).toMatchObject({ mode: 'live', ...neverRan });
    await there.controller.updateBot({ ...app.bot()!, mode: 'paper' });
    expect(app.bot()).toMatchObject({ mode: 'paper', ...neverRan });
    expect(here.controller.bots.value[0]).toMatchObject({ ...paused, sessionExpiresAt: bot.sessionExpiresAt });

    await expect(here.controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.runEnded');
    vi.setSystemTime(Date.now() + MINUTE);
    await here.controller.tick();
    expect(app.bot()).toMatchObject(neverRan);
    expect(here.controller.sessionActiveIds.value).toEqual([]);
    expect(here.propose).not.toHaveBeenCalled();
    expect(here.sign).not.toHaveBeenCalled();

    await here.controller.startBot('bot-1');
    expect(app.bot()).toMatchObject({ status: 'running', sessionExpiresAt: Date.now() + bot.policy.sessionDurationMs });
    await here.controller.tick();
    expect(here.propose).toHaveBeenCalledTimes(1);
  });

  it.each(['idle', 'stopped'] as const)('refuses Continue on an older %s record with time left', async (status) => {
    const bot = paperAiBot({ status });
    const { here } = await connect(bot);
    expect(bot.sessionExpiresAt).toBeGreaterThan(Date.now());
    await expect(here.controller.startBot('bot-1', { continueRun: true })).rejects.toThrow('bots.errors.runEnded');
    await here.controller.tick();
    expect(app.bot()).toEqual(bot);
    expect(here.controller.sessionActiveIds.value).toEqual([]);
    expect(here.propose).not.toHaveBeenCalled();
  });

  it('is kept while a new start waits for the node, and the old provider is not asked', async () => {
    const { here, there } = await connect(paperAiBot(neverRan));
    const edit = { provider: 'custom', model: 'new-model', endpoint: 'https://new.example/decide' } as const;
    here.reconnectsDuring(() => there.controller.updateBot({ ...app.bot()!, ...edit }));
    await expect(here.controller.startBot('bot-1')).rejects.toThrow('bots.errors.session');
    await here.controller.tick();
    expect(app.bot()!).toMatchObject({ ...edit, status: 'idle' });
    expect(here.propose).not.toHaveBeenCalled();
  });
});

describe('a suggestion that arrives after the user decided something else', () => {
  /** What this page does by itself in the next minutes. */
  async function laterOn(page: Awaited<ReturnType<typeof app.openPage>>) {
    const signed = page.sign.mock.calls.length;
    const continued = await page.controller.continueRuns();
    for (let minute = 0; minute < 2; minute++) {
      vi.setSystemTime(Date.now() + MINUTE);
      await page.controller.tick();
    }
    return { continued, status: app.bot()?.status, signed: page.sign.mock.calls.length - signed };
  }

  it.each([
    ['live', 'this window'],
    ['live', 'the other window'],
    ['paper', 'this window'],
    ['paper', 'the other window'],
  ] as const)('keeps a Pause of a running %s bot in %s', async (mode, where) => {
    const bot = interruptedBot(paused);
    const { here, there } = await connect(mode === 'live' ? bot : { ...bot, mode, account: 'paper', network: 'paper' });
    await here.controller.startBot('bot-1', { continueRun: true });
    here.next.suggestion = () => (where === 'this window' ? here : there).controller.pauseBot('bot-1');
    await here.controller.suggestStrategy('bot-1').catch(() => undefined);
    expect(await laterOn(here)).toEqual({ continued: [], status: 'paused', signed: 0 });
  });

  it.each([
    ['a new goal', 'idle', '10'],
    ['a lower order limit', 'stopped', '0.5'],
  ] as const)('leaves a live bot stopped, with %s', async (change, status, limit) => {
    const { here, there } = await connect(drawdownBot(paused));
    // The bot runs in the other window; this one only asks for a suggestion.
    await there.controller.startBot('bot-1', { continueRun: true });
    here.next.suggestion = async () => {
      await there.controller.stopBot('bot-1');
      if (change === 'a new goal') return there.controller.resetGoal('bot-1');
      const edited = app.bot()!;
      edited.policy.maxTradeCodec['0xin'] = toCodec(limit, 18);
      return there.controller.updateBot(edited);
    };
    await here.controller.suggestStrategy('bot-1').catch(() => undefined);
    const kept = app.bot()!.policy.maxTradeCodec['0xin'];
    expect({ limit: kept, ...(await laterOn(here)) }).toEqual({
      limit: toCodec(limit, 18),
      continued: [],
      status,
      signed: 0,
    });
  });

  it('does not bring back a deleted bot', async () => {
    const { here, there } = await connect(interruptedBot(neverRan));
    here.next.suggestion = () => there.controller.deleteBot('bot-1');
    await here.controller.suggestStrategy('bot-1').catch(() => undefined);
    expect(app.db.read().bots).toEqual([]);
  });

  it('adds the cost of the request to the bot as it is now', async () => {
    const { here, there } = await connect(paperAiBot(neverRan));
    here.next.suggestion = () => there.controller.updateBot({ ...app.bot()!, name: 'New name' });
    await here.controller.suggestStrategy('bot-1');
    expect(app.bot()!).toMatchObject({
      name: 'New name',
      apiUsage: { requests: 1, inputTokens: 100, outputTokens: 10 },
    });
  });
});

describe('two suggestions at the same time', () => {
  it('are both counted, also when the second window asks during the wait of the first', async () => {
    const { here, there } = await connect(interruptedBot(neverRan));
    await there.controller.connectProvider('bot-1', { key: 'unit-test' } as unknown as Parameters<
      typeof there.controller.connectProvider
    >[1]);
    here.next.suggestion = () => there.controller.suggestStrategy('bot-1');
    await here.controller.suggestStrategy('bot-1');
    expect(app.bot()!.apiUsage).toEqual({ requests: 2, inputTokens: 200, outputTokens: 20 });
  });
});

describe('a paper AI run that nothing interrupts', () => {
  it('asks once per interval and stores every evaluation', async () => {
    const { here } = await connect(paperAiBot(neverRan));
    await here.controller.startBot('bot-1');
    await here.controller.tick();
    vi.setSystemTime(Date.now() + MINUTE);
    await here.controller.tick();
    expect(here.propose).toHaveBeenCalledTimes(2);
    expect(app.bot()!).toMatchObject({ status: 'running', apiUsage: { requests: 2 } });
  });
});
