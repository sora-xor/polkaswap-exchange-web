<template>
  <base-widget v-bind="$attrs" :title="tc('transactionText', 2)" class="swap-transactions-widget">
    <template #types>
      <token-select-button
        :icon="selectTokenIcon"
        :token="selectedToken"
        :tabindex="tokenTabIndex"
        :disabled="areActionsDisabled"
        @click.stop="handleSelectToken"
      ></token-select-button>
      <select-token
        v-if="!predefinedToken"
        disabled-custom
        v-model:visible="showSelectTokenDialog"
        :asset="selectedToken"
        @select="changeToken"
      ></select-token>
    </template>

    <div v-loading="loading" class="tx-history">
      <div v-if="tableItems.length" role="table" :aria-label="tc('transactionText', 2)">
        <div role="row" class="tx-row tx-header">
          <div role="columnheader" class="tx-date">{{ t('transaction.startTime') }}</div>
          <div role="columnheader">{{ t('removeLiquidity.input') }}</div>
          <div role="columnheader">{{ t('removeLiquidity.output') }}</div>
          <div role="columnheader" class="tx-account">{{ tc('accountText', 1) }}</div>
          <div role="columnheader" class="tx-links" :aria-label="t('transaction.title')">
            <s-icon name="basic-eye-no-24" size="16px"></s-icon>
          </div>
        </div>
        <div v-for="row in tableItems" :key="row.id" role="row" class="tx-row" data-testid="table-row">
          <div role="cell" class="tx-date">
            <span>{{ row.datetime.date }}</span>
            <span>{{ row.datetime.time }}</span>
          </div>
          <div v-for="(side, index) in row.sides" :key="index" role="cell" class="tx-side">
            <token-logo size="small" :token="side.asset" :token-symbol="side.symbol"></token-logo>
            <formatted-amount-with-fiat-value
              class="tx-amount"
              :font-size-rate="FontSizeRate.SMALL"
              :asset-symbol="side.symbol"
              :value="side.amount"
              :fiat-value="side.fiat"
            ></formatted-amount-with-fiat-value>
          </div>
          <div role="cell" class="tx-account">
            <formatted-address :value="row.address" :symbols="8"></formatted-address>
          </div>
          <div role="cell" class="tx-links">
            <links-dropdown
              v-if="row.links.length"
              :links="row.links"
              role="button"
              aria-haspopup="menu"
              :aria-label="t('transaction.title')"
            ></links-dropdown>
          </div>
        </div>
      </div>
      <div v-else class="swap-transactions-widget__empty" role="status">
        <span v-if="!loading">{{ t('history.emptySearch') }}</span>
      </div>
    </div>

    <history-pagination
      v-if="total > 0"
      class="explore-table-pagination"
      :current-page="currentPage"
      :page-amount="pageAmount"
      :total="total"
      :loading="loading"
      :last-page="lastPage"
      @pagination-click="handlePaginationClick"
    ></history-pagination>
  </base-widget>
</template>

<script setup lang="ts">
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import dayjs from 'dayjs/esm';
import { computed, watch, type Ref } from 'vue';

import type { AssetsTable } from '@/lib/soraneo-wallet/src/types/common';
import { useIndexerDataFetch } from '@/composables/useIndexerDataFetch';
import { useWidgetTokenSelect } from '@/composables/useWidgetTokenSelect';
import { useTranslation } from '@/composables/useTranslation';
import { type ExplorerLink, FontSizeRate, SoraNetwork } from '@/consts';
import { getCurrentIndexer } from '@/lib/soraneo-wallet/src/services/indexer';
import { createAsyncComponent } from '@/shared/ui/async';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import { type FetchVariables } from '@/types/indexers';
import { soraExplorerLinks, showMostFittingValue } from '@/utils';

import type { HistoryItem } from '@/lib/substrate/sdk';
import type { Asset } from '@/lib/substrate/sdk/assets/types';
import WalletComponentTokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import WalletComponentFormattedAmountWithFiatValue from '@/lib/soraneo-wallet/src/components/FormattedAmountWithFiatValue.vue';
import WalletComponentFormattedAddress from '@/lib/soraneo-wallet/src/components/shared/FormattedAddress.vue';
import WalletComponentHistoryPagination from '@/lib/soraneo-wallet/src/components/HistoryPagination.vue';

/** Each side keeps its asset and both amounts together as the card reflows. */
type SwapSide = {
  asset: Nullable<Asset>;
  symbol: string;
  amount: string;
  fiat: string;
};

type TableItem = {
  id: string;
  address: string;
  sides: [SwapSide, SwapSide];
  datetime: {
    date: string;
    time: string;
  };
  links: ExplorerLink[];
};

