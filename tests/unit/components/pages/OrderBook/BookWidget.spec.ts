import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import { book, expectWidget, getFiatAmount, settings } from '@stubs/orderBook';
import BookWidget from '@/features/misc/components/order-book/BookWidget.vue';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';

vi.mock('@/composables/useLoading', () => ({
  useLoading: () => ({ loading: false }),
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

/** Keep real depth formatting, user clicks, and subscription cleanup. */
function mountBook() {
  return mount(BookWidget, {
    global: {
      stubs: {
        BaseWidget: { template: '<div><slot name="filters" /><slot /></div>' },
        's-dropdown': true,
        's-dropdown-item': true,
        's-icon': true,
      },
      directives: { loading: {} },
    },
  });
}

describe('BookWidget.vue', () => {
  it('registers widget telemetry and stops the depth feed on unmount', () => {
    const wrapper = mountBook();
    expectWidget('book');
    expect(book.subscribeToBidsAndAsks).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain('orderBook.book.noAsks');
    expect(wrapper.text()).toContain('orderBook.book.noBids');
    wrapper.unmount();
    expect(book.unsubscribeFromBidsAndAsks).toHaveBeenCalledOnce();
  });

  it('keeps full values in title attributes and fills the exact price when a row is clicked', async () => {
    const price = new FPNumber('5000000000000.01');
    book.asks = [[price, new FPNumber('4.693')]];
    book.bids = [[new FPNumber('2.02'), FPNumber.ONE]];
    book.lastDeal.price = price;
    getFiatAmount.mockReturnValueOnce('23364485051464.178875');
    settings.exchangeRate = 1;
    const wrapper = mountBook();
    const ask = wrapper.get('.stock-book-sell .row');
    expect(ask.get('.order-info.total').attributes('title')).toBe('23465000000000.04693');
    expect(ask.get('.order-info.amount').attributes('title')).toBe('4.693');
    expect(ask.get('.order-info.price').attributes('title')).toBe('5000000000000.01');
    expect(wrapper.get('.mark-price').attributes('title')).toBe('5,000,000,000,000.01');
    expect(wrapper.get('.last-traded-price').attributes('title')).toBe('$23,364,485,051,464.178875');
    await ask.trigger('click');
    expect(book.setSide).toHaveBeenCalledWith(PriceVariant.Sell);
    expect(book.setQuoteValue).toHaveBeenCalledWith('5000000000000.01');
    await wrapper.get('.stock-book-buy .row').trigger('click');
    expect(book.setSide).toHaveBeenLastCalledWith(PriceVariant.Buy);
    expect(book.setQuoteValue).toHaveBeenLastCalledWith('2.02');
    wrapper.unmount();
  });
});
