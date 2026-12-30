import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import { book, expectWidget } from '@stubs/orderBook';
import BookChartsWidget from '@/features/misc/components/order-book/BookChartsWidget.vue';
import bookChartsWidgetSource from '@/features/misc/components/order-book/BookChartsWidget.vue?raw';

vi.mock('@/indexer/queries/orderBook/orderBook', () => ({
  subscribeOnOrderBookUpdates: vi.fn(async () => undefined),
}));

vi.mock('@/indexer/queries/orderBook/price', () => ({
  fetchOrderBookPriceData: vi.fn(),
}));

vi.mock('@/components/shared/Widget/PriceChart.vue', () => ({
  default: {
    template: '<div class="price-chart-stub"><slot /></div>',
  },
}));

describe('BookChartsWidget.vue', () => {
  it('uses DEX zero for the chart and the store ID for telemetry', () => {
    const wrapper = mount(BookChartsWidget);
    expect(wrapper.get('.price-chart-stub').attributes('request-entity-id')).toBe('0-addr-1-addr-2');
    expectWidget('book-charts');
    wrapper.unmount();
  });

  it('uses the chart ID for telemetry before the store has a serialized ID', () => {
    book.orderBookId = '';
    const wrapper = mount(BookChartsWidget);
    expectWidget('book-charts', '0-addr-1-addr-2');
    wrapper.unmount();
  });

  it('uses the shared price chart widget directly', () => {
    expect(bookChartsWidgetSource).not.toContain('lazyComponent(');
    expect(bookChartsWidgetSource).not.toContain('Components.');
    expect(bookChartsWidgetSource).not.toContain("from '@/router'");
    expect(bookChartsWidgetSource).toContain(
      "import PriceChartWidget from '@/components/shared/Widget/PriceChart.vue';"
    );
  });
});
