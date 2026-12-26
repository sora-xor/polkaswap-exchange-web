<template>
  <dialog-base v-model:visible="isVisible" :title="t('mst.mstForgetBtn')" append-to-body>
    <div class="forget-multisig">
      <s-card class="warning-delete-card">
        <div class="notification">
          <p>{{ t('mst.forgetMst') }}</p>
          <s-icon class="notification-icon" name="notifications-alert-triangle-24" size="22px"></s-icon>
        </div>
      </s-card>
      <p>{{ t('mst.sureForgetMst') }}</p>
      <s-button type="primary" :disabled="!canForget" @click="forgetMST">{{ t('mst.forget') }}</s-button>
    </div>
  </dialog-base>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';

import { useDialogVisibility } from '@/composables/useDialog';
import { useNotification } from '@/composables/useNotification';
import { useTranslation } from '@/composables/useTranslation';
import { useWalletStore } from '@/stores/wallet';
import { formatAccountAddress } from '@/util';

import { api } from '../../api';
import DialogBase from '../DialogBase.vue';

const emit = defineEmits<{
  (event: 'close'): void;
}>();

const { t } = useTranslation();
const { showAppNotification } = useNotification();

const visibleModel = defineModel<boolean>('visible', { default: false });
const { isVisible, closeDialog } = useDialogVisibility(visibleModel, {
  onClose: () => emit('close'),
});
const walletStore = useWalletStore();
const activeAddress = walletStore.account?.address;
const mstAddress = formatAccountAddress(api.mst.getMstAddress());
const forgetting = ref(false);
const canForget = computed(
  () =>
    isVisible.value &&
    !forgetting.value &&
    walletStore.isMSTAvailable &&
    walletStore.isMstAddressExist &&
    !!activeAddress &&
    !!mstAddress &&
    walletStore.account?.address === activeAddress
);

/** Bind the confirmation to the exact account pair shown when the dialog opened. */
const forgetMST = async () => {
  if (!canForget.value || api.address !== activeAddress || formatAccountAddress(api.mst.getMstAddress()) !== mstAddress)
    return;
  forgetting.value = true;
  try {
    if (!api.mst.getMstAccount(mstAddress)) throw new Error('Multisig unavailable');
    if (!walletStore.isMstAccount) {
      api.mst.switchAccount(true);
    }

    // forgetMSTAccount removes the SDK's active account, not an address argument.
    if (api.address !== mstAddress) throw new Error('Multisig switch failed');
    api.mst.forgetMSTAccount();
    walletStore.setIsMstAddressExist(false);
    walletStore.setIsMstAccount(false);
    walletStore.syncAccountWithStorage();
    closeDialog();
  } catch {
    walletStore.syncAccountWithStorage();
    walletStore.initMultisigAddress();
    showAppNotification(t('unknownErrorText'), 'error');
    return;
  } finally {
    forgetting.value = false;
  }
  const restoredAddress = walletStore.account?.address;
  try {
    await walletStore.afterLogin();
  } catch {
    if (walletStore.account?.address === restoredAddress) showAppNotification(t('unknownErrorText'), 'error');
  }
};
</script>

<style lang="scss" scoped>
.forget-multisig {
  display: flex;
  flex-direction: column;
  .warning-delete-card {
    background-color: var(--s-color-utility-body);
    margin-bottom: 12px;
    .notification {
      display: flex;
      flex-direction: row;
      justify-content: space-between;
      p {
        max-width: 316px;
      }
      &-icon {
        padding: $basic-spacing;
        border-radius: 50%;
        background-color: var(--s-color-status-info);
        box-shadow: var(--s-shadow-element-pressed);
        color: #ffffff;
      }
    }
  }

  .el-button {
    margin-top: 24px;
  }
}
</style>
