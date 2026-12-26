<template>
  <span class="wallet-asset-action">
    <s-tooltip
      class="wallet-asset-action__trigger"
      wrapper-tag="span"
      placement="top"
      show-on-focus
      :disabled="ariaExpanded"
    >
      <s-button
        v-bind="$attrs"
        :id="buttonId"
        type="action"
        size="medium"
        primary
        rounded
        :disabled="disabled"
        :aria-label="ariaLabel"
        :aria-expanded="ariaExpanded"
      >
        <s-icon :name="icon" size="24" />
      </s-button>
      <!-- Let the label activate the button once, even inside a dropdown trigger. -->
      <label class="wallet-asset-action__label" :for="buttonId" @click.stop>{{ ariaLabel }}</label>
      <template #content>
        <span role="tooltip">{{ ariaLabel }}</span>
      </template>
    </s-tooltip>
  </span>
</template>

<script setup lang="ts">
import { useId } from 'vue';

defineOptions({ inheritAttrs: false });

/** Use one translated name for the round button, clickable caption and tooltip. */
withDefaults(defineProps<{ icon: string; ariaLabel: string; disabled?: boolean; ariaExpanded?: boolean }>(), {
  ariaExpanded: undefined,
});

const buttonId = useId();
</script>

<style scoped lang="scss">
.wallet-asset-action {
  display: block;
  min-width: 0;
  text-align: center;

  :deep(.wallet-asset-action__trigger) {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  &__label {
    display: block;
    width: 100%;
    padding-top: 8px;
    color: var(--s-color-base-content-primary);
    font-size: var(--s-font-size-mini);
    font-weight: 600;
    line-height: var(--s-line-height-small);
    white-space: normal;
    overflow-wrap: anywhere;
    cursor: pointer;
    -webkit-user-select: none;
    user-select: none;
  }

  button:disabled + &__label {
    color: var(--s-color-base-content-secondary);
    cursor: not-allowed;
  }

  &:hover button:enabled + &__label,
  button:focus-visible + &__label {
    color: var(--s-color-action-text);
  }
}
</style>
