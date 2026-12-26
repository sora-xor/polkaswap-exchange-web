import { encodeAddress } from '@polkadot/util-crypto/address';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

import SendTokenDialog from '@/modules/dashboard/components/SendTokenDialog.vue';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

const sender = encodeAddress(new Uint8Array(32).fill(1), 69);
const recipient = encodeAddress(new Uint8Array(32).fill(2), 69);

const walletMocks = vi.hoisted(() => ({
  transferMock: vi.fn(),
  address: '',
  connection: { api: {} },
  validateAddressMock: vi.fn((value: string) => !!value),
}));

const storeState = reactive({
  address: sender,
  source: 'wallet',
  isLoggedIn: true,
  nodeIsConnected: true,
  soraNetwork: 'Test',
  networkFees: { [Operation.XorlessTransfer]: '1' } as Record<string, string>,
  accountAssetsAddressTable: { [XOR.address]: { balance: { transferable: '10' } } },
});

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => storeState }));

const transactionMocks = vi.hoisted(() => ({
  loading: { value: false },
  withNotifications: vi.fn(
    async (handler: () => unknown | Promise<unknown>): Promise<{ submitted: boolean; error?: unknown }> => {
      await handler();
      return { submitted: true };
    }
  ),
}));

const tokenInputFocusMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    get address() {
      return walletMocks.address;
    },
    connection: walletMocks.connection,
    assets: {
      transfer: walletMocks.transferMock,
    },
    validateAddress: walletMocks.validateAddressMock,
  },
}));

vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', () => ({
  default: {
    name: 'DialogBaseStub',
    props: {
      visible: {
        type: Boolean,
        default: false,
      },
      title: {
        type: String,
        default: '',
      },
      tooltip: {
        type: String,
        default: '',
      },
    },
    emits: ['update:visible', 'after-open'],
    setup:
      (_props, { slots }) =>
      () =>
        slots.default?.(),
  },
}));

vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', () => ({
  default: {
    name: 'InfoLineStub',
    setup: () => () => null,
  },
}));

vi.mock('@/lib/soraneo-wallet/src/components/AddressBook/Input.vue', () => ({
  default: {
    name: 'AddressBookInputStub',
    props: {
      modelValue: {
        type: String,
        default: '',
      },
    },
    emits: ['update:modelValue'],
    setup: () => () => null,
  },
}));

vi.mock('@/components/shared/Input/TokenInput.vue', () => ({
  default: {
    name: 'TokenInputStub',
    props: {
      sliderValue: Number,
      disabled: Boolean,
      modelValue: {
        type: String,
        default: '',
      },
    },
    emits: ['update:modelValue', 'max', 'slide'],
    setup: (_props: unknown, { expose }: { expose: (exposed: { focus: ReturnType<typeof vi.fn> }) => void }) => {
      expose({ focus: tokenInputFocusMock });
      return () => null;
    },
  },
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({
    get nodeIsConnected() {
      return storeState.nodeIsConnected;
    },
    get networkFees() {
      return storeState.networkFees;
    },
  }),
}));

vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({
    get xor() {
      return storeState.accountAssetsAddressTable[XOR.address];
    },
  }),
}));

vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({
    loading: transactionMocks.loading,
    withNotifications: transactionMocks.withNotifications,
  }),
  __mocks: transactionMocks,
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) => {
      if (key === 'insufficientBalanceText') {
        return `insufficient-${params?.tokenSymbol ?? ''}`;
      }
      return key;
    },
  }),
}));

vi.mock('@/composables/useFormattedAmount', async () => {
  const { FPNumber } = await import('@/lib/substrate/math');
  return {
    useFormattedAmount: () => ({
      getFPNumber: (value: string, decimals: number) => FPNumber.fromNatural(value, decimals),
      getFPNumberFromCodec: (value: string) => FPNumber.fromCodecValue(value),
      formatCodecNumber: (value: string) => value,
      getFiatAmountByCodecString: (value: string) => value,
    }),
  };
});

let transferMock: ReturnType<typeof vi.fn>;
let validateAddressMock: ReturnType<typeof vi.fn>;
let transactionState: typeof transactionMocks;

interface SendForm {
  address: string;
  value: string;
  comment: string;
  disabled: boolean;
  isInsufficientBalance: boolean;
  handleMaxValue(): void;
  handlePercentChange(percent: string | number): void;
  handleSend(): Promise<void>;
}

