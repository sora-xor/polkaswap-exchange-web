<template>
  <div v-if="infoOnly" v-bind="attrs">
    <slot></slot>
  </div>
  <div v-else-if="inline || inModal" ref="inlineDetails" class="transaction-details-inline" v-bind="attrs">
    <div
      :class="['transaction-details', { visible, disabled }]"
      :aria-expanded="String(visible)"
      v-button
      @click="visible = !visible"
    >
      <slot name="reference">
        <span>{{ t('transactionDetailsText') }}</span>
      </slot>
      <s-icon name="arrows-chevron-bottom-24" size="16px" class="transaction-details-icon"></s-icon>
    </div>
    <div
      ref="panel"
      class="transaction-details-inline-panel"
      :class="{ visible, moving }"
      :inert="visible ? undefined : true"
    >
      <div v-if="visible || moving" class="transaction-details-inline-row">
        <div class="transaction-details-inline-content">
          <slot></slot>
        </div>
      </div>
    </div>
  </div>
  <span v-else v-bind="attrs">
    <s-popover-panel
      v-model:show="visible"
      :visible-arrow="false"
      placement="bottom"
      popper-class="transaction-details-popper"
      trigger="click"
    >
      <template #reference>
        <div :class="['transaction-details', { visible, disabled }]" v-button>
          <slot name="reference">
            <span>{{ t('transactionDetailsText') }}</span>
          </slot>
          <s-icon :name="icon" size="16px" class="transaction-details-icon"></s-icon>
        </div>
      </template>
      <slot></slot>
    </s-popover-panel>
  </span>
</template>

<script lang="ts" setup>
import { computed, inject, nextTick, ref, useAttrs, watch } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { MODAL_API_KEY } from '@/lib/soramitsu-ui/components/Modal/api';

type Props = {
  /** Renders the details content directly without a disclosure trigger. */
  infoOnly?: boolean;
  /** Applies disabled styling and closes currently open details when set. */
  disabled?: boolean;
  /** Expand in place even outside dialogs. Dialogs always keep the card in their own scroll area. */
  inline?: boolean;
};

const props = withDefaults(defineProps<Props>(), {
  infoOnly: true,
  disabled: false,
  inline: false,
});

const attrs = useAttrs();
const inModal = inject(MODAL_API_KEY, null) !== null;
const inlineDetails = ref<HTMLElement | null>(null);
const panel = ref<HTMLElement | null>(null);
const moving = ref(false);
const visible = ref(false);

watch(
  () => props.disabled,
  (isDisabled) => {
    if (isDisabled) {
      visible.value = false;
    }
  }
);

const icon = computed(() => (visible.value ? 'arrows-chevron-top-24' : 'arrows-chevron-bottom-24'));

const { t } = useTranslation();

/** Keep one card through reversals and scroll dialogs only after the row reaches its full height. */
watch(visible, async (open, _, onCleanup) => {
  const element = panel.value;
  if (!element) {
    moving.value = false;
    return;
  }

  let cancelled = false;
  onCleanup(() => {
    cancelled = true;
  });
  moving.value = true;
  await nextTick();
  const transitions = element.getAnimations?.();
  if (transitions?.length) await Promise.allSettled(transitions.map((transition) => transition.finished));
  if (cancelled) return;

  moving.value = false;
  if (inModal && open) {
    inlineDetails.value?.scrollIntoView?.({ block: 'nearest' });
  }
});

defineExpose({
  visible,
});
</script>

<style lang="scss">
.transaction-details-popper.el-popover.el-popper {
  @include popper-content;
  width: min(420px, calc(100vw - 24px));
  min-width: min(420px, calc(100vw - 24px));
  max-width: calc(100vw - 24px);
}
</style>

<style lang="scss" scoped>
.transaction-details {
  display: flex;
  gap: $inner-spacing-tiny;
  margin-top: $inner-spacing-medium;
  align-items: center;
  justify-content: center;

  font-size: var(--s-font-size-extra-small);
  font-weight: 400;
  text-transform: uppercase;

  &:not(.disabled) {
    cursor: pointer;
  }

  &.visible {
    color: var(--s-color-theme-accent);
  }

  &:hover,
  &:focus {
    outline: none;
    color: var(--s-color-theme-accent-hover);

    .transaction-details-icon {
      color: var(--s-color-base-content-secondary);
    }
  }

  &-icon {
    @include icon-styles;
  }
}

.transaction-details-inline {
  width: 100%;
  scroll-margin-block: $inner-spacing-mini $inner-spacing-big;

  .transaction-details.visible .transaction-details-icon {
    transform: rotate(180deg);
  }

  &-panel {
    display: grid;
    grid-template-columns: 100%;
    grid-template-rows: 0fr;
    opacity: 0;

    &.visible {
      grid-template-rows: 1fr;
      opacity: 1;
    }

    // Clip only while moving so the open card keeps its shadow and focus outlines.
    &.moving {
      overflow: hidden;
    }
  }

  &-row {
    min-width: 0;
    min-height: 0;
  }

  &-content {
    @include popper-content;
    box-sizing: border-box;
    width: 100%;
    margin-top: $inner-spacing-small;
  }

  @media (prefers-reduced-motion: no-preference) {
    &-panel {
      transition:
        grid-template-rows var(--ps-motion-panel) var(--ps-motion-ease),
        opacity var(--ps-motion-fast) ease;
    }

    .transaction-details-icon {
      transition:
        color var(--ps-motion-fast) ease,
        transform var(--ps-motion-panel) var(--ps-motion-ease);
    }
  }
}

.transaction-details-inline.info-line-container {
  &,
  .transaction-details-inline-content > :deep(.info-line-container:first-child) {
    margin-top: 0;
    padding-top: 0;
  }

  @include mobile(true) {
    .transaction-details-inline-content {
      padding: $inner-spacing-mini;
    }

    :deep(.info-line) {
      flex-wrap: wrap;
    }
  }
}
</style>
