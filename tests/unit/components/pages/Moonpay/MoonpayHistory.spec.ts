import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watch } from 'vue';

import MoonpayHistory from '@/features/deposit/components/moonpay/MoonpayHistory.vue';
import { MoonpayTransactionStatus } from '@/utils/moonpay';

import type { Nullable } from '@/types/common';
import type { MoonpayTransaction } from '@/utils/moonpay';
import type { EthHistory } from '@/lib/substrate/sdk/bridgeProxy/eth/types';

const shared = vi.hoisted(() => ({
  ctx: null as Nullable<Awaited<ReturnType<typeof createContext>>>,
}));

async function createContext() {
  const { reactive, ref, computed } = await import('vue');

  const state = reactive({
    moonpay: {
      transactions: [] as MoonpayTransaction[],
      currencies: [] as { id: string; code: string }[],
    },
    settings: {
      language: 'en',
    },
  });

  const moonpayStore = reactive({
    get transactions() {
      return state.moonpay.transactions;
    },
    get currencies() {
      return state.moonpay.currencies;
    },
    getTransactions: vi.fn(async (_clear?: boolean) => undefined),
    getCurrencies: vi.fn(async () => undefined),
  });

  const loadingRef = ref(false);
  const isLoggedInRef = ref(true);
  const soraAddressRef = ref('cn-first');
  const settingsStore = reactive({ libraryTheme: 'light' });
  const web3Store = reactive({ isValidNetwork: true });
  const moonpayApiMock = {
    createWidgetUrl: vi.fn(),
  };
  const initMoonpayApiMock = vi.fn();
  const prepareEvmNetworkMock = vi.fn(async () => undefined);
  const showHistoryMock = vi.fn(async () => undefined);
  const prepareMoonpayTxForBridgeTransferMock = vi.fn(async () => undefined);
  const getBridgeHistoryItemByMoonpayIdMock = vi.fn(() => bridgeTransactionRef.value);
  const changeEvmNetworkProvidedMock = vi.fn();
  const connectEvmWallet = vi.fn();
  const withApiMock = vi.fn(async (handler: () => unknown | Promise<unknown>) => {
    loadingRef.value = true;
    await handler();
    loadingRef.value = false;
  });

  const bridgeTransactionRef = ref<EthHistory | null>(null);
  const evmAddressRef = ref('0xabc');

  const reset = () => {
    state.moonpay.transactions = [];
    state.moonpay.currencies = [];
    state.settings.language = 'en';
    web3Store.isValidNetwork = true;
    loadingRef.value = false;
    isLoggedInRef.value = true;
    soraAddressRef.value = 'cn-first';
    bridgeTransactionRef.value = null;
    evmAddressRef.value = '0xabc';
    initMoonpayApiMock.mockClear();
    prepareEvmNetworkMock.mockClear();
    showHistoryMock.mockClear();
    prepareMoonpayTxForBridgeTransferMock.mockClear();
    getBridgeHistoryItemByMoonpayIdMock.mockClear();
    changeEvmNetworkProvidedMock.mockClear();
    connectEvmWallet.mockClear();
    withApiMock.mockClear();
    moonpayStore.getTransactions.mockClear();
    moonpayStore.getCurrencies.mockClear();
  };

  return {
    state,
    moonpayStore,
    settingsStore,
    web3Store,
    loadingRef,
    isLoggedInRef,
    soraAddressRef,
    connectEvmWallet,
    moonpayApiMock,
    initMoonpayApiMock,
    prepareEvmNetworkMock,
    showHistoryMock,
    prepareMoonpayTxForBridgeTransferMock,
    getBridgeHistoryItemByMoonpayIdMock,
    changeEvmNetworkProvidedMock,
    withApiMock,
    bridgeTransactionRef,
    evmAddressRef,
    reset,
    computed,
  };
}

async function getContext() {
  if (!shared.ctx) {
    shared.ctx = await createContext();
  }
  return shared.ctx;
}

vi.mock('@/stores/moonpay', async () => {
  const ctx = await getContext();
  return {
    useMoonpayStore: () => ctx.moonpayStore,
  };
});

vi.mock('@/stores/settings', async () => {
  const ctx = await getContext();
  return {
    useSettingsStore: () => ctx.settingsStore,
  };
});

vi.mock('@/stores/web3', async () => {
  const ctx = await getContext();
  return {
    useWeb3Store: () => ctx.web3Store,
  };
});

vi.mock('@/lib/soraneo-wallet/src/components/FormattedAmount.vue', () => ({
  default: {
    name: 'FormattedAmountStub',
    props: ['value'],
    template: '<div class="formatted-amount"><slot /></div>',
  },
}));

vi.mock('@/lib/soraneo-wallet/src/components/HistoryPagination.vue', () => ({
  default: {
    name: 'HistoryPaginationStub',
    props: ['currentPage', 'pageAmount', 'total', 'loading', 'lastPage'],
    emits: ['pagination-click'],
    template:
      '<div class="history-pagination-stub"><button @click="$emit(\'pagination-click\', \'next\')">next</button></div>',
  },
}));

