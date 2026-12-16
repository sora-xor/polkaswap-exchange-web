<template>
  <div class="history s-flex">
    <search-input
      v-if="hasTransactions"
      v-model="query"
      :placeholder="t('history.filterPlaceholder')"
      autofocus
      class="history--search"
      @clear="resetSearch"
    ></search-input>
    <div v-loading="loading" class="history-items">
      <template v-if="hasVisibleTransactions">
        <div
          v-for="(item, index) in transactions"
          :key="index"
          v-button
          class="history-item s-flex"
          tabindex="0"
          @click="handleOpenTransactionDetails(item.id)"
        >
          <div class="history-item-info">
            <div class="history-item-operation ch3" :data-type="item.type">{{ getTitle(item) }}</div>
            <div class="history-item-title p4">{{ getHistoryMessage(item) }}</div>
            <s-icon v-if="!isFinalizedStatus(item)" :class="getStatusClass(item)" :name="getStatusIcon(item)"></s-icon>
          </div>
          <div class="history-item-date">{{ formatDate(item.startTime, DateFormat) }}</div>
        </div>
      </template>
      <div v-else class="history-empty p4">{{ t(`history.${hasTransactions ? 'emptySearch' : 'empty'}`) }}</div>
    </div>
    <history-pagination
      v-if="total > pageAmount"
      :current-page="currentPage"
      :page-amount="pageAmount"
      :total="total"
      :loading="loading"
      :last-page="lastPage"
      @pagination-click="handlePaginationClick"
    />
  </div>
</template>

<script lang="ts">
import { TransactionStatus } from '@/lib/substrate/sdk/types';
import isEmpty from 'lodash/fp/isEmpty';
import { computed, onBeforeUnmount, onMounted, ref, watch, type PropType } from 'vue';

import type { WalletNavigationTarget } from '@/platform/wallet/navigation';
import { useEthBridgeTransaction } from '../composables/useEthBridgeTransaction';
import { usePaginationSearch } from '../composables/usePaginationSearch';
import { useTransaction } from '../composables/useTransaction';
import { walletHistoryOutcome } from '../composables/transactionHistory';
import { useWalletStore } from '@/stores/wallet';

import { RouteNames, PaginationButton } from '../consts';
import { getCurrentIndexer } from '../services/indexer';
import { getStatusIcon, getStatusClass } from '../util';

import HistoryPagination from './HistoryPagination.vue';
import SearchInput from './Input/SearchInput.vue';

import type { ExternalHistoryParams, HistoryQuery } from '../types/history';
import type { History, AccountHistory, HistoryItem } from '@/lib/substrate/sdk';
import type { AccountAsset, Asset } from '@/lib/substrate/sdk/assets/types';

const isAssetSymbol = (value: string) => value.length > 1 && value.length < 8;
const isAccountAddress = (value: string) => value.startsWith('cn') && value.length === 49;
const isHexAddress = (value: string) => value.startsWith('0x') && value.length === 66;

