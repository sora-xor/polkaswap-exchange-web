import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, type Ref } from 'vue';

import CreateSimpleToken from '@/lib/soraneo-wallet/src/components/CreateSimpleToken.vue';
import type { useSimpleTokenForm } from '@/lib/soraneo-wallet/src/composables/useSimpleTokenForm';
import { RouteNames, Step } from '@/lib/soraneo-wallet/src/consts';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

const navigate = vi.hoisted(() => vi.fn());
const getCorrectSupply = vi.hoisted(() => vi.fn(() => '100'));
const registerAssetMock = vi.hoisted(() => vi.fn());

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    networkFees: { RegisterAsset: '1' },
    accountAssetsAddressTable: { [XOR.address]: { balance: { transferable: '2' } } },
    address: 'alice',
    soraNetwork: 'test',
    isConfirmTxDialogDisabled: false,
    navigate,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useTransaction', () => ({
  useTransaction: () => ({
    t: (key: string) => key,
    withNotifications: async (handler: () => Promise<void>) => {
      await handler();
      return { submitted: true };
    },
    loading: ref(false),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useNumberFormatter', () => ({
  useNumberFormatter: () => ({ getCorrectSupply }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useNetworkFeeWarning', () => ({
  useNetworkFeeWarning: () => ({ allowFeePopup: ref(true), isXorSufficientForNextTx: () => false }),
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: { address: 'alice', assets: { register: registerAssetMock } },
}));

type WalletForm = ReturnType<typeof useSimpleTokenForm>['fields'] & {
  showFee: Ref<boolean>;
  isCreateDisabled: Ref<boolean>;
  onCreate(): Promise<void>;
  onConfirm(): Promise<void>;
  confirmNextTxFailure(): void;
};

/** Start the wallet at a specific step with a valid, editable draft. */
function setupForm(step: Step) {
  const emit = vi.fn();
  const { setup } = CreateSimpleToken as unknown as { setup(props: { step: Step }, ctx: unknown): WalletForm };
  const state = setup({ step }, { emit, expose: vi.fn() });
  state.tokenSymbol.value = 'TKN';
  state.tokenName.value = ' Token ';
  state.tokenSupply.value = '100';
  return { emit, state };
}

describe('Wallet CreateSimpleToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('normalizes the supply before showing the fee warning', async () => {
    const { emit, state } = setupForm(Step.CreateSimpleToken);
    state.tokenSupply.value = '100.00';
    await state.onCreate();

    expect(getCorrectSupply).toHaveBeenCalledExactlyOnceWith('100.00', 18);
    expect(state.tokenSupply.value).toBe('100');
    expect(state.showFee.value).toBe(false);
    expect(emit.mock.calls).toEqual([['showTabs'], ['showHeader'], ['stepChange', Step.Warn]]);
    expect(registerAssetMock).not.toHaveBeenCalled();
  });

  it('restores the confirm step after the fee warning acknowledgment', () => {
    const { emit, state } = setupForm(Step.Warn);
    state.showFee.value = false;
    state.confirmNextTxFailure();

    expect(state.showFee.value).toBe(true);
    expect(emit.mock.calls).toEqual([['showHeader'], ['stepChange', Step.ConfirmSimpleToken]]);
  });

  it('registers the reviewed supply unchanged and returns to the wallet', async () => {
    const { state } = setupForm(Step.ConfirmSimpleToken);
    await state.onConfirm();

    expect(getCorrectSupply).not.toHaveBeenCalled();
    expect(registerAssetMock).toHaveBeenCalledExactlyOnceWith('TKN', 'Token', '100', false);
    expect(navigate).toHaveBeenCalledWith({ name: RouteNames.Wallet });
  });

  it('keeps the newer draft open when the supply flag changes during registration', async () => {
    const { state } = setupForm(Step.ConfirmSimpleToken);
    const pending = state.onConfirm();
    state.extensibleSupply.value = true;
    await pending;

    expect(registerAssetMock).toHaveBeenCalledExactlyOnceWith('TKN', 'Token', '100', false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each(['-1', '0', '1e3', '1.0000000000000000001'])(
    'blocks invalid supply %s before review and signing',
    async (input) => {
      const { emit, state } = setupForm(Step.CreateSimpleToken);
      state.tokenSupply.value = input;
      expect(state.isCreateDisabled.value).toBe(true);
      await state.onCreate();
      await state.onConfirm();
      expect(getCorrectSupply).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
      expect(registerAssetMock).not.toHaveBeenCalled();
    }
  );
});
