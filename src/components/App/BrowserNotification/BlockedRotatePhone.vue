<template>
  <acknowledgement-dialog
    v-model:visible="visible"
    compact
    :action-label="t('browserNotificationDialog.agree')"
    @close="emit('close')"
  >
    <img src="@/assets/img/mobile/rotate_phone.svg?inline" alt="mobile-rotate-phone" />
    <p class="notification-title">{{ t('browserNotificationDialog.rotatetitle') }}</p>
    <p class="notification-message">{{ t('browserNotificationDialog.rotateMessage') }}</p>
  </acknowledgement-dialog>
</template>

<script setup lang="ts">
import AcknowledgementDialog from '@/components/App/BrowserNotification/AcknowledgementDialog.vue';
import { useTranslation } from '@/composables/useTranslation';

const visible = defineModel<boolean>('visible', { default: false });
const emit = defineEmits<{ close: [] }>();
const { t } = useTranslation();
</script>

<style lang="scss" scoped>
img {
  height: 113px;
  width: 113px;
}

.notification-title {
  margin-top: 33px;
  margin-bottom: 14px;
  font-size: 24px;
  font-weight: 600;
  color: var(--s-color-base-content-primary);
}

.notification-message {
  font-size: 13px;
  font-weight: 500;
  color: var(--s-color-base-content-secondary);
  max-width: 200px;
  text-align: center;
  margin-bottom: 14px;
}
</style>
