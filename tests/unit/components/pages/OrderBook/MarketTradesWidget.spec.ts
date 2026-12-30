import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import { book, expectWidget } from '@stubs/orderBook';
import MarketTradesWidget from '@/features/misc/components/order-book/MarketTradesWidget.vue';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('MarketTradesWidget.vue', () => {
  it('formats completed trades with their tick and lot precision without starting the depth feed', async () => {
    book.currentOrderBook.tickSize = new FPNumber('0.00000001');
    book.currentOrderBook.stepLotSize = new FPNumber('0.000000001');
    book.deals = [
      {
        timestamp: new Date(2025, 0, 2, 3, 4, 5).getTime(),
        amount: new FPNumber('1.000000001'),
        price: new FPNumber('1.00000001'),
        side: PriceVariant.Buy,
      },
      {
        timestamp: new Date(2025, 0, 2, 3, 5, 6).getTime(),
        amount: new FPNumber('42'),
        price: new FPNumber('1.234'),
        side: PriceVariant.Sell,
      },
    ];
    const wrapper = mount(MarketTradesWidget, {
      global: {
        stubs: {
          BaseWidget: { template: '<div><slot /></div>' },
          's-table': { props: ['data'], template: '<div>{{ data }}</div>' },
          's-table-column': true,
        },
      },
    });
    expectWidget('market-trades');
    expect(wrapper.vm.completedOrders).toEqual([
      { time: '1/02 03:04:05', amount: '1.000000001 AAA', price: '1.00000001 BBB', isBuy: true },
      { time: '1/02 03:05:06', amount: '42 AAA', price: '1.234 BBB', isBuy: false },
    ]);
    expect(wrapper.text()).toContain('1.000000001 AAA');
    book.deals = [];
    await nextTick();
    expect(wrapper.vm.completedOrders).toEqual([]);
    expect(book.subscribeToBidsAndAsks).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
