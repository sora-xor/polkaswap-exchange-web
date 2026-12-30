import { ref, watch, type Ref } from 'vue';

type UseDialogOptions = {
  emit?: (value: boolean) => void;
  onClose?: () => void;
};

export interface UseDialogResult {
  isVisible: Ref<boolean>;
  setVisible: (value: boolean) => void;
  closeDialog: () => void;
}

/** Mirror the parent's visibility and route local changes to the emitter or a writable model. */
export function useDialogVisibility(
  propVisible: Ref<boolean>,
  { emit, onClose }: UseDialogOptions = {}
): UseDialogResult {
  const isVisible = ref(propVisible.value);

  const setVisible = (value: boolean) => {
    isVisible.value = value;
  };

  watch(propVisible, setVisible);
  watch(isVisible, (value) => {
    if (emit) emit(value);
    else if (propVisible.value !== value) propVisible.value = value;
  });

  const closeDialog = () => {
    onClose?.();
    setVisible(false);
  };

  return { isVisible, setVisible, closeDialog };
}