const BaseWidget = createAsyncComponent(() => import('@/components/shared/Widget/Base.vue'));
const LinksDropdown = createAsyncComponent(() => import('@/components/shared/LinksDropdown.vue'));
const TokenSelectButton = createAsyncComponent(() => import('@/components/shared/Input/TokenSelectButton.vue'));
const SelectToken = createAsyncComponent(() => import('@/components/shared/SelectAsset/SelectToken.vue'));
const TokenLogo = WalletComponentTokenLogo;
const FormattedAmountWithFiatValue = WalletComponentFormattedAmountWithFiatValue;
const FormattedAddress = WalletComponentFormattedAddress;
const HistoryPagination = WalletComponentHistoryPagination;

defineOptions({
  name: 'SwapTransactionsWidget',
});

const props = withDefaults(
  defineProps<{
    predefinedToken?: Nullable<Asset>;
  }>(),
  {
    predefinedToken: null,
  }
);

const predefinedToken = computed<Nullable<Asset>>(() => props.predefinedToken);
const { t, tc } = useTranslation();
const settingsStore = useSettingsStore();
const walletStore = useWalletStore();
const soraNetwork = computed(() => settingsStore.soraNetwork as Nullable<SoraNetwork>);
const assetsDataTable = computed(() => (walletStore.assetsDataTable as AssetsTable) ?? ({} as AssetsTable));
const operations = [Operation.Swap];
const fromTimestamp = dayjs().subtract(1, 'week').startOf('day').unix();

let indexerLoadingRef: Nullable<Ref<boolean>> = null;
let parseHistoryWarningShown = false;

const {
  selectedToken,
  areActionsDisabled,
  selectTokenIcon,
  tokenTabIndex,
  showSelectTokenDialog,
  handleSelectToken,
  changeToken,
} = useWidgetTokenSelect({
  predefinedToken,
  loading: () => indexerLoadingRef?.value ?? false,
});

const createFilter = (timestamp?: number) => {
  const indexer = getCurrentIndexer();
  const assetAddress = selectedToken.value?.address;

  return indexer.historyElementsFilter({
    operations,
    assetAddress,
    timestamp,
  });
};

const requestHistoryData = async (variables: FetchVariables): Promise<{ items: HistoryItem[]; totalCount: number }> => {
  const indexer = getCurrentIndexer();
  const response = await indexer.services.explorer.account.getHistory(variables);

  if (!response)
    return {
      items: [],
      totalCount: 0,
    };

  const { nodes, totalCount } = response;
  const parsedItems: HistoryItem[] = [];

  for (const node of nodes) {
    let historyItem: Nullable<HistoryItem> = null;

    try {
      historyItem = await indexer.services.dataParser.parseTransactionAsHistoryItem(node);
    } catch (error) {
      if (!parseHistoryWarningShown) {
        parseHistoryWarningShown = true;
        console.warn('[swap-transactions] failed to parse one or more history items', error);
      }
      continue;
    }

    if (historyItem) {
      parsedItems.push(historyItem);
    }
  }

  return { items: parsedItems, totalCount };
};

const { loading, pageAmount, currentPage, total, lastPage, visibleItems, handlePaginationClick, checkTriggerUpdate } =
  useIndexerDataFetch<HistoryItem>({
    fetchAmount: 100,
    pageAmount: 5,
    requestData: requestHistoryData,
    getItemTimestamp: (item) => item?.startTime ?? 0,
    buildDataVariables: ({ fetchAmount, fetchPage }) => ({
      filter: createFilter(fromTimestamp),
      first: fetchAmount,
      offset: fetchAmount * (fetchPage - 1),
    }),
  });

indexerLoadingRef = loading;

const tableItems = computed<TableItem[]>(() =>
  visibleItems.value.map((item, index): TableItem => {
    const txId = item.id ?? '';
    const blockId = item.blockId ?? '';
    const address = item.from ?? '';
    const inputAsset = item.assetAddress ? assetsDataTable.value[item.assetAddress] : null;
    const inputAssetSymbol = inputAsset?.symbol || item.symbol || '??';
    const outputAsset = item.asset2Address ? assetsDataTable.value[item.asset2Address] : null;
    const outputAssetSymbol = outputAsset?.symbol || item.symbol2 || '??';
    const inputAmount = showMostFittingValue(new FPNumber(item.amount ?? 0));
    const inputAmountUSD = new FPNumber(item.payload.amountUSD ?? 0).toLocaleString();
    const outputAmount = showMostFittingValue(new FPNumber(item.amount2 ?? 0));
    const outputAmountUSD = new FPNumber(item.payload.amount2USD ?? 0).toLocaleString();
    const date = dayjs(item.startTime);
    const links = soraExplorerLinks(soraNetwork.value, txId, blockId);

    return {
      id: txId || `${blockId}-${index}`,
      address,
      sides: [
        { asset: inputAsset, symbol: inputAssetSymbol, amount: inputAmount, fiat: inputAmountUSD },
        { asset: outputAsset, symbol: outputAssetSymbol, amount: outputAmount, fiat: outputAmountUSD },
      ],
      datetime: { date: date.format('M/DD'), time: date.format('HH:mm:ss') },
      links,
    };
  })
);

