import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import BurnDialog from '@/modules/dashboard/components/BurnDialog.vue';
import { Operation } from '@/lib/substrate/sdk';

const walletMocks = vi.hoisted(() => ({
  burnMock: vi.fn(),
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
  networkFees: {
    Burn: '1',
  } as Record<string, string>,
  accountXor: { balance: { transferable: '10' } } as { balance: { transferable: string } } | null,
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

const isMaxButtonAvailableMock = vi.hoisted(() => vi.fn(() => true));

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock({
    components: {
      DialogBase: {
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
      InfoLine: {
        name: 'InfoLineStub',
        setup: () => () => null,
      },
    },
  });
});

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: { address: 'alice', assets: { burn: walletMocks.burnMock } },
}));

vi.mock('@/components/shared/Input/TokenInput.vue', () => ({
  default: {
    name: 'TokenInputStub',
    props: {
      sliderValue: Number,
      modelValue: {
        type: String,
        default: '',
      },
    },
    emits: ['update:modelValue', 'max', 'slide'],
    setup: () => () => null,
  },
}));

vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({
    get xor() {
      return storeStateMocks.accountXor;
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

vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => formattedAmountMocks,
  __mocks: formattedAmountMocks,
}));

vi.mock('@/utils', async (importOriginal) => ({
  getMaxBalance: (await importOriginal<typeof import('@/utils')>()).getMaxBalance,
  isMaxButtonAvailable: isMaxButtonAvailableMock,
}));

let burnMock: ReturnType<typeof vi.fn>;
let wrapperStoreState: typeof storeStateMocks;
let wrapperTransactionState: typeof transactionMocks;

const mountComponent = (props: Record<string, unknown> = {}) =>
  mount(BurnDialog, {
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
        's-tooltip': { template: '<span><slot /></span>' },
        's-icon': { template: '<i />' },
      },
    },
  });

beforeEach(() => {
  burnMock = walletMocks.burnMock;
  wrapperStoreState = storeStateMocks;
  wrapperTransactionState = transactionMocks;

  burnMock.mockClear();
  wrapperTransactionState.withNotifications.mockClear();
  wrapperTransactionState.loading.value = false;
  wrapperStoreState.networkFees[Operation.Burn] = '1';
  wrapperStoreState.accountXor = { balance: { transferable: '10' } };
  isMaxButtonAvailableMock.mockClear();
});

describe('BurnDialog.vue', () => {
  it('disables action button when value is empty', () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;
    expect(exposed.disabled.value).toBe(true);
  });

  it('submits burn transaction when form is valid', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    exposed.value.value = '5';
    await exposed.handleBurn();

    expect(wrapperTransactionState.withNotifications).toHaveBeenCalledTimes(1);
    expect(burnMock).toHaveBeenCalledWith(expect.objectContaining({ address: '0x01' }), '5');
    expect(exposed.isVisible.value).toBe(false);
    expect(wrapper.emitted()['update:visible']).toBeTruthy();
  });

  it('keeps the burn dialog open when submission is rejected', async () => {
    wrapperTransactionState.withNotifications.mockImplementationOnce(async (handler) => {
      await handler();
      return { submitted: false };
    });
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;
    exposed.value.value = '5';

    await exposed.handleBurn();

    expect(burnMock).toHaveBeenCalledTimes(1);
    expect(exposed.isVisible.value).toBe(true);
    expect(wrapper.emitted()['update:visible']).toBeUndefined();
  });

  it('shows alert when balance is insufficient', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;
    const alertMock = vi.fn();
    const proxy = (wrapper.vm as any).$?.proxy as { $alert?: ReturnType<typeof vi.fn> };
    proxy.$alert = alertMock;

    exposed.value.value = '100';

    await exposed.handleBurn();

    expect(wrapperTransactionState.withNotifications).not.toHaveBeenCalled();
    expect(alertMock).toHaveBeenCalledWith('insufficient-TKN', { title: 'errorText' });
    expect(exposed.isVisible.value).toBe(true);
  });

  it('resets value using helper', () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    exposed.value.value = '9';
    exposed.resetForm();

    expect(exposed.value.value).toBe('');
  });
  it('blocks a missing Burn quote and permits an explicit zero', () => {
    delete wrapperStoreState.networkFees.Burn;
    const mountValid = () => {
      const vm = mountComponent().vm as unknown as { value: string; address: string; disabled: boolean };
      vm.value = '1';
      return vm;
    };
    expect(mountValid().disabled).toBe(true);
    storeStateMocks.networkFees.Burn = '0';
    expect(mountValid().disabled).toBe(false);
  });

  it.each(['-1', '0', '1e3', '1.0000000000000000001', '340282366920938463464'])(
    'rejects inexact or invalid amounts %s',
    async (value) => {
      const vm = mountComponent().vm as unknown as {
        value: string;
        address: string;
        disabled: boolean;
        handleBurn(): Promise<void>;
      };

      vm.value = value;
      expect(vm.disabled).toBe(true);
      await vm.handleBurn();
      expect(transactionMocks.withNotifications).not.toHaveBeenCalled();
    }
  );
  it('keeps the XOR fee available for Max, the slider and manual amounts', () => {
    wrapperStoreState.accountXor = { balance: { transferable: '1000000000010' } };
    const vm = mountComponent({ asset: XOR, balance: '1000000000010' }).vm as unknown as {
      value: string;
      disabled: boolean;
      handleMaxValue(): void;
      handlePercentChange(percent: number): void;
    };
    vm.handleMaxValue();
    expect(vm.value).toBe('0.000000000000000009');
    expect(vm.disabled).toBe(false);
    vm.value = '0.00000000000000001';
    expect(vm.disabled).toBe(true);
    vm.handlePercentChange(50);
    expect(vm.value).toBe('0.000000000000000004');
  });
  it('keeps the final base unit visible in the slider percentage', async () => {
    const wrapper = mountComponent({ balance: '100000000000000000000000' });
    const input = wrapper.getComponent({ name: 'TokenInputStub' });
    input.vm.$emit('update:modelValue', '99999.999999999999999999');
    await wrapper.vm.$nextTick();
    expect(input.props('sliderValue')).toBe(99);
    input.vm.$emit('max');
    await wrapper.vm.$nextTick();
    expect(input.props('sliderValue')).toBe(100);
  });
  it('floors a percentage only after multiplying an indivisible balance', () => {
    const wrapper = mountComponent({ asset: { address: '0x01', symbol: 'NFT', decimals: 0 }, balance: '7' });
    const vm = wrapper.vm as unknown as { value: string; disabled: boolean };
    wrapper.getComponent({ name: 'TokenInputStub' }).vm.$emit('slide', '50');
    expect(vm.value).toBe('3');
    vm.value = '3.1';
    expect(vm.disabled).toBe(true);
  });
});
