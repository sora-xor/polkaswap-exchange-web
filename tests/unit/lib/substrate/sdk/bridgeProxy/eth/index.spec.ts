import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@polkadot/ui-keyring', () => ({
  Keyring: class {
    public loadAll = vi.fn();

    public getAccounts = vi.fn(() => []);
  },
}));

import { EthBridgeApi } from '@/lib/substrate/sdk/bridgeProxy/eth';
import { EthNetwork } from '@/lib/substrate/sdk/bridgeProxy/eth/consts';
import { AccountStorage } from '@/lib/substrate/sdk/storage';
import { Operation } from '@/lib/substrate/sdk/types';

/** Attaches a fake API object so the bridge methods run without a node connection. */
const createApi = (api: Record<string, unknown>) => {
  const bridge = new EthBridgeApi();
  bridge.setConnection({ api } as never);
  return bridge;
};

const u64 = (value: number) => ({ toNumber: () => value });

const BLOCK = `0x${'0b'.repeat(32)}`;

/**
 * An API object whose `at(blockHash)` returns a decoration with its own pinned storage queries, as
 * Polkadot.js does, next to latest-state queries that must not be used.
 */
const createPinnedApi = (pinned: Record<string, unknown>) => {
  const latest = { requestSubmissionHeight: vi.fn(), requestStatuses: vi.fn() };
  const at = vi.fn(async (_blockHash: string) => ({ query: { ethBridge: pinned } }));

  return { api: { at, query: { ethBridge: latest } }, at, latest };
};

describe('EthBridgeApi reads pinned to a block', () => {
  it('reads the registration height in the state of the given block', async () => {
    const requestSubmissionHeight = vi.fn(async () => u64(28_200_000));
    const { api, at, latest } = createPinnedApi({ requestSubmissionHeight });
    const bridge = createApi(api);

    await expect(bridge.getRequestSubmissionHeightAt(BLOCK, '0xrequest')).resolves.toBe(28_200_000);
    expect(at).toHaveBeenCalledWith(BLOCK);
    expect(requestSubmissionHeight).toHaveBeenCalledWith(EthNetwork.Ethereum, '0xrequest');
    expect(latest.requestSubmissionHeight).not.toHaveBeenCalled();
  });

  it('reads the request status in the state of the given block, as getRequestStatus renders it', async () => {
    const requestStatuses = vi
      .fn()
      .mockResolvedValueOnce({ toHuman: () => 'Pending' })
      .mockResolvedValueOnce({ toHuman: () => ({ Failed: 'Other' }) })
      .mockResolvedValueOnce({ toHuman: () => null });
    const { api, at, latest } = createPinnedApi({ requestStatuses });
    const bridge = createApi(api);

    await expect(bridge.getRequestStatusAt(BLOCK, '0xrequest')).resolves.toBe('Pending');
    await expect(bridge.getRequestStatusAt(BLOCK, '0xrequest')).resolves.toEqual({ Failed: 'Other' });
    await expect(bridge.getRequestStatusAt(BLOCK, '0xrequest')).resolves.toBeNull();
    expect(at).toHaveBeenCalledTimes(3);
    expect(at).toHaveBeenCalledWith(BLOCK);
    expect(requestStatuses).toHaveBeenCalledWith(EthNetwork.Ethereum, '0xrequest');
    expect(latest.requestStatuses).not.toHaveBeenCalled();
  });

  it('reads from the API object that was current when the read started', async () => {
    const first = createPinnedApi({ requestSubmissionHeight: vi.fn(async () => u64(120)) });
    const second = createPinnedApi({ requestSubmissionHeight: vi.fn(async () => u64(0)) });
    const bridge = createApi(first.api);

    const lookup = bridge.getRequestSubmissionHeightAt(BLOCK, '0xrequest');
    bridge.setConnection({ api: second.api } as never);

    await expect(lookup).resolves.toBe(120);
    expect(first.at).toHaveBeenCalledTimes(1);
    expect(second.at).not.toHaveBeenCalled();
  });
});

