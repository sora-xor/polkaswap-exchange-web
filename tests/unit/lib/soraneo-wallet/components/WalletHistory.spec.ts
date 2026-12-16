import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mountSetup } from '@stubs/mountSetup';

// The SDK emits lowercase status keys in persisted history.
vi.mock('@/lib/substrate/sdk', async () => ({
  ...(await import('@stubs/sora-sdk')),
  TransactionStatus: (await import('@/lib/substrate/sdk/types')).TransactionStatus,
}));

const navigate = vi.hoisted(() => vi.fn());
const getExternalHistory = vi.hoisted(() => vi.fn<({ page }: { page: number }) => Promise<string[] | undefined>>());
const getHistory = vi.hoisted(() => vi.fn());
const getOperationMessage = vi.hoisted(() => vi.fn(() => 'operation-message'));
const walletStore = vi.hoisted(() => ({
  assets: [] as Array<Record<string, unknown>>,
  history: {} as Record<string, Record<string, unknown>>,
  externalHistory: {} as Record<string, Record<string, unknown>>,
  externalHistoryUpdates: {} as Record<string, Record<string, unknown>>,
  externalHistoryTotal: 32,
  shouldBalanceBeHidden: false,
  account: { address: 'account-address' },
  indexerType: 'polkaswap',
  indexers: {} as Record<string, { endpoint: string }>,
  resetExternalHistory: vi.fn(),
  saveExternalHistoryUpdates: vi.fn(),
  getHistory,
  setTxDetailsId: vi.fn(),
  getExternalHistory,
  navigate,
}));
const indexerState = reactive({
  polkaswap: {
    endpoint: 'https://indexer.example/graphql',
  },
});
walletStore.indexers = indexerState;

vi.mock('@/lib/soraneo-wallet/src/composables/useTransaction', () => ({
  useTransaction: () => ({
    t: (key: string) => key,
    formatDate: vi.fn(() => ''),
    getTitle: (item: { id: string }) => item.id,
    getOperationMessage,
  }),
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => walletStore,
}));

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => ({
    services: {
      dataParser: {
        supportedOperations: [],
      },
    },
  }),
}));

import WalletHistory from '@/lib/soraneo-wallet/src/components/WalletHistory.vue';
import { PaginationButton } from '@/lib/soraneo-wallet/src/consts';

/** Build the same id-keyed shape used by local and indexed wallet history. */
const historyRows = (first: number, count: number, timestamp?: number) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => {
      const id = `tx-${first + index}`;
      return [id, { id, type: 'Transfer', status: 'finalized', startTime: timestamp ?? 100 - first - index }];
    })
  );

/** Exercise the real pagination composable and the rendered transaction list. */
const mountHistory = async () => {
  const wrapper = mount(WalletHistory, {
    global: {
      stubs: { SearchInput: true, HistoryPagination: true, 's-icon': true },
      directives: { loading: () => undefined, button: () => undefined },
    },
  });
  await flushPromises();
  const ids = () => wrapper.findAll('.history-item-operation').map((item) => item.text());
  return { wrapper, ids };
};

