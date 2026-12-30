import { encodeAddress } from '@polkadot/util-crypto/address';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  alertMock,
  api,
  expectPreciseSlider,
  focus,
  installAlert,
  resetDialog,
  token,
  wallet,
  withNotifications,
} from './assetDialog';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import SendTokenDialog from '@/modules/dashboard/components/SendTokenDialog.vue';

const sender = encodeAddress(new Uint8Array(32).fill(1), 69);
const recipient = encodeAddress(new Uint8Array(32).fill(2), 69);

/** Render a native textarea so pasted comments and validation attributes reach the DOM. */
const mountComponent = (props: Record<string, unknown> = {}) =>
  mount(SendTokenDialog, {
    props: { visible: true, asset: token, balance: '10000000000000000000', ...props },
    global: {
      plugins: [installAlert],
      stubs: {
        's-input': {
          props: ['modelValue', 'disabled'],
          emits: ['update:modelValue'],
          template: `<textarea :disabled="disabled" :value="modelValue" @input="$emit('update:modelValue', $event.target.value)"></textarea>`,
        },
      },
    },
  });

/** Start with a valid transfer before varying a field or changing the wallet's review context. */
function mountTransfer(value = '1', props: Record<string, unknown> = {}) {
  const wrapper = mountComponent(props);
  wrapper.vm.address = recipient;
  wrapper.vm.value = value;
  return wrapper;
}

