# Hashi outgoing transfer recovery

SORA-to-Ethereum transfers require a SORA transfer and a separate Ethereum claim.
`ApprovalsReady` confirms the bridge peers signed the claim; it does not mean
the recipient has received funds on Ethereum.

Open an existing transfer from Bridge history, connect its destination Ethereum
account, and select Ethereum Mainnet. The transaction page offers **Change network
in wallet** when required, followed by **Confirm transaction**. Restoring history
and retrying a claim retain the original SORA transaction and bridge request hashes.

The approved request is authoritative for the Ethereum currency, integer amount,
recipient, request hash, and signatures. `signEthBridgeOutgoingEvm` reconciles the
displayed destination amount from that proof before preparing wallet confirmation.
It must not derive a claim amount from a current denomination multiplier or stale
local `amount2`. Asset-ID proofs, including current XOR requests, use the shared
bridge's `receiveBySidechainAssetId`; legacy token-address proofs retain their
appropriate contract route. Mismatched currency, recipient, or request identifiers
are rejected before submission.

`getOutgoingClaimStatus` reads the configured Ethereum chain through the connected
wallet without requesting a signature. It checks `used(requestHash)` on the
configured bridge contracts and compares mined and pending account nonces using
uncached JSON-RPC. An unclaimed request with no pending account transaction can
reach confirmation even when the explorer is unavailable. Consumed or pending
state cannot be overridden by an empty or stale explorer result. Inconclusive
reads fall back to transaction discovery; persistent discovery errors expose Retry
while preserving the original SORA evidence.

Persisted Ethereum submission fingerprints take precedence over this shortcut.
They continue read-only discovery after an ambiguous wallet response. Known
Ethereum transaction hashes are not erased by missing explorer records, and fresh
history searches prefer a successful claim over failed duplicate attempts. The
existing submission lock serializes wallet broadcasts across tabs.

## Validator signing delay

SORA v2 mainnet spec 142 sets the runtime constant `ethBridge.outgoingApprovalDelayMs` to 120,000 ms.
Each bridge peer's offchain worker waits at least that long, counted from its own first eligible
run for the request, before it signs an outgoing transfer. Until then the transfer stays
`SORA_PENDING`, which used to look like a stalled transfer.

The transaction page shows a **Security delay** notice while the row is an outgoing Hashi
transfer in `SORA_PENDING`, its SORA extrinsic is not known to have failed or to have an unknown outcome (SDK status
`error`, `invalid`, `usurped`, `dropped` or `finalitytimeout`), the row is not in a failed state, the node is connected, and the runtime
the wallet has loaded has a delay of at least one second: "Bridge validators wait at least
{seconds} seconds before they sign an outgoing transfer." `{seconds}` is the delay in whole
seconds, rounded down.

- The notice states the runtime's general rule only. It shows no countdown, no progress and no
  block, and it does not say that this transfer is registered, finalized or being signed. The
  page's existing status line, Retry and recovery controls are unchanged.
- `EthBridgeApi.getOutgoingApprovalDelayMs()` reads the constant from the connected API object's
  loaded metadata. It makes no RPC request and never throws; it returns 0 without an API, without
  the constant, or for a value that is not a positive safe integer.
- `useEthBridgeApprovalDelay` makes no provider request and reads no chain state or saved
  history; it starts no subscription and no timer. Its only extra work is in memory: the computed
  value, the decoded constant and the two translated strings. It re-reads the constant when the
  row, the connection flag or the wallet's block number changes. A reconnect or node switch
  toggles the connection flag, and a runtime upgrade shows with the next wallet block update. So
  the notice cannot change signing, submission, tracking, receipts or recovery.
- A row that history restoration left in `SORA_PENDING` after its request was frozen, failed or
  completed on chain still shows the notice until the tracker updates the row. The notice says
  nothing about such a row's outcome.

Regression coverage lives in `tests/unit/utils/bridge/eth`,
`tests/unit/lib/substrate/sdk/bridgeProxy/eth`, `tests/unit/stores/bridge/index.spec.ts`,
`tests/unit/composables/useEthBridgeApprovalDelay.spec.ts` (when the notice shows, and that it
reads only the metadata constant), and the BridgeTransaction page suites. Unit tests mock wallet,
chain, and explorer responses; they never submit financial transactions or depend on network
services.
