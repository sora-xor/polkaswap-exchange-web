<template>
  <DialogBase class="validators-dialog" v-model:visible="isVisible">
    <StakingHeader class="header" :has-back-button="hasBackButton" @back="handleBack">
      {{ title }}
    </StakingHeader>
    <div v-if="!isSelectingEditingMode" class="content">
      <s-tabs v-if="hasTabs" class="tabs" v-model="mode" type="rounded">
        <s-tab
          v-for="tab in tabs"
          :key="tab"
          :label="t(`soraStaking.validatorsDialog.tabs.${tab}`)"
          :name="tab"
        ></s-tab>
      </s-tabs>
      <ValidatorsList :mode="mode" @update:selected="selectValidators"></ValidatorsList>
      <div v-if="showConfirmButton" class="bottom">
        <s-button
          class="confirm"
          type="primary"
          :loading="buttonLoading"
          :disabled="confirmDisabled"
          @click="handleConfirm"
        >
          {{ confirmText }}
        </s-button>
        <div class="info" v-if="isEditMode">
          <InfoLine
            :label="t('networkFeeText')"
            :label-tooltip="t('networkFeeTooltipText')"
            :value="networkFeeFormatted"
            :asset-symbol="xor?.symbol"
            :fiat-value="networkFeeFiat"
            is-formatted
          >
            <template v-if="nominateNetworkFee === null">{{ t('noDataText') }}</template>
          </InfoLine>
        </div>
      </div>
    </div>
    <SelectValidatorsMode
      v-else
      @recommended="setMode(ValidatorsListMode.RECOMMENDED)"
      @selected="setMode(ValidatorsListMode.SELECT)"
    ></SelectValidatorsMode>
  </DialogBase>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useTranslation } from '@/composables/useTranslation';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import SelectValidatorsMode from '@/modules/staking/sora/components/SelectValidatorsMode.vue';
import StakingHeader from '@/modules/staking/sora/components/StakingHeader.vue';
import { useTransaction } from '@/composables/useTransaction';
import { useSoraStaking } from '@/modules/staking/sora/composables/useSoraStaking';
import ValidatorsList from '@/modules/staking/sora/components/ValidatorsList.vue';
import { ValidatorsListMode } from '@/modules/staking/sora/consts';
import { hasInsufficientXorForFee } from '@/utils';

import type { CodecString } from '@/lib/substrate/sdk';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';

const props = defineProps<{
  parentLoading?: boolean;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'confirm'): void;
}>();

const isVisible = defineModel<boolean>('visible', { default: false });
const { t } = useTranslation();
const { getFiatAmountByCodecString } = useFormattedAmount();

const {
  stakingInfo,
  validators,
  selectedValidators,
  selectValidators,
  maxNominations,
  xor,
  formatCodecNumber,
  nominate,
  getNominateNetworkFee,
  setStakingInfo,
  stash,
} = useSoraStaking();

const { loading, withNotifications, withApi } = useTransaction({
  parentLoading: () => Boolean(props.parentLoading),
});

const mode = ref<ValidatorsListMode>(ValidatorsListMode.USER);
const isSelectingEditingMode = ref(false);
const nominateNetworkFee = ref<CodecString | null>(null);
const selectedAddresses = computed(() => selectedValidators.value.map(({ address }) => address));

const tabs = [ValidatorsListMode.USER, ValidatorsListMode.ALL];

const networkFeeFormatted = computed(() =>
  nominateNetworkFee.value === null ? null : formatCodecNumber(nominateNetworkFee.value)
);
const networkFeeFiat = computed(() =>
  xor.value && nominateNetworkFee.value !== null
    ? getFiatAmountByCodecString(nominateNetworkFee.value, xor.value)
    : null
);
const insufficientXorForFee = computed(() =>
  xor.value && nominateNetworkFee.value !== null ? hasInsufficientXorForFee(xor.value, nominateNetworkFee.value) : false
);

