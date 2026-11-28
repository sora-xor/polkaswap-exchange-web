import { memoize } from '@polkadot/util';
import { ReplaySubject } from 'rxjs';
import { computed, effectScope, nextTick, reactive, type EffectScope } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The approval-delay panel on the real `EthBridgeApi` and `AccountStorage`, over a fake node whose
 * transport shares outstanding requests the way `@polkadot/rpc-core` does: every RPC method is
 * memoised by its parameters (`memoize` from `@polkadot/util`, removed again once the request
 * settles), so a caller that asks while an identical request is outstanding gets that request's
 * reply. Latest-state storage queries go out as `state_queryStorageAt([key])` (Polkadot.js'
 * `_queueStorage`); queries on `api.at(blockHash)` go out as `state_getStorage(key, blockHash)`.
 */

vi.mock('@polkadot/ui-keyring', () => ({
  Keyring: class {
    public loadAll = vi.fn();

    public getAccounts = vi.fn(() => []);
  },
}));

const mocks = vi.hoisted(() => ({ useBridgeStore: vi.fn() }));

vi.mock('@/utils/bridge/eth/api', async () => {
  const { EthBridgeApi } = await import('@/lib/substrate/sdk/bridgeProxy/eth');

  return { ethBridgeApi: new EthBridgeApi() };
});

vi.mock('@/stores/bridge', () => ({ useBridgeStore: mocks.useBridgeStore }));

vi.mock('@/stores/settings', async () => {
  const { reactive: makeReactive } = await import('vue');
  const store = makeReactive({ blockNumber: 100, nodeIsConnected: true });

  return { useSettingsStore: () => store };
});

import { useEthBridgeApprovalDelay } from '@/composables/useEthBridgeApprovalDelay';
import { AccountStorage, Storage as SdkStorage } from '@/lib/substrate/sdk/storage';
import { Operation } from '@/lib/substrate/sdk/types';
import { useSettingsStore } from '@/stores/settings';
import { ethBridgeApi } from '@/utils/bridge/eth/api';
import { ETH_BRIDGE_STATES } from '@/utils/bridge/eth/constants';

import type { IBridgeTransaction } from '@/lib/substrate/sdk';

const REQUEST = `0x${'aa'.repeat(32)}`;
const settings = useSettingsStore() as unknown as { blockNumber: number; nodeIsConnected: boolean };

const hashOf = (block: number) => `0x${block.toString(16).padStart(8, '0')}${'cd'.repeat(28)}`;
const u64 = (value: number) => ({ toNumber: () => value });
const header = (block: number) => ({
  number: u64(block),
  hash: { toHex: () => hashOf(block) },
  parentHash: { toHex: () => hashOf(block - 1) },
});
const codec = (value: unknown) => ({ toHuman: () => value, toNumber: () => value as number });

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, resolve, reject };
};

type Sent = { method: string; params: unknown[]; settle: ReturnType<typeof deferred<unknown>> };

