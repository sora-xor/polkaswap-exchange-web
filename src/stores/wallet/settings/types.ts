import { IndexerType, Theme } from '@/lib/soraneo-wallet/src/consts';

import type { WalletPermissions, WalletAssetFilters } from '@/lib/soraneo-wallet/src/consts';
import type { Alert, ApiKeysObject, FilterOptions, IndexerState } from '@/lib/soraneo-wallet/src/types/common';
import type { Currency, CurrencyFields, FiatExchangeRateObject } from '@/lib/soraneo-wallet/src/types/currency';
import type { NetworkFeesObject } from '@/lib/substrate/sdk';
import type { NFTStorage } from 'nft.storage';
import type { Subscription } from 'rxjs';

export type SettingsState = {
  apiKeys: ApiKeysObject;
  alerts: Array<Alert>;
  allowTopUpAlert: boolean;
  isWalletLoaded: boolean;
  indexerType: IndexerType;
  indexers: Record<IndexerType, IndexerState>;
  sorametricsApiEndpoint: string;
  permissions: WalletPermissions;
  filters: WalletAssetFilters;
  allowFeePopup: boolean;
  /** Runtime network labels include custom networks as well as the standard SoraNetwork values. */
  soraNetwork: Nullable<string>;
  networkFees: NetworkFeesObject;
  shouldBalanceBeHidden: boolean;
  feeMultiplier: number;
  runtimeVersion: number;
  blockNumber: number;
  blockNumberSubscription: Nullable<Subscription>;
  feeMultiplierAndRuntimeSubscriptions: Nullable<Subscription>;
  nftStorage: Nullable<NFTStorage>;
  currency: Currency;
  currencies: Array<CurrencyFields>;
  fiatExchangeRateObject: FiatExchangeRateObject;
  exchangeRateUnsubFn: Nullable<VoidFunction>;
  assetsFilter: FilterOptions;
  isMSTAvailable: boolean;
  theme: Theme;
};
