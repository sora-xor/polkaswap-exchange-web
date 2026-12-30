<template>
  <dialog-base v-model:visible="isVisible" append-to-body @close="emit('close')">
    <simple-notification
      v-model="hideDeleteDialog"
      optional
      modal-content
      :button-text="t('logoutText')"
      :loading="loading"
      @submit="isVisible && !loading && emit('confirm', !hideDeleteDialog)"
    >
      <template #title>{{ t('desktop.assetsAtRiskText') }}</template>
      <template #text>{{ t('desktop.deleteAccountText') }}</template>
    </simple-notification>
  </dialog-base>
</template>

<script lang="ts" setup>
import { ref, watch } from 'vue';

import { useTranslation } from '@/composables/useTranslation';

import DialogBase from '../DialogBase.vue';
import SimpleNotification from '../SimpleNotification.vue';

defineProps<{ loading?: boolean }>();
const emit = defineEmits<{ close: []; confirm: [allowAccountDeletePopup: boolean] }>();
const isVisible = defineModel<boolean>('visible', { default: false });
const { t } = useTranslation();

const hideDeleteDialog = ref(false);
watch(isVisible, (visible) => {
  if (!visible) hideDeleteDialog.value = false;
});
</script>
