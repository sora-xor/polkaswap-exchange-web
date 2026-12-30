# Bots dashboard release on 19 December 2026

## Scope and source

[Ready-made bots](https://polkaswap.io/#/bots) opens with a historical simulation above setup. The dashboard shows the distribution of candidate returns, portfolio performance and hourly closes, results by setting and the strategy graph. The animation during data loading is decorative. Verified pool history supplies the completed study. WebGL is used when available, with Canvas fallback and support for reduced motion.

The release starts from the [Statistics release](stats-manual-release-2026-12-19.md). Before building, the public CID, HTML and network configuration matched that release. Applying its 17-file patch to commit `572989e2239e482f878e28ac1314267d2273f538` reproduced Git tree `c02011e14e33f4652e93ef301178553ff0f57e5c`. The Bots changes cover 15 implementation files, 12 test files and the [Bots documentation](../bots-quant-loop.md). The complete build source has 13,677 files, with no deletions. The Smart v22 trading rules and manual Statistics controls were preserved. All 22 critical files matched, including Store configuration, SORA Pay packages, SORA v2 network configuration, bridge and entitlement safeguards.

The isolated checkout at `/private/tmp/ps-bots-orbit-20261219-source` has Git tree `3f10012dae1a17e4c897e9993c3887097b01267d`. There was no release commit or push. The production build excludes unrelated edits in the shared checkout.

## IPFS publication

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeieg2rctxim3yusfptr6dfzub64p4dd26g4e7yq65qhyoedisuzpoe` | `bafybeih4b4azoyycliovexcsxbfgyhgx3uafu2bjlgkw7qtgzu5zwvyrvm` |
| Testnet | `bafybeieypkeinfv56htdmkkj5r4prj7s4krikdxpkji77isg5zayo4tpjm` | `bafybeigmaal7zweiiojrvypw6uulfalc2viw6fiecsjx2d2pee4oonroea` |

The production CIDv0 is `QmfJaimX8X7gW2RLTwgQxuz1wrNn2mZ8kVJjoWjPrFwkAe`. The testnet CIDv0 is `Qmc4yxnx2PV8ceW3YAXGCjo9SF9fQpB8kbTSAULHtc2ExX`. The production origin is `https://pi.soramitsu.io/ipfs/bafybeih4b4azoyycliovexcsxbfgyhgx3uafu2bjlgkw7qtgzu5zwvyrvm` with host header `pi.soramitsu.io`.

Node 26.15.1 and Yarn 4.18.1 ran `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io yarn ipfs:publish` with `VITE_APP_VERSION=1.46.0-572989e2239e-3f10012dae1a`. The publisher enforced the existing static feature checks. Each 925-file network build matched its recomputed CID and local recursive pin. Only `env.json` differs.

The production and testnet DAGs were separately exported, transferred, hash-checked and imported into the offline Pi repository on the [approved OVH origin](../ipfs-origin-ovh.md). Both roots were recursively pinned. All 111 pins passed full verification, preserving every previous pin. The production root, entry module and lazy chunk returned HTTP 200 with the correct content types. All 78 complete origin responses across both networks matched their expected bytes without redirects.

## Local verification

The first focused run could not load a Smart test fixture. After publication to local IPFS, the four test-only files from the retained release supplement were verified by SHA-256 and restored. The rerun passed 461 tests. The IPFS tests passed 327 cases. The full suite passed all 18,677 tests across 1,421 files, including 14,947 application tests and 3,730 script tests. Both focused groups are included in those totals. All 13 translation checks, 16 release operator tests and scoped ESLint passed.

## Candidate verification

WebKit used the official checker with the frozen production files at the public hostname and a 30-second settle period. Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and Statistics all mounted the requested feature with verified mainnet RPC, zero request failures and zero console errors on the accepted runs.

Parallel sessions initially saw one cancelled Pi request on Bots and two on Burn. Separate reruns of each route passed. The first two Statistics checks passed the official checker but ended with a capability request pending. The third had a cancelled request after 15 seconds. The fourth passed all checks with capability reads of 8,121 and 7,836 milliseconds. All attempts are retained. The frontend release did not change the indexer, RPC selection or timeouts.

A separate guest check verified the Smart controls and risk disclosures at 1,440, 390 and 320 pixels. The 16 trading terms were readable. The disconnected review flow stopped at the account picker. No account was selected, transaction signed or trade started. The Swap history and Bots navigation checks passed. WebKit exercised all eight Statistics views and four charts. Independent calculations for 23 closed hours matched the displayed statistics.

The first extended Bots check observed a cancelled Pi request during parallel testing. Its separate rerun loaded all 11 history pages, showed WebGL before setup at 1,440 and 390 pixels, and verified that the four main panels were visible outside collapsed sections. The animation advanced, all 672 candidates matched the nine bins and the dot counts, and selecting the largest bin linked 502 candidates. Keyboard inspection stepped through a 504-hour history grid.

## Production switch

Bunny saved the new production origin at 12:38:40 UTC. The operator verified the saved state and the required edge rules before purging zone 5860217. The host header, redirects, TLS verification, error caching and header forwarding settings were preserved. Both edge rules retained their original hashes. The first public read still returned the previous release. At 12:38:45 UTC, the next read returned HTTP 200 with the new CID and matching HTML. The entry module and stylesheet matched the build.

## Public verification

All 271 paths in the entry and Swap warm-up matched in order, then the live WebKit checks began. The network configuration matched the production file. The complete public verification read all 925 files (47,759,394 bytes) plus the root at the beginning and end. All 927 responses matched the expected CID and file hashes without redirects or retries.

All ten public routes passed the official WebKit check on the first attempt with the expected CID, verified mainnet RPC, zero failed requests and zero console errors. On Statistics, a further indexer capability request was in flight when the first two observations ended. The third check completed both capability reads in 648 and 12,734 milliseconds. The deployment did not modify the indexer.

The live WebGL check loaded the 12:00 UTC close on 19 December. It confirmed visible animation above setup on desktop and mobile, all 672 candidate results in the nine bins and the synchronized dot display, linked selection of the 502 break-even candidates, and keyboard inspection of 504 hourly closes. All four main panels were expanded.

During the first mobile Smart check, the study finished loading as WebKit resized from 320 to 390 pixels. The charts expanded above setup and displaced the scroll target. Both warnings and all 16 terms had been readable at each width. The repeat check waited for the study to render before testing setup again.

With the charts loaded, the repeat check passed for the controls, warnings, all 16 terms, strategy switching and disconnected wallet picker. The release leaves the loading-time scroll shift in place. No wallet was connected and no trading action was taken. The live Statistics charts and calculations passed. The Bots navigation icon and desktop and mobile Swap history screenshots matched the candidate.

At 12:47:20 UTC a separate final WebKit check reached `Swap - Polkaswap` on the expected production CID. The Swap UI mounted, official mainnet RPC was confirmed and the checker reported zero failed requests and zero console errors. The final public HTTPS read returned HTTP 200 with matching HTML and CID. The last Bunny read confirmed the saved host, origin, TLS settings and both edge rules.

## Retention and rollback

The evidence directory `output/playwright/bots-orbit-release-20261219/` contains the two CARs, publisher and replication receipts, source and file manifests, browser logs and screenshots, the test supplement, Bunny receipts and `completed.json`. To reproduce the release, use a clean checkout of the base commit, apply `overlay.patch` with `git apply --index` and compare `git write-tree` and every file hash with `source-evidence.json`. The separate `bots.patch` applies to the previous Statistics tree.

Both previous roots remain pinned. To roll back, verify the previous production root and its assets on the dedicated Pi origin, run its candidate route checks and restore its production CIDv1 in Bunny. Read back the origin and edge rules, purge the zone, warm the entry assets and Swap dependencies in order, then rerun the public checks. This restores the previous Bots page while preserving the Statistics controls.