const title = computed(() =>
  hasTabs.value ? t('soraStaking.info.validators') : t('soraStaking.validatorsDialog.title.edit')
);
const hasTabs = computed(() => tabs.includes(mode.value));
const isEditMode = computed(() => [ValidatorsListMode.RECOMMENDED, ValidatorsListMode.SELECT].includes(mode.value));
const hasBackButton = computed(() => isEditMode.value || isSelectingEditingMode.value);

const hasChanges = computed(() => {
  const nominated = stakingInfo.value?.myValidators;
  if (!nominated) return false;
  const selected = selectedAddresses.value;
  return selected.length !== nominated.length || selected.some((address) => !nominated.includes(address));
});

const tooManySelected = computed(
  () => selectedAddresses.value.length > (maxNominations.value ?? Number.POSITIVE_INFINITY)
);

const confirmText = computed(() => {
  if (mode.value === ValidatorsListMode.USER) return t('soraStaking.validators.change');
  if (!isEditMode.value) return '';
  if (insufficientXorForFee.value) return t('insufficientBalanceText', { tokenSymbol: xor.value?.symbol ?? '' });
  if (!hasChanges.value) return t('soraStaking.validators.alreadyNominated');
  if (mode.value === ValidatorsListMode.RECOMMENDED) return t('soraStaking.validators.save');
  if (tooManySelected.value) return t('soraStaking.validators.tooManyValidators');

  return t('soraStaking.validators.selected', {
    selected: selectedAddresses.value.length,
    total: validators.value.length,
  });
});

const showConfirmButton = computed(() => mode.value !== ValidatorsListMode.ALL && !isSelectingEditingMode.value);

const confirmDisabled = computed(() => {
  if (!isEditMode.value) return false;
  if (nominateNetworkFee.value === null || insufficientXorForFee.value || !hasChanges.value) return true;
  return mode.value === ValidatorsListMode.SELECT && (!selectedAddresses.value.length || tooManySelected.value);
});

const buttonLoading = computed(() => Boolean(props.parentLoading) || loading.value);

const setMode = (nextMode: ValidatorsListMode) => {
  mode.value = nextMode;
  isSelectingEditingMode.value = false;
};

// Invalidate the old quote immediately on account, visibility or selected-address changes.
watch(
  [selectedAddresses, stash, isVisible],
  async ([, , visible], _, onCleanup) => {
    nominateNetworkFee.value = null;
    if (!visible) return;
    let active = true;
    onCleanup(() => {
      active = false;
    });
    try {
      const fee = await withApi(getNominateNetworkFee);
      if (active) nominateNetworkFee.value = fee ?? null;
    } catch (error) {
      if (active) console.error('Failed to fetch nominate network fee', error);
    }
  },
  { immediate: true, flush: 'sync' }
);

watch(isVisible, (visible) => {
  if (visible) {
    setMode(ValidatorsListMode.USER);
    selectValidators([]);
  }
});

const handleBack = () => {
  if (isSelectingEditingMode.value) {
    setMode(ValidatorsListMode.USER);
  } else {
    isSelectingEditingMode.value = true;
  }
};

/**
 * Applies the chosen validator set, performing an on-chain nomination when required.
 */
const handleConfirm = async () => {
  if (confirmDisabled.value) return;

  if (mode.value === ValidatorsListMode.USER) {
    isSelectingEditingMode.value = true;
    return;
  }

  await withNotifications(async () => {
    await nominate();

    if (!stakingInfo.value) {
      throw new Error('There is no staking info');
    }

    setStakingInfo({
      ...stakingInfo.value,
      myValidators: [...selectedAddresses.value],
    });

    setMode(ValidatorsListMode.USER);
    emit('confirm');
  });
};
</script>

<style lang="scss">
.validators-dialog {
  @include custom-tabs;

  .el-dialog__header {
    position: absolute;
  }
}
</style>

<style lang="scss" scoped>
.header {
  margin: 16px 0;
}

.bottom {
  position: relative;
  width: 100%;
  bottom: var(--s-size-mini);
  margin-top: -16px;
  margin-bottom: -28px;
}

.confirm {
  width: 100%;
}

.info {
  margin-top: 12px;
}
</style>
