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

When the runtime exposes the `ethBridge.outgoingApprovalDelayMs` constant (SORA spec 142 sets
120 s), each bridge peer waits that long before signing an outgoing request. Peers start that
timer only once the request's block is finalized. While a transfer waits for approvals in
`SORA_PENDING`, the transaction page can show a **Security delay** panel so the wait does not
look like a stalled transfer. The panel is display only: `useEthBridgeApprovalDelay` reads the
chain and saved history and writes nothing. Signing, submission, tracking, failure handling,
saved history, the history store and Get TS / Buy XOR are the production code; `src/utils`,
`src/stores`, `src/features/misc`, `src/app`, `src/components` and the wallet library are
unchanged by it.

- **When it shows.** Only for an outgoing Hashi transfer in `SORA_PENDING` with a request hash,
  on a runtime with the constant, once the request's `requestSubmissionHeight` is known, and
  only on a fresh `Pending` reading of `ethBridge.requestStatuses` for that request. A reading
  is fresh while all of these hold: it was taken on the current request, node API object and
  runtime version; it is no more than two blocks older than the node's latest best block; every
  best block reported since extends the previous one (a lower block, another block at the same
  height or a block on another parent withdraws it until a new reading arrives); and the block
  it was read at arrived less than 30 s ago (monotonic clock, so the panel also hides when the
  node stops reporting blocks or a read is slow). Anything else hides the panel: a missing
  entry, an unrecognised value, a failed, late or stale read, any other status
  (`ApprovalsReady`, `Frozen`, `Done`, `Failed`, `Broken`), a lost block stream and a
  disconnected node. `toHuman()` renders `Failed` and `Broken` as one-key objects such as
  `{ "Failed": "Other" }`; the composable reads the variant name itself.
- **What it shows.** Every state names the block it was read at: "Pending at block N".
  - Until the request's block is seen finalized: no time estimate, an indeterminate bar and
    "Waiting for the transfer's block to be finalized". Finality is checked by reading
    `requestSubmissionHeight` at the hash of a finalized block at or above the registration
    height: a positive value there means the request is in finalized state.
  - Then: a bar, "About m:ss left" and "Bridge validators wait at least 120 seconds before they
    sign an outgoing transfer." The estimate is the 120 s delay plus a fixed 30 s allowance (for
    peers that see finality later than the page, and for the signatures to reach a block),
    counted from the best block at which the page first saw the request's block finalized. It
    counts best blocks at 6 s each but never faster than the monotonic clock between those
    blocks' arrival, so blocks that arrive in a burst cannot shorten it. It cannot be less than
    the time until the peers can sign; it can be more (a page opened after finality counts the
    full wait from its own first block).
  - After the estimate: an indeterminate bar and "Still waiting for bridge approval". This says
    only that the request was still `Pending` at the named block; it does not show whether
    signatures are missing or whether peers are working on the request. 20 blocks (about
    2 minutes) later the panel stops reading and hides, as production shows no panel.
- **Request hash.** The page row's own `hash` is used when it has one. The SDK can save a new
  request hash before the page's copy of history is refreshed, so for a row without a hash the
  panel reads the saved SDK history snapshot with `AccountStorage.peek` and takes the row with
  the same id, only if it is the same outgoing transfer and the value is a 32-byte hex hash.
  `peek` returns the current namespace's value or else a legacy namespace's value as stored; it
  never migrates, writes or removes a key, dispatches no event and leaves the SDK's history cache
  alone. (`getHistory`, the `history` getter and `AccountStorage.get` can copy a legacy value to
  the current key, remove the legacy key and replace the cache, so the panel never calls them.)
  The lookup runs only while the node is connected and its runtime has the delay, at most 8
  times per row and page activation, 1, 2, 4, 8, 16, 32 and 32 wallet block updates apart, and
  never again once the hash is found. The panel never refreshes or calls the history store and
  emits nothing that other rows or pages observe.
