import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { FPNumber } from '@/lib/substrate/sdk';
import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

/** Mount an NFT draft with a validated image path and no external upload. */
function mountForm(step?: Step) {
  const wrapper = mount(CreateNftToken, {
    props: { step },
    shallow: true,
    global: {
      stubs: { 's-input': true, 's-float-input': true },
      directives: { maska: {}, loading: {} },
    },
  });
  const link = 'https://example.test/ipfs/current/image.png';
  Object.assign(wrapper.vm, {
    tokenSymbol: 'NFT',
    tokenSupply: '1',
    tokenDescription: 'Test NFT',
    tokenName: 'Sample',
    tokenContentLink: link,
    contentSrcLink: link,
    tokenContentIpfsParsed: 'current/image.png',
  });
  return wrapper;
}

describe('Wallet CreateNftToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('starts in the creation form by default and returns from the fee warning to review without registering', async () => {
    const wrapper = mountForm();
    expect(wrapper.props('step')).toBe(Step.CreateNftToken);
    await wrapper.vm.onCreate();
    await wrapper.setProps({ step: Step.Warn });
    wrapper.vm.confirmNextTxFailure();

    expect(wrapper.vm.showFee).toBe(true);
    expect(wrapper.emitted('stepChange')).toEqual([[Step.Warn], [Step.ConfirmNftToken]]);
    expect(registerAssetMock).not.toHaveBeenCalled();
  });

  it('routes through the fee warning step when the register-asset fee would block the next transaction', async () => {
    const wrapper = mountForm(Step.CreateNftToken);
    await wrapper.vm.onCreate();

    expect(getCorrectSupply).toHaveBeenCalledWith('1', 0);
    expect(wrapper.vm.showFee).toBe(false);
    expect(Object.keys(wrapper.emitted())).toEqual(['showTabs', 'showHeader', 'stepChange']);
    expect(wrapper.emitted('stepChange')).toEqual([[Step.Warn]]);
  });

  it('navigates back to wallet after confirming NFT creation through the wallet store boundary', async () => {
    const { vm } = mountForm(Step.ConfirmNftToken);
    await vm.onConfirm();

    expect(registerAssetMock).toHaveBeenCalledExactlyOnceWith('NFT', 'Sample', '1', false, true, {
      content: 'current/image.png',
      description: 'Test NFT',
    });
    expect(navigate).toHaveBeenCalledWith({ name: RouteNames.Wallet });
  });

  it('stops registration if the content changes while the reviewed image path resolves', async () => {
    const { vm } = mountForm(Step.ConfirmNftToken);
    const pending = vm.onConfirm();
    vm.tokenContentIpfsParsed = 'replacement/image.png';
    await expect(pending).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
    expect(registerAssetMock).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each(['-1', '0', '1e3', '1.0000000000000000001', '1.1'])(
    'blocks invalid supply %s before review and signing',
    async (input) => {
      const wrapper = mountForm(Step.CreateNftToken);
      wrapper.vm.tokenSupply = input;
      expect(wrapper.vm.isCreateDisabled).toBe(true);
      await wrapper.vm.onCreate();
      await wrapper.vm.onConfirm();
      expect(wrapper.emitted()).toEqual({});
      expect(registerAssetMock).not.toHaveBeenCalled();
    }
  );
});
