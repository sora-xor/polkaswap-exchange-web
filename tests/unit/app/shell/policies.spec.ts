import { describe, expect, it } from 'vitest';

import { PageNames } from '@/consts';
import { resolveAppMainRouteClass } from '@/app/shell/policies/resolveAppMainRouteClass';
import { resolveDisclaimerVisibilityOnRouteChange } from '@/app/shell/policies/resolveDisclaimerVisibilityOnRouteChange';
import { resolveParentLoadingByConnection } from '@/app/shell/policies/resolveParentLoadingByConnection';
import { resolveProductPopupKey } from '@/app/shell/policies/resolveProductPopupKey';
import { resolveWalletOverlayVisibility } from '@/app/shell/policies/resolveWalletOverlayVisibility';

describe('app shell policies', () => {
  it('normalizes app-main route classes and aliases', () => {
    expect(resolveAppMainRouteClass(undefined)).toBeNull();
    expect(resolveAppMainRouteClass('')).toBeNull();
    expect(resolveAppMainRouteClass('Swap')).toBe('swap');
    expect(resolveAppMainRouteClass('ValidatorsType')).toBe('selectvalidators');
    expect(resolveAppMainRouteClass('ValidatorsSelect')).toBe('selectvalidators');
  });

  it('resolves parent loading from connection bootstrap and transaction state', () => {
    expect(
      resolveParentLoadingByConnection({
        transactionLoading: false,
        nodeConnected: false,
        nodeGateExpired: false,
        hasNodeConfiguration: true,
      })
    ).toBe(true);

    expect(
      resolveParentLoadingByConnection({
        transactionLoading: true,
        nodeConnected: true,
        nodeGateExpired: false,
        hasNodeConfiguration: true,
      })
    ).toBe(true);

    expect(
      resolveParentLoadingByConnection({
        transactionLoading: true,
        nodeConnected: false,
        nodeGateExpired: true,
        hasNodeConfiguration: true,
      })
    ).toBe(false);

    expect(
      resolveParentLoadingByConnection({
        transactionLoading: false,
        nodeConnected: true,
        nodeGateExpired: false,
        hasNodeConfiguration: true,
      })
    ).toBe(false);
  });

  it('keeps the disclaimer locked to swap until the user approves it', () => {
    expect(resolveDisclaimerVisibilityOnRouteChange(false, false, PageNames.Swap)).toBe(true);
    expect(resolveDisclaimerVisibilityOnRouteChange(true, false, PageNames.ExploreFarming)).toBe(false);
    expect(resolveDisclaimerVisibilityOnRouteChange(false, true, PageNames.ExploreFarming)).toBe(false);
    expect(resolveDisclaimerVisibilityOnRouteChange(true, true, PageNames.ExploreFarming)).toBe(true);
  });

  it('derives popup keys and wallet overlay visibility', () => {
    expect(resolveProductPopupKey()).toBe('showSoraMobilePopup');
    expect(resolveProductPopupKey('   ')).toBe('showSoraMobilePopup');
    expect(resolveProductPopupKey('example')).toBe('showExamplePopup');

    expect(resolveWalletOverlayVisibility(true, false)).toBe(true);
    expect(resolveWalletOverlayVisibility(false, false)).toBe(false);
    expect(resolveWalletOverlayVisibility(true, true)).toBe(false);
  });
});
