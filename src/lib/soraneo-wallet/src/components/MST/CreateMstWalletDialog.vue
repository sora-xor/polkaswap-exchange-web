<template>
  <dialog-base
    v-model:visible="isVisible"
    show-back
    :title="t('mst.multisigAccount')"
    :show-header="showHeader"
    append-to-body
    @back="handleBack"
    @close="handleClose"
  >
    <div class="multisig-wallet">
      <s-input v-model="multisigName" :placeholder="t('mst.enterName')" :minlength="1"></s-input>
      <p class="multisig-title-data address">{{ t('mst.addMST').toUpperCase() }}</p>
      <account-card class="multisig-user-address">
        <div class="address-card">
          <p>{{ t('mst.addMST') }}</p>
          <formatted-address :value="accountAddress" :symbols="24" :offset="10"></formatted-address>
        </div>
      </account-card>
      <s-scrollbar class="multisig-scrollbar">
        <div class="multisig-addresses-input">
          <div v-for="(address, index) in multisigAddresses" :key="index + 1">
            <address-book-input
              v-model="multisigAddresses[index]"
              exclude-connected
              :is-valid="!!signers[index + 1]"
              :prop-placeholder="t('mst.enterAddress')"
              :on-remove="() => removeAddress(index)"
              :can-remove="multisigAddresses.length > 1"
            />

            <p v-if="isDuplicateAddress(index)" class="error-message">{{ t('mst.addressEntered') }}</p>
            <p v-if="address && !signers[index + 1]" class="error-message">
              {{ t('mst.incorrectFormatAddress') }}
            </p>
          </div>
        </div>
      </s-scrollbar>
      <div class="add-multisig-address">
        <s-button
          type="secondary"
          :disabled="!canAddAddress"
          :tooltip="t('mst.addAddr')"
          :aria-label="t('mst.addAddr')"
          @click="addAddress"
        >
          <s-icon name="plus-16" size="14"></s-icon>
        </s-button>
        <p>{{ t('mst.addAddress') }}</p>
      </div>
      <p class="multisig-title-data">{{ t('mst.thresholdNumber').toUpperCase() }}</p>
      <s-input
        v-model="amountOfThreshold"
        placeholder="2"
        type="number"
        min="2"
        :max="totalNumberOfAddresses"
        class="threshold-amount"
      >
        <template #suffix> /{{ totalNumberOfAddresses }} </template>
      </s-input>
      <s-tabs v-model="mstDurationTrxModel" type="rounded" class="multisig-duration-trx">
        <s-tab v-for="duration in durations" :key="duration" :label="duration" :name="duration"></s-tab>
      </s-tabs>
      <s-button :type="canReview ? 'primary' : 'tertiary'" :disabled="!canReview" @click="handleClick">
        {{ t('mst.setupDetails').toUpperCase() }}
      </s-button>
    </div>
  </dialog-base>
  <multisig-create-dialog
    v-model:visible="mstDialogVisibility"
    :mst-data="mstData"
    @back="handleBackFromMSTDialog"
    @close="handleClose"
  ></multisig-create-dialog>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';

import { useDialogVisibility } from '@/composables/useDialog';
import { useTranslation } from '@/composables/useTranslation';
import { mstTrxDeadline } from '@/consts/mst';
import { useWalletStore } from '@/stores/wallet';
import { formatAccountAddress } from '@/util';

import { api } from '../../api';
import type { MSTData } from '../../types/mst';
import AccountCard from '../Account/AccountCard.vue';
import AddressBookInput from '../AddressBook/Input.vue';
import DialogBase from '../DialogBase.vue';
import FormattedAddress from '../shared/FormattedAddress.vue';

import MultisigCreateDialog from './MultisigCreateDialog.vue';

defineOptions({ name: 'CreateMstWalletDialog' });

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'closeMstCreate'): void;
}>();

const { t } = useTranslation();
const walletStore = useWalletStore();
const visibleModel = defineModel<boolean>('visible', { default: false });
const { isVisible, setVisible, closeDialog } = useDialogVisibility(visibleModel, {
  onClose: () => emit('close'),
});

const durations = Object.keys(mstTrxDeadline);
const mstDurationTrxModel = ref<keyof typeof mstTrxDeadline>('7D');
const showHeader = ref(true);
const multisigName = ref('');
const multisigAddresses = ref<string[]>(['']);
const amountOfThreshold = ref('');
const mstDialogVisibility = ref(false);
const mstData = ref<MSTData>({
  addresses: [],
  multisigName: '',
  threshold: 0,
  duration: 0,
});

const accountAddress = computed(() => walletStore.account?.address ?? '');
const totalNumberOfAddresses = computed(() => multisigAddresses.value.length + 1);
const maxSignatories = computed(() =>
  api.connected ? api.api.consts.multisig?.maxSignatories?.toNumber() : undefined
);
const canAddAddress = computed(
  () => maxSignatories.value == null || totalNumberOfAddresses.value < maxSignatories.value
);
const signers = computed(() =>
  [accountAddress.value, ...multisigAddresses.value].map((address) => formatAccountAddress(address, false))
);

