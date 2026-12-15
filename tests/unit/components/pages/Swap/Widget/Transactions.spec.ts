import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { defineComponent, h } from 'vue';

import transactionsSource from '@/features/swap/components/widgets/Transactions.vue?raw';

const mockGetHistory = vi.fn();
const mockParseHistoryItem = vi.fn();
const mockHistoryElementsFilter = vi.fn((params) => params);

const mockIndexer = {
  historyElementsFilter: mockHistoryElementsFilter,
  services: {
    explorer: {
      account: {
        getHistory: mockGetHistory,
      },
    },
    dataParser: {
      parseTransactionAsHistoryItem: mockParseHistoryItem,
    },
  },
};

const TokenLogoStub = defineComponent({
  name: 'TokenLogoStub',
  props: ['token', 'tokenSymbol'],
  template: '<span class="token-logo">{{ token?.symbol ?? tokenSymbol ?? "?" }}</span>',
});

const FormattedAmountWithFiatValueStub = defineComponent({
  name: 'FormattedAmountWithFiatValueStub',
  props: ['value', 'fiatValue', 'assetSymbol'],
  template: '<div class="formatted-amount">{{ value }}|{{ fiatValue }}</div>',
});

const FormattedAddressStub = defineComponent({
  name: 'FormattedAddressStub',
  props: ['value'],
  template: '<div class="formatted-address">{{ value }}</div>',
});

const HistoryPaginationStub = defineComponent({
  name: 'HistoryPaginationStub',
  props: ['currentPage', 'pageAmount', 'total', 'lastPage', 'loading'],
  emits: ['pagination-click'],
  template: '<div class="history-pagination"><slot /></div>',
});

const storageMock = {
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
};

vi.mock('@tests/stubs/walletRuntime', () => ({
  __esModule: true,
  WALLET_CONSTS: {
    FontSizeRate: { SMALL: 'SMALL' },
    PaginationButton: { Prev: 'Prev', Next: 'Next', Last: 'Last' },
    ExplorerType: { Sorametrics: 'sorametrics', Subscan: 'subscan', Polkadot: 'polkadot' },
  },
  WALLET_TYPES: {
    AssetsTable: Object,
  },
  storage: storageMock,
  settingsStorage: storageMock,
  runtimeStorage: storageMock,
  getExplorerLinks: () => [{ type: 'sorametrics', value: 'https://sorametrics.org/sorav2' }],
}));

vi.mock('@/lib/soraneo-wallet/src/components/TokenLogo.vue', () => ({
  __esModule: true,
  default: TokenLogoStub,
}));

vi.mock('@/lib/soraneo-wallet/src/components/FormattedAmountWithFiatValue.vue', () => ({
  __esModule: true,
  default: FormattedAmountWithFiatValueStub,
}));

vi.mock('@/lib/soraneo-wallet/src/components/shared/FormattedAddress.vue', () => ({
  __esModule: true,
  default: FormattedAddressStub,
}));

vi.mock('@/lib/soraneo-wallet/src/components/HistoryPagination.vue', () => ({
  __esModule: true,
  default: HistoryPaginationStub,
}));

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  __esModule: true,
  getCurrentIndexer: () => mockIndexer,
}));

const assetsTable = {
  xor: { address: 'xor', symbol: 'XOR', decimals: 18 },
  val: { address: 'val', symbol: 'VAL', decimals: 12 },
};

vi.mock('@/stores/settings', () => ({
  __esModule: true,
  useSettingsStore: () => ({
    soraNetwork: 'testnet',
  }),
}));

vi.mock('@/stores/wallet', () => ({
  __esModule: true,
  useWalletStore: () => ({
    assetsDataTable: assetsTable,
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    tc: (key: string) => key,
  }),
}));

const BaseWidgetStub = defineComponent({
  name: 'BaseWidgetStub',
  setup(_, { slots }) {
    return () =>
      h('div', { class: 'base-widget' }, [
        slots.types ? h('div', { class: 'base-widget__types' }, slots.types()) : null,
        slots.default ? slots.default() : null,
      ]);
  },
});

const LinksDropdownStub = defineComponent({
  name: 'LinksDropdownStub',
  props: ['links'],
  template: '<div class="links-dropdown">{{ links.length }}</div>',
});

const TokenSelectButtonStub = defineComponent({
  name: 'TokenSelectButtonStub',
  props: ['disabled'],
  emits: ['click'],
  template: '<button class="token-select-button" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
});

const SelectTokenStub = defineComponent({
  name: 'SelectTokenStub',
  props: ['visible', 'asset'],
  emits: ['update:visible', 'select'],
  template: '<div class="select-token" v-if="visible"><slot /></div>',
});