describe('EthBridgeApi.getSoraBlockHashByRequestHash (production code, unchanged)', () => {
  it('resolves the SORA block hash at the registration height', async () => {
    const getBlockHash = vi.fn(async () => ({ toString: () => '0xblock' }));
    const bridge = createApi({
      query: { ethBridge: { requestSubmissionHeight: vi.fn(async () => u64(42)) } },
      rpc: { chain: { getBlockHash } },
    });

    await expect(bridge.getSoraBlockHashByRequestHash('0xrequest')).resolves.toBe('0xblock');
    expect(getBlockHash).toHaveBeenCalledWith(42);
  });

  it('asks the same node for the block hash when the API is replaced right after the height resolves', async () => {
    // The incoming tracker is the only caller. Production reads the height and picks `this.api` for
    // the block hash in the same continuation; an extra await between them lets a node switch in.
    const height = Promise.resolve(u64(120));
    const nodeA = {
      query: { ethBridge: { requestSubmissionHeight: vi.fn(() => height) } },
      rpc: { chain: { getBlockHash: vi.fn(async () => ({ toString: () => '0xblockA' })) } },
    };
    const nodeB = {
      query: { ethBridge: { requestSubmissionHeight: vi.fn(async () => u64(0)) } },
      rpc: { chain: { getBlockHash: vi.fn(async () => ({ toString: () => '0x00' })) } },
    };
    const bridge = createApi(nodeA);

    const lookup = bridge.getSoraBlockHashByRequestHash('0xrequest');
    // Queued on the same reply, after the lookup's own continuation.
    void height.then(() => bridge.setConnection({ api: nodeB } as never));

    await expect(lookup).resolves.toBe('0xblockA');
    expect(nodeA.rpc.chain.getBlockHash).toHaveBeenCalledWith(120);
    expect(nodeB.rpc.chain.getBlockHash).not.toHaveBeenCalled();
  });
});

describe('EthBridgeApi saved history (production code; why the approval-delay panel peeks instead)', () => {
  const current = 'cnTestAccount';
  const legacy = 'cnLegacyAccount';
  const row = { id: 'history-1', type: Operation.EthBridgeOutgoing, hash: `0x${'aa'.repeat(32)}` };
  const keys = [`account:${current}.ethBridgeHistory`, `account:${legacy}.ethBridgeHistory`];

  afterEach(() => keys.forEach((key) => localStorage.removeItem(key)));

  it('getHistory migrates a legacy-only history to the current key; peek reads it without writing', () => {
    const bridge = new EthBridgeApi();
    bridge.accountStorage = new AccountStorage(current, [legacy]);
    localStorage.setItem(keys[1], JSON.stringify({ [row.id]: row }));
    const setItem = vi.spyOn(localStorage, 'setItem');
    const removeItem = vi.spyOn(localStorage, 'removeItem');
    const cache = (bridge as unknown as { _history: unknown })._history;

    try {
      expect(JSON.parse(bridge.accountStorage.peek(bridge.historyNamespace))).toEqual({ [row.id]: row });
      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
      expect((bridge as unknown as { _history: unknown })._history).toBe(cache);
      expect(localStorage.getItem(keys[0])).toBeNull();

      // The production reader moves the legacy value and replaces the SDK's history cache.
      expect(bridge.getHistory(row.id)).toEqual(row);
      expect(setItem).toHaveBeenCalledWith(keys[0], JSON.stringify({ [row.id]: row }));
      expect(removeItem).toHaveBeenCalledWith(keys[1]);
      expect((bridge as unknown as { _history: unknown })._history).not.toBe(cache);
    } finally {
      setItem.mockRestore();
      removeItem.mockRestore();
    }
  });
});

describe('EthBridgeApi.getOutgoingApprovalDelayMs', () => {
  it('returns the runtime constant in milliseconds', () => {
    const bridge = createApi({ consts: { ethBridge: { outgoingApprovalDelayMs: u64(120_000) } } });

    expect(bridge.getOutgoingApprovalDelayMs()).toBe(120_000);
  });

  it('returns 0 for runtimes without the constant', () => {
    expect(createApi({ consts: {} }).getOutgoingApprovalDelayMs()).toBe(0);
    expect(createApi({ consts: { ethBridge: {} } }).getOutgoingApprovalDelayMs()).toBe(0);
  });

  it('returns 0 for a value that cannot be a delay', () => {
    expect(
      createApi({ consts: { ethBridge: { outgoingApprovalDelayMs: u64(Number.NaN) } } }).getOutgoingApprovalDelayMs()
    ).toBe(0);
    expect(
      createApi({ consts: { ethBridge: { outgoingApprovalDelayMs: u64(-1) } } }).getOutgoingApprovalDelayMs()
    ).toBe(0);
  });
});
