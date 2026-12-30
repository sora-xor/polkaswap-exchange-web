<template>
  <DialogBase :title="title" v-model:visible="isVisible" tooltip="COMING SOON...">
    <div class="dashboard-mint">
      <AddressBookInput
        class="dashboard-mint__address"
        v-model="address"
        :is-valid="validAddress"
        :disabled="loading"
      ></AddressBookInput>
      <p class="p3 dashboard-mint__text">
        ENTER THE AMOUNT YOU WANT TO MINT
        <s-tooltip slot="suffix" border-radius="mini" content="COMING SOON..." placement="top" tabindex="-1">
          <s-icon name="info-16" size="14px"></s-icon>
        </s-tooltip>
      </p>
      <TokenInput
        ref="tokenInput"
        class="dashboard-mint__token-input"
        title="AMOUNT"
        v-model="value"
        :is-fiat-editable="editableFiat"
        :token="asset"
        :disabled="loading"
      ></TokenInput>
      <s-button
        type="primary"
        class="s-typography-button--large action-button dashboard-mint__button"
        :disabled="disabled"
        @click="handleMint"
      >
        <template v-if="isInsufficientXorForFee">
          {{ t('insufficientBalanceText', { tokenSymbol: XOR.symbol }) }}
        </template>
        <template v-else-if="emptyAddress">
          {{ t('walletSend.enterAddress') }}
        </template>
        <template v-else-if="!validAddress">
          {{ t('walletSend.badAddress') }}
        </template>
        <template v-else-if="emptyValue">
          {{ t('buttons.enterAmount') }}
        </template>
        <template v-else>{{ title }}</template>
      </s-button>
      <NetworkFeeLine :fee="networkFee" />
    </div>
  </DialogBase>
</template>

<script lang="ts" setup>
import { useAssetSubmission } from '@/lib/soraneo-wallet/src/composables/useAssetSubmission';
import { parseAssetAmount } from '@/lib/soraneo-wallet/src/util/assetAmount';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { api } from '@/lib/soraneo-wallet/src/api';
import { computed, nextTick, ref, watch } from 'vue';

import TokenInput from '@/components/shared/Input/TokenInput.vue';
import NetworkFeeLine from '@/components/shared/NetworkFeeLine.vue';
import { useTransaction } from '@/composables/useTransaction';
import { useTranslation } from '@/composables/useTranslation';
import type { OwnedAsset } from '@/modules/dashboard/types';

import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import AddressBookInput from '@/lib/soraneo-wallet/src/components/AddressBook/Input.vue';

const props = withDefaults(
  defineProps<{
    editableFiat?: boolean;
    asset?: Nullable<OwnedAsset>;
  }>(),
  {
    editableFiat: false,
    asset: null,
  }
);

const { t } = useTranslation();
const { loading, withNotifications } = useTransaction();

const isVisible = defineModel<boolean>('visible', { default: false });
const value = ref('');
const address = ref('');
const tokenInput = ref<InstanceType<typeof TokenInput> | null>(null);

const asset = computed(() => props.asset);
const editableFiat = computed(() => props.editableFiat);

const { networkFee, isInsufficientXorForFee, unavailable, submitting, submitAsset } = useAssetSubmission(
  Operation.Mint,
  () => [isVisible.value, asset.value?.address, asset.value?.decimals, value.value, address.value]
);

const tokenSymbol = computed(() => asset.value?.symbol ?? '');
const title = computed(() => `Mint ${tokenSymbol.value}`);

const trimmedAddress = computed(() => address.value.trim());
const emptyAddress = computed(() => trimmedAddress.value.length === 0);
const validAddress = computed(() => !emptyAddress.value && api.validateAddress(trimmedAddress.value));
const amount = computed(() => (asset.value?.address ? parseAssetAmount(value.value, asset.value.decimals) : null));
const emptyValue = computed(() => !amount.value);
const disabled = computed(
  () =>
    loading.value ||
    submitting.value ||
    unavailable.value ||
    emptyValue.value ||
    !validAddress.value ||
    asset.value?.isMintable === false
);

/**
 * Clears the dialog inputs before focusing the token input field.
 */
const resetForm = () => {
  value.value = '';
  address.value = '';
};

/**
 * Mints additional supply and closes the dialog only after transaction submission.
 */
const handleMint = async () => {
  const selectedAsset = asset.value;
  if (disabled.value || !selectedAsset) return;

  const submitted = await submitAsset(
    withNotifications,
    () => isVisible.value && !!amount.value && validAddress.value && asset.value?.isMintable !== false,
    async () => {
      await api.assets.mint(selectedAsset, value.value, trimmedAddress.value);
    }
  );

  if (submitted) {
    isVisible.value = false;
  }
};

watch(
  isVisible,
  async (visible) => {
    if (visible) {
      resetForm();
      await nextTick();
      tokenInput.value?.focus?.();
    }
  },
  { immediate: true }
);

defineExpose({
  isVisible,
  value,
  address,
  disabled,
  validAddress,
  emptyValue,
  handleMint,
  resetForm,
});
</script>

<style lang="scss" scoped>
.dashboard-mint {
  @include full-width-button('action-button');

  &__address,
  &__button,
  &__text {
    margin-bottom: 16px;
  }
}
</style>
