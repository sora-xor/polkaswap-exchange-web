<template>
  <div class="s-flex-column order-table__main">
    <span class="h4 order-table__empty" v-if="empty">{{ t('orderBook.orderTable.noOrders') }}</span>
    <s-table
      v-show="!empty"
      v-loading="parentLoading"
      class="order-table"
      ref="table"
      :row-key="selectable ? 'id' : undefined"
      :empty-text="t('orderBook.orderTable.noOrders')"
      :data="tableItems"
      :highlight-current-row="false"
      @cell-click="toggleRow"
      @selection-change="selectPage"
    >
      <s-table-column v-if="selectable" type="selection"></s-table-column>
      <s-table-column width="88" :label="t('orderBook.orderTable.time')">
        <template v-slot="{ row }">
          <div class="order-table__date">
            <div>{{ row.created.date }}</div>
            <div>{{ row.created.time }}</div>
          </div>
        </template>
      </s-table-column>
      <s-table-column width="126" :label="t('orderBook.orderTable.pair')">
        <template v-slot="{ row }">
          <span class="order-table__pair">{{ row.pair }}</span>
        </template>
      </s-table-column>
      <s-table-column width="62" :label="t('orderBook.orderTable.side')">
        <template v-slot="{ row }">
          <span class="order-table__side" :class="{ buy: row.order.side === PriceVariant.Buy }">{{
            row.order.side
          }}</span>
        </template>
      </s-table-column>
      <s-table-column width="126" :label="t('priceText')">
        <template v-slot="{ row }">
          <div class="order-table__price">
            <span class="price">{{ row.price }}</span>
            <span>{{ row.quoteAssetSymbol }}</span>
          </div>
        </template>
      </s-table-column>
      <s-table-column width="180" :label="t('orderBook.amount')">
        <template v-slot="{ row }">
          <div class="order-table__amount">
            <span class="amount">{{ row.amount }}/{{ row.originalAmount }}</span>
            <span>{{ row.baseAssetSymbol }}</span>
          </div>
        </template>
      </s-table-column>
      <s-table-column width="84" :label="'% ' + t('orderBook.orderTable.filled')">
        <template v-slot="{ row }">{{ row.filled }}</template>
      </s-table-column>
      <s-table-column width="94" :label="t('orderBook.orderTable.lifetime')">
        <template v-slot="{ row }">
          <div class="order-table__date">
            <div>{{ row.expires }}</div>
          </div>
        </template>
      </s-table-column>
      <s-table-column width="93" v-if="!isOpenOrders" :label="t('orderBook.tradingPair.status')">
        <template v-slot="{ row }">
          <span class="order-table__status">{{ row.status }}</span>
        </template>
      </s-table-column>
      <s-table-column :label="t('orderBook.total')">
        <template v-slot="{ row }">
          <market-unavailable v-if="row.total == null" />
          <span v-else class="order-table__total">${{ row.total }}</span>
        </template>
      </s-table-column>
    </s-table>
    <div class="order-table__pagination">
      <history-pagination
        v-if="total"
        :current-page="currentPage"
        :page-amount="pageAmount"
        :total="total"
        :last-page="lastPage"
        :loading="parentLoading"
        @pagination-click="handlePaginationClick"
      ></history-pagination>
    </div>
  </div>
</template>

<script setup lang="ts">
import dayjs from 'dayjs/esm';
import { computed, ref, watch } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useTablePagination } from '@/composables/useTablePagination';
import { useTranslation } from '@/composables/useTranslation';
import HistoryPagination from '@/lib/soraneo-wallet/src/components/HistoryPagination.vue';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';
import MarketUnavailable from '@/shared/ui/MarketUnavailable.vue';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import { OrderStatus } from '@/types/orderBook';

import type { LimitOrder } from '@/lib/substrate/sdk/orderBook/types';

const props = defineProps<{
  orders: readonly (LimitOrder & { status?: string })[];
  selected?: readonly LimitOrder[];
  selectable?: boolean;
  isOpenOrders?: boolean;
  parentLoading?: boolean;
}>();
const emit = defineEmits<{
  'selection-change': [orders: LimitOrder[]];
  'page-updated': [ids: number[]];
}>();

const { t } = useTranslation();
const wallet = useWalletStore();
const settings = useSettingsStore();
const { getFPNumberFiatAmountByFPNumber } = useFormattedAmount();
const total = computed(() => props.orders.length);
const empty = computed(() => !props.parentLoading && !total.value);
const { currentPage, pageAmount, lastPage, startIndex, handlePaginationClick } = useTablePagination(total, 10);
const pageOrders = computed(() => props.orders.slice(startIndex.value, startIndex.value + pageAmount.value));

/** Aligned orders are closed by the exchange and share the cancellation label. */
function statusText(status?: string) {
  switch (status) {
    case OrderStatus.Aligned:
    case OrderStatus.Canceled:
      return t('orderBook.orderStatus.canceled');
    case OrderStatus.Expired:
      return t('orderBook.orderStatus.expired');
    case OrderStatus.Filled:
      return t('orderBook.orderStatus.filled');
    default:
      return t('orderBook.orderStatus.active');
  }
}

