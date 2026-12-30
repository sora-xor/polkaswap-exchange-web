<template>
  <acknowledgement-dialog
    v-model:visible="visible"
    :title="t('browserNotificationDialog.title')"
    :message="t('browserNotificationDialog.notificationBlocked')"
    :action-label="t('browserNotificationDialog.agree')"
    @close="emit('close')"
  />
</template>

<script setup lang="ts">
import AcknowledgementDialog from '@/components/App/BrowserNotification/AcknowledgementDialog.vue';
import { useTranslation } from '@/composables/useTranslation';

const visible = defineModel<boolean>('visible', { default: false });
const emit = defineEmits<{ close: [] }>();
const { t } = useTranslation();
</script>
