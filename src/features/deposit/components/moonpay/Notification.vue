<template>
  <dialog-base v-model:visible="visibility" class="moonpay-dialog">
    <template #title>
      <moonpay-logo :theme="settingsStore.libraryTheme"></moonpay-logo>
    </template>
    <simple-notification :success="success" @submit.prevent="close">
      <template #title>{{ title }}</template>
      <template #text>
        <div v-html="sanitizedText"></div>
      </template>
    </simple-notification>
  </dialog-base>
</template>

<script lang="ts" setup>
import { computed } from 'vue';

import MoonpayLogo from '@/components/shared/Logo/Moonpay.vue';
import { useTranslation } from '@/composables/useTranslation';
import { useMoonpayStore } from '@/stores/moonpay';
import { useSettingsStore } from '@/stores/settings';
import { sanitizeHtml } from '@/utils/sanitize';

import { MoonpayNotifications } from './consts';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import SimpleNotification from '@/lib/soraneo-wallet/src/components/SimpleNotification.vue';

const { t } = useTranslation();
const moonpayStore = useMoonpayStore();
const settingsStore = useSettingsStore();

const visibility = computed({
  get: () => Boolean(moonpayStore.notificationVisibility),
  set: (flag: boolean) => {
    moonpayStore.setNotificationVisibility(flag);
  },
});

const success = computed(() => moonpayStore.notificationKey === MoonpayNotifications.Success);
const title = computed(() => notificationMessage('title'));
const text = computed(() => notificationMessage('text'));

/** Resolve only the active notification's translated fields. */
function notificationMessage(field: 'title' | 'text') {
  const key = moonpayStore.notificationKey;
  return key ? t(`moonpay.notifications.${key}.${field}`) : '';
}

const sanitizedText = computed(() =>
  sanitizeHtml(text.value, {
    allowedTags: ['a', 'span', 'strong', 'em', 'p', 'br'],
    allowedAttributes: {
      '*': ['class'],
      a: ['href', 'rel', 'target', 'title', 'class'],
    },
  })
);

const close = () => {
  visibility.value = false;
};
</script>
