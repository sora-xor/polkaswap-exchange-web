# Statistics chart controls on 19 December 2026

## Production change

[Statistics](https://polkaswap.io/#/stats) now supports direct inspection by hovering, clicking, tapping or using the keyboard. The four primary charts and eight analysis views have no playback buttons or playback timers. Keyboard users can focus the chart and use the arrow keys, Home, End and Escape. A tap on another linked chart clears the previous tooltip.

The release is based on the [Smart web release](smart-web-release-2026-12-19.md). Public HTML, network configuration and the production CID matched the retained Smart release before the build. The isolated source at `/private/tmp/ps-stats-manual-20261219-source` uses base commit `572989e2239e482f878e28ac1314267d2273f538` plus the retained Statistics patch. The resulting Git tree is `c02011e14e33f4652e93ef301178553ff0f57e5c`. The release has no separate Git commit or push.

Of the 13,664 source files, 12 Statistics implementation files, four test files and one document changed. All 22 critical file hashes matched, including Store configuration, SORA Pay packages, SORA v2 network settings, the bridge and entitlement guards. The shipped Smart v22 runtime stayed intact.

## IPFS roots

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeifsozyvuqy5ssxa2aguq2gzdseo5odtvbxis3yekhdlzni2u22ozi` | `bafybeieg2rctxim3yusfptr6dfzub64p4dd26g4e7yq65qhyoedisuzpoe` |
| Testnet | `bafybeibj2uafeewynyevvi425sjay2bdl2ef3uqonstpz2liwrlb3xhteu` | `bafybeieypkeinfv56htdmkkj5r4prj7s4krikdxpkji77isg5zayo4tpjm` |

The production CIDv0 is `QmXQy5FVu84wqnhnD4RBnva9fmbQp4MRbbso55FD3eTPSG`. The testnet CIDv0 is `QmYbs3mzEGwBwoYNsLNKhoCLVEzJgo8X7srZMWGiyA2v74`. Bunny uses `https://pi.soramitsu.io/ipfs/bafybeieg2rctxim3yusfptr6dfzub64p4dd26g4e7yq65qhyoedisuzpoe` with host header `pi.soramitsu.io`.

Node 26.15.0 and Yarn 4.18.1 ran `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io yarn ipfs:publish` with `VITE_APP_VERSION=1.46.0-572989e2239e-c02011e14e33`. The publisher checked static feature parity before each IPFS add. Each 925-file build matched its recomputed CID and recursive pin. Only `env.json` differs between networks.

The two CARs were exported, transferred, hash-checked and imported separately in `/srv/services/pi-ipfs/releases/20261219-stats-manual` on the approved OVH origin. Both new recursive roots and all 107 earlier pins passed full integrity verification. The production root, entry JavaScript and lazy bridge history module returned HTTP 200 with correct MIME types. All 78 sampled HTTPS responses across both networks matched the expected bytes without redirects.

## Candidate and switch

All ten candidate WebKit routes passed the official 30-second check on their first attempts. The additional Statistics check exercised hover, click and keyboard selection across eight views and four principal charts, confirmed zero playback buttons and checked a narrow viewport. The independent calculation reproduced the displayed statistics from 23 closed hourly intervals. The guest checks also verified Smart and the Swap transaction display without signing or submitting a transaction.

Bunny saved the production origin at 07:29:03 UTC. The operator verified the saved URL, host, redirect following and origin TLS settings and confirmed that public host forwarding and error caching remained disabled. The two required rules `RawDwebOriginHeaders` and `SetPolkaswapCSP` matched the runbook and the edge rule digest stayed unchanged. The verified purge helper received acceptance for zone `polkaswap` (5860217) at 07:29:04 UTC. The first public request returned the previous root during propagation. At 07:29:08 UTC, the new root and exact HTML matched. The entry JavaScript and stylesheet then matched before sequential warming of Swap dependencies.

## Local verification

All 18,599 tests passed across the Vitest unit projects, with 14,869 application tests and 3,730 script tests. The release checkout passed all 324 focused tests, 13 translation checks, 16 release operator tests and scoped ESLint. The focused tests are included in the application count. The four test-only files from the Smart release supplement were verified and restored after the build. Their hashes are in `test-dependencies.sha256`. The initial operator test invocation lacked its public mock fixture. The complete checks passed after loading that fixture with the previous production URL.

## Live verification

WebKit checked Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and Statistics on the public site. All ten successful runs mounted the requested feature on the production CID with confirmed mainnet RPC, zero request failures and zero console errors. Nine routes passed on their first attempt.

The first Statistics run recorded a cancelled Pi GraphQL capability request after 15 seconds. On the second attempt the official checker passed but the last capability request was still pending when observation ended. The third attempt passed both checks, with capability response times of 569, 7,721 and 1,452 milliseconds. All attempts are retained. The frontend release made no changes to the indexer or its timeouts.

In a separate WebKit session all eight Statistics views and the four primary charts passed manual navigation checks on live data. The browser found zero play buttons. Independent calculations on 23 closed hours matched the displayed volatility, shifts and joint shocks. The guest Smart checks passed, and the public Bots navigation and both Swap history screenshots matched the candidate.

The public check verified 925 files (47,649,991 bytes) plus the root at the start and end, for 927 matching responses with zero retries or redirects. At 07:35:48 UTC the independent final WebKit check reached `Swap - Polkaswap` on the expected production root, with the Swap UI mounted, official mainnet RPC confirmed, zero failed requests and zero console errors. The final HTTPS read returned 200 and the same CID and HTML.

## Retention and rollback

The release evidence is under `output/playwright/stats-manual-release-20261219/`. It includes both CAR files, `source-evidence.json`, `source-comparison.json`, `overlay.patch`, browser logs and screenshots, the test supplement, Bunny receipts and `completed.json`. To reconstruct the source, apply the patch with `git apply --index` to a clean checkout of the base commit and compare `git write-tree` and the source manifest with the retained values.

Both previous IPFS roots remain pinned. To roll back, check the previous root and built assets on the [approved origin](../ipfs-origin-ovh.md), verify its candidate routes, and restore the previous **production** CIDv1 in Bunny. Verify the saved origin and both rules, purge the zone, warm the entry assets and Swap dependencies in order, then rerun the live checks. This restores the prior Statistics controls.
