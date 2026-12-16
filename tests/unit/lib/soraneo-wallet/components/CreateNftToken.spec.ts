import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { FPNumber } from '@/lib/substrate/sdk';
import { ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';

const navigate = vi.hoisted(() => vi.fn());
const getCorrectSupply = vi.hoisted(() => vi.fn((value: string) => value));
const isXorSufficientForNextTx = vi.hoisted(() => vi.fn(() => false));
const registerAssetMock = vi.hoisted(() => vi.fn());

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    nftStorage: null,
    networkFees: { RegisterAsset: '1' },
    accountAssetsAddressTable: { [XOR.address]: { balance: { transferable: '2' } } },
    address: 'alice',
    soraNetwork: 'test',
    isConfirmTxDialogDisabled: false,
    createNftStorageInstance: vi.fn(),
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
      register: registerAssetMock,
    },
  },
}));

import CreateNftToken from '@/lib/soraneo-wallet/src/components/CreateNftToken.vue';
import { RouteNames, Step } from '@/lib/soraneo-wallet/src/consts';

describe('Wallet CreateNftToken', () => {
  it('routes through the fee warning step when the register-asset fee would block the next transaction', async () => {
    const emit = vi.fn();
    const state = (CreateNftToken as any).setup(
      { step: Step.CreateNftToken },
      { attrs: {}, emit, expose: vi.fn(), slots: {} }
    );

    state.tokenSymbol.value = 'NFT';
    state.tokenSupply.value = '1';
    state.tokenDescription.value = 'Test NFT';
    state.tokenName.value = 'Sample';
    state.tokenContentLink.value = 'https://example.com/nft.png';
    state.contentSrcLink.value = 'https://example.com/nft.png';
    state.tokenContentIpfsParsed.value = 'QmToken';

    await state.onCreate();

    expect(getCorrectSupply).toHaveBeenCalledWith('1', 0);
    expect(state.showFee.value).toBe(false);
    expect(emit).toHaveBeenNthCalledWith(1, 'showTabs');
    expect(emit).toHaveBeenNthCalledWith(2, 'showHeader');
    expect(emit).toHaveBeenNthCalledWith(3, 'stepChange', Step.Warn);
  });

  it('navigates back to wallet after confirming NFT creation through the wallet store boundary', async () => {
    const emit = vi.fn();
    const state = (CreateNftToken as any).setup(
      { step: Step.ConfirmNftToken },
      { attrs: {}, emit, expose: vi.fn(), slots: {} }
    );

    state.tokenSymbol.value = 'NFT';
    state.tokenSupply.value = '1';
    state.tokenDescription.value = 'Test NFT';
    state.tokenName.value = 'Sample';
    state.tokenContentLink.value = 'https://example.com/nft.png';
    state.contentSrcLink.value = 'https://example.com/nft.png';
    state.tokenContentIpfsParsed.value = 'QmToken';

    await state.onConfirm();

    expect(registerAssetMock).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith({ name: RouteNames.Wallet });
  });

  it.each(['-1', '0', '1e3', '1.0000000000000000001', '1.1'])(
    'blocks invalid supply %s before review and signing',
    async (input) => {
      registerAssetMock.mockClear();
      const emit = vi.fn();
      const { setup } = CreateNftToken as unknown as {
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
      const vm = setup({ step: Step.CreateNftToken }, { emit, expose: vi.fn() });
      vm.tokenName.value = 'Sample';
      vm.tokenSymbol.value = 'TKN';
      vm.tokenSupply.value = input;
      vm.tokenDescription.value = 'Test';
      vm.tokenContentLink.value = 'https://example.test/ipfs/current/image.png';
      vm.tokenContentIpfsParsed.value = 'current/image.png';
      expect(vm.isCreateDisabled.value).toBe(true);
      await vm.onCreate();
      await vm.onConfirm();
      expect(emit).not.toHaveBeenCalled();
      expect(registerAssetMock).not.toHaveBeenCalled();
    }
  );
});
