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
          <template v-if="total">
            <div
              v-button
              class="history-item"
              v-for="item in historyRows"
              :key="`history-${item.id}`"
              tabindex="0"
              @click="showHistory(item.id)"
            >
              <div class="history-item-info">
                <div class="history-item-title p4">
                  <template v-for="(side, index) in item.sides" :key="index">
                    <span v-if="index" class="history-item-title-separator"> {{ t('bridgeTransaction.for') }} </span>
                    <formatted-amount value-can-be-hidden :value="side.amount" :asset-symbol="item.symbol" />
                    <i :class="`network-icon network-icon--${side.icon}`"></i>
                  </template>
                </div>
                <div class="history-item-date">{{ item.date }}</div>
              </div>
              <div class="history-item-status" :class="`history-item-status--${item.status}`">
                <div class="history-item-status-text">
                  {{ item.status === 'info' ? t('bridgeHistory.statusAction') : '' }}
                </div>
                <s-icon class="history-item-status-icon" :name="statusIcons[item.status]" size="16" />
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
            v-if="total"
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

import GenericPageHeader from '@/components/shared/GenericPageHeader.vue';
import { useBridgeCore } from '@/composables/useBridgeCore';
import { useBridgeHistory } from '@/composables/useBridgeHistory';
import { useLoading } from '@/composables/useLoading';
import { useNetworkFormatter } from '@/composables/useNetworkFormatter';
import { useNumberFormatter } from '@/composables/useNumberFormatter';
import { usePiniaTelemetry } from '@/composables/usePiniaTelemetry';
import { useTablePagination } from '@/composables/useTablePagination';
import { useTranslation } from '@/composables/useTranslation';
import { PaginationButton, type PaginationButtonValue } from '@/consts/pagination';
import BridgeNetworkSelector from '@/features/bridge/components/NetworkSelector.vue';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import HistoryPagination from '@/lib/soraneo-wallet/src/components/HistoryPagination.vue';
import SearchInput from '@/lib/soraneo-wallet/src/components/Input/SearchInput.vue';
import { BridgeNetworkType } from '@/lib/substrate/sdk/bridgeProxy/consts';
import { useAssetsStore } from '@/stores/assets';
import { useBridgeStore } from '@/stores/bridge';
import { useWeb3Store } from '@/stores/web3';

import type { IBridgeTransaction } from '@/lib/substrate/sdk';
import type { SubHistory } from '@/lib/substrate/sdk/bridgeProxy/sub/types';

const statusIcons = {
  info: 'notifications-alert-triangle-24',
  error: 'basic-clear-X-24',
  success: 'basic-check-marks-24',
  pending: 'time-time-24',
};

const searchFields = [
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

const { t } = useTranslation();
const { formatStringValue } = useNumberFormatter();
const { getNetworkIcon, isOutgoingTx, isFailedState, isSuccessState, isWaitingForActionState, formatDatetime } =
  useNetworkFormatter();
const { loading: parentLoading, withLoading } = useLoading();
const { history, historySourceKey, networkHistoryLoading, updateExternalHistory, showHistory, setHistoryPage } =
  useBridgeHistory({ parentLoading });
const bridgeStore = useBridgeStore();
usePiniaTelemetry('bridge-history', [{ store: bridgeStore, storeId: 'bridge' }]);
const { navigateToBridge } = useBridgeCore();
const assetsStore = useAssetsStore();
const web3Store = useWeb3Store();

/** Ethereum can display local transfers while the registry and remote history load. */
const isEthBridge = computed(() => web3Store.networkType === BridgeNetworkType.Eth);
const historyBusy = computed(
  () => networkHistoryLoading.value || (isEthBridge.value && assetsStore.registeredAssetsFetching)
);
const query = ref('');

/**
 * Keep one stable order across all pages, including transfers in the same block.
 * Undated transfers follow the dated ones.
 */
const historyList = computed(() =>
  Object.values(history.value).sort((a, b) => (b.startTime ?? 0) - (a.startTime ?? 0))
);

const filteredHistory = computed(() => {
  const text = query.value.trim().toLowerCase();
  if (!text) return historyList.value;

  const matches = (value: unknown) =>
    String(value ?? '')
      .toLowerCase()
      .includes(text);
  return historyList.value.filter(
    (item: Pick<SubHistory, (typeof searchFields)[number]>) =>
      (item.assetAddress && matches(assetsStore.registeredAssets[item.assetAddress]?.address)) ||
      searchFields.some((field) => matches(item[field]))
  );
});

const total = computed(() => filteredHistory.value.length);
const { currentPage, pageAmount, lastPage, startIndex, handlePaginationClick: paginate } = useTablePagination(total, 8);
const filteredHistoryItems = computed(() =>
  filteredHistory.value.slice(startIndex.value, startIndex.value + pageAmount.value)
);

/** A transfer requiring action takes precedence over its underlying transaction state. */
function historyStatus(item: IBridgeTransaction): keyof typeof statusIcons {
  if (isWaitingForActionState(item)) return 'info';
  if (isFailedState(item)) return 'error';
  return isSuccessState(item) ? 'success' : 'pending';
}

/** Format both sides of each visible transfer at the same registered precision. */
const historyRows = computed(() =>
  filteredHistoryItems.value.map((item) => {
    const outgoing = isOutgoingTx(item);
    const decimals = item.assetAddress ? assetsStore.registeredAssets[item.assetAddress]?.decimals : undefined;
    const format = (amount?: string) => (item.assetAddress && amount ? formatStringValue(amount, decimals) : '');
    return {
      id: item.id,
      symbol: item.symbol,
      date: formatDatetime(item),
      status: historyStatus(item),
      sides: [
        { amount: format(item.amount), icon: getNetworkIcon(outgoing ? 0 : item.externalNetwork) },
        { amount: format(item.amount2 ?? item.amount), icon: getNetworkIcon(outgoing ? item.externalNetwork : 0) },
      ],
    };
  })
);

/** A saved page may exceed the count for a different account or filter. */
function restorePage() {
  currentPage.value = Math.min(Math.max(bridgeStore.historyPage, 1), lastPage.value);
}

watch(() => bridgeStore.historyPage, restorePage, { immediate: true });

/** Remember explicit navigation, including clearing the search, for the return from details. */
function handlePaginationClick(button: PaginationButtonValue) {
  paginate(button);
  setHistoryPage(currentPage.value);
}

/** A cleared search always shows the first page of the full history. */
function handleResetSearch() {
  query.value = '';
  handlePaginationClick(PaginationButton.First);
}

// Ignore an obsolete refresh when the account, network, direction or registry changes.
watch(
  [
    historySourceKey,
    () => assetsStore.registeredAssetsFetching,
    () => JSON.stringify(Object.keys(assetsStore.registeredAssets).sort()),
  ],
  async ([, fetching], _, onCleanup) => {
    if (fetching) return;
    let current = true;
    onCleanup(() => {
      current = false;
    });
    await withLoading(async () => {
      await bridgeStore.updateBridgeHistory();
      await nextTick();
      if (!current) return;
      if (bridgeStore.historyPage === 1) handlePaginationClick(PaginationButton.First);
      else restorePage();
    });
  },
  { immediate: true }
);

const handleBack = () => {
  setHistoryPage(1);
  navigateToBridge();
};

const refreshExternalHistory = (clearHistory = false) => withLoading(() => updateExternalHistory(clearHistory));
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
