import { computed, ref, shallowRef, useAttrs, watch, type EmitFn } from 'vue';

export type InputProps = {
  modelValue?: string | number | null;
  value?: string | number | null;
  type?: string;
  placeholder?: string;
  disabled?: boolean;
  readonly?: boolean;
  maxlength?: number | string;
  minlength?: number | string;
  tabindex?: number | string;
  autocomplete?: string;
};

export type InputEvents = {
  'update:modelValue': [value: string];
  change: [value: string];
  focus: [event: FocusEvent];
  blur: [event: FocusEvent];
};

/** Keep local edits until the parent changes its value. An explicit null model clears a legacy value. */
export function useInput<T extends HTMLInputElement | HTMLTextAreaElement>(
  props: InputProps,
  emit: EmitFn<InputEvents>,
  normalize: (value: string) => string = (value) => value
) {
  const attrs = useAttrs();
  const inputRef = shallowRef<T | null>(null);
  const draft = ref('');
  watch(
    () => String((props.modelValue === undefined ? props.value : props.modelValue) ?? ''),
    (value) => {
      draft.value = value;
    },
    { immediate: true }
  );

  const nativeAttrs = computed(() => {
    const { class: _class, style: _style, ...rest } = attrs;
    const { disabled, readonly, maxlength, minlength, tabindex, autocomplete } = props;
    return { ...rest, disabled, readonly, maxlength, minlength, tabindex, autocomplete };
  });

  /** Update even without a v-model listener, including repeated edits at a numeric bound. */
  function updateValue(value: string) {
    draft.value = value;
    emit('update:modelValue', value);
  }

  /** Return the edited field so a formatted input can immediately restore its displayed text. */
  function handleInput(event: Event) {
    const field = event.target as T;
    updateValue(normalize(field.value));
    return field;
  }

  const handleChange = (event: Event) => emit('change', normalize((event.target as T).value));
  const focus = () => inputRef.value?.focus();
  const blur = () => inputRef.value?.blur();

  return { inputRef, draft, nativeAttrs, updateValue, handleInput, handleChange, focus, blur };
}
