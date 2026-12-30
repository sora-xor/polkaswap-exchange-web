import { getCurrentScope, onScopeDispose, ref, watch } from 'vue';

/** Resolve each fee review when its dialog closes, including cancellation via v-model or unmount. */
export function useNetworkFeeDialog() {
  const showWarningFeeDialog = ref(false);
  const isWarningFeeDialogConfirmed = ref(false);
  let closed = Promise.resolve();
  let finish: VoidFunction | undefined;

  watch(
    showWarningFeeDialog,
    (open) => {
      if (open) {
        isWarningFeeDialogConfirmed.value = false;
        closed = new Promise<void>((resolve) => {
          finish = resolve;
        });
      } else {
        finish?.();
        finish = undefined;
      }
    },
    { flush: 'sync' }
  );

  if (getCurrentScope()) onScopeDispose(() => finish?.());

  const openWarningFeeDialog = () => {
    showWarningFeeDialog.value = true;
  };

  const closeWarningFeeDialog = () => {
    showWarningFeeDialog.value = false;
  };

  const confirmNetworkFeeWariningDialog = () => {
    isWarningFeeDialogConfirmed.value = true;
    closeWarningFeeDialog();
  };

  /** Only the caller opening this warning may proceed with the decision. */
  async function requestConfirmation(): Promise<boolean> {
    if (showWarningFeeDialog.value) return false;
    openWarningFeeDialog();
    await closed;
    return isWarningFeeDialogConfirmed.value;
  }

  return {
    showWarningFeeDialog,
    isWarningFeeDialogConfirmed,
    openWarningFeeDialog,
    closeWarningFeeDialog,
    confirmNetworkFeeWariningDialog,
    waitOnFeeWarningConfirmation: () => closed,
    requestConfirmation,
  };
}

export type NetworkFeeDialogComposable = ReturnType<typeof useNetworkFeeDialog>;
