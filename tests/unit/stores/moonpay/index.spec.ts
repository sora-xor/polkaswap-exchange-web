import { createPinia, setActivePinia } from 'pinia';
import { Interface } from 'ethers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

const shared = vi.hoisted(() => {
  const moonpayApi = {
    publicKey: '',
    getTransactionsByExtId: vi.fn<() => Promise<unknown>>(),
    getCurrencies: vi.fn<() => Promise<unknown>>(),
  };
  const walletStore = {
    isLoggedIn: true,
    address: '5FAKEADDRESS',
  };
  const waitForEvmTransaction = vi.fn<() => Promise<{ status: number | null; hash: string } | null>>();
  const getEvmTransaction = vi.fn<() => Promise<{ data: string; to: string; hash: string; value?: bigint } | null>>();

  return {
    moonpayApi,
    walletStore,
    waitForEvmTransaction,
    getEvmTransaction,
  };
});

vi.mock('@/stores/wallet', async () => {
  const { reactive } = await import('vue');
  shared.walletStore = reactive(shared.walletStore);
  return { useWalletStore: () => shared.walletStore };
});

vi.mock('@/utils/ethers-util', () => ({
  __esModule: true,
  default: {
    waitForEvmTransaction: shared.waitForEvmTransaction,
    getEvmTransaction: shared.getEvmTransaction,
  },
}));

import { useMoonpayStore } from '@/stores/moonpay';