const mountComponent = (props: Record<string, unknown> = {}) =>
  mount(SendTokenDialog, {
    props: {
      visible: true,
      balance: '10000000000000000000',
      editableFiat: false,
      asset: {
        address: '0x01',
        symbol: 'TKN',
        decimals: 18,
      },
      ...props,
    },
    global: {
      stubs: {
        's-button': {
          props: {
            disabled: { type: Boolean, default: false },
          },
          emits: ['click'],
          template: '<button class="action-button" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
        },
        's-input': {
          props: {
            modelValue: {
              type: String,
              default: '',
            },
            disabled: {
              type: [Boolean, Object],
              default: false,
            },
          },
          emits: ['update:modelValue'],
          template:
            '<textarea class="comment-input" :disabled="disabled" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)"></textarea>',
        },
        's-tooltip': { template: '<span><slot /></span>' },
        's-icon': { template: '<i />' },
      },
    },
  });

beforeEach(() => {
  transferMock = walletMocks.transferMock;
  validateAddressMock = walletMocks.validateAddressMock;
  storeState.address = walletMocks.address = sender;
  storeState.soraNetwork = 'Test';
  storeState.isLoggedIn = true;
  storeState.nodeIsConnected = true;
  storeState.source = 'wallet';
  transactionState = transactionMocks;

  transferMock.mockClear();
  validateAddressMock.mockClear();
  transactionState.withNotifications.mockClear();
  transactionState.withNotifications.mockImplementation(async (handler: () => unknown | Promise<unknown>) => {
    await handler();
    return { submitted: true };
  });
  transactionState.loading.value = false;
  storeState.networkFees.XorlessTransfer = '1';
  storeState.accountAssetsAddressTable[XOR.address].balance.transferable = '10';
  tokenInputFocusMock.mockClear();
});

