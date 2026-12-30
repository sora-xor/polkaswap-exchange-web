import { Theme, WalletAssetFilters, WalletFilteringOptions, IndexerType } from '@/lib/soraneo-wallet/src/consts';
import { Currencies, DaiCurrency } from '@/lib/soraneo-wallet/src/consts/currencies';
import { Alert, ConnectionStatus, FilterOptions } from '@/lib/soraneo-wallet/src/types/common';
import { storage, runtimeStorage, settingsStorage } from '@/lib/soraneo-wallet/src/util/storage';
import { getAlertThreshold } from '@/stores/wallet/alerts';
import { parseStoredBoolean, parseStoredFiniteNumber, parseStoredJson } from '@/utils/storageParsing';
import { normalizeTheme } from './theme';

import type { SettingsState } from './types';
import type { NetworkFeesObject } from '@/lib/substrate/sdk/types';

const INDEXERS = [IndexerType.POLKASWAP] as const;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A malformed saved alert must not prevent the remaining alerts from loading. */
const isAlert = (value: unknown): value is Alert =>
  isPlainRecord(value) &&
  typeof value.token === 'string' &&
  value.token.trim().length > 0 &&
  typeof value.price === 'string' &&
  getAlertThreshold(value.price) !== null &&
  (value.type === 'drop' || value.type === 'raise') &&
  typeof value.once === 'boolean' &&
  (value.wasNotified === undefined || typeof value.wasNotified === 'boolean');

export function initialState(): SettingsState {
  const shouldBalanceBeHidden = storage.get('shouldBalanceBeHidden');
  // Older wallets saved uppercase DAI and XOR. Restore only supported picker keys.
  const savedCurrency = settingsStorage.get('currency')?.toLowerCase();
  const currency = Currencies.find(({ key }) => key === savedCurrency)?.key ?? DaiCurrency.key;
  const indexerType = settingsStorage.get('indexerType');
  const priceAlerts = settingsStorage.get('alerts');
  const alerts = parseStoredJson<unknown[]>(priceAlerts, [], Array.isArray).filter(isAlert);
  const feeMultiplier = runtimeStorage.get('feeMultiplier');
  const runtimeVersion = runtimeStorage.get('version');
  const allowFee = settingsStorage.get('allowFeePopup');
  const allowTopUpAlerts = settingsStorage.get('allowTopUpAlerts');
  const filters = storage.get('filters');
  const parsedFilters = parseStoredJson(filters, {} as Record<string, unknown>, isPlainRecord);
  const option = parsedFilters.option;
  const verifiedOnly = parsedFilters.verifiedOnly;
  const zeroBalance = parsedFilters.zeroBalance;
  const theme = normalizeTheme(settingsStorage.get('theme'));
  const activeIndexerType = INDEXERS.includes(indexerType as IndexerType) ? (indexerType as IndexerType) : INDEXERS[0];

  return {
    apiKeys: {},
    alerts,
    allowTopUpAlert: parseStoredBoolean(allowTopUpAlerts, false),
    indexerType: activeIndexerType,
    indexers: {
      [IndexerType.POLKASWAP]: {
        endpoint: '',
        status: ConnectionStatus.Loading,
      },
    },
    sorametricsApiEndpoint: '',
    isWalletLoaded: false,
    permissions: {
      addAssets: true,
      addLiquidity: true,
      bridgeAssets: true,
      createAssets: true,
      sendAssets: true,
      swapAssets: true,
      showAssetDetails: true,
    },
    filters: {
      option:
        typeof option === 'string' && Object.values(WalletFilteringOptions).includes(option as WalletFilteringOptions)
          ? (option as WalletFilteringOptions)
          : WalletFilteringOptions.All,
      verifiedOnly: typeof verifiedOnly === 'boolean' ? verifiedOnly : false,
      zeroBalance: typeof zeroBalance === 'boolean' ? zeroBalance : false,
    } as WalletAssetFilters,
    allowFeePopup: parseStoredBoolean(allowFee, true),
    soraNetwork: null,
    nftStorage: null,
    feeMultiplier: parseStoredFiniteNumber(feeMultiplier, 0, (value) => value >= 0),
    runtimeVersion: parseStoredFiniteNumber(runtimeVersion, 0, (value) => Number.isSafeInteger(value) && value >= 0),
    blockNumber: 0,
    blockNumberSubscription: null,
    feeMultiplierAndRuntimeSubscriptions: null,
    networkFees: {} as NetworkFeesObject,
    shouldBalanceBeHidden: parseStoredBoolean(shouldBalanceBeHidden, false),
    currency,
    currencies: [],
    fiatExchangeRateObject: { [DaiCurrency.key]: 1 },
    exchangeRateUnsubFn: null,
    assetsFilter: FilterOptions.All,
    isMSTAvailable: false,
    theme,
  };
}

const state = initialState();

export default state;
