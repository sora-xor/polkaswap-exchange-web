import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import { book } from '@tests/stubs/orderBook';
import PlaceOrder from '@/features/misc/components/order-book/Dialogs/PlaceOrder.vue';

vi.mock('@/composables/useSwapAmounts', () => ({
  useSwapAmounts: () => ({ toValue: { value: '3.000000000000000001' } }),
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, args?: Record<string, string>) =>
      args ? `${key} ${args.amount ?? args.price} ${args.symbol}` : key,
  }),
}));
vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', () => ({
  default: {
    name: 'DialogBase',
    props: ['visible', 'title'],
    emits: ['update:visible'],
    template: '<section><h2>{{ title }}</h2><slot /><slot name="footer" /></section>',
  },
}));
vi.mock('@/lib/soraneo-wallet/src/components/TokenLogo.vue', async () => ({
  default: (await import('@tests/stubs/walletComponents')).tokenLogoStub,
}));
vi.mock('@/lib/soraneo-wallet/src/components/Account/Settings/ConfirmationOption.vue', () => ({
  default: { template: '<span />' },
}));
vi.mock('@/features/misc/components/order-book/TransactionDetails.vue', () => ({
  default: { name: 'TransactionDetails', props: ['isMarketType'], template: '<div />' },
}));

describe('PlaceOrder', () => {
  it.each([
    [false, true, 'placeLimit', 'buy', '2.5'],
    [false, false, 'placeLimit', 'sell', '2.5'],
    [true, true, 'placeMarket', 'buy', '3.000000000000000001'],
    [true, false, 'placeMarket', 'sell', '2.5'],
  ] as const)('shows the reviewed %s market and %s buy amounts', (isMarketType, isBuySide, title, action, amount) => {
    book.baseValue = '2.5';
    book.quoteValue = '0.00000001';
    const wrapper = mount(PlaceOrder, { props: { visible: true, isMarketType, isBuySide } });
    expect(wrapper.get('h2').text()).toBe(`orderBook.dialog.${title}`);
    expect(wrapper.findAll('.token-value').map((row) => row.text())).toEqual([
      `orderBook.dialog.${action} ${amount} AAA`,
      'orderBook.dialog.at 0.00000001 BBB',
    ]);
    expect(wrapper.getComponent({ name: 'TransactionDetails' }).props('isMarketType')).toBe(isMarketType);
  });

  it('confirms the default limit buy once before closing', async () => {
    const confirm = vi.fn();
    const close = vi.fn();
    const wrapper = mount(PlaceOrder, { props: { visible: true, onConfirm: confirm, 'onUpdate:visible': close } });
    expect(wrapper.get('h2').text()).toBe('orderBook.dialog.placeLimit');
    expect(wrapper.get('.token-value').text()).toContain('orderBook.dialog.buy');
    await wrapper.get('button').trigger('click');
    expect(confirm).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledWith(false);
    expect(confirm).toHaveBeenCalledBefore(close);
  });

  it('blocks confirmation for insufficient funds and still lets the user dismiss the dialog', async () => {
    const wrapper = mount(PlaceOrder, { props: { visible: true, isInsufficientBalance: true } });
    await wrapper.get('button[disabled]').trigger('click');
    expect(wrapper.emitted('update:visible')).toBeUndefined();
    wrapper.getComponent({ name: 'DialogBase' }).vm.$emit('update:visible', false);
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
    expect(wrapper.emitted('confirm')).toBeUndefined();
  });
});
