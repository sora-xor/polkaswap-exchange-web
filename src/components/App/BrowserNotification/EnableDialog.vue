<template>
  <dialog-base class="browser-notification" :title="t('browserNotificationDialog.title')" v-model:visible="isVisible">
    <div class="browser-notification-dialog">
      <s-image src="browser-notification/chrome.png" lazy fit="cover" draggable="false" class="unselectable"></s-image>
      <p class="browser-notification-dialog__info">
        {{ t('browserNotificationDialog.info') }}
      </p>
      <s-button
        type="primary"
        class="browser-notification-dialog__btn s-typography-button--large"
        :loading="loading"
        @click="handleConfirm"
      >
        {{ t('browserNotificationDialog.button') }}
      </s-button>
    </div>
  </dialog-base>
</template>

<script lang="ts" setup>
import { storeToRefs } from 'pinia';
import { ref } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { useSettingsStore } from '@/stores/settings';
import {
  requestBrowserNotificationPermission,
  type BrowserNotificationPromptVisibility,
} from '@/utils/browserNotifications';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';

defineOptions({
  components: {
    DialogBase: WalletComponentDialogBase,
  },
});

const props = defineProps<{
  /** The shell owns the overlay because this dialog unmounts before the browser responds. */
  setPromptVisibility: BrowserNotificationPromptVisibility;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const isVisible = defineModel<boolean>('visible', { default: false });
const settingsStore = useSettingsStore();
const { isBrowserNotificationApiAvailable: isAvailable } = storeToRefs(settingsStore);

const { t } = useTranslation();
const loading = ref(false);

const closeDialog = (): void => {
  emit('close');
  isVisible.value = false;
};

/** Close the in-app dialog and request permission while the user gesture is active. */
async function handleConfirm(): Promise<void> {
  if (!isAvailable.value) return;

  loading.value = true;
  try {
    closeDialog();
    const permission = await requestBrowserNotificationPermission(props.setPromptVisibility);
    settingsStore.setBrowserNotifsAgreement(permission);

    if (permission === 'denied') {
      settingsStore.setBrowserNotifsPopupBlocked(true);
    }
  } finally {
    loading.value = false;
  }
}
</script>

<style lang="scss" scoped>
.browser-notification-dialog {
  @include browser-notification-dialog;
}
</style>