/** Format only the visible page. Selection always uses the original order, including its unfilled amount. */
const tableItems = computed(() =>
  pageOrders.value.map((order) => {
    const {
      originalAmount,
      amount,
      price,
      id,
      orderBookId: { base, quote },
    } = order;
    const baseAssetSymbol = wallet.assetsDataTable[base]?.symbol;
    const quoteAsset = wallet.assetsDataTable[quote];
    const quoteAssetSymbol = quoteAsset?.symbol;
    const created = dayjs(order.time);
    const executed = originalAmount.sub(amount);
    // Indivisible lots have zero decimals. Their fill ratio and quote value can still be fractional.
    const fraction = originalAmount.isGtZero() ? new FPNumber(executed.value).div(originalAmount) : FPNumber.ZERO;
    const fiat = getFPNumberFiatAmountByFPNumber(new FPNumber(originalAmount.value).mul(price), quoteAsset ?? null);

    return {
      id,
      order,
      originalAmount: originalAmount.toLocaleString(originalAmount.precision),
      amount: executed.toLocaleString(executed.precision),
      filled:
        settings.percentFormat?.format(fraction.toNumber(4)) ?? `${fraction.mul(FPNumber.HUNDRED).toLocaleString(2)}%`,
      baseAssetSymbol,
      quoteAssetSymbol,
      pair: `${baseAssetSymbol ?? base}-${quoteAssetSymbol ?? quote}`,
      price: price.toLocaleString(price.precision),
      total: fiat?.toLocaleString(2),
      status: statusText(order.status),
      created: { date: created.format('M/DD'), time: created.format('HH:mm:ss') },
      expires: dayjs.duration(order.lifespan).format('D[D]'),
    };
  })
);

type Row = (typeof tableItems.value)[number];
const table = ref<{ toggleRowSelection(row: Row, selected: boolean): void }>();
const selectedIds = computed(() => new Set(props.selected?.map(({ id }) => id)));

// STable stores row objects, so restore the checked state after it receives a new page or live snapshot.
watch(
  [table, tableItems, selectedIds, () => props.selectable],
  () => {
    if (!props.selectable) return;
    for (const row of tableItems.value) table.value?.toggleRowSelection(row, selectedIds.value.has(row.id));
  },
  { flush: 'post' }
);

/** A cell click changes one order independently of the checkbox's bulk selection event. */
function toggleRow({ id, order }: Row) {
  if (!props.selectable || !props.selected) return;
  emit(
    'selection-change',
    selectedIds.value.has(id) ? props.selected.filter((item) => item.id !== id) : [...props.selected, order]
  );
}

/** A checkbox change replaces the current page's selection, retaining orders on other pages. */
function selectPage(rows: Row[]) {
  if (!props.selectable || !props.selected) return;
  const visible = new Set(pageOrders.value.map(({ id }) => id));
  const retained = props.selected.filter(({ id }) => !visible.has(id));
  emit('selection-change', [...retained, ...rows.map(({ order }) => order)]);
}

// A fill updates amounts but must not restart the subscription that delivered it.
watch(
  pageOrders,
  (orders, previous) => {
    if (!props.isOpenOrders) return;
    if (previous?.length === orders.length && orders.every(({ id }, index) => previous[index].id === id)) return;
    emit(
      'page-updated',
      orders.map(({ id }) => id)
    );
  },
  { immediate: true }
);
</script>

<style lang="scss">
.order-table {
  font-size: var(--s-font-size-mini);
  background-color: var(--s-color-utility-surface);

  &__main {
    flex: 1;
    align-items: center;
    justify-content: center;
  }

  .order-table {
    &__date {
      color: var(--s-color-base-content-secondary);
      font-size: 12.5px;
    }

    &__pair {
      font-weight: 500;
    }

    &__side {
      text-transform: uppercase;
      font-weight: 500;
      color: var(--s-color-status-error);
      &.buy {
        color: var(--s-color-status-success);
      }
    }

    &__price .price,
    &__amount .amount {
      font-weight: 550;
      margin-right: 2px;
    }

    &__status {
      text-transform: uppercase;
      font-size: var(--s-font-size-extra-mini);
    }

    &__total {
      color: var(--s-color-fiat-value);
      font-family: var(--s-font-family-default);
      line-height: var(--s-line-height-medium);
      letter-spacing: var(--s-letter-spacing-small);
      font-weight: 400;
    }
  }

  &__pagination {
    padding: 0 $basic-spacing $basic-spacing;
    width: 100%;
  }
}

[design-system-theme='dark'] {
  .el-table__header-wrapper {
    background-color: var(--s-color-utility-surface);
    th {
      background-color: var(--s-color-utility-surface);
    }
  }
}
</style>
