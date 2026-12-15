# MOF2 node restoration — 7 November 2026

The user explicitly requested restoring `wss://mof2.sora.org` to Polkaswap's
production node selector. The production configuration now contains both
`wss://ws.mof.sora.org` and `wss://mof2.sora.org`. This supersedes the earlier
single-default-node policy. Existing latency selection and explicit manual
selection remain unchanged; no wallet data migration is required.

Production was saved, independently read back, and purged on 7 November 2026.
The public root and entry JS/CSS matched the new production CID at 01:18 UTC.
All seven public WebKit route checks passed on their first attempts. Focused
validation and deployment verification are complete. Broader regression attempts
were interrupted with failure markers and are not counted as passes.

## Release identity and source

| Configuration | Previous CIDv1 | Candidate CIDv1 |
| --- | --- | --- |
| Production | `bafybeicx4dys6utqk5ll7ncsysaqyfdhn3tpxdil6fvchtpggqu5k44tju` | `bafybeifv4tgzpxnzenmhpjrfg3lmqk6afhiyffvlhiqbyrftevxfxi3ci4` |
| Testnet | `bafybeic5wsqettwkebtlpw3wuw4tjazzufdw6rraglnprozwywlnl7iipu` | `bafybeifwhrcv7vdpiv5nxo435zz42j7hsjadfeydwwyiyympjz4gkhzema` |

Production CIDv0 is `QmaagrgizKtSCyM1wgvHmjWr38WTrfechgVpBNwc8NtBeN`;
testnet CIDv0 is `Qmac2DPqftaP78PaYUh2VdPzRngaR5fxMyDdEZHCpVqj1R`.
The release checkout is `/private/tmp/ps-mof2-restore-release-20261107`.
Evidence is retained under `output/playwright/mof2-restore-20261107`.

The November 1 source was reconstructed from its retained baseline and overlay
archives. All 13,134 reconstructed November 1 source files were checked against
the original SHA-256 manifest. The shared dirty checkout was not used as the publication source.
Store and its payment package, Bots, the other shipped routes, Migration
retirement, and endpoint-bound entitlement availability guards are preserved.

The runtime change is limited to the two production configuration copies.
Application TypeScript/Vue files and dependency declarations are unchanged.
Supporting changes update the documented node policy, current OVH origin
runbook, and browser checker. The checker accepts either approved node while
requiring the currently displayed endpoint to have an active, matching mainnet
genesis response. Buy XOR and Get TS retain their intentional checkout layout
without a footer; their active approved socket still requires matching genesis.
Explicit single-endpoint checks remain strict.

`yarn install --immutable` and the required explicit-origin publisher completed.
Static feature parity passed. Both build manifests contain 929 files; production
and testnet differ only in `env.json`. The exact build source is retained in
`source-evidence.json` and `source-overlay.tar.gz` with the baseline reconstruction
evidence. Three policy test files were updated after building; all 13,133 other
source entries and every built file were rechecked unchanged. That validation-only
delta is retained in `post-build-test-overlay.tar.gz` and
`test-only-dist-preservation.json`.

## Endpoint and origin evidence

Both public nodes returned HTTPS JSON-RPC and CORS preflight 200, WebSocket
upgrade 101, the expected SORA Nexus mainnet genesis, matching runtime 138 /
transaction 134, identical runtime metadata, and the same finalized block hash
at height 28,270,224. MOF2 advanced through finalized height 28,270,227, reported
31 peers and `isSyncing: false`. These are point-in-time checks, retained in
`endpoint-summary.json` and `endpoint-comparison.json`.

The primary node's `shouldHavePeers: false` does not meet the old
`ops:mof:check` expectation; that operational checker is not reported as passed.
Its direct read-only RPC and browser genesis checks did succeed.

Current origin service is the approved OVH host `141.94.30.127`; migration
completed November 6, replacing the historical Mac host. Deployment used the
existing pinned `mofops` SSH helper and offline `pi-ipfs-private.service` repository.
Separate production/testnet CAR transfers matched their SHA-256 hashes, both new
roots were recursively pinned, and full pin integrity passed for all 35 roots,
preserving all 33 prior roots. No service restart or garbage collection occurred.

## Validation and publication

Focused node/configuration and checker validation passed: 166 checker/config
checks, 41 node-policy unit checks, 37 deployment-policy script checks, and
13 translation checks across four files. Seven mocked Bunny-update guard tests
also passed. The full repository regression run continued alongside publication;
it is not represented as a pre-publication pass.

