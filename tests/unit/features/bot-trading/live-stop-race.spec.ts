/** A Stop, Pause, edit, fault or Delete while a window is starting a live bot or waiting for its signature. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { settleOrder } from '@/features/bot-trading/storage';
import type { BotDefinition } from '@/features/bot-trading/types';
import { browser, drawdownBot, interruptedBot, leftoverOrder } from './browser-window-fixtures';
import { smartExecutionBot } from './smart-execution-fixtures';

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

const outcome = (start: Promise<unknown>) =>
  start.then(
    () => 'started',
    () => 'refused'
  );
/** The control state and the goal that the ledger holds now. */
const stored = () => {
  const bot = app.bot();
  return bot && { status: bot.status, goal: bot.goalState };
};
const neverRan = { status: 'idle', sessionExpiresAt: 0 } as const;
const closedPage = { id: 'closed', timestamp: 1, kind: 'status', message: 'bots.events.sessionPaused' } as const;
const pausedByBrowser = { status: 'paused', activity: [closedPage] } satisfies Partial<BotDefinition>;
const NEW_START = {};
const CONTINUED = { continueRun: true } as const;

describe('a stop stored while this window waits for the wallet', () => {
  it.each([
    ['a new start', () => interruptedBot(neverRan), false, 'stopped'],
    ['a continued run', () => interruptedBot(), false, 'stopped'],
    ['a continued run whose goal is reset after the stop', () => drawdownBot(), true, 'idle'],
  ] as const)('refuses %s and signs nothing', async (_name, saved, reset, status) => {
    app = browser(saved());
    const here = app.open();
    const there = app.open();
    here.next.wallet = async () => {
      await there.storage.stopBot('bot-1');
      if (!reset) return;
      const { goalState: _ended, ...stopped } = app.bot()!;
      await there.storage.saveBot({ ...stopped, status: 'idle' }, { resetGoal: true });
    };
    const bot = app.bot()!;
    const start = await outcome(
      here.executor.authorize(bot, undefined, bot.status === 'idle' ? undefined : { endsAt: bot.sessionExpiresAt })
    );
    // What the scheduler does next in a session that started.
    if (start === 'started')
      await here.executor.execute(app.bot()!, { action: 'buy', amount: '1', reason: 'test' }).catch(() => undefined);
    expect({ start, status: app.bot()!.status, signed: here.sign.mock.calls.length }).toEqual({
      start: 'refused',
      status,
      signed: 0,
    });
  });
});

describe('two windows with the Bots page', () => {
  /** Start in one window, act in the other one during a wait, then let the first window's scheduler run. */
  async function race(
    bot: BotDefinition,
    wait: 'node' | 'wallet' | 'price',
    options: typeof NEW_START | typeof CONTINUED,
    act: (there: Awaited<ReturnType<typeof app.openPage>>['controller']) => Promise<unknown>
  ) {
    app = browser(bot);
    const here = await app.openPage();
    const there = await app.openPage();
    let decided: unknown;
    const action = async () => {
      await act(there.controller);
      decided = stored();
    };
    if (wait === 'node') here.reconnectsDuring(action);
    else here.next[wait] = action;
    const start = await outcome(here.controller.startBot('bot-1', options));
    await here.controller.tick();
    return { start, stored: stored(), decided, signed: here.sign.mock.calls.length };
  }
  const kept = (result: Awaited<ReturnType<typeof race>>, status: string | undefined) => {
    expect((result.decided as { status: string } | undefined)?.status).toBe(status);
    expect({ start: result.start, stored: result.stored, signed: result.signed }).toEqual({
      start: 'refused',
      stored: result.decided,
      signed: 0,
    });
  };

  it('keeps a Stop made while a new start waits for the node', async () => {
    kept(await race(interruptedBot(neverRan), 'node', NEW_START, (there) => there.stopBot('bot-1')), 'stopped');
  });

  it('keeps a Stop made while a continued run waits for the node', async () => {
    kept(await race(interruptedBot(), 'node', CONTINUED, (there) => there.stopBot('bot-1')), 'stopped');
  });

  it('keeps a Stop and a new goal made while a continued run waits for its price', async () => {
    kept(
      await race(drawdownBot(), 'price', CONTINUED, async (there) => {
        await there.stopBot('bot-1');
        await there.resetGoal('bot-1');
      }),
      'idle'
    );
  });

  it('keeps a Pause made while a continued run waits for the wallet', async () => {
    kept(await race(interruptedBot(), 'wallet', CONTINUED, (there) => there.pauseBot('bot-1')), 'paused');
  });

  it('keeps a Pause made while a run that was already paused by hand waits for the wallet', async () => {
    const firstPause = {
      id: 'first-pause',
      timestamp: Date.now() - 60_000,
      kind: 'status',
      message: 'bots.events.paused',
    } as const;
    const bot = interruptedBot({ status: 'paused', activity: [firstPause] });
    kept(await race(bot, 'wallet', CONTINUED, (there) => there.pauseBot('bot-1')), 'paused');
  });

  it('keeps a lower order limit that was set while a new start waits for the node', async () => {
    const limit = toCodec('0.5', 18);
    const result = await race(interruptedBot(neverRan), 'node', NEW_START, async (there) => {
      const edited = app.bot()!;
      edited.policy.maxTradeCodec['0xin'] = limit;
      await there.updateBot(edited);
    });
    expect(app.bot()!.policy.maxTradeCodec['0xin']).toBe(limit);
    kept(result, 'idle');
  });

  it('does not bring back a bot that was deleted while a new start waits for the node', async () => {
    kept(await race(interruptedBot(neverRan), 'node', NEW_START, (there) => there.deleteBot('bot-1')), undefined);
  });

  it.each([
    ['name', { name: 'New name' }],
    ['AI model', { model: 'cheap-model' }],
  ] as const)('keeps a new %s that was saved while a new start waits for the node', async (_name, edit) => {
    const result = await race(interruptedBot(neverRan), 'node', NEW_START, (there) =>
      there.updateBot({ ...app.bot()!, ...edit })
    );
    expect(app.bot()!).toMatchObject(edit);
    kept(result, 'idle');
  });

  it('does not continue a run on its own that another window stopped and gave a new goal', async () => {
    app = browser(drawdownBot());
    const here = await app.openPage();
    const there = await app.openPage();
    here.next.price = async () => {
      await there.controller.stopBot('bot-1');
      await there.controller.resetGoal('bot-1');
    };
    const continued = await here.controller.continueRuns();
    await here.controller.tick();
    expect({ continued, stored: stored(), signed: here.sign.mock.calls.length }).toEqual({
      continued: [],
      stored: { status: 'idle', goal: undefined },
      signed: 0,
    });
  });
});

