# Smart v28 production release · 30 December 2026

New [Smart reviews](https://polkaswap.io/#/bots) select `pair-v28` on XOR/DAI by default.
KUSD, VAL and ETH remain available. Smart Classic uses `pair-v2`. The separate
**Smart · slow fills** option uses `pair-v10-slow`. Previously approved bots keep their
reviewed policy and token. Choosing a different market requires a new review.
No wallets were connected, no bot was started and no swap was submitted by the release checks.

The [strategy guide](../bots-smart-pairs.md#smart-v28) explains entry timing, order sizing
and sale checks. The [historical replay](smart-pairs-v28.md) compares v28 with the local
v27, while the previous production version was v6. The simulated sessions overlap and
one block still accounts for 55.31% of recent five-minute net cash. The replay cannot
establish future returns. A session may lose money or expire with tokens unsold.

## Packages

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeiay4xdfc75hhqfqts26zct3dws6i3l72x52dl2y4t3mcao4k4oeee` | `bafybeic6x4y5ebjpeoyxd7m3agbzuu3jb52p2pdnpx7kxhcjljetefdub4` |
| Testnet | `bafybeifvjpbuysxgnn52objekbblxuewx74bmxkeaj2laznwtsldgyprna` | `bafybeihd26tuvlikhq3t5bx4uxzcxhsmpsfbvwjws7miphfyl7mljjcgpi` |

Production CIDv0 is `QmUiW8JAspkrssbGSn5fH3bbDSxnPevggMivMe8sXWYNWa` and testnet CIDv0 is `Qmdg3yuaVaxQ2Da2ockA4Zaq66Gemn6DZywmbysDqNGkN5`.
Bunny zone 5860217 uses `https://pi.soramitsu.io/ipfs/bafybeic6x4y5ebjpeoyxd7m3agbzuu3jb52p2pdnpx7kxhcjljetefdub4` with host header `pi.soramitsu.io`.

## Source

The previous public root, HTML, network configuration and Bunny origin matched the
[December 29 release](burn-spacing-release-2026-12-29.md). Rebuilding that source from
`febd5d5fc984a26afed9ad63dd61123a5ea79c43` and its retained patch reproduced tree `6be848cbb13efa0b80427f7bf8a69546e9b473b4`.
The isolated worktree at `/private/tmp/ps-smart-v28-release-20261230` adds Smart changes
to 13 bot files, 31 catalogs and seven unit test files. Each locale adds 16 Smart strings.
The shipped pause, goal, order and mode controls, Store and payment package, bridges,
Burn recovery label, statistics and entitlement checks remain in place.

The build used `VITE_APP_VERSION=1.46.0-febd5d5fc984-460028fcdd7b`. Local evidence is retained in
`output/playwright/smart-v28-release-20261230/`. Apply `release.patch` (SHA-256
`11b1a737910125ba1474755df43e0f0000b3e7e80b201dafef2c2ea92e2d21a9`) to the base commit above, or apply `smart.patch`
(SHA-256 `02d45f00f560ba7656e01885726732161f7a9a3dd7da4f14203ba3ab0fca944a`) to the December 29 source. Both paths gave tree
`460028fcdd7bb349e0125cf566745e02fe387875`. The shared development checkout includes unrelated changes.

## Checks

- Node 26.15.1 and Yarn 4.18.1 completed the offline immutable install. App TypeScript,
  lint, formatting and translation consistency passed. Vitest passed 4,046 bot cases in
  19 suites, 331 IPFS cases and 13 translation cases. The local verification helpers
  passed 25 operator, seven Bunny, six Smart picker and one Burn label tests.
- The standard publisher ran with `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io`
  and checked feature parity for each network. Both builds contained 927 files.
  Only `env.json` differed between them. Both package directories matched their pinned
  IPFS roots. After normalizing generated names and build versions, changes from the
  previous production build were confined to 31 locales, six bot scripts and one stylesheet.
- The approved OVH Pi origin received two separate CARs. Their byte counts and SHA-256
  digests matched before import. All 165 recursive pins passed integrity verification.
  The root, entry script and Bots chunk had the expected bytes and content types
  without redirects. All 928 HTTPS responses per network matched the manifests.
- WebKit verified the Smart default, all four token choices, Classic, slow fills and the
  switch back to Smart. The browser loaded the exact v28 scripts from the build.
  The Burn label fit on desktop and mobile and its field cleared on close.
- Bunny confirmed the new production origin before the purge at `2026-12-30T02:32:19.325Z`.
  Readback confirmed the host, TLS and cache settings and unchanged
  `RawDwebOriginHeaders` and `SetPolkaswapCSP` rules. The public root, entry script
  and CSS matched. All 93 sequential warmups passed.
- All 928 public responses matched on the first attempt and carried the new root.
  The final public content security
  policy matched the publisher. Candidate and live WebKit checks covered Swap, Bots,
  Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge, Statistics, SORA v2 staking and
  Polkamarkt. All 12 routes passed on the first attempt in both runs. Each mounted its UI and verified mainnet with no console
  errors or failed requests. The separate final check reached **Swap - Polkaswap**
  with the new production root at `2026-12-30T02:39:14.688600+00:00` after a 30-second settling interval.

## Rollback

Recheck the previous production and testnet pins and the production files on Pi.
Before reverting to v6, account for any orders or approvals using newer rules,
which that client predates. Preserve both sets of pins and the v28 package.
If a rollback is necessary, restore the previous production CIDv1 on the same Pi
origin, confirm the Bunny host, SSL, cache settings and edge rules, purge the zone
and repeat the public byte and browser checks.
