import { afterEach, describe, expect, it, vi } from 'vitest';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { blake2AsHex, encodeAddress, sha256AsU8a } from '@polkadot/util-crypto';
import { createBotLiveExecutor, type BotChainEvent, type BotLiveExecutor } from '@/features/bot-trading/live';
import { pendingOrder } from '@/features/bot-trading/policy';
import { pausedByUser, runWasInterrupted } from '@/features/bot-trading/run-continuity';
import {
  cancelLocallyUnbroadcastSubmittedOrder,
  createBotStorage,
  flagBotRecord,
  reserveOrder,
  saveBotRecord,
  settleOrder,
  type BotSettlement,
} from '@/features/bot-trading/storage';
import type { BotDefinition, BotOrder } from '@/features/bot-trading/types';
import type { PolkaswapAgentApi } from '@/features/agent-trading/types';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { executionBot, executionOrder } from './execution-fixtures';

const wallet = vi.hoisted(() => ({ api: null as unknown }));
// Only the chain connection is replaced. Ledger rules, scan and signature checks are the shipped ones.
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: wallet, connection: {} }));
vi.unmock('@polkadot/util-crypto');

const account = encodeAddress(new Uint8Array(32).fill(1), 69);
const network = `0x${'d'.repeat(64)}`;
const bytes = '0x010203040506';
const txHash = blake2AsHex(hexToU8a(bytes), 256);
const digest = u8aToHex(sha256AsU8a(hexToU8a(bytes))).slice(2);
const proof = { finalizedBlock: 172, scannedFrom: 26, scannedThrough: 172 };
const expiry = { success: false, outputCodec: '0', actualFeeCodec: '0', expired: proof } satisfies BotSettlement;
type TestLedger = { bots: BotDefinition[]; orders: BotOrder[] };

const liveBot = (id = 'bot-1') => ({ ...executionBot(), id, account, network });
/** Sent at block 98 with an era that ends at block 170, so blocks 26 to 172 decide. */
const sentOrder = (changes: Partial<BotOrder> = {}): BotOrder => ({
  ...executionOrder(),
  account,
  network,
  status: 'submitted',
  txHash,
  signedEnvelopeDigest: digest,
  signedCallHex: '0x123456',
  signedAtBlock: 98,
  expiresAtBlock: 170,
  ...changes,
});
const nextOrder = (botId: string): BotOrder => ({
  ...executionOrder(),
  id: 'next',
  intentId: 'next',
  botId,
  account,
  network,
});

