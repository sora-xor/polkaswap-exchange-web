<template>
  <div class="order-book-popover">
    <div class="order-book-popover__title">
      <span>{{ t('orderBook.tradingPair.choosePair') }}</span>
      <s-tooltip border-radius="mini" :content="t('orderBook.tooltip.pairsList')" placement="top" tabindex="-1">
        <s-icon name="info-16" size="14px"></s-icon>
      </s-tooltip>
    </div>
    <s-table
      class="orderbook-whitelist-table"
      :data="tableItems"
      :adapt-breakpoint="0"
      :highlight-current-row="false"
      @row-click="chooseBook"
    >
      <s-table-column width="184" :label="t('orderBook.tokenPair')">
        <template #default="{ row }">
          <pair-token-logo :first-token="row.baseAsset" :second-token="row.targetAsset" size="small"></pair-token-logo>
          <span class="book-pair">{{ row.pair }}</span>
        </template>
      </s-table-column>
      <s-table-column width="130" :label="t('priceText')">
        <template #default="{ row }">
          <formatted-amount v-if="row.price != null" :value="row.price" fiat-sign=""></formatted-amount>
          <market-unavailable v-else />
        </template>
      </s-table-column>
      <s-table-column width="110" :label="t('orderBook.tradingPair.volume')">
        <template #default="{ row }">
          <formatted-amount :value="row.volume.toLocaleString()" is-fiat-value></formatted-amount>
        </template>
      </s-table-column>
      <s-table-column width="100" label="1D %">
        <template #default="{ row }">
          <price-change v-if="row.priceChange != null" :value="row.priceChange"></price-change>
          <market-unavailable v-else />
        </template>
      </s-table-column>
      <s-table-column width="176" :label="t('orderBook.tradingPair.status')">
        <template #default="{ row }">
          <span :class="row.color">{{ row.label }}</span>
          <s-tooltip border-radius="mini" :content="row.tooltip" placement="top" tabindex="-1" class="status-tooltip">
            <button class="status-tooltip__trigger" type="button" @click.stop>
              <s-icon name="info-16" size="14px"></s-icon>
            </button>
          </s-tooltip>
        </template>
      </s-table-column>
    </s-table>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import PairTokenLogo from '@/components/shared/PairTokenLogo.vue';
import PriceChange from '@/components/shared/PriceChange.vue';
import { orderBookPrecision } from '@/composables/useOrderBook.utils';
import { useTranslation } from '@/composables/useTranslation';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import { OrderBookStatus, type OrderBookId } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';
import MarketUnavailable from '@/shared/ui/MarketUnavailable.vue';
import { useAssetsStore } from '@/stores/assets';
import { useOrderBookStore } from '@/stores/orderBook';

const emit = defineEmits<{ close: [] }>();
const { t } = useTranslation();
const route = useRoute();
const router = useRouter();
const assets = useAssetsStore();
const book = useOrderBookStore();

const statuses = {
  [OrderBookStatus.Trade]: { key: 'active', color: 'status-live' },
  [OrderBookStatus.PlaceAndCancel]: { key: 'placeable', color: 'status-live' },
  [OrderBookStatus.OnlyCancel]: { key: 'cancelable', color: 'status-stop' },
  [OrderBookStatus.Stop]: { key: 'inactive', color: 'status-stop' },
};

/** Keep the existing descending status and DEX order, comparing volumes before display rounding. */
const tableItems = computed(() =>
  Object.entries(book.orderBooks)
    .filter(([key]) => key)
    .map(([key, { orderBookId: id, status, tickSize }]) => {
      const stats = book.orderBooksStats[key];
      const baseAsset = assets.assetDataByAddress(id.base);
      const targetAsset = assets.assetDataByAddress(id.quote);
      const price = stats?.price?.toLocaleString(orderBookPrecision(tickSize)) ?? null;
      const display = statuses[status];

      return {
        id,
        baseAsset,
        targetAsset,
        status,
        pair: `${baseAsset?.symbol ?? id.base}-${targetAsset?.symbol ?? id.quote}`,
        price,
        priceChange: price === null ? null : stats.priceChange,
        volume: stats?.volume ?? FPNumber.ZERO,
        label: t(display ? `orderBook.bookStatus.${display.key}` : 'unknownErrorText'),
        tooltip: t(display ? `orderBook.tooltip.bookStatus.${display.key}` : 'unknownErrorText'),
        color: display?.color,
      };
    })
    .sort((a, b) => {
      if (a.status !== b.status) return a.status > b.status ? -1 : 1;
      return b.id.dexId - a.id.dexId || b.volume.value.comparedTo(a.volume.value) || 0;
    })
);

/** Select the same market in the store and route before closing the picker. */
function chooseBook({ id }: { id: OrderBookId }) {
  book.setCurrentOrderBook(id);
  void router.replace({ name: route.name || 'OrderBook', params: { first: id.base, second: id.quote } });
  emit('close');
}
</script>

<style lang="scss">
.order-book-popover {
  $row-height: 56px;

  width: 700px;
  max-width: 100%;

  @include tablet(true) {
    width: 624px;
  }

  @include mobile(true) {
    width: 370px;
  }

  &__title {
    display: flex;
    align-items: center;
    gap: $inner-spacing-mini;
    padding: $inner-spacing-mini $basic-spacing $inner-spacing-medium;
    font-weight: 500;
    font-size: 17px;
    line-height: 24px;
  }

  // Fit the 48px header and seven rows when space permits. Only the table scrolls.
  .orderbook-whitelist-table {
    max-height: min(48px + 7 * $row-height, 70dvh);
    overflow: auto;
    overscroll-behavior: contain;
  }

  .s-table__header-wrapper {
    position: sticky;
    top: 0;
    z-index: 1;
  }

  .s-table__th {
    background-color: var(--s-color-base-border-secondary);
    color: var(--s-color-base-content-secondary);
  }

  .s-table__td {
    height: $row-height;
    padding-block: $inner-spacing-mini;
  }

  .s-table-cell-default__content {
    display: flex;
    align-items: center;
  }

  .book-pair {
    font-weight: 500;
    word-break: normal;
  }

  .status-tooltip {
    display: flex;
    margin-inline-start: $inner-spacing-mini;

    &__trigger {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      cursor: pointer;

      @include focus-outline;
    }
  }

  .status-live {
    color: var(--status-day-success, #34ad87);
    text-transform: uppercase;
    font-weight: 600;
  }

  .status-stop {
    color: var(--status-day-error, #f754a3);
    text-transform: uppercase;
    font-weight: 600;
  }
}
</style>
