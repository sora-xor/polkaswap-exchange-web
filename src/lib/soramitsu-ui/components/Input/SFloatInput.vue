<script setup lang="ts">
import { Comment, Fragment, computed, ref, useSlots, type VNode } from 'vue';

import { useInput, type InputEvents, type InputProps } from './useInput';
import { formatDecimalDisplay } from './amountDisplay';
import { clampDecimalInput } from './amountBounds';

type Delimiters = {
  decimal?: string;
  decimalSeparator?: string;
  thousands?: string;
  thousand?: string;
  thousandSeparator?: string;
  groupSeparator?: string;
};

defineOptions({ name: 'SFloatInput', inheritAttrs: false });

const props = withDefaults(
  defineProps<
    InputProps & {
      size?: string;
      decimals?: number | string;
      max?: number | string;
      min?: number | string;
      hasLocaleString?: boolean;
      /** Group the unfocused display while preserving the canonical decimal model. */
      formatOnBlur?: boolean;
      delimiters?: Delimiters | null;
    }
  >(),
  { type: 'text', placeholder: '', size: 'medium', delimiters: null }
);

const emit = defineEmits<
  InputEvents & {
    keydown: [event: KeyboardEvent];
    keyup: [event: KeyboardEvent];
    keypress: [event: KeyboardEvent];
  }
>();

const slots = useSlots();
const focused = ref(false);
const {
  inputRef: inputElementRef,
  draft,
  nativeAttrs,
  updateValue,
  handleInput: readInput,
  handleChange,
  focus,
  blur,
} = useInput<HTMLInputElement>(props, emit, (value) => (usesNumericModel.value ? sanitizeNumeric(value) : value));

const classes = computed(() => [
  's-input',
  's-input-type',
  's-float-input',
  'neumorphic',
  `s-input--${props.size}`,
  {
    'is-disabled': props.disabled,
    's-disabled': props.disabled,
    'is-readonly': props.readonly,
    's-focused': focused.value,
  },
]);

/** Render slot attributes still supplied by the pool, staking and alert forms. */
const SlotNodes = ({ nodes }: { nodes: VNode[] }) => nodes;
type SlotMap = Record<'top' | 'right' | 'left' | 'bottom' | 'default', VNode[]>;

const legacySlots = computed<SlotMap>(() => {
  const map: SlotMap = { top: [], right: [], left: [], bottom: [], default: [] };

  const appendNode = (node: VNode): void => {
    if (!node || node.type === Comment) return;

    if (node.type === Fragment && Array.isArray(node.children)) {
      for (const child of node.children as VNode[]) {
        appendNode(child);
      }
      return;
    }

    const slotName = node.props?.slot;
    if (slotName === 'top' || slotName === 'right' || slotName === 'left' || slotName === 'bottom') {
      map[slotName].push(node);
    } else {
      map.default.push(node);
    }
  };

  slots.default?.().forEach(appendNode);
  return map;
});

const usesNumericModel = computed(
  () => props.type === 'number' || props.hasLocaleString || props.decimals !== undefined
);
const effectivePlaceholder = computed(() => props.placeholder || (usesNumericModel.value ? '0.0' : ''));

const resolveSeparators = () => {
  // Native number inputs expose a decimal point through the DOM in every locale.
  if (props.type === 'number') return { decimal: '.', thousand: '' };
  const delimiters = props.delimiters ?? {};

  return {
    decimal: delimiters.decimalSeparator ?? delimiters.decimal ?? '.',
    thousand:
      delimiters.groupSeparator ?? delimiters.thousandSeparator ?? delimiters.thousand ?? delimiters.thousands ?? ',',
  };
};

const displayValue = computed(() => {
  if (!props.formatOnBlur && !usesNumericModel.value) return draft.value;
  const { decimal, thousand } = resolveSeparators();
  return formatDecimalDisplay(draft.value, decimal, props.formatOnBlur && !focused.value ? thousand : '');
});

