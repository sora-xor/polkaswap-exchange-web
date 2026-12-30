import { describe, expect, it } from 'vitest';

import removeLiquidityFormSource from '@/modules/pool/components/RemoveLiquidity/Form.vue?raw';

describe('RemoveLiquidity Form source', () => {
  it('imports the form controls and dialogs directly', () => {
    expect(removeLiquidityFormSource).toContain(
      "import RemoveLiquidityConfirm from '@/modules/pool/components/RemoveLiquidity/Confirm.vue';"
    );
    expect(removeLiquidityFormSource).toContain(
      "import RemoveLiquidityTransactionDetails from '@/modules/pool/components/RemoveLiquidity/TransactionDetails.vue';"
    );
    expect(removeLiquidityFormSource).toContain(
      "import SlippageTolerance from '@/components/shared/Settings/SlippageTolerance.vue';"
    );
    expect(removeLiquidityFormSource).toContain(
      "import NetworkFeeWarningDialog from '@/components/shared/Dialog/NetworkFeeWarning.vue';"
    );
    expect(removeLiquidityFormSource).toContain("import TokenInput from '@/components/shared/Input/TokenInput.vue';");
  });

  it('guards confirmation dismissal with the transaction submission result', () => {
    expect(removeLiquidityFormSource).toContain('const result = await withNotifications(async () => {');
    expect(removeLiquidityFormSource).toMatch(/if \(result\.submitted\) \{\s*confirmDialogVisible\.value = false;/);
  });
});
