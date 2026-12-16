import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import MoonpayConfirmation from '@/features/deposit/components/moonpay/Confirmation.vue';

import type { EthHistory } from '@/lib/substrate/sdk/bridgeProxy/eth/types';
import { ETH } from '@/lib/substrate/sdk/assets/consts';

const hoisted = vi.hoisted(() => {
  const moonpayStore = {
    confirmationVisibility: true,
  };
  const settingsStore = {
    libraryTheme: 'light',
  };
  const bridgeTransactionRef: { value: EthHistory | null } = { value: null };
  const getAssetMock = vi.fn();
  const startBridgeMock = vi.fn();
  const setConfirmationVisibilityMock = vi.fn();

  return {
    moonpayStore,
    settingsStore,
    bridgeTransactionRef,
    getAssetMock,
    startBridgeMock,
    setConfirmationVisibilityMock,
    reset() {
      moonpayStore.confirmationVisibility = true;
      bridgeTransactionRef.value = null;
      getAssetMock.mockReset();
      startBridgeMock.mockReset();
      setConfirmationVisibilityMock.mockReset();
    },
  };
});

const moonpayStoreMock = hoisted.moonpayStore;
const bridgeTransactionRef = hoisted.bridgeTransactionRef;
const getAssetMock = hoisted.getAssetMock;
const startBridgeMock = hoisted.startBridgeMock;
const setConfirmationVisibilityMock = hoisted.setConfirmationVisibilityMock;

vi.mock('@/stores/moonpay', () => ({
  useMoonpayStore: () => hoisted.moonpayStore,
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => hoisted.settingsStore,
}));

vi.mock('@/composables/useNetworkFormatter', () => ({
  useNetworkFormatter: () => ({ getNetworkIcon: () => '', getNetworkName: () => 'Ethereum' }),
}));

vi.mock('@/composables/useLoading', () => ({
  useLoading: () => ({ loading: false, withLoading: (handler: () => Promise<void>) => handler() }),
}));

vi.mock('@/composables/useMoonpayBridge', () => ({
  useMoonpayBridge: () => ({
    bridgeTransactionData: hoisted.bridgeTransactionRef,
    getAsset: hoisted.getAssetMock,
    startBridgeForMoonpayTransaction: hoisted.startBridgeMock,
    setConfirmationVisibility: hoisted.setConfirmationVisibilityMock,
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/components/shared/Logo/Moonpay.vue', () => ({
  __esModule: true,
  __isTeleport: false,
  default: {
    name: 'MoonpayLogoStub',
    template: '<div class="moonpay-logo-stub" />',
  },
}));

const assetData = {
  address: '0x-asset',
  symbol: 'TKN',
};
const nativeAssetData = {
  address: ETH.address,
  symbol: 'ETH',
};

const createWrapper = () =>
  mount(MoonpayConfirmation, {
    global: {
      stubs: {
        DialogBase: { template: '<div><slot /><slot name="footer" /></div>' },
        AccountConfirmationOption: true,
        BridgeTransactionDetails: {
          name: 'BridgeTransactionDetails',
          props: ['nativeToken', 'externalNetworkFee', 'soraNetworkFee'],
          template:
            '<span class="fee">{{ externalNetworkFee }} {{ nativeToken?.symbol }} / {{ soraNetworkFee }}</span>',
        },
        's-button': true,
        's-icon': true,
        's-divider': true,
      },
    },
  });

beforeEach(() => {
  vi.clearAllMocks();
  hoisted.reset();
  moonpayStoreMock.confirmationVisibility = true;
  bridgeTransactionRef.value = {
    type: 'EthBridgeIncoming',
    amount: '1.234567',
    amount2: '1.234560',
    assetAddress: assetData.address,
    externalNetwork: 'Ethereum',
    externalNetworkType: 'eth',
    externalNetworkFee: '1200000000000000',
    soraNetworkFee: '3',
    payload: {
      moonpayId: 'tx-1',
    },
  } as unknown as EthHistory;

  getAssetMock.mockImplementation((address: string) => {
    if (address === assetData.address) return assetData;
    if (address === ETH.address) return nativeAssetData;
    return null;
  });
  startBridgeMock.mockResolvedValue(undefined);
});

describe('MoonpayConfirmation.vue', () => {
  it('derives modal data from bridge transaction state', () => {
    const wrapper = createWrapper();
    expect(wrapper.findAll('.token-value').map((value) => value.text())).toEqual(['1.234567', '1.234560']);
    expect(wrapper.get('.fee').text()).toBe('0.0012 ETH / 0.000000000000000003');
    expect(getAssetMock).toHaveBeenCalledWith(assetData.address);
    expect(getAssetMock).toHaveBeenCalledWith(ETH.address);
  });

  it('starts bridge transfer and emits confirm event', async () => {
    const wrapper = createWrapper();

    await (wrapper.vm as unknown as { handleConfirm: () => Promise<void> }).handleConfirm();

    expect(startBridgeMock).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('confirm')).toHaveLength(1);
  });

  it('updates visibility via Moonpay bridge composable', () => {
    const wrapper = createWrapper();

    (wrapper.vm as unknown as { visibility: boolean }).visibility = false;

    expect(setConfirmationVisibilityMock).toHaveBeenCalledWith(false);
  });
});
