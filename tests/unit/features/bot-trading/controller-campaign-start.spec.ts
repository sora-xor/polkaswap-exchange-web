/**
 * A discovery campaign that starts while the computer sleeps, in a hidden tab, without a connection, or with a step
 * that fails after the wallet was unlocked. The start is no sign of life: recorded as one, it would hide a sleep from a tick that is
 * working on another bot's order, decided before the sleep.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { createBotTradingController } from '@/features/bot-trading/controller';
import type { BotDefinition, BotOrder } from '@/features/bot-trading/types';
import { executionBot, executionStatus } from './execution-fixtures';

const mark = vi.hoisted(() => ({ read: vi.fn() }));
vi.unmock('@polkadot/util-crypto');
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: { signer: null } }));
vi.mock('@/features/agent-trading', () => ({ installPolkaswapAgentApi: vi.fn() }));
vi.mock('@/features/bot-trading/live', () => ({ createBotLiveExecutor: vi.fn() }));
vi.mock('@/features/bot-trading/history', () => ({ fetchBotHistory: vi.fn() }));
vi.mock('@/features/bot-trading/campaign-mark', () => ({ readFinalizedDiscoveryCampaignMark: mark.read }));

const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 24, 9);
const clone = <T>(value: T): T => structuredClone(value);
let controller: ReturnType<typeof createBotTradingController>;
const hidden = (value: boolean) => Object.defineProperty(document, 'hidden', { configurable: true, value });

beforeEach(() => hidden(false));
afterEach(() => {
  controller.dispose();
  vi.restoreAllMocks();
});

/** Something a test holds back until it lets it go on. */
function gate() {
  let open!: () => void;
  let arrive!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  const reached = new Promise<void>((resolve) => (arrive = resolve));
  return {
    reached,
    release: open,
    pass: async () => {
      arrive();
      await opened;
    },
  };
}

/**
 * A fixed-schedule bot and a paused one-bot campaign of the same built-in wallet. With `created` false the reviewed
 * campaign is not stored yet, so the start creates it, and the page's list does not know it before the last read.
 */