export default {
  components: {
    SearchInput,
    HistoryPagination,
  },
  props: {
    asset: {
      default: null,
      type: Object as PropType<Nullable<AccountAsset>>,
    },
  },
  setup(props) {
    const walletStore = useWalletStore();
    const { t, formatDate, getTitle, getOperationMessage } = useTransaction();
    const bridge = useEthBridgeTransaction();
    const { currentPage, pageAmount, query, searchQuery, resetPage, resetSearch, sortTransactions, getPageItems } =
      usePaginationSearch();

    const DateFormat = 'll LT';
    pageAmount.value = 8;

    const assets = computed(() => walletStore.assets);
    const history = computed(() => walletStore.history);
    const externalHistory = computed(() => walletStore.externalHistory);
    const externalHistoryUpdates = computed(() => walletStore.externalHistoryUpdates);
    const externalHistoryTotal = computed(() => walletStore.externalHistoryTotal);
    const shouldBalanceBeHidden = computed(() => walletStore.shouldBalanceBeHidden);
    const accountAddress = computed(() => walletStore.account?.address ?? '');
    const assetAddress = computed(() => props.asset?.address || '');
    /** Tracks the endpoint that runtime environment loading installs asynchronously. */
    const indexerEndpoint = computed(() => {
      const indexerType = walletStore.indexerType;
      const endpoint = indexerType ? walletStore.indexers?.[indexerType]?.endpoint : '';

      return typeof endpoint === 'string' ? endpoint.trim() : '';
    });
    let isMounted = false;
    let requestId = 0;
    const loading = ref(false);
    const pageIds = ref<Record<number, string[]>>({});

    const getPrefilteredHistory = (historyMap: AccountHistory<HistoryItem>): HistoryItem[] => {
      const historyList = Object.values(historyMap);

      if (!assetAddress.value) return historyList;

      return historyList.filter((item) => {
        return [item.assetAddress, item.asset2Address].includes(assetAddress.value);
      });
    };

    const getFilteredHistory = (items: Array<History>): Array<History> => {
      if (!searchQuery.value) {
        return items;
      }

      const queryValue = searchQuery.value.toLowerCase();

      return items.filter(
        (item) =>
          item.assetAddress?.toLowerCase() === queryValue ||
          item.asset2Address?.toLowerCase() === queryValue ||
          item.symbol?.toLowerCase().includes(queryValue) ||
          item.symbol2?.toLowerCase().includes(queryValue) ||
          item.blockId?.toLowerCase().includes(queryValue) ||
          item.from === searchQuery.value ||
          item.to === searchQuery.value ||
          t(`operations.${item.type}`).toLowerCase().includes(queryValue)
      );
    };

    const internalHistoryPrefiltered = computed(() =>
      getPrefilteredHistory(history.value as AccountHistory<HistoryItem>)
    );
    const externalHistoryUpdatesPrefiltered = computed(() =>
      getPrefilteredHistory(externalHistoryUpdates.value as AccountHistory<HistoryItem>)
    );
    const filteredInternalHistory = computed(() => getFilteredHistory(internalHistoryPrefiltered.value));
    // Numeric page keys preserve the indexer's tie order when pages finish out of order.
    const filteredExternalHistory = computed(() =>
      [...new Set(Object.values(pageIds.value).flat())].map((id) => externalHistory.value[id]).filter(Boolean)
    );
    const filteredExternalHistoryUpdates = computed(() => getFilteredHistory(externalHistoryUpdatesPrefiltered.value));
    const unindexed = computed(() =>
      sortTransactions([...filteredInternalHistory.value, ...filteredExternalHistoryUpdates.value], true)
    );
    const total = computed(() => externalHistoryTotal.value + unindexed.value.length);
    const lastPage = computed(() => (total.value ? Math.ceil(total.value / pageAmount.value) : 1));
    watch(lastPage, (page) => {
      if (currentPage.value > page) currentPage.value = page;
    });
    /** Local and real-time rows precede the indexer's fixed-size participant pages. */
    const externalOffset = (page: number): number => (page - 1) * pageAmount.value - unindexed.value.length;

    const transactions = computed<Array<History>>(() => {
      if (!accountAddress.value) return [];
      if (filteredExternalHistory.value.length === externalHistoryTotal.value) {
        return getPageItems(sortTransactions([...unindexed.value, ...filteredExternalHistory.value], true));
      }

      // A page can be empty after the indexer filters its references. Never fill
      // those slots with matches from a different page, even after a jump to Last.
      const rows = getPageItems(unindexed.value);
      const start = externalOffset(currentPage.value);
      const end = Math.min(start + pageAmount.value, externalHistoryTotal.value);
      for (let i = Math.max(start, 0); i < end; i++) {
        const id = pageIds.value[Math.floor(i / pageAmount.value) + 1]?.[i % pageAmount.value];
        if (id && externalHistory.value[id]) rows.push(externalHistory.value[id]);
      }
      return rows;
    });
    const hasVisibleTransactions = computed(() => !!transactions.value.length);
    const hasTransactions = computed(() => hasVisibleTransactions.value || !!searchQuery.value);
    const queryCriterias = computed<HistoryQuery>(() => {
      if (!searchQuery.value) return {};

      const queryParams: HistoryQuery = {};
      const indexer = getCurrentIndexer();

      const operationNames = indexer.services.dataParser.supportedOperations.filter((operation) =>
        t(`operations.${operation}`).toLowerCase().includes(searchQuery.value.toLowerCase())
      );

      if (operationNames.length) queryParams.operationNames = operationNames;

      if (isAssetSymbol(searchQuery.value)) {
        const assetsAddresses = (assets.value as Array<Asset>).reduce((buffer: Array<string>, asset) => {
          if (asset.symbol.toLowerCase().includes(searchQuery.value.toLowerCase())) {
            buffer.push(asset.address);
          }
          return buffer;
        }, []);

        if (assetsAddresses.length) {
          queryParams.assetsAddresses = assetsAddresses;
        }
      }

      if (isAccountAddress(searchQuery.value)) {
        queryParams.accountAddress = searchQuery.value;
      }

      if (isHexAddress(searchQuery.value)) {
        queryParams.hexAddress = searchQuery.value;
      }

      return queryParams;
    });
    const isValidQuery = computed(() => !(searchQuery.value && isEmpty(queryCriterias.value)));

    const resetExternalHistory = () => walletStore.resetExternalHistory();
    const saveExternalHistoryUpdates = (flag: boolean) => walletStore.saveExternalHistoryUpdates(flag);
    const getHistory = () => walletStore.getHistory();
    const setTxDetailsId = (id: string) => walletStore.setTxDetailsId(id);
    const getExternalHistory = (params: ExternalHistoryParams) => walletStore.getExternalHistory(params);
    const navigate = (options: WalletNavigationTarget): void => {
      walletStore.navigate(options);
    };
    const reset = (): void => {
      requestId += 1;
      loading.value = false;
      resetPage();
      pageIds.value = {};
      resetExternalHistory();
    };

    const getStatus = (item: HistoryItem): string => {
      const outcome = walletHistoryOutcome(item, bridge);
      return outcome === 'pending' ? 'IN_PROGRESS' : outcome.toUpperCase();
    };

    const getStatusClassValue = (item: HistoryItem): string => getStatusClass(getStatus(item));
    const getStatusIconValue = (item: HistoryItem): string => getStatusIcon(getStatus(item));
    const isFinalizedStatus = (item: HistoryItem): boolean => getStatus(item) === 'SUCCESS';
    /** Operation messages describe completed outcomes and must not announce a pending transfer as sent. */
    const getHistoryMessage = (item: HistoryItem): string => {
      const outcome = walletHistoryOutcome(item, bridge);
      if (outcome === 'pending') return t('transaction.statuses.pending');
      const status = outcome === 'success' ? TransactionStatus.Finalized : TransactionStatus.Error;
      return getOperationMessage({ ...item, status }, shouldBalanceBeHidden.value);
    };
    const handleOpenTransactionDetails = (id?: string): void => {
      if (!id) {
        navigate({ name: RouteNames.Wallet });
      } else {
        setTxDetailsId(id);
      }
    };
    /** One visible page can straddle two participant pages when local rows are present. */
    const updateHistory = async (page = 1): Promise<void> => {
      const address = accountAddress.value;
      if (!isMounted || !address) return;
      const request = ++requestId;
      loading.value = true;
      try {
        if (indexerEndpoint.value && isValidQuery.value) {
          const first = Math.max(Math.floor(externalOffset(page) / pageAmount.value) + 1, 1);
          const last = Math.max(
            Math.ceil(Math.min(externalOffset(page + 1), externalHistoryTotal.value) / pageAmount.value),
            1
          );
          for (let index = first; index <= last; index++) {
            const ids = await getExternalHistory({
              page: index,
              address,
              assetAddress: assetAddress.value,
              pageAmount: pageAmount.value,
              query: queryCriterias.value,
            });
            if (request !== requestId) return;
            if (!ids) {
              getHistory();
              return;
            }
            pageIds.value[index] = ids;
          }
        }
        getHistory();
        currentPage.value = Math.min(page, lastPage.value);
      } finally {
        if (request === requestId) loading.value = false;
      }
    };

    const handlePaginationClick = async (button: PaginationButton): Promise<void> => {
      let current = 1;

      switch (button) {
        case PaginationButton.Prev:
          current = currentPage.value - 1;
          break;
        case PaginationButton.Next:
          current = currentPage.value + 1;
          break;
        case PaginationButton.First:
          break;
        case PaginationButton.Last:
          current = lastPage.value;
      }

      if (current >= 1 && current <= lastPage.value) await updateHistory(current);
    };

    watch(
      [
        searchQuery,
        accountAddress,
        () => walletStore.account?.source,
        () => walletStore.soraNetwork,
        assetAddress,
        indexerEndpoint,
      ],
      ([search], [previous], onCleanup) => {
        if (!isMounted) return;
        reset();
        if (!accountAddress.value) return;
        if (search !== previous) {
          const timer = setTimeout(() => void updateHistory(), 500);
          onCleanup(() => clearTimeout(timer));
        } else {
          void updateHistory();
        }
      }
    );

    onMounted(() => {
      isMounted = true;
      saveExternalHistoryUpdates(true);
      reset();
      void updateHistory();
    });

    onBeforeUnmount(() => {
      isMounted = false;
      saveExternalHistoryUpdates(false);
      reset();
    });

    return {
      DateFormat,
      t,
      formatDate,
      loading,
      currentPage,
      pageAmount,
      query,
      searchQuery,
      lastPage,
      transactions,
      total,
      hasVisibleTransactions,
      hasTransactions,
      handleOpenTransactionDetails,
      handlePaginationClick,
      getTitle,
      getHistoryMessage,
      getStatusClass: getStatusClassValue,
      getStatusIcon: getStatusIconValue,
      isFinalizedStatus,
      resetSearch,
    };
  },
};
</script>

