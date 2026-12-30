<template>
  <acknowledgement-dialog
    v-model:visible="visible"
    :title="t('browserNotificationLocalStorageOverride.title')"
    :message="t('browserNotificationLocalStorageOverride.info')"
    :action-label="t('browserNotificationLocalStorageOverride.agree')"
    @close="emit('close')"
    @agree="emit('delete-data-local-storage', true)"
  />
</template>

<script setup lang="ts">
import AcknowledgementDialog from '@/components/App/BrowserNotification/AcknowledgementDialog.vue';
import { useTranslation } from '@/composables/useTranslation';

const visible = defineModel<boolean>('visible', { default: false });
const emit = defineEmits<{ close: []; 'delete-data-local-storage': [value: boolean] }>();
const { t } = useTranslation();
</script>
