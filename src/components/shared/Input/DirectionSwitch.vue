<template>
  <div class="direction-switch" :style="{ '--turn': turns * 180 + 'deg' }">
    <block-arrival-wave compact />
    <span v-if="turns" :key="turns" class="direction-switch__ring" aria-hidden="true" />
    <s-button
      v-bind="$attrs"
      class="direction-switch__button"
      type="action"
      icon="arrows-swap-90-24"
      data-test-name="switchToken"
      :disabled="disabled"
      @click="reverse"
    />
    <block-arrival-readout />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import BlockArrivalReadout from './BlockArrivalReadout.vue';
import BlockArrivalWave from '@/components/shared/BlockArrivalWave.vue';

/** Share the reversal gesture across Swap and Bridge while keeping the native button focused. */
defineOptions({ inheritAttrs: false });
const props = defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ click: [] }>();
const turns = ref(0);

/** Only the button ring restarts. Dispatch the action immediately, independent of animation timing. */
function reverse(): void {
  if (props.disabled) return;
  turns.value++;
  emit('click');
}
</script>

<style lang="scss" scoped>
.direction-switch {
  display: grid;
  // Keep the time axis left to right in either writing direction.
  direction: ltr;
  grid-template-columns: #{'minmax(0, 1fr)'} auto #{'minmax(0, 1fr)'};
  align-items: center;
  gap: 10px;
  width: 100%;
  margin-block: $inner-spacing-medium;
  color: var(--s-color-theme-accent);

  &__button,
  &__ring {
    grid-area: 1 / 2;
    z-index: 1;
  }

  @media (prefers-reduced-motion: no-preference) {
    &__ring {
      align-self: stretch;
      border-radius: 50%;
      pointer-events: none;
      box-shadow: 0 0 0 1px currentColor;
      opacity: 0;
      animation: radiate 540ms ease-out;
    }

    :deep(.s-button__icon > i) {
      rotate: var(--turn);
      transition:
        rotate 480ms cubic-bezier(0.22, 1.35, 0.4, 1),
        scale 150ms ease-out;
    }

    :deep(button:enabled:active .s-button__icon > i) {
      scale: 0.8;
    }
  }
}

@keyframes radiate {
  from {
    opacity: 0.7;
    scale: 1;
  }
  to {
    scale: 1.65;
  }
}
</style>
