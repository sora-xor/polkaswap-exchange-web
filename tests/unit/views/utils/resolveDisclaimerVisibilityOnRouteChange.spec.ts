import { describe, expect, it } from 'vitest';

import { resolveDisclaimerVisibilityOnRouteChange } from '@/app/shell/policies/resolveDisclaimerVisibilityOnRouteChange';
import { PageNames } from '@/consts/navigation';
import { VaultPageNames } from '@/modules/vault/consts';

describe('resolveDisclaimerVisibilityOnRouteChange', () => {
  it('keeps the disclaimer visible only on swap until the user accepts it', () => {
    expect(resolveDisclaimerVisibilityOnRouteChange(false, false, PageNames.Swap)).toBe(true);
    expect(resolveDisclaimerVisibilityOnRouteChange(true, false, PageNames.Swap)).toBe(true);
    expect(resolveDisclaimerVisibilityOnRouteChange(false, false, PageNames.Wallet)).toBe(false);
    expect(resolveDisclaimerVisibilityOnRouteChange(true, false, VaultPageNames.Vaults)).toBe(false);
  });

  it('preserves the current visibility after the user accepts the disclaimer', () => {
    expect(resolveDisclaimerVisibilityOnRouteChange(false, true, PageNames.Wallet)).toBe(false);
    expect(resolveDisclaimerVisibilityOnRouteChange(true, true, PageNames.Wallet)).toBe(true);
  });
});
