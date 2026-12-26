import { flushPromises, mount } from '@vue/test-utils';
import { computed, nextTick, reactive, ref, shallowRef } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FPNumber } from '@/lib/substrate/math';
import { Operation } from '@/lib/substrate/sdk/types';
import WithdrawDialog from '@/modules/staking/sora/components/WithdrawDialog.vue';
import { dialogBaseStub, infoLineStub, tokenLogoStub } from '@tests/stubs/walletComponents';

const withdrawMock = vi.fn();
const withNotificationsMock = vi.fn();
const formatCodecNumber = vi.fn((value: string) => FPNumber.fromCodecValue(value).toLocaleString());
const getFiatAmountByCodecString = vi.fn(() => null);
const hasInsufficientXorForFee = vi.hoisted(() => vi.fn(() => false));
const preciseWithdrawAmount = '9007199254740993.000000000000000001';
const withdrawableFunds = shallowRef(FPNumber.fromNatural(preciseWithdrawAmount));
const xor = ref<{ symbol: string } | null>(null);
const settings = reactive({ networkFees: {} as Partial<Record<Operation, string | null>> });

vi.mock('@/lib/substrate/sdk', async () => ({
  ...(await import('@stubs/sora-sdk')),
  Operation: (await import('@/lib/substrate/sdk/types')).Operation,
}));

vi.mock('@/modules/staking/sora/composables/useSoraStaking', () => ({
  useSoraStaking: () => ({
    stakingAsset: xor,
    xor,
    withdrawableFunds,
    withdrawableFundsFiat: ref(null),
    withdrawableFundsFormatted: computed(() => withdrawableFunds.value.toLocaleString()),
    formatCodecNumber,
    withdraw: withdrawMock,
  }),
}));

vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({ loading: ref(false), withNotifications: withNotificationsMock }),
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({ getFiatAmountByCodecString }),
}));
vi.mock('@/utils', () => ({ hasInsufficientXorForFee }));

/** Exercise the rendered confirmation control while keeping signing and the network offline. */
function mountDialog() {
  return mount(WithdrawDialog, {
    props: { visible: true },
    global: {
      directives: { button: () => undefined },
      stubs: {
        DialogBase: dialogBaseStub,
        InfoLine: infoLineStub,
        TokenLogo: tokenLogoStub,
        FormattedAmountWithFiatValue: true,
        SButton: { template: '<button><slot /></button>' },
      },
    },
  });
}

describe('WithdrawDialog.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    xor.value = { symbol: 'XOR' };
    withdrawableFunds.value = FPNumber.fromNatural(preciseWithdrawAmount);
    settings.networkFees = { [Operation.StakingWithdrawUnbonded]: '1' };
    withNotificationsMock.mockImplementation(async (handler: () => Promise<void>) => {
      await handler();
      return { submitted: false };
    });
  });

  it.each([undefined, null, '', '-1', '0.5'])('blocks a missing or malformed withdrawal fee (%s)', async (fee) => {
    settings.networkFees = { [Operation.StakingUnbond]: '0', [Operation.StakingWithdrawUnbonded]: fee };
    const wrapper = mountDialog();
    expect(wrapper.get('.info-line-stub').text()).toContain('noDataText');
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    expect(formatCodecNumber).not.toHaveBeenCalled();
    expect(getFiatAmountByCodecString).not.toHaveBeenCalled();
    expect(hasInsufficientXorForFee).not.toHaveBeenCalled();
    await wrapper.vm.handleConfirm();
    expect(withNotificationsMock).not.toHaveBeenCalled();
    expect(withdrawMock).not.toHaveBeenCalled();
  });

  it('accepts an explicit zero quote and closes only after successful submission', async () => {
    settings.networkFees = {};
    const wrapper = mountDialog();
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    settings.networkFees[Operation.StakingWithdrawUnbonded] = '0';
    await nextTick();
    expect(wrapper.get('.info-line-stub').text()).toBe('networkFeeText0');
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined();
    withNotificationsMock.mockImplementationOnce(async (handler: () => Promise<void>) => {
      await handler();
      return { submitted: true };
    });
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(withdrawMock).toHaveBeenCalledWith(preciseWithdrawAmount);
    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
  });

  it('preserves an exact withdrawal above 2^53 when submission is rejected', async () => {
    const wrapper = mountDialog();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(hasInsufficientXorForFee).toHaveBeenCalledWith(xor.value, '1');
    expect(withdrawMock).toHaveBeenCalledWith(preciseWithdrawAmount);
    expect(wrapper.emitted('close')).toBeUndefined();
    expect(wrapper.emitted('update:visible')).toBeUndefined();
  });

  it('blocks confirmation if the fee balance is insufficient or the withdrawal disappears', async () => {
    hasInsufficientXorForFee.mockReturnValueOnce(true);
    const wrapper = mountDialog();
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('insufficientBalanceText');
    settings.networkFees[Operation.StakingWithdrawUnbonded] = '0';
    withdrawableFunds.value = FPNumber.ZERO;
    await nextTick();
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    withdrawableFunds.value = FPNumber.ONE;
    xor.value = null;
    await nextTick();
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    await wrapper.vm.handleConfirm();
    expect(withdrawMock).not.toHaveBeenCalled();
  });
});
