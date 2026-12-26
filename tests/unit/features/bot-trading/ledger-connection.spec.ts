import { describe, expect, it, vi } from 'vitest';
import { createBotStorage } from '@/features/bot-trading/storage';
import type { BotDefinition, BotOrder } from '@/features/bot-trading/types';
import { executionBot } from './execution-fixtures';

type TestLedger = { bots: BotDefinition[]; orders: BotOrder[] };
interface Transaction {
  onabort?: () => void;
  oncomplete?: () => void;
  state: 'active' | 'aborted' | 'done';
}
interface Connection {
  onclose?: () => void;
  onversionchange?: () => void;
  closing: boolean;
  /** Calls of `transaction`, including the refused ones. */
  asked: number;
  transactions: Transaction[];
  close(): void;
  transaction(): unknown;
}
interface OpenRequest {
  result?: Connection;
  onsuccess?: () => void;
  onerror?: () => void;
}

const task = (run: () => void) => void setTimeout(run, 0);
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

/**
 * A browser database whose connections can be closed from outside, in the order of the IndexedDB standard: the
 * connection refuses new transactions at once, the open ones are aborted, and only then is `close` reported.
 */
function browserDatabase() {
  let saved: TestLedger = { bots: [executionBot()], orders: [] };
  const connections: Connection[] = [];
  /** While set, `open` waits for `release`. */
  let held: (() => void)[] | undefined;
  /** What `transaction` throws although the connection is open. */
  let refusal: Error | undefined;
  const connect = (): Connection => {
    const connection: Connection = {
      closing: false,
      asked: 0,
      transactions: [],
      close: () => {
        connection.closing = true;
      },
      transaction: () => {
        connection.asked += 1;
        if (connection.closing) throw new DOMException('The database connection is closing.', 'InvalidStateError');
        if (refusal) throw refusal;
        const tx: Transaction = { state: 'active' };
        let next: TestLedger | undefined;
        connection.transactions.push(tx);
        return Object.assign(tx, {
          abort: () => {
            tx.state = 'aborted';
            task(() => tx.onabort?.());
          },
          objectStore: () => ({
            get: () => {
              const request: { result?: unknown; onsuccess?: () => void } = {};
              queueMicrotask(() => {
                request.result = structuredClone(saved);
                request.onsuccess?.();
                // The commit takes until the next task, so a connection can close under a write.
                task(() => {
                  if (tx.state !== 'active') return;
                  if (next) saved = next;
                  tx.state = 'done';
                  tx.oncomplete?.();
                });
              });
              return request;
            },
            put: (value: TestLedger) => {
              next = structuredClone(value);
            },
          }),
        });
      },
    };
    connections.push(connection);
    return connection;
  };
  const open = vi.fn(() => {
    const request: OpenRequest = {};
    const succeed = () => {
      request.result = connect();
      request.onsuccess?.();
    };
    if (held) held.push(succeed);
    else task(succeed);
    return request;
  });
  return {
    storage: createBotStorage({ open } as unknown as IDBFactory),
    open,
    connections,
    read: () => structuredClone(saved),
    /** The browser closes the connection. `silent` leaves out the report, as when it has not arrived yet. */
    lose: (connection: Connection, { silent = false } = {}) => {
      connection.closing = true;
      for (const tx of connection.transactions)
        if (tx.state === 'active') {
          tx.state = 'aborted';
          task(() => tx.onabort?.());
        }
      if (!silent) task(() => connection.onclose?.());
    },
    refuse: (error?: Error) => {
      refusal = error;
    },
    hold: () => {
      held = [];
    },
    release: () => {
      const waiting = held ?? [];
      held = undefined;
      waiting.forEach((succeed) => succeed());
    },
  };
}

