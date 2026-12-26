<template>
  <div>
    <div class="token-filter-options">
      <assets-filter />
      <span v-if="isDefaultSort" class="token-asset-order">{{ t('tokens.assetOrder') }}</span>
    </div>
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
      <s-table-column min-width="320" label="#" class-name="explore-table__identity">
        <template #header>
          <div class="explore-table-item-index">
            <s-tooltip :content="t('tokens.rowOrderHint')" placement="top" show-on-focus :disabled="isDefaultSort">
              <button
                type="button"
                class="explore-table-item-index--head"
                :class="{ active: isDefaultSort }"
                :aria-label="t('tokens.rowOrderHint')"
                :aria-pressed="isDefaultSort"
                @click="handleResetSort"
              >
                #
                <s-icon :name="isDefaultSort ? 'basic-check-mark-24' : 'info-16'" size="14px" aria-hidden="true" />
              </button>
            </s-tooltip>
          </div>
          <div class="explore-table-item-logo">
            <s-icon name="various-bone-24" size="14px" class="explore-table-item-logo--head"></s-icon>
          </div>
          <div class="explore-table-item-info explore-table-item-info--head">
            <span class="explore-table__primary">{{ t('nameText') }}</span>
            <span class="explore-table__secondary">({{ t('tokens.assetId') }})</span>
          </div>
        </template>
        <template v-slot="{ $index, index, row }">
          <span class="explore-table-item-index explore-table-item-index--body">
            {{
              (typeof ($index ?? index) === 'number' && Number.isFinite($index ?? index)
                ? ($index ?? index)
                : tableItems.indexOf(row)) +
              startIndex +
              1
            }}
          </span>
          <token-logo class="explore-table-item-logo" :token-symbol="row.symbol"></token-logo>
          <div class="explore-table-item-info explore-table-item-info--body">
            <div class="explore-table-item-name">{{ row.symbol }}</div>
            <div class="explore-table__secondary explore-table__token-name">{{ row.name }}</div>
            <div class="explore-table-item-address">
              <token-address
                class="explore-table-item-address__value"
                dir="ltr"
                :show-name="false"
                :name="row.name"
                :symbol="row.symbol"
                :address="row.address"
              ></token-address>
            </div>
          </div>
        </template>
      </s-table-column>
      <!-- A fixed column keeps 18-place quotes readable when the table fits the other columns proportionally. -->
      <s-table-column key="price" width="240" header-align="left" align="left">
        <template #header>
          <sort-button name="price" :sort="{ order, property }" @change-sort="changeSort">
            <span class="explore-table__primary">Price</span>
          </sort-button>
        </template>
        <template v-slot="{ row }">
          <formatted-amount
            v-if="row.priceFormatted != null"
            is-fiat-value
            fiat-default-rounding
            :font-weight-rate="FontWeightRate.MEDIUM"
            :value="row.priceFormatted"
            class="explore-table-item-price"
          ></formatted-amount>
          <market-unavailable v-else />
        </template>
      </s-table-column>

      <!-- 1D Price Change -->
      <s-table-column min-width="96" header-align="right" align="right" class-name="explore-table__change">
        <template #header>
          <sort-button name="priceChangeDay" :sort="{ order, property }" @change-sort="changeSort">
            <span class="explore-table__primary">1D %</span>
          </sort-button>
        </template>
        <template v-slot="{ row }">
          <price-change v-if="row.priceChangeDayFP != null" :value="row.priceChangeDayFP"></price-change>
          <market-unavailable v-else />
        </template>
      </s-table-column>
      <!-- 7D Price Change -->
      <s-table-column min-width="96" header-align="left" align="left" class-name="explore-table__change">
        <template #header>
          <sort-button name="priceChangeWeek" :sort="{ order, property }" @change-sort="changeSort">
            <span class="explore-table__primary">7D %</span>
          </sort-button>
        </template>
        <template v-slot="{ row }">
          <price-change v-if="row.priceChangeWeekFP != null" :value="row.priceChangeWeekFP"></price-change>
          <market-unavailable v-else />
        </template>
      </s-table-column>
      <!-- 1D Volume -->
      <s-table-column min-width="128" header-align="right" align="right">
        <template #header>
          <sort-button name="volumeDay" :sort="{ order, property }" @change-sort="changeSort">
            <span class="explore-table__primary">1D Vol.</span>
          </sort-button>
        </template>
        <template v-slot="{ row }">
          <formatted-amount
            is-fiat-value
            :font-weight-rate="FontWeightRate.MEDIUM"
            fiat-default-rounding
            :value="row.volumeDayFormatted.amount"
            class="explore-table-item-price explore-table-item-amount"
          >
            {{ row.volumeDayFormatted.suffix }}
          </formatted-amount>
        </template>
      </s-table-column>
      <!-- TVL -->
      <s-table-column min-width="120" header-align="right" align="right">
        <template #header>
          <sort-button name="tvl" :sort="{ order, property }" @change-sort="changeSort">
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
      <!-- Velocity -->
      <s-table-column min-width="128" header-align="right" align="right">
        <template #header>
          <sort-button name="velocity" :sort="{ order, property }" @change-sort="changeSort">
            <span class="explore-table__primary">VC.</span>
            <s-tooltip border-radius="mini">
              <s-icon name="info-16" size="14px"></s-icon>
              <template #content>
                <div>{{ t('tooltips.velocity') }}</div>
                <br />
                <span style="font-weight: 500">Velocity = Trading Volume USD / Market Cap USD</span>
              </template>
            </s-tooltip>
          </sort-button>
        </template>
        <template v-slot="{ row }">
          <formatted-amount
            v-if="row.velocityFormatted != null"
            :font-weight-rate="FontWeightRate.MEDIUM"
            :value="row.velocityFormatted"
            :integer-only="!row.velocityFormatted.includes(FPNumber.DELIMITERS_CONFIG.decimal)"
            class="explore-table-item-price explore-table-item-amount"
          ></formatted-amount>
          <market-unavailable v-else />
        </template>
      </s-table-column>
    </s-table>

    <history-pagination
      class="explore-table-pagination"
      :current-page="currentPage"
      :page-amount="pageAmount"
      :total="total"
      :last-page="lastPage"
      :loading="loadingState"
      @pagination-click="handlePaginationClick"
    ></history-pagination>
  </div>
