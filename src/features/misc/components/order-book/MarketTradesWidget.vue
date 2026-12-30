<template>
  <base-widget
    v-bind="$attrs"
    extensive
    class="market-trades"
    :title="t('orderBook.marketTrades')"
    :tooltip="t('orderBook.tooltip.marketWidget')"
  >
    <s-table class="market-trades-table" :data="completedOrders">
      <s-table-column>
        <template #header>
          <span class="market-trades__header">{{ t('priceText') }}</span>
        </template>
        <template #default="scope">
          <span class="order-info price" :class="{ buy: scope?.row?.isBuy }">
            {{ scope?.row?.price }}
          </span>
        </template>
      </s-table-column>
      <s-table-column>
        <template #header>
          <span class="market-trades__header">{{ t('orderBook.time') }}</span>
        </template>
        <template #default="scope">
          <span class="order-info time">{{ scope?.row?.time }}</span>
        </template>
      </s-table-column>
      <s-table-column header-align="right" align="right">
        <template #header>
          <span class="market-trades__header">{{ t('orderBook.amount') }}</span>
        </template>
        <template #default="scope">
          <span class="order-info">{{ scope?.row?.amount }}</span>
        </template>
      </s-table-column>
    </s-table>
  </base-widget>
</template>

<script setup lang="ts">
import dayjs from 'dayjs/esm';
import { computed } from 'vue';

import BaseWidget from '@/components/shared/Widget/Base.vue';
import { orderBookPrecision } from '@/composables/useOrderBook.utils';
import { useTranslation } from '@/composables/useTranslation';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';

import { useOrderBookWidget } from './useOrderBookWidget';

const { t } = useTranslation();
const book = useOrderBookWidget('market-trades');
const completedOrders = computed(() => {
  const pricePrecision = orderBookPrecision(book.currentOrderBook?.tickSize);
  const amountPrecision = orderBookPrecision(book.currentOrderBook?.stepLotSize);
  return book.deals.map(({ timestamp, amount, price, side }) => ({
    time: dayjs(timestamp ?? Date.now()).format('M/DD HH:mm:ss'),
    amount: `${amount.toLocaleString(amountPrecision)} ${book.baseAsset?.symbol ?? ''}`,
    price: `${price.toLocaleString(pricePrecision)} ${book.quoteAsset?.symbol ?? ''}`,
    isBuy: side === PriceVariant.Buy,
  }));
});

defineExpose({ completedOrders });
</script>

<style lang="scss">
.market-trades {
  min-height: 272px;

  .order-info {
    &.time {
      font-size: var(--s-font-size-extra-small);
      color: var(--s-color-base-content-secondary);
    }
    &.price {
      color: var(--s-color-status-error);
      &.buy {
        color: var(--s-color-status-success);
      }
    }
  }

  &__header {
    opacity: 0.3;
    color: var(--s-color-base-content-primary);
    font-size: var(--s-font-size-small);
    font-style: normal;
    font-weight: 550;
    line-height: 150%;
    letter-spacing: -0.26px;
    text-transform: uppercase;
  }
}

.market-trades-table {
  .el-table__body-wrapper {
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  &.el-table {
    background: transparent;

    tr,
    th {
      background: transparent;
    }

    .el-table__body-wrapper {
      min-height: 272px;
    }
  }
}
</style>
