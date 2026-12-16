# Entitlement availability guard — 1 November 2026

Status: **published and live verified**. The five required routes and the Burn
page pass the official WebKit checks with zero failed requests and zero console
errors. The public root serves production CID
`bafybeicx4dys6utqk5ll7ncsysaqyfdhn3tpxdil6fvchtpggqu5k44tju`
(`QmUFh7sFKhQpsPXLwPQyQXZWiZUrJef6JZStYXf1jeUL4k`). The paired testnet root is
`bafybeic5wsqettwkebtlpw3wuw4tjazzufdw6rraglnprozwywlnl7iipu`
(`QmUeSNXy8Nr6Do5gbMWkRWwL6mdsqBRwHgELExuuqLCMbJ`).

## Behavior

Points, referral scoring, burn claims and TS estimates require a fresh,
network-only capability from the same captured indexer client and endpoint.
Mainnet recovery requires full-recovery mode, the approved policy and owner or
receipt evidence. Multi-query calculations recheck admission before publishing
results. Missing, malformed, errored, revoked or stats-only capability responses
show unavailable information and cannot enter cached, local-history, raw-query,
hint or RPC entitlement fallbacks.

The capability gate does not certify historical reconstruction. The current
backend has no affirmative complete-history certification and therefore does
not authorize entitlements. Ordinary on-chain burns remain available without
display statistics. Unknown account-creation statistics remain unavailable
while other network statistics remain usable. Explicit matching nonmainnet
legacy capabilities can be accepted, but older testnet APIs missing the
capability query also show unavailable estimates.

The live Burn check verifies the unavailable notice, dashes for dynamic TS
totals, hidden global/account claim totals and preserved ordinary burn controls.
This browser observation uses a disconnected wallet; mocked integration tests
cover connected-owner checks, fallback suppression, stale totals and revocation.

## Exact source and retained evidence

The source is `/private/tmp/ps-entitlement-capabilities-release-20261101`, based on
the exact previously shipped Migration-retirement release
`bafybeidl5t63m33xxxpaxeaovsidxvxykh74iuxh75bqyggenawqloso2q`. All 13,127 baseline
files were verified and remain unchanged. The candidate contains 13,134 files:
39 changed, seven added and no removals. Dependencies and locale catalogs are
unchanged. The shipped Store, Bots, Buy XOR, Get TS and other routes are retained,
including the existing static feature-parity baseline and page bindings.

The source manifest SHA-256 is
`390bc01d76d4ac4df59c6a86ddf9e38caf4aefb71334367d2f09a1d4719eb904`.
The retained 46-file overlay SHA-256 is
`6a6ee2133493bf7937374e0964b85c0200f471a4b279f7a594c7c800090230d7`.
The verified baseline and overlay reconstruct every candidate source file.
The exact dist manifest SHA-256 is
`b75424e010bdac76268c2dbb74d992a087c48a17220cbfe073f2d797c34a9575`.

All evidence is retained under
`/Users/takemiyamakoto/dev/private-indexer-backups/recovery-20261031/operations/frontend-capability-gate-20261101/`.
`FINAL-SOURCE-RETENTION-v2.json` records the final complete baseline/candidate and
overlay verification. `BUILD-RESULTS-v2.json` binds the source, static builds,
production/testnet CARs, origin bodies and recursive/full pin integrity.

The shared working checkout contains additional unshipped SDK/recovery work.
Its gate integration was separately reviewed and applied after live verification;
it is not the release source of record. An isolated snapshot of all 14,490 current
source files preserved the vendored SDK imports and existing ownership/receipt
safeguards while adding the deployed guard. The integration passed 1,307 focused
tests in 105 files, 13 translation tests, and 67 additional checks against the
exact original math files. Five formatting-only changes were omitted.

Only the reviewed 41-file delta was applied after checking every target's before
hash or required absence. All applied bytes match the tested candidate, all
14,454 unrelated existing files and existing modes remain unchanged, and only the
five expected new paths were added. No rebuild or deployment followed this local
integration. The broader dirty checkout still requires normal full-release review
before publication. Evidence under `shared-integration-20261101/` includes the
original snapshot, semantic review, test logs and `APPLIED.json`, SHA-256
`28cb62114bc2ab837965d97623d7c8395782fca065733fdfaf8b5e8ee41364c6`.

## Validation and publication

Node 26.13.0, Yarn 4.10.3 and Vite 7.3.7 built the production assets. The publisher
used the explicit approved gateway override. Testnet uses the same code/assets
with its separately verified environment file. Both CARs were separately imported
and pinned on the approved Pi origin. All 33 retained recursive roots passed full
pin integrity; 28 complete HTTPS origin bodies matched, 14 per configuration.

The full unit run passed 11,034 tests across 1,097 suites. One unchanged
live-receipt suite failed to load because the shipped browser crypto plugin
rejects its `node:crypto` import. The exact failure was reproduced on the retained
baseline; no test assertion failed. The affected suite passed 673 tests and the
translation/cuneiform checks passed 13 tests. The final transport delta passed
97 tests in seven suites. Plain TypeScript checking also has existing baseline
diagnostics and is not reported as passing; the comparative receipt is retained.
No unrelated edits were made to conceal either baseline limitation.

An initial candidate Burn check exposed HTTP 400 responses when the older API
negotiated urql's GraphQL response media type. The final scoped transport uses
network-only JSON POST with `Accept: application/json`, no-store and omitted
credentials, while still rejecting every GraphQL error payload. The corrected
candidate passed all five required WebKit routes and the real Burn unavailable
surface with zero errors. Earlier candidate files and failed diagnostic evidence
remain retained and were not published.

The parent operator saved the exact production origin through the existing Bunny
zone API, verified the settings and performed the mandatory purge. Existing CSP,
header rules and origin flags were preserved. Afterward, the public root and entry
JS/CSS matched the new CID. Swap's 375 observed/static entry files were warmed
sequentially before live browser checks. All 929 built files plus the root were
then compared in full: 930 successful responses, 42,293,015 matching bytes, with
no redirect or content mismatch. No repeat origin switch or purge was required.

Live `/#/swap`, `/#/bots`, `/#/store`, `/#/buy-xor`, `/#/get-ts` and `/#/burn`
all remained on their requested routes, mounted their real UI, verified the
approved live mainnet RPC and passed with zero errors. The normal live check used
the real public website with no static-preview interception. The separate earlier
public baseline checks are labeled with the preceding CID and are not deployment
proof for this release.

`LIVE-VERIFIED-v2.json`, SHA-256
`dab051e0684f480dfd40d1313d3555cd504908deed83f5063705339229d62ad9`, binds the live
six-route results, Burn unavailable assertions, full body verification, source
retention and the exact Bunny save/purge receipts. The full public body receipt
SHA-256 is `ff55e6b54ef3736369336d653c0e778267e0a2e426ad2c69cbd0980e4560c8db`.

This frontend release does not publish a recovered indexer or certify claims.
The retired Migration page remains absent; the private relay and retained evidence
are untouched.