function setup(created = true) {
  let now = START;
  // A new campaign is checked against the format of a real network.
  const network = created ? executionBot().network : `0x${'d'.repeat(64)}`;
  const base = { ...executionBot(), network };
  const ordinary: BotDefinition = {
    ...base,
    status: 'idle',
    sessionExpiresAt: 0,
    strategy: { ...base.strategy, intervalMs: DAY },
    policy: { ...base.policy, sessionDurationMs: DAY },
  };
  const member: BotDefinition = {
    ...executionBot(),
    network,
    id: 'member-1',
    status: 'paused',
    sessionExpiresAt: 0,
    discoveryCampaignId: 'campaign-1',
  };
  let bots = [ordinary, member];
  const campaign = {
    id: 'campaign-1',
    botIds: [member.id],
    account: member.account,
    network: member.network,
    status: 'paused',
    denominator: '1',
    consent: { [member.id]: 'reviewed' },
    sharedCapXorCodec: toCodec('100', 18),
    openingBlockNumber: 1,
    progress: { [member.id]: { outcome: 'active', maxDrawdownPercent: '5' } },
    grant: undefined as { id: string; expiresAt: number } | undefined,
  };
  mark.read.mockImplementation(async () => ({
    network: member.network,
    blockHash: `0x${'a'.repeat(64)}`,
    blockNumber: 2,
    timestampMs: now,
    denominator: '1',
    values: {
      [member.id]: {
        currentOutputCodec: created ? '0' : toCodec('20', 18),
        holdOutputCodec: created ? '0' : toCodec('20', 18),
        capitalXorCodec: '0',
      },
    },
  }));
  const status = executionStatus();
  status.node.genesisHash = network;
  status.wallet.source = 'sora';
  /** What happened to the campaign's grant, in order. */
  const events: string[] = [];
  let signal: ReturnType<typeof gate> | undefined;
  let running: ReturnType<typeof gate> | undefined;
  let lastRead: Error | undefined;
  let stored = true;
  const memberStatus = (next: BotDefinition['status']) => {
    bots = bots.map((bot) => (bot.id === member.id ? { ...bot, status: next } : bot));
  };
  const storage = {
    listBots: vi.fn(async () => clone(bots)),
    listOrders: vi.fn(async (_id?: string) => [] as BotOrder[]),
    saveBot: vi.fn(async (bot: BotDefinition) => {
      bots = bots.filter((item) => item.id !== bot.id).concat(clone(bot));
      // The save of the signal, right before the order is handed to the executor. It is written in its turn, and
      // the tick hears of it only when the test says so.
      if (bot.id === ordinary.id && bot.activity[0]?.kind === 'hold') await signal?.pass();
    }),
    createCampaign: vi.fn(async () => void (stored = true)),
    listCampaigns: vi.fn(async () => {
      const listed = stored ? [clone(campaign)] : [];
      // The read that ends a campaign start, after the unlock. It answers with what it read before the wait.
      if (campaign.status === 'running' && events.at(-1) === 'unlocked') {
        await running?.pass();
        if (lastRead) throw lastRead;
      }
      return listed;
    }),
    grantCampaign: vi.fn(),
    pauseCampaign: vi.fn(async (_id: string) => {
      campaign.status = 'paused';
      campaign.grant = undefined;
      memberStatus('paused');
      events.push('paused in storage');
    }),
    closeCampaign: vi.fn(),
    recordCampaignMark: vi.fn(async () => clone(campaign)),
  };
  const live = {
    authorize: vi.fn(async (bot: BotDefinition) => {
      await storage.saveBot({ ...bot, status: 'running', sessionExpiresAt: now + bot.policy.sessionDurationMs });
    }),
    /** As the executor does it: the grant is stored and the members run. */
    authorizeCampaign: vi.fn(async (_id: string, password: string) => {
      if (password !== 'password') throw new Error('bots.errors.wallet');
      campaign.status = 'running';
      campaign.grant = { id: 'grant-1', expiresAt: now + DAY };
      memberStatus('running');
      events.push('unlocked');
    }),
    stopCampaign: vi.fn(async () => {
      // Taking the grant back is a write of its own, which the start has to wait for.
      await Promise.resolve();
      campaign.status = 'paused';
      campaign.grant = undefined;
      memberStatus('paused');
      events.push('taken back');
    }),
    execute: vi.fn(async () => undefined),
    reconcile: vi.fn(async () => undefined),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  const deps = {
    agent: { status: () => status, ready: async () => status, assets: async () => [], planSwap: vi.fn() },
    storage,
    live,
    market: vi.fn(async () => ({ timestamp: now, close: '2', feeClose: '1', guardedImpactPercent: '1' })),
    history: vi.fn(),
    identity: vi.fn(),
    ai: vi.fn(),
    now: () => now,
    isExternal: () => false,
    readAssetBalance: vi.fn(async () => toCodec('1000', 18)),
  };
  controller = createBotTradingController(deps as unknown as Parameters<typeof createBotTradingController>[0]);
  /** A reviewed start. It answers with the error's key when it is refused. `reviewed` runs just before it. */
  const start = async (password = 'password', reviewed: () => void = () => undefined) => {
    await controller.prepareDiscoveryCampaignResume(campaign.id);
    stored = created;
    reviewed();
    return controller.startDiscoveryCampaign(campaign.id, password).then(
      () => 'started',
      (failure: Error) => {
        events.push('refused');
        return failure.message;
      }
    );
  };
  return {
    live,
    storage,
    market: deps.market,
    events,
    campaign,
    start,
    bot: (id: string) => bots.find((item) => item.id === id)!,
    sleep: (ms: number) => {
      now += ms;
    },
    /** The read that ends the start fails. */
    failLastRead: (failure: Error) => {
      lastRead = failure;
    },
    /** A campaign start that stops in its last read, with nothing else going on. */
    async waiting() {
      running = gate();
      const result = start();
      await running.reached;
      return { start: result, running };
    },
    /** A tick that stops in the save of the ordinary bot's signal, and a campaign start that stops in its last read. */
    async bothWaiting() {
      await controller.startBot(ordinary.id, { password: 'password' });
      signal = gate();
      const tick = controller.tick();
      await signal.reached;
      running = gate();
      const result = start();
      await running.reached;
      return { tick, start: result, signal, running };
    },
  };
}

describe('a discovery campaign that starts while another bot works on an order', () => {
  it('starts, and the order goes on, when the page was awake', async () => {
    const h = setup();
    const waiting = await h.bothWaiting();
    h.sleep(60_000);
    waiting.running.release();
    expect(await waiting.start).toBe('started');
    waiting.signal.release();
    await waiting.tick;
    expect(h.live.stopCampaign).not.toHaveBeenCalled();
    expect(h.live.execute).toHaveBeenCalledOnce();
    expect([...controller.sessionActiveIds.value].sort()).toEqual(['bot-1', 'member-1']);
    expect(h.bot('member-1').status).toBe('running');
    expect(controller.error.value).toBe('');
  });

  it.each([
    ['its own read is the first thing to run after the computer wakes', false],
    ['the timer notices the sleep first', true],
  ])('is refused after a sleep when %s, and no order of the other bot goes through', async (_name, timerFirst) => {
    const h = setup();
    const waiting = await h.bothWaiting();
    expect(h.bot('member-1').status).toBe('running');
    h.sleep(60_001);
    // A timer tick during another tick does no work, and records that the page is awake again.
    if (timerFirst) await controller.tick();
    waiting.running.release();
    expect(await waiting.start).toBe('bots.errors.session');
    // The grant is taken back before the start answers.
    expect(h.events).toEqual(['unlocked', 'taken back', 'refused']);
    expect(h.campaign.status).toBe('paused');
    expect(h.bot('member-1').status).toBe('paused');
    waiting.signal.release();
    await waiting.tick;
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual([]);
    await vi.waitFor(() => expect(h.bot('bot-1').status).toBe('paused'));
    expect(h.bot('bot-1').activity[0].message).toBe('bots.events.sessionPaused');
  });

  it('starts again once the page is awake', async () => {
    const h = setup();
    const waiting = await h.bothWaiting();
    h.sleep(60_001);
    waiting.running.release();
    expect(await waiting.start).toBe('bots.errors.session');
    waiting.signal.release();
    await waiting.tick;
    // The tick above recorded the sleep. A new review and start, with no sleep in between, goes through.
    expect(await h.start()).toBe('started');
    expect(controller.sessionActiveIds.value).toEqual(['member-1']);
    expect(h.bot('member-1').status).toBe('running');
  });

  it('is no sign of life: a silence that passes one minute after the start still stops the other order', async () => {
    const h = setup();
    const waiting = await h.bothWaiting();
    h.sleep(55_000);
    waiting.running.release();
    expect(await waiting.start).toBe('started');
    h.sleep(6_000);
    waiting.signal.release();
    await waiting.tick;
    expect(h.live.execute).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual([]);
  });
});

describe('a discovery campaign start that cannot be completed', () => {
  it('is refused in a tab that was hidden meanwhile, and its grant is taken back', async () => {
    const h = setup();
    const waiting = await h.waiting();
    hidden(true);
    waiting.running.release();
    expect(await waiting.start).toBe('bots.errors.session');
    expect(h.events).toEqual(['unlocked', 'taken back', 'refused']);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot('member-1').status).toBe('paused');
  });

  it('is refused when the page was closed meanwhile, and its grant is taken back', async () => {
    const h = setup();
    const waiting = await h.waiting();
    controller.dispose();
    waiting.running.release();
    expect(await waiting.start).toBe('bots.errors.session');
    expect(h.events).toEqual(['unlocked', 'taken back', 'refused']);
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('takes the grant back when a read fails after the unlock', async () => {
    const h = setup();
    const waiting = await h.waiting();
    h.failLastRead(new Error('bots.errors.storage'));
    waiting.running.release();
    expect(await waiting.start).toBe('bots.errors.storage');
    expect(h.events).toEqual(['unlocked', 'taken back', 'refused']);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot('member-1').status).toBe('paused');
    // The page shows what is stored.
    expect(controller.bots.value.find((bot) => bot.id === 'member-1')?.status).toBe('paused');
  });

  it('does not overwrite a pause of the campaign that is pressed during the last read', async () => {
    const h = setup();
    const waiting = await h.bothWaiting();
    // The read answers with the running campaign, as it was before the pause.
    const paused = controller.pauseDiscoveryCampaign('campaign-1');
    await vi.waitFor(() => expect(h.campaign.status).toBe('paused'));
    waiting.running.release();
    expect(await waiting.start).toBe('bots.errors.session');
    await paused;
    expect(controller.sessionActiveIds.value).toEqual(['bot-1']);
    expect(h.bot('member-1').status).toBe('paused');
    waiting.signal.release();
    await waiting.tick;
  });

  it.each([
    ['is refused as before when the second try takes the grant back', 1, 'bots.errors.session', 'paused'],
    ['says that storage failed when the grant could not be taken back', 2, 'bots.errors.storage', 'running'],
  ])('%s', async (_name, failures, answer, status) => {
    const h = setup();
    const waiting = await h.waiting();
    for (let i = 0; i < failures; i++) h.live.stopCampaign.mockRejectedValueOnce(new Error('db failed'));
    hidden(true);
    waiting.running.release();
    expect(await waiting.start).toBe(answer);
    expect(h.live.stopCampaign.mock.calls).toEqual([['campaign-1'], ['campaign-1']]);
    expect(h.campaign.status).toBe(status);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(controller.error.value).toBe(answer);
  });

  it('leaves a campaign alone that it could not unlock', async () => {
    const h = setup();
    expect(await h.start('wrong')).toBe('bots.errors.wallet');
    expect(h.live.stopCampaign).not.toHaveBeenCalled();
    expect(h.events).toEqual(['refused']);
  });
});

describe('a discovery campaign start that loses its connection or its page', () => {
  const connection = (online: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
  /** Each one is over before the start looks again: the browser says that it is online at every look. */
  const lost = [
    ['the connection was lost and is back', ['offline', 'online']],
    ['the page was put away and is back', ['pagehide', 'pageshow']],
  ] as const;
  const dispatch = (events: readonly string[]) => events.forEach((name) => window.dispatchEvent(new Event(name)));

  it('is refused at once without a connection', async () => {
    const h = setup();
    await controller.initialize();
    const answer = await h.start('password', () => {
      connection(false);
      mark.read.mockClear();
    });
    expect(answer).toBe('bots.errors.session');
    expect(mark.read).not.toHaveBeenCalled();
    expect(h.live.authorizeCampaign).not.toHaveBeenCalled();
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it.each(lost)('is refused before the wallet is unlocked when %s', async (_name, events) => {
    const h = setup();
    await controller.initialize();
    const read = mark.read.getMockImplementation()!;
    const answer = await h.start('password', () =>
      mark.read.mockImplementationOnce(async () => {
        dispatch(events);
        return read();
      })
    );
    expect(answer).toBe('bots.errors.session');
    expect(navigator.onLine).toBe(true);
    expect(h.live.authorizeCampaign).not.toHaveBeenCalled();
    // Nothing was granted, so there is nothing to take back.
    expect(h.live.stopCampaign).not.toHaveBeenCalled();
    expect(h.events).toEqual(['refused']);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot('member-1').status).toBe('paused');
    // A new start goes through.
    expect(await h.start()).toBe('started');
  });

  it('leaves a new campaign that was stored before that paused, and shows it', async () => {
    const h = setup(false);
    await controller.initialize();
    const create = h.storage.createCampaign.getMockImplementation()!;
    h.storage.createCampaign.mockImplementationOnce(async () => {
      dispatch(['offline', 'online']);
      return create();
    });
    expect(await h.start()).toBe('bots.errors.session');
    expect(h.storage.createCampaign).toHaveBeenCalledOnce();
    expect(h.live.authorizeCampaign).not.toHaveBeenCalled();
    expect(controller.discoveryCampaigns.value).toMatchObject([{ id: 'campaign-1', status: 'paused' }]);
  });

  it.each(lost)('is refused after the unlock when %s during the last read', async (_name, events) => {
    const h = setup();
    await controller.initialize();
    const waiting = await h.waiting();
    dispatch(events);
    waiting.running.release();
    expect(await waiting.start).toBe('bots.errors.session');
    expect(navigator.onLine).toBe(true);
    expect(h.events).toEqual(['unlocked', 'taken back', 'refused']);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot('member-1').status).toBe('paused');
  });

  it.each([
    ['before the unlock', false, ['refused']],
    ['during the last read', true, ['unlocked', 'taken back', 'refused']],
  ])('is refused when the browser says that it is offline %s, also without an event', async (_name, late, events) => {
    const h = setup();
    if (late) {
      const waiting = await h.waiting();
      connection(false);
      waiting.running.release();
      expect(await waiting.start).toBe('bots.errors.session');
    } else {
      const read = mark.read.getMockImplementation()!;
      const goOffline = async () => {
        connection(false);
        return read();
      };
      expect(await h.start('password', () => mark.read.mockImplementationOnce(goOffline))).toBe('bots.errors.session');
    }
    expect(h.events).toEqual(events);
    expect(controller.sessionActiveIds.value).toEqual([]);
  });

  it('starts when the connection was lost only before it', async () => {
    const h = setup();
    await controller.initialize();
    expect(await h.start('password', () => dispatch(['offline', 'online', 'pagehide', 'pageshow']))).toBe('started');
    expect(controller.sessionActiveIds.value).toEqual(['member-1']);
  });

  it('listens for both events until the page closes, and pauses a run at each', async () => {
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const listeners = (calls: unknown[][]) =>
      calls.filter(([name]) => name === 'pagehide' || name === 'offline').map(([name, handler]) => [name, handler]);
    const h = setup();
    await controller.initialize();
    for (const name of ['offline', 'pagehide']) {
      await controller.startBot('bot-1', { password: 'password' });
      dispatch([name]);
      expect(controller.sessionActiveIds.value).toEqual([]);
      await vi.waitFor(() => expect(h.bot('bot-1').status).toBe('paused'));
    }
    controller.dispose();
    expect(listeners(added.mock.calls)).toHaveLength(2);
    expect(listeners(removed.mock.calls)).toEqual(listeners(added.mock.calls));
  });
});

describe('a new discovery campaign whose last read is slow', () => {
  it('runs its bots only after that read, and a pause of the tab then takes its grant back', async () => {
    const h = setup(false);
    await controller.initialize();
    const waiting = await h.waiting();
    expect(h.storage.createCampaign).toHaveBeenCalledOnce();
    expect(controller.sessionActiveIds.value).toEqual([]);
    waiting.running.release();
    expect(await waiting.start).toBe('started');
    expect(controller.sessionActiveIds.value).toEqual(['member-1']);
    expect(controller.discoveryCampaigns.value).toMatchObject([{ id: 'campaign-1', status: 'running' }]);
    expect(h.live.stopCampaign).not.toHaveBeenCalled();
    // The tab finds the campaign of the bot through its own list.
    window.dispatchEvent(new Event('offline'));
    expect(h.live.stopCampaign).toHaveBeenCalledWith('campaign-1');
    await vi.waitFor(() => expect(h.campaign.status).toBe('paused'));
  });

  it('runs no bot before all its reads are done, and takes the grant back when the last list of bots fails', async () => {
    const h = setup(false);
    const seen: string[][] = [];
    const watched = <T extends unknown[], R>(read: (...args: T) => Promise<R>, fail = false) => {
      return async (...args: T) => {
        if (h.events.at(-1) === 'unlocked') {
          seen.push([...controller.sessionActiveIds.value]);
          if (fail) throw new Error('bots.errors.stale');
        }
        return read(...args);
      };
    };
    const bots = h.storage.listBots.getMockImplementation()!;
    h.storage.listCampaigns.mockImplementation(watched(h.storage.listCampaigns.getMockImplementation()!));
    h.storage.listBots.mockImplementation(watched(bots, true));
    expect(await h.start()).toBe('bots.errors.stale');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.events).toEqual(['unlocked', 'taken back', 'refused']);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.flat()).toEqual([]);
  });

  it.each([
    [
      'the read fails',
      (h: ReturnType<typeof setup>) => h.failLastRead(new Error('bots.errors.stale')),
      'bots.errors.stale',
    ],
    ['the tab is hidden meanwhile', () => void hidden(true), 'bots.errors.session'],
  ])('is refused, stays paused and is shown when %s', async (_name, during, answer) => {
    const h = setup(false);
    const waiting = await h.waiting();
    during(h);
    waiting.running.release();
    expect(await waiting.start).toBe(answer);
    expect(h.events).toEqual(['unlocked', 'taken back', 'refused']);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot('member-1').status).toBe('paused');
    expect(controller.discoveryCampaigns.value).toMatchObject([{ id: 'campaign-1', status: 'paused' }]);
  });

  it('is not paused by a late write of the pause that ended its earlier run', async () => {
    const h = setup();
    await controller.initialize();
    expect(await h.start()).toBe('started');
    const held = gate();
    const read = h.storage.listBots.getMockImplementation()!;
    // The pause of the tab reads the record, and hears of it only after the campaign runs again.
    h.storage.listBots.mockImplementationOnce(async () => {
      const listed = await read();
      await held.pass();
      return listed;
    });
    window.dispatchEvent(new Event('offline'));
    await held.reached;
    await vi.waitFor(() => expect(h.campaign.status).toBe('paused'));
    expect(await h.start()).toBe('started');
    held.release();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(h.bot('member-1').status).toBe('running');
    expect(controller.sessionActiveIds.value).toEqual(['member-1']);
  });
});

