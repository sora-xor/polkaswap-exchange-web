import { mount } from '@vue/test-utils';
import { nextTick, reactive, ref } from 'vue';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BridgeNetworkType } from '@/lib/substrate/sdk/bridgeProxy/consts';

const SearchInputStub = { name: 'SearchInputStub', template: '<input />' };
const FormattedAmountStub = { name: 'FormattedAmountStub', template: '<span><slot /></span>' };
const HistoryPaginationStub = {
  name: 'HistoryPaginationStub',
  props: ['currentPage', 'pageAmount', 'total', 'lastPage'],
  emits: ['pagination-click'],
  template: '<div class="history-pagination-stub"><slot /></div>',
};

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock({
    components: {
      SearchInput: SearchInputStub,
      FormattedAmount: FormattedAmountStub,
      HistoryPagination: HistoryPaginationStub,
    },
  });
});

type RegisteredAsset = {
  address: string;
  decimals: number;
};

const shared = (() => {
  const parentLoading = ref(false);
  const withLoadingMock = vi.fn(async (cb: () => Promise<void> | void) => {
    parentLoading.value = true;
    try {
      await cb();
    } finally {
      parentLoading.value = false;
    }
  });

  const historyRef = ref<Record<string, any>>({});
  const networkHistoryLoading = ref(false);
  const updateExternalHistoryMock = vi.fn(async (): Promise<void> => undefined);
  const showHistoryMock = vi.fn();
  const setHistoryPageMock = vi.fn();
  const historyPage = ref(1);
  const networkHistoryId = ref('network-1');
  const historySourceKey = ref('network-1|sora-account-1|outgoing');

  const registeredAssets = reactive<Record<string, RegisteredAsset>>({});
  const assetsStore = reactive({
    registeredAssets,
    registeredAssetsFetching: false,
  });
  const web3Store = reactive({ networkType: BridgeNetworkType.Sub });
  const bridgeStoreMock = reactive({
    ethHistoryFailed: false,
    updateBridgeHistory: vi.fn(),
    get historyPage() {
      return historyPage.value;
    },
    get networkHistoryId() {
      return networkHistoryId.value;
    },
  });
  const navigateToBridgeMock = vi.fn();

  const getNetworkIconMock = vi.fn((network: unknown) => `icon-${network ?? 'default'}`);
  const isOutgoingTxMock = vi.fn((item: any) => item.direction === 'outgoing');
  const isFailedStateMock = vi.fn(() => false);
  const isSuccessStateMock = vi.fn(() => false);
  const isWaitingForActionStateMock = vi.fn((item: any) => Boolean(item.waiting));
  const formatDatetimeMock = vi.fn(() => 'formatted-date');

  return {
    parentLoading,
    withLoadingMock,
    historyRef,
    networkHistoryLoading,
    updateExternalHistoryMock,
    showHistoryMock,
    setHistoryPageMock,
    historyPage,
    registeredAssets,
    assetsStore,
    web3Store,
    bridgeStoreMock,
    networkHistoryId,
    historySourceKey,
    navigateToBridgeMock,
    getNetworkIconMock,
    isOutgoingTxMock,
    isFailedStateMock,
    isSuccessStateMock,
    isWaitingForActionStateMock,
    formatDatetimeMock,
  };
})();

