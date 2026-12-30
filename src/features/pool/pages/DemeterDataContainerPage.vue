<template>
  <router-view v-bind="{ parentLoading: subscriptionsDataLoading, ...$attrs }" />
</template>

<script lang="ts" setup>
import { useSubscriptions } from '@/composables/useSubscriptions';
import { useDemeterFarmingStore } from '@/stores/demeterFarming';
import { useStakingStore } from '@/stores/staking';

defineOptions({
  name: 'DemeterDataContainerPage',
  inheritAttrs: false,
});

const demeterFarmingStore = useDemeterFarmingStore();
const stakingStore = useStakingStore();

const { subscriptionsDataLoading } = useSubscriptions({
  startSubscriptions: [
    () => demeterFarmingStore.subscribeOnPools(),
    () => demeterFarmingStore.subscribeOnTokens(),
    () => demeterFarmingStore.subscribeOnAccountPools(),
    () => stakingStore.getValidatorsInfo(),
    () => stakingStore.getStakingInfo(),
  ],
  resetSubscriptions: [() => demeterFarmingStore.unsubscribeUpdates()],
});
</script>