vi.mock('@/components/shared/Logo/Moonpay.vue', () => ({
  __esModule: true,
  __isTeleport: false,
  default: {
    name: 'MoonpayLogoStub',
    template: '<div class="moonpay-logo-stub" />',
  },
}));

vi.mock('@/components/shared/Widget/IFrame.vue', () => ({
  default: {
    name: 'IFrameWidgetStub',
    template: '<div class="lazy-component-stub"><slot /></div>',
  },
}));

vi.mock('@/utils', () => ({
  getCssVariableValue: vi.fn(() => '#445566'),
  toQueryString: (params: Record<string, string>) =>
    Object.entries(params)
      .map(([key, value]) => `${key}=${value}`)
      .join('&'),
}));

vi.mock('@/composables/useTranslation', async () => {
  const ctx = await getContext();
  return {
    useTranslation: () => ({
      t: (key: string) => key,
      language: ctx.computed(() => ctx.state.settings.language),
      formatDate: (timestamp: number) => new Date(timestamp).toISOString(),
    }),
  };
});

vi.mock('@/composables/useMoonpayBridge', async () => {
  const ctx = await getContext();
  return {
    useMoonpayBridge: () => ({
      loading: ctx.loadingRef,
      withApi: ctx.withApiMock,
      initMoonpayApi: ctx.initMoonpayApiMock,
      prepareEvmNetwork: ctx.prepareEvmNetworkMock,
      showHistory: ctx.showHistoryMock,
      prepareMoonpayTxForBridgeTransfer: ctx.prepareMoonpayTxForBridgeTransferMock,
      getBridgeHistoryItemByMoonpayId: ctx.getBridgeHistoryItemByMoonpayIdMock,
      internalWallet: { soraAddress: ctx.soraAddressRef, isLoggedIn: ctx.isLoggedInRef },
      walletConnect: {
        evmAddress: ctx.computed(() => ctx.evmAddressRef.value),
        connectEvmWallet: ctx.connectEvmWallet,
        changeEvmNetworkProvided: ctx.changeEvmNetworkProvidedMock,
      },
      moonpayApi: ctx.computed(() => ctx.moonpayApiMock),
    }),
  };
});

const mountComponent = () =>
  mount(MoonpayHistory, {
    global: {
      directives: {
        loading: () => undefined,
        button: () => undefined,
      },
      stubs: {
        's-button': { template: '<button><slot /></button>' },
        's-icon': { template: '<i />' },
      },
    },
  });

