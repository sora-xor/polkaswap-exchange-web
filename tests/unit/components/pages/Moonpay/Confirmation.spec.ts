import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { bridge, bridgeTransaction } from './moonpayFixture';
import MoonpayConfirmation from '@/features/deposit/components/moonpay/Confirmation.vue';
import { ETH } from '@/lib/substrate/sdk/assets/consts';
import type { EthHistory } from '@/lib/substrate/sdk/bridgeProxy/eth/types';

vi.mock('@/composables/useNetworkFormatter', () => ({
  useNetworkFormatter: () => ({ getNetworkIcon: () => '', getNetworkName: () => 'Ethereum' }),
}));

vi.mock('@/composables/useLoading', () => ({
  useLoading: () => ({ loading: false, withLoading: (handler: () => Promise<void>) => handler() }),
}));

const assetData = {
  address: '0x-asset',
  symbol: 'TKN',
};
const nativeAssetData = {
  address: ETH.address,
  symbol: 'ETH',
};

/** Exercise the shared confirmation dialog while keeping the wallet offline. */
const createWrapper = (attrs: Record<string, unknown> = {}) =>
  mount(MoonpayConfirmation, {
    attrs,
    global: {
      stubs: {
        AccountConfirmationOption: true,
        BridgeTransactionDetails: {
          name: 'BridgeTransactionDetails',
          props: ['nativeToken', 'externalNetworkFee', 'soraNetworkFee'],
          template:
            '<span class="fee">{{ externalNetworkFee }} {{ nativeToken?.symbol }} / {{ soraNetworkFee }}</span>',
        },
      },
    },
  });

beforeEach(() => {
  bridgeTransaction.value = {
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

  bridge.getAsset.mockImplementation((address: string) => {
    if (address === assetData.address) return assetData;
    if (address === ETH.address) return nativeAssetData;
    return null;
  });
  bridge.startBridgeForMoonpayTransaction.mockResolvedValue(undefined);
});

describe('MoonpayConfirmation.vue', () => {
  it('derives modal data from bridge transaction state', () => {
    const wrapper = createWrapper();
    expect(wrapper.findAll('.token-value').map((value) => value.text())).toEqual(['1.234567', '1.234560']);
    expect(wrapper.get('.fee').text()).toBe('0.0012 ETH / 0.000000000000000003');
    expect(bridge.getAsset).toHaveBeenCalledWith(assetData.address);
    expect(bridge.getAsset).toHaveBeenCalledWith(ETH.address);
  });

  it('starts bridge transfer and emits confirm event', async () => {
    const onConfirm = vi.fn();
    const wrapper = createWrapper({ onConfirm, 'data-origin': 'moonpay' });
    expect(wrapper.attributes('data-origin')).toBe('moonpay');
    await wrapper.vm.handleConfirm();
    expect(onConfirm).toHaveBeenCalledOnce();

    expect(bridge.startBridgeForMoonpayTransaction).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('confirm')).toHaveLength(1);
  });

  it('updates visibility via Moonpay bridge composable', () => {
    const wrapper = createWrapper();

    wrapper.vm.visibility = false;

    expect(bridge.setConfirmationVisibility).toHaveBeenCalledWith(false);
  });
});
