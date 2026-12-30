import { beforeEach, vi } from 'vitest';
import { defineComponent, reactive, shallowReactive } from 'vue';

import { OrderBookStatus, PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';
import { installDayjsDuration } from '@/plugins/days-js-duration';
import { OrderStatus, type OrderData } from '@/types/orderBook';
import type { LimitOrder } from '@/lib/substrate/sdk/orderBook/types';

installDayjsDuration();

const pair = { dexId: 0, base: 'base', quote: 'quote' };
/** A partially filled order with exact SDK amounts. */
export function order(id: number, overrides: Partial<OrderData> = {}): OrderData {
  return {
    id,
    time: id,
    owner: 'alice',
    orderBookId: pair,
    side: PriceVariant.Buy,
    status: OrderStatus.Active,
    originalAmount: new FPNumber(10),
    amount: new FPNumber(4),
    price: new FPNumber(2),
    lifespan: 86_400_000,
    expiresAt: 86_400_000 + id,
    ...overrides,
  };
}

export const wallet = reactive({
  address: 'alice',
  soraNetwork: 'main',
  assetsDataTable: { base: { symbol: 'BASE' }, quote: { symbol: 'QUOTE' } },
});
export const book = shallowReactive({
  currentOrderBook: { orderBookId: pair, status: OrderBookStatus.Trade },
  userLimitOrders: [] as LimitOrder[],
  ordersToBeCancelled: [] as LimitOrder[],
  setOrdersToBeCancelled: vi.fn((orders: LimitOrder[]) => {
    book.ordersToBeCancelled = orders;
  }),
  subscribeOnLimitOrders: vi.fn(async () => undefined),
  resetPagedUserLimitOrdersSubscription: vi.fn(),
});
export const fiat = vi.fn((amount: FPNumber, asset: unknown) => (asset ? amount : null));
export const toggleRowSelection = vi.fn();

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/orderBook', () => ({ useOrderBookStore: () => book }));
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({
    percentFormat: new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 }),
  }),
}));
vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({ getFPNumberFiatAmountByFPNumber: fiat }),
}));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

beforeEach(() => {
  vi.clearAllMocks();
  wallet.address = 'alice';
  wallet.soraNetwork = 'main';
  book.currentOrderBook = { orderBookId: pair, status: OrderBookStatus.Trade };
  book.userLimitOrders = [];
  book.ordersToBeCancelled = [];
});

/** Use the table's public events and selection API, without mounting the design system. */
export const table = defineComponent({
  name: 'STable',
  props: ['data', 'rowKey'],
  emits: ['cell-click', 'selection-change'],
  methods: { toggleRowSelection },
  template: '<div />',
});
export const tableStubs = {
  's-table': table,
  's-table-column': true,
  HistoryPagination: {
    name: 'HistoryPagination',
    props: ['currentPage', 'lastPage', 'total'],
    emits: ['pagination-click'],
    template: '<footer />',
  },
};
