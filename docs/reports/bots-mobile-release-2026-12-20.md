# Mobile Bots dashboard release on 20 December 2026 (Japan)

## What changed

On [Bots](https://polkaswap.io/#/bots), the first chart now spans 332 CSS pixels on a 390-pixel screen, up from 280. The market previews share the space used by the loading messages. The results dial and playback controls are visible beneath the animation. Drag across the distribution to inspect a range and lift to pin it. A vertical swipe scrolls the page. The hourly grid fills the performance panel and the replay ring tracks elapsed market time. The strategy graph groups families clockwise and keeps the overview moving during touch scrolling. The figures represent historical simulations.

The six Vue files are BotsPage, QuantCommandCenter, QuantLattice, QuantStudySummary, QuantEquity and QuantStrategyGraph. The overlay also includes their six matching test suites and only the Interface changes to the [Bots guide](../bots-quant-loop.md). It preserves the existing strategy, consent, wallet, fees, trading and network logic.

## Production baseline

The live root header, HTML and environment matched the [preceding release](bots-anchor-release-2026-12-20.md). Replaying its retained patch on commit `572989e2239e482f878e28ac1314267d2273f538` reconstructed tree `eb31f8b520b7c7047632e2fb5c3a8885442bf206`. All 13,677 baseline hashes matched before the overlay. The isolated build at `/private/tmp/ps-bots-mobile-20261219-source` uses tree `8ae730e41805bf2b3d13812e5fea965c83904b5c`, with all 13,677 files verified. The 22 critical files retain the deployed hashes, including Store configuration, SORA Pay packages, SORA v2 endpoints, bridge and entitlement checks. The shared working tree and its other changes were excluded from the build.

## IPFS publication

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeihrf62qlbkljlgdjjq6iusv3stuxilaionsuroczynwodpljo6kaa` | `bafybeihdm56ulixtz5kbeo6vz4pvbguiluhj5vxkcp2pu2df7jg4ji5fgm` |
| Testnet | `bafybeieiwymqklqi4k2eo6suxwgei65cbt7gbcg3u4kallkg23eodgrpqu` | `bafybeih4athid3zv7dzfb3dosor7w5b52f4txnkdwb4hfimwjnqcqprbri` |

The production CIDv0 is `QmdeLnPiEDDYYwvJCaUjtmZXaofHJ84edwzEFFNcCPRq1t`. The paired testnet CIDv0 is `QmfJRhaTRs6mfMfhE6Ysep9SQUrjNSdjzjDJxS9C5WKuBP`. The production origin is `https://pi.soramitsu.io/ipfs/bafybeihdm56ulixtz5kbeo6vz4pvbguiluhj5vxkcp2pu2df7jg4ji5fgm` with host header `pi.soramitsu.io`.

Node 26.15.1 and Yarn 4.18.1 ran `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io yarn ipfs:publish` with `VITE_APP_VERSION=1.46.0-572989e2239e-8ae730e41805`. Static feature parity, manifest hashes, network configuration and recursive pins were verified locally. The two builds differ only in `env.json`. Each DAG was exported and imported separately at the approved offline Pi origin. All 115 recursive pins passed full integrity verification. The production HTML, entry and lazy module checks passed. Across both builds, all 78 origin responses matched the expected files without redirects.

## Verification

The focused test run passed 474 application tests, including the dashboard regressions. All 327 IPFS tests, 13 translation checks, 16 release operator tests and scoped ESLint passed. The four hash-verified Smart test dependencies were restored after the build. This release used scoped suites. It did not run the full repository test suite.

Each WebKit run opened a fresh session, scrolled to the controls while the study was loading and measured both controls on every frame until two seconds after the charts appeared. No further scrolling was performed by the check. The resize case changed from 320 × 720 to 390 × 844 before measurement. The table shows the larger maximum movement of the selector or Start button in CSS pixels, relative to the first frame.

| Viewport | Previous | Candidate | Live |
| --- | ---: | ---: | ---: |
| 390 × 844 | 0.9375 | 0.125 | 0.125 |
| 320 × 720 | 0.53125 | 0.03125 | 0.03125 |
| 320 → 390 | 0.9375 | 0.125 | 0.125 |

The distribution, performance, landscape and strategy panels appeared above setup on both builds. A 390 × 844 touch viewport showed the full 332 × 250 WebGL board before scrolling. The distribution accounted for all 672 simulated outcomes. WebKit verified playback, bin selection and navigation across 504 hourly readings. The Smart checks covered 12 strategy options and 16 disclosure terms on three screen sizes. They stopped at the wallet picker without connecting a wallet or submitting a trade.

The public mobile recording used WebKit touch emulation. The recording trims the initial wait for data. In that session the historical results became available 26.8 seconds after starting the browser page, with the animated bot visible during loading. The clip shows the distribution, hourly inspection, ridges and strategy graph. The checks confirmed WebGL rendering on both the board and the graph. The recording and its hash are in `bots-mobile.mp4` and `recording.json` in the release evidence directory. These checks did not use a physical phone.

The first read immediately after purge still returned the preceding release. The next read four seconds later matched the new CID and HTML. No additional purge or origin change was needed.

## Live verification

Bunny confirmed the new production origin at 16:26:13 UTC and accepted the purge of zone 5860217. The verified header, TLS, forwarding, redirect and error cache settings were preserved. Both required edge rules matched the previous release. At 16:26:18 UTC the public root returned the new CID and matching HTML. The entry assets and Swap dependencies were warmed in order. All 925 files (47,772,604 bytes) plus the initial and final root matched in 927 responses, with 0 retries and 0 redirects.

Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and Statistics all mounted at the requested route on the candidate and live builds. The accepted 30-second WebKit checks verified mainnet RPC, zero failed requests and zero console errors. At 16:33:04 UTC an independent WebKit run reached `Swap - Polkaswap` with the verified CID, zero failed requests and zero console errors. The final HTTPS check returned HTTP 200 with matching HTML and CID.

## Retention and rollback

The directory `output/playwright/bots-mobile-release-20261219/` holds the source and distribution manifests, both CARs, deployment scripts and receipts, live screenshots, test results, frame measurements and `completed.json`. Applying `overlay.patch` with `git apply --index` to the clean base commit reconstructs the release. Compare the resulting tree with `source-evidence.json` and verify every file hash. The narrower `bots.patch` applies to the immediately preceding assembly. No release commit was pushed.

Both previous roots remain pinned. To revert, recheck the prior production pin, origin files and WebKit routes using the [approved Pi origin](../ipfs-origin-ovh.md). Restore the prior production origin, confirm its saved settings and both rules, purge the zone, warm the entry and Swap files and repeat the live checks.
