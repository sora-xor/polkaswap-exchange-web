import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import { book, expectWidget } from '@stubs/orderBook';
import setLimitOrderWidgetSource from '@/features/misc/components/order-book/SetLimitOrderWidget.vue?raw';
import SetLimitOrderWidget from '@/features/misc/components/order-book/SetLimitOrderWidget.vue';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/features/misc/components/order-book/BuySell.vue', () => ({
  default: { template: '<div />' },
}));

describe('SetLimitOrderWidget.vue', () => {
  it('reports the current market and follows both tab clicks and changes from the book', async () => {
    const wrapper = mount(SetLimitOrderWidget, {
      global: {
        stubs: {
          BaseWidget: { template: '<div><slot /></div>' },
          's-tabs': {
            props: ['value'],
            template: `<button @click="$emit('update:modelValue', 'Sell')">{{ value }}</button>`,
          },
          's-tab': true,
        },
      },
    });
    expectWidget('set-limit-order');
    const tab = wrapper.get('button');
    expect(tab.text()).toBe('Buy');
    await tab.trigger('click');
    expect(book.setSide).toHaveBeenCalledWith(PriceVariant.Sell);
    book.side = PriceVariant.Sell;
    await nextTick();
    expect(tab.text()).toBe('Sell');
    book.side = PriceVariant.Buy;
    await nextTick();
    expect(tab.text()).toBe('Buy');
    expect(book.setSide).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('keeps the buy/sell tab chrome aligned with the live trade widget', () => {
    expect(setLimitOrderWidgetSource).toContain('height: calc(#{$book-tabs-height} + #{$inner-spacing-mini} - 1px);');
    expect(setLimitOrderWidgetSource).toContain(
      'border-radius: var(--s-border-radius-small) var(--s-border-radius-small) 0 0;'
    );
    expect(setLimitOrderWidgetSource).toContain('box-shadow: var(--s-shadow-element) !important;');
    expect(setLimitOrderWidgetSource).toContain('margin-bottom: -1px;');
  });
});
