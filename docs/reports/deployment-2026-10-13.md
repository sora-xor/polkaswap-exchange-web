# Polkaswap deployment — 13 October 2026

Status: **indexer release deployed and verified; hourly-history repair stopped at the first archive preparation failure; frontend publication not started**.

The Pi indexer candidate `release-pool-freshness-20261013` is serving production on `pi.soramitsu.io`. The v2 hourly-history repair was not applied because the supported archive collector timed out during artifact 4 against the approved MOF2 archive. The frontend source and test gates passed, but no build, IPFS transfer, Bunny origin change, purge, or public frontend release was performed.

## Indexer release

| Item | Result |
| --- | --- |
| HEAD | `3426757b13e2447021971ed4e4c242683c7d8b3d` plus the brief's uncommitted changes |
| Candidate | `/Users/administrator/apps/pi-indexer-recovery-20261009/release-pool-freshness-20261013` |
| Active job | `system/org.sora.pi-indexer` |
| Active PID at activation | `13399` |
| RocksDB | Existing `pi-return-8fcff452-4063-442e-bf1c-6fc1ef14e909.rocksdb` |
| Checkpoint | `pi-before-pool-freshness-20261013T104342.rocksdb`; 344/344 SST files hard-linked |

The preflight endpoint, root CID, nginx upstream, plist, runner, RocksDB format marker (`2`), free space, database size, and all 84 candidate source/package hashes matched the approved values. Pi was stopped only through `system/org.sora.pi-indexer`; the kqueue exit status was `0`, the process, lock, job, and port were gone within 2.5 seconds, and the log recorded the normal SIGTERM shutdown. Activation changed the runner by exactly one release-directory line, with a preserved backup.

## Indexer verification

Production readiness and smoke passed before activation, after activation, and in the final read-only check. The final health response was ready with lag `1`, indexed block `28028419`, and hash `0x0208c4b49f7393c10a8acd45f40a2fa24fbe646100a6b950942aff758cfa284d`.

The projection gate passed at block `28026775` (`0x971fb71e89901e9257b8327232b649ef1609d8da6588713534ce5ed682ea66c4`): XOR/ETH, XOR/DAI, and XOR/VAL reserves matched archive storage exactly. ETH was `$2476.6039`, and VAL was `$0.0066175`; both matched their pinned XOR-pool implied prices.

The first completed post-activation hour also passed all 22 checks for ETH, VAL, PSWAP, DAI, and KUSD. Each close was `availability: "priced"`; its `closeEvidence.xorPool` reserves matched archive `poolXYK.reserves` at the evidence block. The verifier accounts for the archive timestamp codec's fractional-second representation by comparing the integer UTC second. The saved metrics sample contained no pool-drift counter.

Evidence: [preflight](../../output/deploy-2026-10-13/attempt-5/preflight-smoke.log), [stop](../../output/deploy-2026-10-13/attempt-5/pi-stop.json), [checkpoint](../../output/deploy-2026-10-13/attempt-5/pi-checkpoint-evidence.json), [activation](../../output/deploy-2026-10-13/attempt-5/pi-activation.json), [host](../../output/deploy-2026-10-13/attempt-5/pi-activated-host.json), [projection](../../output/deploy-2026-10-13/attempt-5/projection-verification-2.json), [hourly](../../output/deploy-2026-10-13/attempt-5/hourly-verification-3.json), [final smoke](../../output/deploy-2026-10-13/attempt-5/final-production-smoke.log).

## Hourly-history repair gate

The fresh checkpoint catalogue contained 15 targets. Preparation planned 1,506 completed hours from `2026-08-11T17:00:00Z` through `2026-10-13T11:00:00Z`, split into seven bounded v2 artifacts. Artifacts 1–3 completed and were hashed; artifact 4 failed after 108 hours because requests to `https://mof2.sora.org/` timed out. The collector exited nonzero and no repair receipt or database write occurred. The partial artifact and full failure log are retained on Pi under the private repair directory.

This is the first failed gate. The candidate service remains healthy and continues indexing. Transaction USD values written with stale prices remain unrepairable with existing tools, as described in `docs/bot-history.md`. The final host inspection still showed PID 13399 in the candidate release with the expected RocksDB lock, plist, nginx hashes, and format marker. Free space was 2,293,096,448 bytes at that observation; the service remained healthy and the smoke passed.

Evidence: [preparation log](../../output/deploy-2026-10-13/attempt-5/repair/prepare-remote-2.log), [failure receipt](../../output/deploy-2026-10-13/attempt-5/repair/preparation-failure.json), [collector log](../../output/deploy-2026-10-13/attempt-5/repair/hours04-log.txt), [final remote artifact inventory](../../output/deploy-2026-10-13/attempt-5/repair/final-remote-ls.json), [final Pi host](../../output/deploy-2026-10-13/attempt-5/final-pi-host.json).

## Frontend gate and disposition

Frontend parity passed: exactly the seven permitted bot-source deltas and 31 locale catalogs were present, with no other app-source, route, Store, payment, configuration, or script differences. The required bot-trading unit command passed with 171 files and 4,423 tests; the translation command passed with 4 files and 13 tests. All 2,368 source files were unchanged after testing.

No frontend build or publisher run followed the indexer repair failure. Therefore there are no new production or testnet CIDs, no CAR transfer, no Bunny origin update, no purge, no warming, and no public WebKit checks. `docs/ipfs-origin.md` and `AGENTS.md` retain the October 10 CIDs because the frontend was not published.

Evidence: [frontend summary](../../output/deploy-2026-10-13/attempt-5/frontend-preflight/summary.json), [source parity](../../output/deploy-2026-10-13/attempt-5/frontend-preflight/source-parity.json), [workflow notes](../../output/deploy-2026-10-13/attempt-5/frontend-preflight/next-steps.md).

## Summary

Deployed and verified the pool-reserve freshness and layered price-discovery indexer release on Pi. Verified same-block reserves, ETH/VAL pricing, the first new hourly closes, readiness, production smoke, and zero observed pool-drift metrics. Stopped at the first failed gate when MOF2 archive preparation timed out during repair artifact 4. No repair was applied; frontend IPFS/Bunny deployment and CID updates were skipped.
