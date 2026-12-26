import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Operation } from '@/lib/substrate/sdk';

const getFiatAmountByCodecString = vi.hoisted(() => vi.fn(() => 'fee-fiat'));
const routeName = vi.hoisted(() => ({ value: '' }));
const settingsStoreMock = { networkFees: {} as Partial<Record<Operation, string>> };

vi.mock('@/lib/substrate/sdk', async () => ({
  ...(await import('@tests/stubs/sora-sdk')),
  Operation: (await import('@/lib/substrate/sdk/types')).Operation,
}));

vi.mock('@/composables/useFormattedAmount', async () => {
  const { useNumberFormatter } = await import('@/composables/useNumberFormatter');
  return { useFormattedAmount: () => ({ ...useNumberFormatter(), getFiatAmountByCodecString }) };
});

vi.mock('vue-router', () => ({
  useRoute: () => ({
    get name() {
      return routeName.value;
    },
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/stores/referrals', () => ({
  useReferralsStore: () => ({ amount: '1.234567890123456789' }),
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => settingsStoreMock,
}));

const mountComponent = async () => {
  const module = await import('@/features/referrals/components/ConfirmBonding.vue');
  return mount(module.default, {
    props: { visible: true },
    global: {
      stubs: {
        's-button': { template: '<button><slot /></button>' },
        's-divider': { template: '<hr />' },
        TokenLogo: { template: '<i />' },
        InfoLine: { template: '<div class="info-line" />' },
        AccountConfirmationOption: { template: '<div class="account-option" />' },
        DialogBase: {
          template: '<div class="dialog-base"><slot /><slot name="footer" /></div>',
        },
      },
    },
  });
};

describe('ReferralsConfirmBonding.vue', () => {
  beforeEach(() => {
    getFiatAmountByCodecString.mockClear();
    settingsStoreMock.networkFees = {
      [Operation.ReferralReserveXor]: '5123456789',
      [Operation.ReferralUnreserveXor]: '1000000000',
    };
  });

  it('formats the amount and network fee for bonding flow', async () => {
    routeName.value = 'ReferralBonding';
    const wrapper = await mountComponent();

    expect(wrapper.get('.token-value').text()).toBe('1.234567890123456789');
    expect(wrapper.vm.networkFeeFormatted).toBe('0.000000005123456789');

    expect(getFiatAmountByCodecString).toHaveBeenCalledWith('5123456789', expect.objectContaining({ symbol: 'XOR' }));

    wrapper.vm.handleConfirmBonding();
    await wrapper.vm.$nextTick();

    expect(wrapper.emitted('confirm')).toEqual([[]]);
  });

  it('uses the unbond network fee on the unbonding route', async () => {
    routeName.value = 'ReferralUnbonding';
    const wrapper = await mountComponent();
    expect(wrapper.vm.networkFeeFormatted).toBe('0.000000001');
  });

  it('blocks confirmation if the fee is unavailable', async () => {
    routeName.value = 'ReferralBonding';
    delete settingsStoreMock.networkFees[Operation.ReferralReserveXor];
    const wrapper = await mountComponent();
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    wrapper.vm.handleConfirmBonding();
    expect(wrapper.emitted('confirm')).toBeUndefined();
  });
});