describe('the connection to the ledger', () => {
  it('is opened again for the next call after the browser has closed it', async () => {
    const db = browserDatabase();
    const bots = await db.storage.listBots();
    db.lose(db.connections[0]);
    await settled();
    await expect(db.storage.listBots()).resolves.toEqual(bots);
    await expect(db.storage.listOrders()).resolves.toEqual([]);
    expect(db.open).toHaveBeenCalledTimes(2);
    // The closed connection was not asked again.
    expect(db.connections.map(({ asked }) => asked)).toEqual([1, 2]);
  });

  it('is shared by calls that arrive while it is opened again', async () => {
    const db = browserDatabase();
    await db.storage.listBots();
    db.lose(db.connections[0]);
    await settled();
    db.hold();
    const calls = [db.storage.listBots(), db.storage.listOrders(), db.storage.stopBot('bot-1')];
    await settled();
    expect(db.open).toHaveBeenCalledTimes(2);
    db.release();
    await Promise.all(calls);
    expect(db.open).toHaveBeenCalledTimes(2);
    expect(db.connections.map(({ asked }) => asked)).toEqual([1, 3]);
  });

  it('rejects a write that was in flight when it closed, and does not repeat it', async () => {
    const db = browserDatabase();
    const answer = { requests: 1, inputTokens: 100, outputTokens: 10 };
    const before = db.read();
    await db.storage.listBots();
    const failed = expect(db.storage.addUsage!('bot-1', answer)).rejects.toThrow('bots.errors.storage');
    await vi.waitFor(() => expect(db.connections[0].transactions).toHaveLength(2), { interval: 0 });
    db.lose(db.connections[0]);
    await failed;
    await settled();
    expect(db.open).toHaveBeenCalledOnce();
    expect(db.connections[0].asked).toBe(2);
    expect(db.read()).toEqual(before);
    // The caller decides whether to write again. That write gets a new connection and is stored once.
    await expect(db.storage.addUsage!('bot-1', answer)).resolves.toBe(true);
    await settled();
    expect(db.read().bots[0].apiUsage).toEqual(answer);
    expect(db.connections.map(({ asked }) => asked)).toEqual([2, 1]);
  });

  it('answers a call on a new connection when the old one refused it before it reported that it had closed', async () => {
    const db = browserDatabase();
    const bots = await db.storage.listBots();
    db.lose(db.connections[0], { silent: true });
    await expect(db.storage.listBots()).resolves.toEqual(bots);
    expect(db.connections.map(({ asked }) => asked)).toEqual([2, 1]);
    // The report of the old connection comes late, and must not drop the new one.
    db.connections[0].onclose?.();
    await db.storage.listBots();
    expect(db.open).toHaveBeenCalledTimes(2);
  });

  it('answers the second try of a read that was in flight when it closed', async () => {
    const db = browserDatabase();
    const bots = await db.storage.listBots();
    const read = db.storage.listBots();
    await vi.waitFor(() => expect(db.connections[0].transactions).toHaveLength(2), { interval: 0 });
    db.lose(db.connections[0]);
    const reported = vi.spyOn(db.connections[0], 'onclose');
    let early: boolean | undefined;
    const second = read.catch((error: Error) => {
      expect(error.message).toBe('bots.errors.storage');
      early = reported.mock.calls.length === 0;
      return db.storage.listBots();
    });
    await expect(second).resolves.toEqual(bots);
    // The second try came before the report, so the old connection refused it first.
    expect(early).toBe(true);
    expect(db.connections.map(({ asked }) => asked)).toEqual([3, 1]);
  });

  it('runs a refused write once, and only on the new connection', async () => {
    const db = browserDatabase();
    /** How often the new connection had been asked each time the ledger looked at the answer to count. */
    let looks: (number | undefined)[] = [];
    const answer = {
      get requests() {
        looks.push(db.connections[1]?.asked);
        return 1;
      },
      inputTokens: 100,
      outputTokens: 10,
    };
    await db.storage.addUsage!('bot-1', answer);
    const once = looks.length;
    expect(once).toBeGreaterThan(0);
    looks = [];
    db.lose(db.connections[0], { silent: true });
    await expect(db.storage.addUsage!('bot-1', answer)).resolves.toBe(true);
    await settled();
    expect(looks).toEqual(Array.from({ length: once }, () => 1));
    expect(db.read().bots[0].apiUsage).toEqual({ requests: 2, inputTokens: 200, outputTokens: 20 });
    expect(db.connections.map(({ asked }) => asked)).toEqual([2, 1]);
  });

  it('is opened only once more for a call that the new connection refuses as well', async () => {
    const db = browserDatabase();
    const bots = await db.storage.listBots();
    db.refuse(new DOMException('The database connection is closing.', 'InvalidStateError'));
    // The caller gets the error of every other storage failure, not the one of the browser.
    await expect(db.storage.listBots()).rejects.toThrow(new Error('bots.errors.storage'));
    expect(db.connections.map(({ asked }) => asked)).toEqual([2, 1]);
    await expect(db.storage.stopBot('bot-1')).rejects.toThrow(new Error('bots.errors.storage'));
    expect(db.connections.map(({ asked }) => asked)).toEqual([2, 2, 1]);
    db.refuse();
    await expect(db.storage.listBots()).resolves.toEqual(bots);
  });

  it('fails a refused call when it cannot be opened again, and is opened for the next one', async () => {
    const db = browserDatabase();
    const bots = await db.storage.listBots();
    db.lose(db.connections[0], { silent: true });
    db.open.mockImplementationOnce(() => {
      const request: OpenRequest = {};
      task(() => request.onerror?.());
      return request;
    });
    await expect(db.storage.listBots()).rejects.toThrow('bots.errors.storage');
    expect(db.open).toHaveBeenCalledTimes(2);
    await expect(db.storage.listBots()).resolves.toEqual(bots);
    expect(db.open).toHaveBeenCalledTimes(3);
  });

  it('is opened once for several calls that the old one refused', async () => {
    const db = browserDatabase();
    const bots = await db.storage.listBots();
    db.lose(db.connections[0], { silent: true });
    // The first call is refused, the next one finds the reopening under way, and only then is the last one refused.
    const first = db.storage.listBots();
    const next = Promise.resolve().then(() => db.storage.listBots());
    const last = db.storage.listBots();
    await expect(Promise.all([first, next, last])).resolves.toEqual([bots, bots, bots]);
    await db.storage.listBots();
    expect(db.open).toHaveBeenCalledTimes(2);
    expect(db.connections.map(({ asked }) => asked)).toEqual([3, 4]);
  });

  it('stays when a transaction is refused for another reason, which a new connection would not change', async () => {
    const db = browserDatabase();
    await db.storage.listBots();
    db.refuse(new DOMException('No such object store.', 'NotFoundError'));
    for (let call = 0; call < 2; call++)
      await expect(db.storage.listBots()).rejects.toMatchObject({ name: 'NotFoundError' });
    db.refuse();
    await db.storage.listBots();
    expect(db.open).toHaveBeenCalledOnce();
    expect(db.connections[0].closing).toBe(false);
  });

  it('gives way to another version of the database, and is opened again for the next call', async () => {
    const db = browserDatabase();
    await db.storage.listBots();
    db.connections[0].onversionchange?.();
    expect(db.connections[0].closing).toBe(true);
    await db.storage.listBots();
    expect(db.open).toHaveBeenCalledTimes(2);
    // The closed connection was not asked again.
    expect(db.connections.map(({ asked }) => asked)).toEqual([1, 1]);
    db.connections[1].onversionchange?.();
    expect(db.connections[1].closing).toBe(true);
  });
});
