<template>
  <div class="history-container">
    <s-card
      v-loading="!isEthBridge && parentLoading"
      class="history-content"
      border-radius="medium"
      shadow="always"
      primary
    >
      <generic-page-header :title="t('bridgeHistory.title')">
        <template #back>
          <s-button
            type="action"
            icon="arrows-chevron-left-rounded-24"
            :aria-label="t('backText')"
            @click="handleBack"
          ></s-button>
        </template>

        <div class="history-header-buttons">
          <s-button
            :class="['history-restore-btn', { loading: historyBusy }]"
            type="action"
            icon="arrows-swap-90-24"
            :disabled="historyBusy"
            :tooltip="t('bridgeHistory.restoreHistory')"
            :aria-label="t('bridgeHistory.restoreHistory')"
            @click="refreshExternalHistory(true)"
          ></s-button>

          <bridge-network-selector></bridge-network-selector>
        </div>
      </generic-page-header>
      <s-form class="history-form" :show-message="false">
        <search-input
          v-if="historyList.length"
          v-model="query"
          :placeholder="t('bridgeHistory.filterPlaceholder')"
          autofocus
          @clear="handleResetSearch"
          class="history--search"
        ></search-input>
        <div class="history-items">
          <template v-if="hasHistory">
            <div
              v-button
              class="history-item"
              v-for="item in filteredHistoryItems"
              :key="`history-${item.id}`"
              tabindex="0"
              @click="showHistory(item.id)"
            >
              <div class="history-item-info">
                <div class="history-item-title p4">
                  <formatted-amount
                    value-can-be-hidden
                    :value="formatAmount(item, false)"
                    :asset-symbol="item.symbol"
                  ></formatted-amount>
                  <i
                    :class="`network-icon network-icon--${getNetworkIcon(
                      isOutgoingTx(item) ? 0 : item.externalNetwork
                    )}`"
                  ></i>
                  <span class="history-item-title-separator"> {{ t('bridgeTransaction.for') }} </span>
                  <formatted-amount
                    value-can-be-hidden
                    :value="formatAmount(item, true)"
                    :asset-symbol="item.symbol"
                  ></formatted-amount>
                  <i
                    :class="`network-icon network-icon--${getNetworkIcon(
                      !isOutgoingTx(item) ? 0 : item.externalNetwork
                    )}`"
                  ></i>
                </div>
                <div class="history-item-date">{{ formatDatetime(item) }}</div>
              </div>
              <div :class="historyStatusClasses(item)">
                <div class="history-item-status-text">{{ historyStatusText(item) }}</div>
                <s-icon class="history-item-status-icon" :name="historyStatusIconName(item)" size="16"></s-icon>
              </div>
            </div>
          </template>
          <p v-else-if="isEthBridge && !historyList.length && historyBusy" class="history-empty p4" role="status">
            {{ t('mst.loading') }}
          </p>
          <div
            v-else-if="isEthBridge && !historyList.length && bridgeStore.ethHistoryFailed"
            class="history-empty p4"
            role="status"
          >
            <p>{{ t('swap.errorFetching') }}</p>
            <s-button type="text" @click="refreshExternalHistory()">{{ t('retryText') }}</s-button>
          </div>
          <p v-else class="history-empty p4">{{ t('bridgeHistory.empty') }}</p>
          <history-pagination
            v-if="hasHistory"
            :current-page="currentPage"
            :page-amount="pageAmount"
            :total="total"
            :last-page="lastPage"
            @pagination-click="handlePaginationClick"
          ></history-pagination>
        </div>
      </s-form>
    </s-card>
  </div>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, watch } from 'vue';

import { useBridgeCore } from '@/composables/useBridgeCore';
import { useBridgeHistory } from '@/composables/useBridgeHistory';
import { usePiniaTelemetry } from '@/composables/usePiniaTelemetry';
import { useLoading } from '@/composables/useLoading';
import { useNetworkFormatter } from '@/composables/useNetworkFormatter';
import { useNumberFormatter } from '@/composables/useNumberFormatter';
import { useTranslation } from '@/composables/useTranslation';
import { PaginationButton } from '@/consts';
import { BridgeNetworkType } from '@/lib/substrate/sdk/bridgeProxy/consts';
import { useAssetsStore } from '@/stores/assets';
import { useBridgeStore } from '@/stores/bridge';
import { useWeb3Store } from '@/stores/web3';

import type { BridgeRegisteredAsset } from '@/stores/assets/types';
import type { IBridgeTransaction } from '@/lib/substrate/sdk';
import WalletComponentSearchInput from '@/lib/soraneo-wallet/src/components/Input/SearchInput.vue';
import WalletComponentFormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import WalletComponentHistoryPagination from '@/lib/soraneo-wallet/src/components/HistoryPagination.vue';
import BridgeNetworkSelector from '@/features/bridge/components/NetworkSelector.vue';
import GenericPageHeader from '@/components/shared/GenericPageHeader.vue';

const SearchAttrs = [
  'assetAddress',
  'symbol',
  'hash',
  'blockId',
  'txId',
  'externalBlockId',
  'externalHash',
  'parachainBlockId',
  'parachainHash',
  'relaychainBlockId',
  'relaychainHash',
] as const;

defineOptions({
  name: 'BridgeTransactionsHistoryPage',
  inheritAttrs: false,
});

const SearchInput = WalletComponentSearchInput;
const FormattedAmount = WalletComponentFormattedAmount;
const HistoryPagination = WalletComponentHistoryPagination;

const { t } = useTranslation();
const { formatStringValue } = useNumberFormatter();
const { getNetworkIcon, isOutgoingTx, isFailedState, isSuccessState, isWaitingForActionState, formatDatetime } =
  useNetworkFormatter();
const { loading: parentLoading, withLoading } = useLoading();
const bridgeHistory = useBridgeHistory({ parentLoading });
const bridgeStore = useBridgeStore();
usePiniaTelemetry('bridge-history', [{ store: bridgeStore, storeId: 'bridge' }]);
const bridgeCore = useBridgeCore();
const assetsStore = useAssetsStore();
const web3Store = useWeb3Store();

const { history, historySourceKey, networkHistoryLoading, updateExternalHistory, showHistory, setHistoryPage } =
  bridgeHistory;

const { navigateToBridge } = bridgeCore;

/** Ethereum can display local transfers while the registry and remote history load. */
const isEthBridge = computed(() => web3Store.networkType === BridgeNetworkType.Eth);
const historyBusy = computed(
  () => networkHistoryLoading.value || (isEthBridge.value && assetsStore.registeredAssetsFetching)
);
const registeredAssets = computed(() => assetsStore.registeredAssets as Record<string, BridgeRegisteredAsset>);
const registeredAssetsSourceKey = computed(() =>
  JSON.stringify([assetsStore.registeredAssetsFetching, Object.keys(registeredAssets.value).sort()])
);
const historyPage = computed(() => bridgeStore.historyPage);

const query = ref('');
const currentPage = ref(1);
const pageAmount = 8;

/**
 * Keep one stable order across all pages, including transfers in the same block.
 * Undated transfers follow the dated ones.
 */
const historyList = computed(() =>
  Object.values(history.value).sort((a, b) => (b.startTime ?? 0) - (a.startTime ?? 0))
);

const searchQuery = computed(() => query.value.trim().toLowerCase());

const filteredHistory = computed(() => {
  if (!searchQuery.value) return historyList.value;

  return historyList.value.filter((item) => {
    const registeredAsset = registeredAssets.value[item.assetAddress as string];
    const criteria: Array<unknown> = [registeredAsset?.address];

    for (const attr of SearchAttrs) {
      if (attr in item) {
        criteria.push((item as Record<string, unknown>)[attr]);
      }
    }

    return criteria.some((value) =>
      String(value ?? '')
        .toLowerCase()
        .includes(searchQuery.value)
    );
  });
});

const total = computed(() => filteredHistory.value.length);
const lastPage = computed(() => (total.value ? Math.ceil(total.value / pageAmount) : 1));

/** A restored page may exceed the count for a different account or filter. */
const goToPage = (page: number) => {
  currentPage.value = Math.min(Math.max(page, 1), lastPage.value);
};

watch(historyPage, goToPage, { immediate: true });
watch(lastPage, () => goToPage(currentPage.value));

const filteredHistoryItems = computed(() => {
  const start = (currentPage.value - 1) * pageAmount;
  return filteredHistory.value.slice(start, start + pageAmount);
});

const hasHistory = computed(() => filteredHistoryItems.value.length > 0);

const resetPage = () => {
  currentPage.value = 1;
  setHistoryPage(1);
};

const resetSearch = () => {
  query.value = '';
};

const handleResetSearch = () => {
  resetPage();
  resetSearch();
};

const updateBridgeHistoryAction = () => bridgeStore.updateBridgeHistory();

let historyRequestId = 0;

const fetchNetworkHistory = async () => {
  const requestId = ++historyRequestId;
  const sourceKey = historySourceKey.value;

  await withLoading(async () => {
    await updateBridgeHistoryAction();
    await nextTick();

    if (requestId !== historyRequestId || sourceKey !== historySourceKey.value) return;

    if (historyPage.value !== 1) {
      goToPage(historyPage.value);
    } else {
      resetPage();
    }
  });
};

watch(
  [historySourceKey, registeredAssetsSourceKey],
  () => {
    // The registry is committed before the fetching flag is cleared. Waiting
    // here avoids discarding on-chain rows during startup and refreshes once
    // asset metadata is ready for amount/symbol formatting.
    if (!assetsStore.registeredAssetsFetching) {
      void fetchNetworkHistory();
    }
  },
  { immediate: true }
);

const formatAmount = (item: IBridgeTransaction, received = false): string => {
  const amount = received ? (item.amount2 ?? item.amount) : item.amount;
  if (!item.assetAddress || !amount) return '';

  const registeredAsset = registeredAssets.value[item.assetAddress];
  const decimals = registeredAsset?.decimals;

  return formatStringValue(amount, decimals);
};

const historyStatusClasses = (item: IBridgeTransaction): string => {
  const iconClass = 'history-item-status';
  const classes = [iconClass];

  if (isWaitingForActionState(item)) {
    classes.push(`${iconClass}--info`);
  } else if (isFailedState(item)) {
    classes.push(`${iconClass}--error`);
  } else if (isSuccessState(item)) {
    classes.push(`${iconClass}--success`);
  } else {
    classes.push(`${iconClass}--pending`);
  }

  return classes.join(' ');
};

const historyStatusIconName = (item: IBridgeTransaction): string => {
  if (isWaitingForActionState(item)) {
    return 'notifications-alert-triangle-24';
  }
  if (isFailedState(item)) {
    return 'basic-clear-X-24';
  }
  if (isSuccessState(item)) {
    return 'basic-check-marks-24';
  }
  return 'time-time-24';
};

const historyStatusText = (item: IBridgeTransaction): string => {
  if (isWaitingForActionState(item)) {
    return t('bridgeHistory.statusAction');
  }
  return '';
};

const handlePaginationClick = (button: PaginationButton) => {
  let nextPage = currentPage.value;

  switch (button) {
    case PaginationButton.Prev:
      nextPage = currentPage.value - 1;
      break;
    case PaginationButton.Next:
      nextPage = currentPage.value + 1;
      break;
    case PaginationButton.First:
      nextPage = 1;
      break;
    case PaginationButton.Last:
      nextPage = lastPage.value;
      break;
  }

  goToPage(nextPage);
  setHistoryPage(currentPage.value);
};

const handleBack = () => {
  setHistoryPage(1);
  navigateToBridge();
};

const refreshExternalHistory = async (clearHistory = false) => {
  await withLoading(async () => {
    await updateExternalHistory(clearHistory);
  });
};
</script>

<style lang="scss">
.history {
  &-container {
    @include bridge-container;
    .el-card .el-card__body .history-form {
      padding: 0 $inner-spacing-mini;
    }

    .s-card.status-action-badge.status-action-badge--history {
      position: absolute;
      right: 0;
      top: 50%;
      transform: translate(0, -50%);
    }
  }
  &-item-title {
    display: flex;
    align-items: baseline;
    font-weight: 600;
  }
  &--search {
    .el-input__inner {
      padding-right: var(--s-size-medium);
    }
  }
  &-items .history-pagination.el-pagination {
    margin-top: auto;
  }

  &-restore-btn {
    &.loading {
      & > span > i {
        @include loading;
      }
    }
  }
}
</style>

<style lang="scss" scoped>
$history-item-horizontal-space: $inner-spacing-medium;
$history-item-height: 48px;
$page-amount: 8;
$history-item-top-border-height: 1px;
$separator-margin: calc(var(--s-basic-spacing) / 2);
.history {
  &--search {
    margin-bottom: $inner-spacing-medium;
  }
  &-container {
    flex-direction: column;
    align-items: center;
    margin-top: $inner-spacing-large;
    margin-right: auto;
    margin-left: auto;
  }
  &-header-buttons {
    display: flex;
    align-items: center;
    gap: $inner-spacing-mini;
    margin-left: auto;
  }
  &-content {
    min-height: $bridge-height;
    @include bridge-content;
  }
  &-items {
    display: flex;
    flex-direction: column;
    min-height: calc(#{$history-item-height * $page-amount} + 50px);
    z-index: $app-content-layer;
  }
  &-empty {
    text-align: center;
    color: var(--s-color-base-content-tertiary);
  }
}

.history-item {
  display: flex;
  align-items: center;
  margin-right: -#{$inner-spacing-small};
  margin-left: -#{$inner-spacing-small};
  min-height: $history-item-height;
  padding: $inner-spacing-mini $inner-spacing-medium;
  border-radius: var(--s-border-radius-small);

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
      width: calc(100% - #{$history-item-horizontal-space * 2});
      content: '';
      background-color: var(--s-color-base-border-secondary);
    }
  }
  &:hover {
    background-color: var(--s-color-base-background-hover);
    cursor: pointer;
  }
  &:focus + .history-item:before {
    background-color: transparent;
  }
  &-info {
    font-size: var(--s-font-size-mini);
  }
  &-title,
  &-date {
    width: 100%;
  }
  &-title {
    line-height: var(--s-line-height-big);
    white-space: nowrap;

    .network-icon {
      margin-left: $separator-margin;
      width: calc(var(--s-size-small) / 2);
      height: calc(var(--s-size-small) / 2);
    }
    &-separator {
      font-weight: normal;
      margin-left: $separator-margin;
      margin-right: $separator-margin;
    }
  }
  &-date {
    color: var(--s-color-base-content-secondary);
    line-height: var(--s-line-height-mini);
  }
  &-status {
    display: flex;
    align-items: center;
    margin-left: auto;
    max-width: 25%;

    &--success {
      color: var(--s-color-status-success);
    }
    &--error {
      color: var(--s-color-status-error);
    }
    &--info {
      color: var(--s-color-status-info);
    }
    &--pending {
      color: var(--s-color-base-content-secondary);
    }

    &-text {
      text-transform: uppercase;
      font-size: $s-heading3-caps-font-size;
      line-height: var(--s-line-height-reset);
      text-align: right;
    }

    &-icon {
      flex-shrink: 0;
      color: inherit;
    }

    &-text + &-icon {
      margin-left: $inner-spacing-tiny;
    }
  }
}
</style>
