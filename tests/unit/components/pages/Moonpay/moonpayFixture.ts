/** Import before a MoonPay component to use local wallet, provider and bridge state for each test. */
import { beforeEach, vi } from 'vitest';
import { reactive, ref, shallowRef } from 'vue';

import type { MoonpayNotifications } from '@/features/deposit/components/moonpay/consts';
import type { EthHistory } from '@/lib/substrate/sdk/bridgeProxy/eth/types';
import type { MoonpayCurrency, MoonpayTransaction } from '@/utils/moonpay';

export const moonpay = reactive({
  transactions: [] as MoonpayTransaction[],
  currencies: [] as MoonpayCurrency[],
  pollingTimestamp: 0,
  dialogVisibility: true,
  confirmationVisibility: true,
  notificationVisibility: true,
  notificationKey: '' as MoonpayNotifications | '',
  setNotificationVisibility: vi.fn(),
  getTransactions: vi.fn(async (_clear?: boolean) => undefined),
  getCurrencies: vi.fn(async () => undefined),
});
export const wallet = reactive({ account: { address: '5FAKEADDRESS' } });
export const web3 = reactive({ isValidNetwork: true });
export const settings = reactive({
  libraryTheme: 'light',
  language: 'en',
  soraNetwork: 'main',
  moonpayApiKey: 'first',
});

export const stopPolling = vi.fn();
export const createWidgetUrl = vi.fn((_params: Record<string, string>) => 'https://widget.example');
export const bridgeTransaction = shallowRef<EthHistory | null>(null);
const loading = ref(false);
export const bridge = {
  internalWallet: { isLoggedIn: ref(true), soraAddress: ref('cn-first') },
  walletConnect: { evmAddress: ref('0xabc'), connectEvmWallet: vi.fn(), changeEvmNetworkProvided: vi.fn() },
  moonpayApi: shallowRef({ createWidgetUrl }),
  loading,
  withApi: vi.fn(async (handler: () => Promise<void>) => {
    loading.value = true;
    try {
      await handler();
    } finally {
      loading.value = false;
    }
  }),
  initMoonpayApi: vi.fn(),
  setDialogVisibility: vi.fn((visible: boolean) => {
    moonpay.dialogVisibility = visible;
  }),
  createTransactionsPolling: vi.fn(async () => stopPolling),
  showNotification: vi.fn(),
  prepareEvmNetwork: vi.fn(async () => undefined),
  showHistory: vi.fn(),
  prepareMoonpayTxForBridgeTransfer: vi.fn(),
  getBridgeHistoryItemByMoonpayId: vi.fn(() => bridgeTransaction.value),
  bridgeTransactionData: bridgeTransaction,
  setConfirmationVisibility: vi.fn(),
  getAsset: vi.fn(),
  startBridgeForMoonpayTransaction: vi.fn(),
};

export const translate = vi.fn((key: string) => key);
vi.mock('@/stores/moonpay', () => ({ useMoonpayStore: () => moonpay }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/web3', () => ({ useWeb3Store: () => web3 }));
vi.mock('@/composables/useMoonpayBridge', () => ({ useMoonpayBridge: () => bridge }));
vi.mock('@/composables/useTranslation', async () => {
  const { toRef } = await import('vue');
  return {
    useTranslation: () => ({
      t: translate,
      language: toRef(settings, 'language'),
      formatDate: (timestamp: number) => new Date(timestamp).toISOString(),
    }),
  };
});
vi.mock('@/utils', () => ({ getCssVariableValue: () => '#112233' }));
vi.mock('@/components/shared/Logo/Moonpay.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/shared/Widget/IFrame.vue', () => ({
  default: { props: ['src', 'allowedOrigins'], template: '<div class="iframe-widget" :data-src="src" />' },
}));
vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', async () => {
  const { dialogBaseStub } = await import('@tests/stubs/walletComponents');
  return { default: { ...dialogBaseStub, template: '<div><slot name="title" /><slot /><slot name="footer" /></div>' } };
});

beforeEach(() => {
  vi.clearAllMocks();
  translate.mockReset();
  createWidgetUrl.mockReset();
  moonpay.transactions = [];
  moonpay.currencies = [];
  moonpay.dialogVisibility = true;
  moonpay.pollingTimestamp = 0;
  moonpay.notificationKey = '';
  wallet.account = { address: '5FAKEADDRESS' };
  web3.isValidNetwork = true;
  settings.moonpayApiKey = 'first';
  settings.soraNetwork = 'main';
  settings.language = 'en';
  bridge.internalWallet.isLoggedIn.value = true;
  bridge.internalWallet.soraAddress.value = 'cn-first';
  bridge.walletConnect.evmAddress.value = '0xabc';
  bridgeTransaction.value = null;
  loading.value = false;
});
