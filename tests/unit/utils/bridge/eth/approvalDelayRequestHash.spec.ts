import { ReplaySubject } from 'rxjs';
import { computed, effectScope, reactive } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BridgeTxStatus } from '@/lib/substrate/sdk/bridgeProxy/consts';
import { Operation } from '@/lib/substrate/sdk/types';
import { ETH_BRIDGE_STATES } from '@/utils/bridge/eth/constants';

import type { IBridgeTransaction } from '@/lib/substrate/sdk';

const REQUEST = `0x${'aa'.repeat(32)}`;

/**
 * Runs the production outgoing reducer next to the approval-delay composable. The reducer reads and
 * writes saved SDK history; the page reads a separate copy (as `bridgeStore.activeTransaction`
 * does) that is not refreshed while the reducer waits for approvals. The panel must find the
 * request hash in saved history by itself, without refreshing or writing anything.
 */
type HeadStream = { next: (value: unknown) => void; asObservable: () => unknown };

const mocks = vi.hoisted(() => ({
  persisted: {} as Record<string, unknown>,
  best: null as unknown as HeadStream,
  finalized: null as unknown as HeadStream,
  saveHistory: vi.fn(),
  useBridgeStore: vi.fn(),
}));

const ethBridgeApiMock = vi.hoisted(() => ({
  api: {
    isConnected: true,
    runtimeVersion: { specVersion: { toNumber: () => 142 } },
    rx: {
      rpc: {
        chain: {
          subscribeNewHeads: () => mocks.best.asObservable(),
          subscribeFinalizedHeads: () => mocks.finalized.asObservable(),
        },
      },
    },
  },
  historyNamespace: 'ethBridgeHistory',
  /** Saved SDK history as the side-effect-free `AccountStorage.peek` returns it. */
  accountStorage: { peek: vi.fn(() => JSON.stringify({ [String(mocks.persisted.id)]: mocks.persisted })) },
  getHistory: vi.fn((id: string) => (mocks.persisted.id === id ? mocks.persisted : null)),
  saveHistory: mocks.saveHistory,
  getRequestStatus: vi.fn(),
  getApprovedRequest: vi.fn(),
  subscribeOnRequestStatus: vi.fn(),
  getRequestSubmissionHeightAt: vi.fn(),
  getRequestStatusAt: vi.fn(),
  getOutgoingApprovalDelayMs: vi.fn(),
}));

vi.mock('@/utils/bridge/eth/api', () => ({
  ethBridgeApi: ethBridgeApiMock,
}));

vi.mock('@/stores/bridge', () => ({ useBridgeStore: mocks.useBridgeStore }));

vi.mock('@/stores/settings', async () => {
  const { reactive: makeReactive } = await import('vue');
  const store = makeReactive({ blockNumber: 100, nodeIsConnected: true });

  return { useSettingsStore: () => store };
});

import { useEthBridgeApprovalDelay } from '@/composables/useEthBridgeApprovalDelay';
import { useSettingsStore } from '@/stores/settings';
import { EthBridgeOutgoingReducer } from '@/utils/bridge/eth/classes/reducers';

/** The mocked store above: a plain reactive object whose block number the test advances. */
const settings = useSettingsStore() as unknown as { blockNumber: number; nodeIsConnected: boolean };

const hashOf = (block: number) => `0x${block.toString(16).padStart(8, '0')}${'cd'.repeat(28)}`;
const header = (block: number) => ({
  number: { toNumber: () => block },
  hash: { toHex: () => hashOf(block) },
  parentHash: { toHex: () => hashOf(block - 1) },
});

let lastBlock = 100;

/** The node reports a new best and finalized block, 6 s per block later, and so does the wallet's store. */
const advanceTo = async (block: number) => {
  await vi.advanceTimersByTimeAsync(Math.max(block - lastBlock, 0) * 6_000);
  lastBlock = Math.max(lastBlock, block);
  mocks.best.next(header(block));
  mocks.finalized.next(header(block));
  settings.blockNumber = block;
  await vi.advanceTimersByTimeAsync(0);
};