describe('expired orders in the ledger', () => {
  /** An open lot with a nearly spent fee budget: any booking at all would show. */
  function openSale() {
    const bot = liveBot();
    bot.portfolio = {
      ...bot.portfolio,
      holdings: { '0xin': '9000000000000000000', '0xout': '2000000000000000000', [XOR.address]: '1' },
      feesPaidCodec: '999999999999999999',
      openLotFeeCodec: '100000000000000000',
      openLotPrincipalCodec: '1000000000000000000',
      openLotFailedFeesCodec: '5',
      trades: 1,
    };
    bot.state.lastTradeAt = 1234;
    const order = sentOrder({
      inputAsset: '0xout',
      inputCodec: '2000000000000000000',
      outputAsset: '0xin',
      minOutputCodec: '1000000000000000000',
    });
    return { bots: [bot], orders: [order] };
  }

  it('releases the reservation and books nothing', () => {
    const ledger = openSale();
    const before = structuredClone(ledger);
    settleOrder(ledger, 'order-1', expiry);
    const [bot] = ledger.bots;
    expect(bot.portfolio).toEqual(before.bots[0].portfolio);
    expect(bot.state).toEqual(before.bots[0].state);
    expect(bot.status).toBe('running');
    expect(ledger.orders).toEqual([
      { ...before.orders[0], status: 'failed', outputCodec: '0', actualFeeCodec: '0', expired: proof },
    ]);
    expect(ledger.orders[0].expired).not.toBe(expiry.expired);
    expect(pendingOrder(ledger.orders[0])).toBe(false);
    expect(bot.activity).toEqual([
      { id: 'order-1', timestamp: expect.any(Number), kind: 'status', message: 'bots.events.orderExpired', txHash },
    ]);
  });

  it.each(['attention', 'stopped', 'idle'] as const)('leaves a bot in state %s as it is', (status) => {
    const ledger = openSale();
    ledger.bots[0].status = status;
    ledger.bots[0].portfolio.feesPaidCodec = '5000000000000000000';
    settleOrder(ledger, 'order-1', expiry);
    expect(ledger.bots[0].status).toBe(status);
    expect(ledger.orders[0].status).toBe('failed');
  });

  it('does not undo a pause by the user when the order expires later', () => {
    const ledger = openSale();
    const [bot] = ledger.bots;
    bot.status = 'paused';
    bot.activity = [{ id: 'pause', timestamp: 1, kind: 'status', message: 'bots.events.paused' }];
    settleOrder(ledger, 'order-1', expiry);
    expect(bot.activity[0]).toMatchObject({ kind: 'hold', message: 'bots.events.orderExpired' });
    expect(pausedByUser(bot)).toBe(true);
  });

  it.each([
    ['a reserved order', { status: 'reserved' }, {}],
    ['a signed order that was never sent', { status: 'signed' }, {}],
    ['a confirmed order', { status: 'confirmed' }, {}],
    ['an already failed order', { status: 'failed' }, {}],
    ['an order without a hash', { txHash: undefined }, {}],
    ['an order without a signature digest', { signedEnvelopeDigest: undefined }, {}],
    ['an order without a signing height', { signedAtBlock: undefined }, {}],
    ['an order with a later era end', { expiresAtBlock: 171 }, {}],
    ['a legacy order inside the longer window', { expiresAtBlock: undefined }, {}],
    ['a success', {}, { success: true }],
    ['proceeds', {}, { outputCodec: '1' }],
    ['a fee', {}, { actualFeeCodec: '1' }],
    [
      'a receipt',
      {},
      {
        finalized: {
          blockHash: `0x${'2'.repeat(64)}`,
          blockNumber: 100,
          extrinsicIndex: 0,
          txHash,
          signedEnvelopeDigest: digest,
        },
      },
    ],
    ['an unsent release', {}, { unbroadcast: true }],
    ['a gap at the start', {}, { expired: { ...proof, scannedFrom: 27 } }],
    ['only the ordinary receipt scan', {}, { expired: { ...proof, scannedFrom: 90 } }],
    ['an era end that no signature gives', { expiresAtBlock: 106 }, {}],
    ['a gap at the end', {}, { expired: { ...proof, scannedThrough: 171 } }],
    ['blocks that are not final', {}, { expired: { ...proof, finalizedBlock: 171 } }],
    ['an empty proof', {}, { expired: {} }],
    ['a null proof', {}, { expired: null }],
  ] as Array<[string, Partial<BotOrder>, Partial<BotSettlement>]>)(
    'refuses expiry with %s and changes nothing',
    (_case, order, result) => {
      const ledger = openSale();
      Object.assign(ledger.orders[0], order);
      const before = structuredClone(ledger);
      expect(() => settleOrder(ledger, 'order-1', { ...expiry, ...result })).toThrow('bots.errors.receipt');
      expect(ledger).toEqual(before);
    }
  );

  it('changes nothing when the bot record is missing', () => {
    const ledger = { ...openSale(), bots: [] };
    expect(() => settleOrder(ledger, 'order-1', expiry)).toThrow('bots.errors.storage');
    expect(ledger.orders[0].status).toBe('submitted');
  });

  it('accepts a legacy order once the longer window was read', () => {
    const ledger = openSale();
    delete ledger.orders[0].expiresAtBlock;
    settleOrder(ledger, 'order-1', {
      ...expiry,
      expired: { finalizedBlock: 300, scannedFrom: 26, scannedThrough: 228 },
    });
    expect(ledger.orders[0].status).toBe('failed');
  });

  it('lets a second bot of the account reserve only after the release', () => {
    const first = liveBot();
    const second = { ...liveBot('bot-2'), portfolio: structuredClone(first.portfolio) };
    const ledger: TestLedger = { bots: [first, second], orders: [sentOrder()] };
    const balances = Object.fromEntries(
      Object.entries(first.portfolio.holdings).map(([asset, amount]) => [asset, (BigInt(amount) * 2n).toString()])
    );
    expect(() => reserveOrder(ledger, nextOrder('bot-2'), balances)).toThrow('bots.errors.pending');
    settleOrder(ledger, 'order-1', expiry);
    reserveOrder(ledger, nextOrder('bot-2'), balances);
    expect(ledger.orders.map((order) => order.status)).toEqual(['failed', 'reserved']);
  });

  it('does not count an expired order as settled history when a stopped bot is edited', () => {
    const edit = (order: Partial<BotOrder>) => {
      const bot = { ...liveBot(), status: 'stopped' as const };
      const ledger: TestLedger = {
        bots: [bot],
        orders: [sentOrder({ status: 'failed', outputCodec: '0', actualFeeCodec: '0', ...order })],
      };
      const edited = structuredClone(bot);
      edited.portfolio.holdings['0xin'] = edited.portfolio.initial['0xin'] = '7';
      saveBotRecord(ledger, edited);
      return ledger.bots[0].portfolio.holdings['0xin'];
    };
    expect(edit({ expired: proof })).toBe('7');
    // A failed order that did reach the chain still protects the recorded portfolio.
    expect(edit({ actualFeeCodec: '1' })).toBe('10000000000000000000');
  });
});

