import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref, shallowRef } from 'vue';

import { FPNumber } from '@/lib/substrate/sdk';
import AllWithdrawsDialog from '@/modules/staking/sora/components/AllWithdrawsDialog.vue';
import { dialogBaseStub } from '@tests/stubs/walletComponents';

const stakingAsset = ref<{ symbol: string; decimals: number } | null>(null);
const withdrawalSchedule = shallowRef<{ era: number; value: FPNumber; ready: boolean }[]>([]);
const withdrawableFunds = shallowRef(FPNumber.ZERO);
const unlockingFunds = shallowRef(FPNumber.ZERO);
const activeEraStart = ref<number | null>(null);
const wallet = reactive({ shouldBalanceBeHidden: false, fiatExchangeRateObject: {}, currency: 'DAI' });
const price = shallowRef<FPNumber | null>(null);

vi.mock('@/modules/staking/sora/composables/useSoraStaking', () => ({
  useSoraStaking: () => ({
    stakingAsset,
    withdrawalSchedule,
    withdrawableFunds,
    unlockingFunds,
    activeEra: ref(10),
    activeEraStart,
  }),
}));

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));

vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    getFiatAmountByFPNumber: (value: FPNumber) => (price.value ? value.mul(price.value).toLocaleString(18) : null),
  }),
}));

/** Mount real wallet amounts while keeping the modal and network offline. */
const mountDialog = () =>
  mount(AllWithdrawsDialog, {
    props: { visible: true },
    global: { stubs: { DialogBase: dialogBaseStub, EraCountdown: true } },
  });

describe('AllWithdrawsDialog', () => {
  beforeEach(() => {
    stakingAsset.value = { symbol: 'XOR', decimals: 18 };
    activeEraStart.value = 100;
    withdrawableFunds.value = new FPNumber('3.25');
    unlockingFunds.value = new FPNumber('0.000001234567890123');
    withdrawalSchedule.value = [
      { era: 9, value: new FPNumber('1'), ready: true },
      { era: 11, value: new FPNumber('2.25'), ready: true },
      { era: 12, value: unlockingFunds.value, ready: false },
    ];
    price.value = new FPNumber('2');
    wallet.shouldBalanceBeHidden = false;
  });

  it('shows snapshot totals without inventing a target era when the ledger is missing', () => {
    withdrawalSchedule.value = [];
    const wrapper = mountDialog();
    const rows = wrapper.findAll('li');
    expect(rows).toHaveLength(2);
    expect(rows[0].text()).toContain('soraStaking.withdraw.withdrawable');
    expect(rows[1].text()).toContain('soraStaking.info.unstaking');
    expect(rows[1].text()).toContain('0.000001234567890123');
    expect(wrapper.find('era-countdown-stub').exists()).toBe(false);
    wrapper.unmount();
  });

  it('groups mature eras into one withdrawal and values each upcoming unlock separately at full precision', () => {
    const wrapper = mountDialog();
    const rows = wrapper.findAll('li');
    expect(rows).toHaveLength(2);
    expect(rows[0].text()).toContain('soraStaking.withdraw.withdrawable');
    expect(rows[0].find('era-countdown-stub').exists()).toBe(false);
    expect(rows[0].get('.formatted-amount').text()).toContain('3.25');
    expect(rows[0].get('.fiat').text()).toContain('6.50');
    expect(rows[1].get('era-countdown-stub').attributes('targetera')).toBe('12');
    expect(rows[1].get('.formatted-amount').text()).toContain('0.000001234567890123');
    expect(rows[1].get('.fiat').text()).toContain('0.000002469135780246');
    wrapper.unmount();
  });

  it('omits missing prices and falls back to an unstaking label when the countdown lacks a start time', async () => {
    activeEraStart.value = null;
    price.value = null;
    const wrapper = mountDialog();
    expect(wrapper.text()).toContain('soraStaking.info.unstaking');
    expect(wrapper.find('era-countdown-stub').exists()).toBe(false);
    expect(wrapper.find('.fiat').exists()).toBe(false);

    price.value = FPNumber.ZERO;
    await nextTick();
    expect(wrapper.get('.fiat').text()).toContain('0.00');
    wrapper.unmount();
  });

  it('masks both token and fiat amounts with the wallet privacy setting', () => {
    wallet.shouldBalanceBeHidden = true;
    const wrapper = mountDialog();
    expect(wrapper.text()).not.toContain('3.25');
    expect(wrapper.text()).not.toContain('6.50');
    expect(wrapper.text()).not.toContain('123456789');
    expect(wrapper.text()).toContain('XOR');
    wrapper.unmount();
  });

  it('drops all rows when the account resets or the asset is unavailable', async () => {
    const wrapper = mountDialog();
    stakingAsset.value = null;
    await nextTick();
    expect(wrapper.get('[role="status"]').text()).toBe('noDataText');
    stakingAsset.value = { symbol: 'XOR', decimals: 18 };
    withdrawalSchedule.value = [];
    withdrawableFunds.value = FPNumber.ZERO;
    unlockingFunds.value = FPNumber.ZERO;
    await nextTick();
    expect(wrapper.find('li').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toBe('noDataText');
    wrapper.unmount();
  });
});