</template>

<script setup lang="ts">
import MarketUnavailable from '@/shared/ui/MarketUnavailable.vue';
import { FPNumber } from '@/lib/substrate/sdk';
import { KnownAssets } from '@/lib/substrate/sdk/assets/consts';
import { SortDirection } from '@soramitsu-ui/ui/types';
import { computed, toRef, watch } from 'vue';

import { useExploreMarketData } from '@/composables/useExploreMarketData';
import { useExploreTable } from '@/composables/useExploreTable';
import { useLoading } from '@/composables/useLoading';
import { createCoalescedAsyncTask } from '@/utils/asyncTask';
import { useTranslation } from '@/composables/useTranslation';
import { FontWeightRate } from '@/lib/soraneo-wallet/src/consts';
import { getAssetsSubset } from '@/lib/soraneo-wallet/src/util';
import { fetchTokensData } from '@/indexer/queries/asset/assets';
import type { TokenData } from '@/indexer/queries/asset/assets';
import { useAssetsStore } from '@/stores/assets';
import { useSettingsStore } from '@/stores/settings';
import type { AmountWithSuffix } from '@/types/formats';
import { formatAmountWithSuffix, sortAssets } from '@/utils';

import type { Asset } from '@/lib/substrate/sdk/assets/types';
import type { FilterOptions } from '@/lib/soraneo-wallet/src/types/common';
import WalletComponentAssetsFilter from '@/lib/soraneo-wallet/src/components/shared/AssetsFilter.vue';
import WalletComponentTokenAddress from '@/lib/soraneo-wallet/src/components/TokenAddress.vue';
import WalletComponentTokenLogo from '@/lib/soraneo-wallet/src/components/TokenLogo.vue';
import WalletComponentFormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import WalletComponentHistoryPagination from '@/lib/soraneo-wallet/src/components/HistoryPagination.vue';
import PriceChange from '@/components/shared/PriceChange.vue';
import SortButton from '@/components/shared/Button/SortButton.vue';

type TableItem = {
  price: number | null;
  priceFormatted: string | null;
  priceChangeDay?: number;
  priceChangeDayFP?: FPNumber;
  priceChangeWeek?: number;
  priceChangeWeekFP?: FPNumber;
  volumeDay?: number;
  volumeDayFormatted?: AmountWithSuffix;
  tvl?: number;
  tvlFormatted?: AmountWithSuffix;
  // mcap: number;
  // mcapFormatted: AmountWithSuffix;
  velocity?: number;
  velocityFormatted?: string;
} & Asset;

const props = withDefaults(
  defineProps<{
    exploreQuery?: string;
    isAccountItemsOnly?: boolean;
    parentLoading?: boolean;
  }>(),
  {
    exploreQuery: '',
    isAccountItemsOnly: false,
    parentLoading: false,
  }
);

defineOptions({
  name: 'ExploreTokensPage',
  components: {
    AssetsFilter: WalletComponentAssetsFilter,
    PriceChange,
    SortButton,
    TokenAddress: WalletComponentTokenAddress,
    TokenLogo: WalletComponentTokenLogo,
    FormattedAmount: WalletComponentFormattedAmount,
    HistoryPagination: WalletComponentHistoryPagination,
  },
});

const { t, TranslationConsts } = useTranslation();
const parentLoading = toRef(props, 'parentLoading');
const { loading, withLoading, withParentLoading } = useLoading({ parentLoading });
const assetsStore = useAssetsStore();
const settingsStore = useSettingsStore();

const loadingState = computed(() => parentLoading.value || loading.value);
const indexerEndpoint = computed(() => {
  const type = settingsStore.indexerType;

  return type ? (settingsStore.indexers?.[type]?.endpoint ?? '') : '';
});
const velocityFormatter = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});

const formatVelocity = (value: FPNumber): string => velocityFormatter.format(Number(value.toFixed(2)));

