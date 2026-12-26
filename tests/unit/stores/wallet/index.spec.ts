import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { BehaviorSubject, Observable } from 'rxjs';
import { computed } from 'vue';

import { RouteNames } from '@/consts';
import { Theme } from '@/consts/theme';
import { NFTStorage } from 'nft.storage';
import { AppWallet, SoraNetwork } from '@/lib/soraneo-wallet/src/consts';
import { NFT_BLACK_LIST_URL, WHITE_LIST_URL } from '@/lib/soraneo-wallet/src/util';
import { fetchWhitelistText } from '@/utils/whitelistText';
import { StatsCoreNotReadyError } from '@/lib/soraneo-wallet/src/services/indexer/coreRefresh';
import { Operation, TransactionStatus } from '@/lib/substrate/sdk';
import { FPNumber } from '@/lib/substrate/math';
import type { WALLET_TYPES } from '@tests/stubs/walletRuntime';

const loginAccountMock = vi.hoisted(() => vi.fn());
const afterLoginMock = vi.hoisted(() => vi.fn());
const resetNetworkSubscriptionsMock = vi.hoisted(() => vi.fn());
const resetInternalSubscriptionsMock = vi.hoisted(() => vi.fn());
const activateNetworkSubscriptionsMock = vi.hoisted(() => vi.fn());
const setSoraNetworkMock = vi.hoisted(() => vi.fn());
const setIndexerEndpointMock = vi.hoisted(() => vi.fn());
const addPriceAlertMock = vi.hoisted(() => vi.fn());
const editPriceAlertMock = vi.hoisted(() => vi.fn());
const removePriceAlertMock = vi.hoisted(() => vi.fn());
const setDepositNotificationsMock = vi.hoisted(() => vi.fn());
const setFiatCurrencyMock = vi.hoisted(() => vi.fn());
const updateFiatExchangeRatesMock = vi.hoisted(() => vi.fn());
const setAssetsFilterMock = vi.hoisted(() => vi.fn());
const setFilterOptionsMock = vi.hoisted(() => vi.fn());
const setAllowFeePopupMock = vi.hoisted(() => vi.fn());
const setIsDesktopMock = vi.hoisted(() => vi.fn());
const selectIndexerMock = vi.hoisted(() => vi.fn());
const addActiveTxMock = vi.hoisted(() => vi.fn());
const removeActiveTxsMock = vi.hoisted(() => vi.fn());
const setIsMSTMock = vi.hoisted(() => vi.fn());
const setIsMstAddressExistMock = vi.hoisted(() => vi.fn());
const syncWithStorageMock = vi.hoisted(() => vi.fn());
const setSignTxDialogDisabledMock = vi.hoisted(() => vi.fn());
const setConfirmTxDialogDisabledMock = vi.hoisted(() => vi.fn());
const setPasswordTimeoutMock = vi.hoisted(() => vi.fn());
const trackPendingMstTxsMock = vi.hoisted(() => vi.fn());
const toggleHideBalanceMock = vi.hoisted(() => vi.fn());
const setSignTxDialogVisibilityMock = vi.hoisted(() => vi.fn());
const setPinnedAssetMock = vi.hoisted(() => vi.fn());
const removePinnedAssetMock = vi.hoisted(() => vi.fn());
const logoutMock = vi.hoisted(() => vi.fn());
const runtimeBridgeAvailable = vi.hoisted(() => ({ value: true }));
const pushNotificationMock = vi.hoisted(() => vi.fn(async () => undefined));
const createPriceAlertSubscriptionMock = vi.hoisted(() => vi.fn(() => ({ unsubscribe: vi.fn(), next: vi.fn() })));
const createExchangeRatesSubscriptionMock = vi.hoisted(() => vi.fn());
const setGoogleDriveOptionsMock = vi.hoisted(() => vi.fn());
const changeAccountNameMock = vi.hoisted(() => vi.fn());
const addAccountAssetMock = vi.hoisted(() => vi.fn(async () => undefined));
const simpleTransferMock = vi.hoisted(() => vi.fn(async () => undefined));
const getVestedTransferFeeMock = vi.hoisted(() => vi.fn(async () => null));
const vestedTransferMock = vi.hoisted(() => vi.fn(async () => undefined));
const removeHistoryMock = vi.hoisted(() => vi.fn());
const loginApiMock = vi.hoisted(() => vi.fn(async () => undefined));
const logoutApiMock = vi.hoisted(() => vi.fn());
const isAppStorageSourceMock = vi.hoisted(() => vi.fn((source?: string) => source === 'sora'));
const accountAssetsUnsubscribeMock = vi.hoisted(() => vi.fn());
const balanceUpdatedSubscribeMock = vi.hoisted(() =>
  vi.fn(() => ({
    unsubscribe: accountAssetsUnsubscribeMock,
  }))
);
const updateAccountAssetsMock = vi.hoisted(() => vi.fn(async () => undefined));
const clearAccountAssetsMock = vi.hoisted(() => vi.fn());
const isNftBlacklistedMock = vi.hoisted(() => vi.fn(() => false));
const externalHistoryUnsubscribeMock = vi.hoisted(() => vi.fn());
const createHistorySubscriptionMock = vi.hoisted(() => vi.fn(() => externalHistoryUnsubscribeMock));
const getExplorerHistoryMock = vi.hoisted(() => vi.fn(async () => ({ nodes: [], totalCount: 0 })));
const parseTransactionAsHistoryItemMock = vi.hoisted(() => vi.fn());
const historyElementsFilterMock = vi.hoisted(() => vi.fn((value) => value));
const getCurrentIndexerMock = vi.hoisted(() => vi.fn());
type TestAsset = { address: string; symbol: string };
const createNewAssetsSubscriptionMock = vi.hoisted(() => vi.fn((_notify: (assets: TestAsset[]) => void) => vi.fn()));
const getAssetsMock = vi.hoisted(() => vi.fn<() => Promise<TestAsset[]>>());
type PriceMap = Record<string, string> | null;
type PriceNotification = (prices: PriceMap, complete?: boolean) => void;
const getFiatPriceObjectMock = vi.hoisted(() => vi.fn<() => Promise<PriceMap>>());
const getFiatPriceUpdatesMock = vi.hoisted(() =>
  vi.fn<(retry: boolean, complete: PriceNotification) => Promise<PriceMap>>()
);
const fiatPriceUnsubscribeMock = vi.hoisted(() => vi.fn());
const createFiatPriceSubscriptionMock = vi.hoisted(() => vi.fn<(notify: PriceNotification) => VoidFunction>());
const blockNumberSubscriptionUnsubscribeMock = vi.hoisted(() => vi.fn());
const blockNumberObservableSubscribeMock = vi.hoisted(() =>
  vi.fn((callback: (value: number) => void) => {
    callback(42);
    return { unsubscribe: blockNumberSubscriptionUnsubscribeMock };
  })
);
const feeRuntimeSubscriptionUnsubscribeMock = vi.hoisted(() => vi.fn());
const runtimeVersionObservableSubscribeMock = vi.hoisted(() => vi.fn());
const networkFeeMultiplierObservableSubscribeMock = vi.hoisted(() => vi.fn());
const calcStaticNetworkFeesMock = vi.hoisted(() => vi.fn<(_isCurrent?: () => boolean) => Promise<void>>());
const pendingMstTxsUnsubscribeMock = vi.hoisted(() => vi.fn());
const pendingTxsUpdatedSubscribeMock = vi.hoisted(() =>
  vi.fn(() => ({
    unsubscribe: pendingMstTxsUnsubscribeMock,
  }))
);
const startPendingTxsSubscriptionMock = vi.hoisted(() => vi.fn(async () => undefined));
const stopPendingTxsSubscriptionMock = vi.hoisted(() => vi.fn());
const isMstAddressExistApiMock = vi.hoisted(() => vi.fn(() => true));
const getMstAddressMock = vi.hoisted(() => vi.fn(() => 'mst-address'));
const isMstApiMock = vi.hoisted(() => vi.fn(() => false));
const getPreviousAccountMock = vi.hoisted(() => vi.fn(() => 'prev-account'));
const checkWalletMock = vi.hoisted(() => vi.fn());
const getAppWalletsMock = vi.hoisted(() => vi.fn(() => []));
const updateApiSignerMock = vi.hoisted(() => vi.fn(async () => undefined));
const getUcanTokensMock = vi.hoisted(() => vi.fn(async () => ({ marketplaceDid: 'did:market', ucan: 'ucan-token' })));
const fetchMock = vi.hoisted(() => vi.fn());
const waitForAccountPairMock = vi.hoisted(() =>
  vi.fn(async (handler?: () => unknown | Promise<unknown>) => await handler?.())
);
const cancelAccountBoundTasksMock = vi.hoisted(() => vi.fn(async () => undefined));

const walletRuntimeBridge = vi.hoisted(() => {
  const subscribers = new Set<(mutation: { type?: unknown }, state?: unknown) => void>();

  const buildState = () => ({
    wallet: {
      account: {
        address: '',
        name: '',
        source: '',
        isExternal: false,
        assets: [],
        assetsSubscription: null,
        accountAssets: [],
        accountAssetsLoading: false,
        accountAssetsLoaded: false,
        alertSubject: null,
        accountAssetsSubscription: null,
        book: {},
        whitelistArray: [],
        blacklistArray: [],
        fiatPriceObject: {},
        fiatPriceSubscription: null,
        availableWallets: [],
        addressKeyMapping: {},
        addressPassphraseMapping: {},
        assetsToNotifyQueue: [],
        isDesktop: false,
        accountPasswordTimer: {},
        accountPasswordTimestamp: {},
        accountPasswordTimeout: 900_000,
        pinnedAssets: [],
        isMstAddressExist: false,
        isMST: false,
      },
      settings: {
        apiKeys: {
          moonpay: '',
        },
        alerts: [],
        allowTopUpAlert: false,
        indexerType: 'polkaswap',
        indexers: {
          polkaswap: { endpoint: '', status: 'available' },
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
          option: 'All',
          verifiedOnly: false,
          zeroBalance: false,
        },
        allowFeePopup: true,
        soraNetwork: null,
        networkFees: {},
        shouldBalanceBeHidden: false,
        feeMultiplier: 0,
        runtimeVersion: 0,
        blockNumber: 0,
        blockNumberSubscription: null,
        feeMultiplierAndRuntimeSubscriptions: null,
        nftStorage: null,
        currency: 'usd',
        currencies: [],
        fiatExchangeRateObject: {
          dai: 1,
          usd: 1,
        },
        exchangeRateUnsubFn: null,
        assetsFilter: 'All',
        isMSTAvailable: false,
        theme: 'light',
      },
      transactions: {
        history: {},
        externalHistory: {},
        externalHistoryUpdates: {},
        saveExternalHistoryUpdates: false,
        externalHistoryTotal: 0,
        externalHistorySubscription: null,
        activeTxsIds: [],
        updateActiveTxsId: null,
        selectedTxId: null,
        isConfirmTxDialogDisabled: false,
        isSignTxDialogDisabled: false,
        isSignTxDialogVisible: false,
        pendingMstTxsSubscription: null,
        pendingMstTransactions: [],
      },
    },
    settings: {
      appConnection: null,
      screenBreakpointClass: '',
      browserNotifPopupVisibility: false,
      browserNotifPopupBlockedVisibility: false,
      isThemePreference: false,
      isTMA: false,
      disclaimerVisibility: false,
      userDisclaimerApprove: false,
      isWalletLoaded: true,
    },
    router: {
      loading: false,
    },
  });

  const store = {
    state: buildState(),
    getters: {} as Record<string, unknown>,
    commit: vi.fn(),
    dispatch: vi.fn(),
    subscribe: vi.fn(),
  };

  const emit = (type = 'wallet/mock'): void => {
    subscribers.forEach((handler) => handler({ type }, store.state));
  };

  const reset = (): void => {
    subscribers.clear();
    store.state = buildState();
    store.getters = {};
    store.subscribe.mockImplementation((handler: (mutation: { type?: unknown }, state?: unknown) => void) => {
      subscribers.add(handler);
      return () => {
        subscribers.delete(handler);
      };
    });
  };

  return {
    store,
    emit,
    reset,
  };
});

vi.stubGlobal('fetch', fetchMock);

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock({});
});

vi.mock('@/lib/soraneo-wallet/src/services/alerts', () => ({
  __esModule: true,
  default: {
    pushNotification: pushNotificationMock,
    createPriceAlertSubscription: createPriceAlertSubscriptionMock,
  },
}));

vi.mock('@/lib/soraneo-wallet/src/services/currency', () => ({
  CurrencyExchangeRateService: {
    createExchangeRatesSubscription: createExchangeRatesSubscriptionMock,
  },
}));

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: getCurrentIndexerMock,
}));

vi.mock('@/lib/soraneo-wallet/src/services/google', () => ({
  GDriveStorage: {
    setOptions: setGoogleDriveOptionsMock,
  },
}));

vi.mock('@/lib/soraneo-wallet/src/services/wallet', () => ({
  checkWallet: checkWalletMock,
  getAppWallets: getAppWalletsMock,
}));

vi.mock('@/stores/bridge', () => ({
  useBridgeStore: () => ({ cancelAccountBoundTasks: cancelAccountBoundTasksMock }),
}));

vi.mock('@/lib/soraneo-wallet/src/util/account', () => ({
  loginApi: loginApiMock,
  logoutApi: logoutApiMock,
  isAppStorageSource: isAppStorageSourceMock,
  updateApiSigner: updateApiSignerMock,
}));

vi.mock('@/lib/soraneo-wallet/src/util/ipfsStorage', () => ({
  IpfsStorage: {
    getUcanTokens: getUcanTokensMock,
  },
}));

vi.mock('@/utils/walletReady', () => {
  return {
    waitForAccountPair: waitForAccountPairMock,
  };
});

vi.mock('@/utils/staticAssets', () => ({
  resolveStaticAssetUrl: (value: string) => `https://app.test/${value}`,
  resolveVersionedStaticAssetUrl: (value: string) => `https://app.test/${value}`,
}));

vi.mock('@/lib/substrate/sdk/types', () => ({
  Operation: {
    AddLiquidity: 'AddLiquidity',
    BatchAll: 'BatchAll',
    BorrowVaultDebt: 'BorrowVaultDebt',
    Burn: 'Burn',
    BurnWithRemark: 'BurnWithRemark',
    CreatePair: 'CreatePair',
    CreateVault: 'CreateVault',
    EthBridgeIncoming: 'EthBridgeIncoming',
    EthBridgeOutgoing: 'EthBridgeOutgoing',
    EvmIncoming: 'EvmIncoming',
    EvmOutgoing: 'EvmOutgoing',
    Mint: 'Mint',
    RegisterAsset: 'RegisterAsset',
    RepayVaultDebt: 'RepayVaultDebt',
    SwapAndSend: 'SwapAndSend',
    SwapTransferBatch: 'SwapTransferBatch',
    Transfer: 'Transfer',
    VestedTransfer: 'VestedTransfer',
    XorEvmTransfer: 'XorEvmTransfer',
  },
  TransactionStatus: {
    Error: 'Error',
    Failed: 'Failed',
    Finalized: 'Finalized',
    InBlock: 'InBlock',
    Pending: 'Pending',
  },
}));

vi.mock('@/lib/substrate/sdk/api', async () => {
  const sdk = await import('@stubs/sora-sdk');

  return {
    api: sdk.api,
    connection: sdk.connection,
  };
});

vi.mock('nft.storage', async () => {
  return await import('@tests/stubs/nft-storage');
});

import { useRouterStore } from '@/stores/router';
import { useWalletStore } from '@/stores/wallet';
import { api as walletApi } from '@/lib/soraneo-wallet/src/api';
import { runtimeStorage, storage } from '@/lib/soraneo-wallet/src/util/storage';

