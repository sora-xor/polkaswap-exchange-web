<template>
  <div class="container container--validator-select" v-loading="containerLoading">
    <StakingHeader :previous-page="SoraStakingPageNames.ValidatorsType">{{ title }}</StakingHeader>
    <ValidatorsList
      :mode="newStakeValidatorsMode"
      :validators="validators"
      :selected-validators="selectedValidators"
      show-selection-controls
      @update:selected="handleSelectValidators"
    />
    <s-button class="confirm" type="primary" :disabled="confirmDisabled" @click="showStakeDialog = true">
      {{ confirmText }}
    </s-button>
    <StakeDialog
      v-model:visible="showStakeDialog"
      :mode="StakeDialogMode.NEW"
      :parent-loading="parentLoading"
      @confirm="handleStake"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';

import { useTranslation } from '@/composables/useTranslation';
import { SoraStakingPageNames, StakeDialogMode, ValidatorsListMode } from '@/modules/staking/sora/consts';
import StakeDialog from '@/modules/staking/sora/components/StakeDialog.vue';
import StakingHeader from '@/modules/staking/sora/components/StakingHeader.vue';
import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';
import ValidatorsList from '@/modules/staking/sora/components/ValidatorsList.vue';

import type { ValidatorInfoFull } from '@/lib/substrate/sdk/staking/types';

defineOptions({
  name: 'SoraSelectValidatorsPage',
  inheritAttrs: false,
});

const props = defineProps<{
  parentLoading?: boolean;
}>();

const { t } = useTranslation();
const router = useRouter();
const { newStakeValidatorsMode, validators, selectedValidators, selectValidators } = useSoraStaking();

const showStakeDialog = ref(false);

// Keep the selection list usable when validators are already loaded and only background staking subscriptions are pending.
const containerLoading = computed(() => !validators.value.length && Boolean(props.parentLoading));

const isRecommended = computed(() => newStakeValidatorsMode.value === ValidatorsListMode.RECOMMENDED);

const title = computed(() =>
  isRecommended.value ? t('soraStaking.validators.recommended') : t('soraStaking.validators.select')
);

const confirmText = computed(() =>
  isRecommended.value
    ? t('soraStaking.validators.next')
    : t('soraStaking.validators.selected', {
        selected: selectedValidators.value.length,
        total: validators.value.length,
      })
);

const confirmDisabled = computed(() => selectedValidators.value.length === 0);

/**
 * Checks component-boundary payloads defensively before accepting child selection events.
 */
const isValidatorWithAddress = (value: unknown): value is ValidatorInfoFull =>
  typeof value === 'object' &&
  value !== null &&
  'address' in value &&
  typeof value.address === 'string' &&
  value.address.length > 0;

/**
 * Accepts only unique validators from the current list so stale or malformed child events cannot nominate unknown addresses.
 */
const handleSelectValidators = (value: unknown): void => {
  const remaining = new Set(validators.value.map((validator) => validator.address));
  const selection: ValidatorInfoFull[] = [];
  for (const validator of Array.isArray(value) ? value : []) {
    // Consuming an address rejects both duplicates and stale selections.
    if (isValidatorWithAddress(validator) && remaining.delete(validator.address)) selection.push(validator);
  }

  selectValidators(selection);
};

const handleStake = (): void => {
  showStakeDialog.value = false;
  router.push({ name: SoraStakingPageNames.Overview });
};
</script>

<style scoped lang="scss">
.container {
  position: relative;
  width: min(100%, 760px);
  max-width: 760px;
  --validators-list-height: 380px;

  @include desktop {
    width: min(100%, 1040px);
    max-width: 1040px;
    --validators-list-height: clamp(380px, calc(100dvh - 380px), 560px);
  }

  @include large-desktop {
    width: min(100%, 1120px);
    max-width: 1120px;
    --validators-list-height: clamp(420px, calc(100dvh - 380px), 620px);
  }
}

.confirm {
  position: absolute;
  width: calc(100% - 48px);
  bottom: var(--s-size-mini);
}
</style>
