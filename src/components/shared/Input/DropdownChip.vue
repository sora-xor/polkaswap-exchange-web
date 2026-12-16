<template>
  <component
    :is="kind === 'disclosure' ? 'summary' : 'span'"
    class="dropdown-chip"
    :class="{ 'dropdown-chip--token': kind === 'token' }"
  >
    <slot />
    <s-icon class="dropdown-chip__icon" name="chevron-down-rounded-16" size="18" aria-hidden="true" />
  </component>
</template>

<script setup lang="ts">
/** Wrap a native select, or pass the label of a details disclosure. The native control owns focus and clicks. */
defineProps<{ kind: 'select' | 'token' | 'disclosure' }>();
</script>

<style scoped lang="scss">
.dropdown-chip {
  --chip-inset: 10px;
  --chip-gap: 8px;
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: var(--chip-gap);
  min-width: 0;
  min-height: 48px;

  &__icon {
    position: absolute;
    inset-inline-end: var(--chip-inset);
    color: var(--s-color-base-content-secondary);
    pointer-events: none;
  }
}

summary.dropdown-chip,
.dropdown-chip > :slotted(select) {
  box-sizing: border-box;
  padding-block: 0;
  padding-inline: 14px calc(var(--chip-inset) + 18px + var(--chip-gap));
  border: 0;
  border-radius: var(--s-border-radius-small);
  background: var(--s-color-utility-body);
  box-shadow: var(--s-shadow-element-pressed);
  color: var(--s-color-base-content-primary);
  font-family: inherit;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
}

.dropdown-chip > :slotted(select) {
  flex: 1 1 auto;
  min-width: 0;
  min-height: inherit;
  appearance: none;
  -webkit-appearance: none;
}

.dropdown-chip--token > :slotted(select) {
  font-size: var(--s-font-size-big, 18px);
  font-weight: 800;
}

.dropdown-chip > :slotted(select:disabled) {
  background: var(--s-color-action-disabled-fill);
  color: var(--s-color-on-action-disabled);
  box-shadow: none;
  cursor: not-allowed;
}

summary.dropdown-chip {
  list-style: none;

  &::-webkit-details-marker {
    display: none;
  }
}

details[open] > summary.dropdown-chip {
  box-shadow: var(--s-shadow-element);

  .dropdown-chip__icon {
    transform: rotate(180deg);
  }
}
</style>
