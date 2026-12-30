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
      <template v-if="rows.length">
        <div
          v-for="{ item, status, message } in rows"
          :key="item.id"
          v-button
          class="history-item s-flex"
          tabindex="0"
          @click="handleOpenTransactionDetails(item.id)"
        >
          <div class="history-item-info">
            <div class="history-item-operation ch3" :data-type="item.type">{{ getTitle(item) }}</div>
            <div class="history-item-title p4">{{ message }}</div>
            <s-icon v-if="status" :class="getStatusClass(status)" :name="getStatusIcon(status)"></s-icon>
          </div>
          <div class="history-item-date">{{ formatDate(item.startTime, 'll LT') }}</div>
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

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { TransactionStatus } from '@/lib/substrate/sdk/types';
import { useWalletStore } from '@/stores/wallet';
import { walletHistoryOutcome } from '../composables/transactionHistory';
import { useEthBridgeTransaction } from '../composables/useEthBridgeTransaction';
import { usePaginationSearch } from '../composables/usePaginationSearch';
import { useTransaction } from '../composables/useTransaction';
import { PaginationButton, RouteNames } from '../consts';
import { getCurrentIndexer } from '../services/indexer';
import { getStatusClass, getStatusIcon } from '../util';

import HistoryPagination from './HistoryPagination.vue';
import SearchInput from './Input/SearchInput.vue';

import type { HistoryQuery } from '../types/history';
import type { HistoryItem } from '@/lib/substrate/sdk';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';

const props = withDefaults(defineProps<{ asset?: Nullable<AccountAsset> }>(), { asset: null });
const wallet = useWalletStore();
const { t, formatDate, getTitle, getOperationMessage } = useTransaction();
const bridge = useEthBridgeTransaction();
const { currentPage, pageAmount, query, searchQuery, resetPage, resetSearch, sortTransactions, getPageItems } =
  usePaginationSearch();
pageAmount.value = 8;

const accountAddress = computed(() => wallet.account?.address ?? '');
const assetAddress = computed(() => props.asset?.address ?? '');
const indexerEndpoint = computed(() => {
  const endpoint = wallet.indexerType && wallet.indexers?.[wallet.indexerType]?.endpoint;
  return typeof endpoint === 'string' ? endpoint.trim() : '';
});
const loading = ref(false);
const pageIds = ref<Record<number, string[]>>({});
let requestId = 0;

/** Apply the same asset and text filters to local transactions and live updates. */
const unindexed = computed(() => {
  const asset = assetAddress.value;
  const search = searchQuery.value;
  const text = search.toLowerCase();
  const items = [...Object.values(wallet.history), ...Object.values(wallet.externalHistoryUpdates)];
  return sortTransactions(
    items.filter((item) => {
      if (asset && item.assetAddress !== asset && item.asset2Address !== asset) return false;
      return (
        !search ||
        item.assetAddress?.toLowerCase() === text ||
        item.asset2Address?.toLowerCase() === text ||
        item.symbol?.toLowerCase().includes(text) ||
        item.symbol2?.toLowerCase().includes(text) ||
        item.blockId?.toLowerCase().includes(text) ||
        item.from === search ||
        item.to === search ||
        t(`operations.${item.type}`).toLowerCase().includes(text)
      );
    }),
    true
  );
});

/** Empty text requests all rows. Unsupported text must never widen to an unfiltered indexer query. */
const criteria = computed<HistoryQuery | null>(() => {
  const search = searchQuery.value;
  if (!search) return {};
  const text = search.toLowerCase();
  const params: HistoryQuery = {};
  const operations = getCurrentIndexer().services.dataParser.supportedOperations.filter((operation) =>
    t(`operations.${operation}`).toLowerCase().includes(text)
  );
  if (operations.length) params.operationNames = operations;
  if (search.length > 1 && search.length < 8) {
    const addresses = wallet.assets
      .filter(({ symbol }) => symbol.toLowerCase().includes(text))
      .map(({ address }) => address);
    if (addresses.length) params.assetsAddresses = addresses;
  }
  if (search.startsWith('cn') && search.length === 49) params.accountAddress = search;
  if (search.startsWith('0x') && search.length === 66) params.hexAddress = search;
  return Object.keys(params).length ? params : null;
});

const total = computed(() => wallet.externalHistoryTotal + unindexed.value.length);
const lastPage = computed(() => Math.max(1, Math.ceil(total.value / pageAmount.value)));
watch(lastPage, (page) => {
  if (currentPage.value > page) currentPage.value = page;
});

/** Local and real-time rows precede the indexer's fixed-size participant pages. */
const externalOffset = (page: number) => (page - 1) * pageAmount.value - unindexed.value.length;