All seven candidate routes passed the unchanged official WebKit requirements:
Swap, Bots, Store, Buy XOR, Get TS, Wallet, and Burn. The selected endpoint had
an active mainnet-genesis response, requested routes retained their mounted UI,
and successful checks had zero failed requests and console errors. Burn retained
its unavailable entitlement state. Three earlier unsuccessful Wallet checks
remain preserved: one connection had not settled, and two reported cancelled
HTTP node probes. The subsequent instrumented serial Wallet run passed, with
both HTTP probes completing in approximately two seconds. The earlier timeout
cause is an inference; their logs lack request-duration evidence.

The origin returned 26 complete matching HTTPS bodies across production and
testnet (4,962,907 bytes), with zero redirects and correct JavaScript/CSS types.
Bunny zone `5860217` (`polkaswap`) was updated only to the new production origin,
with host header `pi.soramitsu.io`. Required flags, exact CSP and origin-header
rules were verified before and after the change. A fresh GET confirmed the save
before the mandatory purge. Safe intent/save/purge receipts are retained.

The public root's `x-ipfs-roots` matched the new production CID, and entry JS/CSS
returned 200 with exact bytes. Before live browser testing, all 374 observed Swap
paths were warmed sequentially and matched the frozen build (7,854,518 bytes),
with no retries, redirects, or failed responses.

The existing user Chrome wallet tab was refreshed after warming. Its node
selector displayed both defaults. MOF2 was selected, the account's asset rows
remained visible, and the footer showed `Node connected`; the endpoint popover
showed `wss://mof2.sora.org` at 860 ms, with block height 28,270,497. No wallet
reset, signing, or transaction occurred. The safe connection-only receipt
contains no account identifier or balances.

All seven public routes (Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn) passed
on their first attempts after purging with their mounted feature UI, verified
active approved node, zero failed requests and zero console errors. Public
Wallet connected to MOF2. The complete public audit matched all 929 manifest
files (42,288,616 bytes), plus initial and final root checks: 931 complete
responses and 42,297,674 bytes, with no redirects, failed responses, or retries.
Both root headers matched the new production CID. Public `env.json` exactly
matched the frozen build and contained both node addresses.

Additional fresh-session screenshots show both default nodes, MOF2 selected,
and the final mounted Swap UI with title `Swap - Polkaswap`. Its final root
matched the new CID and its request/console capture contained zero errors.
This supplemental diagnostic's aggregate result remains false because its
case-sensitive/inert-dialog lookup did not find the Connect Account button;
`live/visual-review.json` records the manual screenshot verification. An earlier
picker-opening timeout is also retained. These supplemental diagnostics are
not substituted for the seven passing official route gates.

The broader `yarn test:unit` retry, isolated `unit-scripts` run, and bounded
archive-evaluator diagnostic were stopped with SIGINT on their exact owned
Vitest processes after the live release and focused checks were complete. All
three runner sessions exited 130 without completion summaries. The unit and
script logs contain failure markers, including a real-history profile result
with a 38,675 ms replay measurement; their exact failure causes are unconfirmed.
Heavy concurrent workstation load was observed, but is not established as the
cause. The bounded archive case likewise did not produce a completed result.
These runs are incomplete/failed validation attempts, not full-suite passes.
No unrelated suite repair, timeout relaxation, failure filter, or application
change was made to obtain a green result. A merge requiring the complete
`yarn test:unit` gate is not qualified by this release record.

All 442 archive-evaluator implementation/test/input files checked against the
retained November 1 manifest were unchanged, and that synthetic fixture does not
use the production MOF node configuration. Separately, the retained November 1
log documents the pre-existing `bot-trading/live-receipt.spec.ts` `node:crypto`
browser import-analysis failure. The eight relevant current suite/configuration,
runner, dependency and Node-pin hashes match that baseline. That historical
failure is not claimed as a confirmed result of the interrupted current run.
See `archive-evaluator-baseline-equivalence.json`,
`baseline-crypto-fixture-equivalence.json`, and the retained raw logs.

This report and the shared checkout's additional historical-host clarification
were written after the build; they do not change its frozen source or published
artifacts. The first full-suite worker exit remains retained and is not
described as a successful run.


The final validation receipt is `FINAL-VALIDATION.json`: 244 focused tests in
five files and 13 translation tests in four files passed. The interrupted broad
logs retained six unit and 29 script failure reporter markers without completed
summaries; the precise causes remain unresolved. Final preservation checked all
13,136 expected source hashes against the frozen build plus the approved three
test edits, and all 929 built files matched their exact sizes and SHA-256 hashes.
No extra built files appeared. All owned test processes have stopped.
