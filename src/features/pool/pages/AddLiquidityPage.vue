<template>
  <div v-loading="parentLoading" class="container">
    <GenericPageHeader
      has-button-back
      :title="t('addLiquidity.title')"
      :tooltip="t('pool.description')"
      @back="handleBack"
    ></GenericPageHeader>
    <AddLiquidityForm @back="handleBack"></AddLiquidityForm>
  </div>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';

import { useTranslation } from '@/composables/useTranslation';
import { useSelectedTokensRoute } from '@/shared/navigation/useSelectedTokensRoute';
import { usePoolStore } from '@/stores/pool';
import { useWalletStore } from '@/stores/wallet';

import AddLiquidityForm from '@/modules/pool/components/AddLiquidity/Form.vue';
import GenericPageHeader from '@/components/shared/GenericPageHeader.vue';
import { PoolPageNames } from '@/features/pool/consts';

defineOptions({
  name: 'AddLiquidityPage',
  inheritAttrs: false,
});

const props = withDefaults(defineProps<{ parentLoading?: boolean }>(), { parentLoading: false });

const router = useRouter();
const { t } = useTranslation();
const poolStore = usePoolStore();
const walletStore = useWalletStore();

const { firstRouteAddress, secondRouteAddress, parseCurrentRoute, updateRouteAfterSelectTokens } =
  useSelectedTokensRoute((pair) => poolStore.setAddLiquidityDataFromLiquidity(pair));

const handleBack = () => router.push({ name: PoolPageNames.Pool });

watch(
  () => walletStore.isLoggedIn,
  (current, previous) => {
    if (previous && !current) handleBack();
  }
);

watch([() => poolStore.addLiquidityFirstToken, () => poolStore.addLiquiditySecondToken], ([first, second]) =>
  updateRouteAfterSelectTokens(first, second)
);

/** Resolve the initial route once the wallet has finished loading. */
const initializePair = () => {
  const valid = parseCurrentRoute();
  return poolStore.setAddLiquidityDataFromLiquidity({
    firstAddress: valid ? firstRouteAddress.value : '',
    secondAddress: valid ? secondRouteAddress.value : '',
  });
};

onMounted(() => {
  if (props.parentLoading) watch(() => props.parentLoading, initializePair, { once: true });
  else void initializePair();
});

onBeforeUnmount(() => {
  void poolStore.resetAddLiquidityData();
});
</script>