describe('moonpay store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    shared.walletStore.isLoggedIn = true;
    shared.walletStore.address = '5FAKEADDRESS';
    shared.moonpayApi.publicKey = '';
    shared.moonpayApi.getTransactionsByExtId.mockReset();
    shared.moonpayApi.getTransactionsByExtId.mockResolvedValue([]);
    shared.moonpayApi.getCurrencies.mockReset();
    shared.moonpayApi.getCurrencies.mockResolvedValue([]);
    shared.waitForEvmTransaction.mockReset();
    shared.waitForEvmTransaction.mockResolvedValue({ status: 1, hash: '0xhash' });
    shared.getEvmTransaction.mockReset();
    shared.getEvmTransaction.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores local moonpay ui state without delegating through the legacy bridge', () => {
    const store = useMoonpayStore();

    store.setDialogVisibility(true);
    store.setNotificationVisibility(true);
    store.setNotificationKey('success' as any);
    store.setConfirmationVisibility(true);
    store.setBridgeTxData({
      data: { id: 'bridge-1' } as any,
      startBridgeButtonVisibility: true,
    });

    expect(store.dialogVisibility).toBe(true);
    expect(store.notificationVisibility).toBe(true);
    expect(store.notificationKey).toBe('success');
    expect(store.confirmationVisibility).toBe(true);
    expect(store.bridgeTransactionData).toEqual({ id: 'bridge-1' });
    expect(store.startBridgeButtonVisibility).toBe(true);
  });

  it('updates moonpay account records through the Pinia moonpay api instance', () => {
    const store = useMoonpayStore();
    store.api = {
      accountRecords: {
        existing: '0xold',
      },
    } as any;

    store.setAccountRecord('moonpay-1', '0xhash');

    expect(store.api.accountRecords).toEqual({
      existing: '0xold',
      'moonpay-1': '0xhash',
    });
  });

  it('loads transactions from the moonpay api when wallet data is available', async () => {
    const store = useMoonpayStore();
    store.api = shared.moonpayApi as any;
    store.api.publicKey = 'moonpay-key';
    shared.moonpayApi.getTransactionsByExtId.mockResolvedValue([{ id: 'tx-1' }]);

    await store.getTransactions(true);

    expect(shared.moonpayApi.getTransactionsByExtId).toHaveBeenCalledWith('5FAKEADDRESS');
    expect(store.transactions).toEqual([{ id: 'tx-1' }]);
    expect(store.transactionsFetching).toBe(false);
  });

  it('normalizes malformed transaction responses to an empty array', async () => {
    const store = useMoonpayStore();
    store.api = shared.moonpayApi as any;
    store.api.publicKey = 'moonpay-key';
    shared.moonpayApi.getTransactionsByExtId.mockResolvedValue({ id: 'tx-1' });

    await store.getTransactions(true);

    expect(store.transactions).toEqual([]);
    expect(store.transactionsFetching).toBe(false);
  });

  it('skips transaction loading when moonpay is not initialised', async () => {
    const store = useMoonpayStore();
    store.api = shared.moonpayApi as any;
    store.api.publicKey = '';

    await store.getTransactions();

    expect(shared.moonpayApi.getTransactionsByExtId).not.toHaveBeenCalled();
  });

  it.each(['missing key', 'logout', 'missing account'])(
    'clears previous history on a fresh lookup with %s',
    async (change) => {
      const store = useMoonpayStore();
      store.api.publicKey = change === 'missing key' ? '' : 'test';
      if (change === 'logout') shared.walletStore.isLoggedIn = false;
      if (change === 'missing account') shared.walletStore.address = '';
      store.transactions = [{ id: 'old' }] as never;
      const request = vi.spyOn(store.api, 'getTransactionsByExtId').mockResolvedValue([]);
      await store.getTransactions(true);
      expect(request).not.toHaveBeenCalled();
      expect(store.transactions).toEqual([]);
    }
  );

  it('ignores an old account response and lets the new account fetch without waiting for it', async () => {
    const store = useMoonpayStore();
    store.api = shared.moonpayApi as never;
    store.api.publicKey = 'moonpay-key';
    let resolveOld!: (value: unknown) => void;
    let resolveCurrent!: (value: unknown) => void;
    shared.moonpayApi.getTransactionsByExtId
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveCurrent = resolve;
          })
      );
    const old = store.getTransactions();
    shared.walletStore.address = '5NEWACCOUNT';
    expect(store.transactionsFetching).toBe(false);
    const current = store.getTransactions();
    resolveOld([{ id: 'wrong-account-completed', status: 'completed' }]);
    await old;
    expect(store.transactions).toEqual([]);
    expect(store.transactionsFetching).toBe(true);
    resolveCurrent([{ id: 'current-account' }]);
    await current;
    expect(store.transactions).toEqual([{ id: 'current-account' }]);
    expect(store.transactionsFetching).toBe(false);
    expect(shared.moonpayApi.getTransactionsByExtId).toHaveBeenNthCalledWith(2, '5NEWACCOUNT');
  });

  it('revokes a request even when the same account reconnects before its result arrives', async () => {
    const store = useMoonpayStore();
    store.api = shared.moonpayApi as never;
    store.api.publicKey = 'moonpay-key';
    let resolve!: (value: unknown) => void;
    shared.moonpayApi.getTransactionsByExtId.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const pending = store.getTransactions();
    shared.walletStore.isLoggedIn = false;
    shared.walletStore.isLoggedIn = true;
    resolve([{ id: 'old-session' }]);
    await pending;
    expect(store.transactions).toEqual([]);
    expect(store.transactionsFetching).toBe(false);
  });

  it.each(['publicKey', 'soraNetwork', 'instance', 'reset'])(
    'ignores a stale provider response after %s changes',
    async (change) => {
      const store = useMoonpayStore();
      store.api = reactive({ ...shared.moonpayApi, publicKey: 'old-key', soraNetwork: 'prod' }) as never;
      let rejectOld!: (error: unknown) => void;
      shared.moonpayApi.getTransactionsByExtId.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectOld = reject;
          })
      );
      const pending = store.getTransactions();
      if (change === 'reset') store.reset();
      else if (change === 'instance') store.api = { ...shared.moonpayApi, publicKey: 'new-key' } as never;
      else store.api[change as 'publicKey' | 'soraNetwork'] = 'changed';
      store.transactions = [{ id: 'new-context-data' }] as never;
      rejectOld(new Error('old request failed'));
      await pending;
      expect(store.transactions).toEqual([{ id: 'new-context-data' }]);
      expect(store.transactionsFetching).toBe(false);
    }
  );

  it('loads currencies directly from the moonpay api', async () => {
    const store = useMoonpayStore();
    store.api = shared.moonpayApi as any;
    shared.moonpayApi.getCurrencies.mockResolvedValue([{ id: 'usd', code: 'usd' }]);

    await store.getCurrencies();

    expect(shared.moonpayApi.getCurrencies).toHaveBeenCalledTimes(1);
    expect(store.currencies).toEqual([{ id: 'usd', code: 'usd' }]);
  });

  it('normalizes malformed currency responses to an empty array', async () => {
    const store = useMoonpayStore();
    store.api = shared.moonpayApi as any;
    shared.moonpayApi.getCurrencies.mockResolvedValue({ id: 'usd', code: 'usd' });

    await store.getCurrencies();

    expect(store.currencies).toEqual([]);
  });

  it('creates polling that refreshes transactions and clears the timestamp on stop', async () => {
    vi.useFakeTimers();
    const store = useMoonpayStore();
    store.api = shared.moonpayApi as any;
    store.api.publicKey = 'moonpay-key';
    const getTransactionsSpy = vi.spyOn(store, 'getTransactions').mockResolvedValue(undefined);

    const stopPolling = await store.createTransactionsPolling();

    expect(store.pollingTimestamp).toBeGreaterThan(0);

    vi.advanceTimersByTime(15_000);
    await Promise.resolve();

    expect(getTransactionsSpy).toHaveBeenCalledTimes(1);

    stopPolling();

    expect(store.pollingTimestamp).toBe(0);
  });

  it('parses native ethereum transfer data', async () => {
    const store = useMoonpayStore();
    shared.getEvmTransaction.mockResolvedValue({
      data: '0x',
      to: '0xreceiver',
      hash: '0xhash',
      value: 1000000000000000000n,
    });

    const result = await store.getTransactionTranserData('0xhash');

    expect(shared.waitForEvmTransaction).toHaveBeenCalledWith('0xhash');
    expect(result).toEqual({
      amount: '1000000000000000000',
      address: '0x0000000000000000000000000000000000000000',
      to: '0xreceiver',
    });
  });

  it.each([null, { status: null, hash: '0xhash' }, { status: 0, hash: '0xhash' }, { status: 1, hash: '0xother' }])(
    'rejects an unconfirmed, reverted or unrelated receipt %j',
    async (receipt) => {
      shared.waitForEvmTransaction.mockResolvedValue(receipt);
      shared.getEvmTransaction.mockResolvedValue({ hash: '0xhash', data: '0x', to: '0xreceiver', value: 1n });
      expect(await useMoonpayStore().getTransactionTranserData('0xhash')).toBeNull();
      expect(shared.getEvmTransaction).not.toHaveBeenCalled();
    }
  );

  it('keeps all ERC-20 base units for conversion with the registered external precision', async () => {
    const recipient = '0x1111111111111111111111111111111111111111';
    const data = new Interface(['function transfer(address to, uint256 value)']).encodeFunctionData('transfer', [
      recipient,
      9007199254740993n,
    ]);
    shared.getEvmTransaction.mockResolvedValue({ hash: '0xhash', data, to: '0xtoken' });
    expect(await useMoonpayStore().getTransactionTranserData('0xhash')).toEqual({
      amount: '9007199254740993',
      address: '0xtoken',
      to: recipient,
    });
  });

  it('rejects a different transaction after a matching receipt', async () => {
    shared.getEvmTransaction.mockResolvedValue({ hash: '0xother', data: '0x', to: '0xreceiver', value: 1n });
    expect(await useMoonpayStore().getTransactionTranserData('0xhash')).toBeNull();
  });

  it('returns null when ethereum transaction parsing fails', async () => {
    const store = useMoonpayStore();
    shared.getEvmTransaction.mockResolvedValue({
      data: '0xdeadbeef',
      hash: '0xhash',
      to: '0xtoken',
    });

    const result = await store.getTransactionTranserData('0xhash');

    expect(result).toBeNull();
  });
});
