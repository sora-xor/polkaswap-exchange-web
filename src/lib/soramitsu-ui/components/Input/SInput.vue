<script setup lang="ts">
import { computed } from 'vue';

import { useInput, type InputEvents, type InputProps } from './useInput';

defineOptions({ name: 'SInput', inheritAttrs: false });

const props = withDefaults(defineProps<InputProps & { prefix?: string; suffix?: string; clearable?: boolean }>(), {
  type: 'text',
  placeholder: '',
  prefix: '',
  suffix: '',
});
const emit = defineEmits<InputEvents>();
const { inputRef, draft, nativeAttrs, updateValue, handleInput, handleChange, focus, blur } = useInput<
  HTMLInputElement | HTMLTextAreaElement
>(props, emit);
const isTextarea = computed(() => props.type === 'textarea');

const normalizedIconClass = (icon: string): string => {
  if (!icon) return '';
  if (icon.includes(' ')) return icon;
  if (icon.startsWith('s-icon-') || icon.startsWith('el-icon-')) return icon;
  return `s-icon-${icon}`;
};

function clearValue(): void {
  if (props.disabled || props.readonly) return;
  updateValue('');
}

defineExpose({ focus, blur, inputRef });
</script>

<template>
  <div
    class="s-input"
    :class="[$attrs.class, { 'is-disabled': disabled, 'is-readonly': props.readonly, 's-input-textarea': isTextarea }]"
    :style="$attrs.style"
  >
    <div class="s-input__content">
      <span v-if="$slots.left" class="s-input__left">
        <slot name="left" />
      </span>

      <span v-if="$slots.prefix || prefix" class="s-input__prefix el-input__prefix">
        <slot name="prefix">
          <i :class="normalizedIconClass(prefix)" />
        </slot>
      </span>

      <div class="s-input__input" :class="isTextarea ? 'el-textarea' : 'el-input'">
        <component
          :is="isTextarea ? 'textarea' : 'input'"
          ref="inputRef"
          :value="draft"
          :class="isTextarea ? 'el-textarea__inner' : 'el-input__inner'"
          :type="isTextarea ? undefined : type"
          :placeholder="placeholder"
          v-bind="nativeAttrs"
          @input="handleInput"
          @change="handleChange"
          @focus="emit('focus', $event)"
          @blur="emit('blur', $event)"
        />
      </div>

      <span v-if="$slots.suffix || suffix" class="s-input__suffix el-input__suffix">
        <slot name="suffix">
          <i :class="normalizedIconClass(suffix)" />
        </slot>
      </span>

      <button
        v-if="clearable && draft"
        class="s-input__clear"
        type="button"
        :disabled="disabled || props.readonly"
        @click="clearValue"
      >
        x
      </button>

      <span v-if="$slots.right || $slots.default" class="s-input__right">
        <slot name="right">
          <slot />
        </slot>
      </span>
    </div>
  </div>
</template>

<style lang="scss">
.s-input {
  width: 100%;
  border-radius: var(--s-border-radius-small, 16px);
  background-color: var(--s-color-utility-body, #f3f1f4);
  box-shadow:
    inset 1px 1px 2px rgba(255, 255, 255, 0.9),
    inset -1px -1px 2px rgba(174, 174, 192, 0.2);
  color: var(--s-color-base-content-primary);

  &.is-disabled {
    opacity: 0.6;
    cursor: default;
  }

  .s-input__content {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--s-size-small, 40px);
    padding: 0 12px;
  }

  .s-input__input {
    flex: 1;
    min-width: 0;
  }

  .el-input__inner,
  .el-textarea__inner {
    width: 100%;
    border: 0;
    outline: 0;
    background: transparent;
    color: inherit;
    font-size: var(--s-font-size-small);
    line-height: var(--s-line-height-base);
    padding: 0;
  }

  .el-textarea__inner {
    min-height: 80px;
    resize: vertical;
    padding: 8px 0;
  }

  .el-input__inner::placeholder,
  .el-textarea__inner::placeholder {
    color: var(--s-color-base-content-tertiary);
  }

  .s-input__prefix,
  .s-input__suffix,
  .s-input__left,
  .s-input__right {
    display: inline-flex;
    align-items: center;
    color: var(--s-color-base-content-tertiary);
    flex-shrink: 0;
  }

  .s-input__clear {
    border: 0;
    background: transparent;
    padding: 0;
    color: var(--s-color-base-content-tertiary);
    cursor: pointer;
  }
}
</style>
