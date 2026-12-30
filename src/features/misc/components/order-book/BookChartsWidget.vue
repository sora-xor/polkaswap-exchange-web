<template>
  <price-chart-widget
    v-bind="$attrs"
    :base-asset="baseAsset"
    :quote-asset="quoteAsset"
    :request-entity-id="orderBookId"
    :request-method="fetchOrderBookPriceData"
    :request-subscription="requestSubscription"
    :is-available="!!orderBookId"
    class="order-book-chart"
  ></price-chart-widget>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import PriceChartWidget from '@/components/shared/Widget/PriceChart.vue';
import { useOrderBook } from '@/composables/useOrderBook';
import { subscribeOnOrderBookUpdates } from '@/indexer/queries/orderBook/orderBook';
import { fetchOrderBookPriceData } from '@/indexer/queries/orderBook/price';

import { useOrderBookWidget } from './useOrderBookWidget';

import type { RequestSubscription } from '@/types/chart';

const { baseAsset, quoteAsset, dexId } = useOrderBook();
const orderBookId = computed(() => {
  if (!baseAsset.value || !quoteAsset.value || dexId.value == null) return null;
  return [dexId.value, baseAsset.value.address, quoteAsset.value.address].join('-');
});
useOrderBookWidget('book-charts', orderBookId);

const requestSubscription = computed<RequestSubscription | null>(() => {
  const id = orderBookId.value;
  return id ? (callback) => subscribeOnOrderBookUpdates(id, callback, console.error) : null;
});
</script>
