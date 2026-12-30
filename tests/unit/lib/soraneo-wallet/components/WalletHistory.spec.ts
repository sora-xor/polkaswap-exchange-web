import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HistoryPagination from '@/lib/soraneo-wallet/src/components/HistoryPagination.vue';
import SearchInput from '@/lib/soraneo-wallet/src/components/Input/SearchInput.vue';

// The SDK emits lowercase status keys in persisted history.
vi.mock('@/lib/substrate/sdk', async () => ({
  ...(await import('@stubs/sora-sdk')),
  TransactionStatus: (await import('@/lib/substrate/sdk/types')).TransactionStatus,
}));

const getExternalHistory = vi.fn<({ page }: { page: number }) => Promise<string[] | undefined>>();
const getHistory = vi.fn();
const getOperationMessage = vi.fn(() => 'operation-message');
const walletStore = reactive({
  assets: [] as Array<{ symbol: string; address: string }>,
  history: {} as Record<string, Record<string, unknown>>,
  externalHistory: {} as Record<string, Record<string, unknown>>,
  externalHistoryUpdates: {} as Record<string, Record<string, unknown>>,
  externalHistoryTotal: 32,
  shouldBalanceBeHidden: false,
  account: { address: 'account-address', source: 'extension' },
  soraNetwork: 'prod',
  indexerType: 'polkaswap',
  indexers: { polkaswap: { endpoint: 'https://indexer.example/graphql' } },
  resetExternalHistory: vi.fn(),
  saveExternalHistoryUpdates: vi.fn(),
  getHistory,
  setTxDetailsId: vi.fn(),
  getExternalHistory,
  navigate: vi.fn(),
});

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
        supportedOperations: ['Transfer', 'Swap'],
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
  const pager = () => wrapper.getComponent(HistoryPagination);
  const go = async (button: PaginationButton) => {
    pager().vm.$emit('pagination-click', button);
    await flushPromises();
  };
  return { wrapper, ids, go, pager };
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
    walletStore.account = { address: 'account-address', source: 'extension' };
    walletStore.soraNetwork = 'prod';
    walletStore.indexerType = 'polkaswap';
    walletStore.indexers.polkaswap.endpoint = 'https://indexer.example/graphql';
    vi.clearAllMocks();
    getExternalHistory.mockReset();
    getExternalHistory.mockImplementation(async ({ page }) =>
      Object.keys(walletStore.externalHistory).slice((page - 1) * 8, page * 8)
    );
  });

  it.each([true, false])('requests the initial page when the indexer is ready (ready at mount = %s)', async (ready) => {
    walletStore.externalHistoryTotal = 0;
    if (!ready) walletStore.indexers.polkaswap.endpoint = '  ';
    const { wrapper } = await mountHistory();
    expect(walletStore.saveExternalHistoryUpdates).toHaveBeenCalledWith(true);
    if (!ready) {
      expect(getExternalHistory).not.toHaveBeenCalled();
      expect(getHistory).toHaveBeenCalledOnce();
      walletStore.indexers.polkaswap.endpoint = 'https://indexer.example/graphql';
      await flushPromises();
    }
    expect(getExternalHistory).toHaveBeenCalledOnce();
    expect(getExternalHistory).toHaveBeenCalledWith({
      page: 1,
      address: 'account-address',
      assetAddress: '',
      pageAmount: 8,
      query: {},
    });
    expect(getHistory).toHaveBeenCalledTimes(ready ? 1 : 2);
    wrapper.unmount();
    expect(walletStore.saveExternalHistoryUpdates).toHaveBeenLastCalledWith(false);
  });

  it.each(['history', 'externalHistory'] as const)(
    'keeps tied transactions on distinct pages when all of %s is loaded',
    async (source) => {
      walletStore.externalHistoryTotal = source === 'history' ? 0 : 10;
      walletStore[source] = historyRows(1, 10, 100);
      const { ids, go } = await mountHistory();
      const firstPage = ids();

      await go(PaginationButton.Last);
      expect([...firstPage, ...ids()]).toEqual(Object.keys(walletStore[source]));

      await go(PaginationButton.Prev);
      expect(ids()).toEqual(firstPage);
    }
  );

  it('does not refill a shrinking last page from the preceding page', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = historyRows(1, 18);
    const { wrapper, ids, go } = await mountHistory();
    await go(PaginationButton.Next);

    for (let i = 11; i <= 18; i++) delete walletStore.history[`tx-${i}`];
    await nextTick();
    expect(ids()).toEqual(['tx-9', 'tx-10']);

    delete walletStore.history['tx-9'];
    delete walletStore.history['tx-10'];
    await nextTick();
    expect(wrapper.findComponent(HistoryPagination).exists()).toBe(false);
    expect(ids()).toEqual(Object.keys(walletStore.history));
  });

  it('pages from the end with sparse indexer results and restarts from the front after a reset', async () => {
    walletStore.externalHistoryTotal = 26;
    walletStore.externalHistory = historyRows(1, 8);
    getExternalHistory.mockResolvedValueOnce(Object.keys(walletStore.externalHistory));
    const { ids, go, pager } = await mountHistory();
    getExternalHistory.mockImplementationOnce(async () => {
      Object.assign(walletStore.externalHistory, historyRows(25, 2));
      return ['tx-25', 'tx-26'];
    });
    await go(PaginationButton.Last);

    expect(getExternalHistory).toHaveBeenCalledWith(expect.objectContaining({ page: 4 }));
    expect(pager().props('currentPage')).toBe(4);
    expect(ids()).toEqual(['tx-25', 'tx-26']);

    getExternalHistory.mockImplementationOnce(async () => {
      Object.assign(walletStore.externalHistory, historyRows(17, 8));
      return Object.keys(historyRows(17, 8));
    });
    await go(PaginationButton.Prev);
    expect(ids()).toEqual(Object.keys(historyRows(17, 8)));

    walletStore.resetExternalHistory.mockImplementationOnce(() => {
      for (const id of Object.keys(walletStore.externalHistory)) delete walletStore.externalHistory[id];
    });
    getExternalHistory.mockImplementationOnce(async () => {
      Object.assign(walletStore.externalHistory, historyRows(1, 8));
      return Object.keys(walletStore.externalHistory);
    });
    walletStore.indexers.polkaswap.endpoint = 'https://second.example/graphql';
    await flushPromises();
    expect(getExternalHistory).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
    expect(pager().props('currentPage')).toBe(1);
    expect(ids()).toEqual(Object.keys(historyRows(1, 8)));
  });

  it('keeps pagination available through empty filtered pages and never reuses another page’s matches', async () => {
    getExternalHistory.mockResolvedValueOnce([]);
    const { wrapper, ids, go } = await mountHistory();
    expect(ids()).toEqual([]);
    expect(wrapper.find('history-pagination-stub').exists()).toBe(true);

    getExternalHistory.mockImplementationOnce(async () => {
      Object.assign(walletStore.externalHistory, historyRows(9, 1));
      return ['tx-9'];
    });
    await go(PaginationButton.Next);
    expect(ids()).toEqual(['tx-9']);
    getExternalHistory.mockResolvedValueOnce([]);
    await go(PaginationButton.Next);
    expect(ids()).toEqual([]);
    expect(wrapper.find('history-pagination-stub').exists()).toBe(true);
    getExternalHistory.mockResolvedValueOnce(['tx-9']);
    await go(PaginationButton.Prev);
    expect(ids()).toEqual(['tx-9']);
  });

  it('keeps indexer tie order after loading the final page before the middle page', async () => {
    walletStore.externalHistoryTotal = 24;
    getExternalHistory.mockImplementation(async ({ page }) => {
      const rows = historyRows(1 + (page - 1) * 8, 8, 99);
      Object.assign(walletStore.externalHistory, rows);
      return Object.keys(rows);
    });
    const { ids, go } = await mountHistory();
    await go(PaginationButton.Last);
    expect(ids()).toEqual(Object.keys(historyRows(17, 8)));
    await go(PaginationButton.Prev);
    expect(ids()).toEqual(Object.keys(historyRows(9, 8)));
  });

  it('offsets indexed pages by pending local rows without dropping the last two transfers', async () => {
    walletStore.history = historyRows(1, 2);
    walletStore.externalHistoryTotal = 24;
    getExternalHistory.mockImplementation(async ({ page }) => {
      const rows = historyRows(3 + (page - 1) * 8, 8);
      Object.assign(walletStore.externalHistory, rows);
      return Object.keys(rows);
    });
    const { ids, go } = await mountHistory();
    expect(ids()).toEqual(Object.keys(historyRows(1, 8)));
    await go(PaginationButton.Last);
    expect(ids()).toEqual(['tx-25', 'tx-26']);
    expect(getExternalHistory).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3 }));
    await go(PaginationButton.Prev);
    expect(ids()).toEqual(Object.keys(historyRows(17, 8)));
  });

  it('does not advance to a missing page when the indexer read fails', async () => {
    walletStore.externalHistory = historyRows(1, 8);
    const { ids, go, pager } = await mountHistory();
    getExternalHistory.mockResolvedValueOnce(undefined);
    await go(PaginationButton.Next);
    expect(pager().props('currentPage')).toBe(1);
    expect(ids()).toEqual(Object.keys(walletStore.externalHistory));
    expect(pager().props('loading')).toBe(false);
  });

  it('ignores a delayed page and keeps the new endpoint loading until its own read finishes', async () => {
    const { go, pager } = await mountHistory();
    const old = Promise.withResolvers<string[]>();
    const current = Promise.withResolvers<string[]>();
    getExternalHistory.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const last = go(PaginationButton.Last);
    walletStore.indexers.polkaswap.endpoint = 'https://next.example/graphql';
    await nextTick();
    old.resolve([]);
    await last;
    expect(pager().props('currentPage')).toBe(1);
    expect(pager().props('loading')).toBe(true);
    expect(getHistory).toHaveBeenCalledOnce();
    current.resolve([]);
    await flushPromises();
    expect(pager().props('loading')).toBe(false);
    expect(getHistory).toHaveBeenCalledTimes(2);
  });

  it('restarts at the first page when the account or asset changes and skips reads after logout', async () => {
    const { wrapper, go, pager } = await mountHistory();
    await go(PaginationButton.Last);
    walletStore.account.address = 'next-address';
    await flushPromises();
    expect(pager().props('currentPage')).toBe(1);
    expect(getExternalHistory).toHaveBeenLastCalledWith(expect.objectContaining({ address: 'next-address', page: 1 }));
    await wrapper.setProps({ asset: { address: 'xor' } });
    await flushPromises();
    expect(getExternalHistory).toHaveBeenLastCalledWith(expect.objectContaining({ assetAddress: 'xor', page: 1 }));
    getExternalHistory.mockClear();
    getHistory.mockClear();
    walletStore.account.address = '';
    await flushPromises();
    walletStore.indexers.polkaswap.endpoint = 'https://next.example/graphql';
    await flushPromises();
    expect(getExternalHistory).not.toHaveBeenCalled();
    expect(getHistory).not.toHaveBeenCalled();
  });

  it('only pages local rows after the indexer is disabled', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = historyRows(1, 10);
    const { ids, go } = await mountHistory();
    walletStore.indexers.polkaswap.endpoint = '';
    await flushPromises();
    await go(PaginationButton.Next);
    expect(ids()).toEqual(['tx-9', 'tx-10']);
    expect(getExternalHistory).toHaveBeenCalledOnce();
  });

  it.each([
    { search: ' TrAnS ', query: { operationNames: ['Transfer'] } },
    { search: ' Def ', query: { assetsAddresses: ['defi'] } },
    { search: 'cn' + 'a'.repeat(47), query: { accountAddress: 'cn' + 'a'.repeat(47) } },
    { search: '0x' + 'f'.repeat(64), query: { hexAddress: '0x' + 'f'.repeat(64) } },
    { search: 'unrecognized', query: null },
  ])('debounces indexer filters for $search and skips unsupported text', async ({ search, query }) => {
    walletStore.history = historyRows(1, 1);
    walletStore.assets = [{ symbol: 'DEFI', address: 'defi' }];
    const { wrapper } = await mountHistory();
    vi.useFakeTimers();
    const input = wrapper.getComponent(SearchInput);
    input.vm.$emit('update:modelValue', 'swap');
    await nextTick();
    await vi.advanceTimersByTimeAsync(250);
    input.vm.$emit('update:modelValue', search);
    await nextTick();
    await vi.advanceTimersByTimeAsync(499);
    expect(getExternalHistory).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(getHistory).toHaveBeenCalledTimes(2);
    expect(getExternalHistory).toHaveBeenCalledTimes(query ? 2 : 1);
    if (query) expect(getExternalHistory).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, query }));
    else expect(wrapper.get('.history-empty').text()).toBe('history.emptySearch');
  });

  it('applies the same secondary asset and counterparty filters to local and live rows', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = historyRows(1, 2);
    walletStore.externalHistoryUpdates = historyRows(3, 2);
    Object.assign(walletStore.history['tx-1'], { assetAddress: 'xor', from: 'Alice' });
    Object.assign(walletStore.externalHistoryUpdates['tx-3'], { asset2Address: 'xor', to: 'Alice' });
    Object.assign(walletStore.externalHistoryUpdates['tx-4'], { assetAddress: 'xor', to: 'alice' });
    const { wrapper, ids } = await mountHistory();
    await wrapper.setProps({ asset: { address: 'xor' } });
    expect(ids()).toEqual(['tx-1', 'tx-3', 'tx-4']);
    const input = wrapper.getComponent(SearchInput);
    input.vm.$emit('update:modelValue', ' Alice ');
    await nextTick();
    expect(ids()).toEqual(['tx-1', 'tx-3']);
    input.vm.$emit('clear');
    await nextTick();
    expect(ids()).toEqual(['tx-1', 'tx-3', 'tx-4']);
  });

  it.each(['source', 'network'])('discards an in-flight page when the %s changes', async (field) => {
    const { go, pager } = await mountHistory();
    const old = Promise.withResolvers<string[]>();
    getExternalHistory.mockReturnValueOnce(old.promise);
    const page = go(PaginationButton.Last);
    if (field === 'source') walletStore.account.source = 'other';
    else walletStore.soraNetwork = 'test';
    await flushPromises();
    old.resolve([]);
    await page;
    await flushPromises();
    expect(pager().props('currentPage')).toBe(1);
    expect(getHistory).toHaveBeenCalledTimes(2);
    expect(getExternalHistory).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
  });

  it('does not match missing symbols as the string undefined and cancels searches on unmount', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = historyRows(1, 2);
    walletStore.history['tx-2'].symbol = 'DEFI';
    walletStore.assets = [{ symbol: 'DEFI', address: 'defi' }];
    const { wrapper, ids } = await mountHistory();
    vi.useFakeTimers();
    wrapper.getComponent(SearchInput).vm.$emit('update:modelValue', 'DEF');
    await nextTick();
    expect(ids()).toEqual(['tx-2']);
    wrapper.unmount();
    walletStore.resetExternalHistory.mockClear();
    await vi.advanceTimersByTimeAsync(501);
    expect(walletStore.resetExternalHistory).not.toHaveBeenCalled();
    expect(getExternalHistory).toHaveBeenCalledOnce();
  });

  it('opens the selected details and routes a missing id back to the wallet', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = historyRows(1, 2);
    delete walletStore.history['tx-2'].id;
    const { wrapper } = await mountHistory();
    const [first, second] = wrapper.findAll('.history-item');
    await first.trigger('click');
    expect(walletStore.setTxDetailsId).toHaveBeenCalledWith('tx-1');
    await second.trigger('click');
    expect(walletStore.navigate).toHaveBeenCalledWith({ name: 'Wallet' });
    expect(walletStore.setTxDetailsId).toHaveBeenCalledOnce();
  });

  it('passes the current balance privacy setting to finalized transaction messages', async () => {
    walletStore.externalHistoryTotal = 0;
    walletStore.history = historyRows(1, 1);
    walletStore.shouldBalanceBeHidden = true;
    const { wrapper } = await mountHistory();
    expect(wrapper.get('.history-item-title').text()).toBe('operation-message');
    expect(getOperationMessage).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'tx-1' }), true);
    walletStore.shouldBalanceBeHidden = false;
    await nextTick();
    expect(getOperationMessage).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'tx-1' }), false);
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

  it('renders the empty state without formatting a missing transaction', async () => {
    walletStore.externalHistoryTotal = 0;
    const { wrapper } = await mountHistory();

    expect(wrapper.find('.history-empty').text()).toBe('history.empty');
    expect(wrapper.find('.history-item-title').exists()).toBe(false);
    expect(getOperationMessage).not.toHaveBeenCalled();
  });
});
