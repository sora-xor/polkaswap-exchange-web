import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';

import { useMoonpayBridge } from '@/composables/useMoonpayBridge';
import { BridgeNetworkType } from '@/lib/substrate/sdk/bridgeProxy/consts';
import { useMoonpayStore } from '@/stores/moonpay';
import { MoonpayTransactionStatus, type MoonpayTransaction } from '@/utils/moonpay';

const mock = vi.hoisted(() => ({
  native: '0x0000000000000000000000000000000000000000',
  token: '0x1111111111111111111111111111111111111111',
  receiver: '0x2222222222222222222222222222222222222222',
  sora: 'cn-account',
  providerNetwork: 1,
  fee: vi.fn(),
  balance: vi.fn(),
  updateHistory: vi.fn(),
  generate: vi.fn(),
  showHistory: vi.fn(),
}));

vi.mock('@/lib/substrate/sdk', async () => ({
  FPNumber: (await import('@/lib/substrate/math')).FPNumber,
  Operation: (await import('@/lib/substrate/sdk/types')).Operation,
}));
vi.mock('@/stores/assets', async () => {
  const { defineStore } = await import('pinia');
  return {
    useAssetsStore: defineStore('assets', {
      state: () => ({
        registeredAssets: {
          eth: { address: mock.native, decimals: 18, kind: 'Sidechain' },
          usdc: { address: mock.token, decimals: 6, kind: 'Sidechain' },
        },
      }),
      getters: {
        assetDataByAddress: (state) => (address: 'eth' | 'usdc') => ({
          address,
          symbol: address.toUpperCase(),
          decimals: 18,
          externalAddress: state.registeredAssets[address].address,
          externalDecimals: state.registeredAssets[address].decimals,
        }),
      },
    }),
  };
});
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ soraNetwork: 'prod', moonpayApiKey: 'test' }) }));
vi.mock('@/stores/web3', () => ({
  useWeb3Store: () => ({
    ethBridgeEvmNetwork: 1,
    networkSelected: 1,
    evmProviderNetwork: mock.providerNetwork,
    networkType: 'EVMLegacy',
    isValidNetwork: mock.providerNetwork === 1,
    contractAddress: () => 'contract',
    selectExternalNetwork: vi.fn(),
  }),
}));
vi.mock('@/composables/useInternalConnect', async () => {
  const { ref } = await import('vue');
  return { useInternalConnect: () => ({ soraAddress: ref(mock.sora), isLoggedIn: ref(true) }) };
});
vi.mock('@/composables/useWeb3Connection', async () => {
  const { ref } = await import('vue');
  return { useWeb3Connection: () => ({ evmAddress: ref(mock.receiver) }) };
});
vi.mock('@/composables/useBridgeHistory', () => ({
  useBridgeHistory: () => ({
    withLoading: (handler: () => Promise<unknown>) => handler(),
    networkFees: { value: { EthBridgeIncoming: '0' } },
    updateInternalHistory: mock.updateHistory,
    generateHistoryItem: mock.generate,
    showHistory: mock.showHistory,
  }),
}));
vi.mock('@/utils/bridge/eth/utils', () => ({ getEthNetworkFee: mock.fee }));
vi.mock('@/utils/ethers-util', () => ({
  default: {
    checkAccountIsConnected: async () => true,
    addressesAreEqual: (a: string, b: string) => a === b,
    isNativeEvmTokenAddress: (address: string) => address === mock.native,
    getAccountAssetBalance: mock.balance,
    getAccountBalance: async () => '4000000000000000000',
  },
}));

const transaction: MoonpayTransaction = {
  id: 'order-1',
  cryptoTransactionId: '0xhash',
  status: MoonpayTransactionStatus.Completed,
  createdAt: '',
  updatedAt: '',
  baseCurrencyId: 'usd',
  currencyId: 'eth',
  baseCurrencyAmount: 1,
  quoteCurrencyAmount: 1,
};

let scope = effectScope();

/** Keep a real reactive store, substituting just the Ethereum transaction lookup. */
function createBridge(amount: string, address = mock.native) {
  const store = useMoonpayStore();
  const transfer = vi
    .spyOn(store, 'getTransactionTranserData')
    .mockResolvedValue({ amount, address, to: mock.receiver });
  const bridge = scope.run(() => useMoonpayBridge())!;
  return { store, bridge, transfer };
}

beforeEach(() => {
  vi.clearAllMocks();
  setActivePinia(createPinia());
  scope = effectScope();
  mock.providerNetwork = 1;
  mock.fee.mockResolvedValue('1000000000000000');
  mock.balance.mockResolvedValue('4000000000000000000');
  mock.generate.mockResolvedValue({ id: 'tx-1' });
});
afterEach(() => scope.stop());

