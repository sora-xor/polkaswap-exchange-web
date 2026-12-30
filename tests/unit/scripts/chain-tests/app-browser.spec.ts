import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBotStorage } from '@/features/bot-trading/storage';
import { createLedgerFactory, createStorage, pageUrl } from '../../../../scripts/chain-tests/app/browser';
import { executionBot } from '../../features/bot-trading/execution-fixtures';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'chain-app-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** A bot as it is first saved. The ledger refuses to create one that already runs. */
const newBot = () => ({ ...executionBot(), status: 'idle' as const });
/** Wait for one request of the stand-in. */
const done = (request: IDBOpenDBRequest | IDBRequest) =>
  new Promise<unknown>((resolve) => {
    request.onsuccess = () => resolve(request.result);
  });
const openStore = async (factory: IDBFactory) => {
  const request = factory.open('db');
  request.onupgradeneeded = () => void request.result.createObjectStore('items');
  return (await done(request)) as IDBDatabase;
};
/** Run a transaction and tell how it ended. */
const finish = (transaction: IDBTransaction) =>
  new Promise<string>((resolve) => {
    transaction.oncomplete = () => resolve('complete');
    transaction.onabort = () => resolve('aborted');
  });

describe('IndexedDB stand-in', () => {
  it('serves the real bot ledger, and a second process reads what the first stored', async () => {
    const file = join(folder, 'ledger.json');
    const bot = newBot();
    await createBotStorage(createLedgerFactory(file)).saveBot(bot);
    const reopened = createBotStorage(createLedgerFactory(file));
    expect((await reopened.listBots()).map(({ id }) => id)).toEqual([bot.id]);
    expect(await reopened.listOrders()).toEqual([]);
  });

  it('reports every committed write once, and no read', async () => {
    const commits: string[] = [];
    const file = join(folder, 'ledger.json');
    const storage = createBotStorage(createLedgerFactory(file, (stored) => commits.push(stored)));
    await storage.listBots();
    expect(commits).toEqual([]);
    await storage.saveBot(newBot());
    expect(commits).toEqual([readFileSync(file, 'utf8')]);
  });

  it('drops an aborted transaction', async () => {
    const database = await openStore(createLedgerFactory(join(folder, 'db.json')));
    const aborted = database.transaction('items', 'readwrite');
    aborted.objectStore('items').put(1, 'a').onsuccess = () => aborted.abort();
    expect(await finish(aborted)).toBe('aborted');
    const read = database.transaction('items');
    expect(await done(read.objectStore('items').get('a'))).toBeUndefined();
  });

  it('runs overlapping transactions one after another', async () => {
    const database = await openStore(createLedgerFactory(join(folder, 'db.json')));
    const add = () => {
      const transaction = database.transaction('items', 'readwrite');
      const store = transaction.objectStore('items');
      const request = store.get('count');
      request.onsuccess = () => void store.put(Number(request.result ?? 0) + 1, 'count');
      return finish(transaction);
    };
    await Promise.all([add(), add(), add()]);
    expect(await done(database.transaction('items').objectStore('items').get('count'))).toBe(3);
  });

  it('refuses a write in a read-only transaction', async () => {
    const database = await openStore(createLedgerFactory(join(folder, 'db.json')));
    expect(() => database.transaction('items').objectStore('items').put(1, 'a')).toThrow('read-only');
  });
});

describe('page stand-ins', () => {
  it('keeps text items like localStorage', () => {
    const storage = createStorage();
    storage.setItem('a', 1 as unknown as string);
    expect([storage.getItem('a'), storage.getItem('b'), storage.length, storage.key(0)]).toEqual(['1', null, 1, 'a']);
    storage.removeItem('a');
    expect(storage.length).toBe(0);
  });

  it('resolves relative requests against the page and leaves full addresses alone', () => {
    expect(pageUrl('whitelist.json?v=1', 'http://127.0.0.1:8/')).toBe('http://127.0.0.1:8/whitelist.json?v=1');
    expect(pageUrl('ws://127.0.0.1:9/', 'http://127.0.0.1:8/')).toBe('ws://127.0.0.1:9/');
  });
});