/** SS58 prefixes can differ even when two signers have the same public key. */
const isDuplicateAddress = (index: number) => {
  const address = signers.value[index + 1];
  return !!address && signers.value.indexOf(address) !== signers.value.lastIndexOf(address);
};

/** The SDK submits asMulti, which requires at least two approvals. Never lower the user's choice on removal. */
const canReview = computed(() => {
  const threshold = Number(amountOfThreshold.value);
  const count = totalNumberOfAddresses.value;
  return (
    walletStore.isMSTAvailable &&
    multisigName.value.trim() !== '' &&
    /^\d+$/.test(amountOfThreshold.value) &&
    threshold >= 2 &&
    threshold <= count &&
    (maxSignatories.value == null || count <= maxSignatories.value) &&
    signers.value.every(Boolean) &&
    new Set(signers.value).size === count
  );
});

const removeAddress = (index: number) => {
  if (multisigAddresses.value.length <= 1) return;
  multisigAddresses.value.splice(index, 1);
};

const handleClose = () => {
  emit('closeMstCreate');
};

const handleBack = () => {
  closeDialog();
};

const handleBackFromMSTDialog = () => {
  setVisible(true);
  mstDialogVisibility.value = false;
};

/** Snapshot the signer list and threshold together for the confirmation step. */
const handleClick = () => {
  if (!canReview.value || !isVisible.value) return;
  mstData.value = {
    addresses: [accountAddress.value, ...multisigAddresses.value],
    multisigName: multisigName.value.trim(),
    threshold: Number(amountOfThreshold.value),
    duration: mstTrxDeadline[mstDurationTrxModel.value],
  };

  closeDialog();
  mstDialogVisibility.value = true;
};

const addAddress = () => {
  if (!canAddAddress.value) return;
  multisigAddresses.value.push('');
};
</script>

<style lang="scss">
.threshold-amount {
  .s-input__content {
    width: 100%;
    .el-input__suffix {
      margin-right: 90%;
      color: var(--s-color-base-content-tertiary);
    }
    input::placeholder {
      color: var(--s-color-base-content-secondary) !important;
    }
  }
  input[type='number']::-webkit-inner-spin-button,
  input[type='number']::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }
}
.transaction-lifetime {
  .s-tabs {
    width: auto;
  }
  .el-tabs__item {
    padding: 0 calc($basic-spacing-mini * 2.5) !important;
  }
  .el-tabs__item:not(:hover):not(.is-active) {
    color: var(--s-color-base-content-secondary) !important;
  }
}

.multisig-scrollbar {
  height: 150px;
  @include scrollbar($basic-spacing-big);
  .el-scrollbar__wrap {
    overflow-x: unset;
  }
}
.multisig-user-address {
  .account-avatar,
  .account-credentials {
    display: none !important;
  }
}

.multisig-duration-trx {
  width: 100%;
  .el-tabs__header,
  .el-tabs__nav,
  .el-tabs__item {
    width: 100% !important;
  }
  .el-tabs__item {
    text-align: center;
  }
}
</style>

<style lang="scss" scoped>
.multisig-wallet {
  display: flex;
  flex-direction: column;
  align-items: left;
  .multisig-title-data {
    font-weight: 800;
    color: var(--s-color-base-content-secondary);
    margin-bottom: 8px;
  }
  .multisig-tooltip {
    &__icon {
      color: var(--s-color-base-content-tertiary);
      &:hover {
        cursor: pointer;
        color: var(--s-color-base-content-secondary);
      }
    }
  }
  .requirement {
    text-align: center;
    margin-bottom: calc($basic-spacing * 2.5);
  }

  .address {
    margin-top: $basic-spacing-big;
  }
  .add-multisig-address {
    display: flex;
    flex-direction: row;
    align-items: center;
  }
  .address-card {
    display: flex;
    flex-direction: column;
    margin-bottom: $basic-spacing-tiny;
    p:first-of-type {
      font-size: 12px;
      color: var(--s-color-base-content-secondary);
    }
    .formatted-address {
      font-size: 16px !important;
    }
  }

  .multisig-addresses-input {
    display: flex;
    flex-direction: column;
    gap: $inner-spacing-small;
    margin-top: calc($basic-spacing-mini * 1.5);
    margin-bottom: $basic-spacing-extra-mini;
  }
  .add-multisig-address {
    gap: calc($basic-spacing-mini * 1.5);
    margin-top: $basic-spacing-medium;
    margin-bottom: $basic-spacing-big;
    font-size: 16px;
    button {
      width: calc($basic-spacing-medium * 2) !important;
      height: calc($basic-spacing-medium * 2) !important;
      padding: $basic-spacing !important;
    }
  }
  .threshold-amount {
    margin-top: $basic-spacing-medium;
    margin-bottom: $basic-spacing-big;
  }
  .error-message {
    color: var(--s-color-status-error);
  }
}
</style>

<style lang="scss">
$telegram-web-app-width: 500px;
</style>
