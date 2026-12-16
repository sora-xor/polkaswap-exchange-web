import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import MintDialog from '@/modules/dashboard/components/MintDialog.vue';

const walletMocks = vi.hoisted(() => ({
  mintMock: vi.fn(),
  validateAddressMock: vi.fn((value: string) => value === 'valid-address'),
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    address: 'alice',
    soraNetwork: 'test',
    get networkFees() {
      return storeStateMocks.networkFees;
    },
    get accountAssetsAddressTable() {
      return { [XOR.address]: storeStateMocks.accountXor };
    },
  }),
}));

const storeStateMocks = vi.hoisted(() => ({
  networkFees: { Mint: '1' },
  accountXor: { balance: { transferable: '10' } },
}));

const transactionMocks = vi.hoisted(() => ({
  loading: { value: false },
  withNotifications: vi.fn(async (handler: () => unknown | Promise<unknown>) => {
    await handler();
    return { submitted: true };
  }),
}));

const formattedAmountMocks = vi.hoisted(() => ({
  formatCodecNumber: vi.fn((value: string) => 'formatted-' + value),
  getFiatAmountByCodecString: vi.fn((value: string) => 'fiat-' + value),
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    address: 'alice',
    assets: {
      mint: walletMocks.mintMock,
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
    emits: ['update:visible'],
    setup:
      (_props, { slots }) =>
      () =>
        slots.default?.(),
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

vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', () => ({
  default: {
    name: 'InfoLineStub',
    setup: () => () => null,
  },
}));

vi.mock('@/components/shared/Input/TokenInput.vue', () => ({
  default: {
    name: 'TokenInputStub',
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

vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => formattedAmountMocks,
  __mocks: formattedAmountMocks,
}));

let mintMock: ReturnType<typeof vi.fn>;
let validateAddressMock: ReturnType<typeof vi.fn>;
let storeState: { networkFees: Record<string, string>; accountXor: { balance: { transferable: string } } | null };
let transactionState: { loading: { value: boolean }; withNotifications: ReturnType<typeof vi.fn> };

const mountComponent = (props: Record<string, unknown> = {}) =>
  mount(MintDialog, {
    props: {
      visible: true,
      editableFiat: false,
      asset: {
        symbol: 'TKN',
        address: '0x01',
        decimals: 18,
      },
      ...props,
    },
    global: {
      stubs: {
        's-tooltip': { template: '<span><slot /></span>' },
        's-icon': { template: '<i />' },
        's-button': {
          props: {
            disabled: {
              type: Boolean,
              default: false,
            },
          },
          emits: ['click'],
          template: '<button class="action-button" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
        },
      },
    },
  });

beforeEach(() => {
  mintMock = walletMocks.mintMock;
  validateAddressMock = walletMocks.validateAddressMock;
  storeState = storeStateMocks;
  transactionState = transactionMocks;

  mintMock.mockClear();
  validateAddressMock.mockClear();
  transactionState.withNotifications.mockClear();
  transactionState.withNotifications.mockImplementation(async (handler: () => unknown | Promise<unknown>) => {
    await handler();
    return { submitted: true };
  });
  transactionState.loading.value = false;
  storeState.networkFees.Mint = '1';
  storeState.accountXor = { balance: { transferable: '10' } };
});

describe('MintDialog.vue', () => {
  it('disables action button when inputs are empty', () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;
    expect(exposed.disabled.value).toBe(true);
  });

  it('submits mint transaction when form is valid', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;
    exposed.value.value = '5';
    exposed.address.value = 'valid-address';
    await wrapper.vm.$nextTick();

    expect(exposed.disabled.value).toBe(false);

    await exposed.handleMint();

    expect(transactionState.withNotifications).toHaveBeenCalledTimes(1);
    expect(mintMock).toHaveBeenCalledWith(
      expect.objectContaining({ address: '0x01', symbol: 'TKN' }),
      '5',
      'valid-address'
    );
    expect(exposed.isVisible.value).toBe(false);
    expect(wrapper.emitted()['update:visible']).toBeTruthy();
  });

  it('keeps the mint form open when wallet submission is rejected', async () => {
    transactionState.withNotifications.mockResolvedValueOnce({ submitted: false, error: new Error('rejected') });
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;
    exposed.value.value = '5';
    exposed.address.value = 'valid-address';

    await exposed.handleMint();

    expect(mintMock).not.toHaveBeenCalled();
    expect(exposed.isVisible.value).toBe(true);
    expect(exposed.value.value).toBe('5');
    expect(exposed.address.value).toBe('valid-address');
    expect(wrapper.emitted()['update:visible']).toBeUndefined();
  });

  it('clears form values via reset helper', () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;
    exposed.value.value = '10';
    exposed.address.value = 'valid-address';

    exposed.resetForm();

    expect(exposed.value.value).toBe('');
    expect(exposed.address.value).toBe('');
  });
  it('blocks a missing Mint quote and permits an explicit zero', () => {
    delete storeState.networkFees.Mint;
    const mountValid = () => {
      const vm = mountComponent().vm as unknown as { value: string; address: string; disabled: boolean };
      vm.address = 'valid-address';
      vm.value = '1';
      return vm;
    };
    expect(mountValid().disabled).toBe(true);
    storeStateMocks.networkFees.Mint = '0';
    expect(mountValid().disabled).toBe(false);
  });

  it.each(['-1', '0', '1e3', '1.0000000000000000001', '340282366920938463464'])(
    'rejects inexact or invalid amounts %s',
    async (value) => {
      const vm = mountComponent().vm as unknown as {
        value: string;
        address: string;
        disabled: boolean;
        handleMint(): Promise<void>;
      };
      vm.address = 'valid-address';
      vm.value = value;
      expect(vm.disabled).toBe(true);
      await vm.handleMint();
      expect(transactionMocks.withNotifications).not.toHaveBeenCalled();
    }
  );
  it('does not submit a changed amount after the wallet unlocks', async () => {
    const vm = mountComponent().vm as unknown as { value: string; address: string; handleMint(): Promise<void> };
    vm.address = 'valid-address';
    vm.value = '1';
    transactionMocks.withNotifications.mockImplementationOnce(async (handler) => {
      vm.value = '2';
      await expect(handler()).rejects.toBeInstanceOf(Error);
      return { submitted: false };
    });
    await vm.handleMint();
    expect(mintMock).not.toHaveBeenCalled();
  });
  it('preserves every digit and accepts only one pending mint', async () => {
    const vm = mountComponent().vm as unknown as { value: string; address: string; handleMint(): Promise<void> };
    vm.address = 'valid-address';
    vm.value = '9007199254740993.000000000000000001';
    await Promise.all([vm.handleMint(), vm.handleMint()]);
    expect(mintMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ address: '0x01' }),
      vm.value,
      'valid-address'
    );
  });
});
