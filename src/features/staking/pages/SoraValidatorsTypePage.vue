<template>
  <div class="container">
    <StakingHeader :previous-page="SoraStakingPageNames.Overview">
      {{ t('soraStaking.info.validators') }}
    </StakingHeader>
    <SelectValidatorsMode
      @recommended="chooseMode(ValidatorsListMode.RECOMMENDED)"
      @selected="chooseMode(ValidatorsListMode.SELECT)"
    />
    <ValidatorsAttentionDialog
      v-model:visible="showValidatorsAttentionDialog"
      :parent-loading="parentLoading"
      @proceed="handleSelectValidators"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';

import { useTranslation } from '@/composables/useTranslation';
import { SoraStakingPageNames, ValidatorsListMode } from '@/modules/staking/sora/consts';
import SelectValidatorsMode from '@/modules/staking/sora/components/SelectValidatorsMode.vue';
import StakingHeader from '@/modules/staking/sora/components/StakingHeader.vue';
import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';
import ValidatorsAttentionDialog from '@/modules/staking/sora/components/ValidatorsAttentionDialog.vue';

defineOptions({
  name: 'SoraValidatorsTypePage',
  inheritAttrs: false,
});

defineProps<{
  parentLoading?: boolean;
}>();

const { t } = useTranslation();
const router = useRouter();
const { setValidatorsType } = useSoraStaking();

const showValidatorsAttentionDialog = ref(false);

/** Keep both selection modes behind the same confirmation step. */
const chooseMode = (mode: ValidatorsListMode.RECOMMENDED | ValidatorsListMode.SELECT): void => {
  setValidatorsType(mode);
  showValidatorsAttentionDialog.value = true;
};

const handleSelectValidators = (): void => {
  showValidatorsAttentionDialog.value = false;
  router.push({ name: SoraStakingPageNames.SelectValidators });
};
</script>

<style lang="scss" scoped>
.container {
  display: flex;
  width: $inner-window-width;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: $basic-spacing;
}
</style>
