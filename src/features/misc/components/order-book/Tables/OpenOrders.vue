<template>
  <order-table
    is-open-orders
    :orders="orders"
    :selectable="!isBookStopped"
    :selected="ordersToBeCancelled"
    :parent-loading="parentLoading || loading"
    @selection-change="setOrdersToBeCancelled"
    @page-updated="subscribePage"
  />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue';

import { useLoading } from '@/composables/useLoading';
import { useOrderBookUserOrders } from '@/composables/useOrderBookUserOrders';

import OrderTable from './OrderTable.vue';

defineProps<{ parentLoading?: boolean }>();

const { loading, withLoading } = useLoading();
const {
  userLimitOrders,
  isBookStopped,
  ordersToBeCancelled,
  subscribeOnLimitOrders,
  resetPagedUserLimitOrdersSubscription,
  setOrdersToBeCancelled,
} = useOrderBookUserOrders();

const orders = computed(() => userLimitOrders.value.toSorted((a, b) => b.time - a.time));

/** The store replaces the previous subscription when starting a new page. */
function subscribePage(ids: number[]) {
  if (!ids.length) return resetPagedUserLimitOrdersSubscription();
  return withLoading(() => subscribeOnLimitOrders(ids));
}

// An order may close on any page, even when the number of open orders stays the same.
watch(userLimitOrders, (current) => {
  if (!ordersToBeCancelled.value.length) return;
  const byId = new Map(current.map((order) => [order.id, order]));
  const remaining = ordersToBeCancelled.value.flatMap(({ id }) => byId.get(id) ?? []);
  setOrdersToBeCancelled(remaining);
});

onBeforeUnmount(() => {
  setOrdersToBeCancelled([]);
  resetPagedUserLimitOrdersSubscription();
});
</script>
