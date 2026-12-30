<template>
  <dialog-base v-model:visible="visible" class="browser-notification" :title="title">
    <div class="browser-notification-dialog" :class="{ 'browser-notification-dialog--compact': compact }">
      <slot>
        <p class="browser-notification-dialog__info">{{ message }}</p>
      </slot>
      <s-button type="primary" class="s-typography-button--large browser-notification-dialog__btn" @click="agree">
        {{ actionLabel }}
      </s-button>
    </div>
  </dialog-base>
</template>

<script setup lang="ts">
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';

/** Supply a message or use the default slot for an illustrated notice. */
defineProps<{ title?: string; message?: string; actionLabel: string; compact?: boolean }>();
const visible = defineModel<boolean>('visible', { default: false });
const emit = defineEmits<{ close: []; agree: [] }>();

/** Dismissing the dialog only updates visibility. Only the action button signals agreement. */
function agree(): void {
  emit('close');
  visible.value = false;
  emit('agree');
}
</script>

<style lang="scss" scoped>
.browser-notification-dialog {
  @include browser-notification-dialog;

  &--compact {
    justify-content: center;
    align-items: center;
    max-height: 230px;
  }
}
</style>