const createReducer = (updateHistory: () => void) =>
  new EthBridgeOutgoingReducer({
    addAsset: vi.fn(),
    getAssetByAddress: vi.fn(),
    getTransaction: () => mocks.persisted,
    updateTransaction: (id: string, params: Record<string, unknown>) => {
      if (id === mocks.persisted.id) Object.assign(mocks.persisted, params);
    },
    updateHistory,
    showNotification: vi.fn(),
    getActiveTransaction: () => mocks.persisted,
    addTransactionToProgress: vi.fn(),
    removeTransactionFromProgress: vi.fn(),
    isTransactionInProgress: vi.fn(() => false),
    beforeTransactionSign: vi.fn(),
    boundaryStates: {
      [Operation.EthBridgeOutgoing]: {
        done: ETH_BRIDGE_STATES.EVM_COMMITED,
        failed: [ETH_BRIDGE_STATES.SORA_REJECTED, ETH_BRIDGE_STATES.EVM_REJECTED],
      },
    },
    getBridgeHistoryInstance: vi.fn(),
    signExternalOutgoing: vi.fn(),
    signExternalIncoming: vi.fn(),
  } as any);

describe('Outgoing transfer page while the validators wait to sign (production reducer)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    lastBlock = 100;
    mocks.best = new ReplaySubject(1) as never;
    mocks.finalized = new ReplaySubject(1) as never;
    mocks.best.next(header(100));
    mocks.finalized.next(header(100));
    settings.blockNumber = 100;
    settings.nodeIsConnected = true;
    ethBridgeApiMock.getRequestStatus.mockResolvedValue(BridgeTxStatus.Pending);
    ethBridgeApiMock.getApprovedRequest.mockResolvedValue(null);
    ethBridgeApiMock.subscribeOnRequestStatus.mockReturnValue({ subscribe: () => ({ unsubscribe: vi.fn() }) });
    ethBridgeApiMock.getRequestSubmissionHeightAt.mockResolvedValue(100);
    ethBridgeApiMock.getRequestStatusAt.mockResolvedValue(BridgeTxStatus.Pending);
    ethBridgeApiMock.accountStorage.peek.mockImplementation(() =>
      JSON.stringify({ [String(mocks.persisted.id)]: mocks.persisted })
    );
    ethBridgeApiMock.getOutgoingApprovalDelayMs.mockReturnValue(120_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the delay from the request hash in saved history while the page copy has none', async () => {
    // The page entered SORA_PENDING before the SDK saved the request hash.
    mocks.persisted = {
      id: 'history-1',
      type: Operation.EthBridgeOutgoing,
      transactionState: ETH_BRIDGE_STATES.SORA_PENDING,
      blockId: '0xblock',
      txId: '0xextrinsic',
      externalNetwork: 1,
      to: '0xrecipient',
    };
    const pageRow = reactive({ ...mocks.persisted });
    const updateHistory = vi.fn();
    const scope = effectScope();
    const { progress } = scope.run(() =>
      useEthBridgeApprovalDelay(computed(() => pageRow as unknown as IBridgeTransaction))
    )!;
    await vi.advanceTimersByTimeAsync(0);
    expect(progress.value).toBeNull();

    // The SDK saves the request hash to saved history only.
    mocks.persisted.hash = REQUEST;
    const controller = new AbortController();
    const reducer = createReducer(updateHistory);
    const processing = reducer.changeState(mocks.persisted as any, controller.signal);
    const outcome = expect(processing).rejects.toMatchObject({ name: 'AbortError' });
    await advanceTo(101);

    // The reducer waits for approvals; the page copy still has no hash, and the panel shows anyway.
    expect(ethBridgeApiMock.getApprovedRequest).toHaveBeenCalledWith(REQUEST);
    expect(pageRow.hash).toBeUndefined();
    // Seen finalized at block 101, the first block after the hash appeared.
    expect(progress.value).toEqual({ block: 101, isFinalized: true, percent: 0, remainingMs: 150_000 });
    expect(ethBridgeApiMock.getRequestStatusAt).toHaveBeenLastCalledWith(hashOf(101), REQUEST);

    await advanceTo(110);
    expect(progress.value).toEqual({ block: 110, isFinalized: true, percent: 36, remainingMs: 96_000 });

    controller.abort();
    await outcome;
    scope.stop();

    // The panel wrote nothing and never used the history store; the transfer stayed where it was.
    expect(mocks.saveHistory).not.toHaveBeenCalled();
    expect(mocks.useBridgeStore).not.toHaveBeenCalled();
    expect(mocks.persisted.transactionState).toBe(ETH_BRIDGE_STATES.SORA_PENDING);
  });
});