describe('declined orders in the ledger', () => {
  const release = { success: false, outputCodec: '0', actualFeeCodec: '0', unbroadcast: true, declined: true } as const;

  it.each(['reserved', 'signed'] as const)('records a skipped quote for a %s order that was not sent', (status) => {
    const plain: TestLedger = { bots: [liveBot()], orders: [sentOrder({ status })] };
    const declined = structuredClone(plain);
    settleOrder(plain, 'order-1', { ...release, declined: undefined });
    settleOrder(declined, 'order-1', release);
    // An unsent release must leave a user's earlier manual pause in control.
    expect(plain.bots[0].activity[0]).toMatchObject({ kind: 'hold', message: 'bots.events.sessionPaused' });
    expect(declined.bots[0].activity[0]).toMatchObject({ kind: 'hold', message: 'bots.events.quoteSkipped' });
    // Nothing but the activity entry tells the two releases apart.
    expect(declined.orders).toEqual(plain.orders);
    expect({ ...declined.bots[0], activity: [] }).toEqual({ ...plain.bots[0], activity: [] });
  });

  it('honours the marker only on a release that is valid without it', () => {
    for (const [status, result] of [
      ['submitted', release],
      ['signed', { ...release, unbroadcast: undefined }],
      ['signed', { ...release, actualFeeCodec: '1' }],
    ] as const) {
      const ledger: TestLedger = { bots: [liveBot()], orders: [sentOrder({ status })] };
      const before = structuredClone(ledger);
      expect(() => settleOrder(ledger, 'order-1', result)).toThrow('bots.errors.receipt');
      expect(ledger).toEqual(before);
    }
  });

  it('never relabels a paid failure on the chain', () => {
    const ledger: TestLedger = { bots: [liveBot()], orders: [sentOrder()] };
    settleOrder(ledger, 'order-1', {
      success: false,
      outputCodec: '0',
      actualFeeCodec: '100000000000000000',
      declined: true,
      finalized: {
        blockHash: `0x${'2'.repeat(64)}`,
        blockNumber: 100,
        extrinsicIndex: 0,
        txHash,
        signedEnvelopeDigest: digest,
      },
    });
    expect(ledger.bots[0].activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.transaction' });
    expect(ledger.bots[0].portfolio.feesPaidCodec).toBe('100000000000000000');
  });

  it('passes the marker through the release of a submitted order', () => {
    for (const declined of [undefined, true]) {
      const ledger: TestLedger = { bots: [liveBot()], orders: [sentOrder()] };
      cancelLocallyUnbroadcastSubmittedOrder(ledger, 'order-1', declined);
      expect(ledger.orders[0]).toMatchObject({ status: 'failed', unbroadcast: true });
      expect(ledger.bots[0].activity[0].message).toBe(
        declined ? 'bots.events.quoteSkipped' : 'bots.events.sessionPaused'
      );
    }
  });
});

/** The one ledger record that the storage reads and writes, with real transaction order and rollback. */
function memoryDatabase(ledger: TestLedger) {
  let saved: unknown = structuredClone(ledger);
  let failing = false;
  const transaction = (_store?: unknown, mode?: string) => {
    let next = saved;
    let aborted = false;
    if (mode === 'readwrite' && failing) {
      // The browser aborts the transaction before anything is read or written.
      failing = false;
      const broken: Record<string, unknown> = {
        abort: () => undefined,
        objectStore: () => ({
          get: () => {
            queueMicrotask(() => (broken.onabort as () => void)());
            return {};
          },
          put: () => undefined,
        }),
      };
      return broken;
    }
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
            if (!aborted) saved = next;
            queueMicrotask(() => (tx[aborted ? 'onabort' : 'oncomplete'] as () => void)());
          });
          return request;
        },
        put: (value: unknown) => {
          next = structuredClone(value);
        },
      }),
    };
    return tx;
  };
  const factory = {
    open: () => {
      const request: { result?: unknown; onsuccess?: () => void } = {};
      queueMicrotask(() => {
        request.result = { transaction, close: () => undefined };
        request.onsuccess?.();
      });
      return request;
    },
  };
  return {
    factory: factory as unknown as IDBFactory,
    read: () => saved as TestLedger,
    /** The next write transaction aborts, as it does when the browser cannot store it. */
    failNextWrite: () => {
      failing = true;
    },
  };
}