const getAsset = (addr?: string) => assetsStore.assetDataByAddress(addr) as Nullable<Asset>;
const whitelistAssets = computed(() => assetsStore.whitelistAssets as Array<Asset>);
const allowedAssets = computed<Array<Asset>>(() =>
  whitelistAssets.value.length ? whitelistAssets.value : [...KnownAssets]
);
const whitelistSignature = computed(() => whitelistAssets.value.map((asset) => asset.address).join(';'));
const { data: tokensData, load } = useExploreMarketData<Record<string, TokenData>>(
  indexerEndpoint,
  whitelistSignature,
  {},
  () => fetchTokensData(allowedAssets.value)
);
const currentAssetsFilter = computed(() => settingsStore.assetsFilter as FilterOptions);

const items = computed<TableItem[]>(() => {
  return Object.entries(tokensData.value).reduce<TableItem[]>((buffer, [address, tokenData]) => {
    const asset = getAsset(address);
    if (!asset) return buffer;

    buffer.push({
      ...asset,
      price: tokenData.priceUSD?.toNumber(FPNumber.DEFAULT_PRECISION) ?? null,
      priceFormatted: tokenData.priceUSD?.toLocaleString(FPNumber.DEFAULT_PRECISION) ?? null,
      priceChangeDay: tokenData.priceUSD ? tokenData.priceChangeDay.toNumber() : undefined,
      priceChangeDayFP: tokenData.priceUSD ? tokenData.priceChangeDay : undefined,
      priceChangeWeek: tokenData.priceUSD ? tokenData.priceChangeWeek.toNumber() : undefined,
      priceChangeWeekFP: tokenData.priceUSD ? tokenData.priceChangeWeek : undefined,
      volumeDay: tokenData.volumeDayUSD.toNumber(),
      volumeDayFormatted: formatAmountWithSuffix(tokenData.volumeDayUSD),
      tvl: tokenData.tvlUSD?.toNumber(tokenData.tvlUSD.precision),
      tvlFormatted: tokenData.tvlUSD ? formatAmountWithSuffix(tokenData.tvlUSD) : undefined,
      velocity: tokenData.priceUSD ? tokenData.velocity.toNumber() : undefined,
      velocityFormatted: tokenData.priceUSD ? formatVelocity(tokenData.velocity) : undefined,
    });

    return buffer;
  }, []);
});

/** Selecting # clears the metric sort and reveals this native-first asset order. */
const prefilteredItems = computed<TableItem[]>(() => {
  return getAssetsSubset(
    [...items.value].sort((a, b) => sortAssets(a, b)),
    currentAssetsFilter.value
  );
});

const filterItems = (items: readonly TableItem[], search: string): readonly TableItem[] => {
  return items.filter((item) =>
    [item.symbol, item.name, item.address].some((value) => value?.toLowerCase?.().includes(search))
  );
};

const {
  order,
  property,
  currentPage,
  pageAmount,
  total,
  lastPage,
  startIndex,
  tableItems,
  tableRef,
  isDefaultSort,
  changeSort,
  handleResetSort,
  handlePaginationClick,
} = useExploreTable<TableItem>({
  items: prefilteredItems,
  query: () => props.exploreQuery,
  filter: filterItems,
  defaultOrder: SortDirection.DESC,
  defaultProperty: 'tvl',
});

watch(currentAssetsFilter, () => {
  currentPage.value = 1;
});

const updateExploreData = createCoalescedAsyncTask(async () => {
  await withLoading(() => withParentLoading(load));
});

watch(
  () => whitelistSignature.value,
  () => {
    void updateExploreData();
  },
  { immediate: true }
);

watch(indexerEndpoint, (endpoint, previousEndpoint) => {
  if (!endpoint || endpoint === previousEndpoint) return;

  void updateExploreData();
});
</script>

<style lang="scss">
@include explore-table;
</style>

<style lang="scss" scoped>
// Keep the header and rows anchored to the same edge, even when the table is RTL.
:deep(.explore-table__identity .s-table__header-cell),
:deep(.explore-table__identity .s-table-cell-default__content) {
  display: flex;
  align-items: center;
  text-align: start;
}

.explore-table-item-index,
.explore-table-item-logo {
  flex-shrink: 0;
}

.explore-table-item-logo {
  display: grid;
  place-items: center;
}

.explore-table-item-info--body {
  flex: 1;
  min-width: 0;
}

.explore-table :deep(.explore-table__change .s-table__header-cell),
.explore-table :deep(.explore-table__change .s-table-cell-default) {
  padding-inline: $inner-spacing-tiny;
}

.explore-table :deep(.price-change) {
  font-size: var(--s-font-size-small);
}

.explore-table__token-name,
.explore-table-item-price {
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: normal;
}

.token-filter-options {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $inner-spacing-mini $inner-spacing-small;
  margin-bottom: $inner-spacing-mini;
}

.token-asset-order {
  color: var(--s-color-base-content-secondary);
  font-size: var(--s-font-size-mini);
}

.explore-table-item-index--head {
  display: inline-flex;
  align-items: center;
  gap: $inner-spacing-tiny;
  width: 100%;
  min-height: 32px;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;

  &:not(.active) {
    color: inherit;
  }
}
</style>
