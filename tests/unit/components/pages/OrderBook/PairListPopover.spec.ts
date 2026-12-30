import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, shallowReactive, nextTick } from 'vue';

import buySellSource from '@/features/misc/components/order-book/BuySell.vue?raw';
import PairListPopover from '@/features/misc/components/order-book/Popovers/PairListPopover.vue';
import pairListPopoverSource from '@/features/misc/components/order-book/Popovers/PairListPopover.vue?raw';
import { OrderBookStatus } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';

/** Distinct tick and lot increments catch formatting with the wrong precision. */
function market(base: string, status: string, dexId = 0) {
  return {
    orderBookId: { base, quote: 'VAL', dexId },
    status,
    tickSize: new FPNumber('0.00000001'),
    stepLotSize: FPNumber.ONE,
  };
}

/** Use exact values even for volumes above the safe integer range. */
function stats(volume: string, price: FPNumber | null = new FPNumber('2.50000001')) {
  return { volume: new FPNumber(volume), price, priceChange: new FPNumber('0.1') };
}

const store = shallowReactive({
  orderBooks: {} as Record<string, ReturnType<typeof market>>,
  orderBooksStats: {} as Record<string, ReturnType<typeof stats>>,
  setCurrentOrderBook: vi.fn(),
});
const replace = vi.fn();
vi.mock('@/stores/orderBook', () => ({ useOrderBookStore: () => store }));
vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({ assetDataByAddress: (address: string) => ({ symbol: address.toUpperCase() }) }),
}));
vi.mock('vue-router', () => ({ useRoute: () => ({ name: 'OrderBook' }), useRouter: () => ({ replace }) }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/shared/PairTokenLogo.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/shared/PriceChange.vue', () => ({ default: { template: '<span />' } }));

const grid = defineComponent({ name: 'STable', props: ['data'], emits: ['row-click'], template: '<div />' });
/** Only the picker and its actual store bindings are under test. */
function createWrapper() {
  return mount(PairListPopover, {
    global: { stubs: { 's-table': grid, 's-table-column': true, 'formatted-amount': true } },
  });
}

describe('PairListPopover.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.orderBooks = { second: market('eth', OrderBookStatus.Stop, 1), first: market('xor', OrderBookStatus.Trade) };
    store.orderBooksStats = { first: stats('10'), second: stats('3.5', new FPNumber('4.75')) };
  });

  it('frames the pair picker with one padded, rounded border on the popover panel', () => {
    const panel = buySellSource.match(/\.order-book-whitelist\.el-popover\s*\{([^}]+)\}/)?.[1];

    expect(buySellSource).toContain('popper-class="order-book-whitelist"');
    expect(panel).toContain('padding: $inner-spacing-mini 0;');
    expect(panel).toContain('border: 1px solid');
    expect(panel).toContain('border-radius: var(--s-border-radius-small);');
  });

  it('keeps the title outside the scrolling table and pads the current STable rows', () => {
    const wrapper = createWrapper();
    const table = wrapper.get('.orderbook-whitelist-table');
    expect(table.attributes('adapt-breakpoint')).toBe('0');
    expect(wrapper.get('.order-book-popover__title').element.nextElementSibling).toBe(table.element);
    expect(pairListPopoverSource).toMatch(/\.orderbook-whitelist-table\s*\{[^}]*max-height:[^}]*overflow: auto;/);
    expect(pairListPopoverSource).toMatch(/\.s-table__header-wrapper\s*\{[^}]*position: sticky;/);
    expect(pairListPopoverSource).toMatch(/\.s-table__td\s*\{[^}]*padding-block: \$inner-spacing-mini;/);
  });

  it('reads prices with tick precision and distinguishes missing quotes from zero', async () => {
    const table = createWrapper().getComponent(grid);
    expect(table.props('data')).toMatchObject([
      { pair: 'XOR-VAL', price: '2.50000001', volume: new FPNumber('10') },
      { pair: 'ETH-VAL', price: '4.75', volume: new FPNumber('3.5') },
    ]);
    store.orderBooksStats = { first: stats('0', null), second: stats('0', FPNumber.ZERO) };
    await nextTick();
    expect(table.props('data')).toMatchObject([
      { price: null, priceChange: null },
      { price: '0', priceChange: new FPNumber('0.1') },
    ]);
  });

  it('sorts within a status by DEX then exact volume, preserving ties', () => {
    store.orderBooks = {
      a: market('a', 'Trade'),
      b: market('b', 'Trade'),
      c: market('c', 'Trade', 1),
      d: market('d', 'Trade'),
    };
    store.orderBooksStats = {
      a: stats('9007199254740992'),
      b: stats('9007199254740993'),
      d: stats('9007199254740992'),
    };
    const rows = createWrapper().getComponent(grid).props('data');
    expect(rows.map(({ pair }: { pair: string }) => pair)).toEqual(['C-VAL', 'B-VAL', 'A-VAL', 'D-VAL']);
  });

  it('selects the clicked book in Pinia and the route, then closes', () => {
    const wrapper = createWrapper();
    const table = wrapper.getComponent(grid);
    table.vm.$emit('row-click', table.props('data')[0]);
    expect(store.setCurrentOrderBook).toHaveBeenCalledOnce();
    expect(store.setCurrentOrderBook).toHaveBeenCalledWith(store.orderBooks.first.orderBookId);
    expect(replace).toHaveBeenCalledWith({ name: 'OrderBook', params: { first: 'xor', second: 'VAL' } });
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it.each([
    ['Trade', 'active', 'status-live'],
    ['PlaceAndCancel', 'placeable', 'status-live'],
    ['OnlyCancel', 'cancelable', 'status-stop'],
    ['Stop', 'inactive', 'status-stop'],
    ['Unknown', undefined, undefined],
  ] as const)('maps the %s status to matching text, tooltip and color', (status, key, color) => {
    store.orderBooks = { one: market('xor', status) };
    expect(createWrapper().getComponent(grid).props('data')[0]).toMatchObject({
      label: key ? `orderBook.bookStatus.${key}` : 'unknownErrorText',
      tooltip: key ? `orderBook.tooltip.bookStatus.${key}` : 'unknownErrorText',
      color,
    });
  });

  it('uses direct shared imports instead of the central lazy registry', () => {
    expect(pairListPopoverSource).not.toContain('lazyComponent(');
    expect(pairListPopoverSource).not.toContain('Components.');
    expect(pairListPopoverSource).not.toContain("from '@/router'");
    expect(pairListPopoverSource).toContain("import PairTokenLogo from '@/components/shared/PairTokenLogo.vue';");
    expect(pairListPopoverSource).toContain("import PriceChange from '@/components/shared/PriceChange.vue';");
  });
});