const assetsAddresses = computed(() => {
  const token = selectedToken.value;
  return token ? [token.address] : [];
});

watch(
  assetsAddresses,
  (current, previous) => {
    checkTriggerUpdate(current, previous);
  },
  { immediate: true }
);
</script>

<style lang="scss" scoped>
.swap-transactions-widget {
  container: swap-transactions / inline-size;

  :deep(.base-widget-header) {
    gap: 8px;
    padding: 16px 20px 8px;
  }

  :deep(.base-widget-title) {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: 16px;
    line-height: 24px;
  }

  :deep(.base-widget-types) {
    max-width: 100%;
  }

  :deep(button.el-button.neumorphic.token-select-button) {
    max-width: 100%;
    height: 32px;
    border: 1px solid var(--s-color-base-border-secondary);
    box-shadow: none;
    background: transparent;

    .token-select-button__text {
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: 14px;
      font-weight: 600 !important;
      line-height: 20px;
    }

    .token-select-button__logo,
    .asset-logo {
      width: 20px;
      height: 20px;
    }
  }

  .tx-history {
    font-variant-numeric: tabular-nums;
    color: var(--s-color-base-content-primary);
  }

  .tx-row {
    display: grid;
    grid-template-columns: 60px repeat(2, #{'minmax(0, 1fr)'}) 86px 24px;
    align-items: center;
    column-gap: clamp(10px, 2.1cqi, 24px);
    padding: 10px 16px;
    border-bottom: 1px solid var(--s-color-base-border-secondary);
    font-size: 13px;
    line-height: 20px;
    overflow-wrap: anywhere;
  }

  .tx-header {
    color: var(--s-color-base-content-secondary);
    font-size: 11px;
    font-weight: 500;
    line-height: 16px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .tx-date[role='cell'] {
    display: flex;
    justify-self: start;
    flex-wrap: wrap;
    column-gap: 6px;
    color: var(--s-color-base-content-secondary);
    font-size: 12px;
    line-height: 16px;
    direction: ltr;
  }

  .tx-side {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
  }

  .tx-amount {
    flex-direction: column;
    align-items: stretch;
    min-width: 0;
    flex-wrap: nowrap;
    white-space: normal;
    text-align: start;

    :deep(.formatted-amount) {
      word-break: normal;
      overflow-wrap: anywhere;
    }

    :deep(.formatted-amount__symbol) {
      display: inline-block;
      max-width: 100%;
      font-size: 13px;
      font-weight: 500;
    }

    :deep(.formatted-amount--fiat-value) {
      font-size: 12px;
      line-height: 18px;
    }
  }

  .tx-account :deep(.formatted-address) {
    // The wallet clips the full address to show its prefix before the suffix.
    direction: ltr;
    max-width: 100%;
  }

  .tx-links {
    display: flex;
    justify-content: center;
  }

  @container swap-transactions (max-width: 559px) {
    .tx-row {
      padding-inline: 12px;
      column-gap: 10px;
    }

    .tx-side {
      gap: 5px;
      font-size: 13px;

      :deep(.asset-logo) {
        width: 20px;
        height: 20px;
      }
    }
  }

  // Keep both trade amounts on the first line, with metadata and the explorer menu below.
  @container swap-transactions (max-width: 519px) {
    .tx-row {
      grid-template-columns: repeat(2, #{'minmax(0, 1fr)'});
      row-gap: 4px;
    }

    .tx-header .tx-date,
    .tx-header .tx-account,
    .tx-header .tx-links {
      position: absolute;
      width: 1px;
      height: 1px;
      clip-path: inset(50%);
    }

    .tx-date[role='cell'] {
      grid-area: 2 / 1;
    }

    .tx-account[role='cell'] {
      grid-area: 2 / 2;
      padding-inline-end: 32px;
      text-align: end;
    }

    .tx-links[role='cell'] {
      grid-area: 2 / 2;
      justify-self: end;
    }
  }

  @container swap-transactions (max-width: 299px) {
    :deep(.base-widget-header) {
      padding-inline: 12px;
      gap: 4px;
    }

    :deep(.token-select-button__logo) {
      display: none;
    }
  }

  &__empty {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 160px;
    padding: 24px;
    color: var(--s-color-base-content-secondary);
    font-size: 14px;
    line-height: 22px;
    text-align: center;
  }

  .explore-table-pagination {
    flex-wrap: wrap;
    padding: 0 16px 16px;
  }
}
</style>
