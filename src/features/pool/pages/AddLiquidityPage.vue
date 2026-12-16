<template>
  <div v-loading="containerLoading" class="container">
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
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';

import { useTranslation } from '@/composables/useTranslation';
import { useSelectedTokensRoute } from '@/shared/navigation/useSelectedTokensRoute';
import { usePoolStore } from '@/stores/pool';
import type { LiquidityParams } from '@/stores/pool/types';
import { useWalletStore } from '@/stores/wallet';

import type { Nullable } from '@/types/common';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import AddLiquidityForm from '@/modules/pool/components/AddLiquidity/Form.vue';
import GenericPageHeader from '@/components/shared/GenericPageHeader.vue';
import { PoolPageNames } from '@/features/pool/consts';

defineOptions({
  name: 'AddLiquidityPage',
  inheritAttrs: false,
  components: {
    GenericPageHeader,
    AddLiquidityForm,
  },
});

const props = withDefaults(defineProps<{ parentLoading?: boolean }>(), { parentLoading: false });

const router = useRouter();
const { t } = useTranslation();
const poolStore = usePoolStore();
const walletStore = useWalletStore();

const isLoggedIn = computed(() => walletStore.isLoggedIn);
const firstToken = computed(() => poolStore.addLiquidityFirstToken as Nullable<AccountAsset>);
const secondToken = computed(() => poolStore.addLiquiditySecondToken as Nullable<AccountAsset>);

const setDataFromLiquidity = async (params: LiquidityParams) => {
  await poolStore.setAddLiquidityDataFromLiquidity(params);
};
const resetData = () => poolStore.resetAddLiquidityData();

const { firstRouteAddress, secondRouteAddress, isValidRoute, parseCurrentRoute, updateRouteAfterSelectTokens } =
  useSelectedTokensRoute(async ({ firstAddress, secondAddress }) => {
    await setDataFromLiquidity({ firstAddress, secondAddress });
  });

const containerLoading = computed(() => props.parentLoading);

const handleBack = () => {
  router.push({ name: PoolPageNames.Pool });
};

watch(isLoggedIn, (current, previous) => {
  if (previous && !current) {
    handleBack();
  }
});

watch([firstToken, secondToken], ([first, second]) => {
  updateRouteAfterSelectTokens(first, second);
});

/** Resolve the initial route once the wallet has finished loading. */
const initializePair = async () => {
  parseCurrentRoute();
  const firstAddress = isValidRoute.value && firstRouteAddress.value ? firstRouteAddress.value : '';
  const secondAddress = isValidRoute.value && secondRouteAddress.value ? secondRouteAddress.value : '';
  await setDataFromLiquidity({ firstAddress, secondAddress });
};

onMounted(() => {
  if (props.parentLoading) watch(() => props.parentLoading, initializePair, { once: true });
  else void initializePair();
});

onBeforeUnmount(() => {
  void resetData();
});
</script>