describe('SendTokenDialog.vue', () => {
  it.each(['0.0000001', '1.0000001', '1e-3', '340282366920938463463374607431768.211456'])(
    'rejects an unencodable six-decimal amount %s before wallet preparation',
    async (value) => {
      const vm = mountComponent({ asset: { address: 'token', symbol: 'TKN', decimals: 6 } }).vm as unknown as SendForm;
      vm.address = recipient;
      vm.value = value;
      await vm.handleSend();
      expect(vm.disabled).toBe(true);
      expect(transactionState.withNotifications).not.toHaveBeenCalled();
    }
  );

  it.each(['', '0x01', encodeAddress(sender, 42)])('rejects empty, invalid or self destination %s', async (address) => {
    const vm = mountComponent().vm as unknown as SendForm;
    vm.address = address;
    vm.value = '1';
    await vm.handleSend();
    expect(transactionState.withNotifications).not.toHaveBeenCalled();
    expect(transferMock).not.toHaveBeenCalled();
  });

  it.each(['invalid!', 'test\nmessage', 'x'.repeat(129)])('rejects pasted invalid comments', async (comment) => {
    const wrapper = mountComponent();
    const vm = wrapper.vm as unknown as SendForm;
    vm.address = recipient;
    vm.value = '1';
    await wrapper.get('textarea').setValue(comment);
    expect(wrapper.get('textarea').attributes('aria-invalid')).toBe('true');
    await vm.handleSend();
    expect(vm.disabled).toBe(true);
    expect(transactionState.withNotifications).not.toHaveBeenCalled();
  });

  it('preserves literal hex-looking comments with an explicit zero fee', async () => {
    storeState.networkFees[Operation.XorlessTransfer] = '0';
    const vm = mountComponent().vm as unknown as SendForm;
    vm.address = recipient;
    vm.value = '1';
    vm.comment = ' 0x1234 ';
    await vm.handleSend();
    expect(transferMock).toHaveBeenCalledWith(expect.anything(), recipient, '1', { feeType: 'xor', comment: '0x1234' });
  });

  it('rejects a mismatched signer before opening the wallet', async () => {
    const vm = mountComponent().vm as unknown as SendForm;
    vm.address = recipient;
    vm.value = '1';
    walletMocks.address = recipient;
    await vm.handleSend();
    expect(transactionState.withNotifications).not.toHaveBeenCalled();
    expect(transferMock).not.toHaveBeenCalled();
  });

  it('resets the draft if the network changes while the dialog is open', async () => {
    const wrapper = mountComponent();
    const vm = wrapper.vm as unknown as SendForm;
    vm.address = recipient;
    vm.value = '1';
    vm.comment = 'original';
    storeState.soraNetwork = 'other';
    await wrapper.vm.$nextTick();
    expect(vm.address).toBe('');
    expect(vm.value).toBe('');
    expect(vm.comment).toBe('');
    expect(vm.disabled).toBe(true);
  });

  it('keeps a transfer within the latest XOR balance when the parent balance lags', async () => {
    storeState.accountAssetsAddressTable[XOR.address].balance.transferable = '1000000000010';
    const vm = mountComponent({ asset: XOR }).vm as unknown as SendForm;
    vm.address = recipient;
    vm.handleMaxValue();
    expect(vm.value).toBe('0.000000000000000009');
    vm.value = '0.00000000000000001';
    await vm.handleSend();
    expect(transactionState.withNotifications).not.toHaveBeenCalled();
  });

  it.each(['fee', 'fee balance', 'token balance', 'node', 'wallet', 'network', 'asset'])(
    'does not request approval for unavailable %s',
    async (missing) => {
      if (missing === 'fee') delete storeState.networkFees[Operation.XorlessTransfer];
      if (missing === 'fee balance') storeState.accountAssetsAddressTable[XOR.address].balance.transferable = 'invalid';
      if (missing === 'node') storeState.nodeIsConnected = false;
      if (missing === 'wallet') storeState.isLoggedIn = false;
      if (missing === 'network') storeState.soraNetwork = '';
      const wrapper = mountComponent({
        ...(missing === 'asset' ? { asset: {} } : {}),
        ...(missing === 'token balance' ? { balance: null } : {}),
      });
      const vm = wrapper.vm as unknown as SendForm;
      vm.address = recipient;
      vm.value = '1';
      await vm.handleSend();
      expect(vm.disabled).toBe(true);
      expect(transactionState.withNotifications).not.toHaveBeenCalled();
    }
  );

  it('accepts native string slider events and floors indivisible amounts after multiplication', async () => {
    const wrapper = mountComponent({ asset: { address: 'token', symbol: 'TKN', decimals: 0 }, balance: '7' });
    const vm = wrapper.vm as unknown as SendForm;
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
    const wrapper = mountComponent({ balance: '100000000000000000000000' });
    const slider = wrapper.getComponent({ name: 'TokenInputStub' });
    slider.vm.$emit('slide', '29');
    await wrapper.vm.$nextTick();
    expect(slider.props('modelValue')).toBe('29000');
    slider.vm.$emit('update:modelValue', '99999.999999999999999999');
    await wrapper.vm.$nextTick();
    expect(slider.props('sliderValue')).toBe(99);
    slider.vm.$emit('max');
    await wrapper.vm.$nextTick();
    expect(slider.props('sliderValue')).toBe(100);
  });

  it.each([
    'account',
    'signer',
    'network',
    'node',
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
    const wrapper = mountComponent();
    const vm = wrapper.vm as unknown as SendForm;
    vm.address = recipient;
    vm.value = '1';
    vm.comment = 'approved';
    transactionState.withNotifications.mockImplementationOnce(async (send) => {
      if (field === 'account') storeState.address = recipient;
      if (field === 'signer') walletMocks.address = recipient;
      if (field === 'network') storeState.soraNetwork = 'other';
      if (field === 'node') storeState.nodeIsConnected = false;
      if (field === 'source') storeState.source = 'other';
      if (field === 'fee') storeState.networkFees[Operation.XorlessTransfer] = '2';
      if (field === 'balance') await wrapper.setProps({ balance: '1' });
      if (field === 'asset') await wrapper.setProps({ asset: { address: 'other', symbol: 'OTHER', decimals: 18 } });
      if (field === 'recipient') vm.address = encodeAddress(new Uint8Array(32).fill(3), 69);
      if (field === 'amount') vm.value = '2';
      if (field === 'comment') vm.comment = 'other';
      if (field === 'close') await wrapper.setProps({ visible: false });
      if (field === 'unmount') wrapper.unmount();
      try {
        await send();
        return { submitted: true };
      } catch (error) {
        expect(error).toMatchObject({ key: 'ux.swap.status.reviewChanged' });
        return { submitted: false };
      }
    });
    await vm.handleSend();
    expect(transactionState.withNotifications).toHaveBeenCalledTimes(1);
    expect(transferMock).not.toHaveBeenCalled();
  });

  it('allows just one in-flight attempt and never closes a replacement form on late completion', async () => {
    const wrapper = mountComponent();
    const vm = wrapper.vm as unknown as SendForm;
    vm.address = recipient;
    vm.value = '1';
    const first = vm.handleSend();
    const second = vm.handleSend();
    vm.value = '2';
    await Promise.all([first, second]);
    expect(transactionState.withNotifications).toHaveBeenCalledTimes(1);
    expect(transferMock).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted()['update:visible']).toBeUndefined();
    expect(vm.disabled).toBe(false);
  });

  it('disables action button when requirements are not met', () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;
    expect(exposed.disabled.value).toBe(true);
  });

  it('submits transfer when form is valid', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    exposed.value.value = '5';
    exposed.address.value = recipient;
    exposed.comment.value = 'note';

    await exposed.handleSend();

    expect(transactionState.withNotifications).toHaveBeenCalledTimes(1);
    expect(transferMock).toHaveBeenCalledWith(
      expect.objectContaining({ address: '0x01', symbol: 'TKN' }),
      recipient,
      '5',
      { feeType: 'xor', comment: 'note' }
    );
    expect(exposed.isVisible.value).toBe(false);
    expect(wrapper.emitted()['update:visible']).toBeTruthy();
  });

  it('rejects negative amounts before unsigned-chain encoding', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    exposed.value.value = '-1';
    exposed.address.value = recipient;

    expect(exposed.invalidValue.value).toBe(true);
    expect(exposed.disabled.value).toBe(true);

    await exposed.handleSend();

    expect(transactionState.withNotifications).not.toHaveBeenCalled();
    expect(transferMock).not.toHaveBeenCalled();
  });

  it('keeps the form open when the transaction is rejected', async () => {
    transactionState.withNotifications.mockResolvedValueOnce({ submitted: false, error: new Error('rejected') });
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    exposed.value.value = '5';
    exposed.address.value = recipient;

    await exposed.handleSend();

    expect(exposed.isVisible.value).toBe(true);
  });

  it('shows alert when balance is insufficient', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;
    const alertMock = vi.fn();
    const proxy = (wrapper.vm as any).$?.proxy as { $alert?: ReturnType<typeof vi.fn> };
    proxy.$alert = alertMock;

    exposed.value.value = '100';
    exposed.address.value = recipient;

    await exposed.handleSend();

    expect(transactionState.withNotifications).not.toHaveBeenCalled();
    expect(alertMock).toHaveBeenCalledWith('insufficient-TKN', { title: 'errorText' });
    expect(exposed.isVisible.value).toBe(true);
  });

  it('keeps the XOR fee and margin available for manual, MAX and slider values', () => {
    storeState.networkFees[Operation.XorlessTransfer] = '1000000000000000000';
    storeState.accountAssetsAddressTable[XOR.address].balance.transferable = '10000000000000000000';
    const vm = mountComponent({ asset: XOR }).vm as unknown as SendForm;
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
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;
    const preventDefault = vi.fn();

    exposed.handleCommentInput({ key: 'a', preventDefault } as unknown as KeyboardEvent);
    expect(preventDefault).not.toHaveBeenCalled();

    exposed.handleCommentInput({ key: '!', preventDefault } as unknown as KeyboardEvent);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it('reset helper clears state', () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    exposed.value.value = '10';
    exposed.address.value = recipient;
    exposed.comment.value = 'note';

    exposed.resetForm();

    expect(exposed.value.value).toBe('');
    expect(exposed.address.value).toBe('');
    expect(exposed.comment.value).toBe('');
  });

  it('refocuses the amount input after the modal opens without clearing typed value', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    await wrapper.vm.$nextTick();
    await wrapper.vm.$nextTick();
    exposed.value.value = '1';
    tokenInputFocusMock.mockClear();

    wrapper.getComponent({ name: 'DialogBaseStub' }).vm.$emit('after-open');
    await wrapper.vm.$nextTick();
    await wrapper.vm.$nextTick();

    expect(exposed.value.value).toBe('1');
    expect(tokenInputFocusMock).toHaveBeenCalledTimes(1);
  });
});
