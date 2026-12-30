# Mobile Bots scroll position on 20 December 2026 (Japan)

## What changed

On [Bots](https://polkaswap.io/#/bots), a visitor can scroll to the strategy selector while the historical study loads. Three more charts, the market tabs and disclosures then appear above the setup controls. Previously the Start button could move several screens out of reach. The dashboard now measures the setup panel before a study update and, after rendering, corrects the displacement left by the browser in the app's scroll container. The correction runs before the next paint. It leaves the controls mounted and skips visitors at the top or with setup outside the viewport. The same mechanism covers refreshes, errors and retries.

This release changes one component, one test file and the [Bots documentation](../bots-quant-loop.md). It does not change the study, trading strategy, fees, consent, wallet, network or indexer. The opening animation remains above setup.

## Production baseline

The public CID, root HTML and network configuration matched the [preceding Bots release](bots-orbit-release-2026-12-19.md). Reapplying that release's retained patch to commit `572989e2239e482f878e28ac1314267d2273f538` reproduced Git tree `3f10012dae1a17e4c897e9993c3887097b01267d`. The isolated checkout at `/private/tmp/ps-bots-anchor-20261219-source` adds just the three files listed above. The resulting Git tree is `eb31f8b520b7c7047632e2fb5c3a8885442bf206`. All 13,677 source files were verified. The 22 critical file hashes, including Store configuration, SORA Pay packages, SORA v2 network configuration, the bridge and entitlement guards, remained unchanged. No unrelated shared edits were included and no release commit was pushed.

## IPFS publication

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeih4b4azoyycliovexcsxbfgyhgx3uafu2bjlgkw7qtgzu5zwvyrvm` | `bafybeihrf62qlbkljlgdjjq6iusv3stuxilaionsuroczynwodpljo6kaa` |
| Testnet | `bafybeigmaal7zweiiojrvypw6uulfalc2viw6fiecsjx2d2pee4oonroea` | `bafybeieiwymqklqi4k2eo6suxwgei65cbt7gbcg3u4kallkg23eodgrpqu` |

The production CIDv0 is `Qmea9A4nHypWQhTAPhV1pDfQMv5Rg9XpPvLj33ct6YoLbZ`. The paired testnet CIDv0 is `QmXYKCpWJprp9J6rJ7pBszeL8uWfPV323KCnv8quncbSQk`. The production origin is `https://pi.soramitsu.io/ipfs/bafybeihrf62qlbkljlgdjjq6iusv3stuxilaionsuroczynwodpljo6kaa` with host header `pi.soramitsu.io`.

Node 26.15.1 and Yarn 4.18.1 ran `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io yarn ipfs:publish` with `VITE_APP_VERSION=1.46.0-572989e2239e-eb31f8b520b7`. Static feature parity, manifest hashes, network configuration and recursive pins were verified locally. The two builds differ only in `env.json`. Each DAG was exported and imported separately at the approved offline Pi origin. All 113 recursive pins passed full integrity verification. The production HTML, entry and lazy module checks passed. Across both builds, all 78 origin responses matched the expected files without redirects.

## Verification

The focused test run passed 467 application tests, including the dashboard regressions. All 327 IPFS tests, 13 translation checks, 16 release operator tests and scoped ESLint passed. The four hash-verified Smart test dependencies were restored after the build. This release used scoped suites. The previous release's full-suite count does not apply here.

Each WebKit run opened a fresh session, scrolled to the controls while the study was loading and measured both controls on every frame until two seconds after the charts appeared. No further scrolling was performed by the check. The resize case changed from 320 × 720 to 390 × 844 before measurement. The table shows the larger maximum movement of the selector or Start button in CSS pixels, relative to the first frame.

| Viewport | Previous | Candidate | Live |
| --- | ---: | ---: | ---: |
| 390 × 844 | 2,477.25 | 0.94 | 0.94 |
| 320 × 720 | 2,602.53 | 0.53 | 0.53 |
| 320 → 390 | 2,523.25 | 0.94 | 0.94 |

In WebKit, the previous production build moved the setup controls by more than 2,400 pixels during all three tests. On the first local candidate, the 390-pixel and resize checks revealed an extra scroll adjustment of about 20 pixels before the final charts were added. The final fix includes progress updates as well as study completion. The superseded build stayed local. A 390-pixel Chromium run measured 0.25 pixels of movement on the final candidate. An earlier optional Chromium baseline timed out before history arrived, so the before-and-after comparisons use WebKit.

All three WebKit cases on the final candidate passed on the first attempt. The 390-pixel and resized controls moved at most 0.94 CSS pixels across the entire load, and the 320-pixel controls moved at most 0.54 pixels. The controls remained attached throughout.

All ten candidate routes passed the official WebKit checker on the first attempt. Five Statistics observations ended with a new capability poll in flight. The timing observer was updated to leave the page open during cleanup while an outstanding capability read completes. The official 30-second observation and 15-second request limit are unchanged. Every attempt was retained. All three reads on the sixth check succeeded in 554, 11,124 and 3,659 milliseconds. The production origin was switched only after this check passed.

All three live mobile checks passed on their first attempt. The collector recorded 3,385 live frames in total. Neither control moved a full CSS pixel. No horizontal overflow or detached controls were detected. These results cover mobile WebKit emulation. They do not establish the precise fractional offsets on every physical device.

The live routes passed on the first attempt, including all three Statistics capability reads. Both WebGL checks verified the opening animation, reconciled the dots and nine bins with 672 candidates, exercised linked selection and inspected the 504-hour grid. The Smart checks covered 1,440-, 390- and 320-pixel widths, all 16 terms, strategy switching and the disconnected wallet picker. They stopped without selecting a wallet, signing or trading.

## Live verification

Bunny confirmed the new production origin at 15:22:25 UTC and accepted the purge of zone 5860217. The verified header, TLS, forwarding, redirect and error cache settings were preserved. Both required edge rules matched the previous release. At 15:22:26 UTC the public root returned the new CID and matching HTML. The entry assets and Swap dependencies were warmed in order. All 925 files (47,760,235 bytes) plus the initial and final root matched in 927 responses, with 0 retries and 0 redirects.

Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and Statistics all mounted at the requested route on the candidate and live builds. The accepted 30-second WebKit checks verified mainnet RPC, zero failed requests and zero console errors. At 15:29:08 UTC an independent WebKit run reached `Swap - Polkaswap` with the verified CID, zero failed requests and zero console errors. The final HTTPS check returned HTTP 200 with matching HTML and CID.

## Retention and rollback

The release directory `output/playwright/bots-anchor-release-20261219/` holds both CAR files, the source and build manifests, publisher and replication receipts, browser logs, frame measurements, screenshots, Bunny receipts and `completed.json`. To restore the build source, apply `overlay.patch` using `git apply --index` on the clean base commit and verify `git write-tree` and every file against `source-evidence.json`. The smaller `bots.patch` applies to the preceding Bots tree.

The two previous roots remain pinned. To roll back, verify the previous production CID and its assets on the [approved origin](../ipfs-origin-ovh.md), run the candidate route checks, restore its production origin in Bunny, confirm the saved configuration and both rules, then purge, warm and verify the public site in the prescribed order. This brings back the original scroll issue.
