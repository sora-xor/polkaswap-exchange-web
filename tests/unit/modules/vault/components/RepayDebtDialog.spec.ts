import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { kensetsu, networkFees, showAppAlert, withNotifications, xor } from './vaultDialog';
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import RepayDebtDialog from '@/modules/vault/components/RepayDebtDialog.vue';

const vault = { debt: FPNumber.fromNatural('10') };
const debtAsset = {
  symbol: 'USDT',
  decimals: 18,
  balance: { transferable: FPNumber.fromNatural('50').toCodecString() },
};

/** Enter the amount after the dialog has cleared the previous draft on open. */
async function mountDialog(amount: string) {
  const wrapper = mount(RepayDebtDialog, {
    shallow: true,
    props: {
      visible: true,
      vault,
      debtAsset,
      prevLtv: FPNumber.fromNatural('50'),
      maxSafeDebt: FPNumber.fromNatural('15'),
      maxLtv: 150,
    },
  });
  await flushPromises();
  wrapper.vm.repayDebtValue = amount;
  return wrapper;
}

describe('RepayDebtDialog.vue', () => {
  it('blocks an unaffordable repayment fee even when creating a vault would be affordable', async () => {
    networkFees[Operation.CreateVault] = FPNumber.fromNatural('0.01').toCodecString();
    networkFees[Operation.RepayVaultDebt] = FPNumber.fromNatural('500').toCodecString();
    xor.balance.transferable = FPNumber.ONE.toCodecString();

    const { vm } = await mountDialog('1');
    expect(vm.disabled).toBe(true);
    expect(vm.errorMessage).toBe('insufficientBalanceText:XOR');
    await vm.handleRepayDebt();

    expect(showAppAlert).toHaveBeenCalledExactlyOnceWith('insufficientBalanceText:XOR', 'errorText');
    expect(kensetsu.repayVaultDebt).not.toHaveBeenCalled();
  });

  it.each(['20', '10.000000000000000001'])('alerts when %s exceeds the outstanding debt', async (amount) => {
    const { vm } = await mountDialog(amount);
    await vm.handleRepayDebt();

    expect(showAppAlert).toHaveBeenCalledExactlyOnceWith('kensetsu.error.repayMoreThanDebt', 'errorText');
    expect(kensetsu.repayVaultDebt).not.toHaveBeenCalled();
  });

  it.each(['5', '9.999999999999999999', '10'])('submits the exact repayment amount %s', async (amount) => {
    const wrapper = await mountDialog(amount);
    await wrapper.vm.handleRepayDebt();

    expect(withNotifications).toHaveBeenCalledOnce();
    expect(kensetsu.repayVaultDebt).toHaveBeenCalledExactlyOnceWith(vault, amount, debtAsset);
    expect(wrapper.emitted('confirm')).toEqual([[]]);
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
  });

  it('keeps the draft open when the wallet declines submission', async () => {
    withNotifications.mockResolvedValueOnce({ submitted: false });
    const wrapper = await mountDialog('5');
    await wrapper.vm.handleRepayDebt();

    expect(withNotifications).toHaveBeenCalledOnce();
    expect(kensetsu.repayVaultDebt).not.toHaveBeenCalled();
    expect(wrapper.vm.repayDebtValue).toBe('5');
    expect(wrapper.emitted('confirm')).toBeUndefined();
    expect(wrapper.emitted('update:visible')).toBeUndefined();
  });
});