describe('what a campaign start leaves behind from an earlier run', () => {
  /** A start whose member has time to run, as the executor stores it. */
  const begin = async (h: ReturnType<typeof setup>) => {
    expect(await h.start()).toBe('started');
    await h.storage.saveBot({ ...h.bot('member-1'), sessionExpiresAt: START + DAY });
  };

  it('ends the run of failed order lists of its account', async () => {
    const h = setup();
    await controller.startBot('bot-1', { password: 'password' });
    const failing = () => h.storage.listOrders.mockRejectedValueOnce(new Error('bots.errors.storage'));
    for (let i = 0; i < 2; i++) {
      failing();
      await controller.tick();
      h.sleep(20_000);
    }
    await begin(h);
    // The mark of the campaign reads the list first. The turn of the other bot, which comes next, cannot read it:
    // the third failure in 40 seconds, but the first one since the start.
    h.storage.listOrders.mockResolvedValueOnce([]);
    failing();
    await controller.tick();
    expect(h.storage.recordCampaignMark).toHaveBeenCalledOnce();
    expect(h.bot('bot-1').status).toBe('running');
    expect(controller.sessionActiveIds.value).toEqual(['bot-1', 'member-1']);
    expect(controller.error.value).toBe('');
  });

  it.each([
    ['is paused', (h: ReturnType<typeof setup>) => (void h, controller.pauseDiscoveryCampaign('campaign-1'))],
    [
      'could not be closed',
      (h: ReturnType<typeof setup>) => {
        h.storage.closeCampaign.mockRejectedValueOnce(new Error('bots.errors.pending'));
        return expect(controller.closeDiscoveryCampaign('campaign-1')).rejects.toThrow('bots.errors.pending');
      },
    ],
  ] as const)('takes the cooldown of a member from the ledger after a campaign that %s', async (_name, end) => {
    const h = setup();
    await controller.initialize();
    h.bot('member-1').strategy.intervalMs = 100 * 6_000;
    let block = 1_000;
    const orders: number[] = [];
    h.live.execute.mockImplementation((async ({ id }: BotDefinition) => {
      orders.push(block);
      // The campaign ends while the second order is on its way. The order is final a moment later.
      if (orders.length === 2) await end(h);
      const stored = h.bot(id);
      stored.portfolio.trades += 1;
      stored.state.lastTradeAt = START + (block - 1_000) * 6_000;
    }) as never);
    const blocks = async (last: number) => {
      for (; block < last;) {
        h.sleep(6_000);
        block += 1;
        await controller.tick(block);
      }
    };
    await begin(h);
    await controller.tick(block);
    await blocks(1_100);
    expect(orders).toEqual([1_000, 1_100]);
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot('member-1').status).toBe('paused');
    await begin(h);
    await blocks(1_199);
    expect(orders).toEqual([1_000, 1_100]);
    await blocks(1_210);
    expect(orders).toHaveLength(3);
    expect(h.bot('member-1').status).toBe('running');
    expect(controller.sessionActiveIds.value).toEqual(['member-1']);
  });

  it('replaces a fault of a member that could not be stored', async () => {
    const h = setup();
    await controller.initialize();
    await begin(h);
    h.market.mockRejectedValueOnce(new Error('bots.errors.network'));
    h.storage.saveBot.mockRejectedValueOnce(new Error('bots.errors.storage'));
    await controller.tick();
    expect(controller.error.value).toBe('bots.errors.network');
    expect(controller.sessionActiveIds.value).toEqual([]);
    expect(h.bot('member-1').status).toBe('running');
    await controller.pauseDiscoveryCampaign('campaign-1');
    await begin(h);
    expect(await controller.continueRuns()).toEqual([]);
    expect(h.bot('member-1')).toMatchObject({ status: 'running', activity: [] });
    expect(controller.sessionActiveIds.value).toEqual(['member-1']);
  });
});

