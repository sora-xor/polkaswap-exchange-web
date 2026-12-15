import { describe, expect, it } from 'vitest';

import formSource from '@/features/swap/components/widgets/Form.vue?raw';
import detailsSource from '@/features/swap/components/TransactionDetails.vue?raw';

describe('SwapForm source', () => {
  it('uses symmetric padding without gaps between summary and fee rows', () => {
    const styles = formSource.replace(/\s+/g, ' ');
    expect(styles).toContain(
      ':deep(.swap-protection > .info-line), :deep(.swap-info-container > .info-line) { margin-top: 0; padding-block: $inner-spacing-mini; }'
    );
    expect(styles).not.toMatch(/\.swap-protection \{[^}]*gap:/);
  });

  it('keeps Noir CTA depth and accessible enabled-action colors', () => {
    expect(formSource).toContain("import('@/features/swap/components/Confirm.vue')");
    expect(formSource).toContain("import('@/features/swap/components/LossWarningDialog.vue')");
    expect(formSource).toContain("import('@/features/swap/components/settings/Settings.vue')");
    expect(formSource).toContain(
      'button.el-button.neumorphic.action-button.s-primary:not(:disabled):not(.is-disabled)'
    );
    expect(formSource).toContain('border-color: #ede4e7 !important;');
    expect(formSource).toContain('background-color: var(--s-color-action-fill-hover) !important;');
    expect(formSource).toContain('border-color: #f2eaed !important;');
    expect(formSource).toContain('0 0 6.42111px rgba(247, 84, 163, 0.16) !important;');
    expect(formSource.replace(/\s+/g, ' ')).toContain(
      "[design-system-theme='dark'] .swap-form button.el-button.neumorphic.action-button.s-primary:not(:disabled):not(.is-disabled)"
    );
    expect(formSource).toContain('border-color: #693d81 !important;');
    expect(formSource).toContain('1px 1px 5px #391057');
    expect(formSource).toContain('-1px -1px 5px #9b6fa5 !important;');
    expect(formSource).toContain('background-color: #f754a3 !important;');
    expect(formSource).toContain('border-color: #592d71 !important;');
    expect(formSource).toContain('color: var(--s-color-on-action) !important;');
  });

  it('loads the visible form controls and fee details together for the first render', () => {
    expect(formSource).toContain("import BaseWidget from '@/components/shared/Widget/Base.vue';");
    expect(formSource).toContain("import TokenInput from '@/components/shared/Input/TokenInput.vue';");
    expect(formSource).toContain("import SlippageTolerance from '@/components/shared/Settings/SlippageTolerance.vue';");
    expect(formSource).toContain("import SwapStatusActionBadge from '@/shared/ui/StatusActionBadge.vue';");
    expect(formSource).toContain(
      "import SwapTransactionDetails from '@/features/swap/components/TransactionDetails.vue';"
    );
    expect(detailsSource).toContain("import TransactionDetails from '@/components/shared/TransactionDetails.vue';");
    expect(detailsSource).toContain("import ValueStatusWrapper from '@/components/shared/ValueStatusWrapper.vue';");
  });

  it('bundles the token selector with the swap form to avoid delayed first-open loading', () => {
    expect(formSource).toContain("import SelectToken from '@/components/shared/SelectAsset/SelectToken.vue';");
    expect(formSource).not.toContain(
      "const SelectToken = createAsyncComponent(() => import('@/components/shared/SelectAsset/SelectToken.vue'))"
    );
  });

  it('names icon-only action buttons for assistive technology', () => {
    expect(formSource).toContain(':aria-label="t(\'headerMenu.settings\')"');
    expect(formSource).toContain(':aria-label="t(\'ux.swap.reverseTokens\')"');
  });
});