- **Blocks and pinned reads.** Every block the panel uses comes from its own subscriptions to
  the current node API object's best and finalized heads (`chain_subscribeNewHeads`,
  `chain_subscribeFinalizedHeads`). The wallet store's block number only prompts re-checks;
  after a node switch it still holds the previous node's last block, so it is never used as a
  height. Until the API reports a block, nothing is read or shown. The registration height and
  the status are read in the state of the best block the panel attributes them to, and the
  finality check in the state of a finalized block (`EthBridgeApi.getRequestSubmissionHeightAt`
  and `getRequestStatusAt`: `api.at(blockHash)` and then the storage query, i.e.
  `state_getStorage` with the block hash). Polkadot.js shares an outstanding RPC request between
  callers with the same method and parameters; because the panel's reads name a block hash,
  they are never shared with the trackers' or history restoration's latest-state reads
  (`getRequestStatus`, `subscribeOnRequestStatus`), and a delayed or failed panel read cannot
  reach them. The page keeps one pair of head subscriptions per connection: replaced when the API
  object changes and released on a disconnect, when the panel has nothing more to read, and
  when the page closes. A failed stream is not subscribed again until the connection changes.
- **Sources and budgets.** A _source_ is one request hash for one page row on one node API
  object and runtime version. What the panel has read and spent for a source is kept for the
  page activation: a source that goes away (the row leaves `SORA_PENDING`, a disconnect, another
  row) and comes back continues with the same budget. A replaced API object or a new runtime
  version is a new source. Replies that arrive after the page is closed are ignored, and a
  reopened page needs its own `Pending` reading before it shows.
- **Reads per page activation.** Per source, worst case:
  - `outgoingApprovalDelayMs`: loaded metadata, no RPC; once per API object and runtime version.
  - Head subscriptions: one best and one finalized head subscription per connection.
  - Saved history: at most 8 local snapshot reads per row while it has no hash of its own.
  - `requestSubmissionHeight` at a best block: one at a time until known; a failed or zero read
    is retried 1, 2, 4, 8, 16, 32 and 32 blocks later; at most 8 reads.
  - `requestSubmissionHeight` at a finalized block (the finality check): one at a time once a
    finalized block reaches the height, until found, with the same back-off; at most 8 reads.
  - `requestStatuses` at a best block: only after the height is known and the best block has
    reached it, one read at a time, at most once per new best block number. Before finality is
    seen, only while the best block is within the registration height + 20 (otherwise the
    panel stops and hides); after it, only while the best block is within
    `start + ceil((delay + 30 s) / 6 s) + 20`, where `start` is at most 20 blocks after the
    registration height. With the 120 s delay that is at most 21 + 45 = 66 reads (about 48 when
    finality takes two blocks). A missing,
    unrecognised or failed read backs off like the height and 8 in a row stop the reads; a
    status that never returns to `Pending` on spec 142 stops them at once.
  - Each pinned read is one `state_getStorage` request. Polkadot.js first resolves the type
    registry for a block hash it has not seen with `chain_getHeader` and
    `state_getRuntimeVersion` (at most two small requests per pinned read), and downloads
    metadata only for a runtime version the API object does not know yet (around a runtime
    upgrade).
  - One timer at a time (the 30 s freshness check), cleared when the page closes.

  So one page activation adds at most 8 + 8 + 66 = 82 pinned storage reads per source (at most
  three RPC requests each) to the reads the bridge tracker already makes; the tracker's own reads
  are unchanged.

Regression coverage lives in `tests/unit/utils/bridge/eth`,
`tests/unit/lib/substrate/sdk/bridgeProxy/eth`, `tests/unit/lib/substrate/sdk/accountStorage.spec.ts`,
`tests/unit/stores/bridge/index.spec.ts`, `tests/unit/composables/useEthBridgeApprovalDelay.spec.ts`
(the panel's display rules, finality, pinned reads, the side-effect-free hash lookup, block
attribution, freshness, the budgets, back-off, connection changes and reopening),
`tests/unit/composables/useEthBridgeApprovalDelay.sdk.spec.ts` (the panel on the real
`EthBridgeApi` and `AccountStorage` over an rpc-core-like memoised transport: no shared requests
with latest-state reads, also across page close, and no storage writes for a legacy-only row),
`tests/unit/utils/bridge/eth/approvalDelayRequestHash.spec.ts` (the production reducer and the
panel together), and the BridgeTransaction page suites. Unit tests mock wallet, chain, and
explorer responses; they never submit financial transactions or depend on network services.
