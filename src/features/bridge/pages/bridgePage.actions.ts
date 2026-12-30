export enum BridgeNextAction {
  Ignore = 'ignore',
  ChangeNetwork = 'changeNetwork',
  SelectAsset = 'selectAsset',
  Confirm = 'confirm',
}

interface BridgeNextActionState {
  areAccountsConnected: boolean;
  isValidNetwork: boolean;
  isSubBridgeReady: boolean;
  isAssetSelected: boolean;
  isAssetSelectionAvailable: boolean;
  isTxConfirmDisabled: boolean;
  fundingPreparationBlocked?: boolean;
}

/**
 * Resolves the action behind the bridge primary CTA so every button-styled state
 * either performs a user-visible action or is rendered disabled.
 */
export const resolveBridgeNextAction = (state: BridgeNextActionState): BridgeNextAction => {
  if (!state.areAccountsConnected || !state.isSubBridgeReady) return BridgeNextAction.Ignore;
  if (!state.isValidNetwork) return BridgeNextAction.ChangeNetwork;
  if (state.fundingPreparationBlocked) return BridgeNextAction.Ignore;
  if (!state.isAssetSelected && state.isAssetSelectionAvailable) return BridgeNextAction.SelectAsset;
  if (!state.isAssetSelected) return BridgeNextAction.Ignore;
  if (state.isTxConfirmDisabled) return BridgeNextAction.Ignore;
  return BridgeNextAction.Confirm;
};
