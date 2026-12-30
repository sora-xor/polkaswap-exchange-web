import { computed, markRaw, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import debounce from 'lodash/debounce';
import { FPNumber } from '@/lib/substrate/math';
import { Operation, type HistoryItem, type NetworkFeesObject } from '@/lib/substrate/sdk/types';

import { DefaultPassphraseTimeout } from '@/consts';
import type { EditableAlertObject, WalletAssetFilters } from '@/consts';
import { Theme } from '@/consts/theme';
import { excludePoolXYKAssets } from '@/lib/substrate/sdk/assets';
import { api as walletApi } from '@/lib/soraneo-wallet/src/api';
import {
  accountIdBasedOperations,
  BLOCK_PRODUCE_TIME,
  MAX_ALERTS_NUMBER,
  RouteNames,
  SoraNetwork,
  Theme as WalletTheme,
  WalletFilteringOptions,
} from '@/lib/soraneo-wallet/src/consts';
import { getCurrenciesState } from '@/lib/soraneo-wallet/src/consts/currencies';
import { checkWallet, getAppWallets } from '@/lib/soraneo-wallet/src/services/wallet';
import { setWalletConnectProjectId } from '@/lib/soraneo-wallet/src/services/walletconnect/config';
import {
  beforeTransactionSign,
  NFT_BLACK_LIST_URL,
  WHITE_LIST_URL,
  formatAccountAddress,
} from '@/lib/soraneo-wallet/src/util';
import {
  getWalletCurrentParams,
  getWalletCurrentRoute,
  navigateWallet,
  syncWalletCurrentRoute,
} from '@/platform/wallet/navigation';
import { initialState as createAccountState } from '@/stores/wallet/account/state';
import { useWalletAssetVisibility } from '@/stores/wallet/assetVisibility';
import type { AccountState, VestedTransferParams } from '@/stores/wallet/account/types';
import { initialState as createSettingsState } from '@/stores/wallet/settings/state';
import { normalizeTheme } from '@/stores/wallet/settings/theme';
import type { SettingsState } from '@/stores/wallet/settings/types';
import { initialState as createTransactionsState } from '@/stores/wallet/transactions/state';
import type { TransactionsState } from '@/stores/wallet/transactions/types';
import {
  areLocalNetworkFeesOkay,
  DAI_CURRENCY_KEY,
  mapByAddress,
  resolveCurrencySymbol,
  resolveExchangeRate,
  resolveFirstReadyTransaction,
  resolveSelectedTransaction,
} from '@/stores/wallet/derived';
import { resolveWhitelist, resolveWhitelistIdsBySymbol } from '@/stores/wallet/whitelist';
import { clearAccountPassphrase, readAccountPassphrase, storeAccountPassphrase } from '@/stores/wallet/passphrase';
import {
  appendPinnedAssetAddress,
  normalizePinnedAssetAddresses,
  removeAddressBookEntry,
  removePinnedAssetAddress,
  setAddressBookEntry,
} from '@/stores/wallet/accountCollections';
import {
  mergeWalletApiKeys,
  resolveGoogleDriveOptions,
  resolveNftStorageOptions,
  resolveWalletConnectProjectId,
} from '@/stores/wallet/runtimeSettings';
import {
  prependPriceAlert,
  removePriceAlertAt,
  replacePriceAlert,
  setPriceAlertNotified,
} from '@/stores/wallet/alerts';
import { createNftStorage } from '@/stores/wallet/nftStorage';
import { IpfsStorage } from '@/lib/soraneo-wallet/src/util/ipfsStorage';
import { runtimeStorage, settingsStorage, storage } from '@/lib/soraneo-wallet/src/util/storage';
import { isAppStorageSource, loginApi, logoutApi, updateApiSigner } from '@/lib/soraneo-wallet/src/util/account';
import { sanitizeNftBlacklistPayload, sanitizeWhitelistPayload } from '@/lib/soraneo-wallet/src/util/security';
import type { ExternalHistoryParams } from '@/lib/soraneo-wallet/src/types/history';
import { resolvePreferredIndexer } from '@/stores/wallet/utils/indexers';
import { StatsCoreNotReadyError } from '@/lib/soraneo-wallet/src/services/indexer/coreRefresh';
import type { Book, Nullable } from '@/types/common';
import type { AppWallet } from '@/lib/soraneo-wallet/src/consts';
import type { TransactionSignVisibilityController } from '@/lib/soraneo-wallet/src/util';
import { resolveSorametricsApiEndpoint } from '@/utils/indexerEndpoint';
import { resolveVersionedStaticAssetUrl } from '@/utils/staticAssets';
import { fetchWhitelistText } from '@/utils/whitelistText';
import { parseStoredBoolean, parseStoredJson } from '@/utils/storageParsing';
import { waitForAccountPair } from '@/utils/walletReady';

import {
  type Alert,
  ConnectionStatus,
  FilterOptions,
  type IndexerState,
  type PolkadotJsAccount,
  type WhitelistIdsBySymbol,
} from '@/lib/soraneo-wallet/src/types/common';
import type { Currency, CurrencyFields, FiatExchangeRateObject } from '@/lib/soraneo-wallet/src/types/currency';
import type {
  AccountAsset,
  Asset,
  RegisteredAccountAsset,
  Whitelist,
  WhitelistArrayItem,
} from '@/lib/substrate/sdk/assets/types';

type AssetsTable = Record<string, Asset | RegisteredAccountAsset>;
type AccountAssetsTable = Record<string, AccountAsset>;
type FiatPriceObject = Record<string, string>;
type AlertsServiceModule = typeof import('@/lib/soraneo-wallet/src/services/alerts');
type CurrencyServiceModule = typeof import('@/lib/soraneo-wallet/src/services/currency');
type GoogleServicesModule = typeof import('@/lib/soraneo-wallet/src/services/google');
type IndexerServicesModule = typeof import('@/lib/soraneo-wallet/src/services/indexer');
type SorametricsServiceModule = typeof import('@/services/sorametrics');
type BridgeStoreModule = typeof import('@/stores/bridge');
type RxjsModule = typeof import('rxjs');
type CurrentIndexer = ReturnType<IndexerServicesModule['getCurrentIndexer']>;

const UPDATE_ACTIVE_TRANSACTIONS_INTERVAL = 2_000;
const UPDATE_ASSETS_TIMEOUT = BLOCK_PRODUCE_TIME * 3;
const ACCOUNT_ASSETS_RETRY_DELAYS = [1_000, 2_000, 4_000] as const;
/** Keeps account activity pages stable when an indexer changes its GraphQL defaults. */
const HISTORY_ELEMENTS_ORDER_BY_NEWEST = ['TIMESTAMP_DESC', 'ID_DESC'] as const;

/** Keeps malformed indexer totals from leaking into pagination state. */
const normalizeHistoryTotalCount = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;

const isNetworkFeesObject = (value: unknown): value is NetworkFeesObject =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((fee) => typeof fee === 'string' && /^\d+$/.test(fee));

// Older schedules could contain placeholder zeros for unsupported asset, referral or staking withdrawal calls.
const NETWORK_FEE_QUOTE_VERSION = 3;

type NetworkFeeCache = {
  quoteVersion: number;
  genesisHash: string;
  network: string | null;
  runtime: number;
  multiplier: number;
  fees: NetworkFeesObject;
};

/** Accept only schedules bound to the current quoting rules and chain identity. */
const isNetworkFeeCache = (value: unknown): value is NetworkFeeCache => {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<NetworkFeeCache>;
  return (
    record.quoteVersion === NETWORK_FEE_QUOTE_VERSION &&
    typeof record.genesisHash === 'string' &&
    (typeof record.network === 'string' || record.network === null) &&
    typeof record.runtime === 'number' &&
    typeof record.multiplier === 'number' &&
    isNetworkFeesObject(record.fees)
  );
};

let indexerServicesModulePromise: Promise<IndexerServicesModule> | null = null;
let alertsServiceModulePromise: Promise<AlertsServiceModule> | null = null;
let currencyServiceModulePromise: Promise<CurrencyServiceModule> | null = null;
let googleServicesModulePromise: Promise<GoogleServicesModule> | null = null;
let rxjsModulePromise: Promise<RxjsModule> | null = null;
let sorametricsServiceModulePromise: Promise<SorametricsServiceModule> | null = null;
let bridgeStoreModulePromise: Promise<BridgeStoreModule> | null = null;

/** Lazily cancels account-owned bridge work before the wallet identity changes. */
const cancelAccountBoundBridgeTasks = async (): Promise<void> => {
  try {
    bridgeStoreModulePromise ??= import('@/stores/bridge');
    const { useBridgeStore } = await bridgeStoreModulePromise;
    await useBridgeStore().cancelAccountBoundTasks();
  } catch (error) {
    console.warn('[Wallet]: Unable to cancel account-bound bridge tracking', error);
  }
};

/**
 * Loads browser notification alert code only when alert subscriptions or
 * deposit notifications need it.
 */
const loadAlertsApiService = async (): Promise<AlertsServiceModule['default']> => {
  alertsServiceModulePromise ??= import('@/lib/soraneo-wallet/src/services/alerts');
  const { default: alertsApiService } = await alertsServiceModulePromise;
  return alertsApiService;
};

/**
 * Loads the fiat exchange-rate service only after indexer subscriptions start.
 */
const loadCurrencyExchangeRateService = async (): Promise<CurrencyServiceModule['CurrencyExchangeRateService']> => {
  currencyServiceModulePromise ??= import('@/lib/soraneo-wallet/src/services/currency');
  const { CurrencyExchangeRateService } = await currencyServiceModulePromise;
  return CurrencyExchangeRateService;
};

/**
 * Loads Google Drive backup support only when Google API credentials are present.
 */
const loadGoogleDriveStorage = async (): Promise<GoogleServicesModule['GDriveStorage']> => {
  googleServicesModulePromise ??= import('@/lib/soraneo-wallet/src/services/google');
  const { GDriveStorage } = await googleServicesModulePromise;
  return GDriveStorage;
};

/**
 * Loads RxJS combination helpers for network-fee/runtime subscriptions on demand.
 */
const loadRxjs = (): Promise<RxjsModule> => {
  rxjsModulePromise ??= import('rxjs');
  return rxjsModulePromise;
};

/**
 * Defers Polkaswap indexer and GraphQL client code until an indexer-backed
 * wallet action actually needs it.
 */
const loadIndexerServices = (): Promise<IndexerServicesModule> => {
  indexerServicesModulePromise ??= import('@/lib/soraneo-wallet/src/services/indexer');
  return indexerServicesModulePromise;
};

/**
 * Loads Sorametrics REST helpers only when the explicit alternative endpoint is configured.
 */
const loadSorametricsServices = (): Promise<SorametricsServiceModule> => {
  sorametricsServiceModulePromise ??= import('@/services/sorametrics');
  return sorametricsServiceModulePromise;
};

/**
 * Resolves the active indexer descriptor from the lazily loaded service module.
 */
const getCurrentIndexerService = async (): Promise<CurrentIndexer> => {
  const { getCurrentIndexer } = await loadIndexerServices();
  return getCurrentIndexer();
};

const defaultFilters: WalletAssetFilters = {
  option: WalletFilteringOptions.All,
  verifiedOnly: false,
  zeroBalance: false,
};

/**
 * Pinia-backed wallet facade that owns wallet state locally and exposes
 * stable wallet state/getters to the rest of the app.
 */
export const useWalletStore = defineStore('wallet', () => {
  const accountState = ref<AccountState>(createAccountState());
  const settingsState = ref<SettingsState>(createSettingsState());
  const transactionsState = ref<TransactionsState>(createTransactionsState());

  let storageUpdatesSubscription: ReturnType<typeof debounce> | null = null;
  let assetsSubscriptionId = 0;
  let cancelAssetsRead: VoidFunction | null = null;
  let alertsSubscriptionId = 0;
  let accountAssetsLoadingRequestId = 0;
  let cancelAccountAssetsRetry: VoidFunction | null = null;
  let accountAssetsOwnerAddress = '';
  // Rendered snapshots survive disconnects even when the SDK's account cache is cleared.
  let accountAssetsSnapshotOwnerAddress = '';
  let accountTransitionId = 0;
  let accountTransition: Promise<void> = Promise.resolve();
  let externalHistorySubscriptionId = 0;
  let externalHistoryRequestId = 0;
  let fiatPriceSubscriptionId = 0;
  let feeSubscriptionId = 0;
  let pendingMstSubscriptionId = 0;

  const address = computed(() => accountState.value.address ?? '');
  const soraAddress = computed(() => address.value);
  const account = computed<Nullable<PolkadotJsAccount>>(() => {
    const { address, name, source } = accountState.value;

    if (!(address && source)) {
      return null;
    }

    return {
      address,
      name,
      source: source as AppWallet,
    };
  });
  const isLoggedIn = computed(() => Boolean(accountState.value.address && accountState.value.source));
  const whitelist = computed<Whitelist>(() => resolveWhitelist(accountState.value.whitelistArray, walletApi.assets));
  const whitelistIdsBySymbol = computed<WhitelistIdsBySymbol>(() =>
    resolveWhitelistIdsBySymbol(accountState.value.whitelistArray, walletApi.assets)
  );
  const assets = computed(() => (accountState.value.assets ?? []) as AccountAsset[]);
  const accountAssets = computed(() => accountState.value.accountAssets ?? []);
  const accountAssetsLoading = computed(() => Boolean(accountState.value.accountAssetsLoading));
  const accountAssetsLoaded = computed(() => Boolean(accountState.value.accountAssetsLoaded));
  const fiatPriceObject = computed(() => (accountState.value.fiatPriceObject ?? {}) as FiatPriceObject);
  const assetsDataTable = computed<AssetsTable>(() => mapByAddress((accountState.value.assets ?? []) as Asset[]));
  const accountAssetsAddressTable = computed<AccountAssetsTable>(() =>
    mapByAddress(accountState.value.accountAssets ?? [])
  );
  const pinnedAssets = computed(() => accountState.value.pinnedAssets ?? []);
  /** Share a single membership index across wallet ordering and token selection. */
  const pinnedAssetAddresses = computed<ReadonlySet<string>>(() => new Set(pinnedAssets.value));
  const isAssetPinned = (asset: Pick<Asset, 'address'>): boolean =>
    Boolean(asset && pinnedAssetAddresses.value.has(asset.address));
  const assetsToNotifyQueue = computed<WhitelistArrayItem[]>(() => accountState.value.assetsToNotifyQueue ?? []);
  const availableWallets = computed(() => accountState.value.availableWallets ?? []);
  const accountSource = computed(() => (accountState.value.source as Nullable<AppWallet>) ?? null);
  const source = computed(() => accountSource.value);
  const book = computed<Book>(() => ({ ...(accountState.value.book ?? {}) }));
  const currentRoute = computed<Nullable<string>>(() => getWalletCurrentRoute());
  const isExternal = computed(() => Boolean(accountState.value.isExternal));
  const isDesktop = computed(() => Boolean(accountState.value.isDesktop));
  const isMST = computed(() => Boolean(accountState.value.isMST));
  const isMstAccount = computed(() => Boolean(accountState.value.isMST));
  const isMstAddressExist = computed(() => Boolean(accountState.value.isMstAddressExist));
  const blacklist = computed(() => accountState.value.blacklistArray ?? []);
  // The SDK expects a mutable array. Copy each readonly list once, outside the per-asset filter.
  const sdkBlacklist = computed(() => [...blacklist.value]);
  const shouldBalanceBeHidden = computed(() => Boolean(settingsState.value.shouldBalanceBeHidden));
  const apiKeys = computed(() => ({ ...(settingsState.value.apiKeys ?? {}) }) as Record<string, string>);
  const moonpayApiKey = computed(() => settingsState.value.apiKeys?.moonpay ?? '');
  const currency = computed(() => settingsState.value.currency);
  const libraryTheme = computed(() => normalizeTheme(settingsState.value.theme));
  const theme = computed(() => (libraryTheme.value === WalletTheme.Dark ? Theme.DARK : Theme.LIGHT));
  const currencySymbol = computed(() =>
    resolveCurrencySymbol(settingsState.value.currency, settingsState.value.currencies)
  );
  const fiatExchangeRateObject = computed<FiatExchangeRateObject>(() => ({
    [DAI_CURRENCY_KEY]: 1,
    ...(settingsState.value.fiatExchangeRateObject ?? {}),
  }));
  const exchangeRate = computed(() => resolveExchangeRate(settingsState.value, accountState.value));
  const networkFees = computed(() => (settingsState.value.networkFees ?? {}) as NetworkFeesObject);
  const blockNumber = computed(() => Number(settingsState.value.blockNumber ?? 0));
  const isWalletLoaded = computed(() => Boolean(settingsState.value.isWalletLoaded));
  const allowFeePopup = computed(() => Boolean(settingsState.value.allowFeePopup));
  const permissions = computed(() => settingsState.value.permissions);
  const filters = computed(() => (settingsState.value.filters as WalletAssetFilters) ?? defaultFilters);
  const assetsFilter = computed(() => settingsState.value.assetsFilter ?? FilterOptions.All);
  const currencies = computed(() => (settingsState.value.currencies ?? []) as CurrencyFields[]);
  const alerts = computed(() => (settingsState.value.alerts ?? []) as Alert[]);
  const allowTopUpAlert = computed(() => Boolean(settingsState.value.allowTopUpAlert));
  const indexers = computed(() => (settingsState.value.indexers ?? {}) as Record<string, IndexerState>);
  const indexerType = computed(() => (settingsState.value.indexerType as Nullable<string>) ?? null);
  const sorametricsApiEndpoint = computed(() => settingsState.value.sorametricsApiEndpoint ?? '');
  const nftStorage = computed(() => settingsState.value.nftStorage ?? null);
  const activeTransactions = computed<HistoryItem[]>(() =>
    transactionsState.value.activeTxsIds
      .map((id) => transactionsState.value.history[id])
      .filter((transaction): transaction is HistoryItem => Boolean(transaction))
  );
  const history = computed(() => transactionsState.value.history ?? {});
  const externalHistory = computed(() => transactionsState.value.externalHistory ?? {});
  const externalHistoryUpdates = computed(() => transactionsState.value.externalHistoryUpdates ?? {});
  const externalHistoryTotal = computed(() => Number(transactionsState.value.externalHistoryTotal ?? 0));
  const firstReadyTransaction = computed(() => resolveFirstReadyTransaction(transactionsState.value));
  const selectedTransaction = computed(() => resolveSelectedTransaction(transactionsState.value));
  const pendingMstTransactions = computed(() => transactionsState.value.pendingMstTransactions ?? []);
  const isSignTxDialogVisible = computed(() => Boolean(transactionsState.value.isSignTxDialogVisible));
  const isSignTxDialogDisabled = computed(() => Boolean(transactionsState.value.isSignTxDialogDisabled));
  const isConfirmTxDialogDisabled = computed(() => Boolean(transactionsState.value.isConfirmTxDialogDisabled));
  const accountPasswordTimeout = computed(() =>
    Number(accountState.value.accountPasswordTimeout ?? DefaultPassphraseTimeout)
  );
  const accountPasswordTimestamp = computed(
    () => (accountState.value.accountPasswordTimestamp ?? {}) as Record<string, Nullable<number>>
  );
  const isMstWarningVisible = computed(() => Boolean(settingsState.value.isMSTAvailable));
  const isMSTAvailable = computed(() => Boolean(settingsState.value.isMSTAvailable));
  const soraNetwork = computed(() => settingsState.value.soraNetwork ?? null);
  const { hiddenAssetAddresses, setAssetHidden } = useWalletAssetVisibility(address, soraNetwork);
  const formatWalletAddress = (nextAddress: string, isFormatted?: boolean): string =>
    walletApi.formatAddress(nextAddress, isFormatted);
  const getPassword = (accountAddress: string): Nullable<string> => {
    return readAccountPassphrase(accountState.value, accountAddress, formatWalletAddress);
  };
  const isConnectedAccount = (nextAccount: PolkadotJsAccount): boolean => {
    if (!nextAccount) {
      return false;
    }

    return (
      formatAccountAddress(nextAccount.address) === accountState.value.address &&
      nextAccount.name === accountState.value.name &&
      nextAccount.source === accountState.value.source
    );
  };

  const resetExchangeRateSubscription = (): void => {
    settingsState.value.exchangeRateUnsubFn?.();
    settingsState.value.exchangeRateUnsubFn = null;
  };

  const handleExchangeRatesSuccess = (newRates: FiatExchangeRateObject): void => {
    updateFiatExchangeRates(newRates);
    settingsState.value.currencies = getCurrenciesState(true);
  };

  const handleExchangeRatesError = (): void => {
    updateFiatExchangeRates({});
    settingsState.value.currencies = getCurrenciesState(false);
  };

  /**
   * Publishes wallet-owned snapshots so raw SDK mutations invalidate nested
   * Vue balance computations and cannot change an earlier rendered snapshot.
   */
  const setAccountAssets = (value: AccountAsset[]): void => {
    accountAssetsSnapshotOwnerAddress = value.length ? address.value : '';
    accountState.value.accountAssets = value.map((asset) => ({
      ...asset,
      ...(asset.balance ? { balance: { ...asset.balance } } : {}),
    }));
  };

  /** Updates the account asset hydration flag used by wallet account loading UI. */
  const setAccountAssetsLoading = (value: boolean): void => {
    accountState.value.accountAssetsLoading = value;
  };

  /** Tracks whether the active account asset list is settled enough to show a real empty state. */
  const setAccountAssetsLoaded = (value: boolean): void => {
    accountState.value.accountAssetsLoaded = value;
  };

  const setAssets = (value: Asset[]): void => {
    accountState.value.assets = value;
  };

  const setAvailableWallets = (wallets: unknown[]): void => {
    accountState.value.availableWallets = wallets as AccountState['availableWallets'];
  };

  /** Release the pending inventory read as well as the live registration stream. */
  const resetAssetsSubscription = (): void => {
    assetsSubscriptionId += 1;
    cancelAssetsRead?.();
    cancelAssetsRead = null;
    accountState.value.assetsSubscription?.();
    accountState.value.assetsSubscription = null;
  };

  /** A replacement connection owns both the snapshot and any subsequently registered assets. */
  const subscribeOnAssets = async (): Promise<void> => {
    resetAssetsSubscription();
    const subscriptionId = assetsSubscriptionId;
    const isCurrent = (): boolean => subscriptionId === assetsSubscriptionId;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const allAssets = await Promise.race([
        walletApi.assets.getAssets(true, whitelist.value, sdkBlacklist.value),
        new Promise<null>((resolve, reject) => {
          cancelAssetsRead = () => resolve(null);
          timeout = setTimeout(() => reject(new Error('Request Timeout')), UPDATE_ASSETS_TIMEOUT);
        }),
      ]);
      if (!isCurrent() || !allAssets) return;
      setAssets(excludePoolXYKAssets(allAssets));
    } finally {
      clearTimeout(timeout);
      if (isCurrent()) cancelAssetsRead = null;
    }

    const indexer = await getCurrentIndexerService();
    if (!isCurrent()) return;
    const subscription = indexer.services.explorer.asset.createNewAssetsSubscription((newAssets) => {
      if (!isCurrent() || !newAssets.length) {
        return;
      }

      const assetsToAdd = newAssets.filter((asset) => !(asset.address in assetsDataTable.value));

      if (assetsToAdd.length) {
        setAssets([...(accountState.value.assets as Asset[]), ...assetsToAdd]);
      }
    }, console.error);

    if (isCurrent()) accountState.value.assetsSubscription = subscription;
    else subscription();
  };

  /** Cancels pending account hydration and live callbacks before detaching the SDK subscriptions. */
  const resetAccountAssetsSubscription = (clearSdkAccountAssets = true): void => {
    accountAssetsLoadingRequestId += 1;
    cancelAccountAssetsRetry?.();
    cancelAccountAssetsRetry = null;
    setAccountAssetsLoading(false);
    setAccountAssetsLoaded(false);

    if (accountState.value.accountAssetsSubscription) {
      accountState.value.accountAssetsSubscription.unsubscribe();
      accountState.value.accountAssetsSubscription = null;
    }

    if (clearSdkAccountAssets) {
      walletApi.assets.clearAccountAssets();
      accountAssetsOwnerAddress = '';
    }
  };

  const syncAccountAssetsFromApi = (): void => {
    const blocked = sdkBlacklist.value;
    setAccountAssets(
      walletApi.assets.accountAssets.filter((asset) => !walletApi.assets.isNftBlacklisted(asset, blocked))
    );
  };

  /** Backs off transient node failures while allowing a newer account or reset to cancel the wait. */
  const waitForAccountAssetsRetry = (delay: number): Promise<boolean> =>
    new Promise((resolve) => {
      const timeout = setTimeout(() => {
        cancelAccountAssetsRetry = null;
        resolve(true);
      }, delay);
      cancelAccountAssetsRetry = () => {
        clearTimeout(timeout);
        resolve(false);
      };
    });

  /** Rebuilds live asset snapshots, clearing balances before a confirmed account-owner change. */
  const subscribeOnAccountAssets = async (): Promise<void> => {
    const activeAddress = address.value;

    if (accountAssetsSnapshotOwnerAddress && accountAssetsSnapshotOwnerAddress !== activeAddress) {
      setAccountAssets([]);
    }

    resetAccountAssetsSubscription(!activeAddress || accountAssetsOwnerAddress !== activeAddress);
    const loadingRequestId = accountAssetsLoadingRequestId;
    const isCurrentRequest = (): boolean =>
      accountAssetsLoadingRequestId === loadingRequestId && address.value === activeAddress && isLoggedIn.value;

    if (!isLoggedIn.value) {
      accountAssetsOwnerAddress = '';
      setAccountAssetsLoading(false);
      return;
    }

    setAccountAssetsLoading(true);
    let hydrated = false;

    try {
      await waitForAccountPair(async () => {
        if (!isCurrentRequest()) {
          return;
        }

        for (let attempt = 0; ; attempt += 1) {
          try {
            await walletApi.assets.updateAccountAssets();
            break;
          } catch (error) {
            if (!isCurrentRequest()) return;
            const delay = ACCOUNT_ASSETS_RETRY_DELAYS[attempt];
            if (delay === undefined) throw error;
            if (!(await waitForAccountAssetsRetry(delay)) || !isCurrentRequest()) return;
          }
        }

        if (!isCurrentRequest()) {
          return;
        }

        accountAssetsOwnerAddress = activeAddress;
        syncAccountAssetsFromApi();

        // Subscribe only after the SDK finishes rebuilding its account asset list;
        // interim balanceUpdated emissions can contain partial zero-balance snapshots.
        const subscription = walletApi.assets.balanceUpdated.subscribe(() => {
          if (!isCurrentRequest()) {
            return;
          }

          syncAccountAssetsFromApi();
        });

        if (isCurrentRequest()) {
          accountState.value.accountAssetsSubscription = subscription;
          hydrated = true;
        } else {
          subscription.unsubscribe();
        }
      });
    } catch {
      if (isCurrentRequest() && !accountState.value.accountAssets.length) {
        setAccountAssets([]);
      }
    } finally {
      if (accountAssetsLoadingRequestId === loadingRequestId) {
        setAccountAssetsLoaded(hydrated && isCurrentRequest());
        setAccountAssetsLoading(false);
      }
    }
  };

  const syncAccountHistory = (): void => {
    transactionsState.value.history = Object.freeze({ ...walletApi.history });
  };

  const getHistory = (): void => {
    syncAccountHistory();
  };

  const setExternalHistory = (history: TransactionsState['externalHistory']): void => {
    transactionsState.value.externalHistory = Object.freeze({ ...history });
  };

  const setExternalHistoryUpdates = (history: TransactionsState['externalHistoryUpdates']): void => {
    transactionsState.value.externalHistoryUpdates = Object.freeze({ ...history });
  };

  const setExternalHistoryTotal = (total = 0): void => {
    transactionsState.value.externalHistoryTotal = total;
  };

  const removeHistoryByIds = (ids: string[]): void => {
    transactionsState.value.activeTxsIds = transactionsState.value.activeTxsIds.filter((txId) => !ids.includes(txId));
    walletApi.removeHistory(...ids);
  };

  const setTxDetailsId = (id: string): void => {
    transactionsState.value.selectedTxId = id;
  };

  const resetTxDetailsId = (): void => {
    transactionsState.value.selectedTxId = null;
  };

  const saveExternalHistoryUpdates = (flag: boolean): void => {
    transactionsState.value.saveExternalHistoryUpdates = flag;
  };

  const resetExternalHistory = (): void => {
    externalHistoryRequestId += 1;
    transactionsState.value.externalHistory = {};
    transactionsState.value.externalHistoryUpdates = {};
    transactionsState.value.externalHistoryTotal = 0;
  };

  const resetExternalHistorySubscription = (): void => {
    externalHistorySubscriptionId += 1;
    transactionsState.value.externalHistorySubscription?.();
    transactionsState.value.externalHistorySubscription = null;
  };

  const subscribeOnExternalHistory = async (): Promise<void> => {
    resetExternalHistorySubscription();
    const subscriptionId = externalHistorySubscriptionId;
    const activeAddress = address.value;
    const isCurrentSubscription = (): boolean =>
      subscriptionId === externalHistorySubscriptionId && address.value === activeAddress && isLoggedIn.value;

    if (!(isLoggedIn.value && address.value)) {
      return;
    }

    try {
      const indexer = await getCurrentIndexerService();
      if (!isCurrentSubscription()) return;
      const subscription = indexer.services.explorer.account.createHistorySubscription(
        activeAddress,
        async (transaction) => {
          if (!isCurrentSubscription()) return;
          let historyItem: Nullable<HistoryItem>;

          try {
            historyItem = await indexer.services.dataParser.parseTransactionAsHistoryItem(transaction);
          } catch (error) {
            console.warn('[wallet] Failed to parse indexer history update', error);
            return;
          }

          if (!isCurrentSubscription() || typeof historyItem?.id !== 'string') return;

          const id = historyItem.id.trim();
          if (!id) {
            return;
          }

          const normalizedHistoryItem = historyItem.id === id ? historyItem : { ...historyItem, id };

          if ([Operation.EthBridgeIncoming, Operation.EthBridgeOutgoing].includes(normalizedHistoryItem.type)) {
            return;
          }

          if (id in walletApi.history) {
            removeHistoryByIds([id]);
            syncAccountHistory();
          }

          if (transactionsState.value.saveExternalHistoryUpdates && !(id in transactionsState.value.externalHistory)) {
            transactionsState.value.externalHistoryUpdates = Object.freeze({
              ...transactionsState.value.externalHistoryUpdates,
              [id]: normalizedHistoryItem,
            });
          }

          if (
            accountIdBasedOperations.includes(normalizedHistoryItem.type) &&
            normalizedHistoryItem.to === account.value?.address &&
            normalizedHistoryItem.assetAddress
          ) {
            const asset = whitelist.value[normalizedHistoryItem.assetAddress];

            if (asset && settingsState.value.allowTopUpAlert) {
              setAssetToNotify(asset as WhitelistArrayItem);
            }
          }
        }
      );

      if (isCurrentSubscription()) {
        transactionsState.value.externalHistorySubscription = subscription;
      } else {
        subscription();
      }
    } catch (error) {
      console.error(error);
    }
  };

  /** Return the IDs on this participant page, including cached rows and excluding filtered or invalid ones. */
  const getExternalHistory = async ({
    address = '',
    assetAddress = '',
    pageAmount = 8,
    page = 1,
    query = {},
  }: ExternalHistoryParams = {}): Promise<string[] | undefined> => {
    const requestId = externalHistoryRequestId;
    const activeAddress = accountState.value.address;
    const isCurrentRequest = (): boolean =>
      requestId === externalHistoryRequestId && accountState.value.address === activeAddress;
    const indexer = await getCurrentIndexerService();
    if (!isCurrentRequest()) return;
    const operations = indexer.services.dataParser.supportedOperations;
    const filter = indexer.historyElementsFilter({
      assetAddress,
      operations,
      query,
    });
    const variables = {
      filter,
      first: pageAmount,
      offset: pageAmount * (page - 1),
      orderBy: HISTORY_ELEMENTS_ORDER_BY_NEWEST,
    };

    try {
      const response = await indexer.services.explorer.account.getAccountHistory(address, variables);

      if (!response || !isCurrentRequest()) {
        return;
      }

      const { nodes, totalCount } = response;
      const buffer: Record<string, HistoryItem> = {};
      const pageIds = new Set<string>();
      const removeInternalIds: string[] = [];
      const removeExternalUpdatesIds: string[] = [];
      const historyNodes = Array.isArray(nodes) ? nodes : [];

      for (const transaction of historyNodes) {
        const id = typeof transaction?.id === 'string' ? transaction.id.trim() : '';

        if (!id || pageIds.has(id)) continue;
        if (Object.hasOwn(transactionsState.value.externalHistory, id)) {
          pageIds.add(id);
          continue;
        }

        let historyItem: Nullable<HistoryItem>;

        try {
          historyItem = await indexer.services.dataParser.parseTransactionAsHistoryItem(transaction as never);
        } catch (error) {
          console.warn('[wallet] Failed to parse indexer history item', error);
          continue;
        }

        if (!isCurrentRequest()) return;

        if (typeof historyItem?.id !== 'string' || historyItem.id.trim() !== id) {
          continue;
        }

        buffer[id] = historyItem.id === id ? historyItem : { ...historyItem, id };
        pageIds.add(id);

        if (id in walletApi.history) {
          removeInternalIds.push(id);
        }

        if (id in transactionsState.value.externalHistoryUpdates) {
          removeExternalUpdatesIds.push(id);
        }
      }

      if (!isCurrentRequest()) return;

      if (removeInternalIds.length) {
        removeHistoryByIds(removeInternalIds);
      }

      if (removeExternalUpdatesIds.length) {
        const nextExternalHistoryUpdates = { ...transactionsState.value.externalHistoryUpdates };

        removeExternalUpdatesIds.forEach((id) => {
          delete nextExternalHistoryUpdates[id];
        });

        setExternalHistoryUpdates(nextExternalHistoryUpdates);
      }

      setExternalHistory({
        ...transactionsState.value.externalHistory,
        ...buffer,
      });
      setExternalHistoryTotal(normalizeHistoryTotalCount(totalCount));
      return [...pageIds];
    } catch (error) {
      console.error(error);
    }
  };

  const setFiatPriceObject = (value: FiatPriceObject): void => {
    accountState.value.fiatPriceObject = Object.freeze(value);
  };

  const updateFiatPriceObject = (value?: FiatPriceObject): void => {
    if (!value) {
      return;
    }

    const nextValue = Object.freeze({ ...(accountState.value.fiatPriceObject || {}), ...value });

    accountState.value.fiatPriceObject = nextValue;
    // An unrelated tick must not trigger a new alert against a cached quote.
    accountState.value.alertSubject?.next(value);
  };

  const clearFiatPriceObject = (): void => {
    accountState.value.fiatPriceObject = {};
  };

  const resetFiatPriceSubscription = (): void => {
    fiatPriceSubscriptionId += 1;
    accountState.value.fiatPriceSubscription?.();
    accountState.value.fiatPriceSubscription = null;
  };

  // A source can disappear without a replacement subscription being started.
  watch(
    [soraNetwork, indexerType, () => (indexerType.value ? indexers.value[indexerType.value]?.endpoint : null)],
    () => {
      resetFiatPriceSubscription();
      clearFiatPriceObject();
      resetExternalHistorySubscription();
      resetExternalHistory();
    },
    { flush: 'sync' }
  );

  /** Read one snapshot, keeping unavailable exact quotes out of the alternative price feed. */
  const getFiatPriceObjectUsingIndexer = async (
    indexer: CurrentIndexer,
    isCurrent: () => boolean
  ): Promise<Nullable<FiatPriceObject>> => {
    try {
      const data = await indexer.services.explorer.price.getFiatPriceObject();
      if (data) return data;
    } catch (error) {
      if (!isCurrent() || error instanceof StatsCoreNotReadyError) return null;
      console.warn('[wallet] Polkaswap indexer fiat prices are unavailable.', error);
    }

    const endpoint = sorametricsApiEndpoint.value;
    if (!endpoint || !isCurrent()) return null;

    try {
      const { fetchSorametricsTokenPrices } = await loadSorametricsServices();
      if (!isCurrent() || endpoint !== sorametricsApiEndpoint.value) return null;
      const prices = await fetchSorametricsTokenPrices(endpoint);
      return endpoint === sorametricsApiEndpoint.value ? prices : null;
    } catch (error) {
      console.warn('[wallet] Sorametrics fiat prices are unavailable.', error);
      return null;
    }
  };

  /** The exact stream supplies the full priced set, including removals since the last block. */
  const replaceIndexerPrices = (prices: Nullable<FiatPriceObject>): void => {
    setFiatPriceObject(prices ?? {});
    accountState.value.alertSubject?.next(accountState.value.fiatPriceObject);
  };

  /** A missing stream payload can trigger a read that finishes after a newer price frame. */
  const getFiatPriceUpdatesUsingIndexer = async (indexer: CurrentIndexer, isCurrent: () => boolean): Promise<void> => {
    try {
      let complete = false;
      const data = await indexer.services.explorer.price.getFiatPriceUpdates(false, (prices) => {
        complete = true;
        if (isCurrent()) replaceIndexerPrices(prices);
      });

      if (isCurrent() && !complete && data) updateFiatPriceObject(data);
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof StatsCoreNotReadyError) clearFiatPriceObject();
      else console.warn('[wallet] Polkaswap indexer fiat prices are unavailable.', error);
    }
  };

  /** Own the initial read, stream and any follow-up reads under the same subscription. */
  const subscribeOnFiatPrice = async (): Promise<void> => {
    resetFiatPriceSubscription();
    const subscriptionId = fiatPriceSubscriptionId;
    const isCurrent = (): boolean => subscriptionId === fiatPriceSubscriptionId;

    const indexer = await getCurrentIndexerService();
    if (!isCurrent()) return;
    const initial = await getFiatPriceObjectUsingIndexer(indexer, isCurrent);
    if (!isCurrent()) return;
    setFiatPriceObject(initial ?? {});

    let revision = 0;
    const subscription = indexer.services.explorer.price.createFiatPriceSubscription(
      (priceObject, complete) => {
        if (!isCurrent()) return;
        const frame = ++revision;
        if (complete) {
          replaceIndexerPrices(priceObject);
        } else if (priceObject) {
          updateFiatPriceObject(priceObject);
        } else {
          void getFiatPriceUpdatesUsingIndexer(indexer, () => isCurrent() && frame === revision);
        }
      },
      () => undefined
    );

    if (isCurrent()) accountState.value.fiatPriceSubscription = subscription;
    else subscription();
  };

  const resetAlertsSubscription = (): void => {
    alertsSubscriptionId += 1;
    accountState.value.alertSubject?.unsubscribe();
    accountState.value.alertSubject = null;
  };

  /** Prevent a delayed service import from restoring alerts after teardown. */
  const subscribeOnAlerts = async (): Promise<void> => {
    resetAlertsSubscription();
    const subscriptionId = alertsSubscriptionId;
    const alertsApiService = await loadAlertsApiService();
    if (subscriptionId !== alertsSubscriptionId) return;
    accountState.value.alertSubject = markRaw(alertsApiService.createPriceAlertSubscription());
  };

  const resetBlockNumberSubscription = (): void => {
    settingsState.value.blockNumberSubscription?.unsubscribe();
    settingsState.value.blockNumberSubscription = null;
  };

  const subscribeOnBlockNumber = (): void => {
    resetBlockNumberSubscription();

    const subscription = walletApi.system.getBlockNumberObservable().subscribe((nextBlockNumber) => {
      settingsState.value.blockNumber = nextBlockNumber;
    });

    settingsState.value.blockNumberSubscription = subscription;
  };

  /** A previous connection's fee schedule must not be displayed during a refresh. */
  const clearNetworkFees = (): void => {
    walletApi.NetworkFee = { ...walletApi.staticNetworkFeeDefaults };
    settingsState.value.networkFees = {} as NetworkFeesObject;
  };

  const resetFeeMultiplierAndRuntimeSubscriptions = (): void => {
    feeSubscriptionId += 1;
    settingsState.value.feeMultiplierAndRuntimeSubscriptions?.unsubscribe();
    settingsState.value.feeMultiplierAndRuntimeSubscriptions = null;
    clearNetworkFees();
  };

  watch(soraNetwork, resetFeeMultiplierAndRuntimeSubscriptions, { flush: 'sync' });

  /** Only the current runtime and multiplier on the originating chain may publish fees. */
  const subscribeOnFeeMultiplierAndRuntime = async (): Promise<void> => {
    resetFeeMultiplierAndRuntimeSubscriptions();
    const subscriptionId = feeSubscriptionId;
    const network = soraNetwork.value;
    const chain = walletApi.connection?.api;
    const genesisHash = chain?.genesisHash?.toString().toLowerCase() ?? '';
    const isActive = (): boolean =>
      subscriptionId === feeSubscriptionId &&
      chain === walletApi.connection?.api &&
      genesisHash === (chain?.genesisHash?.toString().toLowerCase() ?? '');

    const { combineLatest } = await loadRxjs();
    if (!isActive()) return;
    let revision = 0;
    const subscription = combineLatest([
      walletApi.system.getRuntimeVersionObservable(),
      walletApi.system.getNetworkFeeMultiplierObservable(),
    ]).subscribe(async ([runtime, multiplier]) => {
      if (!isActive()) return;
      const frame = ++revision;
      const isCurrent = (): boolean => isActive() && frame === revision;
      const cacheable =
        /^0x[\da-f]{64}$/.test(genesisHash) &&
        runtime !== null &&
        Number.isSafeInteger(runtime) &&
        runtime > 0 &&
        Number.isFinite(multiplier) &&
        multiplier >= 0;
      const cached = cacheable
        ? parseStoredJson<NetworkFeeCache | null>(runtimeStorage.get('networkFees'), null, isNetworkFeeCache)
        : null;

      const cacheHit =
        cached &&
        cached.genesisHash === genesisHash &&
        cached.network === network &&
        cached.runtime === runtime &&
        cached.multiplier === multiplier &&
        areLocalNetworkFeesOkay(cached.fees, walletApi.staticNetworkFeeDefaults);
      if (cacheHit) {
        walletApi.NetworkFee = cached.fees;
      } else {
        clearNetworkFees();
        await walletApi.calcStaticNetworkFees(isCurrent);
        if (!isCurrent()) return;
      }

      const fees = { ...walletApi.NetworkFee };
      settingsState.value.networkFees = fees;
      settingsState.value.feeMultiplier = multiplier;
      settingsState.value.runtimeVersion = runtime ?? 0;

      if (cacheable && !cacheHit && areLocalNetworkFeesOkay(fees, walletApi.staticNetworkFeeDefaults)) {
        // Read one bound record on reconnect, even if another tab updates the legacy metadata keys.
        runtimeStorage.set(
          'networkFees',
          JSON.stringify({ quoteVersion: NETWORK_FEE_QUOTE_VERSION, network, genesisHash, runtime, multiplier, fees })
        );
        runtimeStorage.set('feeMultiplier', multiplier);
        runtimeStorage.set('version', runtime);
      }
    });

    if (isActive()) settingsState.value.feeMultiplierAndRuntimeSubscriptions = subscription;
    else subscription.unsubscribe();
  };

  const resetAccountState = (): void => {
    const nextAccountState = createAccountState();
    accountAssetsSnapshotOwnerAddress = '';

    nextAccountState.whitelistArray = accountState.value.whitelistArray;
    nextAccountState.blacklistArray = accountState.value.blacklistArray;
    nextAccountState.fiatPriceObject = accountState.value.fiatPriceObject;
    nextAccountState.fiatPriceSubscription = accountState.value.fiatPriceSubscription;
    nextAccountState.assets = accountState.value.assets;
    nextAccountState.assetsSubscription = accountState.value.assetsSubscription;
    nextAccountState.availableWallets = accountState.value.availableWallets;

    accountState.value = { ...nextAccountState, alertSubject: accountState.value.alertSubject };
  };

  const toggleHideBalance = (): void => {
    settingsState.value.shouldBalanceBeHidden = !settingsState.value.shouldBalanceBeHidden;
    storage.set('shouldBalanceBeHidden', settingsState.value.shouldBalanceBeHidden);
  };

  const setSignTxDialogVisibility = (flag: boolean): void => {
    transactionsState.value.isSignTxDialogVisible = flag;
  };

  const setSignTxDialogDisabled = (flag: boolean): void => {
    transactionsState.value.isSignTxDialogDisabled = flag;
    settingsStorage.set('signTxDialogDisabled', flag);
  };

  const setConfirmTxDialogDisabled = (flag: boolean): void => {
    transactionsState.value.isConfirmTxDialogDisabled = flag;
    settingsStorage.set('confirmTxDialogDisabled', flag);
  };

  /** Clear the previous network and its scoped subscriptions for unknown configuration values. */
  const setSoraNetwork = (value: Nullable<string>): void => {
    settingsState.value.soraNetwork = Object.values(SoraNetwork).find((network) => network === value) ?? null;
  };

  const setIndexerEndpoint = (payload: { indexer: string; endpoint: string }): void => {
    const current = settingsState.value.indexers[payload.indexer] ?? {
      endpoint: null,
      status: payload.endpoint ? ConnectionStatus.Available : ConnectionStatus.Unavailable,
    };

    settingsState.value.indexers[payload.indexer] = {
      ...current,
      endpoint: payload.endpoint,
      status: payload.endpoint ? current.status : ConnectionStatus.Unavailable,
    };
  };

  /** Disable the optional feed for invalid configuration without loading its network client. */
  const setSorametricsApiEndpoint = (endpoint: unknown): void => {
    settingsState.value.sorametricsApiEndpoint = resolveSorametricsApiEndpoint(endpoint);
  };

  const setIsDesktop = (flag: boolean): void => {
    accountState.value.isDesktop = flag;
  };

  const navigate = (payload: { name: string; params?: Record<string, unknown> }): void => {
    navigateWallet(payload);
  };

  /** Prepares the internal wallet runtime route before the outer wallet page is entered. */
  const prepareWalletEntryNavigation = (): void => {
    if (!isLoggedIn.value) {
      navigate({ name: RouteNames.WalletConnection });
      return;
    }

    if (currentRoute.value !== RouteNames.Wallet) {
      navigate({ name: RouteNames.Wallet });
    }
  };

  /** Keeps wallet route access synchronized without exposing the router store to feature pages. */
  const syncWalletRoute = (): void => {
    syncWalletCurrentRoute();
  };

  /** Removes account-owned snapshots and invalidates callbacks before changing the SDK identity. */
  const resetAccountData = (): void => {
    resetAccountAssetsSubscription();
    setAccountAssets([]);
    resetExternalHistorySubscription();
    resetExternalHistory();
    resetPendingMstTxsSubscription();
    transactionsState.value.history = {};
    transactionsState.value.activeTxsIds = [];
    transactionsState.value.selectedTxId = null;
    transactionsState.value.pendingMstTransactions = [];
    accountState.value.assetsToNotifyQueue = [];
  };

  /** Serializes SDK identity changes; a superseded login cannot publish account data. */
  const loginAccount = (nextAccount: PolkadotJsAccount): Promise<void> => {
    const transitionId = ++accountTransitionId;
    const cancelBridge = isLoggedIn.value && !isConnectedAccount(nextAccount);
    const currentAccountStoredInApp = isAppStorageSource(accountState.value.source);
    resetAccountData();
    setAccountAssetsLoading(true);

    const operation = accountTransition.then(async () => {
      if (transitionId !== accountTransitionId) return;
      if (cancelBridge) await cancelAccountBoundBridgeTasks();
      if (transitionId !== accountTransitionId) return;

      await loginApi(walletApi as never, nextAccount as never, currentAccountStoredInApp);
      if (transitionId !== accountTransitionId) return;
      syncAccountWithStorage();
    });
    // A rejected wallet provider must not prevent the next account from connecting.
    accountTransition = operation.catch(() => undefined);
    return operation
      .then(async () => {
        if (transitionId === accountTransitionId) await afterLogin();
      })
      .finally(() => {
        if (transitionId === accountTransitionId) setAccountAssetsLoading(false);
      });
  };

  /** Invalidates visible account data immediately and waits for pending SDK logins before logout. */
  const logout = (): Promise<void> => {
    const transitionId = ++accountTransitionId;
    const forgetCurrentAccount = !isAppStorageSource(accountState.value.source);
    const cancelBridge = Boolean(accountState.value.address);
    resetAccountData();

    const operation = accountTransition.then(async () => {
      if (transitionId !== accountTransitionId) return;
      if (cancelBridge) await cancelAccountBoundBridgeTasks();
      if (transitionId !== accountTransitionId) return;

      logoutApi(walletApi as never, forgetCurrentAccount);
      resetAccountState();
      syncWalletRoute();
    });
    accountTransition = operation.catch(() => undefined);
    return operation;
  };

  const renameAccount = async (payload: { address: string; name: string }): Promise<void> => {
    walletApi.changeAccountName(payload.address, payload.name);
    syncAccountWithStorage();
  };

  const addAsset = async (assetAddress?: string): Promise<void> => {
    if (!assetAddress) {
      return;
    }

    try {
      await walletApi.assets.addAccountAsset(assetAddress);
    } catch (error) {
      console.error('[Add asset]:', error);
    }
  };

  /** Compare the reviewed token with the live route and signer immediately before dispatch. */
  const assertTransferContext = (asset: Pick<AccountAsset, 'address' | 'decimals'>): void => {
    const routeAsset = getWalletCurrentParams<{ asset?: Nullable<AccountAsset> }>().asset;
    if (
      !asset?.address ||
      routeAsset?.address !== asset.address ||
      routeAsset.decimals !== asset.decimals ||
      !isLoggedIn.value ||
      !walletApi.address ||
      walletApi.address !== formatWalletAddress(address.value)
    ) {
      throw new Error('Transfer context changed');
    }
  };

  const transfer = async ({
    asset,
    to,
    amount,
  }: {
    asset: AccountAsset;
    to: string;
    amount: string;
  }): Promise<void> => {
    assertTransferContext(asset);
    await walletApi.assets.simpleTransfer(asset, to, amount);
  };

  /** Use the recipient and start block that will be included in the signed schedule. */
  const getVestedTransferFee = async ({
    asset,
    amount,
    startBlock,
    vestingPercent,
    unlockPeriodInDays,
    to,
  }: VestedTransferParams): Promise<Nullable<FPNumber>> => {
    try {
      assertTransferContext(asset);
      return await walletApi.assets.getVestedTransferFee(
        asset,
        amount,
        startBlock,
        vestingPercent,
        unlockPeriodInDays,
        to
      );
    } catch {
      return null;
    }
  };

  const vestedTransfer = async ({
    to,
    asset,
    amount,
    vestingPercent,
    unlockPeriodInDays,
    startBlock,
  }: VestedTransferParams): Promise<void> => {
    assertTransferContext(asset);
    await walletApi.assets.vestedTransfer(asset, to, amount, startBlock, vestingPercent, unlockPeriodInDays);
  };

  /** Keeps the deposit-notification queue local-first. */
  const setAssetToNotify = (asset: WhitelistArrayItem): void => {
    accountState.value.assetsToNotifyQueue.push(asset);
  };

  /** Mirrors queue consumption so legacy wallet observers do not resurrect already-notified deposits. */
  const popAssetFromNotificationQueue = (): void => {
    accountState.value.assetsToNotifyQueue.shift();
  };

  const notifyOnDeposit = async (data: { asset: WhitelistArrayItem; message: string }): Promise<void> => {
    const alertsApiService = await loadAlertsApiService();
    await alertsApiService.pushNotification(data.asset, data.message);
    popAssetFromNotificationQueue();
  };

  const afterLogin = async (): Promise<void> => {
    const transitionId = accountTransitionId;
    const activeAddress = address.value;
    await subscribeOnAccountAssets();
    if (transitionId !== accountTransitionId || address.value !== activeAddress) return;
    await Promise.all([subscribeOnExternalHistory(), trackPendingMstTxs()]);
    if (transitionId !== accountTransitionId || address.value !== activeAddress) return;
    syncWalletRoute();
  };

  const setApiKeys = async (keys: Record<string, string>): Promise<void> => {
    settingsState.value.apiKeys = mergeWalletApiKeys(settingsState.value.apiKeys, keys);

    const googleDriveOptions = resolveGoogleDriveOptions(settingsState.value.apiKeys);

    if (googleDriveOptions) {
      const GDriveStorage = await loadGoogleDriveStorage();
      GDriveStorage.setOptions(googleDriveOptions.googleApi, googleDriveOptions.googleClientId);
    }

    const walletConnectProjectId = resolveWalletConnectProjectId(settingsState.value.apiKeys);

    if (walletConnectProjectId) {
      setWalletConnectProjectId(walletConnectProjectId);
    }
  };

  const setNftStorage = async ({
    marketplaceDid,
    ucan,
  }: { marketplaceDid?: string; ucan?: string } = {}): Promise<void> => {
    settingsState.value.nftStorage = null;
    settingsState.value.nftStorage = await createNftStorage(
      resolveNftStorageOptions(settingsState.value.apiKeys, { marketplaceDid, ucan })
    );
  };

  /** Rejects unavailable upload credentials so callers show the existing translated error notification. */
  const createNftStorageInstance = async (): Promise<void> => {
    if (settingsState.value.soraNetwork === SoraNetwork.Prod) {
      try {
        const { marketplaceDid, ucan } = await IpfsStorage.getUcanTokens();
        await setNftStorage({ marketplaceDid, ucan });
      } catch {
        settingsState.value.nftStorage = null;
        throw new Error('unknownErrorText');
      }
    } else {
      await setNftStorage({});
    }
  };

  /** Replace the previous poller only once the lazy service is ready, including concurrent starts. */
  const subscribeOnExchangeRatesApi = async (): Promise<void> => {
    const CurrencyExchangeRateService = await loadCurrencyExchangeRateService();
    resetExchangeRateSubscription();
    settingsState.value.exchangeRateUnsubFn = CurrencyExchangeRateService.createExchangeRatesSubscription(
      handleExchangeRatesSuccess,
      handleExchangeRatesError
    );
  };

  const addPriceAlert = (alert: Alert): void => {
    settingsState.value.alerts = prependPriceAlert(settingsState.value.alerts, alert, MAX_ALERTS_NUMBER);
    settingsStorage.set('alerts', JSON.stringify(settingsState.value.alerts));
  };

  const editPriceAlert = (payload: EditableAlertObject): void => {
    settingsState.value.alerts = replacePriceAlert(settingsState.value.alerts, payload);
    settingsStorage.set('alerts', JSON.stringify(settingsState.value.alerts));
  };

  const removePriceAlert = (position: number): void => {
    settingsState.value.alerts = removePriceAlertAt(settingsState.value.alerts, position);
    settingsStorage.set('alerts', JSON.stringify(settingsState.value.alerts));
  };

  const setPriceAlertAsNotified = (payload: { position: number; value: boolean }): void => {
    const nextAlert = settingsState.value.alerts[payload.position];

    if (!nextAlert) {
      return;
    }

    settingsState.value.alerts = setPriceAlertNotified(settingsState.value.alerts, payload);
    settingsStorage.set('alerts', JSON.stringify(settingsState.value.alerts));
  };

  const setDepositNotifications = (value: boolean): void => {
    settingsState.value.allowTopUpAlert = value;
    settingsStorage.set('allowTopUpAlerts', value);
  };

  const setFiatCurrency = (value?: Currency): void => {
    settingsState.value.currency = value ?? DAI_CURRENCY_KEY;
    settingsStorage.set('currency', settingsState.value.currency);
  };

  const updateFiatExchangeRates = (value?: FiatExchangeRateObject): void => {
    const nextRates = {
      [DAI_CURRENCY_KEY]: 1,
      ...(value ?? {}),
    };

    settingsState.value.fiatExchangeRateObject = nextRates;
    settingsStorage.set('fiatExchangeRates', JSON.stringify(nextRates));
  };

  const setAssetsFilter = (value: FilterOptions): void => {
    settingsState.value.assetsFilter = value;
  };

  const setFilterOptions = (value: WalletAssetFilters): void => {
    settingsState.value.filters = value;
    storage.set('filters', JSON.stringify(value));
  };

  const setAllowFeePopup = (flag: boolean): void => {
    settingsState.value.allowFeePopup = flag;
    settingsStorage.set('allowFeePopup', flag.toString());
  };

  const setPermissions = (permissions: Partial<SettingsState['permissions']>): void => {
    if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
      console.error(`Permissions should be an object, ${typeof permissions} is given`);
      return;
    }

    settingsState.value.permissions = {
      ...settingsState.value.permissions,
      ...permissions,
    };
  };

  const setWalletLoaded = (flag: boolean): void => {
    settingsState.value.isWalletLoaded = flag;
  };

  const setIndexerType = (type: string): void => {
    const nextType = resolvePreferredIndexer(type, settingsState.value.indexers);
    if (!nextType) return;

    settingsState.value.indexerType = nextType as SettingsState['indexerType'];
    settingsStorage.set('indexerType', settingsState.value.indexerType);
  };

  const setIndexerStatus = async (payload: { indexer: string; status: IndexerState['status'] }): Promise<void> => {
    const current = settingsState.value.indexers[payload.indexer];

    if (current) {
      current.status = payload.status;
    } else {
      settingsState.value.indexers[payload.indexer] = {
        endpoint: null,
        status: payload.status,
      };
    }
  };

  const resetIndexerSubscriptions = async (): Promise<void> => {
    resetFiatPriceSubscription();
    resetExternalHistorySubscription();
  };

  const activateIndexerSubscriptions = async (): Promise<void> => {
    await Promise.all([subscribeOnFiatPrice(), subscribeOnExternalHistory()]);
  };

  const selectIndexer = async (type: string): Promise<void> => {
    const nextIndexer = resolvePreferredIndexer(type || settingsState.value.indexerType, settingsState.value.indexers);

    if (!nextIndexer) {
      return;
    }

    try {
      await resetIndexerSubscriptions();
      setIndexerType(nextIndexer);
      await activateIndexerSubscriptions();
    } catch (error) {
      console.error(error);
      await setIndexerStatus({ indexer: nextIndexer, status: ConnectionStatus.Unavailable });
    }
  };

  const addActiveTransaction = (id: string): void => {
    transactionsState.value.activeTxsIds = [...new Set([...transactionsState.value.activeTxsIds, id])];
  };

  const removeActiveTransactions = (ids: string[]): void => {
    transactionsState.value.activeTxsIds = transactionsState.value.activeTxsIds.filter((txId) => !ids.includes(txId));
  };

  const setPinnedAsset = (asset: AccountAsset): void => {
    accountState.value.pinnedAssets = appendPinnedAssetAddress(accountState.value.pinnedAssets, asset.address);
    settingsStorage.set('pinnedAssets', JSON.stringify(accountState.value.pinnedAssets));
  };

  const removePinnedAsset = (asset: AccountAsset): void => {
    accountState.value.pinnedAssets = removePinnedAssetAddress(accountState.value.pinnedAssets, asset.address);
    settingsStorage.set('pinnedAssets', JSON.stringify(accountState.value.pinnedAssets));
  };

  const setMultiplePinnedAssets = (assetAddresses: string[]): void => {
    accountState.value.pinnedAssets = normalizePinnedAssetAddresses(assetAddresses);
    settingsStorage.set('pinnedAssets', JSON.stringify(accountState.value.pinnedAssets));
  };

  const setIsMstAccount = (flag: boolean): void => {
    accountState.value.isMST = flag;
  };

  const setIsMstAddressExist = (flag: boolean): void => {
    accountState.value.isMstAddressExist = flag;
  };

  const setPasswordTimeout = (timeout: number): void => {
    accountState.value.accountPasswordTimeout = timeout;
    settingsStorage.set('accountPasswordTimeout', JSON.stringify(timeout));
  };

  const setAddressToBook = (payload: Pick<PolkadotJsAccount, 'address' | 'name'>): void => {
    if (!payload?.address) {
      return;
    }

    accountState.value.book = setAddressBookEntry(accountState.value.book, payload);
    settingsStorage.set('book', JSON.stringify(accountState.value.book));
  };

  const removeAddressFromBook = (address: string): void => {
    if (!address) {
      return;
    }

    accountState.value.book = removeAddressBookEntry(accountState.value.book, address);
    settingsStorage.set('book', JSON.stringify(accountState.value.book));
  };

  const setAccountPassphrase = (payload: { address: string; password: string }): void => {
    storeAccountPassphrase({
      state: accountState.value,
      address: payload.address,
      password: payload.password,
      formatAddress: formatWalletAddress,
      clearExisting: resetAccountPassphrase,
    });
  };

  /** Changes the displayed identity only after discarding the previous account's data. */
  const syncAccountWithStorage = (): void => {
    const isExternal = storage.get('isExternal');
    const nextAddress = storage.get('address') || '';
    const nextSource = (storage.get('source') as AppWallet) || '';

    if (nextAddress !== address.value || nextSource !== accountState.value.source) {
      resetAccountData();
    }

    accountState.value.address = nextAddress;
    accountState.value.name = storage.get('name') || '';
    accountState.value.source = nextSource;
    accountState.value.isExternal = parseStoredBoolean(isExternal, false);
  };

  const resetAccountPassphrase = (nextAddress: string): void => {
    clearAccountPassphrase(accountState.value, nextAddress, formatWalletAddress);
  };

  const updateAvailableWallets = async (): Promise<void> => {
    try {
      setAvailableWallets(getAppWallets(accountState.value.isDesktop));
    } catch (error) {
      console.error(error);
      setAvailableWallets([]);
    }
  };

  const clearWhitelist = (): void => {
    accountState.value.whitelistArray = [];
  };

  const setWhitelist = (value: WhitelistArrayItem[]): void => {
    accountState.value.whitelistArray = value;
  };

  const clearBlacklist = (): void => {
    accountState.value.blacklistArray = [];
  };

  const setNftBlacklist = (value: AccountState['blacklistArray']): void => {
    accountState.value.blacklistArray = value;
  };

  const getWhitelist = async (): Promise<void> => {
    clearWhitelist();

    try {
      const payload = await fetchWhitelistText(WHITE_LIST_URL);
      setWhitelist(sanitizeWhitelistPayload(payload));
    } catch (error) {
      clearWhitelist();
      console.error('[whitelist] Unable to load whitelist.', error);
    }
  };

  const getNftBlacklist = async (): Promise<void> => {
    clearBlacklist();

    try {
      const response = await fetch(resolveVersionedStaticAssetUrl(NFT_BLACK_LIST_URL), { cache: 'no-cache' });

      if (!response.ok) {
        throw new Error(`NFT blacklist request failed with status ${response.status}`);
      }

      const payload = await response.text();
      setNftBlacklist(sanitizeNftBlacklistPayload(payload));
    } catch (error) {
      clearBlacklist();
      console.error('[nft-blacklist] Unable to load NFT blacklist.', error);
    }
  };

  const checkWalletAvailability = async (): Promise<void> => {
    if (!(isLoggedIn.value && accountState.value.source)) {
      return;
    }

    try {
      if (accountState.value.isExternal) {
        await updateApiSigner(walletApi as never, accountState.value.source as never);
      } else {
        checkWallet(accountState.value.source as never);
      }
    } catch (error) {
      console.error(error);
      await logout();
    }
  };

  const checkConnectedAccountSource = async (source: string): Promise<void> => {
    if (source && account.value?.source === source) {
      await logout();
    }
  };

  const initMultisigAddress = (): void => {
    setIsMstAddressExist(walletApi.mst.isMstAddressExist());
    setIsMstAccount(walletApi.mst.isMST());
  };

  const resetNetworkSubscriptions = async (): Promise<void> => {
    resetBlockNumberSubscription();
    resetFeeMultiplierAndRuntimeSubscriptions();
    resetAssetsSubscription();
    resetAccountAssetsSubscription();
  };

  const resetInternalSubscriptions = async (): Promise<void> => {
    resetActiveTxs();
    resetPendingMstTxsSubscription();
    resetAlertsSubscription();
    resetStorageUpdatesSubscription();
  };

  const activateNetworkSubscriptions = async (): Promise<void> => {
    await Promise.all([
      Promise.resolve(subscribeOnBlockNumber()),
      Promise.resolve(subscribeOnFeeMultiplierAndRuntime()),
      subscribeOnAssets(),
      subscribeOnAccountAssets(),
    ]);
  };

  const activateInternalSubscriptions = async (): Promise<void> => {
    await Promise.all([
      Promise.resolve(trackActiveTxs()),
      trackPendingMstTxs(),
      Promise.resolve(subscribeOnAlerts()),
      Promise.resolve(subscribeToStorageUpdates()),
    ]);
  };

  const trackActiveTxs = (): void => {
    resetActiveTxs();

    const subscription = setInterval(() => {
      if (transactionsState.value.activeTxsIds.length) {
        syncAccountHistory();
      }
    }, UPDATE_ACTIVE_TRANSACTIONS_INTERVAL);

    transactionsState.value.updateActiveTxsId = subscription;
  };

  const resetActiveTxs = (): void => {
    if (transactionsState.value.updateActiveTxsId) {
      clearInterval(transactionsState.value.updateActiveTxsId as number);
    }

    transactionsState.value.activeTxsIds = [];
    transactionsState.value.updateActiveTxsId = null;
  };

  const resetPendingMstTxsSubscription = (): void => {
    pendingMstSubscriptionId += 1;
    transactionsState.value.pendingMstTxsSubscription?.unsubscribe();
    transactionsState.value.pendingMstTxsSubscription = null;
    walletApi.mst.stopPendingTxsSubscription();
  };

  const trackPendingMstTxs = async (): Promise<void> => {
    resetPendingMstTxsSubscription();
    const subscriptionId = pendingMstSubscriptionId;
    const activeAddress = address.value;
    const isCurrentSubscription = (): boolean =>
      subscriptionId === pendingMstSubscriptionId && address.value === activeAddress && isLoggedIn.value;

    if (!(isLoggedIn.value && walletApi.mst.isMstAddressExist() && address.value)) {
      return;
    }

    try {
      const mstAddress = walletApi.mst.getMstAddress();

      await walletApi.mst.startPendingTxsSubscription(mstAddress);
      if (!isCurrentSubscription()) return;

      const subscription = walletApi.mst.pendingTxsUpdated.subscribe((pendingTxs) => {
        if (!isCurrentSubscription()) return;
        if (pendingTxs?.length) {
          let userAddress = address.value;

          if (walletApi.mst.isMST()) {
            userAddress = walletApi.formatAddress(walletApi.mst.getPrevoiusAccount());
          }

          const pendingApprovalTxs = pendingTxs.filter((tx) => {
            const multisig = (tx as { multisig?: { walletsApproved?: string[] } }).multisig;

            if (!multisig) {
              return false;
            }

            return !multisig.walletsApproved?.includes(userAddress);
          });

          transactionsState.value.pendingMstTransactions = pendingApprovalTxs;
        } else {
          transactionsState.value.pendingMstTransactions = [];
        }

        syncAccountHistory();
      });

      if (isCurrentSubscription()) {
        transactionsState.value.pendingMstTxsSubscription = subscription;
      } else {
        subscription.unsubscribe();
      }
    } catch (error) {
      console.error('Error starting MST pending transactions subscription:', error);
    }
  };

  const setTheme = async (nextTheme: Theme): Promise<void> => {
    settingsState.value.theme = normalizeTheme(nextTheme);
    settingsStorage.set('theme', settingsState.value.theme);
  };

  const toggleTheme = async (): Promise<void> => {
    const nextTheme = theme.value === Theme.LIGHT ? Theme.DARK : Theme.LIGHT;

    await setTheme(nextTheme);
  };

  const setIsMstAvailable = (flag: boolean): void => {
    settingsState.value.isMSTAvailable = flag;
  };

  const subscribeToStorageUpdates = (): void => {
    resetStorageUpdatesSubscription();

    storageUpdatesSubscription = debounce(() => {
      const nextAddress = storage.get('address') || '';
      const nextSource = storage.get('source') as AppWallet;

      if (nextAddress !== address.value || nextSource !== accountState.value.source) {
        const transition =
          nextAddress && nextSource
            ? loginAccount({ address: nextAddress, source: nextSource, name: storage.get('name') || '' })
            : logout();
        void transition.catch((error) => console.warn('[Wallet]: Unable to synchronize account', error));
      } else {
        syncAccountWithStorage();
        syncAccountHistory();
      }
    }, 100);

    window.addEventListener('storage', storageUpdatesSubscription);
  };

  const resetStorageUpdatesSubscription = (): void => {
    if (!storageUpdatesSubscription) {
      return;
    }

    window.removeEventListener('storage', storageUpdatesSubscription);
    storageUpdatesSubscription.cancel();
    storageUpdatesSubscription = null;
  };

  const createSignDialogController = (): TransactionSignVisibilityController => ({
    setVisibility: (visible: boolean) => {
      setSignTxDialogVisibility(visible);
    },
    subscribe: (handler: (visible: boolean) => void) => {
      return watch(isSignTxDialogVisible, (visible) => {
        handler(Boolean(visible));
      });
    },
  });

  const signBeforeTransaction = async (signerApi: unknown, _mutationType?: string): Promise<void> => {
    await beforeTransactionSign(null, signerApi as never, createSignDialogController(), {
      getPassword,
      isSignTxDialogDisabled: isSignTxDialogDisabled.value,
    });
  };

  return {
    accountState,
    settingsState,
    transactionsState,
    address,
    soraAddress,
    account,
    isLoggedIn,
    whitelist,
    whitelistIdsBySymbol,
    assets,
    accountAssets,
    accountAssetsLoading,
    accountAssetsLoaded,
    setAccountAssets,
    hiddenAssetAddresses,
    setAssetHidden,
    isAssetPinned,
    fiatPriceObject,
    assetsDataTable,
    accountAssetsAddressTable,
    pinnedAssets,
    pinnedAssetAddresses,
    assetsToNotifyQueue,
    availableWallets,
    accountSource,
    source,
    book,
    currentRoute,
    isExternal,
    isDesktop,
    isMST,
    isMstAccount,
    isMstAddressExist,
    blacklist,
    shouldBalanceBeHidden,
    apiKeys,
    moonpayApiKey,
    currency,
    theme,
    libraryTheme,
    currencySymbol,
    fiatExchangeRateObject,
    exchangeRate,
    networkFees,
    blockNumber,
    isWalletLoaded,
    allowFeePopup,
    permissions,
    filters,
    assetsFilter,
    currencies,
    alerts,
    allowTopUpAlert,
    indexers,
    indexerType,
    sorametricsApiEndpoint,
    nftStorage,
    activeTransactions,
    history,
    externalHistory,
    externalHistoryUpdates,
    externalHistoryTotal,
    firstReadyTransaction,
    selectedTransaction,
    pendingMstTransactions,
    isSignTxDialogVisible,
    isSignTxDialogDisabled,
    isConfirmTxDialogDisabled,
    accountPasswordTimeout,
    accountPasswordTimestamp,
    isMstWarningVisible,
    isMSTAvailable,
    soraNetwork,
    getPassword,
    isConnectedAccount,
    toggleHideBalance,
    setSignTxDialogVisibility,
    setSignTxDialogDisabled,
    setConfirmTxDialogDisabled,
    setSoraNetwork,
    setIndexerEndpoint,
    setSorametricsApiEndpoint,
    setIsDesktop,
    navigate,
    prepareWalletEntryNavigation,
    syncWalletRoute,
    loginAccount,
    logout,
    renameAccount,
    addAsset,
    transfer,
    getVestedTransferFee,
    vestedTransfer,
    setAssetToNotify,
    notifyOnDeposit,
    afterLogin,
    setApiKeys,
    createNftStorageInstance,
    subscribeOnExchangeRatesApi,
    addPriceAlert,
    editPriceAlert,
    removePriceAlert,
    setDepositNotifications,
    setFiatCurrency,
    updateFiatExchangeRates,
    setAssetsFilter,
    setFilterOptions,
    setAllowFeePopup,
    setPermissions,
    setWalletLoaded,
    setPriceAlertAsNotified,
    setIndexerStatus,
    selectIndexer,
    addActiveTransaction,
    removeActiveTransactions,
    getHistory,
    setTxDetailsId,
    resetTxDetailsId,
    saveExternalHistoryUpdates,
    resetExternalHistory,
    setPinnedAsset,
    removePinnedAsset,
    setMultiplePinnedAssets,
    setIsMstAccount,
    setIsMstAddressExist,
    setIsMstAvailable,
    setPasswordTimeout,
    setAddressToBook,
    removeAddressFromBook,
    setAccountPassphrase,
    syncAccountWithStorage,
    updateAvailableWallets,
    getWhitelist,
    getNftBlacklist,
    checkWalletAvailability,
    initMultisigAddress,
    subscribeOnAssets,
    resetAssetsSubscription,
    subscribeOnAccountAssets,
    resetAccountAssetsSubscription,
    subscribeOnFiatPrice,
    resetFiatPriceSubscription,
    subscribeOnAlerts,
    resetAlertsSubscription,
    subscribeOnBlockNumber,
    resetBlockNumberSubscription,
    subscribeOnFeeMultiplierAndRuntime,
    resetFeeMultiplierAndRuntimeSubscriptions,
    subscribeOnExternalHistory,
    getExternalHistory,
    resetExternalHistorySubscription,
    resetAccountPassphrase,
    checkConnectedAccountSource,
    resetIndexerSubscriptions,
    activateIndexerSubscriptions,
    resetNetworkSubscriptions,
    resetInternalSubscriptions,
    activateNetworkSubscriptions,
    activateInternalSubscriptions,
    trackActiveTxs,
    resetActiveTxs,
    resetPendingMstTxsSubscription,
    trackPendingMstTxs,
    setTheme,
    toggleTheme,
    subscribeToStorageUpdates,
    resetStorageUpdatesSubscription,
    beforeTransactionSign: signBeforeTransaction,
  };
});

export type WalletStore = ReturnType<typeof useWalletStore>;
