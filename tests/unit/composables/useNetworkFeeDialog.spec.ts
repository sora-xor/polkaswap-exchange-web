import { describe, expect, it } from 'vitest';
import { effectScope } from 'vue';

import { useNetworkFeeDialog } from '@/composables/useNetworkFeeDialog';

describe('useNetworkFeeDialog', () => {
  it('supports opening, waiting and closing separately in liquidity forms', async () => {
    const dialog = useNetworkFeeDialog();
    expect(dialog.showWarningFeeDialog.value).toBe(false);
    await dialog.waitOnFeeWarningConfirmation();
    dialog.openWarningFeeDialog();
    expect(dialog.showWarningFeeDialog.value).toBe(true);
    const waiting = dialog.waitOnFeeWarningConfirmation();
    dialog.closeWarningFeeDialog();
    await waiting;
    expect(dialog.showWarningFeeDialog.value).toBe(false);
    expect(dialog.isWarningFeeDialogConfirmed.value).toBe(false);
  });

  it('honors confirm after the dialog emits its visibility update and resets on reopen', async () => {
    const dialog = useNetworkFeeDialog();
    const first = dialog.requestConfirmation();
    await expect(dialog.requestConfirmation()).resolves.toBe(false);
    dialog.showWarningFeeDialog.value = false;
    dialog.confirmNetworkFeeWariningDialog();
    await expect(first).resolves.toBe(true);

    const next = dialog.requestConfirmation();
    expect(dialog.isWarningFeeDialogConfirmed.value).toBe(false);
    dialog.showWarningFeeDialog.value = false;
    await expect(next).resolves.toBe(false);
  });

  it('cancels the pending review when its owner unmounts', async () => {
    const scope = effectScope();
    const result = scope.run(() => useNetworkFeeDialog().requestConfirmation());
    scope.stop();
    await expect(result).resolves.toBe(false);
  });
});