beforeAll(async () => {
  vi.doMock('@/router', () => ({
    lazyComponent: () => ({
      template: '<div><slot /></div>',
    }),
    default: {},
  }));
  vi.doMock('@/composables/useTranslation', () => ({
    useTranslation: () => ({
      t: (key: string) => key,
    }),
  }));
  vi.doMock('@/composables/useBridgeCore', () => ({
    useBridgeCore: () => ({
      navigateToBridge: shared.navigateToBridgeMock,
    }),
  }));
  vi.doMock('@/composables/useLoading', () => ({
    useLoading: () => ({
      loading: shared.parentLoading,
      withLoading: shared.withLoadingMock,
    }),
  }));
  vi.doMock('@/composables/useBridgeHistory', () => ({
    useBridgeHistory: () => ({
      history: shared.historyRef,
      historySourceKey: shared.historySourceKey,
      networkHistoryLoading: shared.networkHistoryLoading,
      updateExternalHistory: shared.updateExternalHistoryMock,
      showHistory: shared.showHistoryMock,
      setHistoryPage: shared.setHistoryPageMock,
    }),
  }));
  vi.doMock('@/composables/useNetworkFormatter', () => ({
    useNetworkFormatter: () => ({
      getNetworkIcon: shared.getNetworkIconMock,
      isOutgoingTx: shared.isOutgoingTxMock,
      isFailedState: shared.isFailedStateMock,
      isSuccessState: shared.isSuccessStateMock,
      isWaitingForActionState: shared.isWaitingForActionStateMock,
      formatDatetime: shared.formatDatetimeMock,
    }),
  }));
  vi.doMock('@/stores/bridge', () => ({
    useBridgeStore: () => shared.bridgeStoreMock,
  }));
  vi.doMock('@/stores/assets', () => ({
    useAssetsStore: () => shared.assetsStore,
  }));
  vi.doMock('@/stores/web3', () => ({
    useWeb3Store: () => shared.web3Store,
  }));
  vi.doMock('@/store', () => ({
    default: {},
  }));

  const walletRuntime = await import('@tests/stubs/walletRuntime');
  WALLET_CONSTS = walletRuntime.WALLET_CONSTS;
  BridgeTransactionsHistory = (await import('@/features/bridge/pages/BridgeTransactionsHistoryPage.vue')).default;
}, 120_000);

vi.mock('@/composables/useNetworkFormatter', () => ({
  useNetworkFormatter: () => ({
    getNetworkIcon: shared.getNetworkIconMock,
    isOutgoingTx: shared.isOutgoingTxMock,
    isFailedState: shared.isFailedStateMock,
    isSuccessState: shared.isSuccessStateMock,
    isWaitingForActionState: shared.isWaitingForActionStateMock,
    formatDatetime: shared.formatDatetimeMock,
  }),
}));

let WALLET_CONSTS: any;
let BridgeTransactionsHistory: any;

const createHistoryItem = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  assetAddress: 'asset-1',
  symbol: 'AAA',
  amount: '1000000000000',
  amount2: '1000000000000',
  startTime: Date.now(),
  externalNetwork: 1,
  direction: 'outgoing',
  ...overrides,
});

const setHistoryItems = (items: Array<Record<string, unknown>>) => {
  shared.historyRef.value = items.reduce<Record<string, any>>((acc, item) => {
    acc[item.id as string] = item;
    return acc;
  }, {});
};

