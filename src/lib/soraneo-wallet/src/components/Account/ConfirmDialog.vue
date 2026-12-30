<template>
  <dialog-base
    v-model:visible="isVisible"
    :title="t('desktop.dialog.confirmTitle')"
    class="confirm-dialog"
    append-to-body
    @close="emit('close')"
  >
    <s-form class="confirm-dialog__form" @submit.prevent="!disabled && emit('confirm', credential)">
      <wallet-account :polkadot-account="account"></wallet-account>
      <password-input v-if="isVisible && !passphrase" v-model="password" :disabled="loading" autofocus></password-input>
      <account-signature-option v-if="withTimeout" with-hint></account-signature-option>
      <s-button
        type="primary"
        native-type="submit"
        class="confirm-dialog__button"
        :disabled="disabled"
        :loading="loading"
      >
        {{ confirmButtonText || t('confirmText') }}
      </s-button>
    </s-form>
  </dialog-base>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';

import { useTranslation } from '@/composables/useTranslation';

import DialogBase from '../DialogBase.vue';
import PasswordInput from '../Input/Password.vue';

import AccountSignatureOption from './Settings/SignatureOption.vue';
import WalletAccount from './WalletAccount.vue';

import type { PolkadotJsAccount } from '../../types/common';

const props = defineProps<{
  account?: Nullable<PolkadotJsAccount>;
  loading?: boolean;
  withTimeout?: boolean;
  passphrase?: Nullable<string>;
  confirmButtonText?: string;
}>();
const emit = defineEmits<{ close: []; confirm: [password: string] }>();
const isVisible = defineModel<boolean>('visible', { default: false });
const { t } = useTranslation();

const password = ref('');
const credential = computed(() => props.passphrase || password.value);
const disabled = computed(() => !isVisible.value || props.loading || !credential.value);

// Closing also unmounts the input so its visibility toggle and autofocus reset on each open.
watch(isVisible, (visible) => {
  if (!visible) password.value = '';
});
</script>

<style lang="scss" scoped>
.confirm-dialog {
  &__form {
    display: flex;
    flex-flow: column nowrap;
    gap: $basic-spacing-medium;
  }

  &__button {
    width: 100%;
  }
  .eye-icon {
    color: var(--s-color-base-content-tertiary);
    &:hover {
      cursor: pointer;
    }
  }
}
</style>