/** A fake node: its request-status storage, its head streams and an rpc-core-like transport. */
const createNode = () => {
  const node = {
    /** `ethBridge.requestStatuses` of the request in the latest state, as `toHuman()` renders it. */
    status: 'Pending' as unknown,
    /** The status in the state of each block, fixed when the block is produced. */
    statusAt: new Map<string, unknown>(),
    /** While true, new `requestStatuses` requests are answered only when the test settles them. */
    holdStatusReads: false,
    sent: [] as Sent[],
    best: new ReplaySubject<ReturnType<typeof header>>(1),
    finalized: new ReplaySubject<ReturnType<typeof header>>(1),
    api: {} as Record<string, unknown>,
  };

  /** The node handles a request with the state it has when the request arrives. */
  const handle = (method: string, params: unknown[]): unknown => {
    const key = String(method === 'state_queryStorageAt' ? (params[0] as unknown[])[0] : params[0]);
    const atBlock = method === 'state_getStorage' ? String(params[1]) : null;

    if (key.startsWith('requestSubmissionHeight')) return 100;

    return atBlock ? (node.statusAt.get(atBlock) ?? null) : node.status;
  };

  const send = memoize((method: string, params: unknown[]): Promise<unknown> => {
    const value = handle(method, params);
    const settle = deferred<unknown>();
    const isHeld = node.holdStatusReads && JSON.stringify(params).includes('requestStatuses');
    const request = settle.promise.finally(() => send.unmemoize(method, params));

    // A held request that is rejected is still awaited by its callers; this keeps it from being unhandled.
    request.catch(() => undefined);
    node.sent.push({ method, params, settle });
    if (!isHeld) queueMicrotask(() => settle.resolve(value));

    return request;
  });

  const storageKey = (item: string, network: unknown, requestHash: unknown) => `${item}:${network}:${requestHash}`;

  node.api = {
    isConnected: true,
    runtimeVersion: { specVersion: u64(142) },
    consts: { ethBridge: { outgoingApprovalDelayMs: u64(120_000) } },
    // Latest-state reads (no callback): one `state_queryStorageAt` per key, shared while outstanding.
    query: {
      ethBridge: {
        requestStatuses: (network: unknown, requestHash: unknown) =>
          send('state_queryStorageAt', [[storageKey('requestStatuses', network, requestHash)]]).then(codec),
        requestSubmissionHeight: (network: unknown, requestHash: unknown) =>
          send('state_queryStorageAt', [[storageKey('requestSubmissionHeight', network, requestHash)]]).then(codec),
      },
    },
    // Reads pinned to a block: `state_getStorage(key, blockHash)`.
    at: async (blockHash: string) => ({
      query: {
        ethBridge: {
          requestStatuses: (network: unknown, requestHash: unknown) =>
            send('state_getStorage', [storageKey('requestStatuses', network, requestHash), blockHash]).then(codec),
          requestSubmissionHeight: (network: unknown, requestHash: unknown) =>
            send('state_getStorage', [storageKey('requestSubmissionHeight', network, requestHash), blockHash]).then(
              codec
            ),
        },
      },
    }),
    rx: {
      rpc: {
        chain: {
          subscribeNewHeads: () => node.best.asObservable(),
          subscribeFinalizedHeads: () => node.finalized.asObservable(),
        },
      },
    },
  };

  /** Produces block `number` (best and finalized) with the current status in its state. */
  const produce = (number: number) => {
    node.statusAt.set(hashOf(number), node.status);
    node.best.next(header(number));
    node.finalized.next(header(number));
  };

  return { node, produce };
};

const flush = async () => {
  for (let turn = 0; turn < 30; turn++) await Promise.resolve();
  await nextTick();
};

/** Settles a promise into a readable outcome without awaiting it. */
const track = <T>(promise: Promise<T>) => {
  const outcome: { done: boolean; value?: T; error?: unknown } = { done: false };

  promise.then(
    (value) => Object.assign(outcome, { done: true, value }),
    (error) => Object.assign(outcome, { done: true, error })
  );
  return outcome;
};

const outgoingRow = (overrides: Partial<IBridgeTransaction> = {}): IBridgeTransaction =>
  ({
    id: 'history-1',
    type: Operation.EthBridgeOutgoing,
    transactionState: ETH_BRIDGE_STATES.SORA_PENDING,
    hash: REQUEST,
    ...overrides,
  }) as IBridgeTransaction;

const scopes: EffectScope[] = [];

const openPage = (row: IBridgeTransaction) => {
  const scope = effectScope();
  scopes.push(scope);

  return { scope, ...scope.run(() => useEthBridgeApprovalDelay(computed(() => row)))! };
};