const mountHistoryView = async () => {
  const wrapper = mount(BridgeTransactionsHistory, {
    global: {
      stubs: {
        's-card': { template: '<div><slot /></div>' },
        's-form': { template: '<form><slot /></form>' },
        's-button': { template: '<button><slot /></button>' },
        's-icon': { template: '<i />' },
        'generic-page-header': { template: '<div><slot /><slot name="back" /></div>' },
        'bridge-network-selector': { template: '<div class="bridge-network-selector" />' },
        'formatted-amount': { template: '<span class="formatted-amount"><slot /></span>' },
        'history-pagination': {
          props: ['currentPage', 'pageAmount', 'total', 'lastPage'],
          template: '<div class="pagination"><slot /></div>',
        },
        'search-input': {
          props: ['modelValue'],
          emits: ['update:modelValue', 'clear'],
          template:
            '<input class="search-input" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
      },
      directives: {
        button: () => undefined,
        loading: (element, binding) => element.toggleAttribute('data-loading', Boolean(binding.value)),
      },
    },
  });

  await nextTick();
  await nextTick();

  return wrapper as typeof wrapper & {
    vm: {
      filteredHistoryItems: { id: string }[];
      currentPage: number;
      lastPage: number;
      query: string;
      handleResetSearch(): void;
      handlePaginationClick(button: string): void;
      refreshExternalHistory(clear: boolean): Promise<void>;
      handleBack(): void;
    };
  };
};

const resetEnvironment = () => {
  shared.historyRef.value = {};
  shared.networkHistoryLoading.value = false;
  shared.web3Store.networkType = BridgeNetworkType.Sub;
  shared.bridgeStoreMock.ethHistoryFailed = false;
  shared.assetsStore.registeredAssetsFetching = false;
  Object.keys(shared.registeredAssets).forEach((address) => {
    delete shared.registeredAssets[address];
  });
  shared.registeredAssets['asset-1'] = {
    address: 'asset-1',
    decimals: 12,
  };
  shared.registeredAssets['asset-2'] = {
    address: 'asset-2',
    decimals: 12,
  };

  shared.bridgeStoreMock.updateBridgeHistory.mockReset();
  shared.updateExternalHistoryMock.mockClear();
  shared.withLoadingMock.mockClear();
  shared.navigateToBridgeMock.mockClear();
  shared.setHistoryPageMock.mockClear();
  shared.showHistoryMock.mockClear();
  shared.parentLoading.value = false;
  shared.historyPage.value = 1;
  shared.networkHistoryId.value = 'network-1';
  shared.historySourceKey.value = 'network-1|sora-account-1|outgoing';
};

describe('BridgeTransactionsHistory.vue', () => {
  beforeEach(() => {
    resetEnvironment();
  });

  it('filters history items by query and resets pagination', async () => {
    setHistoryItems([
      createHistoryItem('tx-1', { assetAddress: 'asset-1', symbol: 'AAA', startTime: 2 }),
      createHistoryItem('tx-2', { assetAddress: 'asset-2', symbol: 'BBB', startTime: 3 }),
    ]);

    const wrapper = await mountHistoryView();

    expect(wrapper.vm.filteredHistoryItems.length).toBe(2);

    wrapper.vm.query = 'bbb';
    await nextTick();

    expect(wrapper.vm.filteredHistoryItems.length).toBe(1);

    wrapper.vm.handleResetSearch();
    await nextTick();

    expect(wrapper.vm.query).toBe('');
    expect(wrapper.vm.currentPage).toBe(1);
    expect(wrapper.vm.filteredHistoryItems.length).toBe(2);
    expect(shared.setHistoryPageMock).toHaveBeenCalledWith(1);

    wrapper.unmount();
  });

  it('shows the newest bridge transactions first on the current page', async () => {
    setHistoryItems([
      createHistoryItem('tx-older', { startTime: 100 }),
      createHistoryItem('tx-undated', { startTime: undefined }),
      createHistoryItem('tx-newest', { startTime: 300 }),
      createHistoryItem('tx-middle', { startTime: 200 }),
    ]);

    const wrapper = await mountHistoryView();

    expect(wrapper.vm.filteredHistoryItems.map((item: { id: string }) => item.id)).toEqual([
      'tx-newest',
      'tx-middle',
      'tx-older',
      'tx-undated',
    ]);

    wrapper.unmount();
  });

  it('shows only the remaining transactions on the last page and remembers the page', async () => {
    const items = Array.from({ length: 10 }, (_, index) =>
      createHistoryItem(`tx-${index}`, { startTime: index + 1, direction: index % 2 ? 'incoming' : 'outgoing' })
    );
    setHistoryItems(items);

    const wrapper = await mountHistoryView();

    wrapper.vm.handlePaginationClick(WALLET_CONSTS.PaginationButton.Next);
    await nextTick();

    expect(wrapper.vm.filteredHistoryItems.map((item: { id: string }) => item.id)).toEqual(['tx-1', 'tx-0']);
    expect(wrapper.vm.currentPage).toBe(wrapper.vm.lastPage);
    expect(shared.setHistoryPageMock).toHaveBeenCalledWith(wrapper.vm.currentPage);

    wrapper.unmount();
  });

  it('shows every transaction exactly once when a timestamp spans two pages', async () => {
    const items = Array.from({ length: 10 }, (_, index) => createHistoryItem(`tx-${index}`, { startTime: 100 }));
    setHistoryItems(items);
    const wrapper = await mountHistoryView();
    const firstPage = wrapper.vm.filteredHistoryItems;

    wrapper.vm.handlePaginationClick(WALLET_CONSTS.PaginationButton.Last);
    await nextTick();

    const allPages = [...firstPage, ...wrapper.vm.filteredHistoryItems];
    expect(allPages.map((item) => item.id)).toEqual(items.map((item) => item.id));

    wrapper.vm.handlePaginationClick(WALLET_CONSTS.PaginationButton.Prev);
    await nextTick();
    expect(wrapper.vm.filteredHistoryItems).toEqual(firstPage);
    wrapper.unmount();
  });

  it('does not repeat the first page when a search shrinks the current page', async () => {
    setHistoryItems(
      Array.from({ length: 17 }, (_, index) =>
        createHistoryItem(`tx-${index}`, { startTime: index + 1, symbol: index < 10 ? 'AAA' : 'BBB' })
      )
    );
    const wrapper = await mountHistoryView();
    wrapper.vm.handlePaginationClick(WALLET_CONSTS.PaginationButton.Next);
    await nextTick();
    wrapper.vm.query = 'AAA';
    await nextTick();

    expect(wrapper.vm.currentPage).toBe(2);
    expect(wrapper.vm.filteredHistoryItems.map((item: { id: string }) => item.id)).toEqual(['tx-1', 'tx-0']);
    wrapper.unmount();
  });

  it('clamps a saved page after restoring a shorter history', async () => {
    shared.historyPage.value = 4;
    setHistoryItems(
      Array.from({ length: 10 }, (_, index) => createHistoryItem(`tx-${index}`, { startTime: index + 1 }))
    );
    const wrapper = await mountHistoryView();

    expect(wrapper.vm.currentPage).toBe(2);
    expect(wrapper.vm.filteredHistoryItems.map((item: { id: string }) => item.id)).toEqual(['tx-1', 'tx-0']);
    wrapper.unmount();
  });

  it('keeps Ethereum rows usable and disables restore during a background sync', async () => {
    shared.web3Store.networkType = BridgeNetworkType.Eth;
    shared.networkHistoryLoading.value = true;
    setHistoryItems([createHistoryItem('tx-1')]);
    let finishSync!: () => void;
    shared.bridgeStoreMock.updateBridgeHistory.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishSync = resolve;
      })
    );
    const wrapper = await mountHistoryView();
    try {
      expect(shared.parentLoading.value).toBe(true);
      expect(wrapper.get('.history-content').attributes('data-loading')).toBeUndefined();
      expect(wrapper.get('.history-restore-btn').attributes('disabled')).toBeDefined();
      await wrapper.get('.history-item').trigger('click');
      expect(shared.showHistoryMock).toHaveBeenCalledWith('tx-1');
      shared.networkHistoryLoading.value = false;
      shared.bridgeStoreMock.ethHistoryFailed = true;
      await nextTick();
      expect(wrapper.find('.history-empty').exists()).toBe(false);
      expect(wrapper.get('.history-restore-btn').attributes('disabled')).toBeUndefined();
    } finally {
      finishSync();
      wrapper.unmount();
    }
  });

  it('distinguishes loading, failure and a successful empty result on Ethereum and offers a retry', async () => {
    shared.web3Store.networkType = BridgeNetworkType.Eth;
    shared.assetsStore.registeredAssetsFetching = true;
    const wrapper = await mountHistoryView();
    expect(wrapper.get('[role="status"]').text()).toBe('mst.loading');
    expect(wrapper.get('.history-restore-btn').attributes('disabled')).toBeDefined();

    shared.assetsStore.registeredAssetsFetching = false;
    shared.networkHistoryLoading.value = true;
    await nextTick();
    expect(wrapper.get('[role="status"]').text()).toBe('mst.loading');
    expect(wrapper.text()).not.toContain('bridgeHistory.empty');

    shared.networkHistoryLoading.value = false;
    shared.bridgeStoreMock.ethHistoryFailed = true;
    await nextTick();
    expect(wrapper.get('[role="status"]').text()).toContain('swap.errorFetching');
    expect(wrapper.get('.history-restore-btn').attributes('disabled')).toBeUndefined();
    const retry = wrapper.get('.history-empty button');
    expect(retry.text()).toBe('retryText');
    await retry.trigger('click');
    expect(shared.updateExternalHistoryMock).toHaveBeenCalledWith(false);

    shared.bridgeStoreMock.ethHistoryFailed = false;
    await nextTick();
    expect(wrapper.get('.history-empty').text()).toBe('bridgeHistory.empty');
    wrapper.unmount();
  });

  it('preserves the empty search result during an Ethereum sync and after a failed refresh', async () => {
    shared.web3Store.networkType = BridgeNetworkType.Eth;
    shared.networkHistoryLoading.value = true;
    setHistoryItems([createHistoryItem('tx-1')]);
    const wrapper = await mountHistoryView();
    await wrapper.get('.search-input').setValue('other');
    expect(wrapper.get('.history-empty').text()).toBe('bridgeHistory.empty');
    shared.networkHistoryLoading.value = false;
    shared.bridgeStoreMock.ethHistoryFailed = true;
    await nextTick();
    expect(wrapper.get('.history-empty').text()).toBe('bridgeHistory.empty');
    wrapper.unmount();
  });

  it('ignores Ethereum failures on other bridge networks', async () => {
    shared.bridgeStoreMock.ethHistoryFailed = true;
    const wrapper = await mountHistoryView();
    expect(wrapper.get('.history-empty').text()).toBe('bridgeHistory.empty');
    wrapper.unmount();
  });

  it('wraps external history refresh with loader handling', async () => {
    setHistoryItems([createHistoryItem('tx-1')]);

    const wrapper = await mountHistoryView();
    let resolveRefresh!: () => void;
    shared.updateExternalHistoryMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveRefresh = resolve;
        })
    );

    const refreshPromise = wrapper.vm.refreshExternalHistory(true);

    await nextTick();

    expect(shared.parentLoading.value).toBe(true);
    expect(wrapper.get('.history-content').attributes('data-loading')).toBeDefined();

    resolveRefresh();
    await refreshPromise;

    expect(shared.updateExternalHistoryMock).toHaveBeenCalledWith(true);
    expect(shared.withLoadingMock).toHaveBeenCalled();
    expect(shared.parentLoading.value).toBe(false);

    wrapper.unmount();
  });

  it('refreshes when the history account or direction changes on the same network', async () => {
    const wrapper = await mountHistoryView();

    expect(shared.bridgeStoreMock.updateBridgeHistory).toHaveBeenCalledTimes(1);

    shared.historySourceKey.value = 'network-1|sora-account-2|outgoing';
    await nextTick();
    await nextTick();

    expect(shared.networkHistoryId.value).toBe('network-1');
    expect(shared.bridgeStoreMock.updateBridgeHistory).toHaveBeenCalledTimes(2);

    shared.historySourceKey.value = 'network-1|sora-account-2|incoming';
    await nextTick();
    await nextTick();

    expect(shared.bridgeStoreMock.updateBridgeHistory).toHaveBeenCalledTimes(3);

    wrapper.unmount();
  });

  it('waits for bridge asset discovery and refreshes when it completes', async () => {
    Object.keys(shared.registeredAssets).forEach((address) => {
      delete shared.registeredAssets[address];
    });
    shared.assetsStore.registeredAssetsFetching = true;

    const wrapper = await mountHistoryView();

    expect(shared.bridgeStoreMock.updateBridgeHistory).not.toHaveBeenCalled();

    shared.registeredAssets['lld-asset'] = {
      address: '',
      decimals: 12,
    };
    shared.assetsStore.registeredAssetsFetching = false;
    await nextTick();
    await nextTick();

    expect(shared.bridgeStoreMock.updateBridgeHistory).toHaveBeenCalledTimes(1);

    wrapper.unmount();
  });

  it('ignores page updates from a previous history source that resolves last', async () => {
    let resolvePreviousHistory!: () => void;
    const previousHistory = new Promise<void>((resolve) => {
      resolvePreviousHistory = resolve;
    });
    shared.bridgeStoreMock.updateBridgeHistory.mockReturnValueOnce(previousHistory).mockResolvedValueOnce(undefined);

    const wrapper = await mountHistoryView();

    shared.historySourceKey.value = 'network-1|sora-account-2|outgoing';
    await vi.waitFor(() => {
      expect(shared.bridgeStoreMock.updateBridgeHistory).toHaveBeenCalledTimes(2);
      expect(shared.setHistoryPageMock).toHaveBeenCalledTimes(1);
    });

    resolvePreviousHistory();
    await previousHistory;
    await Promise.resolve();
    await nextTick();

    expect(shared.setHistoryPageMock).toHaveBeenCalledTimes(1);

    wrapper.unmount();
  });

  it('navigates back to bridge and resets page state', async () => {
    setHistoryItems([createHistoryItem('tx-1')]);

    const wrapper = await mountHistoryView();

    wrapper.vm.handleBack();

    expect(shared.setHistoryPageMock).toHaveBeenCalledWith(1);
    expect(shared.navigateToBridgeMock).toHaveBeenCalled();

    wrapper.unmount();
  });
});
