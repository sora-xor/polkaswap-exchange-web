<template>
  <order-table :orders="filtered" :parent-loading="orders === null" />
</template>

<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';

import { useOrderBookUserOrders } from '@/composables/useOrderBookUserOrders';
import { fetchOrderBookAccountOrders } from '@/indexer/queries/orderBook/orders';
import { useWalletStore } from '@/stores/wallet';
import { Filter, OrderStatus, type OrderData } from '@/types/orderBook';

import OrderTable from './OrderTable.vue';

const props = defineProps<{ filter?: Filter }>();
const wallet = useWalletStore();
const { currentOrderBook } = useOrderBookUserOrders();
const orders = shallowRef<OrderData[] | null>([]);
const filtered = computed(() => {
  const rows = orders.value ?? [];
  return props.filter === Filter.executed ? rows.filter(({ status }) => status === OrderStatus.Filled) : rows;
});

// A late history read must never populate a different account or market.
watch(
  [() => wallet.address, () => wallet.soraNetwork, () => currentOrderBook.value?.orderBookId],
  async ([account, , book], _, onCleanup) => {
    if (!account) {
      orders.value = [];
      return;
    }
    let active = true;
    onCleanup(() => {
      active = false;
    });
    orders.value = null;
    try {
      const result = await fetchOrderBookAccountOrders(account, book);
      if (active) orders.value = result ?? [];
    } catch {
      if (active) orders.value = [];
    }
  },
  { immediate: true }
);
</script>