describe('SendTokenDialog.vue', () => {
  beforeEach(() => resetDialog(Operation.XorlessTransfer, sender));

  it.each(['0.0000001', '1.0000001', '1e-3', '340282366920938463463374607431768.211456'])(
    'rejects an unencodable six-decimal amount %s before wallet preparation',
    async (value) => {
      const { vm } = mountTransfer(value, { asset: { ...token, address: 'token', decimals: 6 } });
      await vm.handleSend();
      expect(vm.disabled).toBe(true);
      expect(withNotifications).not.toHaveBeenCalled();
    }
  );

  it.each(['', '0x01', encodeAddress(sender, 42)])('rejects empty, invalid or self destination %s', async (address) => {
    const { vm } = mountComponent();
    vm.address = address;
    vm.value = '1';
    await vm.handleSend();
    expect(withNotifications).not.toHaveBeenCalled();
    expect(api.assets.transfer).not.toHaveBeenCalled();
  });

  it.each(['invalid!', 'test\nmessage', 'x'.repeat(129)])('rejects pasted invalid comments', async (comment) => {
    const wrapper = mountTransfer();
    const { vm } = wrapper;
    await wrapper.get('textarea').setValue(comment);
    expect(wrapper.get('textarea').attributes('aria-invalid')).toBe('true');
    await vm.handleSend();
    expect(vm.disabled).toBe(true);
    expect(withNotifications).not.toHaveBeenCalled();
  });

  it('preserves literal hex-looking comments with an explicit zero fee', async () => {
    wallet.networkFees[Operation.XorlessTransfer] = '0';
    const { vm } = mountTransfer();
    vm.comment = ' 0x1234 ';
    await vm.handleSend();
    expect(api.assets.transfer).toHaveBeenCalledWith(expect.anything(), recipient, '1', {
      feeType: 'xor',
      comment: '0x1234',
    });
  });

  it('rejects a mismatched signer before opening the wallet', async () => {
    const { vm } = mountTransfer();
    api.address = recipient;
    await vm.handleSend();
    expect(withNotifications).not.toHaveBeenCalled();
    expect(api.assets.transfer).not.toHaveBeenCalled();
  });

  it('resets the draft if the network changes while the dialog is open', async () => {
    const wrapper = mountTransfer();
    const { vm } = wrapper;
    vm.comment = 'original';
    wallet.soraNetwork = 'other';
    await wrapper.vm.$nextTick();
    expect(vm.address).toBe('');
    expect(vm.value).toBe('');
    expect(vm.comment).toBe('');
    expect(vm.disabled).toBe(true);
  });

  it('keeps a transfer within the latest XOR balance when the parent balance lags', async () => {
    wallet.accountAssetsAddressTable[XOR.address].balance.transferable = '1000000000010';
    const { vm } = mountComponent({ asset: XOR });
    vm.address = recipient;
    vm.handleMaxValue();
    expect(vm.value).toBe('0.000000000000000009');
    vm.value = '0.00000000000000001';
    await vm.handleSend();
    expect(withNotifications).not.toHaveBeenCalled();
  });

  it.each(['fee', 'fee balance', 'token balance', 'node', 'wallet', 'network', 'asset'])(
    'does not request approval for unavailable %s',
    async (missing) => {
      if (missing === 'fee') delete wallet.networkFees[Operation.XorlessTransfer];
      if (missing === 'fee balance') wallet.accountAssetsAddressTable[XOR.address].balance.transferable = 'invalid';
      if (missing === 'node') wallet.nodeIsConnected = false;
      if (missing === 'wallet') wallet.isLoggedIn = false;
      if (missing === 'network') wallet.soraNetwork = '';
      const { vm } = mountTransfer('1', {
        ...(missing === 'asset' ? { asset: {} } : {}),
        ...(missing === 'token balance' ? { balance: null } : {}),
      });
      await vm.handleSend();
      expect(vm.disabled).toBe(true);
      expect(withNotifications).not.toHaveBeenCalled();
    }
  );

  it('accepts native string slider events and floors indivisible amounts after multiplication', async () => {
    const wrapper = mountComponent({ asset: { address: 'token', symbol: 'TKN', decimals: 0 }, balance: '7' });
    const { vm } = wrapper;
    const slider = wrapper.getComponent({ name: 'TokenInputStub' });
    slider.vm.$emit('slide', '50');
    expect(vm.value).toBe('3');
    await wrapper.vm.$nextTick();
    expect(slider.props('sliderValue')).toBe(42);
    slider.vm.$emit('slide', '101');
    expect(vm.value).toBe('3');
    vm.address = recipient;
    vm.value = '3.1';
    expect(vm.disabled).toBe(true);
  });

  it('keeps the last unit visible and avoids binary rounding on large slider amounts', async () => {
    await expectPreciseSlider(mountComponent({ balance: '100000000000000000000000' }));
  });

  it.each([
    'account',
    'signer',
    'network',
    'node',
    'chain',
    'source',
    'fee',
    'balance',
    'asset',
    'recipient',
    'amount',
    'comment',
    'close',
    'unmount',
  ])('cancels a pending transfer after a change to %s', async (field) => {
    const wrapper = mountTransfer();
    const { vm } = wrapper;
    vm.comment = 'approved';
    withNotifications.mockImplementationOnce(async (send) => {
      if (field === 'account') wallet.address = recipient;
      if (field === 'signer') api.address = recipient;
      if (field === 'network') wallet.soraNetwork = 'other';
      if (field === 'node') wallet.nodeIsConnected = false;
      if (field === 'chain') api.connection.api = {};
      if (field === 'source') wallet.source = 'other';
      if (field === 'fee') wallet.networkFees[Operation.XorlessTransfer] = '2';
      if (field === 'balance') await wrapper.setProps({ balance: '1' });
      if (field === 'asset') await wrapper.setProps({ asset: { ...token, address: 'other', symbol: 'OTHER' } });
      if (field === 'recipient') vm.address = encodeAddress(new Uint8Array(32).fill(3), 69);
      if (field === 'amount') vm.value = '2';
      if (field === 'comment') vm.comment = 'other';
      if (field === 'close') await wrapper.setProps({ visible: false });
      if (field === 'unmount') wrapper.unmount();
      await expect(send()).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
      return { submitted: false };
    });
    await vm.handleSend();
    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(api.assets.transfer).not.toHaveBeenCalled();
  });

  it('allows just one in-flight attempt and never closes a replacement form on late completion', async () => {
    const wrapper = mountTransfer();
    const { vm } = wrapper;
    const first = vm.handleSend();
    const second = vm.handleSend();
    vm.value = '2';
    await Promise.all([first, second]);
    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(api.assets.transfer).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('update:visible')).toBeUndefined();
    expect(vm.disabled).toBe(false);
  });

  it('disables action button when requirements are not met', () => {
    expect(mountComponent().vm.disabled).toBe(true);
  });

  it('submits transfer when form is valid', async () => {
    const wrapper = mountTransfer('5');
    wrapper.vm.comment = 'note';
    await wrapper.vm.handleSend();

    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(api.assets.transfer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ address: '0x01', symbol: 'TKN' }),
      recipient,
      '5',
      { feeType: 'xor', comment: 'note' }
    );
    expect(wrapper.vm.isVisible).toBe(false);
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
  });

  it('rejects negative amounts before unsigned-chain encoding', async () => {
    const { vm } = mountTransfer('-1');
    expect(vm.invalidValue).toBe(true);
    expect(vm.disabled).toBe(true);
    await vm.handleSend();

    expect(withNotifications).not.toHaveBeenCalled();
    expect(api.assets.transfer).not.toHaveBeenCalled();
  });

  it('keeps the form open when the transaction is rejected', async () => {
    withNotifications.mockResolvedValueOnce({ submitted: false, error: new Error('rejected') });
    const wrapper = mountTransfer('5');
    await wrapper.vm.handleSend();

    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.isVisible).toBe(true);
    expect(wrapper.emitted('update:visible')).toBeUndefined();
    expect(api.assets.transfer).not.toHaveBeenCalled();
  });

  it('shows alert when balance is insufficient', async () => {
    const { vm } = mountTransfer('100');
    await vm.handleSend();

    expect(withNotifications).not.toHaveBeenCalled();
    expect(alertMock).toHaveBeenCalledWith('insufficient-TKN', { title: 'errorText' });
    expect(vm.isVisible).toBe(true);
  });

  it('keeps the XOR fee and margin available for manual, MAX and slider values', () => {
    wallet.networkFees[Operation.XorlessTransfer] = '1000000000000000000';
    wallet.accountAssetsAddressTable[XOR.address].balance.transferable = '10000000000000000000';
    const { vm } = mountComponent({ asset: XOR });
    vm.address = recipient;
    vm.handleMaxValue();
    expect(vm.value).toBe('8.999999');
    expect(vm.disabled).toBe(false);
    vm.value = '9';
    expect(vm.isInsufficientBalance).toBe(true);
    expect(vm.disabled).toBe(true);
    vm.handlePercentChange('100');
    expect(vm.value).toBe('8.999999');
  });

  it('rejects invalid comment characters', () => {
    const input = mountComponent().get('textarea');
    const allowed = new KeyboardEvent('keypress', { key: 'a', cancelable: true });
    const invalid = new KeyboardEvent('keypress', { key: '!', cancelable: true });
    expect(input.element.dispatchEvent(allowed)).toBe(true);
    expect(input.element.dispatchEvent(invalid)).toBe(false);
  });

  it('reset helper clears state', () => {
    const { vm } = mountTransfer('10');
    vm.comment = 'note';
    vm.resetForm();

    expect(vm.value).toBe('');
    expect(vm.address).toBe('');
    expect(vm.comment).toBe('');
  });

  it('refocuses the amount input after the modal opens without clearing typed value', async () => {
    const wrapper = mountComponent();
    await wrapper.vm.$nextTick();
    await wrapper.vm.$nextTick();
    wrapper.vm.value = '1';
    focus.mockClear();

    wrapper.getComponent({ name: 'DialogBaseStub' }).vm.$emit('after-open');
    await wrapper.vm.$nextTick();
    await wrapper.vm.$nextTick();

    expect(wrapper.vm.value).toBe('1');
    expect(focus).toHaveBeenCalledTimes(1);
  });
});
