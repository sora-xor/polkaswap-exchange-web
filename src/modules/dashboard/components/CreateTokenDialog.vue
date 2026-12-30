<template>
  <DialogBase :title="t('createToken.titleCommon')" v-model:visible="isVisible" tooltip="COMING SOON...">
    <div class="dashboard-create">
      <s-tabs class="token__tab" type="rounded" :value="currentTab" @update:model-value="handleChangeTab">
        <s-tab v-for="tab in TokenTabs" :key="tab" :label="getTabName(tab)" :name="tab"></s-tab>
      </s-tabs>
      <component :is="currentTabComponent" ref="currentForm" :loading="isLoading"></component>
      <s-button
        type="primary"
        class="s-typography-button--large action-button dashboard-create__button"
        :loading="isLoading"
        :disabled="disabled"
        @click="handleCreate"
      >
        <template v-if="isInsufficientXorForFee">
          {{ t('insufficientBalanceText', { tokenSymbol: XOR.symbol }) }}
        </template>
        <template v-else>{{ title }}</template>
      </s-button>
      <NetworkFeeLine :fee="networkFee" />
    </div>
  </DialogBase>
</template>

<script lang="ts" setup>
import { useAssetSubmission } from '@/lib/soraneo-wallet/src/composables/useAssetSubmission';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { computed, nextTick, ref, unref, watch } from 'vue';

import CreateNftToken from '@/modules/dashboard/components/CreateNftToken.vue';
import CreateSimpleToken from '@/modules/dashboard/components/CreateSimpleToken.vue';
import { TokenTabs } from '@/consts';
import NetworkFeeLine from '@/components/shared/NetworkFeeLine.vue';
import { useTransaction } from '@/composables/useTransaction';
import { useTranslation } from '@/composables/useTranslation';

import type { Component, Ref } from 'vue';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';

type MaybeRef<T> = T | Ref<T>;

type CreateAssetFormExpose = {
  isCreateDisabled?: MaybeRef<boolean>;
  buttonTitle?: MaybeRef<string>;
  draft?: unknown;
  registerAsset?: (assertCurrent?: () => void) => Promise<void>;
  resetForm?: () => void;
};

const { t, TranslationConsts } = useTranslation();
const { loading, withNotifications } = useTransaction();

const isVisible = defineModel<boolean>('visible', { default: false });
const currentTab = ref<TokenTabs>(TokenTabs.Token);
const currentForm = ref<CreateAssetFormExpose | null>(null);

const tabComponents: Record<TokenTabs, Component> = {
  [TokenTabs.Token]: CreateSimpleToken,
  [TokenTabs.NonFungibleToken]: CreateNftToken,
};

const { networkFee, isInsufficientXorForFee, unavailable, submitting, submitAsset } = useAssetSubmission(
  Operation.RegisterAsset,
  () => [isVisible.value, currentTab.value, currentForm.value, unref(currentForm.value?.draft)]
);

const title = computed(() => unref(currentForm.value?.buttonTitle ?? t('createTokenText')));
const currentTabComponent = computed(() => tabComponents[currentTab.value]);

const isLoading = computed(() => loading.value || submitting.value);
const isFormDisabled = computed(() => Boolean(unref(currentForm.value?.isCreateDisabled ?? true)));
const disabled = computed(() => isLoading.value || unavailable.value || isFormDisabled.value);

const getTabName = (tab: TokenTabs): string => {
  if (tab === TokenTabs.NonFungibleToken) {
    return TranslationConsts.NFT;
  }
  return t(`createToken.${tab}`);
};

const handleChangeTab = (value: TokenTabs) => {
  currentTab.value = value;
};

/**
 * Submits the currently selected asset form through the shared transaction notification flow.
 */
const handleCreate = async () => {
  const register = currentForm.value?.registerAsset;
  if (disabled.value || !register) return;
  try {
    const submitted = await submitAsset(withNotifications, () => isVisible.value && !isFormDisabled.value, register);
    if (submitted) {
      isVisible.value = false;
    }
  } catch (error) {
    console.error(error);
  }
};

watch(isVisible, async (visible) => {
  if (!visible) return;

  currentTab.value = TokenTabs.Token;
  await nextTick();
  currentForm.value?.resetForm?.();
});

defineExpose({
  isVisible,
  currentTab,
  currentTabComponent,
  disabled,
  isLoading,
  isFormDisabled,
  isInsufficientXorForFee,
  handleChangeTab,
  handleCreate,
});
</script>

<style lang="scss" scoped>
.dashboard-create {
  @include full-width-button('action-button');

  &__button {
    margin-bottom: 16px;
  }
}
</style>