Object.assign(walletApi as Record<string, unknown>, {
  changeAccountName: changeAccountNameMock,
  formatAddress: (address: string) => address,
});
Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
  addAccountAsset: addAccountAssetMock,
  simpleTransfer: simpleTransferMock,
  getVestedTransferFee: getVestedTransferFeeMock,
  vestedTransfer: vestedTransferMock,
  balanceUpdated: {
    subscribe: balanceUpdatedSubscribeMock,
  },
  getAssets: getAssetsMock,
  updateAccountAssets: updateAccountAssetsMock,
  clearAccountAssets: clearAccountAssetsMock,
  isNftBlacklisted: isNftBlacklistedMock,
  accountAssets: [],
});
Object.assign(walletApi as Record<string, unknown>, {
  history: {},
  removeHistory: removeHistoryMock,
});
Object.assign(((walletApi as Record<string, unknown>).system ??= {}) as Record<string, unknown>, {
  getBlockNumberObservable: () => ({
    subscribe: blockNumberObservableSubscribeMock,
  }),
  getRuntimeVersionObservable: () =>
    new Observable<number>((subscriber) => {
      runtimeVersionObservableSubscribeMock();
      subscriber.next(1);
      return () => feeRuntimeSubscriptionUnsubscribeMock();
    }),
  getNetworkFeeMultiplierObservable: () =>
    new Observable<number>((subscriber) => {
      networkFeeMultiplierObservableSubscribeMock();
      subscriber.next(2);
      return () => feeRuntimeSubscriptionUnsubscribeMock();
    }),
});
Object.assign(((walletApi as Record<string, unknown>).mst ??= {}) as Record<string, unknown>, {
  isMstAddressExist: isMstAddressExistApiMock,
  getMstAddress: getMstAddressMock,
  startPendingTxsSubscription: startPendingTxsSubscriptionMock,
  pendingTxsUpdated: {
    subscribe: pendingTxsUpdatedSubscribeMock,
  },
  stopPendingTxsSubscription: stopPendingTxsSubscriptionMock,
  isMST: isMstApiMock,
  getPrevoiusAccount: getPreviousAccountMock,
});
(walletApi as Record<string, unknown>).calcStaticNetworkFees = calcStaticNetworkFeesMock;
(walletApi as Record<string, unknown>).NetworkFee = { Swap: '100' };