describe('a fault that is stored while this window continues a run', () => {
  const flagged = (page: { sign: { mock: { calls: unknown[] } } }) => ({
    status: app.bot()!.status,
    signed: page.sign.mock.calls.length,
  });

  it('waits for the user when the page continues by itself and finds that a left-over order cost too much', async () => {
    app = browser(interruptedBot(), { orders: [leftoverOrder('submitted')], leftoverFee: '0.3' });
    const here = await app.openPage();
    const continued = await here.controller.continueRuns();
    await here.controller.tick();
    expect({ continued, ...flagged(here) }).toEqual({ continued: [], status: 'attention', signed: 0 });
  });

  it('is shown before the user continues over it', async () => {
    app = browser(interruptedBot(), { orders: [leftoverOrder('submitted')], leftoverFee: '0.3' });
    const here = await app.openPage();
    expect(await outcome(here.controller.startBot('bot-1', CONTINUED))).toBe('refused');
    await here.controller.tick();
    expect(flagged(here)).toEqual({ status: 'attention', signed: 0 });
    expect(here.controller.bots.value[0].status).toBe('attention');
    // Now the user has seen it and presses Continue again.
    expect(await outcome(here.controller.startBot('bot-1', CONTINUED))).toBe('started');
    expect(app.bot()!.status).toBe('running');
  });

  it('is on the page as soon as the start is refused, so the next press cannot be made without seeing it', async () => {
    app = browser(interruptedBot(), { orders: [leftoverOrder('submitted')], leftoverFee: '0.3' });
    const here = await app.openPage();
    expect(here.controller.bots.value[0].status).toBe('running');
    expect(await outcome(here.controller.startBot('bot-1', CONTINUED))).toBe('refused');
    // The scheduler has not read the list again.
    expect(here.controller.bots.value[0].status).toBe('attention');
  });

  it.each([
    ['by itself', 'continueRuns'],
    ['for the user', 'startBot'],
  ] as const)('of another window is kept when the page continues %s', async (_name, how) => {
    app = browser(interruptedBot());
    const here = await app.openPage();
    const there = await app.openPage();
    here.next.wallet = () => there.storage.saveBot({ ...app.bot()!, status: 'attention' });
    if (how === 'startBot') expect(await outcome(here.controller.startBot('bot-1', CONTINUED))).toBe('refused');
    else expect(await here.controller.continueRuns()).toEqual([]);
    await here.controller.tick();
    expect(flagged(here)).toEqual({ status: 'attention', signed: 0 });
  });
});

