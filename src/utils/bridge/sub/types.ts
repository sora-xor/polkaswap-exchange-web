export enum SubTransferType {
  SoraParachain = 'SoraParachain',
  Relaychain = 'Relaychain',
  Parachain = 'Parachain',
  Standalone = 'Standalone',
}

/** Fixed recovery diagnostics, independent of the connected wallet or its provider. */
export const SubBridgeReconciliationErrorCode = {
  Failed: 'SUB_BRIDGE_REQUEST_FAILED',
  Refunded: 'SUB_BRIDGE_REQUEST_REFUNDED',
  InvalidEndBlock: 'SUB_BRIDGE_REQUEST_INVALID_END_BLOCK',
  SourceEventsIncomplete: 'SUB_BRIDGE_SOURCE_EVENTS_INCOMPLETE',
  TrackingTimeout: 'SUB_BRIDGE_TRACKING_TIMEOUT',
} as const;

export type SubBridgeReconciliationErrorCode =
  (typeof SubBridgeReconciliationErrorCode)[keyof typeof SubBridgeReconciliationErrorCode];