// Numeric page keys preserve tie order even when Last is loaded before the middle pages.
const indexed = computed(() =>
  [...new Set(Object.values(pageIds.value).flat())].map((id) => wallet.externalHistory[id]).filter(Boolean)
);

const transactions = computed<HistoryItem[]>(() => {
  if (!accountAddress.value) return [];
  if (indexed.value.length === wallet.externalHistoryTotal) {
    return getPageItems(sortTransactions([...unindexed.value, ...indexed.value], true));
  }

  // A filtered participant page can contain gaps. Never fill its slots from a different page.
  const page = currentPage.value;
  const items = getPageItems(unindexed.value);
  const end = Math.min(externalOffset(page + 1), wallet.externalHistoryTotal);
  for (let i = Math.max(externalOffset(page), 0); i < end; i++) {
    const id = pageIds.value[Math.floor(i / pageAmount.value) + 1]?.[i % pageAmount.value];
    if (id && wallet.externalHistory[id]) items.push(wallet.externalHistory[id]);
  }
  return items;
});
const hasTransactions = computed(() => !!transactions.value.length || !!searchQuery.value);

/** Use the destination outcome for both the message and icon, without mutating wallet history. */
const rows = computed(() =>
  transactions.value.map((item) => {
    const outcome = walletHistoryOutcome(item, bridge);
    if (outcome === 'pending') return { item, status: 'IN_PROGRESS', message: t('transaction.statuses.pending') };
    const failed = outcome === 'error';
    const status = failed ? TransactionStatus.Error : TransactionStatus.Finalized;
    return {
      item,
      status: failed ? 'ERROR' : null,
      message: getOperationMessage({ ...item, status }, wallet.shouldBalanceBeHidden),
    };
  })
);

/** An entry without an ID has no detail route. */
function handleOpenTransactionDetails(id?: string) {
  if (id) wallet.setTxDetailsId(id);
  else wallet.navigate({ name: RouteNames.Wallet });
}

/** Invalidate in-flight page reads when the account, network or filter changes. */
function reset() {
  requestId++;
  loading.value = false;
  resetPage();
  pageIds.value = {};
  wallet.resetExternalHistory();
}

/** One visible page can straddle two participant pages when local rows are present. */
async function updateHistory(page = 1) {
  const address = accountAddress.value;
  if (!address) return;
  const request = ++requestId;
  loading.value = true;
  try {
    const filter = indexerEndpoint.value && criteria.value;
    if (filter) {
      const size = pageAmount.value;
      const first = Math.max(1, Math.floor(externalOffset(page) / size) + 1);
      const last = Math.max(1, Math.ceil(Math.min(externalOffset(page + 1), wallet.externalHistoryTotal) / size));
      for (let index = first; index <= last; index++) {
        const ids = await wallet.getExternalHistory({
          page: index,
          address,
          assetAddress: assetAddress.value,
          pageAmount: size,
          query: filter,
        });
        if (request !== requestId) return;
        if (!ids) {
          wallet.getHistory();
          return;
        }
        pageIds.value[index] = ids;
      }
    }
    wallet.getHistory();
    currentPage.value = Math.min(page, lastPage.value);
  } finally {
    if (request === requestId) loading.value = false;
  }
}

/** Commit a page change only after its history read succeeds. */
function handlePaginationClick(button: PaginationButton) {
  const page = {
    [PaginationButton.First]: 1,
    [PaginationButton.Prev]: currentPage.value - 1,
    [PaginationButton.Next]: currentPage.value + 1,
    [PaginationButton.Last]: lastPage.value,
  }[button];
  if (page >= 1 && page <= lastPage.value) return updateHistory(page);
}

onMounted(() => {
  wallet.saveExternalHistoryUpdates(true);
  watch(
    [
      searchQuery,
      accountAddress,
      () => wallet.account?.source,
      () => wallet.soraNetwork,
      assetAddress,
      () => wallet.indexerType,
      indexerEndpoint,
    ],
    ([search], [previous], onCleanup) => {
      reset();
      if (!accountAddress.value) return;
      if (previous !== undefined && search !== previous) {
        const timer = setTimeout(() => void updateHistory(), 500);
        onCleanup(() => clearTimeout(timer));
      } else {
        void updateHistory();
      }
    },
    { immediate: true }
  );
});

onBeforeUnmount(() => {
  wallet.saveExternalHistoryUpdates(false);
  reset();
});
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
      color: var(--s-color-base-content-secondary);
    }
    &-operation {
      flex-shrink: 0;
      color: var(--s-color-theme-accent);
      border-radius: var(--s-border-radius-mini);
      margin-right: $basic-spacing-mini;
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
