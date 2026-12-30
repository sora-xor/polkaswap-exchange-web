<template>
  <dialog-base
    v-model:visible="isVisible"
    :title="t('account.rename')"
    append-to-body
    class="account-rename-dialog"
    @close="emit('close')"
  >
    <s-form class="account-rename-dialog__form" @submit.prevent="!disabled && emit('confirm', prepared)">
      <wallet-account :polkadot-account="account"></wallet-account>
      <s-input
        v-model="value"
        type="text"
        :placeholder="t('desktop.accountName.placeholder')"
        :minlength="MINLENGTH"
        :disabled="loading"
      ></s-input>
      <s-button
        type="primary"
        native-type="submit"
        class="account-rename-dialog__button"
        :disabled="disabled"
        :loading="loading"
      >
        {{ t('confirmText') }}
      </s-button>
    </s-form>
  </dialog-base>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';

import { useTranslation } from '@/composables/useTranslation';

import DialogBase from '../DialogBase.vue';

import WalletAccount from './WalletAccount.vue';

import type { PolkadotJsAccount } from '../../types/common';

const props = defineProps<{ account?: Nullable<PolkadotJsAccount>; loading?: boolean }>();
const emit = defineEmits<{ close: []; confirm: [name: string] }>();
const isVisible = defineModel<boolean>('visible', { default: false });
const { t } = useTranslation();

const MINLENGTH = 3;
const value = ref('');
const prepared = computed(() => value.value.trim());
const disabled = computed(() => !isVisible.value || props.loading || prepared.value.length < MINLENGTH);

watch(isVisible, (visible) => {
  if (!visible) value.value = '';
});
</script>

<style lang="scss" scoped>
.account-rename-dialog {
  &__form {
    display: flex;
    flex-flow: column nowrap;
    gap: $basic-spacing-medium;
  }

  &__button {
    width: 100%;
  }
}
</style>
