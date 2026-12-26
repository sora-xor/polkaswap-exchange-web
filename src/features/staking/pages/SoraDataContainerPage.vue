<template>
  <div>
    <router-view class="sora-staking-container" v-bind="routerViewBindings" @refresh-staking="updateSubscriptions" />
    <ValidatorsFilterDialog
      v-model:visible="showFilterDialog"
      :parent-loading="dialogParentLoading"
      :filter="validatorsFilter"
      @save="handleChangeFilter"
    ></ValidatorsFilterDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, useAttrs, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useSubscriptions } from '@/composables/useSubscriptions';

import type { AsyncFnWithoutArgs } from '@/types/common';
import { SoraStakingPageNames } from '@/modules/staking/sora/consts';
import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';
import ValidatorsFilterDialog from '@/modules/staking/sora/components/ValidatorsFilterDialog.vue';
import type { ValidatorsFilter } from '@/modules/staking/sora/types';

defineOptions({
  name: 'SoraDataContainerPage',
  inheritAttrs: false,
});

const props = defineProps<{
  parentLoading?: boolean;
}>();

const attrs = useAttrs();
const router = useRouter();
const route = useRoute();

const {
  validatorsFilter,
  showValidatorsFilterDialog,
  setValidatorsFilter,
  setShowValidatorsFilterDialog,
  newStakeValidatorsMode,
  currentEra,
  getStakingInfo,
  getValidatorsInfo,
  getMinNominatorBond,
  getUnbondPeriod,
  getMaxNominations,
  getHistoryDepth,
  getPendingRewards,
  subscribeOnActiveEra,
  subscribeOnCurrentEra,
  subscribeOnController,
  subscribeOnPayee,
  subscribeOnNominations,
  subscribeOnAccountLedger,
  subscribeOnCurrentEraTotalStake,
  resetActiveEraUpdates,
  resetCurrentEraUpdates,
  resetCurrentEraTotalStakeUpdates,
  resetAccountData,
} = useSoraStaking();

const parentLoadingFlag = computed(() => Boolean(props.parentLoading));
let subscriptionGeneration = 0;

/** Prevents delayed initial reads from recreating streams after account reset or navigation. */
const startStakingSubscriptions: AsyncFnWithoutArgs = async () => {
  const generation = ++subscriptionGeneration;
  // The list and Explore also read this store. Never reuse their snapshot during a retry.
  resetAccountData();
  // Independent requests may fail separately. An absent record must stay unavailable.
  await Promise.allSettled([
    getStakingInfo(),
    getValidatorsInfo(),
    getMinNominatorBond(),
    getUnbondPeriod(),
    getMaxNominations(),
    getHistoryDepth(),
    getPendingRewards(),
    subscribeOnActiveEra(),
    subscribeOnCurrentEra(),
    subscribeOnController(),
    subscribeOnPayee(),
    subscribeOnNominations(),
    subscribeOnAccountLedger(),
  ]);
  if (generation !== subscriptionGeneration || currentEra.value == null) return;
  await subscribeOnCurrentEraTotalStake().catch(() => undefined);
};

const resetStakingSubscriptions = async () => {
  subscriptionGeneration += 1;
  resetActiveEraUpdates();
  resetCurrentEraUpdates();
  resetCurrentEraTotalStakeUpdates();
  resetAccountData();
};

const { loading, subscriptionsDataLoading, updateSubscriptions } = useSubscriptions({
  parentLoading: parentLoadingFlag,
  startSubscriptions: [startStakingSubscriptions],
  resetSubscriptions: [resetStakingSubscriptions],
  autoStart: false,
});

const showFilterDialog = computed({
  get: () => showValidatorsFilterDialog.value,
  set: (value: boolean) => setShowValidatorsFilterDialog(value),
});

const dialogParentLoading = computed(() => parentLoadingFlag.value || loading.value);

const routerViewBindings = computed(() => ({
  ...attrs,
  parentLoading: subscriptionsDataLoading.value,
}));

const handleChangeFilter = (filter: ValidatorsFilter): void => {
  setShowValidatorsFilterDialog(false);
  setValidatorsFilter(filter);
};

watch(
  () => currentEra.value,
  (era, previous) => {
    if (loading.value || era === previous || era == null) return;
    void subscribeOnCurrentEraTotalStake().catch(() => undefined);
  }
);

onMounted(async () => {
  if (!newStakeValidatorsMode.value && route.name !== SoraStakingPageNames.Overview) {
    router.push({ name: SoraStakingPageNames.Overview });
  }

  await updateSubscriptions();
});
</script>

<style lang="scss">
.sora-staking-container {
  display: flex;
  flex-direction: column;
  .info-line:last-child {
    border-bottom: none;
  }
}
</style>