<style lang="scss">
$history-item-horizontal-space: 10px;

.history {
  & > .history-items {
    & > .el-loading-mask {
      margin-left: -#{$history-item-horizontal-space * 2};
      margin-right: -#{$history-item-horizontal-space * 2};
    }
  }
}
</style>

<style scoped lang="scss">
$history-item-horizontal-space: 10px;
$history-item-height: 48px;
$history-item-top-border-height: 1px;

.history {
  flex-direction: column;
  margin-top: calc(var(--s-basic-spacing) * 2);

  &--search {
    margin-bottom: #{$basic-spacing-medium};
  }

  &-items {
    min-height: $history-item-height;
  }

  &-item {
    display: flex;
    flex-direction: column;
    margin-right: -#{$history-item-horizontal-space * 2};
    margin-left: -#{$history-item-horizontal-space * 2};
    min-height: $history-item-height;
    padding: calc(var(--s-basic-spacing) + #{$history-item-top-border-height}) $history-item-horizontal-space * 2;
    font-size: var(--s-font-size-mini);
    border-radius: var(--s-border-radius-small);
    @include focus-outline($borderRadius: var(--s-border-radius-small));
    &:not(:first-child):not(:focus) {
      position: relative;
      &:before {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        display: block;
        margin-right: auto;
        margin-left: auto;
        height: 1px;
        width: calc(100% - #{$history-item-horizontal-space * 4});
        content: '';
        background-color: var(--s-color-base-border-secondary);
      }
    }
    &:hover {
      background-color: var(--s-color-base-background-hover);
      cursor: pointer;
    }
    &:focus + .history-item:before,
    &:focus + .el-loading-mask + .history-item:before {
      background-color: transparent;
    }
    &-info {
      display: flex;
      align-items: flex-start;
      .info-status {
        &--loading,
        &--success,
        &--error {
          line-height: var(--s-font-size-small);
        }
        &.info-status--loading {
          height: var(--s-font-size-small);
        }
        &--error {
          color: var(--s-color-status-error);
        }
      }
      // TODO: [1.5] remove it
      i.info-status--loading {
        width: var(--s-icon-font-size-mini);
        height: var(--s-icon-font-size-mini);
        margin-right: 6px;
        &:before {
          content: '';
        }
      }
    }
    &-title {
      width: auto;
      padding-right: var(--s-basic-spacing);
      line-height: var(--s-line-height-mini);
    }
    &-title,
    &-date {
      width: 100%;
    }
    &-date {
      margin-top: $basic-spacing-mini;
      line-height: var(--s-line-height-mini);
      color: var(--s-color-base-content-tetriary);
    }
    &-operation {
      flex-shrink: 0;
      color: var(--s-color-theme-accent);
      border-radius: var(--s-border-radius-mini);
      margin-right: $basic-spacing-mini;
    }
    &-title,
    &-date {
      width: 100%;
    }
    &-date {
      color: var(--s-color-base-content-secondary);
      line-height: var(--s-line-height-mini);
    }
    &-icon {
      flex-shrink: 0;
      align-self: flex-start;
      margin-top: $basic-spacing-mini;
      margin-right: var(--s-basic-spacing);
      margin-left: auto;
    }
    .info-status--loading {
      @include svg-icon($status-pending-svg, var(--s-font-size-mini));
      @include loading;
    }
  }
  &-empty {
    text-align: center;
  }
}
</style>