describe('approval-delay panel on the real EthBridgeApi', () => {
  let fake: ReturnType<typeof createNode>;

  beforeEach(() => {
    fake = createNode();
    fake.produce(100);
    ethBridgeApi.setConnection({ api: fake.node.api } as never);
    ethBridgeApi.accountStorage = undefined;
    settings.blockNumber = 100;
    settings.nodeIsConnected = true;
  });

  afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.stop());
    vi.restoreAllMocks();
    localStorage.clear();
  });

  describe('its chain reads never share a request with latest-state reads', () => {
    it('gives a concurrent latest-state caller its own reply while the panel read is outstanding, also after the page closes', async () => {
      // The panel's status read at block 100 is answered late; the node handled it while Pending.
      fake.node.holdStatusReads = true;
      const page = openPage(outgoingRow());
      await flush();
      const panelRead = fake.node.sent.find(({ params }) => JSON.stringify(params).includes('requestStatuses'));
      expect(panelRead).toBeDefined();
      expect(page.progress.value).toBeNull();

      // The request is approved. History restoration reads the latest state of the same item.
      fake.node.holdStatusReads = false;
      fake.node.status = 'ApprovalsReady';
      const restoration = track(ethBridgeApi.getRequestStatus(REQUEST));
      await flush();
      expect(restoration).toEqual({ done: true, value: 'ApprovalsReady' });

      // The page closes with its read still outstanding; a later latest-state caller is not affected.
      page.scope.stop();
      const afterClose = track(ethBridgeApi.getRequestStatus(REQUEST));
      await flush();
      expect(afterClose).toEqual({ done: true, value: 'ApprovalsReady' });

      // The panel's late reply changes nothing for anyone.
      panelRead!.settle.resolve('Pending');
      await flush();
      expect(page.progress.value).toBeNull();
      expect(panelRead!.method).toBe('state_getStorage');
      expect(panelRead!.params[1]).toBe(hashOf(100));

      // A reopened page reads again at its own block and shows nothing for the approved request.
      fake.produce(101);
      settings.blockNumber = 101;
      const reopened = openPage(outgoingRow());
      await flush();
      expect(reopened.progress.value).toBeNull();
      expect(mocks.useBridgeStore).not.toHaveBeenCalled();
    });

    it('does not pass a failed panel read on to a concurrent latest-state caller', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      fake.node.holdStatusReads = true;
      const page = openPage(outgoingRow());
      await flush();
      const panelRead = fake.node.sent.find(({ params }) => JSON.stringify(params).includes('requestStatuses'))!;

      fake.node.holdStatusReads = false;
      const tracker = track(ethBridgeApi.getRequestStatus(REQUEST));
      panelRead.settle.reject(new Error('panel read timed out'));
      await flush();

      expect(tracker).toEqual({ done: true, value: 'Pending' });
      expect(page.progress.value).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('sends only reads pinned to block hashes', async () => {
      const page = openPage(outgoingRow());
      await flush();
      fake.produce(101);
      settings.blockNumber = 101;
      await flush();

      expect(page.progress.value).toMatchObject({ block: 101, isFinalized: true });
      expect(fake.node.sent.length).toBeGreaterThan(0);
      for (const { method, params } of fake.node.sent) {
        expect(method).toBe('state_getStorage');
        expect([hashOf(100), hashOf(101)]).toContain(params[1]);
      }
    });
  });

  describe('its saved-history lookup has no side effects', () => {
    it('reads a legacy-only saved row without migrating storage or touching the SDK history cache', async () => {
      const current = 'cnCurrentIdentity';
      const legacy = 'cnLegacyIdentity';
      const legacyKey = `account:${legacy}.ethBridgeHistory`;
      const saved = JSON.stringify({ 'history-1': { ...outgoingRow(), blockId: '0xblock', txId: '0xextrinsic' } });
      localStorage.setItem(legacyKey, saved);
      ethBridgeApi.accountStorage = new AccountStorage(current, [legacy]);
      const cache = (ethBridgeApi as unknown as { _history: unknown })._history;
      const cacheBefore = JSON.stringify(cache);
      const setItem = vi.spyOn(localStorage, 'setItem');
      const removeItem = vi.spyOn(localStorage, 'removeItem');
      const getHistory = vi.spyOn(ethBridgeApi, 'getHistory');
      const accountGet = vi.spyOn(SdkStorage.prototype, 'get');

      // The page's row has no request hash yet.
      const page = openPage(outgoingRow({ hash: undefined }));
      await flush();
      fake.produce(101);
      settings.blockNumber = 101;
      await flush();

      expect(page.progress.value).toMatchObject({ block: 101, isFinalized: true });
      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
      expect(getHistory).not.toHaveBeenCalled();
      expect(accountGet).not.toHaveBeenCalled();
      expect((ethBridgeApi as unknown as { _history: unknown })._history).toBe(cache);
      expect(JSON.stringify(cache)).toBe(cacheBefore);
      expect(localStorage.getItem(legacyKey)).toBe(saved);
      expect(localStorage.getItem(`account:${current}.ethBridgeHistory`)).toBeNull();
    });
  });
});