describe('opening the app while a stored campaign still runs', () => {
  /** The campaign of a tab that was closed, or that still holds its signer. */
  function left() {
    const h = setup();
    h.campaign.status = 'running';
    h.campaign.grant = { id: 'grant-1', expiresAt: START + DAY };
    return h;
  }

  it('pauses it and then tells the other tabs which grant ended', async () => {
    const h = left();
    const notifyCampaignPaused = vi.fn((id: string, grant?: string) => void h.events.push(`told ${id} ${grant}`));
    Object.assign(h.live, { notifyCampaignPaused });
    await controller.initialize();
    expect(h.events).toEqual(['paused in storage', 'told campaign-1 grant-1']);
    expect(controller.discoveryCampaigns.value).toMatchObject([{ status: 'paused' }]);
    expect(controller.error.value).toBe('');
  });

  it('tells nothing about a campaign that was paused already', async () => {
    const h = setup();
    const notifyCampaignPaused = vi.fn();
    Object.assign(h.live, { notifyCampaignPaused });
    await controller.initialize();
    expect(h.storage.pauseCampaign).not.toHaveBeenCalled();
    expect(notifyCampaignPaused).not.toHaveBeenCalled();
  });

  it('tells nothing when the pause could not be stored', async () => {
    const h = left();
    const notifyCampaignPaused = vi.fn();
    Object.assign(h.live, { notifyCampaignPaused });
    h.storage.pauseCampaign.mockRejectedValueOnce(new Error('bots.errors.storage'));
    await controller.initialize();
    expect(notifyCampaignPaused).not.toHaveBeenCalled();
    expect(controller.error.value).toBe('bots.errors.storage');
  });

  it.each([
    ['the executor cannot tell other tabs', () => undefined],
    [
      'telling them fails',
      (h: ReturnType<typeof setup>) =>
        Object.assign(h.live, {
          notifyCampaignPaused: () => {
            throw new Error('channel closed');
          },
        }),
    ],
    [
      'the storage has no campaigns',
      (h: ReturnType<typeof setup>) => Object.assign(h.storage, { listCampaigns: undefined }),
    ],
  ])('opens the page when %s', async (_name, change) => {
    const h = left();
    change(h);
    await controller.initialize();
    expect(controller.loading.value).toBe(false);
    expect(controller.error.value).toBe('');
    expect(controller.bots.value.map((bot) => bot.id).sort()).toEqual(['bot-1', 'member-1']);
  });
});

