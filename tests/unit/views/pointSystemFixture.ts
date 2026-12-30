/** Import before either Points page to provide a fresh wallet and offline indexer for each case. */
import { beforeEach, vi } from 'vitest';
import { reactive, ref, shallowReactive } from 'vue';

import type { ReferrerRewards } from '@/indexer/queries/referrals';
import { allowedLegacyCapabilities } from '@tests/fixtures/entitlementCapabilities';

export const loginState = ref(false);
export const connectSpy = vi.fn();
export const getAccountReferralRewards = vi.fn().mockResolvedValue(undefined);
export const requireEntitlements = vi.fn(async (indexer = {}) => ({
  indexer,
  capabilities: allowedLegacyCapabilities,
}));

export const walletStoreMock = reactive({
  account: { address: '5mock' },
  currencySymbol: '$',
  accountAssets: [] as { address: string; symbol: string; decimals: number; balance: Record<string, string> }[],
  fiatPriceObject: {} as Record<string, string>,
  indexers: { explorer: { endpoint: 'first' } },
});
export const referralsStoreMock = shallowReactive({
  referralRewards: null as ReferrerRewards | null,
  getAccountReferralRewards,
});

export const settingsStoreMock = reactive({
  isWalletLoaded: true,
  blockNumber: 100,
  libraryTheme: 'dark',
  networkFees: {
    Swap: '1000000000000000000',
    EthBridgeOutgoing: '500000000000000000',
    AddLiquidity: '700000000000000000',
    RemoveLiquidity: '400000000000000000',
  },
});
export const delay = vi.fn().mockResolvedValue(undefined);

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => walletStoreMock }));
vi.mock('@/stores/referrals', () => ({ useReferralsStore: () => referralsStoreMock }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settingsStoreMock }));
vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({
    xor: { address: 'xor', symbol: 'XOR', decimals: 18 },
    assetDataByAddress: (address: string) => ({ address, symbol: address.toUpperCase(), decimals: 18 }),
  }),
}));
vi.mock('@/indexer/queries/capabilities', () => ({ requireEntitlements }));
vi.mock('@/composables/useInternalConnect', () => ({
  useInternalConnect: () => ({ connectSoraWallet: connectSpy, isLoggedIn: loginState }),
}));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/soraneo-wallet/src/util', () => ({ delay }));
vi.mock('@/composables/useLoading', async (importOriginal) => {
  const { useLoading } = await importOriginal<typeof import('@/composables/useLoading')>();
  return { useLoading: () => useLoading({ forceWalletReadinessWaitInTests: true }) };
});
vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock();
});

export const cardStub = { template: '<div class="s-card"><slot /><slot name="header" /></div>' };

beforeEach(() => {
  settingsStoreMock.isWalletLoaded = true;
  settingsStoreMock.blockNumber = 100;
  delay.mockReset().mockResolvedValue(undefined);
  loginState.value = false;
  connectSpy.mockClear();
  getAccountReferralRewards.mockClear();
  requireEntitlements.mockReset();
  referralsStoreMock.referralRewards = null;
  walletStoreMock.account = { address: '5mock' };
  walletStoreMock.accountAssets = [];
  walletStoreMock.fiatPriceObject = {};
  walletStoreMock.indexers.explorer.endpoint = 'first';
});
