<template>
  <div
    :class="['customise-widget-wrapper', { 'customise-widget-wrapper--compact': compact }]"
    @click.stop="toggleVisibility"
  >
    <component
      :is="compact ? 'div' : BaseWidget"
      v-bind="$attrs"
      :title="compact ? undefined : t('customisePageText')"
      class="customise-widget"
    >
      <template v-slot:[contentSlot]>
        <s-popover-panel
          popper-class="customise-widget-popper"
          placement="bottom-end"
          trigger="click"
          v-model:show="visible"
          :visible-arrow="false"
        >
          <template #reference>
            <s-button
              class="customise-button"
              type="action"
              alternative
              size="small"
              :icon="compact ? 'basic-more-vertical-24' : 'basic-settings-24'"
              :aria-label="t('customisePageText')"
              :aria-expanded="visible"
              :title="t('customisePageText')"
              :tooltip="t('customisePageText')"
            />
          </template>

          <div class="customise">
            <div class="customise-title">{{ t('customisePageText') }}</div>

            <div v-for="entry in modelEntries" :key="entry.name" class="customise-options">
              <s-divider></s-divider>
              <div v-for="(value, key) in entry.model" :key="key" class="customise-option">
                <s-switch :model-value="value" @update:model-value="toggle(entry.name, key, $event)" />
                <button type="button" class="customise-option__label" @click="toggle(entry.name, key, !value)">
                  {{ capitalize(labels?.[key] ?? '') }}
                </button>
              </div>
            </div>

            <slot></slot>
          </div>
        </s-popover-panel>
      </template>
    </component>
  </div>
</template>

<script setup lang="ts">
import { capitalize, computed } from 'vue';

import BaseWidget from '@/components/shared/Widget/Base.vue';
import { useTranslation } from '@/composables/useTranslation';
import type { WidgetsVisibilityModel } from '@/types/layout';

type ModelKey = 'widgets' | 'options';

const visible = defineModel<boolean>({ default: false });
const widgets = defineModel<WidgetsVisibilityModel>('widgets', { default: () => ({}) });
const options = defineModel<WidgetsVisibilityModel>('options', { default: () => ({}) });

const props = defineProps<{
  labels?: Record<string, string>;
  /** Renders an accessible icon action that fits even a narrow desktop widget header. */
  compact?: boolean;
}>();

const { t } = useTranslation();
const contentSlot = computed(() => (props.compact ? 'default' : 'filters'));
const modelEntries = computed(() =>
  (
    [
      { name: 'widgets', model: widgets.value },
      { name: 'options', model: options.value },
    ] as const
  ).filter(({ model }) => model && Object.keys(model).length)
);

/** Switches and their text labels replace just one preference. */
function toggle(name: ModelKey, key: string, value: boolean): void {
  const target = name === 'widgets' ? widgets : options;
  if (target.value[key] !== value) target.value = { ...target.value, [key]: value };
}

/** Supports the legacy card trigger while compact buttons use the popover trigger. */
function toggleVisibility(event: PointerEvent): void {
  if (props.compact) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('.customise-button')) return;

  visible.value = !visible.value;
}
</script>

<style lang="scss">
.customise-widget-popper.el-popover.el-popper {
  @include popper-content;
}
</style>

<style lang="scss" scoped>
.customise-widget-wrapper {
  cursor: pointer;

  &--compact {
    display: inline-flex;
    align-items: center;
    flex: 0 0 44px;

    :deep(.customise-widget .customise-button) {
      width: 44px;
      min-width: 44px;
      height: 44px;
      min-height: 44px;
      padding: 0;
    }
  }
}

.customise-widget {
  cursor: pointer;

  :deep(.customise-button) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    min-width: 32px;
    height: 32px;
    min-height: 32px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    box-shadow: none;
    color: var(--s-color-base-content-primary);
  }

  :deep(.customise-button .s-button__icon),
  :deep(.customise-button i[class*='s-icon-']) {
    display: inline-block;
    font-size: 18px;
    line-height: 18px;
    color: inherit;
    opacity: 1;
  }
}

.customise {
  display: flex;
  flex-flow: column nowrap;
  gap: $inner-spacing-small;
  min-width: 240px;

  @include vertical-divider('el-divider', 0);

  &-title {
    font-size: var(--s-font-size-small);
    font-weight: 500;
  }

  &-options {
    display: flex;
    flex-flow: column nowrap;
    gap: $inner-spacing-small;
  }

  &-option {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    gap: $inner-spacing-small;
  }

  &-option__label {
    cursor: pointer;
    border: 0;
    padding: 0;
    margin: 0;
    background: transparent;
    color: var(--s-color-base-content-primary);
    text-align: left;
    font: inherit;
    text-transform: capitalize;
  }

  :deep(.customise-options .el-divider) {
    margin: 0 0 $inner-spacing-small;
  }

  :deep(> .s-button) {
    width: 100%;
    height: 42px;
    border: 0;
    border-radius: 24px;
    background: var(--s-color-base-border-secondary);
    box-shadow: var(--s-shadow-element-pressed);
    text-transform: uppercase;
  }

  :deep(> .s-button .s-button__text) {
    font-weight: 700;
    color: var(--s-color-base-content-quaternary);
    text-transform: uppercase;
  }
}
</style>
