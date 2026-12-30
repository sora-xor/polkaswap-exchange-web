/**
 * The few browser objects that the app's modules expect, for a plain Node process.
 *
 * Only what the bot order path touches is here: page events, `localStorage`, IndexedDB and page-relative
 * `fetch`. Web Locks, WebSocket and Web Crypto are Node's own. Install before importing the app bundle.
 */
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

type Records = Map<IDBValidKey, unknown>;
type StoredDatabases = Record<string, Record<string, [IDBValidKey, unknown][]>>;

/** In-memory `Storage`, empty at each start like a new browser profile. */
export function createStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(String(key)) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(String(key)),
    setItem: (key, value) => void items.set(String(key), String(value)),
  };
}

/** A request object whose handlers run in a microtask, after the caller has attached them. */
class LedgerRequest {
  result: unknown;
  error: unknown = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: (() => void) | null = null;
  onblocked: (() => void) | null = null;
}

/**
 * One transaction: it sees a private copy, commits it once no request is left, and drops it on abort.
 * Transactions of one database run one after another, as read-write transactions do in a browser.
 */
class LedgerTransaction {
  oncomplete: (() => void) | null = null;
  onabort: (() => void) | null = null;
  onerror: (() => void) | null = null;
  error: unknown = null;
  private readonly draft = new Map<string, Records>();
  private readonly queue: (() => void)[] = [];
  private aborted = false;
  private wrote = false;

  constructor(
    private readonly source: Map<string, Records>,
    private readonly mode: IDBTransactionMode,
    private readonly commit: (draft: Map<string, Records>) => void
  ) {}

  objectStore(name: string) {
    if (!this.source.has(name)) throw new Error(`No object store "${name}"`);
    const records = (): Records => {
      const copy = this.draft.get(name) ?? new Map(structuredClone([...this.source.get(name)!]));
      this.draft.set(name, copy);
      return copy;
    };
    const change = (action: (target: Records) => unknown) => {
      if (this.mode !== 'readwrite') throw new Error('The transaction is read-only');
      return this.request(() => {
        this.wrote = true;
        return action(records());
      });
    };
    return {
      get: (key: IDBValidKey) => this.request(() => structuredClone(records().get(key))),
      getAll: () => this.request(() => structuredClone([...records().values()])),
      put: (value: unknown, key: IDBValidKey) => {
        // IndexedDB copies the value when put is called, not when the request runs.
        const copy = structuredClone(value);
        return change((target) => {
          target.set(key, copy);
          return key;
        });
      },
      delete: (key: IDBValidKey) => change((target) => void target.delete(key)),
      clear: () => change((target) => target.clear()),
    };
  }

  abort(): void {
    this.aborted = true;
  }

  private request(action: () => unknown): LedgerRequest {
    const request = new LedgerRequest();
    this.queue.push(() => {
      request.result = action();
      request.onsuccess?.();
    });
    return request;
  }

  /** Run every request in order, then commit or roll back. */
  async run(): Promise<void> {
    await Promise.resolve();
    try {
      while (this.queue.length && !this.aborted) {
        this.queue.shift()!();
        await Promise.resolve();
      }
      if (!this.aborted && this.wrote) this.commit(this.draft);
    } catch (error) {
      this.aborted = true;
      this.error = error;
    }
    if (this.aborted) this.onabort?.();
    else this.oncomplete?.();
  }
}

/**
 * An IndexedDB stand-in that keeps every committed transaction in one JSON file, so a new process finds
 * exactly what the last one stored. The file is replaced in one step: a killed process leaves the old or
 * the new state, never half of one. `onCommit` receives the stored text of every committed transaction.
 */
export function createLedgerFactory(file: string, onCommit?: (stored: string) => void): IDBFactory {
  const databases = new Map<string, Map<string, Records>>();
  if (existsSync(file)) {
    const stored = JSON.parse(readFileSync(file, 'utf8')) as StoredDatabases;
    for (const [name, stores] of Object.entries(stored))
      databases.set(name, new Map(Object.entries(stores).map(([store, entries]) => [store, new Map(entries)])));
  }
  const save = () => {
    const stored: StoredDatabases = {};
    for (const [name, stores] of databases)
      stored[name] = Object.fromEntries([...stores].map(([store, records]) => [store, [...records]]));
    const text = JSON.stringify(stored);
    writeFileSync(`${file}.next`, text);
    renameSync(`${file}.next`, file);
    onCommit?.(text);
  };
  const open = (name: string) => {
    const request = new LedgerRequest();
    queueMicrotask(() => {
      const created = !databases.has(name);
      const stores = databases.get(name) ?? new Map<string, Records>();
      databases.set(name, stores);
      let turn = Promise.resolve();
      request.result = {
        objectStoreNames: { contains: (store: string) => stores.has(store) },
        createObjectStore: (store: string) => void stores.set(store, new Map()),
        close: () => undefined,
        transaction: (_stores: string | string[], mode: IDBTransactionMode = 'readonly') => {
          const transaction = new LedgerTransaction(stores, mode, (draft) => {
            for (const [store, records] of draft) stores.set(store, records);
            save();
          });
          turn = turn.then(() => transaction.run());
          return transaction;
        },
      };
      if (created) request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  };
  return { open } as unknown as IDBFactory;
}

/** Resolve a page-relative request against the page address, as a browser does. */
export function pageUrl(input: string, page: string): string {
  return new URL(input, page).href;
}

/** What the page needs to know about its surroundings. */
export interface BrowserOptions {
  /** Address of the page. Static files such as `whitelist.json` are fetched relative to it. */
  page: string;
  /** File that keeps the bot ledger between two processes. */
  ledger: string;
  /** File that receives one line, `{ at, stored }`, for every committed ledger transaction. */
  journal?: string;
}

/** Install the stand-ins on `globalThis`. Call once, before the app bundle is imported. */
export function installBrowser({ page, ledger, journal }: BrowserOptions): void {
  const define = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  const pageEvents = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    visibilityState: 'visible',
    readyState: 'complete',
    title: '',
    cookie: '',
    documentElement: { style: {}, dataset: {}, setAttribute: () => undefined, classList: { toggle: () => false } },
    createElement: () => ({ style: {}, setAttribute: () => undefined, content: {} }),
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  const request = globalThis.fetch;
  define('window', globalThis);
  define('location', new URL(page));
  define('document', document);
  define('localStorage', createStorage());
  define('sessionStorage', createStorage());
  define(
    'indexedDB',
    createLedgerFactory(ledger, (stored) => {
      if (journal) appendFileSync(journal, `{"at":${Date.now()},"stored":${stored}}\n`);
    })
  );
  // Checked with `instanceof` or `in` while modules load; never instantiated on this path.
  define('HTMLAnchorElement', class {});
  define('addEventListener', pageEvents.addEventListener.bind(pageEvents));
  define('removeEventListener', pageEvents.removeEventListener.bind(pageEvents));
  define('dispatchEvent', pageEvents.dispatchEvent.bind(pageEvents));
  define('fetch', (input: string | URL | Request, init?: RequestInit) =>
    request(typeof input === 'string' ? pageUrl(input, page) : input, init)
  );
}
