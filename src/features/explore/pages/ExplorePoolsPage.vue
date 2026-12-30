<template>
  <div>
    <s-table
      ref="tableRef"
      v-loading="loadingState"
      :data="tableItems"
      :adapt-breakpoint="0"
      :highlight-current-row="false"
      size="small"
      class="explore-table"
    >
      <!-- Index -->
      <s-table-column min-width="240" label="#">
        <template #header>
          <div class="explore-table-item-index">
            <span
              v-button
              :class="['explore-table-item-index--head', { active: isDefaultSort }]"
              @click="handleResetSort"
            >
              #
            </span>
          </div>
          <div class="explore-table-item-logo">
            <s-icon name="various-bone-24" size="14px" class="explore-table-item-logo--head"></s-icon>
          </div>
          <div class="explore-table-item-info explore-table-item-info--head">
            <span class="explore-table__primary">{{ t('nameText') }}</span>
          </div>
        </template>
        <template v-slot="{ row }">
          <span class="explore-table-item-index explore-table-item-index--body">
            {{ row.rank }}
          </span>
          <pair-token-logo
            :first-token="row.baseAsset"
            :second-token="row.targetAsset"
            size="small"
            class="explore-table-item-logo"
          ></pair-token-logo>
          <div class="explore-table-item-info explore-table-item-info--body">
            <div class="explore-table-item-name">{{ row.baseAsset.symbol }}-{{ row.targetAsset.symbol }}</div>
          </div>
        </template>
      </s-table-column>
      <!-- Price -->
      <s-table-column min-width="130" header-align="right" align="right">
        <template #header>
          <sort-button name="priceUSD" :sort="sortState" @change-sort="changeSort">
            <span class="explore-table__primary">Price</span>
          </sort-button>
        </template>
        <template v-slot="{ row }">
          <formatted-amount
            v-if="row.priceUSDFormatted != null"
            is-fiat-value
            fiat-default-rounding
            :font-weight-rate="FontWeightRate.MEDIUM"
            :value="row.priceUSDFormatted"
            class="explore-table-item-price"
          ></formatted-amount>
          <market-unavailable v-else />
        </template>
      </s-table-column>
      <!-- APY -->
      <s-table-column min-width="120" header-align="right" align="right">
        <template #header>
          <sort-button name="apy" :sort="sortState" @change-sort="changeSort">
            <span class="explore-table__primary">APY</span>
          </sort-button>
        </template>
        <template v-slot="{ row }">
          <span class="explore-table__accent">{{ row.apyFormatted }}</span>
        </template>
      </s-table-column>
      <!-- Account tokens -->
      <s-table-column v-if="isLoggedIn" key="logged" min-width="140" header-align="right" align="right">
        <template #header>
          <span class="explore-table__primary">{{ t('balanceText') }}</span>
        </template>
        <template v-slot="{ row }">
          <div class="explore-table-item-tokens">
            <div v-for="({ asset, balance }, index) in row.accountTokens" :key="index" class="explore-table-cell">
              <formatted-amount
                value-can-be-hidden
                :font-size-rate="FontSizeRate.SMALL"
                :value="balance"
                class="explore-table-item-token"
              ></formatted-amount>
              <token-logo
                size="small"
                class="explore-table-item-logo explore-table-item-logo--plain"
                :token="asset"
              ></token-logo>
            </div>
          </div>
        </template>
      </s-table-column>
      <!-- Pool tokens -->
      <s-table-column min-width="200" header-align="right" align="right">
        <template #header>
          <span class="explore-table__primary">Pool Tokens</span>
        </template>
        <template v-slot="{ row }">
          <div class="explore-table-item-tokens">
            <div v-for="({ asset, balance }, index) in row.poolTokens" :key="index" class="explore-table-cell">
              <formatted-amount
                :font-size-rate="FontSizeRate.SMALL"
                :value="balance"
                class="explore-table-item-token"
              ></formatted-amount>
              <token-logo
                size="small"
                class="explore-table-item-logo explore-table-item-logo--plain"
                :token="asset"
              ></token-logo>
            </div>
          </div>
        </template>
      </s-table-column>
      <!-- TVL -->
      <s-table-column key="tvl" min-width="104" header-align="right" align="right">
        <template #header>
          <sort-button name="tvl" :sort="sortState" @change-sort="changeSort">
            <span class="explore-table__primary">{{ TranslationConsts.TVL }}</span>
            <s-tooltip border-radius="mini" :content="t('tooltips.tvl')">
              <s-icon name="info-16" size="14px"></s-icon>
            </s-tooltip>
          </sort-button>
        </template>
        <template v-slot="{ row }">
          <formatted-amount
            v-if="row.tvlFormatted != null"
            is-fiat-value
            :font-weight-rate="FontWeightRate.MEDIUM"
            fiat-default-rounding
            :value="row.tvlFormatted.amount"
            class="explore-table-item-price explore-table-item-amount"
          >
            {{ row.tvlFormatted.suffix }}
          </formatted-amount>
          <market-unavailable v-else />
        </template>
      </s-table-column>
    </s-table>

    <history-pagination
      class="explore-table-pagination"
      v-bind="pagination"
      :loading="loadingState"
      @pagination-click="handlePaginationClick"
    ></history-pagination>
  </div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';