describe('order records in the shipped storage', () => {
  const signed = () => ({ bots: [liveBot()], orders: [{ ...executionOrder(), account, network }] });

  it('keeps the era end with the signature and leaves it out for older callers', async () => {
    const db = memoryDatabase(signed());
    await createBotStorage(db.factory).markSigned('order-1', txHash, 98, digest, '0x123456', 170);
    expect(db.read().orders[0]).toMatchObject({ status: 'signed', signedAtBlock: 98, expiresAtBlock: 170 });
    const older = memoryDatabase(signed());
    await createBotStorage(older.factory).markSigned('order-1', txHash, 98, digest, '0x123456');
    expect(older.read().orders[0]).not.toHaveProperty('expiresAtBlock');
  });

  it('accepts the smallest era end that a signature can give', async () => {
    const db = memoryDatabase(signed());
    await createBotStorage(db.factory).markSigned('order-1', txHash, 98, digest, '0x123456', 107);
    expect(db.read().orders[0].expiresAtBlock).toBe(107);
  });

  it.each([0, -1, 98, 106, 170.5, Number.NaN, Number.POSITIVE_INFINITY, '170', null])(
    'refuses %s as an era end and leaves the order reserved',
    async (end) => {
      const db = memoryDatabase(signed());
      await expect(
        createBotStorage(db.factory).markSigned('order-1', txHash, 98, digest, '0x123456', end as number)
      ).rejects.toThrow('bots.errors.storage');
      expect(db.read().orders[0].status).toBe('reserved');
    }
  );

  it('releases a declined submission once, and never after the broadcast began', async () => {
    const ledger = { bots: [liveBot()], orders: [sentOrder({ status: 'signed' })] };
    const db = memoryDatabase(ledger);
    const storage = createBotStorage(db.factory);
    await storage.markSubmitted('order-1');
    await storage.cancelUnbroadcastSubmitted!('order-1', true);
    expect(db.read().orders[0]).toMatchObject({ status: 'failed', unbroadcast: true });
    expect(db.read().bots[0].activity[0].message).toBe('bots.events.quoteSkipped');
    await expect(storage.cancelUnbroadcastSubmitted!('order-1', true)).rejects.toThrow('bots.errors.pending');

    const sent = memoryDatabase(ledger);
    const other = createBotStorage(sent.factory);
    await other.markSubmitted('order-1');
    other.markBroadcastAttempted!('order-1');
    await expect(other.cancelUnbroadcastSubmitted!('order-1', true)).rejects.toThrow('bots.errors.pending');
    expect(sent.read().orders[0].status).toBe('submitted');
  });

  it('can take a submitted order back by a second try when the first write fails', async () => {
    const db = memoryDatabase({ bots: [liveBot()], orders: [sentOrder({ status: 'signed' })] });
    const storage = createBotStorage(db.factory);
    await storage.markSubmitted('order-1');
    db.failNextWrite();
    await expect(storage.cancelUnbroadcastSubmitted!('order-1', false)).rejects.toThrow('bots.errors.storage');
    expect(db.read().orders[0].status).toBe('submitted');
    await storage.cancelUnbroadcastSubmitted!('order-1', false);
    expect(db.read().orders[0]).toMatchObject({ status: 'failed', unbroadcast: true });
    // Exactly one release is logged, with no fee and no change of holdings.
    expect(db.read().bots[0].activity.map((item) => item.message)).toEqual(['bots.events.sessionPaused']);
    expect(db.read().bots[0].portfolio).toEqual(liveBot().portfolio);
    await expect(storage.cancelUnbroadcastSubmitted!('order-1', false)).rejects.toThrow('bots.errors.pending');
  });

  it('never gives the right to take an order back again once sending began, whatever failed before', async () => {
    const db = memoryDatabase({ bots: [liveBot()], orders: [sentOrder({ status: 'signed' })] });
    const storage = createBotStorage(db.factory);
    await storage.markSubmitted('order-1');
    db.failNextWrite();
    // Sending begins while the failed write is still on its way back.
    const failed = storage.cancelUnbroadcastSubmitted!('order-1', false);
    storage.markBroadcastAttempted!('order-1');
    await expect(failed).rejects.toThrow('bots.errors.storage');
    await expect(storage.cancelUnbroadcastSubmitted!('order-1', false)).rejects.toThrow('bots.errors.pending');
    expect(db.read().orders[0].status).toBe('submitted');
  });

  it('does not make up a right to take back an order that another page submitted', async () => {
    const db = memoryDatabase({ bots: [liveBot()], orders: [sentOrder()] });
    const storage = createBotStorage(db.factory);
    db.failNextWrite();
    await expect(storage.cancelUnbroadcastSubmitted!('order-1', false)).rejects.toThrow('bots.errors.pending');
    await expect(storage.cancelUnbroadcastSubmitted!('order-1', false)).rejects.toThrow('bots.errors.pending');
    expect(db.read().orders[0].status).toBe('submitted');
  });

  it('flags a bot through the shipped storage in one write', async () => {
    const db = memoryDatabase({ bots: [{ ...liveBot(), status: 'running' as const }], orders: [sentOrder()] });
    const storage = createBotStorage(db.factory);
    await expect(storage.flagBot!('bot-1', 'bots.errors.receipt', { pendingOrderId: 'order-1' })).resolves.toBe(
      'flagged'
    );
    expect(db.read().bots[0].status).toBe('attention');
    expect(db.read().bots[0].activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.receipt' });
    expect(db.read().orders[0].status).toBe('submitted');
  });
});

describe('a fault of the bot itself in the ledger', () => {
  const userPause = { id: 'pause', timestamp: 5, kind: 'status' as const, message: 'bots.events.paused' };
  const sessionPause = { id: 'session', timestamp: 5, kind: 'status' as const, message: 'bots.events.sessionPaused' };
  const ledgerOf = (changes: Partial<BotDefinition> = {}, orders: BotOrder[] = []) => ({
    bots: [{ ...liveBot(), status: 'running' as const, ...changes }],
    orders,
  });
  const reasons = (ledger: TestLedger) =>
    ledger.bots[0].activity.filter((item) => item.kind === 'error').map((item) => item.message);

  it.each([
    ['a running bot', {}],
    ['a bot that the session paused', { status: 'paused' as const, activity: [sessionPause] }],
    ['a paused bot with no status entry at all', { status: 'paused' as const }],
  ])('flags %s and gives the reason', (_name, changes) => {
    const ledger = ledgerOf(changes);
    const before = structuredClone(ledger.bots[0]);
    expect(flagBotRecord(ledger, 'bot-1', 'bots.errors.receipt')).toBe('flagged');
    expect(ledger.bots[0].status).toBe('attention');
    expect(ledger.bots[0].activity[0]).toMatchObject({ kind: 'error', message: 'bots.errors.receipt' });
    expect(ledger.bots[0].activity).toHaveLength(before.activity.length + 1);
    // Nothing else moved: holdings, signals, the session's end.
    expect({ ...ledger.bots[0], status: before.status, activity: before.activity }).toEqual(before);
    expect(runWasInterrupted(ledger.bots[0])).toBe(false);
  });

  it.each([
    ['a pause by the user', { status: 'paused' as const, activity: [userPause] }],
    ['a stopped bot', { status: 'stopped' as const, sessionExpiresAt: 0 }],
    ['an idle bot', { status: 'idle' as const, sessionExpiresAt: 0 }],
    ['a bot that already needs attention', { status: 'attention' as const }],
  ])('keeps %s as it is and only adds the reason', (_name, changes) => {
    const ledger = ledgerOf(changes);
    const before = structuredClone(ledger.bots[0]);
    expect(flagBotRecord(ledger, 'bot-1', 'bots.errors.storage')).toBe('logged');
    expect(ledger.bots[0].status).toBe(before.status);
    expect(reasons(ledger)).toEqual(['bots.errors.storage']);
    expect(pausedByUser(ledger.bots[0])).toBe(pausedByUser(before));
    expect(runWasInterrupted(ledger.bots[0])).toBe(runWasInterrupted(before));
  });

  it('gives a reason once: a repeated check of a paused bot does not fill its log', () => {
    const ledger = ledgerOf({ status: 'paused', activity: [userPause] });
    expect(flagBotRecord(ledger, 'bot-1', 'bots.errors.receipt')).toBe('logged');
    expect(flagBotRecord(ledger, 'bot-1', 'bots.errors.receipt')).toBe('unchanged');
    expect(flagBotRecord(ledger, 'bot-1', 'bots.errors.pending')).toBe('logged');
    expect(reasons(ledger)).toEqual(['bots.errors.pending', 'bots.errors.receipt']);
    expect(pausedByUser(ledger.bots[0])).toBe(true);
  });

  it('still flags a running bot whose newest entry is the same reason', () => {
    const ledger = ledgerOf({
      activity: [{ id: 'old', timestamp: 1, kind: 'error', message: 'bots.errors.receipt' }],
    });
    expect(flagBotRecord(ledger, 'bot-1', 'bots.errors.receipt')).toBe('flagged');
    expect(ledger.bots[0].status).toBe('attention');
    expect(reasons(ledger)).toEqual(['bots.errors.receipt']);
  });

  it.each(['oops', 'bots.errors.', 'bots.other.key', '<b>bots.errors.receipt</b>', ''])(
    'stores the general message instead of the unknown reason %j',
    (reason) => {
      const ledger = ledgerOf();
      flagBotRecord(ledger, 'bot-1', reason);
      expect(reasons(ledger)).toEqual(['bots.errors.operation']);
    }
  );

  it('flags for an order only while that order of the bot is unfinished', () => {
    const open = ledgerOf({}, [sentOrder()]);
    expect(flagBotRecord(open, 'bot-1', 'bots.errors.receipt', { pendingOrderId: 'order-1' })).toBe('flagged');
    for (const orders of [
      [sentOrder({ status: 'failed' })],
      [sentOrder({ status: 'confirmed' })],
      [sentOrder({ botId: 'bot-2' })],
      [],
    ]) {
      const ledger = ledgerOf({}, orders);
      expect(flagBotRecord(ledger, 'bot-1', 'bots.errors.receipt', { pendingOrderId: 'order-1' })).toBe('unchanged');
      expect(ledger.bots[0]).toMatchObject({ status: 'running', activity: [] });
    }
  });

  it('changes nothing for a missing record or a paper bot', () => {
    const ledger = ledgerOf({ mode: 'paper' });
    expect(flagBotRecord(ledger, 'bot-1', 'bots.errors.receipt')).toBe('unchanged');
    expect(flagBotRecord(ledger, 'nobody', 'bots.errors.receipt')).toBe('unchanged');
    expect(ledger.bots[0]).toMatchObject({ status: 'running', activity: [] });
  });

  it('keeps the entry that says who paused the bot when the log is full', () => {
    const errors = Array.from({ length: 199 }, (_, index) => ({
      id: `e${index}`,
      timestamp: 1_000 - index,
      kind: 'error' as const,
      message: 'bots.errors.stale',
    }));
    const ledger = ledgerOf({ status: 'paused', activity: [...errors, userPause] });
    expect(pausedByUser(ledger.bots[0])).toBe(true);
    expect(flagBotRecord(ledger, 'bot-1', 'bots.errors.receipt')).toBe('logged');
    expect(ledger.bots[0].activity).toHaveLength(200);
    expect(ledger.bots[0].activity[0].message).toBe('bots.errors.receipt');
    expect(ledger.bots[0].activity[199]).toEqual(userPause);
    expect(pausedByUser(ledger.bots[0])).toBe(true);
  });
});

describe('recovery of a sent order by a fresh executor', () => {
  const hex = (value: string) => ({ toHex: () => value });
  const blockHash = (height: number) => `0x${height.toString(16).padStart(64, '0')}`;
  const heightOf = (hash: { toHex(): string }) => Number.parseInt(hash.toHex().slice(2), 16);
  const executors: BotLiveExecutor[] = [];
  afterEach(() => {
    for (const executor of executors.splice(0)) executor.dispose();
  });

  /** A finalized chain that holds the order in block `at`, or nowhere. */
  function chain(finalized: number, at?: number) {
    const event = (section: string, method: string, data: unknown[]): BotChainEvent => ({
      phase: { isApplyExtrinsic: true, asApplyExtrinsic: { toNumber: () => 0 } },
      event: { section, method, data },
    });
    const events = [
      event('xorFee', 'FeeWithdrawn', [account, XOR.address, '100000000000000000']),
      event('liquidityProxy', 'Exchange', [
        account,
        '0',
        '0xin',
        '0xout',
        '1000000000000000000',
        '2000000000000000000',
      ]),
      event('system', 'ExtrinsicSuccess', []),
    ];
    const extrinsic = {
      hash: hex(txHash),
      isSigned: true,
      signer: { toString: () => account },
      method: hex('0x123456'),
      toHex: () => bytes,
    };
    const header = (height: number) => ({
      hash: hex(blockHash(height)),
      number: { toNumber: () => height },
      parentHash: hex(blockHash(height - 1)),
    });
    const state = { finalized };
    wallet.api = {
      isConnected: true,
      genesisHash: hex(network),
      rpc: {
        chain: {
          getFinalizedHead: async () => hex(blockHash(state.finalized)),
          getHeader: async (hash: { toHex(): string }) => header(heightOf(hash)),
          getBlockHash: async (height: number) => hex(blockHash(height)),
          getBlock: async (hash: { toHex(): string }) => ({
            block: { header: header(heightOf(hash)), extrinsics: heightOf(hash) === at ? [extrinsic] : [] },
          }),
        },
      },
      at: async () => ({ query: { system: { events: async () => events } } }),
    };
    return state;
  }

  /** Reload: a new storage and a new executor see nothing but the saved ledger. No session is granted. */
  function reload(db: ReturnType<typeof memoryDatabase>) {
    const agent = {
      status: () => ({
        wallet: { connected: true, address: account, source: 'polkadot-js' },
        node: { connected: true, genesisHash: network },
      }),
    } as unknown as PolkaswapAgentApi;
    const release = vi.fn();
    const executor = createBotLiveExecutor(createBotStorage(db.factory), agent, { acquire: async () => release });
    executors.push(executor);
    return { executor, release };
  }

  it('releases an expired order from the saved ledger alone, once the chain is final beyond its era', async () => {
    const db = memoryDatabase({ bots: [liveBot()], orders: [sentOrder()] });
    const state = chain(171);
    const before = structuredClone(db.read());
    const { executor, release } = reload(db);
    await executor.reconcile(db.read().bots[0]);
    expect(db.read()).toEqual(before);
    state.finalized = 172;
    await executor.reconcile(db.read().bots[0]);
    expect(db.read().orders[0]).toMatchObject({ status: 'failed', expired: proof, actualFeeCodec: '0' });
    expect(db.read().bots[0].portfolio).toEqual(before.bots[0].portfolio);
    expect(db.read().bots[0].status).toBe('running');
    expect(release).toHaveBeenCalledTimes(2);
  });

  it.each(['paused', 'attention', 'stopped'] as const)(
    'releases it after the session of a bot in state %s ended',
    async (status) => {
      const bot = { ...liveBot(), status, sessionExpiresAt: 0 };
      const db = memoryDatabase({ bots: [bot], orders: [sentOrder()] });
      chain(400);
      await reload(db).executor.reconcile(bot);
      expect(db.read().orders[0].expired).toEqual({ ...proof, finalizedBlock: 400 });
      expect(db.read().bots[0]).toMatchObject({ status, portfolio: bot.portfolio });
    }
  );

  it.each(['reserved', 'signed'] as const)(
    'keeps a plain bot paused by the user when its leftover %s order is released',
    async (status) => {
      const pause = { id: 'pause', timestamp: 1, kind: 'status', message: 'bots.events.paused' } as const;
      const bot: BotDefinition = { ...liveBot(), status: 'paused', activity: [pause] };
      const db = memoryDatabase({ bots: [bot], orders: [sentOrder({ status })] });
      chain(400);
      await reload(db).executor.reconcile(bot);
      const [saved] = db.read().bots;
      expect(db.read().orders[0]).toMatchObject({ status: 'failed', unbroadcast: true });
      expect(saved.activity).toHaveLength(2);
      expect(saved.activity[0]).toMatchObject({ kind: 'hold', message: 'bots.events.sessionPaused' });
      // An interrupted run would start again without the user.
      expect(runWasInterrupted(saved)).toBe(false);
    }
  );

  it('settles an order that entered the last valid block, however late it is read', async () => {
    const db = memoryDatabase({ bots: [liveBot()], orders: [sentOrder()] });
    chain(5000, 169);
    await reload(db).executor.reconcile(db.read().bots[0]);
    expect(db.read().orders[0]).toMatchObject({
      status: 'confirmed',
      outputCodec: '2000000000000000000',
      actualFeeCodec: '100000000000000000',
      finalized: { blockNumber: 169 },
    });
    expect(db.read().orders[0].expired).toBeUndefined();
    expect(db.read().bots[0].portfolio.trades).toBe(1);
  });

  it('settles an order that a reorganization moved far below the signing height, and never expires it', async () => {
    const db = memoryDatabase({ bots: [liveBot()], orders: [sentOrder()] });
    const before = structuredClone(db.read());
    const state = chain(171, 30);
    const { executor } = reload(db);
    // The short scan does not reach block 30. The order is not found, and it is not released either.
    await executor.reconcile(db.read().bots[0]);
    expect(db.read()).toEqual(before);
    state.finalized = 172;
    await executor.reconcile(db.read().bots[0]);
    expect(db.read().orders[0]).toMatchObject({ status: 'confirmed', finalized: { blockNumber: 30 } });
    expect(db.read().orders[0].expired).toBeUndefined();
    expect(db.read().bots[0].portfolio.trades).toBe(1);
  });

  it('frees the account for its other bot', async () => {
    const other = { ...liveBot('bot-2'), status: 'running' as const };
    const db = memoryDatabase({ bots: [{ ...liveBot(), status: 'attention' }, other], orders: [sentOrder()] });
    const balances = { '0xin': '20000000000000000000', '0xout': '0', [XOR.address]: '2000000000000000000' };
    const storage = createBotStorage(db.factory);
    await expect(storage.reserve(nextOrder('bot-2'), balances)).rejects.toThrow('bots.errors.pending');
    chain(400);
    await reload(db).executor.reconcile(db.read().bots[0]);
    await storage.reserve(nextOrder('bot-2'), balances);
    expect(db.read().orders.map((order) => order.status)).toEqual(['failed', 'reserved']);
  });
});
