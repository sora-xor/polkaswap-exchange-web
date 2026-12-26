import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from 'vue';

import CreateTokenDialog from '@/modules/dashboard/components/CreateTokenDialog.vue';

vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: { address: 'alice' } }));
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
    RegisterAsset: '1',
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

const WALLET_CONSTS_STUB = vi.hoisted(() => ({
  TokenTabs: {
    Token: 'CreateSimpleToken',
    NonFungibleToken: 'CreateNftToken',
  },
  TranslationConsts: {},
}));

const dialogBaseStub = vi.hoisted(() => ({
  name: 'DialogBaseStub',
  inheritAttrs: false,
  props: {
    visible: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:visible'],
  setup:
    (props: { visible: boolean }, { slots, attrs }) =>
    () =>
      h(
        'div',
        {
          class: 'dialog-base-stub',
          'data-visible': String(Boolean(props.visible)),
          ...attrs,
        },
        slots.default?.()
      ),
}));

const infoLineStub = vi.hoisted(() => ({
  name: 'InfoLineStub',
  setup: () => () => null,
}));

const formMocks = vi.hoisted(() => ({
  isCreateDisabled: false,
  buttonTitle: 'Create from form',
  registerAsset: vi.fn(async () => undefined),
  resetForm: vi.fn(),
}));

const tabComponentStub = vi.hoisted(() => ({
  name: 'TabComponentStub',
  props: {
    loading: {
      type: Boolean,
      default: false,
    },
  },
  setup: (_props: Record<string, unknown>, { expose }: { expose: (exposed: Record<string, unknown>) => void }) => {
    expose({
      get isCreateDisabled() {
        return formMocks.isCreateDisabled;
      },
      get buttonTitle() {
        return formMocks.buttonTitle;
      },
      registerAsset: formMocks.registerAsset,
      resetForm: formMocks.resetForm,
    });
    return {};
  },
  template: '<div class="tab-component-stub" />',
}));

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock({
    components: {
      DialogBase: dialogBaseStub,
      InfoLine: infoLineStub,
    },
  });
});

vi.mock('@/modules/dashboard/components/CreateSimpleToken.vue', () => ({
  default: tabComponentStub,
}));

vi.mock('@/modules/dashboard/components/CreateNftToken.vue', () => ({
  default: tabComponentStub,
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
    t: (key: string) => key,
    TranslationConsts: { NFT: 'NFT' },
  }),
}));

vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => formattedAmountMocks,
  __mocks: formattedAmountMocks,
}));

let wrapperStoreState: typeof storeStateMocks;
let wrapperTransactionState: typeof transactionMocks;

const mountComponent = (props: Record<string, unknown> = {}) =>
  mount(CreateTokenDialog, {
    props: {
      visible: true,
      ...props,
    },
    global: {
      stubs: {
        's-tabs': {
          props: ['value'],
          emits: ['update:modelValue'],
          template: '<div class="tabs"><slot /></div>',
        },
        's-tab': {
          props: ['label', 'name'],
          template: '<div class="tab">{{ label }}</div>',
        },
        's-button': {
          props: { disabled: { type: Boolean, default: false } },
          emits: ['click'],
          template: '<button class="action-button" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
        },
      },
    },
  });

beforeEach(() => {
  wrapperStoreState = storeStateMocks;
  wrapperTransactionState = transactionMocks;

  formMocks.isCreateDisabled = false;
  formMocks.buttonTitle = 'Create from form';
  formMocks.registerAsset.mockClear();
  formMocks.resetForm.mockClear();
  wrapperTransactionState.loading.value = false;
  wrapperTransactionState.withNotifications.mockClear();
  wrapperStoreState.networkFees.RegisterAsset = '1';
  wrapperStoreState.accountXor = { balance: { transferable: '10' } };
});

describe('CreateTokenDialog.vue', () => {
  it('enables create button when fee is affordable', () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    expect(exposed.disabled.value).toBe(false);
  });

  it('renders the selected token tab through the component map', () => {
    const wrapper = mountComponent();

    expect(wrapper.find('.tab-component-stub').exists()).toBe(true);
  });

  it('disables create button when xor balance is insufficient', () => {
    wrapperStoreState.networkFees.RegisterAsset = '20';
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    expect(exposed.disabled.value).toBe(true);
  });

  it('updates current tab via handler', () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    expect(exposed.currentTab.value).toBe(WALLET_CONSTS_STUB.TokenTabs.Token);
    exposed.handleChangeTab(WALLET_CONSTS_STUB.TokenTabs.NonFungibleToken);
    expect(exposed.currentTab.value).toBe(WALLET_CONSTS_STUB.TokenTabs.NonFungibleToken);
  });

  it('submits the active form through transaction notifications and closes dialog', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    await exposed.handleCreate();

    expect(wrapperTransactionState.withNotifications).toHaveBeenCalledTimes(1);
    expect(formMocks.registerAsset).toHaveBeenCalledTimes(1);
    expect(exposed.isVisible.value).toBe(false);
    expect(wrapper.emitted()['update:visible']).toBeTruthy();
  });

  it('keeps the dialog open when asset registration is not submitted', async () => {
    wrapperTransactionState.withNotifications.mockImplementationOnce(async (handler) => {
      await handler();
      return { submitted: false };
    });
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    await exposed.handleCreate();

    expect(formMocks.registerAsset).toHaveBeenCalledTimes(1);
    expect(exposed.isVisible.value).toBe(true);
    expect(wrapper.emitted()['update:visible']).toBeUndefined();
  });

  // Visibility sync covered implicitly via parent usage; no direct assertion required here.
  it('blocks a missing RegisterAsset quote and permits an explicit zero', () => {
    delete wrapperStoreState.networkFees.RegisterAsset;
    const mountValid = () => {
      const vm = mountComponent().vm as unknown as { value: string; address: string; disabled: boolean };

      return vm;
    };
    expect(mountValid().disabled).toBe(true);
    storeStateMocks.networkFees.RegisterAsset = '0';
    expect(mountValid().disabled).toBe(false);
  });

  it('does not submit the other tab while waiting for the wallet', async () => {
    const vm = mountComponent().vm as unknown as { handleCreate(): Promise<void>; handleChangeTab(tab: string): void };
    transactionMocks.withNotifications.mockImplementationOnce(async (handler) => {
      vm.handleChangeTab(WALLET_CONSTS_STUB.TokenTabs.NonFungibleToken);
      await expect(handler()).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
      return { submitted: false };
    });
    await vm.handleCreate();
    expect(formMocks.registerAsset).not.toHaveBeenCalled();
  });
});