beforeEach(async () => {
  vi.useFakeTimers();
  const ctx = await getContext();
  ctx.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('MoonpayHistory.vue', () => {
  it('loads the new account after the store retires a pending previous request', async () => {
    const ctx = await getContext();
    const previous = Promise.withResolvers<undefined>();
    const requests: string[] = [];
    let fetching = false;
    ctx.moonpayStore.getTransactions
      .mockImplementationOnce(async () => {
        requests.push(ctx.soraAddressRef.value);
        fetching = true;
        // Pinia installs its synchronous invalidation watcher after the component's account watcher.
        watch(
          ctx.soraAddressRef,
          () => {
            fetching = false;
          },
          { flush: 'sync', once: true }
        );
        return previous.promise;
      })
      .mockImplementationOnce(async () => {
        if (!fetching) requests.push(ctx.soraAddressRef.value);
      });
    mountComponent();
    await vi.runAllTimersAsync();
    expect(requests).toEqual(['cn-first']);
    ctx.soraAddressRef.value = 'cn-second';
    await vi.runAllTimersAsync();
    previous.resolve(undefined);
    await vi.runAllTimersAsync();
    expect(requests).toEqual(['cn-first', 'cn-second']);
  });

  it.each(['connect', 'account change', 'status change', 'duplicate click'])(
    'binds the details action to the selected purchase during %s',
    async (scenario) => {
      const ctx = await getContext();
      ctx.state.moonpay.transactions = [
        {
          id: 'order',
          walletAddress: '0xabc',
          status: MoonpayTransactionStatus.Completed,
          updatedAt: '2025-01-01T00:00:00Z',
        } as unknown as MoonpayTransaction,
      ];
      const wrapper = mountComponent();
      await vi.runAllTimersAsync();
      await wrapper.get('.moonpay-history-item').trigger('click');
      if (scenario === 'connect') {
        ctx.evmAddressRef.value = '';
        await wrapper.vm.$nextTick();
        const button = wrapper.get('button.moonpay-details-button');
        expect(button.text()).toBe('connectWalletText');
        expect(button.attributes('disabled')).toBeUndefined();
        await button.trigger('click');
        expect(ctx.connectEvmWallet).toHaveBeenCalledTimes(1);
      } else if (scenario === 'account change') {
        ctx.soraAddressRef.value = 'cn-second';
        await vi.runAllTimersAsync();
        expect(wrapper.find('.moonpay-details-button').exists()).toBe(false);
        expect(ctx.moonpayStore.getTransactions).toHaveBeenCalledTimes(2);
        expect(ctx.moonpayStore.getTransactions).toHaveBeenLastCalledWith(true);
      } else if (scenario === 'status change') {
        ctx.state.moonpay.transactions[0].status = MoonpayTransactionStatus.Failed;
        await wrapper.vm.$nextTick();
        expect(wrapper.find('.moonpay-details-button').exists()).toBe(false);
      } else {
        const wait = Promise.withResolvers<undefined>();
        ctx.prepareMoonpayTxForBridgeTransferMock.mockReturnValueOnce(wait.promise);
        const button = wrapper.get('.moonpay-details-button');
        await button.trigger('click');
        await button.trigger('click');
        wait.resolve(undefined);
        expect(ctx.prepareMoonpayTxForBridgeTransferMock).toHaveBeenCalledTimes(1);
        return;
      }
      expect(ctx.prepareMoonpayTxForBridgeTransferMock).not.toHaveBeenCalled();
    }
  );

  it('initialises moonpay data on mount', async () => {
    const ctx = await getContext();

    mountComponent();
    await vi.runAllTimersAsync();

    expect(ctx.withApiMock).toHaveBeenCalledTimes(1);
    expect(ctx.initMoonpayApiMock).toHaveBeenCalledTimes(1);
    expect(ctx.prepareEvmNetworkMock).toHaveBeenCalledTimes(1);
    expect(ctx.moonpayStore.getTransactions).toHaveBeenCalledTimes(1);
    expect(ctx.moonpayStore.getCurrencies).toHaveBeenCalledTimes(1);
  });

  it('formats completed transaction rows', async () => {
    const ctx = await getContext();
    ctx.state.moonpay.transactions = [
      {
        id: 'tx-1',
        updatedAt: '2025-01-01T00:00:00.000Z',
        walletAddress: '0xabc',
        status: MoonpayTransactionStatus.Completed,
        baseCurrencyId: 'usd',
        baseCurrencyAmount: 10,
        currencyId: 'eth',
        quoteCurrencyAmount: 0.5,
      } as unknown as MoonpayTransaction,
    ];
    ctx.state.moonpay.currencies = [
      { id: 'usd', code: 'usd' },
      { id: 'eth', code: 'eth' },
    ];

    const wrapper = mountComponent();
    await vi.runAllTimersAsync();

    expect((wrapper.vm as unknown as { formattedItems: Array<Record<string, unknown>> }).formattedItems).toHaveLength(
      1
    );
    expect(wrapper.find('.moonpay-history-item__wallet-address').text()).toBe('0xabc');
  });

  it('guards against invalid transaction payloads', async () => {
    const ctx = await getContext();
    ctx.state.moonpay.transactions = { broken: true } as unknown as MoonpayTransaction[];

    const wrapper = mountComponent();
    await vi.runAllTimersAsync();

    expect((wrapper.vm as unknown as { emptyHistory: boolean }).emptyHistory).toBe(true);
  });

  it('navigates to details and starts bridge transfer for completed items', async () => {
    const ctx = await getContext();
    const wrapper = mountComponent();
    const item = {
      id: 'tx-1',
      updatedAt: '2025-01-01T00:00:00.000Z',
      walletAddress: '0xabc',
      status: MoonpayTransactionStatus.Completed,
      baseCurrencyId: 'usd',
      baseCurrencyAmount: 10,
      currencyId: 'eth',
      quoteCurrencyAmount: 0.5,
    } as unknown as MoonpayTransaction;

    ctx.state.moonpay.transactions = [item];
    await vi.runAllTimersAsync();
    (wrapper.vm as unknown as { navigateToDetails: (item: MoonpayTransaction) => void }).navigateToDetails(item);
    await wrapper.vm.$nextTick();
    await (wrapper.vm as unknown as { handleTransaction: () => Promise<void> }).handleTransaction();

    expect(ctx.prepareMoonpayTxForBridgeTransferMock).toHaveBeenCalledWith(item);
  });

  it('opens bridge history for already-bridged moonpay items', async () => {
    const ctx = await getContext();
    ctx.bridgeTransactionRef.value = { id: 'bridge-1' } as EthHistory;
    const wrapper = mountComponent();
    const item = {
      id: 'tx-2',
      updatedAt: '2025-01-01T00:00:00.000Z',
      walletAddress: '0xabc',
      status: MoonpayTransactionStatus.Completed,
      baseCurrencyId: 'usd',
      baseCurrencyAmount: 10,
      currencyId: 'eth',
      quoteCurrencyAmount: 0.5,
    } as unknown as MoonpayTransaction;

    ctx.state.moonpay.transactions = [item];
    await vi.runAllTimersAsync();
    (wrapper.vm as unknown as { navigateToDetails: (item: MoonpayTransaction) => void }).navigateToDetails(item);
    await wrapper.vm.$nextTick();
    await (wrapper.vm as unknown as { handleTransaction: () => Promise<void> }).handleTransaction();

    expect(ctx.prepareEvmNetworkMock).toHaveBeenCalled();
    expect(ctx.showHistoryMock).toHaveBeenCalledWith('bridge-1');
  });
});
