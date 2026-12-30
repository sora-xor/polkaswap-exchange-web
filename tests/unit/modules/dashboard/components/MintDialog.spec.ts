import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it } from 'vitest';

import { api, expectFeeRequired, invalidAmounts, resetDialog, token, withNotifications } from './assetDialog';
import { Operation } from '@/lib/substrate/sdk';
import MintDialog from '@/modules/dashboard/components/MintDialog.vue';

const recipient = 'valid-address';

/** Open the mint form and optionally enter a draft for the valid recipient. */
function mountComponent(value?: string) {
  const wrapper = mount(MintDialog, { props: { visible: true, asset: token } });
  if (value !== undefined) {
    wrapper.vm.address = recipient;
    wrapper.vm.value = value;
  }
  return wrapper;
}

describe('MintDialog.vue', () => {
  beforeEach(() => {
    resetDialog(Operation.Mint);
    api.validateAddress.mockImplementation((value) => value === recipient);
  });

  it('disables action button when inputs are empty', () => {
    expect(mountComponent().vm.disabled).toBe(true);
  });

  it('submits mint transaction when form is valid', async () => {
    const wrapper = mountComponent('5');
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.disabled).toBe(false);
    await wrapper.vm.handleMint();

    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(api.assets.mint).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ address: '0x01', symbol: 'TKN' }),
      '5',
      recipient
    );
    expect(wrapper.vm.isVisible).toBe(false);
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
  });

  it('keeps the mint form open when wallet submission is rejected', async () => {
    withNotifications.mockResolvedValueOnce({ submitted: false, error: new Error('rejected') });
    const wrapper = mountComponent('5');
    await wrapper.vm.handleMint();

    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(api.assets.mint).not.toHaveBeenCalled();
    expect(wrapper.vm.isVisible).toBe(true);
    expect(wrapper.vm.value).toBe('5');
    expect(wrapper.vm.address).toBe(recipient);
    expect(wrapper.emitted('update:visible')).toBeUndefined();
  });

  it('clears form values via reset helper', () => {
    const { vm } = mountComponent('10');
    vm.resetForm();
    expect(vm.value).toBe('');
    expect(vm.address).toBe('');
  });

  it('blocks a missing Mint quote and permits an explicit zero', () => {
    expectFeeRequired(Operation.Mint, () => mountComponent('1').vm);
  });

  it.each(invalidAmounts)('rejects inexact or invalid amounts %s', async (value) => {
    const { vm } = mountComponent(value);
    expect(vm.disabled).toBe(true);
    await vm.handleMint();
    expect(withNotifications).not.toHaveBeenCalled();
  });

  it('does not submit a changed amount after the wallet unlocks', async () => {
    const { vm } = mountComponent('1');
    withNotifications.mockImplementationOnce(async (submit) => {
      vm.value = '2';
      await expect(submit()).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
      return { submitted: false };
    });
    await vm.handleMint();
    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(api.assets.mint).not.toHaveBeenCalled();
  });

  it('preserves every digit and accepts only one pending mint', async () => {
    const { vm } = mountComponent('9007199254740993.000000000000000001');
    await Promise.all([vm.handleMint(), vm.handleMint()]);
    expect(api.assets.mint).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ address: '0x01' }),
      vm.value,
      recipient
    );
  });
});
