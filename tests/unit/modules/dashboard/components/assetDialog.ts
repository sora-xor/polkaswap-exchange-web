/** Import before the dashboard component to install wallet mocks. Call resetDialog in beforeEach. */
import type { VueWrapper } from '@vue/test-utils';
import { expect, vi } from 'vitest';
import { type App, nextTick, reactive } from 'vue';

import type { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

export const token = { address: '0x01', symbol: 'TKN', name: 'Token', decimals: 18, isMintable: true, fiat: null };
export const invalidAmounts = ['-1', '0', '1e3', '1.0000000000000000001', '340282366920938463464'];

export const api = {
  address: '',
  connection: { api: {} },
  assets: { burn: vi.fn(), mint: vi.fn(), transfer: vi.fn() },
  validateAddress: vi.fn((value: string) => !!value),
};

export const withNotifications = vi.fn(
  async (submit: () => Promise<void>): Promise<{ submitted: boolean; error?: unknown }> => {
    await submit();
    return { submitted: true };
  }
);

export const focus = vi.fn();
export const alertMock = vi.fn();

/** Install the alert on the app proxy used by useDialogError. */
export function installAlert(app: App) {
  app.config.globalProperties.$alert = alertMock;
}

export const wallet = reactive({
  address: '',
  source: 'wallet',
  isLoggedIn: true,
  nodeIsConnected: true,
  soraNetwork: 'Test',
  networkFees: {} as Record<string, string>,
  accountAssetsAddressTable: { [XOR.address]: { balance: { transferable: '10' } } },
});

vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => wallet }));
vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({ xor: wallet.accountAssetsAddressTable[XOR.address] }),
}));
vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({ loading: { value: false }, withNotifications }),
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { tokenSymbol: string }) =>
      key === 'insufficientBalanceText' ? `insufficient-${params?.tokenSymbol ?? ''}` : key,
    TranslationConsts: { NFT: 'NFT' },
  }),
}));
vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    formatCodecNumber: (value: string) => value,
    getFiatAmountByCodecString: (value: string) => value,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', async () => {
  const { dialogBaseStub } = await import('@tests/stubs/walletComponents');
  return { default: { ...dialogBaseStub, emits: ['update:visible', 'after-open'] } };
});
vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', async () => ({
  default: (await import('@tests/stubs/walletComponents')).infoLineStub,
}));
vi.mock('@/lib/soraneo-wallet/src/components/AddressBook/Input.vue', () => ({
  default: { props: ['modelValue'], emits: ['update:modelValue'], render: () => null },
}));
vi.mock('@/components/shared/Input/TokenInput.vue', () => ({
  default: {
    name: 'TokenInputStub',
    props: ['sliderValue', 'disabled', 'modelValue'],
    emits: ['update:modelValue', 'max', 'slide'],
    methods: { focus },
    render: () => null,
  },
}));

/** Give each test a matching signer, one fee quote and ten transferable XOR base units. */
export function resetDialog(operation: Operation, sender = 'alice') {
  vi.clearAllMocks();
  withNotifications.mockReset();
  api.validateAddress.mockReset();
  api.connection.api = {};
  api.address = wallet.address = sender;
  wallet.source = 'wallet';
  wallet.soraNetwork = 'Test';
  wallet.isLoggedIn = wallet.nodeIsConnected = true;
  wallet.networkFees = { [operation]: '1' };
  wallet.accountAssetsAddressTable[XOR.address].balance.transferable = '10';
}

/** A missing quote blocks an otherwise valid form, whereas an explicit zero is affordable. */
export function expectFeeRequired(operation: Operation, mountValid: () => { disabled: boolean }) {
  delete wallet.networkFees[operation];
  expect(mountValid().disabled).toBe(true);
  wallet.networkFees[operation] = '0';
  expect(mountValid().disabled).toBe(false);
}

/** Check the final base unit for both slider implementations against a 100,000-token balance. */
export async function expectPreciseSlider(wrapper: VueWrapper) {
  const slider = wrapper.getComponent({ name: 'TokenInputStub' });
  slider.vm.$emit('slide', '29');
  await nextTick();
  expect(slider.props('modelValue')).toBe('29000');
  slider.vm.$emit('update:modelValue', '99999.999999999999999999');
  await nextTick();
  expect(slider.props('sliderValue')).toBe(99);
  slider.vm.$emit('max');
  await nextTick();
  expect(slider.props('sliderValue')).toBe(100);
}
