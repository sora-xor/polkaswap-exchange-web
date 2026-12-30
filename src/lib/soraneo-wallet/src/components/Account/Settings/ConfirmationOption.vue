<template>
  <account-settings-option
    v-model="model"
    :title="t('accountSettings.confirmation.title')"
    :hint="t('accountSettings.hint')"
    :with-hint="withHint"
  >
    <slot></slot>
  </account-settings-option>
</template>

<script lang="ts" setup>
import { computed } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { useWalletStore } from '@/stores/wallet';

import AccountSettingsOption from './Option.vue';

defineProps<{ withHint?: boolean }>();

const { t } = useTranslation();
const walletStore = useWalletStore();

const model = computed({
  get: () => walletStore.isConfirmTxDialogDisabled,
  set: walletStore.setConfirmTxDialogDisabled,
});

defineExpose({ model });
</script>