/** Decode locale separators only for DOM edits. The model already uses a decimal point. */
const sanitizeNumeric = (value: string, localized = true): string => {
  const { decimal, thousand } = resolveSeparators();
  let next = value;

  if (localized && thousand) {
    // A single dot can be a keyboard decimal. Keep valid grouped pastes such as 1.234.
    const text = next.trim();
    const decimalPoint =
      thousand === '.' &&
      !text.includes(decimal) &&
      /^[+-]?\d*\.\d*$/.test(text) &&
      !/^[+-]?[1-9]\d{0,2}\.\d{3}$/.test(text);
    if (!decimalPoint) next = next.split(thousand).join('');
  }

  if (localized && decimal && decimal !== '.') {
    next = next.split(decimal).join('.');
  }

  next = next.replace(/\s+/g, '');
  next = next.replace(/[^0-9.+-]/g, '');

  const hasNegative = next.startsWith('-');
  next = next.replace(/[-+]/g, '');
  if (hasNegative) next = `-${next}`;

  const dotIndex = next.indexOf('.');
  if (dotIndex !== -1) {
    next = `${next.slice(0, dotIndex + 1)}${next.slice(dotIndex + 1).replace(/\./g, '')}`;
  }

  if (next.startsWith('.')) {
    next = `0${next}`;
  }
  if (next.startsWith('-.')) {
    next = `-0${next.slice(1)}`;
  }

  const parsedDecimals = Number(props.decimals);
  if (Number.isInteger(parsedDecimals) && parsedDecimals >= 0 && next.includes('.')) {
    const [integerPart, fractionPart = ''] = next.split('.');
    next = `${integerPart}.${fractionPart.slice(0, parsedDecimals)}`;
  }

  if (next === '-' || next === '') return next;

  return clampDecimalInput(next, props.min, props.max);
};

/** Repeated edits at a bound can change the native text without changing Vue's model. */
const handleInput = (event: Event): void => {
  const field = readInput(event);
  if (field.value !== displayValue.value) field.value = displayValue.value;
};

const handleFocus = (event: FocusEvent): void => {
  focused.value = true;
  emit('focus', event);
};

const handleBlur = (event: FocusEvent): void => {
  focused.value = false;
  if (!props.formatOnBlur && usesNumericModel.value) {
    const normalized = sanitizeNumeric(draft.value, false);
    if (normalized !== draft.value) {
      updateValue(normalized);
    }
  }
  emit('blur', event);
};

defineExpose({ focus, blur, inputElementRef, inputComponent: { focus, blur } });
</script>

<template>
  <div :class="[classes, $attrs.class]" :style="$attrs.style">
    <div v-if="$slots.top || legacySlots.top.length" class="s-input__top">
      <slot name="top"><SlotNodes :nodes="legacySlots.top" /></slot>
    </div>

    <div class="s-input__content">
      <span v-if="$slots.left || legacySlots.left.length" class="s-input__left">
        <slot name="left"><SlotNodes :nodes="legacySlots.left" /></slot>
      </span>

      <div class="s-input__input el-input">
        <input
          ref="inputElementRef"
          class="el-input__inner"
          :type="type"
          :value="displayValue"
          :placeholder="effectivePlaceholder"
          :max="max"
          :min="min"
          v-bind="nativeAttrs"
          @input="handleInput"
          @change="handleChange"
          @focus="handleFocus"
          @blur="handleBlur"
          @keydown="emit('keydown', $event)"
          @keyup="emit('keyup', $event)"
          @keypress="emit('keypress', $event)"
        />
      </div>

      <span v-if="$slots.right || legacySlots.right.length || legacySlots.default.length" class="s-input__right">
        <slot name="right"
          ><SlotNodes :nodes="legacySlots.right.length ? legacySlots.right : legacySlots.default"
        /></slot>
      </span>
    </div>

    <div v-if="$slots.bottom || legacySlots.bottom.length" class="s-input__bottom">
      <slot name="bottom"><SlotNodes :nodes="legacySlots.bottom" /></slot>
    </div>
  </div>
</template>

<style lang="scss">
.s-float-input.s-input {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: $basic-spacing;
  padding: $inner-spacing-mini $inner-spacing-medium;
  border-radius: var(--s-border-radius-small);
  background-color: var(--s-color-base-background);
  box-shadow: var(--s-shadow-element);

  &.s-input--mini {
    min-height: var(--s-size-small);
    padding: $basic-spacing #{$inner-spacing-small};
  }

  &.s-input--small {
    min-height: var(--s-size-small);
  }

  &.s-input--medium {
    min-height: var(--s-size-medium);
  }

  &.s-input--big {
    min-height: var(--s-size-big);
    padding: $inner-spacing-medium;
  }

  &.is-disabled,
  &.s-disabled {
    color: var(--s-color-base-content-tertiary);

    .el-input__inner {
      color: inherit;
    }
  }

  .s-input__top,
  .s-input__bottom {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: $basic-spacing;
    min-width: 0;
  }

  .s-input__content {
    display: flex;
    align-items: center;
    min-height: var(--s-size-small);
    gap: $basic-spacing;
  }

  .s-input__left,
  .s-input__right {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    color: var(--s-color-base-content-secondary);
  }

  .s-input__input {
    flex: 1;
    min-width: 0;
  }

  .el-input__inner {
    width: 100%;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--s-color-base-content-primary);
    line-height: var(--s-line-height-small);
    font-size: var(--s-font-size-large);
    font-weight: 700;
    padding: 0;
  }
}
</style>