describe('a Pause that meets an order which was never sent', () => {
  /** What a page does by itself in the next minute. */
  const laterOn = async (pages: Array<Awaited<ReturnType<typeof app.openPage>>>) => {
    const signed = () => pages.reduce((sum, page) => sum + page.sign.mock.calls.length, 0);
    const before = signed();
    const continued: string[] = [];
    vi.setSystemTime(Date.now() + 30_000);
    for (const page of pages) continued.push(...(await page.controller.continueRuns()));
    vi.setSystemTime(Date.now() + 30_000);
    for (const page of pages) await page.controller.tick();
    return { continued, status: app.bot()!.status, signedLater: signed() - before };
  };
  const staysPaused = { continued: [], status: 'paused', signedLater: 0 };

  it('is kept when it is pressed in this window, and the wallet window is then closed', async () => {
    app = browser(interruptedBot());
    const here = await app.openPage();
    await here.controller.startBot('bot-1', CONTINUED);
    here.next.signature = async () => {
      await here.controller.pauseBot('bot-1');
      throw new Error('Cancelled');
    };
    await here.controller.tick();
    expect(app.db.read().orders).toMatchObject([{ status: 'failed', unbroadcast: true }]);
    expect(await laterOn([here])).toEqual(staysPaused);
  });

  it('meets no such order when the chain refused a sent one: that stays an error in the log', () => {
    const order = leftoverOrder('submitted');
    const ledger = { bots: [interruptedBot()], orders: [order] };
    settleOrder(ledger, order.id, {
      success: false,
      outputCodec: '0',
      actualFeeCodec: toCodec('0.1', 18),
      finalized: {
        blockHash: `0x${'2'.repeat(64)}`,
        blockNumber: 43,
        extrinsicIndex: 0,
        txHash: order.txHash!,
        signedEnvelopeDigest: order.signedEnvelopeDigest!,
      },
    });
    expect(ledger.bots[0].activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.transaction' });
  });

  it('is kept when the wallet window is closed before the Pause is stored', async () => {
    app = browser(interruptedBot());
    const here = await app.openPage();
    await here.controller.startBot('bot-1', CONTINUED);
    let closeWallet!: () => void;
    const asked = new Promise<void>((opened) => {
      here.next.signature = () =>
        new Promise((_signed, refuse) => {
          closeWallet = () => refuse(new Error('Cancelled'));
          opened();
        });
    });
    const trading = here.controller.tick();
    await asked;
    const order = () => app.db.read().orders[0];
    // The Pause has read the bot; the order is cancelled in the ledger before the Pause is written.
    here.next.save = async () => {
      vi.setSystemTime(Date.now() + 1);
      closeWallet();
      for (let turn = 0; turn < 200 && order().status !== 'failed'; turn++) await new Promise((r) => setTimeout(r));
      expect(order()).toMatchObject({ status: 'failed', unbroadcast: true });
    };
    await here.controller.pauseBot('bot-1');
    await trading;
    expect(await laterOn([here])).toEqual(staysPaused);
    // The log says that the order was skipped. That is no word of the user or the browser about the run.
    expect(app.bot()!.activity.find((entry) => entry.id === order().id)).toMatchObject({
      kind: 'hold',
      message: 'bots.events.sessionPaused',
    });
  });

  it('ends the run when it is pressed in another window and the order is then signed', async () => {
    app = browser(interruptedBot());
    const here = await app.openPage();
    const there = await app.openPage();
    await here.controller.startBot('bot-1', CONTINUED);
    here.next.signature = () => there.controller.pauseBot('bot-1');
    await here.controller.tick();
    expect(app.db.read().orders).toMatchObject([{ status: 'failed', unbroadcast: true }]);
    // A fault cannot replace the manual pause marker or authorize a retry in either window.
    expect(await laterOn([here, there])).toEqual(staysPaused);
    expect(app.bot()!.activity.find((entry) => entry.kind === 'status')?.message).toBe('bots.events.paused');
  });

  it.each([
    ['still counted as running', {}],
    ['was paused by the browser', pausedByBrowser],
  ] as const)(
    'is kept while a reloaded page continues a run that %s, with an order left over',
    async (_name, changes) => {
      app = browser(interruptedBot(changes), { orders: [leftoverOrder('reserved')] });
      const here = await app.openPage();
      const there = await app.openPage();
      here.reconnectsDuring(() => there.controller.pauseBot('bot-1'));
      expect(await outcome(here.controller.startBot('bot-1', CONTINUED))).toBe('refused');
      await here.controller.tick();
      expect(await laterOn([here, there])).toEqual(staysPaused);
      expect(here.sign).not.toHaveBeenCalled();
    }
  );
});

describe('a Smart bot that its owner continues after the browser paused it', () => {
  const smart = () => browser({ ...smartExecutionBot(Date.now()), ...pausedByBrowser });

  it.each([
    ['Pause', 'node', 'pauseBot', 'paused'],
    ['Pause', 'wallet', 'pauseBot', 'paused'],
    ['Stop', 'node', 'stopBot', 'stopped'],
  ] as const)('keeps a %s in another window while it waits for the %s', async (_name, wait, press, status) => {
    app = smart();
    const here = await app.openPage();
    const there = await app.openPage();
    const act = () => there.controller[press]('bot-1');
    if (wait === 'node') here.reconnectsDuring(act);
    else here.next.wallet = act;
    const start = await outcome(here.controller.startBot('bot-1', CONTINUED));
    expect({ start, status: app.bot()!.status }).toEqual({ start: 'refused', status });
  });

  it('keeps a second Pause of a run that was already paused by hand', async () => {
    const firstPause = { ...closedPage, id: 'first', message: 'bots.events.paused' };
    app = browser({ ...smartExecutionBot(Date.now()), status: 'paused', activity: [firstPause] });
    const here = await app.openPage();
    const there = await app.openPage();
    here.reconnectsDuring(() => there.controller.pauseBot('bot-1'));
    const start = await outcome(here.controller.startBot('bot-1', CONTINUED));
    expect({ start, status: app.bot()!.status }).toEqual({ start: 'refused', status: 'paused' });
  });

  it('runs again when nothing interrupts', async () => {
    app = smart();
    const here = await app.openPage();
    await here.controller.startBot('bot-1', CONTINUED);
    expect(app.bot()!.status).toBe('running');
  });
});

describe('a run that another window paused', () => {
  it('stays paused when the window that ran it closes a moment later', async () => {
    app = browser(interruptedBot());
    const here = await app.openPage();
    const there = await app.openPage();
    await here.controller.startBot('bot-1', CONTINUED);
    await there.controller.pauseBot('bot-1');
    // This window has not looked at the ledger since. Closing it pauses what it ran.
    window.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(() => expect(here.controller.sessionActiveIds.value).toEqual([]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const continued = await there.controller.continueRuns();
    await there.controller.tick();
    expect({ continued, status: app.bot()!.status, signed: there.sign.mock.calls.length }).toEqual({
      continued: [],
      status: 'paused',
      signed: 0,
    });
  });
});

describe('a start that nothing interrupts', () => {
  it.each([
    ['a new start', neverRan, NEW_START],
    ['a new start after a stop', { status: 'stopped', sessionExpiresAt: 0 } as const, NEW_START],
    ['a continued run', {}, CONTINUED],
  ] as const)('trades after %s', async (_name, changes, options) => {
    app = browser(interruptedBot(changes));
    const here = await app.openPage();
    await here.controller.startBot('bot-1', options);
    await here.controller.tick();
    expect(app.bot()).toMatchObject({ status: 'running', portfolio: { trades: 1 } });
    expect(here.sign).toHaveBeenCalledOnce();
  });

  it.each([
    ['a new start', NEW_START, 24],
    ['a continued run', CONTINUED, 6],
  ] as const)('ends %s of a paused bot when it should', async (_name, options, hours) => {
    app = browser(interruptedBot({ status: 'paused' }));
    const here = await app.openPage();
    await here.controller.startBot('bot-1', options);
    expect(app.bot()!.sessionExpiresAt).toBe(Date.now() + hours * 3_600_000);
  });

  it('records and shows why an order failed', async () => {
    app = browser(interruptedBot());
    const here = await app.openPage();
    await here.controller.startBot('bot-1', CONTINUED);
    here.next.signature = async () => {
      throw new Error('bots.errors.wallet');
    };
    await here.controller.tick();
    expect(app.bot()!.status).toBe('attention');
    expect(app.bot()!.activity).toContainEqual(
      expect.objectContaining({ kind: 'error', message: 'bots.errors.wallet' })
    );
    expect(here.controller.error.value).toBe('bots.errors.wallet');
  });

  it('keeps the pause even when this window holds the account and the other cannot finish a Stop', async () => {
    app = browser(interruptedBot());
    const here = await app.openPage();
    const there = await app.openPage();
    here.next.wallet = () => there.controller.stopBot('bot-1').catch(() => undefined);
    await expect(here.controller.startBot('bot-1', CONTINUED)).rejects.toThrow('bots.errors.session');
    expect(there.controller.error.value).toBe('bots.errors.busy');
    expect(app.bot()!.status).toBe('paused');
    expect(app.bot()!.activity.find((entry) => entry.kind === 'status')?.message).toBe('bots.events.paused');
    expect(await here.controller.continueRuns()).toEqual([]);
    await here.controller.tick();
    expect(here.sign).not.toHaveBeenCalled();
  });
});