describe('Stop on a bot of a running campaign', () => {
  it('is refused before the session ends', async () => {
    const h = setup();
    expect(await h.start()).toBe('started');
    await expect(controller.stopBot('member-1')).rejects.toThrow('bots.discovery.memberNote');
    // The page shows where the bot can be paused, and not that a trade was too large.
    expect(controller.error.value).toBe('bots.discovery.memberNote');
    expect(controller.sessionActiveIds.value).toEqual(['member-1']);
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(h.bot('member-1').status).toBe('running');
  });

  it('is refused for the same reason when only the stored record names the campaign', async () => {
    const h = setup();
    // The page has not read its list yet.
    expect(controller.bots.value).toEqual([]);
    await expect(controller.stopBot('member-1')).rejects.toThrow('bots.discovery.memberNote');
    expect(controller.error.value).toBe('bots.discovery.memberNote');
    expect(h.live.reconcile).not.toHaveBeenCalled();
    expect(h.storage.saveBot).not.toHaveBeenCalled();
    expect(h.bot('member-1').status).toBe('paused');
  });

  it('lets no other text of the campaign page through as an error', async () => {
    const h = setup();
    h.live.reconcile.mockRejectedValueOnce(new Error('bots.discovery.title'));
    await expect(controller.stopBot('bot-1')).rejects.toThrow('bots.errors.operation');
    expect(controller.error.value).toBe('bots.errors.operation');
  });
});

describe('Pause on a bot of a running campaign', () => {
  it('is refused before the session ends', async () => {
    const h = setup();
    expect(await h.start()).toBe('started');
    await expect(controller.pauseBot('member-1')).rejects.toThrow('bots.discovery.memberNote');
    expect(controller.error.value).toBe('bots.discovery.memberNote');
    expect(controller.sessionActiveIds.value).toEqual(['member-1']);
    expect(h.live.stop).not.toHaveBeenCalled();
    expect(h.bot('member-1').status).toBe('running');
    expect(h.bot('member-1').activity.map((item) => item.message)).not.toContain('bots.events.paused');
  });
});