describe('Wallet WalletHistory', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    walletStore.assets = [];
    walletStore.history = {};
    walletStore.externalHistory = {};
    walletStore.externalHistoryUpdates = {};
    walletStore.externalHistoryTotal = 32;
    walletStore.shouldBalanceBeHidden = false;
    walletStore.account = reactive({ address: 'account-address' });
    walletStore.indexerType = 'polkaswap';
    indexerState.polkaswap.endpoint = 'https://indexer.example/graphql';
    walletStore.resetExternalHistory.mockClear();
    walletStore.saveExternalHistoryUpdates.mockClear();
    walletStore.setTxDetailsId.mockClear();
    getExternalHistory.mockReset();
    getExternalHistory.mockImplementation(async ({ page }) =>
      Object.keys(walletStore.externalHistory).slice((page - 1) * 8, page * 8)
    );
    getHistory.mockClear();
    getOperationMessage.mockClear();
    navigate.mockClear();
  });

  it('requests the first account activity page from the indexer immediately on mount', async () => {
    walletStore.externalHistoryTotal = 0;

    const wrapper = mount(WalletHistory as any, {
      global: {
        stubs: {
          SearchInput: true,
          HistoryPagination: true,
        },
      },
    });

    await flushPromises();

    expect(walletStore.saveExternalHistoryUpdates).toHaveBeenCalledWith(true);
    expect(getExternalHistory).toHaveBeenCalledOnce();
    expect(getExternalHistory).toHaveBeenCalledWith({
      page: 1,
      address: 'account-address',
      assetAddress: '',
      pageAmount: 8,
      query: {},
    });
    expect(getHistory).toHaveBeenCalledOnce();

    wrapper.unmount();
  });

  it('loads account activity when the runtime indexer endpoint becomes available after mount', async () => {
    walletStore.externalHistoryTotal = 0;
    indexerState.polkaswap.endpoint = '';

    const wrapper = mount(WalletHistory as any, {
      global: {
        stubs: {
          SearchInput: true,
          HistoryPagination: true,
        },
      },
    });

    await flushPromises();

    expect(getExternalHistory).not.toHaveBeenCalled();
    expect(getHistory).toHaveBeenCalledOnce();

    indexerState.polkaswap.endpoint = 'https://indexer.example/graphql';
    await nextTick();
    await flushPromises();

    expect(getExternalHistory).toHaveBeenCalledOnce();
    expect(getExternalHistory).toHaveBeenCalledWith({
      page: 1,
      address: 'account-address',
      assetAddress: '',
      pageAmount: 8,
      query: {},
    });
    expect(getHistory).toHaveBeenCalledTimes(2);

    wrapper.unmount();
  });

  it.each(['history', 'externalHistory'] as const)(
    'keeps tied transactions on distinct pages when all of %s is loaded',
    async (source) => {
      walletStore.externalHistoryTotal = source === 'history' ? 0 : 10;
      walletStore[source] = historyRows(1, 10, 100);
      const { wrapper, ids } = await mountHistory();
      const firstPage = ids();

      await wrapper.vm.handlePaginationClick(PaginationButton.Last);
      expect([...firstPage, ...ids()]).toEqual(Object.keys(walletStore[source]));

      await wrapper.vm.handlePaginationClick(PaginationButton.Prev);
      expect(ids()).toEqual(firstPage);
    }
  );

  it('does not refill a shrinking last page from the preceding page', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = reactive(historyRows(1, 18));
    const { wrapper, ids } = await mountHistory();
    await wrapper.vm.handlePaginationClick(PaginationButton.Next);

    for (let i = 11; i <= 18; i++) delete walletStore.history[`tx-${i}`];
    await nextTick();
    expect(ids()).toEqual(['tx-9', 'tx-10']);

    delete walletStore.history['tx-9'];
    delete walletStore.history['tx-10'];
    await nextTick();
    expect(wrapper.vm.currentPage).toBe(1);
    expect(ids()).toEqual(Object.keys(walletStore.history));
  });

  it('pages from the end with sparse indexer results and restarts from the front after a reset', async () => {
    walletStore.externalHistoryTotal = 26;
    walletStore.externalHistory = reactive(historyRows(1, 8));
    getExternalHistory.mockResolvedValueOnce(Object.keys(walletStore.externalHistory));
    const { wrapper, ids } = await mountHistory();
    getExternalHistory.mockImplementationOnce(async () => {
      Object.assign(walletStore.externalHistory, historyRows(25, 2));
      return ['tx-25', 'tx-26'];
    });
    await wrapper.vm.handlePaginationClick(PaginationButton.Last);

    expect(getExternalHistory).toHaveBeenCalledWith(expect.objectContaining({ page: 4 }));
    expect(wrapper.vm.currentPage).toBe(4);
    expect(ids()).toEqual(['tx-25', 'tx-26']);

    getExternalHistory.mockImplementationOnce(async () => {
      Object.assign(walletStore.externalHistory, historyRows(17, 8));
      return Object.keys(historyRows(17, 8));
    });
    await wrapper.vm.handlePaginationClick(PaginationButton.Prev);
    expect(ids()).toEqual(Object.keys(historyRows(17, 8)));

    walletStore.resetExternalHistory.mockImplementationOnce(() => {
      for (const id of Object.keys(walletStore.externalHistory)) delete walletStore.externalHistory[id];
    });
    getExternalHistory.mockImplementationOnce(async () => {
      Object.assign(walletStore.externalHistory, historyRows(1, 8));
      return Object.keys(walletStore.externalHistory);
    });
    indexerState.polkaswap.endpoint = 'https://second.example/graphql';
    await flushPromises();
    expect(getExternalHistory).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
    expect(wrapper.vm.currentPage).toBe(1);
    expect(ids()).toEqual(Object.keys(historyRows(1, 8)));
  });

  it('keeps pagination available through empty filtered pages and never reuses another page’s matches', async () => {
    walletStore.externalHistory = reactive({});
    getExternalHistory.mockResolvedValueOnce([]);
    const { wrapper, ids } = await mountHistory();
    expect(ids()).toEqual([]);
    expect(wrapper.find('history-pagination-stub').exists()).toBe(true);

    getExternalHistory.mockImplementationOnce(async () => {
      Object.assign(walletStore.externalHistory, historyRows(9, 1));
      return ['tx-9'];
    });
    await wrapper.vm.handlePaginationClick(PaginationButton.Next);
    expect(ids()).toEqual(['tx-9']);
    getExternalHistory.mockResolvedValueOnce([]);
    await wrapper.vm.handlePaginationClick(PaginationButton.Next);
    expect(ids()).toEqual([]);
    expect(wrapper.find('history-pagination-stub').exists()).toBe(true);
    getExternalHistory.mockResolvedValueOnce(['tx-9']);
    await wrapper.vm.handlePaginationClick(PaginationButton.Prev);
    expect(ids()).toEqual(['tx-9']);
  });

  it('keeps indexer tie order after loading the final page before the middle page', async () => {
    walletStore.externalHistory = reactive({});
    walletStore.externalHistoryTotal = 24;
    getExternalHistory.mockImplementation(async ({ page }) => {
      const rows = historyRows(1 + (page - 1) * 8, 8, 99);
      Object.assign(walletStore.externalHistory, rows);
      return Object.keys(rows);
    });
    const { wrapper, ids } = await mountHistory();
    await wrapper.vm.handlePaginationClick(PaginationButton.Last);
    expect(ids()).toEqual(Object.keys(historyRows(17, 8)));
    await wrapper.vm.handlePaginationClick(PaginationButton.Prev);
    expect(ids()).toEqual(Object.keys(historyRows(9, 8)));
  });

  it('offsets indexed pages by pending local rows without dropping the last two transfers', async () => {
    walletStore.history = historyRows(1, 2);
    walletStore.externalHistory = reactive({});
    walletStore.externalHistoryTotal = 24;
    getExternalHistory.mockImplementation(async ({ page }) => {
      const rows = historyRows(3 + (page - 1) * 8, 8);
      Object.assign(walletStore.externalHistory, rows);
      return Object.keys(rows);
    });
    const { wrapper, ids } = await mountHistory();
    expect(ids()).toEqual(Object.keys(historyRows(1, 8)));
    await wrapper.vm.handlePaginationClick(PaginationButton.Last);
    expect(ids()).toEqual(['tx-25', 'tx-26']);
    expect(getExternalHistory).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3 }));
    await wrapper.vm.handlePaginationClick(PaginationButton.Prev);
    expect(ids()).toEqual(Object.keys(historyRows(17, 8)));
  });

  it('does not advance to a missing page when the indexer read fails', async () => {
    walletStore.externalHistory = historyRows(1, 8);
    const { wrapper, ids } = await mountHistory();
    getExternalHistory.mockResolvedValueOnce(undefined);
    await wrapper.vm.handlePaginationClick(PaginationButton.Next);
    expect(wrapper.vm.currentPage).toBe(1);
    expect(ids()).toEqual(Object.keys(walletStore.externalHistory));
    expect(wrapper.vm.loading).toBe(false);
  });

  it('ignores a delayed page and keeps the new endpoint loading until its own read finishes', async () => {
    const { wrapper } = await mountHistory();
    const old = Promise.withResolvers<string[]>();
    const current = Promise.withResolvers<string[]>();
    getExternalHistory.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const last = wrapper.vm.handlePaginationClick(PaginationButton.Last);
    indexerState.polkaswap.endpoint = 'https://next.example/graphql';
    await nextTick();
    old.resolve([]);
    await last;
    expect(wrapper.vm.currentPage).toBe(1);
    expect(wrapper.vm.loading).toBe(true);
    expect(getHistory).toHaveBeenCalledOnce();
    current.resolve([]);
    await flushPromises();
    expect(wrapper.vm.loading).toBe(false);
    expect(getHistory).toHaveBeenCalledTimes(2);
  });

  it('restarts at the first page when the account or asset changes and skips reads after logout', async () => {
    const { wrapper } = await mountHistory();
    await wrapper.vm.handlePaginationClick(PaginationButton.Last);
    walletStore.account.address = 'next-address';
    await flushPromises();
    expect(wrapper.vm.currentPage).toBe(1);
    expect(getExternalHistory).toHaveBeenLastCalledWith(expect.objectContaining({ address: 'next-address', page: 1 }));
    await wrapper.setProps({ asset: { address: 'xor' } });
    await flushPromises();
    expect(getExternalHistory).toHaveBeenLastCalledWith(expect.objectContaining({ assetAddress: 'xor', page: 1 }));
    getExternalHistory.mockClear();
    getHistory.mockClear();
    walletStore.account.address = '';
    await flushPromises();
    indexerState.polkaswap.endpoint = 'https://next.example/graphql';
    await flushPromises();
    expect(getExternalHistory).not.toHaveBeenCalled();
    expect(getHistory).not.toHaveBeenCalled();
  });

  it('only pages local rows after the indexer is disabled', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = historyRows(1, 10);
    const { wrapper, ids } = await mountHistory();
    indexerState.polkaswap.endpoint = '';
    await flushPromises();
    await wrapper.vm.handlePaginationClick(PaginationButton.Next);
    expect(ids()).toEqual(['tx-9', 'tx-10']);
    expect(getExternalHistory).toHaveBeenCalledOnce();
  });

  it('does not match missing symbols as the string undefined and cancels searches on unmount', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = historyRows(1, 2);
    walletStore.history['tx-2'].symbol = 'DEFI';
    walletStore.assets = [{ symbol: 'DEFI', address: 'defi' }];
    const { wrapper, ids } = await mountHistory();
    vi.useFakeTimers();
    wrapper.vm.query = 'DEF';
    await nextTick();
    expect(ids()).toEqual(['tx-2']);
    wrapper.unmount();
    walletStore.resetExternalHistory.mockClear();
    await vi.advanceTimersByTimeAsync(501);
    expect(walletStore.resetExternalHistory).not.toHaveBeenCalled();
    expect(getExternalHistory).toHaveBeenCalledOnce();
  });

  it('routes empty transaction detail requests back through the wallet store boundary', () => {
    const { state } = mountSetup(WalletHistory as any, {}, { emit: vi.fn() });

    state.handleOpenTransactionDetails();

    expect(navigate).toHaveBeenCalledWith({ name: 'Wallet' });
  });

  it('renders transaction messages from the activity history list', () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.shouldBalanceBeHidden = true;
    walletStore.history = {
      'tx-1': {
        id: 'tx-1',
        type: 'Transfer',
        status: 'finalized',
        startTime: 1,
      },
    };

    const wrapper = mount(WalletHistory as any, {
      global: {
        stubs: {
          SearchInput: true,
          HistoryPagination: true,
        },
      },
    });

    expect(wrapper.find('.history-item-title').text()).toBe('operation-message');
    expect(getOperationMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 'tx-1' }), true);
  });

  it('keeps included transactions pending and marks replacements as failed in the list', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = reactive({
      tx: { id: 'tx', type: 'Transfer', status: 'inblock', startTime: 1 },
    });
    const { wrapper } = await mountHistory();
    expect(wrapper.get('.history-item-title').text()).toBe('transaction.statuses.pending');
    expect(wrapper.find('.info-status--loading').exists()).toBe(true);
    expect(getOperationMessage).not.toHaveBeenCalled();

    walletStore.history.tx.status = 'usurped';
    await nextTick();
    expect(wrapper.find('.info-status--error').exists()).toBe(true);
    expect(wrapper.find('.info-status--loading').exists()).toBe(false);
    expect(getOperationMessage).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('formats a destination rejection as an error even when the source transaction finalized', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = {
      tx: { id: 'tx', type: 'EthBridgeOutgoing', status: 'finalized', transactionState: 'EVM_REJECTED', startTime: 1 },
    };
    const { wrapper } = await mountHistory();
    expect(wrapper.find('.info-status--error').exists()).toBe(true);
    expect(getOperationMessage).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }), false);
    expect(walletStore.history.tx.status).toBe('finalized');
    wrapper.unmount();
  });

  it('renders the empty state without formatting a missing transaction', () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = {};
    walletStore.externalHistory = {};

    const wrapper = mount(WalletHistory as any, {
      global: {
        stubs: {
          SearchInput: true,
          HistoryPagination: true,
        },
      },
    });

    expect(wrapper.find('.history-empty').text()).toBe('history.empty');
    expect(wrapper.find('.history-item-title').exists()).toBe(false);
    expect(getOperationMessage).not.toHaveBeenCalled();
  });
});