import { useExploreMarketData } from '@/composables/useExploreMarketData';
import { useExploreTable } from '@/composables/useExploreTable';
import { useTranslation } from '@/composables/useTranslation';
import { TranslationConsts } from '@/consts';
import {
  buildPoolTableItems,
  filterPoolTableItems,
  formatPoolTableItem,
  type PoolExploreTableItem,
} from '@/features/explore/lib/poolsTable';
import { fetchPoolsData } from '@/indexer/queries/pool/pools';
import { FontSizeRate, FontWeightRate } from '@/lib/soraneo-wallet/src/consts';
import { useAssetsStore } from '@/stores/assets';
import { usePoolStore } from '@/stores/pool';
import { useWalletStore } from '@/stores/wallet';

import type { AccountLiquidity } from '@/lib/substrate/sdk/poolXyk/types';
import WalletComponentTokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import WalletComponentFormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import WalletComponentHistoryPagination from '@/lib/soraneo-wallet/src/components/HistoryPagination.vue';
import PairTokenLogo from '@/components/shared/PairTokenLogo.vue';
import SortButton from '@/components/shared/Button/SortButton.vue';
import MarketUnavailable from '@/shared/ui/MarketUnavailable.vue';

defineOptions({
  name: 'ExplorePoolsPage',
  inheritAttrs: false,
});

const TokenLogo = WalletComponentTokenLogo;
const FormattedAmount = WalletComponentFormattedAmount;
const HistoryPagination = WalletComponentHistoryPagination;

const props = defineProps({
  parentLoading: { type: Boolean, default: false },
  exploreQuery: { type: String, default: '' },
  isAccountItemsOnly: { type: Boolean, default: false },
});

const { t } = useTranslation();
const assetsStore = useAssetsStore();
const poolStore = usePoolStore();
const walletStore = useWalletStore();
const { data: poolsData, loadingState } = useExploreMarketData(fetchPoolsData, [], () => props.parentLoading);

const getAsset = (address?: string) => assetsStore.assetDataByAddress(address);
const accountLiquidity = computed<readonly AccountLiquidity[]>(() => poolStore.accountLiquidity ?? []);
const items = computed<PoolExploreTableItem[]>(() =>
  buildPoolTableItems({
    pools: poolsData.value,
    accountLiquidity: accountLiquidity.value,
    getAsset,
  })
);

const prefilteredItems = computed(() =>
  props.isAccountItemsOnly ? items.value.filter((item) => item.accountPool) : items.value
);

const {
  tableItems: visibleRows,
  tableRef,
  rowNumber,
  sortState,
  isDefaultSort,
  changeSort,
  handleResetSort,
  pagination,
  handlePaginationClick,
} = useExploreTable<PoolExploreTableItem>({
  items: prefilteredItems,
  query: () => props.exploreQuery,
  filter: filterPoolTableItems,
  defaultProperty: 'tvl',
});

const tableItems = computed(() =>
  visibleRows.value.map((row, index) => formatPoolTableItem(row, rowNumber(row, index)))
);
const isLoggedIn = computed(() => walletStore.isLoggedIn);
</script>

<style lang="scss">
@include explore-table;
</style>