describe('MoonPay bridge preparation', () => {
  it.each([
    ['native ETH', mock.native, '125000000000000001', '0.125000000000000001'],
    ['six-decimal token', mock.token, '1234567', '1.234567'],
  ])('quotes and confirms just the purchased %s in a wallet with other funds', async (_, address, amount, expected) => {
    const { bridge, store } = createBridge(amount, address);
    await bridge.prepareMoonpayTxForBridgeTransfer(transaction);
    expect(store.bridgeTransactionData).toMatchObject({
      amount: expected,
      amount2: expected,
      externalNetworkType: BridgeNetworkType.Eth,
      externalNetworkFee: '1000000000000000',
    });
    expect(mock.fee.mock.calls[0][3]).toBe(expected);
    expect(mock.fee.mock.calls[0][7]).toBe(1);
  });

  it('preserves the native gas reserve if less than the purchase remains', async () => {
    mock.balance.mockResolvedValue('200000000000000000');
    const { bridge, store } = createBridge('300000000000000000');
    await bridge.prepareMoonpayTxForBridgeTransfer(transaction);
    expect(store.bridgeTransactionData?.amount).toBe('0.199');
  });

  it.each(['failed order', 'wrong chain'])('does not look up a transfer for a %s', async (change) => {
    if (change === 'wrong chain') mock.providerNetwork = 137;
    const { bridge, store, transfer } = createBridge('1000000000000000000');
    await bridge.prepareMoonpayTxForBridgeTransfer(
      change === 'failed order' ? { ...transaction, status: MoonpayTransactionStatus.Failed } : transaction
    );
    expect(transfer).not.toHaveBeenCalled();
    expect(store.confirmationVisibility).toBe(false);
  });

  it.each(['sora', 'evm', 'logout', 'unmount'])('discards late fee results after %s changes', async (change) => {
    const fee = Promise.withResolvers<string>();
    const started = Promise.withResolvers<void>();
    mock.fee.mockImplementationOnce(() => {
      started.resolve();
      return fee.promise;
    });
    const { bridge, store } = createBridge('1000000000000000000');
    const pending = bridge.prepareMoonpayTxForBridgeTransfer(transaction);
    await started.promise;
    if (change === 'sora') Object.assign(bridge.internalWallet.soraAddress, { value: 'cn-other' });
    if (change === 'evm') Object.assign(bridge.walletConnect.evmAddress, { value: '0xother' });
    if (change === 'logout') Object.assign(bridge.internalWallet.isLoggedIn, { value: false });
    if (change === 'unmount') scope.stop();
    fee.resolve('1');
    await pending;
    expect(store.bridgeTransactionData).toBeNull();
    expect(store.confirmationVisibility).toBe(false);
  });

  it('does not start another account’s bridge while internal history is refreshing', async () => {
    const { bridge, store } = createBridge('1000000000000000000');
    await bridge.prepareMoonpayTxForBridgeTransfer(transaction);
    expect(store.confirmationVisibility).toBe(true);
    const history = Promise.withResolvers<void>();
    mock.updateHistory.mockReturnValueOnce(history.promise);
    const start = bridge.startBridgeForMoonpayTransaction();
    Object.assign(bridge.internalWallet.soraAddress, { value: 'cn-other' });
    history.resolve();
    await start;
    expect(mock.generate).not.toHaveBeenCalled();
    expect(mock.showHistory).not.toHaveBeenCalled();
    expect(store.confirmationVisibility).toBe(false);
  });

  it('does not replace the latest selection with a slow earlier transfer', async () => {
    const { bridge, store, transfer } = createBridge('1000000000000000000');
    const old = Promise.withResolvers<null>();
    const started = Promise.withResolvers<void>();
    transfer.mockImplementationOnce(() => {
      started.resolve();
      return old.promise;
    });
    const pending = bridge.prepareMoonpayTxForBridgeTransfer(transaction);
    await started.promise;
    await bridge.prepareMoonpayTxForBridgeTransfer({ ...transaction, id: 'new' });
    old.resolve(null);
    await pending;
    expect(store.bridgeTransactionData?.payload?.moonpayId).toBe('new');
    expect(store.notificationVisibility).toBe(false);
  });

  it('coalesces duplicate confirmations while refreshing history', async () => {
    const { bridge } = createBridge('1000000000000000000');
    await bridge.prepareMoonpayTxForBridgeTransfer(transaction);
    await Promise.all([bridge.startBridgeForMoonpayTransaction(), bridge.startBridgeForMoonpayTransaction()]);
    expect(mock.generate).toHaveBeenCalledTimes(1);
    expect(mock.showHistory).toHaveBeenCalledExactlyOnceWith('tx-1');
  });
});