describe('wallet store actions', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    walletRuntimeBridge.reset();
    runtimeBridgeAvailable.value = true;
    globalThis.localStorage?.clear();
    fetchMock.mockReset();
    createPriceAlertSubscriptionMock.mockClear();
    setGoogleDriveOptionsMock.mockClear();

    walletRuntimeBridge.store.commit.mockImplementation((type: string, payload?: unknown) => {
      const { account, settings, transactions } = walletRuntimeBridge.store.state.wallet;

      switch (type) {
        case 'wallet/account/setIsMST':
          account.isMST = Boolean(payload);
          setIsMSTMock(payload);
          break;
        case 'wallet/account/setIsMstAddressExist':
          account.isMstAddressExist = Boolean(payload);
          setIsMstAddressExistMock(payload);
          break;
        case 'wallet/account/syncWithStorage':
          account.address = storage.get('address') || '';
          account.name = storage.get('name') || '';
          account.source = storage.get('source') || '';
          account.isExternal = JSON.parse(storage.get('isExternal') || 'false');
          syncWithStorageMock();
          break;
        case 'wallet/account/setAssets':
          account.assets = payload as never;
          break;
        case 'wallet/account/setAssetsSubscription':
          account.assetsSubscription = payload as never;
          break;
        case 'wallet/account/resetAssetsSubscription':
          account.assetsSubscription = null;
          break;
        case 'wallet/account/setAccountAssets':
          account.accountAssets = payload as never;
          break;
        case 'wallet/account/setAvailableWallets':
          account.availableWallets = payload as never;
          break;
        case 'wallet/account/setFiatPriceObject':
          account.fiatPriceObject = payload as never;
          break;
        case 'wallet/account/updateFiatPriceObject':
          account.fiatPriceObject = { ...account.fiatPriceObject, ...(payload as Record<string, string>) };
          break;
        case 'wallet/account/clearFiatPriceObject':
          account.fiatPriceObject = {};
          break;
        case 'wallet/account/setFiatPriceSubscription':
          account.fiatPriceSubscription = payload as never;
          break;
        case 'wallet/account/resetFiatPriceSubscription':
          account.fiatPriceSubscription = null;
          break;
        case 'wallet/account/setAlertSubject':
          account.alertSubject = payload as never;
          break;
        case 'wallet/account/resetAlertSubscription':
          account.alertSubject = null;
          break;
        case 'wallet/account/setPasswordTimeout':
          account.accountPasswordTimeout = Number(payload);
          setPasswordTimeoutMock(payload);
          break;
        case 'wallet/account/setAccountPassphrase':
          account.addressPassphraseMapping[(payload as { address: string }).address] = 'encrypted';
          account.addressKeyMapping[(payload as { address: string }).address] = 'key';
          break;
        case 'wallet/account/setAccountPassphraseTimer':
          account.accountPasswordTimer[(payload as { address: string }).address] = (payload as { timer: unknown })
            .timer as never;
          account.accountPasswordTimestamp[(payload as { address: string }).address] = 123_456;
          break;
        case 'wallet/account/resetAccountPassphraseTimer':
          account.accountPasswordTimer[payload as string] = null;
          account.accountPasswordTimestamp[payload as string] = null;
          break;
        case 'wallet/account/resetAccountPassphrase':
          account.addressKeyMapping[payload as string] = null;
          account.addressPassphraseMapping[payload as string] = null;
          break;
        case 'wallet/account/resetAccountAssetsSubscription':
          account.accountAssetsSubscription = null;
          break;
        case 'wallet/account/setAccountAssetsSubscription':
          account.accountAssetsSubscription = payload as never;
          break;
        case 'wallet/account/resetAccount':
          account.address = '';
          account.name = '';
          account.source = '';
          account.isExternal = false;
          account.accountAssets = [];
          account.assetsToNotifyQueue = [];
          account.accountAssetsSubscription = null;
          account.addressKeyMapping = {};
          account.addressPassphraseMapping = {};
          account.accountPasswordTimer = {};
          account.accountPasswordTimestamp = {};
          account.isMstAddressExist = false;
          account.isMST = false;
          break;
        case 'wallet/account/clearWhitelist':
          account.whitelistArray = [];
          break;
        case 'wallet/account/setWhitelist':
          account.whitelistArray = payload as never;
          break;
        case 'wallet/account/clearBlacklist':
          account.blacklistArray = [];
          break;
        case 'wallet/account/setNftBlacklist':
          account.blacklistArray = payload as never;
          break;
        case 'wallet/account/setIsDesktop':
          account.isDesktop = Boolean(payload);
          setIsDesktopMock(payload);
          break;
        case 'wallet/account/setAssetToNotify':
          account.assetsToNotifyQueue.push(payload as never);
          break;
        case 'wallet/account/popAssetFromNotificationQueue':
          account.assetsToNotifyQueue.shift();
          break;
        case 'wallet/account/setPinnedAsset':
          account.pinnedAssets.push((payload as { address: string }).address);
          setPinnedAssetMock(payload);
          break;
        case 'wallet/account/setMultiplePinnedAssets':
          account.pinnedAssets = payload as never;
          break;
        case 'wallet/account/removePinnedAsset':
          account.pinnedAssets = account.pinnedAssets.filter(
            (address: string) => address !== (payload as { address: string }).address
          );
          removePinnedAssetMock(payload);
          break;
        case 'wallet/account/setAddressToBook':
          account.book = {
            ...account.book,
            [(payload as { address: string }).address]: (payload as { name: string }).name,
          };
          break;
        case 'wallet/account/removeAddressFromBook':
          delete account.book[payload as string];
          break;
        case 'wallet/settings/toggleHideBalance':
          settings.shouldBalanceBeHidden = !settings.shouldBalanceBeHidden;
          toggleHideBalanceMock();
          break;
        case 'wallet/settings/setSoraNetwork':
          settings.soraNetwork = payload as string | null;
          setSoraNetworkMock(payload);
          break;
        case 'wallet/settings/setApiKeys':
          settings.apiKeys = {
            ...settings.apiKeys,
            ...(payload as Record<string, string>),
          };
          break;
        case 'wallet/settings/setNftStorage': {
          const { marketplaceDid, ucan } = (payload as { marketplaceDid?: string; ucan?: string }) ?? {};
          settings.nftStorage =
            marketplaceDid && ucan
              ? new NFTStorage({ token: ucan, did: marketplaceDid })
              : new NFTStorage({ token: settings.apiKeys.nftStorage });
          break;
        }
        case 'wallet/settings/setIndexerEndpoint':
          settings.indexers[(payload as { indexer: string }).indexer] = {
            ...settings.indexers[(payload as { indexer: string }).indexer],
            endpoint: (payload as { endpoint: string }).endpoint,
            status: (payload as { endpoint: string }).endpoint
              ? (settings.indexers[(payload as { indexer: string }).indexer]?.status ?? 'available')
              : 'unavailable',
          };
          setIndexerEndpointMock(payload);
          break;
        case 'wallet/settings/addPriceAlert':
          settings.alerts = [payload as any, ...settings.alerts].slice(0, 10);
          addPriceAlertMock(payload);
          break;
        case 'wallet/settings/editPriceAlert':
          settings.alerts[(payload as { position: number }).position] = (payload as { alert: unknown }).alert as any;
          editPriceAlertMock(payload);
          break;
        case 'wallet/settings/removePriceAlert':
          settings.alerts.splice(Number(payload), 1);
          removePriceAlertMock(payload);
          break;
        case 'wallet/settings/setDepositNotifications':
          settings.allowTopUpAlert = Boolean(payload);
          setDepositNotificationsMock(payload);
          break;
        case 'wallet/settings/setFiatCurrency':
          settings.currency = (payload as string | undefined) ?? 'dai';
          setFiatCurrencyMock(payload);
          break;
        case 'wallet/settings/updateFiatExchangeRates':
          settings.fiatExchangeRateObject = {
            dai: 1,
            ...((payload as Record<string, number> | undefined) ?? {}),
          };
          updateFiatExchangeRatesMock(payload);
          break;
        case 'wallet/settings/setAssetsFilter':
          settings.assetsFilter = payload as string;
          setAssetsFilterMock(payload);
          break;
        case 'wallet/settings/setFilterOptions':
          settings.filters = payload as typeof settings.filters;
          setFilterOptionsMock(payload);
          break;
        case 'wallet/settings/setAllowFeePopup':
          settings.allowFeePopup = Boolean(payload);
          setAllowFeePopupMock(payload);
          break;
        case 'wallet/settings/setPermissions':
          settings.permissions = {
            ...settings.permissions,
            ...(payload as Record<string, boolean>),
          };
          break;
        case 'wallet/settings/setExchangeRateUnsubFn':
          settings.exchangeRateUnsubFn = payload as never;
          break;
        case 'wallet/settings/setPriceAlertAsNotified':
          settings.alerts[(payload as { position: number }).position] = {
            ...(settings.alerts[(payload as { position: number }).position] ?? {}),
            wasNotified: (payload as { value: boolean }).value,
          } as never;
          break;
        case 'wallet/settings/setIndexerType':
          settings.indexerType = payload as never;
          break;
        case 'wallet/settings/setIndexerStatus':
          settings.indexers[(payload as { indexer: string }).indexer].status = (payload as { status: string })
            .status as never;
          break;
        case 'wallet/settings/setTheme':
          settings.theme = payload as never;
          break;
        case 'wallet/settings/setIsMstAvailable':
          settings.isMSTAvailable = Boolean(payload);
          break;
        case 'wallet/settings/setWalletLoaded':
          settings.isWalletLoaded = Boolean(payload);
          break;
        case 'wallet/settings/setBlockNumber':
          settings.blockNumber = Number(payload);
          break;
        case 'wallet/settings/setBlockNumberSubscription':
          settings.blockNumberSubscription = payload as never;
          break;
        case 'wallet/settings/resetBlockNumberSubscription':
          settings.blockNumberSubscription = null;
          break;
        case 'wallet/settings/setFeeMultiplier':
          settings.feeMultiplier = Number(payload);
          break;
        case 'wallet/settings/setRuntimeVersion':
          settings.runtimeVersion = Number(payload);
          break;
        case 'wallet/settings/setNetworkFees':
        case 'wallet/settings/updateNetworkFees':
          settings.networkFees = payload as never;
          break;
        case 'wallet/settings/setFeeMultiplierAndRuntimeSubscriptions':
          settings.feeMultiplierAndRuntimeSubscriptions = payload as never;
          break;
        case 'wallet/settings/resetFeeMultiplierAndRuntimeSubscriptions':
          settings.feeMultiplierAndRuntimeSubscriptions = null;
          break;
        case 'wallet/transactions/setSignTxDialogVisibility':
          transactions.isSignTxDialogVisible = Boolean(payload);
          setSignTxDialogVisibilityMock(payload);
          break;
        case 'wallet/transactions/setSignTxDialogDisabled':
          transactions.isSignTxDialogDisabled = Boolean(payload);
          setSignTxDialogDisabledMock(payload);
          break;
        case 'wallet/transactions/setConfirmTxDialogDisabled':
          transactions.isConfirmTxDialogDisabled = Boolean(payload);
          setConfirmTxDialogDisabledMock(payload);
          break;
        case 'wallet/transactions/getHistory':
          transactions.history = Object.freeze({ ...(walletApi.history as Record<string, unknown>) }) as never;
          break;
        case 'wallet/transactions/setExternalHistory':
          transactions.externalHistory = Object.freeze({ ...((payload as Record<string, unknown>) ?? {}) }) as never;
          break;
        case 'wallet/transactions/setExternalHistoryUpdates':
          transactions.externalHistoryUpdates = Object.freeze({
            ...((payload as Record<string, unknown>) ?? {}),
          }) as never;
          break;
        case 'wallet/transactions/setExternalHistoryTotal':
          transactions.externalHistoryTotal = Number(payload);
          break;
        case 'wallet/transactions/setTxDetailsId':
          transactions.selectedTxId = payload as never;
          break;
        case 'wallet/transactions/resetTxDetailsId':
          transactions.selectedTxId = null;
          break;
        case 'wallet/transactions/removeHistoryByIds':
          transactions.activeTxsIds = transactions.activeTxsIds.filter(
            (id: string) => !(payload as string[]).includes(id)
          );
          removeHistoryMock(...((payload as string[]) ?? []));
          break;
        case 'wallet/transactions/saveExternalHistoryUpdates':
          transactions.saveExternalHistoryUpdates = Boolean(payload);
          break;
        case 'wallet/transactions/resetExternalHistory':
          transactions.externalHistory = {};
          transactions.externalHistoryUpdates = {};
          transactions.externalHistoryTotal = 0;
          break;
        case 'wallet/transactions/addActiveTx':
          transactions.activeTxsIds = [...new Set([...transactions.activeTxsIds, payload as string])];
          addActiveTxMock(payload);
          break;
        case 'wallet/transactions/setExternalHistorySubscription':
          transactions.externalHistorySubscription = payload as never;
          break;
        case 'wallet/transactions/resetExternalHistorySubscription':
          transactions.externalHistorySubscription = null;
          break;
        case 'wallet/transactions/setActiveTxsSubscription':
          transactions.updateActiveTxsId = payload as never;
          break;
        case 'wallet/transactions/resetActiveTxs':
          transactions.updateActiveTxsId = null;
          transactions.activeTxsIds = [];
          break;
        case 'wallet/transactions/resetPendingMstTxsSubscription':
          transactions.pendingMstTxsSubscription = null;
          break;
        case 'wallet/transactions/setPendingMstTransactions':
          transactions.pendingMstTransactions = payload as never;
          break;
        case 'wallet/transactions/setPendingMstTxsSubscription':
          transactions.pendingMstTxsSubscription = payload as never;
          break;
        case 'wallet/transactions/removeActiveTxs':
          transactions.activeTxsIds = transactions.activeTxsIds.filter(
            (id: string) => !(payload as string[]).includes(id)
          );
          removeActiveTxsMock(payload);
          break;
        default:
          break;
      }

      walletRuntimeBridge.emit(type);
      return undefined;
    });

    walletRuntimeBridge.store.dispatch.mockImplementation(async (type: string, payload?: unknown) => {
      const { settings } = walletRuntimeBridge.store.state.wallet;

      switch (type) {
        case 'wallet/account/loginAccount':
          await loginAccountMock(payload);
          break;
        case 'wallet/account/afterLogin':
          await afterLoginMock();
          break;
        case 'wallet/account/logout':
          await logoutMock();
          break;
        case 'wallet/settings/selectIndexer':
          await selectIndexerMock(payload);
          break;
        case 'wallet/subscriptions/resetNetworkSubscriptions':
          await resetNetworkSubscriptionsMock();
          break;
        case 'wallet/subscriptions/resetInternalSubscriptions':
          await resetInternalSubscriptionsMock();
          break;
        case 'wallet/subscriptions/activateNetwokSubscriptions':
          await activateNetworkSubscriptionsMock();
          break;
        case 'wallet/transactions/trackPendingMstTxs':
          await trackPendingMstTxsMock();
          break;
        default:
          break;
      }

      walletRuntimeBridge.emit(type);
      return undefined;
    });

    changeAccountNameMock.mockReset();
    addAccountAssetMock.mockReset();
    addAccountAssetMock.mockImplementation(async () => undefined);
    loginApiMock.mockReset();
    loginApiMock.mockImplementation(async (_api, account: WALLET_TYPES.PolkadotJsAccount) => {
      storage.set('address', account.address);
      storage.set('name', account.name);
      storage.set('source', account.source);
      storage.set('isExternal', JSON.stringify(false));
    });
    logoutApiMock.mockReset();
    logoutApiMock.mockImplementation(() => {
      storage.set('address', '');
      storage.set('name', '');
      storage.set('source', '');
      storage.set('isExternal', JSON.stringify(false));
    });
    isAppStorageSourceMock.mockClear();
    balanceUpdatedSubscribeMock.mockClear();
    updateAccountAssetsMock.mockReset();
    updateAccountAssetsMock.mockImplementation(async () => undefined);
    waitForAccountPairMock.mockClear();
    clearAccountAssetsMock.mockClear();
    isNftBlacklistedMock.mockClear();
    getAssetsMock.mockReset();
    getAssetsMock.mockImplementation(async () => []);
    createHistorySubscriptionMock.mockClear();
    createNewAssetsSubscriptionMock.mockClear();
    parseTransactionAsHistoryItemMock.mockReset();
    parseTransactionAsHistoryItemMock.mockResolvedValue(null);
    getFiatPriceObjectMock.mockReset();
    getFiatPriceObjectMock.mockResolvedValue({ xor: '1' });
    getFiatPriceUpdatesMock.mockReset();
    getFiatPriceUpdatesMock.mockResolvedValue({ xor: '2' });
    fiatPriceUnsubscribeMock.mockClear();
    createFiatPriceSubscriptionMock.mockReset();
    createFiatPriceSubscriptionMock.mockReturnValue(fiatPriceUnsubscribeMock);
    blockNumberObservableSubscribeMock.mockClear();
    runtimeVersionObservableSubscribeMock.mockClear();
    networkFeeMultiplierObservableSubscribeMock.mockClear();
    calcStaticNetworkFeesMock.mockReset();
    calcStaticNetworkFeesMock.mockImplementation(async () => undefined);
    startPendingTxsSubscriptionMock.mockReset();
    startPendingTxsSubscriptionMock.mockImplementation(async () => undefined);
    stopPendingTxsSubscriptionMock.mockClear();
    pendingTxsUpdatedSubscribeMock.mockClear();
    pendingMstTxsUnsubscribeMock.mockClear();
    isMstAddressExistApiMock.mockReset();
    isMstAddressExistApiMock.mockReturnValue(true);
    getMstAddressMock.mockReset();
    getMstAddressMock.mockReturnValue('mst-address');
    isMstApiMock.mockReset();
    isMstApiMock.mockReturnValue(false);
    getPreviousAccountMock.mockReset();
    getPreviousAccountMock.mockReturnValue('prev-account');
    checkWalletMock.mockReset();
    getAppWalletsMock.mockReset();
    getAppWalletsMock.mockReturnValue([]);
    updateApiSignerMock.mockReset();
    updateApiSignerMock.mockImplementation(async () => undefined);
    getCurrentIndexerMock.mockReset();
    getCurrentIndexerMock.mockReturnValue({
      historyElementsFilter: historyElementsFilterMock,
      services: {
        explorer: {
          account: {
            createHistorySubscription: createHistorySubscriptionMock,
            getHistory: getExplorerHistoryMock,
            getAccountHistory: getExplorerHistoryMock,
          },
          asset: {
            createNewAssetsSubscription: createNewAssetsSubscriptionMock,
          },
          price: {
            getFiatPriceObject: getFiatPriceObjectMock,
            getFiatPriceUpdates: getFiatPriceUpdatesMock,
            createFiatPriceSubscription: createFiatPriceSubscriptionMock,
          },
        },
        dataParser: {
          supportedOperations: [Operation.Swap],
          parseTransactionAsHistoryItem: parseTransactionAsHistoryItemMock,
        },
      },
    });
    pushNotificationMock.mockClear();
    createExchangeRatesSubscriptionMock.mockReset();
    createExchangeRatesSubscriptionMock.mockReturnValue(() => undefined);
    simpleTransferMock.mockReset();
    simpleTransferMock.mockResolvedValue(undefined);
    getVestedTransferFeeMock.mockReset();
    getVestedTransferFeeMock.mockResolvedValue(null);
    vestedTransferMock.mockReset();
    vestedTransferMock.mockResolvedValue(undefined);
    removeHistoryMock.mockReset();
    getExplorerHistoryMock.mockReset();
    getExplorerHistoryMock.mockResolvedValue({ nodes: [], totalCount: 0 });
    historyElementsFilterMock.mockReset();
    historyElementsFilterMock.mockImplementation((value) => value);
    getUcanTokensMock.mockReset();
    getUcanTokensMock.mockResolvedValue({ marketplaceDid: 'did:market', ucan: 'ucan-token' });
    (walletApi as Record<string, unknown>).history = {};
    Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
      accountAssets: [],
      accountAssetsAddresses: [],
    });
  });

  it('builds wallet getters from local Pinia state', () => {
    const walletStore = useWalletStore();

    walletStore.accountState.address = 'addr';
    walletStore.accountState.name = 'Alice';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    walletStore.accountState.assets = [{ address: 'xor', symbol: 'XOR', name: 'SORA', decimals: 18 }] as never;
    walletStore.transactionsState.history = {
      'tx-1': { id: 'tx-1', status: TransactionStatus.InBlock },
    } as never;
    walletStore.transactionsState.activeTxsIds = ['tx-1'];
    walletStore.settingsState.shouldBalanceBeHidden = true;
    walletStore.accountState.isDesktop = true;

    expect(walletStore.address).toBe('addr');
    expect(walletStore.account).toEqual({
      address: 'addr',
      name: 'Alice',
      source: 'polkadot-js',
    });
    expect(walletStore.isLoggedIn).toBe(true);
    expect(walletStore.assetsDataTable).toEqual({
      xor: { address: 'xor', symbol: 'XOR', name: 'SORA', decimals: 18 },
    });
    expect(walletStore.firstReadyTransaction).toEqual({
      id: 'tx-1',
      status: TransactionStatus.InBlock,
    });
    expect(walletStore.shouldBalanceBeHidden).toBe(true);
    expect(walletStore.isDesktop).toBe(true);
  });

  it('exposes wallet visibility flag and transaction helpers', () => {
    const walletStore = useWalletStore();

    expect(walletStore.shouldBalanceBeHidden).toBe(false);
    expect(walletStore.isDesktop).toBe(false);

    walletStore.toggleHideBalance();
    expect(walletStore.shouldBalanceBeHidden).toBe(true);

    walletStore.addActiveTransaction('tx-1');
    expect(walletStore.transactionsState.activeTxsIds).toEqual(['tx-1']);

    walletStore.removeActiveTransactions(['tx-1']);
    expect(walletStore.transactionsState.activeTxsIds).toEqual([]);

    walletStore.setIsMstAccount(true);
    expect(walletStore.isMstAccount).toBe(true);

    storage.set('address', 'sync-address');
    storage.set('name', 'Sync User');
    storage.set('source', 'polkadot-js');
    walletStore.syncAccountWithStorage();
    expect(walletStore.account).toEqual({
      address: 'sync-address',
      name: 'Sync User',
      source: 'polkadot-js',
    });
  });

  it('exposes transaction history collections for wallet UI components', () => {
    const walletStore = useWalletStore();

    walletStore.transactionsState.history = {
      'tx-local': { id: 'tx-local', status: TransactionStatus.Finalized },
    } as never;
    walletStore.transactionsState.externalHistory = {
      'tx-external': { id: 'tx-external', status: TransactionStatus.Finalized },
    } as never;
    walletStore.transactionsState.externalHistoryUpdates = {
      'tx-update': { id: 'tx-update', status: TransactionStatus.Pending },
    } as never;
    walletStore.transactionsState.externalHistoryTotal = 3;

    expect(walletStore.history).toEqual({
      'tx-local': { id: 'tx-local', status: TransactionStatus.Finalized },
    });
    expect(walletStore.externalHistory).toEqual({
      'tx-external': { id: 'tx-external', status: TransactionStatus.Finalized },
    });
    expect(walletStore.externalHistoryUpdates).toEqual({
      'tx-update': { id: 'tx-update', status: TransactionStatus.Pending },
    });
    expect(walletStore.externalHistoryTotal).toBe(3);
  });

  it('exposes account book, source, and NFT storage aliases for wallet UI components', () => {
    const walletStore = useWalletStore();
    const storageInstance = { store: vi.fn() };

    walletStore.accountState.source = 'polkadot-js' as any;
    walletStore.accountState.book = {
      cnContact: 'Saved Contact',
    };
    walletStore.settingsState.nftStorage = storageInstance as never;

    expect(walletStore.source).toBe(AppWallet.PolkadotJS);
    expect(walletStore.book).toEqual({
      cnContact: 'Saved Contact',
    });
    expect(walletStore.nftStorage).toEqual(storageInstance);
  });

  it('exposes password timeout state and forwards MST dialog helpers', async () => {
    const walletStore = useWalletStore();

    walletStore.accountState.accountPasswordTimeout = 1_800_000;
    walletStore.accountState.accountPasswordTimestamp = { addr: 123_456 } as never;
    walletStore.transactionsState.isSignTxDialogDisabled = true;
    walletStore.transactionsState.isConfirmTxDialogDisabled = true;

    expect(walletStore.accountPasswordTimeout).toBe(1_800_000);
    expect(walletStore.accountPasswordTimestamp).toEqual({ addr: 123_456 });
    expect(walletStore.isSignTxDialogDisabled).toBe(true);
    expect(walletStore.isConfirmTxDialogDisabled).toBe(true);

    walletStore.setSignTxDialogDisabled(true);
    walletStore.setConfirmTxDialogDisabled(true);
    walletStore.setPasswordTimeout(600_000);
    walletStore.setIsMstAddressExist(true);

    const resetAddress = 'addr';
    walletStore.accountState.accountPasswordTimer = { [resetAddress]: 1 as never };
    walletStore.accountState.accountPasswordTimestamp = { [resetAddress]: 123_456 };
    walletStore.accountState.addressKeyMapping = { [resetAddress]: 'key' };
    walletStore.accountState.addressPassphraseMapping = { [resetAddress]: 'secret' };
    walletStore.resetAccountPassphrase('addr');
    expect(walletStore.accountState.isMstAddressExist).toBe(true);

    expect(walletStore.accountState.accountPasswordTimer[resetAddress] ?? null).toBeNull();
    expect(walletStore.accountState.accountPasswordTimestamp[resetAddress] ?? null).toBeNull();
    expect(walletStore.accountState.addressKeyMapping[resetAddress] ?? null).toBeNull();
    expect(walletStore.accountState.addressPassphraseMapping[resetAddress] ?? null).toBeNull();

    walletStore.accountState.address = 'addr';
    walletStore.accountState.name = 'Alice';
    walletStore.accountState.source = 'polkadot-js' as any;
    await walletStore.checkConnectedAccountSource('polkadot-js');
    await walletStore.trackPendingMstTxs();

    expect(walletStore.isSignTxDialogDisabled).toBe(true);
    expect(walletStore.isConfirmTxDialogDisabled).toBe(true);
    expect(walletStore.accountPasswordTimeout).toBe(600_000);
    expect(logoutApiMock).toHaveBeenCalledTimes(1);
    expect(startPendingTxsSubscriptionMock).not.toHaveBeenCalled();
    expect(stopPendingTxsSubscriptionMock).toHaveBeenCalledTimes(2);
  });

  it('exposes wallet fiat preferences and network fee map from Pinia state', () => {
    const walletStore = useWalletStore();

    walletStore.settingsState.apiKeys.moonpay = 'moonpay-key';
    walletStore.settingsState.alerts = [{ token: 'XOR' }] as never;
    walletStore.settingsState.allowTopUpAlert = true;
    walletStore.settingsState.allowFeePopup = false;
    walletStore.settingsState.assetsFilter = 'Verified' as never;
    walletStore.settingsState.blockNumber = 42;
    walletStore.settingsState.currency = 'eur' as never;
    walletStore.settingsState.currencies = [{ key: 'eur', symbol: '€' }] as never;
    walletStore.settingsState.filters = {
      option: 'Verified',
      verifiedOnly: true,
      zeroBalance: false,
    } as never;
    walletStore.settingsState.fiatExchangeRateObject = {
      dai: 1,
      eur: 1.25,
    } as never;
    walletStore.settingsState.indexers = {
      polkaswap: { endpoint: 'https://polkaswap.example', status: 'available' },
    } as never;
    walletStore.settingsState.indexerType = 'polkaswap' as never;
    walletStore.settingsState.isWalletLoaded = true;
    walletStore.settingsState.soraNetwork = 'prod' as never;
    walletStore.settingsState.networkFees = { swap: '1000000000' } as never;

    expect(walletStore.apiKeys).toEqual({ moonpay: 'moonpay-key' });
    expect(walletStore.moonpayApiKey).toBe('moonpay-key');
    expect(walletStore.currencySymbol).toBe('€');
    expect(walletStore.fiatExchangeRateObject).toEqual({
      dai: 1,
      eur: 1.25,
    });
    expect(walletStore.exchangeRate).toBe(1.25);
    expect(walletStore.blockNumber).toBe(42);
    expect(walletStore.isWalletLoaded).toBe(true);
    expect(walletStore.allowFeePopup).toBe(false);
    expect(walletStore.filters).toEqual({
      option: 'Verified',
      verifiedOnly: true,
      zeroBalance: false,
    });
    expect(walletStore.assetsFilter).toBe('Verified');
    expect(walletStore.currencies).toEqual([{ key: 'eur', symbol: '€' }]);
    expect(walletStore.alerts).toEqual([{ token: 'XOR' }]);
    expect(walletStore.allowTopUpAlert).toBe(true);
    expect(walletStore.indexers).toEqual({
      polkaswap: { endpoint: 'https://polkaswap.example', status: 'available' },
    });
    expect(walletStore.indexerType).toBe('polkaswap');
    expect(walletStore.currency).toBe('eur');
    expect(walletStore.networkFees).toEqual({ swap: '1000000000' });
    expect(walletStore.soraNetwork).toBe('prod');
  });

  it('wraps account connection helpers', async () => {
    const walletStore = useWalletStore();
    const account = { address: 'addr', name: 'User', source: 'polkadot-js' } as WALLET_TYPES.PolkadotJsAccount;

    await walletStore.loginAccount(account);
    expect(loginApiMock).toHaveBeenCalledWith(walletApi, account, false);
    expect(cancelAccountBoundTasksMock).not.toHaveBeenCalled();
    expect(walletStore.account).toEqual({
      address: 'addr',
      name: 'User',
      source: account.source,
    });
    expect(balanceUpdatedSubscribeMock).toHaveBeenCalledTimes(1);
    expect(updateAccountAssetsMock).toHaveBeenCalledTimes(1);
    expect(createHistorySubscriptionMock).toHaveBeenCalledWith('addr', expect.any(Function));
    expect(startPendingTxsSubscriptionMock).toHaveBeenCalledWith('mst-address');

    storage.set('address', 'addr');
    storage.set('name', 'User');
    storage.set('source', 'polkadot-js');
    changeAccountNameMock.mockImplementation((address, name) => {
      storage.set('address', address);
      storage.set('name', name);
    });

    const renamePayload = { address: 'addr', name: 'New Name' };
    await walletStore.renameAccount(renamePayload);
    expect(changeAccountNameMock).toHaveBeenCalledWith(renamePayload.address, renamePayload.name);
    expect(walletStore.account).toEqual({
      address: 'addr',
      name: 'New Name',
      source: account.source,
    });

    await walletStore.addAsset('0x1');
    expect(addAccountAssetMock).toHaveBeenCalledWith('0x1');

    const depositPayload = { asset: { address: '0x1' }, message: 'hello' } as any;
    walletStore.setAssetToNotify(depositPayload.asset);
    await walletStore.notifyOnDeposit(depositPayload);
    expect(pushNotificationMock).toHaveBeenCalledWith(depositPayload.asset, depositPayload.message);
    expect(walletStore.assetsToNotifyQueue).toEqual([]);

    const clearAccountAssetsCount = clearAccountAssetsMock.mock.calls.length;
    const accountAssetsUnsubscribeCount = accountAssetsUnsubscribeMock.mock.calls.length;
    const externalHistoryUnsubscribeCount = externalHistoryUnsubscribeMock.mock.calls.length;

    await walletStore.logout();
    expect(cancelAccountBoundTasksMock).toHaveBeenCalledTimes(1);
    expect(cancelAccountBoundTasksMock.mock.invocationCallOrder[0]).toBeLessThan(
      logoutApiMock.mock.invocationCallOrder[0]
    );
    expect(logoutApiMock).toHaveBeenCalledTimes(1);
    expect(clearAccountAssetsMock.mock.calls.length).toBe(clearAccountAssetsCount + 1);
    expect(accountAssetsUnsubscribeMock.mock.calls.length).toBe(accountAssetsUnsubscribeCount + 1);
    expect(externalHistoryUnsubscribeMock.mock.calls.length).toBe(externalHistoryUnsubscribeCount + 1);
    expect(walletStore.isLoggedIn).toBe(false);
  });

  it('cancels bridge tracking before switching an established SORA account', async () => {
    const walletStore = useWalletStore();
    const currentAccount = {
      address: 'addr-one',
      name: 'One',
      source: 'polkadot-js',
    } as WALLET_TYPES.PolkadotJsAccount;
    const nextAccount = { address: 'addr-two', name: 'Two', source: 'polkadot-js' } as WALLET_TYPES.PolkadotJsAccount;

    await walletStore.loginAccount(currentAccount);
    cancelAccountBoundTasksMock.mockClear();
    loginApiMock.mockClear();

    await walletStore.loginAccount(nextAccount);

    expect(cancelAccountBoundTasksMock).toHaveBeenCalledTimes(1);
    expect(cancelAccountBoundTasksMock.mock.invocationCallOrder[0]).toBeLessThan(
      loginApiMock.mock.invocationCallOrder[0]
    );
  });

  it('hydrates account assets immediately after login', async () => {
    const walletStore = useWalletStore();
    const account = { address: 'addr', name: 'User', source: 'polkadot-js' } as WALLET_TYPES.PolkadotJsAccount;
    const assets = [
      {
        address: 'xor-address',
        symbol: 'XOR',
        decimals: 18,
        balance: {
          transferable: '1000000000000000000',
        },
      },
    ];

    Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
      accountAssets: assets,
    });

    await walletStore.loginAccount(account);

    expect(waitForAccountPairMock).toHaveBeenCalledTimes(1);
    expect(updateAccountAssetsMock).toHaveBeenCalledTimes(1);
    expect(walletStore.accountAssets).toEqual(assets);
    expect(walletStore.accountAssetsLoaded).toBe(true);
  });

  it('tracks account asset hydration loading while balances are updating', async () => {
    const walletStore = useWalletStore();
    const account = { address: 'addr', name: 'User', source: 'polkadot-js' } as WALLET_TYPES.PolkadotJsAccount;
    let resolveUpdateAccountAssets!: () => void;

    updateAccountAssetsMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveUpdateAccountAssets = resolve;
        })
    );

    const loginPromise = walletStore.loginAccount(account);

    await vi.waitFor(() => {
      expect(walletStore.accountAssetsLoading).toBe(true);
      expect(walletStore.accountAssetsLoaded).toBe(false);
      expect(updateAccountAssetsMock).toHaveBeenCalledTimes(1);
    });

    resolveUpdateAccountAssets();
    await loginPromise;

    expect(walletStore.accountAssetsLoading).toBe(false);
    expect(walletStore.accountAssetsLoaded).toBe(true);
  });

  it.each([
    { from: '0', to: '2000000000000000000', mutation: 'replace', feeBefore: false, feeAfter: true },
    { from: '2000000000000000000', to: '500000000000000000', mutation: 'replace', feeBefore: true, feeAfter: false },
    { from: '2000000000000000000', to: '0', mutation: 'replace', feeBefore: true, feeAfter: false },
    { from: '0', to: '2000000000000000000', mutation: 'mutate', feeBefore: false, feeAfter: true },
  ])(
    'updates derived XOR balances from $from to $to after an SDK $mutation',
    async ({ from, to, mutation, feeBefore, feeAfter }) => {
      const walletStore = useWalletStore();
      let balanceUpdateHandler: (() => void) | null = null;
      const sdkAsset = {
        address: 'xor-address',
        symbol: 'XOR',
        decimals: 18,
        balance: {
          free: from,
          transferable: from,
          total: from,
          reserved: '0',
          frozen: '0',
          bonded: '0',
          locked: '0',
        },
      };

      walletStore.accountState.address = 'addr';
      walletStore.accountState.source = AppWallet.PolkadotJS;
      Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
        accountAssets: [sdkAsset],
      });
      balanceUpdatedSubscribeMock.mockImplementationOnce((handler: () => void) => {
        balanceUpdateHandler = handler;
        return { unsubscribe: accountAssetsUnsubscribeMock };
      });

      await walletStore.subscribeOnAccountAssets();

      const accountXor = computed(() => walletStore.accountAssetsAddressTable['xor-address']);
      const transferable = computed(() => accountXor.value?.balance?.transferable ?? '0');
      const hasNetworkFee = computed(() =>
        FPNumber.fromCodecValue(transferable.value).gte(FPNumber.fromCodecValue('1000000000000000000'))
      );
      const previousSnapshot = accountXor.value;

      expect(transferable.value).toBe(from);
      expect(hasNetworkFee.value).toBe(feeBefore);

      const nextBalance = { ...sdkAsset.balance, free: to, transferable: to, total: to };
      if (mutation === 'replace') {
        sdkAsset.balance = nextBalance;
      } else {
        Object.assign(sdkAsset.balance, nextBalance);
      }
      balanceUpdateHandler?.();

      expect(transferable.value).toBe(to);
      expect(hasNetworkFee.value).toBe(feeAfter);
      expect(accountXor.value).not.toBe(previousSnapshot);
      expect(previousSnapshot.balance.transferable).toBe(from);
    }
  );

  it('keeps previous account balances visible while account asset hydration rebuilds the SDK list', async () => {
    const walletStore = useWalletStore();
    let resolveUpdateAccountAssets!: () => void;
    let balanceUpdateHandler: (() => void) | null = null;
    const previousAssets = [
      {
        address: 'xor-address',
        symbol: 'XOR',
        decimals: 18,
        balance: {
          transferable: '1000000000000000000',
          total: '1000000000000000000',
          locked: '0',
        },
      },
      {
        address: 'kusd-address',
        symbol: 'KUSD',
        decimals: 18,
        balance: {
          transferable: '2000000000000000000',
          total: '2000000000000000000',
          locked: '0',
        },
      },
    ];
    const partialAssets = [
      {
        ...previousAssets[0],
        balance: {
          transferable: '0',
          total: '0',
          locked: '0',
        },
      },
    ];
    const finalAssets = [
      {
        ...previousAssets[0],
        balance: {
          transferable: '900000000000000000',
          total: '900000000000000000',
          locked: '0',
        },
      },
      previousAssets[1],
    ];
    const liveAssets = [
      finalAssets[0],
      {
        ...previousAssets[1],
        balance: {
          transferable: '2500000000000000000',
          total: '2500000000000000000',
          locked: '0',
        },
      },
    ];

    walletStore.accountState.address = 'addr';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    walletStore.setAccountAssets(previousAssets as never);

    balanceUpdatedSubscribeMock.mockImplementationOnce((handler: () => void) => {
      balanceUpdateHandler = handler;
      return { unsubscribe: accountAssetsUnsubscribeMock };
    });
    updateAccountAssetsMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
            accountAssets: partialAssets,
          });
          balanceUpdateHandler?.();
          resolveUpdateAccountAssets = () => {
            Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
              accountAssets: finalAssets,
            });
            resolve();
          };
        })
    );

    const hydrationPromise = walletStore.subscribeOnAccountAssets();

    await vi.waitFor(() => {
      expect(updateAccountAssetsMock).toHaveBeenCalledTimes(1);
    });

    expect(balanceUpdatedSubscribeMock).not.toHaveBeenCalled();
    expect(walletStore.accountAssets).toEqual(previousAssets);

    resolveUpdateAccountAssets();
    await hydrationPromise;

    expect(balanceUpdatedSubscribeMock).toHaveBeenCalledTimes(1);
    expect(walletStore.accountAssets).toEqual(finalAssets);

    Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
      accountAssets: liveAssets,
    });
    balanceUpdateHandler?.();

    expect(walletStore.accountAssets).toEqual(liveAssets);
  });

  it('does not clear SDK account assets when refreshing balances for the same account', async () => {
    const walletStore = useWalletStore();
    const assets = [
      {
        address: 'dai-address',
        symbol: 'DAI',
        decimals: 18,
        balance: {
          transferable: '1000000000000000000',
          total: '1000000000000000000',
          locked: '0',
        },
      },
    ];

    walletStore.accountState.address = 'addr';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
      accountAssets: assets,
    });

    await walletStore.subscribeOnAccountAssets();

    const clearAccountAssetsCount = clearAccountAssetsMock.mock.calls.length;
    expect(walletStore.accountAssets).toEqual(assets);

    await walletStore.subscribeOnAccountAssets();

    expect(clearAccountAssetsMock.mock.calls.length).toBe(clearAccountAssetsCount);
    expect(walletStore.accountAssets).toEqual(assets);
  });

  it('preserves the same account snapshot while reconnecting after a network reset', async () => {
    const walletStore = useWalletStore();
    let finishHydration!: () => void;
    const assets = [{ address: 'xor-address', symbol: 'XOR', decimals: 18, balance: { transferable: '1' } }];
    walletStore.accountState.address = 'addr';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    walletStore.setAccountAssets(assets as never);

    await walletStore.resetNetworkSubscriptions();
    updateAccountAssetsMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishHydration = () => {
            Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
              accountAssets: assets,
            });
            resolve();
          };
        })
    );

    const hydrationPromise = walletStore.subscribeOnAccountAssets();

    expect(walletStore.accountAssets).toEqual(assets);
    expect(walletStore.accountAssetsLoading).toBe(true);
    finishHydration();
    await hydrationPromise;
    expect(walletStore.accountAssets).toEqual(assets);
    expect(walletStore.accountAssetsLoaded).toBe(true);
  });

  it.each([false, true])(
    'clears prior account balances while a new account hydrates after network reset: %s',
    async (resetNetwork) => {
      const walletStore = useWalletStore();
      let oldBalanceUpdateHandler: (() => void) | null = null;
      let finishHydration!: () => void;
      const previousAsset = {
        address: 'xor-address',
        symbol: 'XOR',
        decimals: 18,
        balance: { transferable: '2000000000000000000' },
      };
      const nextAsset = {
        ...previousAsset,
        balance: { transferable: '500000000000000000' },
      };

      walletStore.accountState.address = 'previous-account';
      walletStore.accountState.source = AppWallet.PolkadotJS;
      Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
        accountAssets: [previousAsset],
      });
      balanceUpdatedSubscribeMock.mockImplementationOnce((handler: () => void) => {
        oldBalanceUpdateHandler = handler;
        return { unsubscribe: accountAssetsUnsubscribeMock };
      });

      await walletStore.subscribeOnAccountAssets();
      expect(walletStore.accountAssets).toEqual([previousAsset]);

      if (resetNetwork) {
        await walletStore.resetNetworkSubscriptions();
      }

      updateAccountAssetsMock.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishHydration = () => {
              Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
                accountAssets: [nextAsset],
              });
              resolve();
            };
          })
      );
      walletStore.accountState.address = 'next-account';

      const hydrationPromise = walletStore.subscribeOnAccountAssets();

      expect(walletStore.accountAssets).toEqual([]);
      expect(walletStore.accountAssetsLoading).toBe(true);
      expect(walletStore.accountAssetsLoaded).toBe(false);
      oldBalanceUpdateHandler?.();
      expect(walletStore.accountAssets).toEqual([]);

      finishHydration();
      await hydrationPromise;

      expect(walletStore.accountAssets).toEqual([nextAsset]);
      expect(walletStore.accountAssetsLoaded).toBe(true);
      Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
        accountAssets: [previousAsset],
      });
      oldBalanceUpdateHandler?.();
      expect(walletStore.accountAssets).toEqual([nextAsset]);
    }
  );

  it.each(['resetAccountAssetsSubscription', 'resetNetworkSubscriptions', 'logout'] as const)(
    'discards pending account hydration after %s',
    async (resetAction) => {
      const walletStore = useWalletStore();
      let finishHydration!: () => void;
      walletStore.accountState.address = 'addr';
      walletStore.accountState.source = AppWallet.PolkadotJS;
      updateAccountAssetsMock.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishHydration = resolve;
          })
      );

      const hydrationPromise = walletStore.subscribeOnAccountAssets();

      expect(walletStore.accountAssetsLoading).toBe(true);
      await walletStore[resetAction]();
      Object.assign(((walletApi as Record<string, unknown>).assets ??= {}) as Record<string, unknown>, {
        accountAssets: [
          {
            address: 'xor-address',
            symbol: 'XOR',
            decimals: 18,
            balance: { transferable: '2000000000000000000' },
          },
        ],
      });
      finishHydration();
      await hydrationPromise;

      expect(walletStore.accountAssets).toEqual([]);
      expect(walletStore.accountState.accountAssetsSubscription).toBeNull();
      expect(walletStore.accountAssetsLoading).toBe(false);
      expect(walletStore.accountAssetsLoaded).toBe(false);
      expect(balanceUpdatedSubscribeMock).not.toHaveBeenCalled();
    }
  );

  it('does not start account hydration when account-pair readiness arrives after a reset', async () => {
    const walletStore = useWalletStore();
    let resumeAccountPair!: () => void;
    const pairReady = new Promise<void>((resolve) => {
      resumeAccountPair = resolve;
    });
    walletStore.accountState.address = 'addr';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    waitForAccountPairMock.mockImplementationOnce(async (handler) => {
      await pairReady;
      return await handler?.();
    });

    const hydrationPromise = walletStore.subscribeOnAccountAssets();

    expect(updateAccountAssetsMock).not.toHaveBeenCalled();
    walletStore.resetAccountAssetsSubscription();
    resumeAccountPair();
    await hydrationPromise;

    expect(updateAccountAssetsMock).not.toHaveBeenCalled();
    expect(balanceUpdatedSubscribeMock).not.toHaveBeenCalled();
    expect(walletStore.accountAssetsLoading).toBe(false);
    expect(walletStore.accountAssetsLoaded).toBe(false);
  });

  it('marks account asset hydration settled after an empty asset update', async () => {
    const walletStore = useWalletStore();
    const account = { address: 'addr', name: 'User', source: 'polkadot-js' } as WALLET_TYPES.PolkadotJsAccount;

    await walletStore.loginAccount(account);

    expect(walletStore.accountAssets).toEqual([]);
    expect(walletStore.accountAssetsLoading).toBe(false);
    expect(walletStore.accountAssetsLoaded).toBe(true);
  });

  it('does not report a failed balance read as an empty loaded portfolio', async () => {
    const walletStore = useWalletStore();
    walletStore.accountState.address = 'addr';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    updateAccountAssetsMock.mockRejectedValue(new Error('Node disconnected'));
    vi.useFakeTimers();
    try {
      const hydration = walletStore.subscribeOnAccountAssets();
      await vi.advanceTimersByTimeAsync(7_000);
      await hydration;

      expect(walletStore.accountAssets).toEqual([]);
      expect(walletStore.accountAssetsLoading).toBe(false);
      expect(walletStore.accountAssetsLoaded).toBe(false);
      expect(balanceUpdatedSubscribeMock).not.toHaveBeenCalled();
      expect(updateAccountAssetsMock).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(updateAccountAssetsMock).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers a transient balance failure automatically without refreshing the page', async () => {
    const walletStore = useWalletStore();
    walletStore.accountState.address = 'addr';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    const assets = [{ address: 'xor', balance: { transferable: '100' } }];
    updateAccountAssetsMock.mockRejectedValueOnce(new Error('Temporary node failure'));
    updateAccountAssetsMock.mockImplementationOnce(async () => {
      Object.assign(walletApi.assets, { accountAssets: assets });
    });
    vi.useFakeTimers();
    try {
      const hydration = walletStore.subscribeOnAccountAssets();
      await vi.advanceTimersByTimeAsync(999);
      expect(walletStore.accountAssetsLoaded).toBe(false);
      expect(walletStore.accountAssetsLoading).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      await hydration;

      expect(updateAccountAssetsMock).toHaveBeenCalledTimes(2);
      expect(walletStore.accountAssetsLoaded).toBe(true);
      expect(walletStore.accountAssetsLoading).toBe(false);
      expect(walletStore.accountAssets).toEqual(assets);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels a failed old-account retry as soon as a new account is selected', async () => {
    const walletStore = useWalletStore();
    walletStore.accountState.address = 'first';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    updateAccountAssetsMock.mockRejectedValueOnce(new Error('Temporary node failure'));
    vi.useFakeTimers();
    try {
      const oldHydration = walletStore.subscribeOnAccountAssets();
      await vi.advanceTimersByTimeAsync(0);
      await walletStore.loginAccount({ address: 'second', name: '', source: AppWallet.PolkadotJS });
      await oldHydration;
      await vi.advanceTimersByTimeAsync(10_000);

      expect(walletStore.address).toBe('second');
      expect(walletStore.accountAssetsLoaded).toBe(true);
      expect(updateAccountAssetsMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps balances unsettled when the live balance subscription cannot start', async () => {
    const walletStore = useWalletStore();
    walletStore.accountState.address = 'addr';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    balanceUpdatedSubscribeMock.mockImplementationOnce(() => {
      throw new Error('Subscription unavailable');
    });

    await walletStore.subscribeOnAccountAssets();

    expect(walletStore.accountAssetsLoaded).toBe(false);
    expect(walletStore.accountAssetsLoading).toBe(false);
    expect(walletStore.accountState.accountAssetsSubscription).toBeNull();
  });

  it('clears all previous account snapshots synchronously when storage changes identity', () => {
    const walletStore = useWalletStore();
    walletStore.accountState.address = 'previous';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    walletStore.setAccountAssets([{ address: 'xor', balance: { transferable: '100' } }] as never);
    walletStore.accountState.accountAssetsLoaded = true;
    walletStore.transactionsState.history = { old: { id: 'old' } } as never;
    walletStore.transactionsState.externalHistory = { old: { id: 'old' } } as never;
    walletStore.transactionsState.externalHistoryTotal = 1;
    walletStore.transactionsState.pendingMstTransactions = [{ id: 'old' }] as never;
    storage.set('address', 'next');
    storage.set('source', AppWallet.PolkadotJS);

    walletStore.syncAccountWithStorage();

    expect(walletStore.address).toBe('next');
    expect(walletStore.accountAssets).toEqual([]);
    expect(walletStore.accountAssetsLoaded).toBe(false);
    expect(walletStore.transactionsState.history).toEqual({});
    expect(walletStore.transactionsState.externalHistory).toEqual({});
    expect(walletStore.transactionsState.externalHistoryTotal).toBe(0);
    expect(walletStore.transactionsState.pendingMstTransactions).toEqual([]);
  });

  it('serializes rapid account selections and only hydrates the latest account', async () => {
    const walletStore = useWalletStore();
    const first = { address: 'first', name: 'First', source: AppWallet.PolkadotJS };
    const second = { address: 'second', name: 'Second', source: AppWallet.PolkadotJS };
    let finishFirst!: () => void;
    loginApiMock.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      storage.set('address', first.address);
      storage.set('source', first.source);
    });

    const firstLogin = walletStore.loginAccount(first);
    await vi.waitFor(() => expect(loginApiMock).toHaveBeenCalledTimes(1));
    const secondLogin = walletStore.loginAccount(second);
    expect(loginApiMock).toHaveBeenCalledTimes(1);
    finishFirst();
    await Promise.all([firstLogin, secondLogin]);

    expect(walletStore.address).toBe('second');
    expect(loginApiMock).toHaveBeenCalledTimes(2);
    expect(updateAccountAssetsMock).toHaveBeenCalledTimes(1);
    expect(createHistorySubscriptionMock).toHaveBeenCalledTimes(1);
    expect(createHistorySubscriptionMock).toHaveBeenCalledWith('second', expect.any(Function));
  });

  it('allows the next account to connect after a wallet provider rejects a login', async () => {
    const walletStore = useWalletStore();
    loginApiMock.mockRejectedValueOnce(new Error('Wallet unavailable'));

    await expect(
      walletStore.loginAccount({ address: 'first', name: '', source: AppWallet.PolkadotJS })
    ).rejects.toThrow('Wallet unavailable');
    expect(walletStore.accountAssetsLoaded).toBe(false);
    expect(walletStore.accountAssetsLoading).toBe(false);

    await walletStore.loginAccount({ address: 'second', name: '', source: AppWallet.PolkadotJS });
    expect(walletStore.address).toBe('second');
    expect(walletStore.accountAssetsLoaded).toBe(true);
  });

  it('switches accounts without waiting for old balance hydration to finish', async () => {
    const walletStore = useWalletStore();
    let finishFirst!: () => void;
    updateAccountAssetsMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFirst = resolve;
        })
    );
    const firstLogin = walletStore.loginAccount({ address: 'first', name: 'First', source: AppWallet.PolkadotJS });
    await vi.waitFor(() => expect(updateAccountAssetsMock).toHaveBeenCalledTimes(1));

    await walletStore.loginAccount({ address: 'second', name: 'Second', source: AppWallet.PolkadotJS });
    expect(walletStore.address).toBe('second');
    expect(walletStore.accountAssetsLoaded).toBe(true);
    finishFirst();
    await firstLogin;

    expect(createHistorySubscriptionMock).toHaveBeenCalledTimes(1);
    expect(createHistorySubscriptionMock).toHaveBeenCalledWith('second', expect.any(Function));
  });

  it('keeps logout final when a previous SDK login completes late', async () => {
    const walletStore = useWalletStore();
    let finishLogin!: () => void;
    loginApiMock.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finishLogin = resolve;
      });
      storage.set('address', 'late-account');
      storage.set('source', AppWallet.PolkadotJS);
    });
    const login = walletStore.loginAccount({ address: 'late-account', name: '', source: AppWallet.PolkadotJS });
    await vi.waitFor(() => expect(loginApiMock).toHaveBeenCalledTimes(1));
    const logout = walletStore.logout();
    finishLogin();
    await Promise.all([login, logout]);

    expect(walletStore.isLoggedIn).toBe(false);
    expect(walletStore.accountAssetsLoaded).toBe(false);
    expect(updateAccountAssetsMock).not.toHaveBeenCalled();
    expect(logoutApiMock).toHaveBeenCalledTimes(1);
  });

  it('cancels an already queued cross-tab login when storage tracking stops', async () => {
    const walletStore = useWalletStore();
    vi.useFakeTimers();
    try {
      walletStore.subscribeToStorageUpdates();
      storage.set('address', 'stale-tab');
      storage.set('source', AppWallet.PolkadotJS);
      window.dispatchEvent(new Event('storage'));
      walletStore.resetStorageUpdatesSubscription();
      await vi.advanceTimersByTimeAsync(150);
      expect(loginApiMock).not.toHaveBeenCalled();
    } finally {
      walletStore.resetStorageUpdatesSubscription();
      vi.useRealTimers();
    }
  });

  it('reconnects the SDK and hydrates balances after an account switch in another tab', async () => {
    const walletStore = useWalletStore();
    walletStore.accountState.address = 'first';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    walletStore.subscribeToStorageUpdates();

    try {
      storage.set('address', 'second');
      storage.set('source', AppWallet.PolkadotJS);
      storage.set('name', 'Second');
      window.dispatchEvent(new Event('storage'));

      await vi.waitFor(() => expect(walletStore.address).toBe('second'));
      expect(loginApiMock).toHaveBeenCalledWith(
        walletApi,
        {
          address: 'second',
          name: 'Second',
          source: AppWallet.PolkadotJS,
        },
        false
      );
      await vi.waitFor(() => expect(walletStore.accountAssetsLoaded).toBe(true));
      expect(createHistorySubscriptionMock).toHaveBeenCalledWith('second', expect.any(Function));
    } finally {
      walletStore.resetStorageUpdatesSubscription();
    }
  });

  it('keeps global price alerts across logout and only evaluates newly reported prices', async () => {
    const walletStore = useWalletStore();
    await walletStore.subscribeOnAlerts();
    await walletStore.subscribeOnFiatPrice();
    const subject = createPriceAlertSubscriptionMock.mock.results[0].value;
    const notify = createFiatPriceSubscriptionMock.mock.calls[0][0];
    await walletStore.logout();
    notify({ val: '2' });
    expect(subject.next).toHaveBeenCalledWith({ val: '2' });
    expect(walletStore.fiatPriceObject).toEqual({ xor: '1', val: '2' });
    walletStore.resetAlertsSubscription();
    expect(subject.unsubscribe).toHaveBeenCalledOnce();
  });

  it('detaches the previous alert stream and skips initialization after teardown', async () => {
    const walletStore = useWalletStore();
    await walletStore.subscribeOnAlerts();
    const first = createPriceAlertSubscriptionMock.mock.results[0].value;
    const pending = walletStore.subscribeOnAlerts();
    walletStore.resetAlertsSubscription();
    await pending;
    expect(first.unsubscribe).toHaveBeenCalledOnce();
    expect(createPriceAlertSubscriptionMock).toHaveBeenCalledOnce();
    expect(walletStore.accountState.alertSubject).toBeNull();
  });

  it('ignores an earlier asset inventory that finishes after a replacement request', async () => {
    const walletStore = useWalletStore();
    const stale = Promise.withResolvers<TestAsset[]>();
    const latest = { address: 'new', symbol: 'NEW' };
    getAssetsMock.mockReturnValueOnce(stale.promise).mockResolvedValueOnce([latest]);
    const pending = walletStore.subscribeOnAssets();
    await walletStore.subscribeOnAssets();
    stale.resolve([{ address: 'old', symbol: 'OLD' }]);
    await pending;
    expect(walletStore.assets).toEqual([latest]);
    expect(createNewAssetsSubscriptionMock).toHaveBeenCalledOnce();
  });

  it('ignores asset notifications after reset and clears the completed request timer', async () => {
    const walletStore = useWalletStore();
    vi.useFakeTimers();
    try {
      const timerCount = vi.getTimerCount();
      await walletStore.subscribeOnAssets();
      const notify = createNewAssetsSubscriptionMock.mock.calls[0][0];
      const latest = { address: 'new', symbol: 'NEW' };
      notify([latest]);
      walletStore.resetAssetsSubscription();
      notify([{ address: 'late', symbol: 'LATE' }]);
      expect(walletStore.assets).toEqual([latest]);
      expect(vi.getTimerCount()).toBe(timerCount);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forwards wallet settings actions', async () => {
    const walletStore = useWalletStore();
    const apiKeys = { foo: 'bar', googleApi: 'google-api', googleClientId: 'google-client' };
    const exchangeRateUnsubMock = vi.fn();

    createExchangeRatesSubscriptionMock.mockImplementation((handler: (value: Record<string, number>) => void) => {
      handler({ eur: 1.4 });
      return exchangeRateUnsubMock;
    });

    await walletStore.setApiKeys(apiKeys);
    expect(walletStore.settingsState.apiKeys).toEqual(apiKeys);
    expect(setGoogleDriveOptionsMock).toHaveBeenCalledWith('google-api', 'google-client');

    await walletStore.subscribeOnAlerts();
    expect(createPriceAlertSubscriptionMock).toHaveBeenCalledTimes(1);

    await walletStore.subscribeOnExchangeRatesApi();
    expect(createExchangeRatesSubscriptionMock).toHaveBeenCalledTimes(1);
    expect(walletStore.settingsState.fiatExchangeRateObject).toEqual({ dai: 1, eur: 1.4 });

    await walletStore.setTheme(Theme.DARK);
    expect(walletStore.theme).toBe(Theme.DARK);
  });

  it('keeps the app and wallet themes in sync across both toggle directions', async () => {
    const store = useWalletStore();
    await store.setTheme(Theme.LIGHT);
    await store.toggleTheme();
    expect(store.theme).toBe(Theme.DARK);
    expect(store.libraryTheme).toBe('dark');
    await store.toggleTheme();
    expect(store.theme).toBe(Theme.LIGHT);
    expect(store.libraryTheme).toBe('light');
  });

  it('exposes wallet permissions locally and keeps them in sync with updates', () => {
    const walletStore = useWalletStore();

    expect(walletStore.permissions.createAssets).toBe(true);
    expect(walletStore.permissions.bridgeAssets).toBe(true);

    walletStore.setPermissions({ bridgeAssets: false });

    expect(walletStore.permissions.bridgeAssets).toBe(false);
    expect(walletStore.permissions.swapAssets).toBe(true);
    expect(walletStore.settingsState.permissions.bridgeAssets).toBe(false);
    expect(walletStore.settingsState.permissions.swapAssets).toBe(true);
    expect(walletStore.permissions).toEqual(walletStore.settingsState.permissions);
    expect(walletRuntimeBridge.store.commit).not.toHaveBeenCalled();
  });

  it('owns the wallet loaded flag locally while mirroring the compat mutation', () => {
    const walletStore = useWalletStore();

    walletStore.setWalletLoaded(true);

    expect(walletStore.isWalletLoaded).toBe(true);
    expect(walletStore.settingsState.isWalletLoaded).toBe(true);
    expect(walletRuntimeBridge.store.commit).not.toHaveBeenCalled();
  });

  it('owns address-book, pinning, and tx-detail mutations locally while mirroring compat commits', () => {
    const walletStore = useWalletStore();

    walletStore.setAddressToBook({ address: 'cnV5Cyx', name: 'Alice' } as never);
    walletStore.setMultiplePinnedAssets(['xor', 'val', 'xor']);
    walletStore.setTxDetailsId('tx-1');
    walletStore.saveExternalHistoryUpdates(true);
    walletStore.transactionsState.externalHistory = { 'tx-1': { id: 'tx-1' } } as never;
    walletStore.transactionsState.externalHistoryUpdates = { 'tx-2': { id: 'tx-2' } } as never;
    walletStore.transactionsState.externalHistoryTotal = 2;
    walletStore.resetExternalHistory();
    walletStore.resetTxDetailsId();
    walletStore.removeAddressFromBook('cnV5Cyx');

    expect(walletStore.accountState.book).toEqual({});
    expect(walletStore.accountState.pinnedAssets).toEqual(['xor', 'val']);
    expect(walletStore.transactionsState.selectedTxId).toBeNull();
    expect(walletStore.transactionsState.saveExternalHistoryUpdates).toBe(true);
    expect(walletStore.transactionsState.externalHistory).toEqual({});
    expect(walletStore.transactionsState.externalHistoryUpdates).toEqual({});
    expect(walletStore.transactionsState.externalHistoryTotal).toBe(0);
    expect(walletRuntimeBridge.store.commit).not.toHaveBeenCalled();
  });

  it('rejects a missing or replaced transfer asset instead of reporting success or sending a different token', async () => {
    const walletStore = useWalletStore();
    const routerStore = useRouterStore();
    walletStore.accountState.address = 'addr';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    Object.assign(walletApi, { address: 'addr' });
    const asset = { address: 'a', symbol: 'A', decimals: 6 } as never;
    const reviewed = { asset, to: 'cnRecipient', amount: '1' };
    for (const current of [undefined, { address: 'b', decimals: 6 }, { address: 'a', decimals: 18 }]) {
      routerStore.setCurrentParams({ asset: current });
      await expect(walletStore.transfer(reviewed)).rejects.toThrow();
    }
    routerStore.setCurrentParams({ asset });
    Object.assign(walletApi, { address: 'other' });
    await expect(walletStore.transfer(reviewed)).rejects.toThrow();
    expect(simpleTransferMock).not.toHaveBeenCalled();
  });

  it('owns transfer and vested transfer account actions locally', async () => {
    const walletStore = useWalletStore();
    const routerStore = useRouterStore();
    walletStore.accountState.address = 'addr';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    Object.assign(walletApi, { address: 'addr' });
    const asset = { address: 'xor', symbol: 'XOR', decimals: 18 } as never;
    const fee = { formatted: '0.01' } as never;

    routerStore.setCurrentParams({ asset });
    walletStore.settingsState.blockNumber = 120;
    getVestedTransferFeeMock.mockResolvedValueOnce(fee);

    await walletStore.transfer({ asset, to: 'cnRecipient', amount: '12' });
    const result = await walletStore.getVestedTransferFee({
      to: 'cnRecipient',
      startBlock: 136,
      asset,
      amount: '12',
      vestingPercent: 40,
      unlockPeriodInDays: 30,
    });
    await walletStore.vestedTransfer({
      to: 'cnRecipient',
      asset,
      amount: '12',
      vestingPercent: 40,
      unlockPeriodInDays: 30,
      startBlock: 136,
    });

    expect(simpleTransferMock).toHaveBeenCalledWith(asset, 'cnRecipient', '12');
    expect(getVestedTransferFeeMock).toHaveBeenCalledWith(asset, '12', 136, 40, 30, 'cnRecipient');
    expect(result).toBe(fee);
    expect(vestedTransferMock).toHaveBeenCalledWith(asset, 'cnRecipient', '12', 136, 40, 30);
  });

  it('forwards wallet route synchronization through the router store', () => {
    const walletStore = useWalletStore();
    const routerStore = useRouterStore();
    const checkCurrentRouteSpy = vi.spyOn(routerStore, 'checkCurrentRoute');

    walletStore.syncWalletRoute();

    expect(checkCurrentRouteSpy).toHaveBeenCalledTimes(1);

    walletStore.navigate({ name: RouteNames.WalletSend, params: { address: 'cnRecipient' } });

    expect(routerStore.current).toBe(RouteNames.WalletSend);
    expect(routerStore.currentParams).toEqual({ address: 'cnRecipient' });
  });

  it('prepares the wallet runtime entry route through the wallet boundary', () => {
    const walletStore = useWalletStore();
    const routerStore = useRouterStore();
    const navigateSpy = vi.spyOn(routerStore, 'navigate');

    walletStore.accountState.address = '';
    walletStore.accountState.source = '' as never;
    walletStore.prepareWalletEntryNavigation();
    expect(navigateSpy).toHaveBeenCalledWith({ name: RouteNames.WalletConnection });

    navigateSpy.mockClear();
    walletStore.accountState.address = 'cnUser';
    walletStore.accountState.source = 'sora' as never;
    routerStore.navigate({ name: RouteNames.WalletSend });

    walletStore.prepareWalletEntryNavigation();

    expect(navigateSpy).toHaveBeenCalledWith({ name: RouteNames.Wallet });
  });

  it('owns external history and NFT storage actions locally while mirroring compat commits', async () => {
    const walletStore = useWalletStore();

    walletStore.setSoraNetwork(SoraNetwork.Prod);
    walletStore.transactionsState.externalHistory = {
      'tx-existing': { id: 'tx-existing', type: Operation.Swap },
    } as never;
    walletStore.transactionsState.externalHistoryUpdates = {
      'tx-external': { id: 'tx-external', type: Operation.Swap },
    } as never;
    walletStore.transactionsState.activeTxsIds = ['tx-internal', 'tx-keep'];
    (walletApi as Record<string, unknown>).history = {
      'tx-internal': { id: 'tx-internal', type: Operation.Swap },
    };

    getExplorerHistoryMock.mockResolvedValueOnce({
      nodes: [{ id: 'tx-internal' }, { id: 'tx-external' }],
      totalCount: 2,
    });
    parseTransactionAsHistoryItemMock.mockImplementation(async (transaction: { id: string }) => ({
      id: transaction.id,
      type: Operation.Swap,
    }));

    await walletStore.getExternalHistory({
      address: 'cnUser',
      assetAddress: 'xor',
      pageAmount: 2,
      page: 3,
      query: { statuses: ['SUCCESS'] } as never,
    });
    await walletStore.createNftStorageInstance();

    expect(historyElementsFilterMock).toHaveBeenCalledWith({
      assetAddress: 'xor',
      operations: [Operation.Swap],
      query: { statuses: ['SUCCESS'] },
    });
    expect(getExplorerHistoryMock).toHaveBeenCalledWith('cnUser', {
      filter: {
        assetAddress: 'xor',
        operations: [Operation.Swap],
        query: { statuses: ['SUCCESS'] },
      },
      first: 2,
      offset: 4,
      orderBy: ['TIMESTAMP_DESC', 'ID_DESC'],
    });
    expect(removeHistoryMock).toHaveBeenCalledWith('tx-internal');
    expect(walletStore.transactionsState.activeTxsIds).toEqual(['tx-keep']);
    expect(walletStore.transactionsState.externalHistory).toEqual({
      'tx-existing': { id: 'tx-existing', type: Operation.Swap },
      'tx-internal': { id: 'tx-internal', type: Operation.Swap },
      'tx-external': { id: 'tx-external', type: Operation.Swap },
    });
    expect(walletStore.transactionsState.externalHistoryUpdates).toEqual({});
    expect(walletStore.transactionsState.externalHistoryTotal).toBe(2);
    expect(getUcanTokensMock).toHaveBeenCalledTimes(1);
    expect(walletStore.settingsState.nftStorage?.constructor.name).toBe('NFTStorage');
    expect(walletStore.settingsState.nftStorage?.store).toEqual(expect.any(Function));
    expect(walletRuntimeBridge.store.commit).not.toHaveBeenCalled();
  });

  it('rejects missing NFT upload credentials instead of creating an unauthenticated client', async () => {
    const walletStore = useWalletStore();
    walletStore.settingsState.soraNetwork = SoraNetwork.Test;
    walletStore.settingsState.apiKeys = { nftStorage: '' };

    await expect(walletStore.createNftStorageInstance()).rejects.toThrow('unknownErrorText');

    expect(walletStore.settingsState.nftStorage).toBeNull();
    expect(getUcanTokensMock).not.toHaveBeenCalled();
  });

  it('clears stale NFT clients and propagates marketplace credential failures to the notification flow', async () => {
    const walletStore = useWalletStore();
    walletStore.settingsState.soraNetwork = SoraNetwork.Prod;
    walletStore.settingsState.nftStorage = new NFTStorage({ token: 'fixture-token' });
    getUcanTokensMock.mockRejectedValueOnce(new Error('Marketplace unavailable'));

    await expect(walletStore.createNftStorageInstance()).rejects.toThrow('unknownErrorText');

    expect(walletStore.settingsState.nftStorage).toBeNull();
  });

  it('rejects empty marketplace upload credentials without leaving a client available', async () => {
    const walletStore = useWalletStore();
    walletStore.settingsState.soraNetwork = SoraNetwork.Prod;
    walletStore.settingsState.apiKeys = { nftStorage: '' };
    getUcanTokensMock.mockResolvedValueOnce({ marketplaceDid: 'did:market', ucan: '' });

    await expect(walletStore.createNftStorageInstance()).rejects.toThrow('unknownErrorText');

    expect(walletStore.settingsState.nftStorage).toBeNull();
  });

  it('keeps usable account activity when one indexer history row cannot be parsed', async () => {
    const walletStore = useWalletStore();
    const parseError = new Error('bad history row');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    getExplorerHistoryMock.mockResolvedValueOnce({
      nodes: [{ id: 'tx-bad' }, { id: 'tx-good' }],
      totalCount: 2,
    });
    parseTransactionAsHistoryItemMock
      .mockRejectedValueOnce(parseError)
      .mockResolvedValueOnce({ id: 'tx-good', type: Operation.Swap });

    try {
      await walletStore.getExternalHistory({
        address: 'cnUser',
        pageAmount: 2,
        page: 1,
      });

      expect(warnSpy).toHaveBeenCalledWith('[wallet] Failed to parse indexer history item', parseError);
      expect(walletStore.transactionsState.externalHistory).toEqual({
        'tx-good': { id: 'tx-good', type: Operation.Swap },
      });
      expect(walletStore.transactionsState.externalHistoryTotal).toBe(2);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('skips malformed, blank, duplicate, and unparsable external history rows', async () => {
    const walletStore = useWalletStore();

    walletStore.transactionsState.externalHistory = {
      'tx-existing': { id: 'tx-existing', type: Operation.Swap },
    } as never;

    getExplorerHistoryMock.mockResolvedValueOnce({
      nodes: [
        null,
        {},
        { id: '' },
        { id: '   ' },
        { id: 42 },
        { id: ['tx-array'] },
        { id: 'tx-existing' },
        { id: 'tx-null' },
        { id: 'tx-good' },
      ],
      totalCount: 9,
    } as never);
    parseTransactionAsHistoryItemMock.mockImplementation(async (transaction: { id: string }) => {
      if (transaction.id === 'tx-null') return null;

      return {
        id: transaction.id,
        type: Operation.Swap,
      };
    });

    const ids = await walletStore.getExternalHistory({
      address: 'cnUser',
      pageAmount: 9,
      page: 1,
    });
    expect(ids).toEqual(['tx-existing', 'tx-good']);

    expect(parseTransactionAsHistoryItemMock).toHaveBeenCalledTimes(2);
    expect(parseTransactionAsHistoryItemMock).toHaveBeenNthCalledWith(1, { id: 'tx-null' });
    expect(parseTransactionAsHistoryItemMock).toHaveBeenNthCalledWith(2, { id: 'tx-good' });
    expect(walletStore.transactionsState.externalHistory).toEqual({
      'tx-existing': { id: 'tx-existing', type: Operation.Swap },
      'tx-good': { id: 'tx-good', type: Operation.Swap },
    });
    expect(walletStore.transactionsState.externalHistoryTotal).toBe(9);
  });

  it('skips external history rows when the parser returns a different transaction id', async () => {
    const walletStore = useWalletStore();

    getExplorerHistoryMock.mockResolvedValueOnce({
      nodes: [{ id: 'tx-row' }],
      totalCount: 1,
    });
    parseTransactionAsHistoryItemMock.mockResolvedValueOnce({
      id: 'tx-other',
      type: Operation.Swap,
    });

    await walletStore.getExternalHistory({
      address: 'cnUser',
      pageAmount: 1,
      page: 1,
    });

    expect(parseTransactionAsHistoryItemMock).toHaveBeenCalledWith({ id: 'tx-row' });
    expect(walletStore.transactionsState.externalHistory).toEqual({});
    expect(walletStore.transactionsState.externalHistoryTotal).toBe(1);
  });

  it('does not clear internal or pending history when a parsed row id mismatches the indexer row id', async () => {
    const walletStore = useWalletStore();

    (walletApi as Record<string, unknown>).history = {
      'tx-row': { id: 'tx-row', type: Operation.Swap },
    };
    walletStore.transactionsState.activeTxsIds = ['tx-row'];
    walletStore.transactionsState.externalHistoryUpdates = {
      'tx-row': { id: 'tx-row', type: Operation.Swap },
    } as never;

    getExplorerHistoryMock.mockResolvedValueOnce({
      nodes: [{ id: 'tx-row' }],
      totalCount: 1,
    });
    parseTransactionAsHistoryItemMock.mockResolvedValueOnce({
      id: 'tx-other',
      type: Operation.Swap,
    });

    await walletStore.getExternalHistory({
      address: 'cnUser',
      pageAmount: 1,
      page: 1,
    });

    expect(removeHistoryMock).not.toHaveBeenCalled();
    expect(walletStore.transactionsState.activeTxsIds).toEqual(['tx-row']);
    expect(walletStore.transactionsState.externalHistoryUpdates).toEqual({
      'tx-row': { id: 'tx-row', type: Operation.Swap },
    });
    expect(walletStore.transactionsState.externalHistory).toEqual({});
    expect(walletStore.transactionsState.externalHistoryTotal).toBe(1);
  });

  it('handles malformed external history node containers without discarding the total count', async () => {
    const walletStore = useWalletStore();

    getExplorerHistoryMock.mockResolvedValueOnce({
      nodes: { id: 'tx-object' },
      totalCount: 9,
    } as never);

    await walletStore.getExternalHistory({
      address: 'cnUser',
      pageAmount: 1,
      page: 1,
    });

    expect(parseTransactionAsHistoryItemMock).not.toHaveBeenCalled();
    expect(walletStore.transactionsState.externalHistory).toEqual({});
    expect(walletStore.transactionsState.externalHistoryTotal).toBe(9);
  });

  it.each([
    ['missing total count', undefined],
    ['null total count', null],
    ['negative total count', -1],
    ['fractional total count', 1.5],
    ['string total count', '9'],
  ])('normalizes malformed external history %s to zero', async (_case, totalCount) => {
    const walletStore = useWalletStore();

    getExplorerHistoryMock.mockResolvedValueOnce({
      nodes: [],
      totalCount,
    } as never);

    await walletStore.getExternalHistory({
      address: 'cnUser',
      pageAmount: 1,
      page: 1,
    });

    expect(walletStore.transactionsState.externalHistory).toEqual({});
    expect(walletStore.transactionsState.externalHistoryTotal).toBe(0);
  });

  it('trims matching parser ids before saving paginated external history rows', async () => {
    const walletStore = useWalletStore();

    getExplorerHistoryMock.mockResolvedValueOnce({
      nodes: [{ id: ' tx-row ' }],
      totalCount: 1,
    });
    parseTransactionAsHistoryItemMock.mockResolvedValueOnce({
      id: ' tx-row ',
      type: Operation.Swap,
    });

    await walletStore.getExternalHistory({
      address: 'cnUser',
      pageAmount: 1,
      page: 1,
    });

    expect(walletStore.transactionsState.externalHistory).toEqual({
      'tx-row': {
        id: 'tx-row',
        type: Operation.Swap,
      },
    });
    expect(walletStore.transactionsState.externalHistoryTotal).toBe(1);
  });

  it('keeps realtime external history subscriptions alive when parsing an update fails', async () => {
    const walletStore = useWalletStore();
    const parseError = new Error('bad realtime row');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const account = { address: 'addr', name: 'User', source: 'polkadot-js' } as WALLET_TYPES.PolkadotJsAccount;

    await walletStore.loginAccount(account);
    walletStore.saveExternalHistoryUpdates(true);
    parseTransactionAsHistoryItemMock.mockRejectedValueOnce(parseError);

    const subscriptionCallback = createHistorySubscriptionMock.mock.calls.at(-1)?.[1];

    try {
      await expect(subscriptionCallback?.({ id: 'tx-bad' })).resolves.toBeUndefined();

      expect(warnSpy).toHaveBeenCalledWith('[wallet] Failed to parse indexer history update', parseError);
      expect(walletStore.transactionsState.externalHistoryUpdates).toEqual({});
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('normalizes realtime external history update ids and drops blank parsed ids', async () => {
    const walletStore = useWalletStore();
    const account = { address: 'addr', name: 'User', source: 'polkadot-js' } as WALLET_TYPES.PolkadotJsAccount;

    await walletStore.loginAccount(account);
    walletStore.saveExternalHistoryUpdates(true);

    const subscriptionCallback = createHistorySubscriptionMock.mock.calls.at(-1)?.[1];

    parseTransactionAsHistoryItemMock.mockResolvedValueOnce({
      id: ' tx-live ',
      type: Operation.Swap,
    });
    await subscriptionCallback?.({ id: 'tx-live' });

    expect(walletStore.transactionsState.externalHistoryUpdates).toEqual({
      'tx-live': {
        id: 'tx-live',
        type: Operation.Swap,
      },
    });

    parseTransactionAsHistoryItemMock.mockResolvedValueOnce({
      id: '   ',
      type: Operation.Swap,
    });
    await subscriptionCallback?.({ id: 'tx-blank' });

    expect(walletStore.transactionsState.externalHistoryUpdates).toEqual({
      'tx-live': {
        id: 'tx-live',
        type: Operation.Swap,
      },
    });
  });

  it('drops realtime external history updates with non-string parsed ids', async () => {
    const walletStore = useWalletStore();
    const account = { address: 'addr', name: 'User', source: 'polkadot-js' } as WALLET_TYPES.PolkadotJsAccount;

    await walletStore.loginAccount(account);
    walletStore.saveExternalHistoryUpdates(true);

    const subscriptionCallback = createHistorySubscriptionMock.mock.calls.at(-1)?.[1];

    parseTransactionAsHistoryItemMock.mockResolvedValueOnce({
      id: 123,
      type: Operation.Swap,
    });
    await subscriptionCallback?.({ id: 'tx-numeric' });

    expect(walletStore.transactionsState.externalHistoryUpdates).toEqual({});
  });

  it('does not overwrite existing external history with realtime updates for the same id', async () => {
    const walletStore = useWalletStore();
    const account = { address: 'addr', name: 'User', source: 'polkadot-js' } as WALLET_TYPES.PolkadotJsAccount;

    await walletStore.loginAccount(account);
    walletStore.transactionsState.externalHistory = {
      'tx-live': { id: 'tx-live', type: Operation.Swap, amount: 'original' },
    } as never;

    walletStore.saveExternalHistoryUpdates(true);

    const subscriptionCallback = createHistorySubscriptionMock.mock.calls.at(-1)?.[1];

    parseTransactionAsHistoryItemMock.mockResolvedValueOnce({
      id: 'tx-live',
      type: Operation.Swap,
      amount: 'attacker-replay',
    });
    await subscriptionCallback?.({ id: 'tx-live' });

    expect(walletStore.transactionsState.externalHistory).toEqual({
      'tx-live': { id: 'tx-live', type: Operation.Swap, amount: 'original' },
    });
    expect(walletStore.transactionsState.externalHistoryUpdates).toEqual({});
  });

  it('discards realtime history parsing that finishes after switching away and back', async () => {
    const walletStore = useWalletStore();
    const account = { address: 'first', name: 'First', source: AppWallet.PolkadotJS };
    await walletStore.loginAccount(account);
    walletStore.saveExternalHistoryUpdates(true);
    const callback = createHistorySubscriptionMock.mock.calls.at(-1)?.[1];
    let finishParsing!: (value: unknown) => void;
    parseTransactionAsHistoryItemMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishParsing = resolve;
        })
    );
    const pendingUpdate = callback?.({ id: 'stale' });

    await walletStore.loginAccount({ address: 'second', name: 'Second', source: AppWallet.PolkadotJS });
    await walletStore.loginAccount(account);
    finishParsing({ id: 'stale', type: Operation.Swap });
    await pendingUpdate;

    expect(walletStore.transactionsState.externalHistoryUpdates).toEqual({});
    expect(removeHistoryMock).not.toHaveBeenCalled();
  });

  it.each(['reset', 'account'] as const)('discards delayed history pages after a %s change', async (change) => {
    const walletStore = useWalletStore();
    walletStore.accountState.address = 'first';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    let finishParsing!: (value: unknown) => void;
    getExplorerHistoryMock.mockResolvedValueOnce({ nodes: [{ id: 'stale' }], totalCount: 1 });
    parseTransactionAsHistoryItemMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishParsing = resolve;
        })
    );
    const pendingPage = walletStore.getExternalHistory({ address: 'first' });
    await vi.waitFor(() => expect(parseTransactionAsHistoryItemMock).toHaveBeenCalledTimes(1));

    if (change === 'account') {
      storage.set('address', 'second');
      storage.set('source', AppWallet.PolkadotJS);
      walletStore.syncAccountWithStorage();
    } else {
      walletStore.resetExternalHistory();
    }
    finishParsing({ id: 'stale', type: Operation.Swap });
    await pendingPage;

    expect(walletStore.transactionsState.externalHistory).toEqual({});
    expect(walletStore.transactionsState.externalHistoryTotal).toBe(0);
    expect(removeHistoryMock).not.toHaveBeenCalled();
  });

  it('does not commit an old history total when delayed parsing fails after an account change', async () => {
    const walletStore = useWalletStore();
    walletStore.accountState.address = 'first';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let failParsing!: (error: Error) => void;
    getExplorerHistoryMock.mockResolvedValueOnce({ nodes: [{ id: 'stale' }], totalCount: 10 });
    parseTransactionAsHistoryItemMock.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          failParsing = reject;
        })
    );

    try {
      const pending = walletStore.getExternalHistory({ address: 'first' });
      await vi.waitFor(() => expect(parseTransactionAsHistoryItemMock).toHaveBeenCalledTimes(1));
      storage.set('address', 'second');
      storage.set('source', AppWallet.PolkadotJS);
      walletStore.syncAccountWithStorage();
      failParsing(new Error('Parser unavailable'));
      await pending;

      expect(walletStore.transactionsState.externalHistory).toEqual({});
      expect(walletStore.transactionsState.externalHistoryTotal).toBe(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('discards multisig subscription setup that completes after an account change', async () => {
    const walletStore = useWalletStore();
    walletStore.accountState.address = 'first';
    walletStore.accountState.source = AppWallet.PolkadotJS;
    let finishSetup!: () => void;
    startPendingTxsSubscriptionMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSetup = resolve;
        })
    );
    const pendingSetup = walletStore.trackPendingMstTxs();

    storage.set('address', 'second');
    storage.set('source', AppWallet.PolkadotJS);
    walletStore.syncAccountWithStorage();
    finishSetup();
    await pendingSetup;

    expect(pendingTxsUpdatedSubscribeMock).not.toHaveBeenCalled();
    expect(walletStore.transactionsState.pendingMstTransactions).toEqual([]);
  });

  it('ignores legacy bridge realtime history updates before mutating activity state', async () => {
    const walletStore = useWalletStore();
    const account = { address: 'addr', name: 'User', source: 'polkadot-js' } as WALLET_TYPES.PolkadotJsAccount;

    (walletApi as Record<string, unknown>).history = {
      'tx-bridge': { id: 'tx-bridge', type: Operation.EthBridgeOutgoing },
    };

    await walletStore.loginAccount(account);
    walletStore.saveExternalHistoryUpdates(true);

    const subscriptionCallback = createHistorySubscriptionMock.mock.calls.at(-1)?.[1];

    parseTransactionAsHistoryItemMock.mockResolvedValueOnce({
      id: ' tx-bridge ',
      type: Operation.EthBridgeOutgoing,
    });
    await subscriptionCallback?.({ id: 'tx-bridge' });

    expect(removeHistoryMock).not.toHaveBeenCalled();
    expect(walletStore.transactionsState.externalHistory).toEqual({});
    expect(walletStore.transactionsState.externalHistoryUpdates).toEqual({});
  });

  it('loads and sanitizes the wallet whitelist through the Pinia store', async () => {
    const walletStore = useWalletStore();

    fetchMock.mockResolvedValue({
      ok: true,
      text: vi.fn(async () =>
        JSON.stringify([
          { address: 'xor', symbol: 'XOR', name: 'SORA', icon: 'https://example.com/xor.svg', decimals: 18 },
        ])
      ),
    });

    const [text] = await Promise.all([fetchWhitelistText(WHITE_LIST_URL), walletStore.getWhitelist()]);

    expect(JSON.parse(text)).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(`https://app.test/${WHITE_LIST_URL}`, {
      cache: 'no-cache',
      signal: expect.any(AbortSignal),
    });
    expect(walletStore.accountState.whitelistArray).toEqual([
      {
        address: 'xor',
        symbol: 'XOR',
        name: 'SORA',
        icon: 'https://example.com/xor.svg',
        decimals: 18,
      },
    ]);
  });

  it('loads the NFT blacklist through the Pinia store', async () => {
    const walletStore = useWalletStore();

    fetchMock.mockResolvedValue({
      ok: true,
      text: vi.fn(async () => JSON.stringify(['nft-1', 'nft-2'])),
    });

    await walletStore.getNftBlacklist();

    expect(fetchMock).toHaveBeenCalledWith(`https://app.test/${NFT_BLACK_LIST_URL}`, { cache: 'no-cache' });
    expect(walletStore.accountState.blacklistArray).toEqual(['nft-1', 'nft-2']);
  });

  describe('static network fee subscriptions', () => {
    const genesis = '0x' + 'ab'.repeat(32);
    const otherGenesis = '0x' + 'cd'.repeat(32);
    const originalConnection = walletApi.connection;
    const originalFees = walletApi.NetworkFee;
    const originalSystem = walletApi.system;
    let runtime: BehaviorSubject<number | null>;
    let multiplier: BehaviorSubject<number>;
    let schedule: ReturnType<typeof Promise.withResolvers<string>>[];
    let chain: { genesisHash: string };

    beforeEach(() => {
      runtime = new BehaviorSubject<number | null>(1);
      multiplier = new BehaviorSubject(2);
      chain = { genesisHash: genesis };
      schedule = [];
      Object.assign(walletApi, {
        connection: { api: chain },
        NetworkFee: { Swap: '0' },
        staticNetworkFeeDefaults: { Swap: '0' },
        system: {
          ...originalSystem,
          getRuntimeVersionObservable: () => runtime,
          getNetworkFeeMultiplierObservable: () => multiplier,
        },
      });
      calcStaticNetworkFeesMock.mockImplementation(async (isCurrent = () => true) => {
        const quote = Promise.withResolvers<string>();
        schedule.push(quote);
        const fee = await quote.promise;
        if (isCurrent()) Object.assign(walletApi, { NetworkFee: { Swap: fee } });
      });
    });

    afterEach(() => {
      useWalletStore().resetFeeMultiplierAndRuntimeSubscriptions();
      Object.assign(walletApi, { connection: originalConnection, NetworkFee: originalFees, system: originalSystem });
      Reflect.deleteProperty(walletApi, 'staticNetworkFeeDefaults');
    });

    /** Settle the mocked payment query and the store continuation. */
    const resolveQuote = async (index: number, fee: string): Promise<void> => {
      schedule[index].resolve(fee);
      await calcStaticNetworkFeesMock.mock.results[index].value;
    };

    it('ignores out-of-order updates in the SDK, wallet and persisted fees', async () => {
      const store = useWalletStore();
      await store.subscribeOnFeeMultiplierAndRuntime();
      multiplier.next(3);
      await resolveQuote(1, '300');
      expect(store.networkFees.Swap).toBe('300');
      const saved = runtimeStorage.get('networkFees');
      await resolveQuote(0, '200');
      expect(walletApi.NetworkFee.Swap).toBe('300');
      expect(store.networkFees.Swap).toBe('300');
      expect(runtimeStorage.get('networkFees')).toBe(saved);
    });

    it('does not relabel old fees when a reconnect interrupts a new multiplier calculation', async () => {
      const store = useWalletStore();
      await store.subscribeOnFeeMultiplierAndRuntime();
      await resolveQuote(0, '200');
      multiplier.next(3);
      expect(store.networkFees.Swap).toBeUndefined();
      expect(String(runtimeStorage.get('feeMultiplier'))).toBe('2');
      await store.subscribeOnFeeMultiplierAndRuntime();
      expect(schedule).toHaveLength(3);
      await resolveQuote(2, '300');
      await resolveQuote(1, '250');
      expect(store.networkFees.Swap).toBe('300');
      expect(String(runtimeStorage.get('feeMultiplier'))).toBe('3');
    });

    it('reuses complete matching fees but never imports the same runtime from a different genesis', async () => {
      const store = useWalletStore();
      await store.subscribeOnFeeMultiplierAndRuntime();
      await resolveQuote(0, '200');
      await store.subscribeOnFeeMultiplierAndRuntime();
      expect(schedule).toHaveLength(1);
      expect(store.networkFees.Swap).toBe('200');
      chain.genesisHash = otherGenesis;
      await store.subscribeOnFeeMultiplierAndRuntime();
      expect(schedule).toHaveLength(2);
      expect(store.networkFees.Swap).toBeUndefined();
      expect(walletApi.NetworkFee.Swap).not.toBe('200');
      await resolveQuote(1, '400');
      expect(store.networkFees.Swap).toBe('400');
    });

    it.each([
      { quoteVersion: undefined, operation: 'Mint' },
      { quoteVersion: 2, operation: 'StakingWithdrawUnbonded' },
    ] as const)('requotes legacy placeholder zeros for $operation', async ({ quoteVersion, operation }) => {
      const stale = JSON.stringify({
        quoteVersion,
        network: useWalletStore().soraNetwork,
        genesisHash: genesis,
        runtime: 1,
        multiplier: 2,
        fees: { Swap: '750', [operation]: '0' },
      });
      runtimeStorage.set('networkFees', stale);
      Object.assign(walletApi, { staticNetworkFeeDefaults: { Swap: '0', [operation]: '0' } });
      const store = useWalletStore();
      await store.subscribeOnFeeMultiplierAndRuntime();
      expect(schedule).toHaveLength(1);
      expect(store.networkFees[operation]).toBeUndefined();
      await resolveQuote(0, '200');
      expect(store.networkFees.Swap).toBe('200');
    });

    it('ignores unbound legacy cache entries and does not persist results for an unknown genesis', async () => {
      runtimeStorage.set('version', 1);
      runtimeStorage.set('feeMultiplier', 2);
      const legacy = JSON.stringify({ Swap: '750' });
      runtimeStorage.set('networkFees', legacy);
      chain.genesisHash = '';
      const store = useWalletStore();
      await store.subscribeOnFeeMultiplierAndRuntime();
      expect(schedule).toHaveLength(1);
      await resolveQuote(0, '200');
      expect(store.networkFees.Swap).toBe('200');
      expect(runtimeStorage.get('networkFees')).toBe(legacy);
    });

    it('retires previous reads when a cached runtime becomes current again', async () => {
      const store = useWalletStore();
      await store.subscribeOnFeeMultiplierAndRuntime();
      await resolveQuote(0, '200');
      runtime.next(2);
      runtime.next(1);
      expect(schedule).toHaveLength(2);
      await resolveQuote(1, '300');
      expect(store.networkFees.Swap).toBe('200');
      expect(walletApi.NetworkFee.Swap).toBe('200');
    });

    it('publishes available quotes but retries an incomplete schedule on reconnect', async () => {
      const store = useWalletStore();
      Object.assign(walletApi, { staticNetworkFeeDefaults: { Swap: '0', StakingUnbond: '0' } });
      await store.subscribeOnFeeMultiplierAndRuntime();
      await resolveQuote(0, '200');
      expect(store.networkFees).toEqual({ Swap: '200' });
      expect(runtimeStorage.get('networkFees')).toBeFalsy();
      await store.subscribeOnFeeMultiplierAndRuntime();
      expect(schedule).toHaveLength(2);
      await resolveQuote(1, '300');
      expect(store.networkFees).toEqual({ Swap: '300' });
    });

    it.each(['reset', 'network', 'api'] as const)('discards in-flight fees after %s changes', async (transition) => {
      const store = useWalletStore();
      await store.subscribeOnFeeMultiplierAndRuntime();
      if (transition === 'reset') store.resetFeeMultiplierAndRuntimeSubscriptions();
      if (transition === 'network') store.setSoraNetwork('another-network');
      if (transition === 'api') Object.assign(walletApi, { connection: { api: { ...chain } } });
      await resolveQuote(0, '200');
      expect(store.networkFees.Swap).toBeUndefined();
      expect(walletApi.NetworkFee.Swap).not.toBe('200');
      expect(runtimeStorage.get('networkFees')).toBeFalsy();
    });

    it('keeps at most one observer when starts overlap and none if reset during loading', async () => {
      const store = useWalletStore();
      await Promise.all([store.subscribeOnFeeMultiplierAndRuntime(), store.subscribeOnFeeMultiplierAndRuntime()]);
      expect(runtime.observers).toHaveLength(1);
      store.resetFeeMultiplierAndRuntimeSubscriptions();
      expect(runtime.observers).toHaveLength(0);
      const starting = store.subscribeOnFeeMultiplierAndRuntime();
      store.resetFeeMultiplierAndRuntimeSubscriptions();
      await starting;
      expect(runtime.observers).toHaveLength(0);
      expect(multiplier.observers).toHaveLength(0);
    });
  });

  it('controls wallet subscriptions via Pinia store', async () => {
    const walletStore = useWalletStore();
    walletStore.accountState.address = 'addr';
    walletStore.accountState.source = 'polkadot-js' as any;

    await walletStore.resetNetworkSubscriptions();
    expect(clearAccountAssetsMock).toHaveBeenCalledTimes(1);
    expect(stopPendingTxsSubscriptionMock).not.toHaveBeenCalled();

    await walletStore.resetInternalSubscriptions();
    expect(stopPendingTxsSubscriptionMock).toHaveBeenCalledTimes(1);

    await walletStore.activateNetworkSubscriptions();
    expect(blockNumberObservableSubscribeMock).toHaveBeenCalledTimes(1);
    expect(runtimeVersionObservableSubscribeMock).toHaveBeenCalledTimes(1);
    expect(networkFeeMultiplierObservableSubscribeMock).toHaveBeenCalledTimes(1);
    expect(getAssetsMock).toHaveBeenCalledTimes(1);
    expect(balanceUpdatedSubscribeMock).toHaveBeenCalledTimes(1);
  });

  it('keeps local mutation-backed wallet state in sync', async () => {
    const walletStore = useWalletStore();
    const accountPair = { isLocked: true };
    const unlockPair = vi.fn(() => {
      accountPair.isLocked = false;
    });

    walletStore.addPriceAlert({ token: 'XOR' } as any);
    walletStore.editPriceAlert({ alert: { token: 'VAL' }, position: 1 } as any);
    walletStore.removePriceAlert(1);
    walletStore.setDepositNotifications(true);
    walletStore.setFiatCurrency('eur' as any);
    walletStore.updateFiatExchangeRates({ eur: 1.4 } as any);
    walletStore.setAssetsFilter('Verified' as any);
    walletStore.setFilterOptions({ option: 'Verified', verifiedOnly: true, zeroBalance: false } as any);
    walletStore.setAllowFeePopup(false);
    walletStore.setSoraNetwork('prod');
    walletStore.setIndexerEndpoint({ indexer: 'polkaswap', endpoint: 'https://indexer.example' });
    walletStore.setIsDesktop(true);
    await walletStore.selectIndexer('polkaswap');
    walletStore.setSignTxDialogDisabled(true);
    walletStore.setAccountPassphrase({ address: 'alice', password: 'secret' });
    await walletStore.beforeTransactionSign({ address: 'alice', accountPair, unlockPair });

    expect(walletStore.alerts).toEqual([{ token: 'XOR' }]);
    expect(walletStore.allowTopUpAlert).toBe(true);
    expect(walletStore.currency).toBe('eur');
    expect(walletStore.settingsState.fiatExchangeRateObject).toEqual({ dai: 1, eur: 1.4 });
    expect(walletStore.assetsFilter).toBe('Verified');
    expect(walletStore.filters).toEqual({
      option: 'Verified',
      verifiedOnly: true,
      zeroBalance: false,
    });
    expect(walletStore.allowFeePopup).toBe(false);
    expect(walletStore.soraNetwork).toBe('prod');
    expect(walletStore.indexers.polkaswap).toEqual({
      endpoint: 'https://indexer.example',
      status: 'loading',
    });
    expect(walletStore.isDesktop).toBe(true);
    expect(getFiatPriceObjectMock).toHaveBeenCalledTimes(1);
    expect(createFiatPriceSubscriptionMock).toHaveBeenCalledTimes(1);
    expect(walletStore.indexerType).toBe('polkaswap');
    expect(unlockPair).toHaveBeenCalledWith('secret');
    expect(accountPair.isLocked).toBe(false);
  });

  it('replaces the full exact price map, preserving zero and deleting a mark that lost its pricing route', async () => {
    const walletStore = useWalletStore();
    getFiatPriceObjectMock.mockResolvedValueOnce({ old: '7000', live: '10' });
    await walletStore.subscribeOnFiatPrice();
    expect(walletStore.fiatPriceObject).toEqual({ old: '7000', live: '10' });
    const [notify] = createFiatPriceSubscriptionMock.mock.calls[0];
    notify({ live: '340941693', zero: '0' }, true);
    expect(walletStore.fiatPriceObject).toEqual({ live: '340941693', zero: '0' });
    notify({ legacy: '3' });
    expect(walletStore.fiatPriceObject).toEqual({ live: '340941693', zero: '0', legacy: '3' });
    notify(null, true);
    expect(walletStore.fiatPriceObject).toEqual({});
  });

  it.each(['success', 'pending core'])('ignores a late %s from a superseded initial price read', async (result) => {
    const walletStore = useWalletStore();
    const initial = Promise.withResolvers<PriceMap>();
    getFiatPriceObjectMock.mockReturnValueOnce(initial.promise);
    const first = walletStore.subscribeOnFiatPrice();
    await vi.waitFor(() => expect(getFiatPriceObjectMock).toHaveBeenCalledOnce());

    await walletStore.subscribeOnFiatPrice();
    const [notify] = createFiatPriceSubscriptionMock.mock.calls[0];
    notify({ live: '0' }, true);
    if (result === 'success') initial.resolve({ stale: '50' });
    else initial.reject(new StatsCoreNotReadyError());
    await first;

    expect(walletStore.fiatPriceObject).toEqual({ live: '0' });
    expect(fiatPriceUnsubscribeMock).not.toHaveBeenCalled();
    expect(createFiatPriceSubscriptionMock).toHaveBeenCalledOnce();
  });

  it('does not recreate a price subscription after reset during initialization', async () => {
    const walletStore = useWalletStore();
    const initial = Promise.withResolvers<PriceMap>();
    getFiatPriceObjectMock.mockReturnValueOnce(initial.promise);
    const first = walletStore.subscribeOnFiatPrice();
    await vi.waitFor(() => expect(getFiatPriceObjectMock).toHaveBeenCalledOnce());
    walletStore.resetFiatPriceSubscription();
    initial.resolve({ stale: '50' });
    await first;
    expect(walletStore.fiatPriceObject).toEqual({});
    expect(createFiatPriceSubscriptionMock).not.toHaveBeenCalled();
  });

  it('withdraws prices and history on an endpoint change and ignores the old stream', async () => {
    const walletStore = useWalletStore();
    const source = { indexer: 'polkaswap', endpoint: 'https://first.example/graphql' };
    walletStore.setIndexerEndpoint(source);
    await walletStore.subscribeOnFiatPrice();
    walletStore.transactionsState.externalHistoryTotal = 8;
    const [oldNotify] = createFiatPriceSubscriptionMock.mock.calls[0];
    walletStore.setIndexerEndpoint(source);
    expect(walletStore.fiatPriceObject).toEqual({ xor: '1' });
    expect(walletStore.externalHistoryTotal).toBe(8);
    walletStore.setIndexerEndpoint({ ...source, endpoint: 'https://second.example/graphql' });
    expect(walletStore.fiatPriceObject).toEqual({});
    expect(walletStore.externalHistoryTotal).toBe(0);
    expect(fiatPriceUnsubscribeMock).toHaveBeenCalledOnce();
    await walletStore.subscribeOnFiatPrice();
    oldNotify({ stale: '50' }, true);
    oldNotify({ stale: '50' });
    expect(walletStore.fiatPriceObject).toEqual({ xor: '1' });
    walletStore.setSoraNetwork('prod');
    expect(walletStore.fiatPriceObject).toEqual({});
  });

  it.each(['exact', 'partial'])('keeps removed quotes absent after a late %s refresh', async (mode) => {
    const walletStore = useWalletStore();
    await walletStore.subscribeOnFiatPrice();
    const [notify] = createFiatPriceSubscriptionMock.mock.calls[0];
    const pending = Promise.withResolvers<PriceMap>();
    getFiatPriceUpdatesMock.mockReturnValueOnce(pending.promise);
    notify(null);
    await vi.waitFor(() => expect(getFiatPriceUpdatesMock).toHaveBeenCalledOnce());
    notify({ live: '0' }, true);
    if (mode === 'exact') getFiatPriceUpdatesMock.mock.calls[0][1]({ xor: '2' });
    pending.resolve({ xor: '2' });
    await pending.promise;
    expect(walletStore.fiatPriceObject).toEqual({ live: '0' });
  });

  it('handles current partial, complete and pending-core reads after empty stream notifications', async () => {
    const walletStore = useWalletStore();
    await walletStore.subscribeOnFiatPrice();
    const [notify] = createFiatPriceSubscriptionMock.mock.calls[0];
    getFiatPriceUpdatesMock.mockResolvedValueOnce({ other: '10' });
    notify(null);
    await vi.waitFor(() => expect(walletStore.fiatPriceObject).toEqual({ xor: '1', other: '10' }));
    getFiatPriceUpdatesMock.mockImplementationOnce(async (_, complete) => {
      complete({ other: '0' });
      return { other: '0' };
    });
    notify(null);
    await vi.waitFor(() => expect(walletStore.fiatPriceObject).toEqual({ other: '0' }));
    getFiatPriceUpdatesMock.mockRejectedValueOnce(new StatsCoreNotReadyError());
    notify(null);
    await vi.waitFor(() => expect(walletStore.fiatPriceObject).toEqual({}));
  });

  it('clears fiat prices when the configured indexer price refresh fails', async () => {
    const walletStore = useWalletStore();

    walletStore.accountState.fiatPriceObject = Object.freeze({ xor: 'old-price' });
    getFiatPriceObjectMock.mockResolvedValueOnce(null);

    await walletStore.subscribeOnFiatPrice();

    expect(walletStore.fiatPriceObject).toEqual({});
    expect(createFiatPriceSubscriptionMock).toHaveBeenCalledTimes(1);
  });

  it('uses configured Sorametrics prices when the Polkaswap indexer price refresh fails', async () => {
    const walletStore = useWalletStore();

    getFiatPriceObjectMock.mockRejectedValueOnce(new Error('502'));
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: [{ assetId: 'xor', price: 4.5 }] }),
    });

    await walletStore.setSorametricsApiEndpoint(' https://sorametrics.test/// ');
    await walletStore.subscribeOnFiatPrice();

    expect(walletStore.sorametricsApiEndpoint).toBe('https://sorametrics.test');
    expect(walletStore.fiatPriceObject).toEqual({ xor: new FPNumber('4.5').toCodecString() });
    expect(fetchMock).toHaveBeenCalledWith('https://sorametrics.test/tokens', {
      headers: { Accept: 'application/json' },
    });
    expect(createFiatPriceSubscriptionMock).toHaveBeenCalledTimes(1);
  });

  it('keeps fiat unavailable and subscribes to Pi when its price generation is still pending', async () => {
    const walletStore = useWalletStore();
    await walletStore.setSorametricsApiEndpoint('https://sorametrics.test');
    walletStore.accountState.fiatPriceObject = Object.freeze({ xor: 'old-price' });
    getFiatPriceObjectMock.mockRejectedValueOnce(new StatsCoreNotReadyError());

    await walletStore.subscribeOnFiatPrice();

    expect(walletStore.fiatPriceObject).toEqual({});
    expect(fetchMock).not.toHaveBeenCalledWith('https://sorametrics.test/tokens', expect.anything());
    expect(createFiatPriceSubscriptionMock).toHaveBeenCalledTimes(1);
  });

  it('updates local mutation-backed state without a legacy runtime bridge', () => {
    const walletStore = useWalletStore();
    walletStore.accountState.pinnedAssets = [];

    walletStore.setAllowFeePopup(false);
    walletStore.setSignTxDialogVisibility(true);
    walletStore.setSignTxDialogDisabled(true);
    walletStore.setConfirmTxDialogDisabled(true);
    walletStore.addActiveTransaction('tx-1');
    walletStore.setPinnedAsset({ address: 'xor' } as any);
    walletStore.setPasswordTimeout(600_000);

    expect(walletStore.settingsState.allowFeePopup).toBe(false);
    expect(walletStore.transactionsState.isSignTxDialogVisible).toBe(true);
    expect(walletStore.transactionsState.isSignTxDialogDisabled).toBe(true);
    expect(walletStore.transactionsState.isConfirmTxDialogDisabled).toBe(true);
    expect(walletStore.transactionsState.activeTxsIds).toEqual(['tx-1']);
    expect(walletStore.accountState.pinnedAssets).toEqual(['xor']);
    expect(walletStore.accountState.accountPasswordTimeout).toBe(600_000);
    expect(walletRuntimeBridge.store.commit).not.toHaveBeenCalled();
  });
});
