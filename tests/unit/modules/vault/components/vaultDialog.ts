/** Import before a vault dialog to isolate wallet submissions while keeping the real amount and fee calculations. */
import { beforeEach, vi } from 'vitest';
import { reactive, ref } from 'vue';

import { FPNumber, Operation } from '@/lib/substrate/sdk';

export const kensetsu = { closeVault: vi.fn(), repayVaultDebt: vi.fn() };
export const showAppAlert = vi.fn();
export const withNotifications = vi.fn(async (submit: () => Promise<void>) => {
  await submit();
  return { submitted: true };
});

export const networkFees = reactive<Record<string, string>>({});
export const xor = reactive({ symbol: 'XOR', balance: { transferable: '0' } });

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  const wallet = createWalletMock();
  return { ...wallet, api: { ...wallet.api, kensetsu: { ...wallet.api.kensetsu, ...kensetsu } } };
});
vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({ networkFees, shouldBalanceBeHidden: false, fiatPriceObject: {} }),
}));
vi.mock('@/stores/assets', () => ({ useAssetsStore: () => ({ xor }) }));
vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({ loading: ref(false), withNotifications }),
}));
vi.mock('@/composables/useNotification', () => ({ useNotification: () => ({ showAppAlert }) }));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { tokenSymbol?: string }) => (params?.tokenSymbol ? `${key}:${params.tokenSymbol}` : key),
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  withNotifications.mockReset();
  // An unrelated, unaffordable creation fee must never block closing or repaying a vault.
  networkFees[Operation.CreateVault] = FPNumber.fromNatural('500').toCodecString();
  networkFees[Operation.CloseVault] = '1';
  networkFees[Operation.RepayVaultDebt] = FPNumber.fromNatural('0.01').toCodecString();
  xor.balance.transferable = FPNumber.fromNatural('100').toCodecString();
});
