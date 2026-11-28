import { computed, nextTick, reactive, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEthBridgeApprovalDelay } from '@/composables/useEthBridgeApprovalDelay';
import { Operation, TransactionStatus } from '@/lib/substrate/sdk/types';
import { ETH_BRIDGE_STATES } from '@/utils/bridge/eth/constants';

import type { IBridgeTransaction } from '@/lib/substrate/sdk';
import type { Nullable } from '@/types/common';

const mocks = vi.hoisted(() => ({
  getOutgoingApprovalDelayMs: vi.fn(() => 120_000),
  /** Every member of `ethBridgeApi` the composable touched other than the delay getter. */
  touched: [] as string[],
  settings: { nodeIsConnected: true, blockNumber: 28_400_000 },
}));

vi.mock('@/utils/bridge/eth/api', () => ({
  // Only the delay getter exists: reaching for the API object, history, storage or any chain read fails.
  ethBridgeApi: new Proxy(
    {},
    {
      get: (_target, property) => {
        if (property === 'getOutgoingApprovalDelayMs') return mocks.getOutgoingApprovalDelayMs;
        mocks.touched.push(String(property));
        throw new Error(`unexpected ethBridgeApi access: ${String(property)}`);
      },
    }
  ),
}));

const settingsStore = reactive(mocks.settings);

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => settingsStore,
}));

const REQUEST = `0x${'aa'.repeat(32)}`;

const row = (overrides: Partial<IBridgeTransaction> = {}): IBridgeTransaction =>
  ({
    id: 'history-1',
    type: Operation.EthBridgeOutgoing,
    transactionState: ETH_BRIDGE_STATES.SORA_PENDING,
    hash: REQUEST,
    ...overrides,
  }) as IBridgeTransaction;

const setup = (initial: Nullable<IBridgeTransaction>) => {
  const item = ref<Nullable<IBridgeTransaction>>(initial);
  const { delaySeconds } = useEthBridgeApprovalDelay(computed(() => item.value));

  return { item, delaySeconds };
};

