import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  alertMock,
  api,
  expectFeeRequired,
  expectPreciseSlider,
  installAlert,
  invalidAmounts,
  resetDialog,
  token,
  wallet,
  withNotifications,
} from './assetDialog';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import BurnDialog from '@/modules/dashboard/components/BurnDialog.vue';

/** Open the burn form with ten tokens unless a case needs a different balance or precision. */
const mountComponent = (props: Record<string, unknown> = {}) =>
  mount(BurnDialog, {
    props: { visible: true, asset: token, balance: '10000000000000000000', ...props },
    global: { plugins: [installAlert] },
  });

describe('BurnDialog.vue', () => {
  beforeEach(() => resetDialog(Operation.Burn));

  it('disables action button when value is empty', () => {
    expect(mountComponent().vm.disabled).toBe(true);
  });

  it('submits burn transaction when form is valid', async () => {
    const wrapper = mountComponent();
    wrapper.vm.value = '5';
    await wrapper.vm.handleBurn();

    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(api.assets.burn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ address: '0x01' }), '5');
    expect(wrapper.vm.isVisible).toBe(false);
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
  });

  it('keeps the burn dialog open when submission is rejected', async () => {
    withNotifications.mockImplementationOnce(async (submit) => {
      await submit();
      return { submitted: false };
    });
    const wrapper = mountComponent();
    wrapper.vm.value = '5';
    await wrapper.vm.handleBurn();

    expect(api.assets.burn).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.isVisible).toBe(true);
    expect(wrapper.emitted('update:visible')).toBeUndefined();
  });

  it('shows alert when balance is insufficient', async () => {
    const { vm } = mountComponent();
    vm.value = '100';
    await vm.handleBurn();

    expect(withNotifications).not.toHaveBeenCalled();
    expect(alertMock).toHaveBeenCalledWith('insufficient-TKN', { title: 'errorText' });
    expect(vm.isVisible).toBe(true);
  });

  it('resets value using helper', () => {
    const { vm } = mountComponent();
    vm.value = '9';
    vm.resetForm();
    expect(vm.value).toBe('');
  });

  it('blocks a missing Burn quote and permits an explicit zero', () => {
    expectFeeRequired(Operation.Burn, () => {
      const { vm } = mountComponent();
      vm.value = '1';
      return vm;
    });
  });

  it.each(invalidAmounts)('rejects inexact or invalid amounts %s', async (value) => {
    const { vm } = mountComponent();
    vm.value = value;
    expect(vm.disabled).toBe(true);
    await vm.handleBurn();
    expect(withNotifications).not.toHaveBeenCalled();
  });

  it('keeps the XOR fee available for Max, the slider and manual amounts', () => {
    wallet.accountAssetsAddressTable[XOR.address].balance.transferable = '1000000000010';
    const { vm } = mountComponent({ asset: XOR, balance: '1000000000010' });
    vm.handleMaxValue();
    expect(vm.value).toBe('0.000000000000000009');
    expect(vm.disabled).toBe(false);
    vm.value = '0.00000000000000001';
    expect(vm.disabled).toBe(true);
    vm.handlePercentChange(50);
    expect(vm.value).toBe('0.000000000000000004');
  });

  it('keeps the final base unit visible in the slider percentage', async () => {
    await expectPreciseSlider(mountComponent({ balance: '100000000000000000000000' }));
  });

  it('floors a percentage only after multiplying an indivisible balance', () => {
    const wrapper = mountComponent({ asset: { ...token, symbol: 'NFT', decimals: 0 }, balance: '7' });
    wrapper.getComponent({ name: 'TokenInputStub' }).vm.$emit('slide', '50');
    expect(wrapper.vm.value).toBe('3');
    wrapper.vm.value = '3.1';
    expect(wrapper.vm.disabled).toBe(true);
  });
});
