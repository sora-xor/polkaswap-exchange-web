# Smart production release on 19 December 2026

## Scope

[The Bots page](https://polkaswap.io/#/bots) offers Smart by default and 11 manual alternatives. New Smart reviews use `smart-v22` in place of `super-smart-orbit`. Existing approvals retain their policy. The 5% price impact limit applies only to Smart sales. A first purchase can be sold in up to three parts with a network fee on each sale. A near-expiry sale can lose up to 25% of the order. Unsold DAI can lose more. Measured bid timing, including reconciled failures, is informational. The experimental Wait and Regime rules remain offline. No holdout data was used in the deployment checks.

This release changes static web assets. The indexer, RPC services and wallet approvals remain unchanged. The guest checks stopped at the wallet picker. They did not connect a wallet, sign a transaction, or start a bot. These checks cannot establish profitability or execution quality.

## Source and rollback points

The previous public HTML and network configuration matched the retained December 16 Statistics build. Its source commit was `1248be1b6b8086772e128999e1a3865162ec08ae`. The release parent `174fcd53a795cd876831d5efb80a07cd584cfd9e` has the same tree `3d4b328ce3721970377b90d499bf3fdec965b273`.

The signed local release commit is `572989e2239e482f878e28ac1314267d2273f538` on `codex/smart-web-20261219`. The source tree is `c0558f9c4cdae66884de0b4d3824bc68c4b6ca64`. The isolated worktree is `/private/tmp/ps-smart-web-20261219-source`. No merge or remote push was performed.

All 13,664 tracked files matched the source manifest. Among 133 changed or added files, 31 are Bots runtime files and 31 are locale catalogs with changes limited to Bots. All 22 designated critical files matched the previous release, including Store configuration, SORA Pay packages, network settings, transaction signing, the bridge, Burn and entitlement checks.

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeih2l25hafwcpybg3ytsvc5afp7mxht35w3iwrbh4ozx2paspi4qe4` | `bafybeifsozyvuqy5ssxa2aguq2gzdseo5odtvbxis3yekhdlzni2u22ozi` |
| Testnet | `bafybeiarrwfghmwpnapiruk54yakt44eccqdrhbiglyp7q25gkdltlqway` | `bafybeibj2uafeewynyevvi425sjay2bdl2ef3uqonstpz2liwrlb3xhteu` |

The production CIDv0 is `QmaMJ2kzxCw3egUjtM4fTg2jy7hnC2pk2g7AuywVmoVVcm`. The testnet CIDv0 is `QmR9wochmV4WjB2682ncJk9zX8T1RPu5dWrDUpGCtuZiTW`. The production origin is `https://pi.soramitsu.io/ipfs/bafybeifsozyvuqy5ssxa2aguq2gzdseo5odtvbxis3yekhdlzni2u22ozi` with host header `pi.soramitsu.io`.

## Build and candidate verification

Node 26.15.0 and the pinned Yarn 4.18.1 ran `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io yarn ipfs:publish`. Both builds passed feature parity, local CID recomputation and recursive pin checks. Their 925-file manifests differ only in `env.json`. Both CARs were exported separately, copied to `/srv/services/pi-ipfs/releases/20261219-smart-web` on the approved OVH origin, verified and imported separately. All 107 recursive pins passed full integrity verification. The origin served the expected root and JavaScript types. All 78 sampled origin responses across both roots matched without redirects.

The unchanged official checker ran WebKit for 30 seconds per route on Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and Statistics. Burn's first attempt recorded one cancelled GraphQL request. Its repeat passed. All ten successful candidate runs showed the requested UI, mainnet RPC, zero failed requests and zero console errors.

An extra layout check originally limited the entire desktop card to 420 pixels. With v22 displaying all 16 paragraphs of trading terms, the full card measured 1,345.5 pixels on desktop and 4,974 pixels at the narrowest width. The revised extra check applies the limit to the controls and immediate warnings, which measured 297 pixels on desktop. It verifies every disclosure against the English copy, checks for clipping on all three widths, and scrolls to the final paragraph. The original result is retained in `first-layout/`. This change did not alter the application or the official route checks.

## Local test record

Across the initial runs and verified reruns, 18,598 distinct tests passed. The application project covered 14,868 tests in 1,227 files. The scripts project covered 3,730 tests in 188 files. All 13 translation checks and 16 release operator checks passed. Scoped lint passed.

The first runs encountered missing test inputs, timeouts and an asynchronous readiness assertion. The app restart interrupted two script shards and an application rerun. The interrupted work was repeated. At the original timeouts, all 374 cases in the 21 affected application suites and all 73 cases in the three affected script suites passed. The totals include 307 cases that were initially unable to load and count each rerun only once. The raw logs, `totals.json`, rerun receipts and Vitest inventories are retained.

To reproduce the tests from the signed commit, copy the contents of the release evidence directory's `test-dependencies/` into the isolated checkout, preserving paths, and verify `test-dependencies.sha256`. The four files are the December 15 Smart and quarter-hour fixtures plus `scripts/bots/smart-grants.ts` and `scripts/bots/smart-intrahour.ts`. They were restored for tests only. The signed tree and built application bytes were checked again before the switch.

## Production switch

At 06:31:40 UTC Bunny saved the production origin for zone `polkaswap` (5860217). The operator confirmed it by reading it back, then the verified purge helper received acceptance at 06:31:41 UTC. Origin TLS verification and redirect following remained enabled. Forwarding the public host header and caching error responses remained disabled. The `RawDwebOriginHeaders` and `SetPolkaswapCSP` rules were checked before and after the change and the edge rule digest was unchanged.

The first public response during propagation still had the previous root. Four seconds later, at 06:31:45 UTC, the new root and exact HTML matched. The root, entry script and stylesheet passed before sequential warming of the 268 additional Swap paths.

## Live verification

Every public file matched the manifest. The check covered 925 files (47,654,845 bytes) and the root at both ends of the run, for 927 verified responses with 0 retries and 0 redirects.

All ten live routes passed on the first attempt, each with the correct root, mounted feature, verified mainnet RPC, zero failed requests and zero console errors. The guest flow opened the wallet picker after switching to a manual strategy and back to Smart. All three screen widths passed the trading terms check. The Swap transaction history and Bots navigation screenshots matched the candidate. All eight Statistics views passed and the independent check reproduced the displayed results from 23 closed hourly observations.

At 06:38:18 UTC a fresh 30-second WebKit check mounted Swap with title `Swap - Polkaswap`, the expected root, zero failed requests and zero console errors. The final direct HTTP request returned the same root and exact HTML bytes.

## Evidence and rollback

The release archive is under `output/playwright/smart-web-20261219/`. Its `completed.json` binds the source, test, origin, purge, route, page and public content receipts. Both CAR files, the test-only supplement, screenshots and initial failures remain alongside it. The source checkout is local, so keep the release branch and evidence when preparing future deployments.

Both previous pins were retained. For a rollback, verify the prior pins and bytes on the [approved origin](../ipfs-origin-ovh.md), rerun candidate checks against the prior build and restore the previous **production** CIDv1 at the same origin. Confirm the saved host, TLS settings and edge rules, purge the zone, warm the entry and Swap assets in sequence and rerun the public checks. A frontend rollback cannot reverse executed trades. Check compatibility with any active v22 sessions before reverting.
