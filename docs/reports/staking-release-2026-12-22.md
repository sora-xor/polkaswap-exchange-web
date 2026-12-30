# SORA v2 staking release · 22 December 2026 JST

[Staking on Polkaswap](https://polkaswap.io/#/staking/sora) displays account status first. Disconnected visitors see a single **Connect account** action. The dashboard separates staked XOR, withdrawals, remaining unstaking time and pending VAL rewards. [Account balances](../account-balances.md#sora-v2-staking) explains which actions apply to each position.

## What was verified

- On the candidate and public site, the normal staking URL rendered the new dashboard in WebKit and stayed on `#/staking/sora`. The browser verified an official mainnet connection. The public response served the expected production CID. There were zero failed requests or console errors.
- Separate desktop (1440 × 960) and touch (390 × 844) visits exercised **Network statistics** and opened and dismissed the wallet picker. Both showed a disconnected account, the seven-day unstaking period, VAL and 31 validators. The primary action fit in the initial viewport. These fresh WebKit sessions used the automation query parameter to suppress the first-launch disclaimer. On the public site they used real network data and no asset overrides.
- At 320 × 690 in dark mode, the public staking list opened the XOR overview. Refresh entered and left its busy state, the back button returned to the list, and the overview loaded statistics again after reopening. The list, overview and expanded statistics fit without horizontal scroll.
- Connected account scenarios ran locally against the built files with simulated data. They covered empty, submitted, staked, unstaking, withdrawable, mixed and large positions, the withdrawal schedule, validator selection and disabled confirmations when fees were unavailable. No live wallet was selected. No transactions were signed or sent.
- Both the candidate and public WebKit checks mounted Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and Statistics on their intended routes with zero failed requests or console errors. The final independent 30-second Swap check returned **Swap - Polkaswap**, HTTP 200 and the expected IPFS root, with zero failed requests or console errors.

## Release identity

| Network | Previous CID and CIDv1 | Published CID and CIDv1 |
| --- | --- | --- |
| Production | `Qme4MYoxQXWHNbA2LN12Y69JgyDg2Q2eiCxqmHHMy6MTTq` / `bafybeihjrzfxbbyfq4smedzducgw2gak6vyvhon5zlqgsrdeoxdrt4ayfq` | `QmaBZHwAVA4H6GQnovwie3DLM5kVy9n9UEsfxDnALUma4a` / `bafybeifp67sb4qi5xfpenxmzbsyhyhjdyiprue2nkoiadpxkt343wrkxum` |
| Testnet | `QmVK7L9BhaQSqP6oqgc18YUTnhJiRmQFzUDinhrZxBvbV7` / `bafybeidhts7wn2draxe3gepqj2is2xthzgicjin5d23i5urjlfxcwksp5y` | `QmSHgfZr89NX7nEbqkqQF6VEywBmbJQtViDAehismH54o1` / `bafybeib2vq3zr7jo4cgfpdzwvmm3wdigslzwfb2bvouz3owoqzm4opfh7a` |

The production origin is `https://pi.soramitsu.io/ipfs/bafybeifp67sb4qi5xfpenxmzbsyhyhjdyiprue2nkoiadpxkt343wrkxum` with host header `pi.soramitsu.io`. The production and testnet packages each contain 927 files. Only `env.json` differs.

Before building, the public production root, HTML and network configuration matched the [December 20 combined release](bots-start-release-2026-12-20.md). All 13,682 source files in its retained tree `6907e1b7c96ed9a627923dc8ff5a488a10adef16` and its 25 recorded evidence hashes matched. The release used that tree with 64 staking-related paths applied, including the staking messages from all 31 catalogs. This excluded unrelated changes in the shared checkout. The shipped Bots startup behavior and metadata, Store configuration, both SORA Pay packages, bridge, indexer guards and combined publisher were preserved. All 22 critical file checks passed.

The isolated build directory is `/private/tmp/ps-staking-20261221-source`. The build version is `1.46.0-572989e2239e-a882f1633408`. Replaying `overlay.patch` on commit `572989e2239e482f878e28ac1314267d2273f538` in a separate index reproduced tree `a882f1633408d3abfed48946bb9ae66190f181e5` with 13,683 source files. The smaller `staking.patch` contains just the changes from the previous production tree.

## Build and delivery checks

- Node 26.15.1 and pinned Yarn 4.18.1 completed the immutable install, scoped lint, 362 staking and wallet tests, 327 IPFS tests, 13 translation checks and 16 operator checks. The previous release’s 34 regression suites passed all 1,133 tests on rerun. The first run lacked the test-only file `xorDaiSmart20261215.json`. Its retained copy matched the prior SHA-256 manifest and was supplied only for the rerun after the build. These checks were scoped to the release. The separate shared checkout had unrelated Bots test and TypeScript failures during development.
- The standard publisher ran with `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io`. Feature parity covered 45 route fragments and 8,378 relative imports. Separate production and testnet CAR exports matched their transfer hashes and were imported and pinned on the approved OVH origin. Both recursive roots and all 121 retained pins passed integrity verification. All 88 sampled origin responses matched byte for byte with no redirects, including both staking bundles.
- The gateway serves a sandboxed document. The candidate checks compared the origin HTML to the exact build and used the official same-origin static preview for browser execution. The production tests used the live domain directly.
- The Bunny API saved the production origin on zone 5860217. Readback confirmed host forwarding and error caching off, redirect following and TLS verification on, with both required edge rules intact. Bunny accepted the purge after the save was verified. The first two root reads still served the predecessor. The third returned the new CID and matching HTML. The entry files and Swap dependencies were warmed sequentially before browser checks. All 929 public checks matched the manifest, including every one of the 927 files and both root reads. The file verification needed no retries and encountered no redirects.
- The initial live wrapper hit an empty-array expansion error in macOS Bash. The ordinary URL check passed when run independently. After the wrapper was corrected, the complete public staking checks passed again in fresh WebKit sessions. A separate touch test initially expected mixed case for a list heading rendered in uppercase. Correcting that expectation allowed the full navigation check to pass. These changes affected only local verification scripts.

Validation finished at 01:28:40 JST on 22 December 2026. Local evidence is under `output/playwright/staking-release-20261221`, including `completed.json`, the source manifests and patches, `live/verified-staking.json`, `navigation.json`, screenshots, CAR receipts, the public body manifest and `final-title-verification.json`.

For rollback, verify both previous pins and the previous production bytes and routes, restore the previous production CIDv1 on the same origin host, confirm the settings, purge, warm sequentially and repeat the public browser checks. No node or indexer service changes were made.
