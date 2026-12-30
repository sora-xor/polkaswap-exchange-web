import { describe, expect, it } from 'vitest';

import { BridgeNextAction, resolveBridgeNextAction } from '@/features/bridge/pages/bridgePage.actions';

const ready = {
  areAccountsConnected: true,
  isSubBridgeReady: true,
  isValidNetwork: true,
  isAssetSelected: true,
  isAssetSelectionAvailable: true,
  isTxConfirmDisabled: false,
};

describe('bridge page primary action', () => {
  it.each([
    ['valid transfer', {}, BridgeNextAction.Confirm],
    ['disconnected account', { areAccountsConnected: false }, BridgeNextAction.Ignore],
    ['unready Substrate network', { isSubBridgeReady: false, isValidNetwork: false }, BridgeNextAction.Ignore],
    ['stale guided transfer', { fundingPreparationBlocked: true }, BridgeNextAction.Ignore],
    [
      'guided network change',
      { fundingPreparationBlocked: true, isValidNetwork: false },
      BridgeNextAction.ChangeNetwork,
    ],
    [
      'network change before token selection',
      { isValidNetwork: false, isAssetSelected: false, isTxConfirmDisabled: true },
      BridgeNextAction.ChangeNetwork,
    ],
    ['choose token', { isAssetSelected: false, isTxConfirmDisabled: true }, BridgeNextAction.SelectAsset],
    ['unavailable selector', { isAssetSelected: false, isAssetSelectionAvailable: false }, BridgeNextAction.Ignore],
    ['invalid transfer', { isTxConfirmDisabled: true }, BridgeNextAction.Ignore],
  ] as const)('resolves %s', (_case, state, action) => {
    expect(resolveBridgeNextAction({ ...ready, ...state })).toBe(action);
  });
});