describe('useEthBridgeApprovalDelay', () => {
  beforeEach(() => {
    mocks.getOutgoingApprovalDelayMs.mockReset().mockReturnValue(120_000);
    mocks.touched.length = 0;
    settingsStore.nodeIsConnected = true;
    settingsStore.blockNumber = 28_400_000;
  });

  afterEach(() => {
    expect(mocks.touched).toEqual([]);
    vi.useRealTimers();
  });

  it('gives the runtime delay in seconds for an outgoing Hashi transfer waiting for approvals', () => {
    expect(setup(row()).delaySeconds.value).toBe(120);
  });

  it('also covers a waiting row that has no request hash yet', () => {
    expect(setup(row({ hash: undefined })).delaySeconds.value).toBe(120);
    expect(setup(row({ hash: '' })).delaySeconds.value).toBe(120);
  });

  it('rounds down, so the notice never states a longer minimum than the runtime', () => {
    mocks.getOutgoingApprovalDelayMs.mockReturnValue(1_500);
    expect(setup(row()).delaySeconds.value).toBe(1);

    mocks.getOutgoingApprovalDelayMs.mockReturnValue(999);
    expect(setup(row()).delaySeconds.value).toBe(0);
  });

  it('is 0 on a runtime without the delay', () => {
    mocks.getOutgoingApprovalDelayMs.mockReturnValue(0);

    expect(setup(row()).delaySeconds.value).toBe(0);
  });

  it('is 0 without a row, for incoming transfers and for other bridges', () => {
    expect(setup(null).delaySeconds.value).toBe(0);
    const types: IBridgeTransaction['type'][] = [
      Operation.EthBridgeIncoming,
      Operation.EvmOutgoing,
      Operation.EvmIncoming,
      Operation.SubstrateOutgoing,
      Operation.SubstrateIncoming,
    ];

    for (const type of types) {
      expect(setup(row({ type })).delaySeconds.value, String(type)).toBe(0);
    }
  });

  it('is 0 in every other transfer state', () => {
    for (const transactionState of Object.values(ETH_BRIDGE_STATES).filter(
      (state) => state !== ETH_BRIDGE_STATES.SORA_PENDING
    )) {
      expect(setup(row({ transactionState })).delaySeconds.value, transactionState).toBe(0);
    }
  });

  it('is 0 once the SDK knows the SORA extrinsic failed or its outcome is unknown', async () => {
    // `dropped` and `finalitytimeout` are Polkadot.js status names the SDK saves in lower case.
    const failed: IBridgeTransaction['status'][] = [
      TransactionStatus.Error,
      TransactionStatus.Invalid,
      TransactionStatus.Usurped,
      'dropped',
      'finalitytimeout',
    ];

    for (const status of failed) {
      expect(setup(row({ status })).delaySeconds.value, String(status)).toBe(0);
    }
    for (const status of [undefined, TransactionStatus.InBlock, TransactionStatus.Finalized]) {
      expect(setup(row({ status })).delaySeconds.value, String(status)).toBe(120);
    }

    const { item, delaySeconds } = setup(row({ status: TransactionStatus.Finalized }));
    expect(delaySeconds.value).toBe(120);
    item.value = row({ status: TransactionStatus.Error });
    await nextTick();
    expect(delaySeconds.value).toBe(0);
  });

  it('is 0 while the node is disconnected and returns on reconnect', async () => {
    const { delaySeconds } = setup(row());

    settingsStore.nodeIsConnected = false;
    await nextTick();
    expect(delaySeconds.value).toBe(0);

    settingsStore.nodeIsConnected = true;
    await nextTick();
    expect(delaySeconds.value).toBe(120);
  });

  it('follows a runtime upgrade or node switch with the next wallet block update', async () => {
    const { delaySeconds } = setup(row());
    expect(delaySeconds.value).toBe(120);

    mocks.getOutgoingApprovalDelayMs.mockReturnValue(180_000);
    settingsStore.blockNumber += 1;
    await nextTick();
    expect(delaySeconds.value).toBe(180);

    mocks.getOutgoingApprovalDelayMs.mockReturnValue(0);
    settingsStore.blockNumber += 1;
    await nextTick();
    expect(delaySeconds.value).toBe(0);
  });

  it('a delay that was not loaded yet appears once the metadata is there', async () => {
    mocks.getOutgoingApprovalDelayMs.mockReturnValue(0);
    const { delaySeconds } = setup(row());
    expect(delaySeconds.value).toBe(0);

    mocks.getOutgoingApprovalDelayMs.mockReturnValue(120_000);
    settingsStore.blockNumber += 1;
    await nextTick();
    expect(delaySeconds.value).toBe(120);
  });

  it('follows the page row as it changes', async () => {
    const { item, delaySeconds } = setup(row());
    expect(delaySeconds.value).toBe(120);

    item.value = row({ transactionState: ETH_BRIDGE_STATES.EVM_PENDING });
    await nextTick();
    expect(delaySeconds.value).toBe(0);

    item.value = row({ id: 'history-2' });
    await nextTick();
    expect(delaySeconds.value).toBe(120);

    item.value = row({ type: Operation.EthBridgeIncoming });
    await nextTick();
    expect(delaySeconds.value).toBe(0);
  });

  it('only reads the metadata constant: no chain read, history, subscription or timer', async () => {
    vi.useFakeTimers();
    const { item, delaySeconds } = setup(row({ hash: undefined }));

    expect(delaySeconds.value).toBe(120);
    for (let block = 1; block <= 5; block++) {
      settingsStore.blockNumber += 1;
      await nextTick();
      void delaySeconds.value;
    }
    item.value = null;
    await nextTick();
    void delaySeconds.value;

    expect(vi.getTimerCount()).toBe(0);
    // One metadata read per evaluation, no arguments, nothing else on `ethBridgeApi` (checked in afterEach).
    expect(mocks.getOutgoingApprovalDelayMs).toHaveBeenCalledTimes(6);
    expect(mocks.getOutgoingApprovalDelayMs.mock.calls.every((args) => args.length === 0)).toBe(true);
  });

  it('does not read the metadata for rows that cannot show the notice', () => {
    void setup(row({ type: Operation.EthBridgeIncoming })).delaySeconds.value;
    void setup(row({ transactionState: ETH_BRIDGE_STATES.EVM_COMMITED })).delaySeconds.value;
    settingsStore.nodeIsConnected = false;
    void setup(row()).delaySeconds.value;

    expect(mocks.getOutgoingApprovalDelayMs).not.toHaveBeenCalled();
  });
});
