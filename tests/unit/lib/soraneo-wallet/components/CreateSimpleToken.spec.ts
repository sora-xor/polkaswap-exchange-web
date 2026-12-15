import { FPNumber } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';

const navigate = vi.hoisted(() => vi.fn());
const getCorrectSupply = vi.hoisted(() => vi.fn(() => '100'));
const isXorSufficientForNextTx = vi.hoisted(() => vi.fn(() => false));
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
    withNotifications: vi.fn(async (handler: () => Promise<unknown>) => {
      await handler();
      return { submitted: true };
    }),
    loading: ref(false),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useNumberFormatter', () => ({
  useNumberFormatter: () => ({
    formatStringValue: vi.fn((value: string) => value),
    getCorrectSupply,
    getFPNumberFromCodec: vi.fn((value: string) => FPNumber.fromCodecValue(value, 18)),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useNetworkFeeWarning', () => ({
  useNetworkFeeWarning: () => ({
    allowFeePopup: ref(true),
    networkFees: ref({ RegisterAsset: '1' }),
    xorBalance: ref(FPNumber.fromCodecValue('2', 18)),
    isXorSufficientForNextTx,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    address: 'alice',
    assets: {
      accountAssets: [
        {
          address: XOR.address,
          balance: { transferable: '2' },
          decimals: 18,
        },
      ],
      register: registerAssetMock,
    },
  },
}));

import CreateSimpleToken from '@/lib/soraneo-wallet/src/components/CreateSimpleToken.vue';
import { RouteNames, Step } from '@/lib/soraneo-wallet/src/consts';

describe('Wallet CreateSimpleToken', () => {
  it('routes through the fee warning step when the next transaction would fail the fee check', async () => {
    const emit = vi.fn();
    const state = (CreateSimpleToken as any).setup(
      { step: Step.CreateSimpleToken },
      { attrs: {}, emit, expose: vi.fn(), slots: {} }
    );

    state.tokenSymbol.value = 'TKN';
    state.tokenSupply.value = '100';
    state.tokenName.value = 'Token';

    await state.onCreate();

    expect(getCorrectSupply).toHaveBeenCalledWith('100', 18);
    expect(state.tokenSupply.value).toBe('100');
    expect(state.showFee.value).toBe(false);
    expect(emit).toHaveBeenNthCalledWith(1, 'showTabs');
    expect(emit).toHaveBeenNthCalledWith(2, 'showHeader');
    expect(emit).toHaveBeenNthCalledWith(3, 'stepChange', Step.Warn);
  });

  it('restores the confirm step after the fee warning acknowledgment', () => {
    const emit = vi.fn();
    const state = (CreateSimpleToken as any).setup(
      { step: Step.Warn },
      { attrs: {}, emit, expose: vi.fn(), slots: {} }
    );

    state.showFee.value = false;
    state.confirmNextTxFailure();

    expect(state.showFee.value).toBe(true);
    expect(emit).toHaveBeenNthCalledWith(1, 'showHeader');
    expect(emit).toHaveBeenNthCalledWith(2, 'stepChange', Step.ConfirmSimpleToken);
  });

  it('navigates back to wallet after confirming token creation through the wallet store boundary', async () => {
    const emit = vi.fn();
    const state = (CreateSimpleToken as any).setup(
      { step: Step.ConfirmSimpleToken },
      { attrs: {}, emit, expose: vi.fn(), slots: {} }
    );

    state.tokenSymbol.value = 'TKN';
    state.tokenSupply.value = '100';
    state.tokenName.value = 'Token';

    await state.onConfirm();

    expect(registerAssetMock).toHaveBeenCalledWith('TKN', 'Token', '100', false);
    expect(navigate).toHaveBeenCalledWith({ name: RouteNames.Wallet });
  });

  it.each(['-1', '0', '1e3', '1.0000000000000000001'])(
    'blocks invalid supply %s before review and signing',
    async (input) => {
      registerAssetMock.mockClear();
      const emit = vi.fn();
      const { setup } = CreateSimpleToken as unknown as {
        setup(
          props: { step: Step },
          ctx: unknown
        ): {
          tokenSymbol: { value: string };
          tokenName: { value: string };
          tokenSupply: { value: string };
          tokenDescription: { value: string };
          tokenContentLink: { value: string };
          tokenContentIpfsParsed: { value: string };
          isCreateDisabled: { value: boolean };
          onCreate(): Promise<void>;
          onConfirm(): Promise<void>;
        };
      };
      const vm = setup({ step: Step.CreateSimpleToken }, { emit, expose: vi.fn() });
      vm.tokenName.value = 'Sample';
      vm.tokenSymbol.value = 'TKN';
      vm.tokenSupply.value = input;

      expect(vm.isCreateDisabled.value).toBe(true);
      await vm.onCreate();
      await vm.onConfirm();
      expect(emit).not.toHaveBeenCalled();
      expect(registerAssetMock).not.toHaveBeenCalled();
    }
  );
});
