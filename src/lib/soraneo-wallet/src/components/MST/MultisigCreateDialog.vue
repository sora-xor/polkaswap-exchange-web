<template>
  <dialog-base
    v-model:visible="isVisible"
    :title="t('mst.addrCreation')"
    append-to-body
    :show-back="!creating"
    :show-close-button="!creating"
    :close-on-click-modal="!creating"
    :close-on-esc="!creating"
    @back="handleBack"
    @close="closeDialog"
  >
    <div class="data-multisig">
      <div class="data">
        <p>{{ t('nameText') }}</p>
        <p>{{ mstData.multisigName }}</p>
      </div>
      <s-divider></s-divider>
      <div class="data">
        <p>{{ t('mst.threshold') }}</p>
        <p>{{ mstData.threshold }}/{{ mstData.addresses.length }}</p>
      </div>
      <s-divider></s-divider>
      <s-scrollbar class="data-multisig__scrollbar">
        <div class="data-multisig-scrollbar__info">
          <div v-for="(address, index) in mstData.addresses" :key="index + 1" class="address">
            <div class="data">
              <p>{{ t('addressText') }} {{ index + 1 }}</p>
              <formatted-address :value="address" :symbols="24"></formatted-address>
            </div>
            <s-divider v-if="index < mstData.addresses.length - 1"></s-divider>
          </div>
        </div>
      </s-scrollbar>

      <div class="multisig-cards">
        <s-card v-for="(message, index) in cardMessages" :key="index" class="data-card">
          <div class="data">
            <p>{{ message }}</p>
            <s-icon class="notification-icon" name="notifications-alert-triangle-24" size="22px"></s-icon>
          </div>
        </s-card>
      </div>
      <s-button type="primary" :disabled="!canCreate" @click="handleCreateClose">{{ t('mst.continue') }}</s-button>
    </div>
  </dialog-base>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, ref } from 'vue';

import { useDialogVisibility } from '@/composables/useDialog';
import { useNotification } from '@/composables/useNotification';
import { useTranslation } from '@/composables/useTranslation';
import { RouteNames } from '@/consts';
import { useWalletStore } from '@/stores/wallet';

import { api } from '../../api';
import type { MSTData } from '../../types/mst';
import DialogBase from '../DialogBase.vue';

defineOptions({ name: 'MultisigCreateDialog' });

const props = withDefaults(
  defineProps<{
    mstData?: MSTData;
  }>(),
  {
    mstData: () =>
      ({
        addresses: [],
        multisigName: '',
        threshold: 0,
        duration: 0,
      }) as MSTData,
  }
);

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'back'): void;
}>();

const { t } = useTranslation();
const walletStore = useWalletStore();
const { showAppNotification } = useNotification();

const visibleModel = defineModel<boolean>('visible', { default: false });
const { isVisible, closeDialog } = useDialogVisibility(visibleModel, {
  onClose: () => emit('close'),
});

const cardMessages = computed(() => [t('mst.cardMessageFirst'), t('mst.cardMessageSecond')]);

const creating = ref(false);
let disposed = false;
onBeforeUnmount(() => {
  disposed = true;
});

/** A review belongs to its original connected signer, even if the wallet changes underneath it. */
const canCreate = computed(() => {
  const { addresses, threshold } = props.mstData;
  return (
    isVisible.value &&
    !creating.value &&
    walletStore.isMSTAvailable &&
    !walletStore.isMstAccount &&
    !walletStore.isMstAddressExist &&
    !!addresses[0] &&
    walletStore.account?.address === addresses[0] &&
    threshold !== null &&
    Number.isInteger(threshold) &&
    threshold >= 2 &&
    threshold <= addresses.length
  );
});

/** Back returns to the draft without closing the onboarding flow. */
const handleBack = () => {
  if (creating.value) return;
  isVisible.value = false;
  emit('back');
};

/** Create once, then let afterLogin own the pending transaction subscription. */
const handleCreateClose = async () => {
  const data = props.mstData;
  if (disposed || !canCreate.value || data.threshold === null || api.address !== data.addresses[0]) return;
  creating.value = true;
  let createdAddress = '';
  try {
    createdAddress = api.mst.createMST(data.addresses, data.threshold, data.multisigName, data.duration);
    walletStore.setIsMstAddressExist(true);
    api.mst.switchAccount(true);
    if (api.address !== createdAddress) throw new Error('Multisig switch failed');
    walletStore.setIsMstAccount(true);
    walletStore.syncAccountWithStorage();
    await walletStore.afterLogin();
    if (disposed || !isVisible.value) return;
    closeDialog();
    if (walletStore.account?.address !== createdAddress || api.address !== createdAddress) return;
    walletStore.navigate({ name: RouteNames.Wallet });
    showAppNotification(t('mst.successMstSetUp'), 'success');
  } catch {
    if (disposed || !isVisible.value) return;
    if (createdAddress) closeDialog();
    if (walletStore.account?.address !== data.addresses[0] && walletStore.account?.address !== createdAddress) return;
    showAppNotification(t('unknownErrorText'), 'error');
  } finally {
    creating.value = false;
  }
};
</script>

<style lang="scss">
.data-multisig__scrollbar {
  height: 105px;
  @include scrollbar($basic-spacing-big);
  .el-scrollbar__wrap {
    overflow-x: unset;
  }
}
</style>

<style lang="scss" scoped>
.data-multisig {
  display: flex;
  flex-direction: column;
  .el-divider--horizontal {
    margin-top: $basic-spacing-extra-mini;
    margin-bottom: $basic-spacing-small;
  }
  .data {
    display: flex;
    flex-direction: row;
    justify-content: space-between;
    align-items: flex-start;
  }
  &__info,
  .address,
  .multisig-cards {
    display: flex;
    flex-direction: column;
  }
  .multisig-cards {
    margin-top: $inner-spacing-mini;
    gap: calc($basic-spacing-mini * 2.5);
    margin-bottom: $basic-spacing-big;
  }
  .data-card {
    background: var(--s-color-utility-body);
    box-shadow: var(--s-shadow-element-pressed);
    p {
      max-width: calc($asset-item-height * 4.5);
    }
  }
  .notification-icon {
    padding: $basic-spacing;
    border-radius: 50%;
    background-color: var(--s-color-status-info);
    box-shadow: var(--s-shadow-element-pressed);
    color: #ffffff;
  }
}
</style>
