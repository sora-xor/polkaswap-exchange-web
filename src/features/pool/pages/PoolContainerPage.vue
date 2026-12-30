<template>
  <router-view v-bind="{ parentLoading: subscriptionsDataLoading, ...$attrs }" />
</template>

<script lang="ts" setup>
import { useSubscriptions } from '@/composables/useSubscriptions';
import { usePoolStore } from '@/stores/pool';

defineOptions({
  name: 'PoolContainerPage',
  inheritAttrs: false,
});

const poolStore = usePoolStore();

const { subscriptionsDataLoading } = useSubscriptions({
  startSubscriptions: [
    () => poolStore.subscribeOnAccountLiquidityList(),
    () => poolStore.subscribeOnAccountLiquidityUpdates(),
    () => poolStore.subscribeOnAccountLockedLiquidity(),
    () => poolStore.subscribeOnPoolsApy(),
  ],
  resetSubscriptions: [() => poolStore.unsubscribeAccountLiquidityListAndUpdates()],
});
</script>