const SIconStub = defineComponent({
  name: 'SIconStub',
  template: '<span class="s-icon" />',
});

let SwapTransactionsWidget: typeof import('@/features/swap/components/widgets/Transactions.vue').default;

const mountWidget = async () => {
  if (!SwapTransactionsWidget) {
    ({ default: SwapTransactionsWidget } = await import('@/features/swap/components/widgets/Transactions.vue'));
  }

  return mount(SwapTransactionsWidget, {
    global: {
      stubs: {
        BaseWidget: BaseWidgetStub,
        LinksDropdown: LinksDropdownStub,
        TokenSelectButton: TokenSelectButtonStub,
        SelectToken: SelectTokenStub,
        's-icon': SIconStub,
      },
      directives: {
        loading: () => undefined,
      },
    },
  });
};

const advanceFetchQueue = async () => {
  await vi.advanceTimersByTimeAsync(300);
  await flushPromises();
};

describe('SwapTransactionsWidget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockGetHistory.mockReset();
    mockParseHistoryItem.mockReset();
    mockHistoryElementsFilter.mockClear();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('renders fetched swap transactions with token metadata', async () => {
    const historyItem = {
      id: 'tx-1',
      blockId: 'block-1',
      from: 'addr-1',
      assetAddress: 'xor',
      asset2Address: 'val',
      amount: '1000000000000000000',
      amount2: '2000000000000000000',
      payload: {
        amountUSD: '10',
        amount2USD: '20',
      },
      startTime: Date.now(),
    };

    mockGetHistory.mockResolvedValue({
      nodes: [{ id: 'node-1' }],
      totalCount: 1,
    });
    mockParseHistoryItem.mockImplementation(async () => historyItem as any);

    const wrapper = await mountWidget();

    await advanceFetchQueue();

    expect(mockGetHistory).toHaveBeenCalledTimes(1);
    const historyCall = mockGetHistory.mock.calls[0][0];
    expect(historyCall.first).toBe(100);
    expect(historyCall.filter.assetAddress).toBe('xor');

    expect(wrapper.get('[role="table"]').attributes('aria-label')).toBe('transactionText');
    expect(wrapper.findAll('[role="columnheader"]').map((cell) => cell.text())).toEqual([
      'transaction.startTime',
      'removeLiquidity.input',
      'removeLiquidity.output',
      'accountText',
      '',
    ]);
    const cells = wrapper.findAll('[role="cell"]');
    expect(cells).toHaveLength(5);
    expect(cells[1].getComponent(FormattedAmountWithFiatValueStub).props()).toMatchObject({
      assetSymbol: 'XOR',
      fiatValue: '10',
    });
    expect(cells[2].getComponent(FormattedAmountWithFiatValueStub).props()).toMatchObject({
      assetSymbol: 'VAL',
      fiatValue: '20',
    });
    expect(cells[3].getComponent(FormattedAddressStub).props('value')).toBe('addr-1');
    expect(cells[4].get('.links-dropdown').attributes('aria-label')).toBe('transaction.title');
    expect(wrapper.getComponent(HistoryPaginationStub).props('total')).toBe(1);
    expect(wrapper.find('.swap-transactions-widget__empty').exists()).toBe(false);

    wrapper.unmount();
  });

  it('keeps full symbols, values and the correct account together when changing pages', async () => {
    const nodes = Array.from({ length: 6 }, (_, index) => ({
      id: `swap-${index}`,
      blockId: `block-${index}`,
      from: `account-${index}`,
      symbol: 'XSTUSD',
      symbol2: 'PSWAP',
      amount: '100',
      amount2: '26697.53',
      payload: { amountUSD: '100', amount2USD: '3.86' },
      startTime: Date.now(),
    }));
    mockGetHistory.mockResolvedValue({ nodes, totalCount: nodes.length });
    mockParseHistoryItem.mockImplementation(async (node) => node);

    const wrapper = await mountWidget();
    await advanceFetchQueue();

    expect(wrapper.findAll('[data-testid="table-row"]')).toHaveLength(5);
    wrapper.getComponent(HistoryPaginationStub).vm.$emit('pagination-click', 'next');
    await flushPromises();

    expect(wrapper.findAll('[data-testid="table-row"]')).toHaveLength(1);
    const row = wrapper.get('[data-testid="table-row"]');
    expect(row.get('.formatted-address').text()).toBe('account-5');
    expect(row.findAllComponents(FormattedAmountWithFiatValueStub).map((amount) => amount.props())).toEqual([
      { assetSymbol: 'XSTUSD', value: '100', fiatValue: '100' },
      { assetSymbol: 'PSWAP', value: '26,697.53', fiatValue: '3.86' },
    ]);
    expect(row.find('.tx-links .links-dropdown').exists()).toBe(true);
    wrapper.unmount();
  });

  it('reflows metadata within the card and leaves room for the explorer focus ring', () => {
    expect(transactionsSource).toContain('container: swap-transactions / inline-size');
    expect(transactionsSource).toMatch(/@container swap-transactions [^{]+\{\s*\.tx-row\s*\{[^}]*repeat\(2,/);
    expect(transactionsSource).not.toMatch(/overflow(?:-x)?: (auto|scroll)/);
    expect(transactionsSource).not.toMatch(/\.tx-(row|history|links)\s*\{[^}]*overflow: hidden/);
    expect(transactionsSource).not.toContain('useScrollableTable');
  });

  it('keeps the account prefix visible in right-to-left layouts', () => {
    expect(transactionsSource).toMatch(/\.tx-account :deep\(\.formatted-address\)\s*\{[^}]*direction: ltr;/);
  });

  it('shows the localized empty state without pagination after an empty history response', async () => {
    mockGetHistory.mockResolvedValue({ nodes: [], totalCount: 0 });

    const wrapper = await mountWidget();
    await advanceFetchQueue();

    expect(wrapper.get('[role="status"]').text()).toBe('history.emptySearch');
    expect(wrapper.findComponent(HistoryPaginationStub).exists()).toBe(false);

    wrapper.unmount();
  });

  it('waits for history to load before displaying the empty result message', async () => {
    let resolveHistory!: (value: { nodes: unknown[]; totalCount: number }) => void;
    mockGetHistory.mockReturnValue(
      new Promise((resolve) => {
        resolveHistory = resolve;
      })
    );

    const wrapper = await mountWidget();
    await advanceFetchQueue();

    expect(wrapper.get('[role="status"]').text()).toBe('');

    resolveHistory({ nodes: [], totalCount: 0 });
    await flushPromises();

    expect(wrapper.get('[role="status"]').text()).toBe('history.emptySearch');

    wrapper.unmount();
  });

  it('refetches when token selection changes', async () => {
    const xorHistory = {
      id: 'tx-1',
      blockId: 'block-1',
      from: 'addr-1',
      assetAddress: 'xor',
      asset2Address: 'val',
      amount: '1',
      amount2: '2',
      payload: { amountUSD: '3', amount2USD: '4' },
      startTime: Date.now(),
    };
    const valHistory = {
      ...xorHistory,
      id: 'tx-2',
      assetAddress: 'val',
      asset2Address: 'xor',
    };

    mockGetHistory.mockImplementation(async (variables) => ({
      nodes: [{ id: variables.filter.assetAddress ?? 'xor' }],
      totalCount: 1,
    }));
    mockParseHistoryItem.mockImplementation(async (node: any) => (node.id === 'val' ? valHistory : xorHistory));

    const wrapper = await mountWidget();
    await advanceFetchQueue();

    expect(mockGetHistory).toHaveBeenCalledTimes(1);

    const selectToken = wrapper.findComponent(SelectTokenStub);
    selectToken.vm.$emit('select', { address: 'val', symbol: 'VAL' });

    await advanceFetchQueue();

    expect(mockGetHistory).toHaveBeenCalledTimes(2);
    const lastCall = mockGetHistory.mock.calls.at(-1)?.[0];
    expect(lastCall?.filter.assetAddress).toBe('val');

    wrapper.unmount();
  });

  it('keeps transaction token symbols and token-logo props when assets table misses addresses', async () => {
    const historyItem = {
      id: 'tx-symbol-fallback',
      blockId: 'block-1',
      from: 'addr-1',
      assetAddress: 'unknown-input',
      asset2Address: 'unknown-output',
      symbol: 'XOR',
      symbol2: 'VAL',
      amount: '1',
      amount2: '2',
      payload: {
        amountUSD: '3',
        amount2USD: '4',
      },
      startTime: Date.now(),
    };

    mockGetHistory.mockResolvedValue({
      nodes: [{ id: 'node-1' }],
      totalCount: 1,
    });
    mockParseHistoryItem.mockResolvedValue(historyItem as any);

    const wrapper = await mountWidget();
    await advanceFetchQueue();

    const tokens = wrapper.findAllComponents(FormattedAmountWithFiatValueStub);
    expect(tokens.map((amount) => amount.props('assetSymbol'))).toEqual(['XOR', 'VAL']);

    const tokenLogos = wrapper.findAllComponents({ name: 'TokenLogoStub' });
    expect(tokenLogos).toHaveLength(2);
    expect(tokenLogos[0]?.props('tokenSymbol')).toBe('XOR');
    expect(tokenLogos[1]?.props('tokenSymbol')).toBe('VAL');

    wrapper.unmount();
  });
});
