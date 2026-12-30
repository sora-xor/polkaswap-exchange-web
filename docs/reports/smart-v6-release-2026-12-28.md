# Smart v6 production release · 28 December 2026

[Polkaswap Bots](https://polkaswap.io/#/bots) now selects **Smart** with the v6 pair strategy for
new reviews. The selected pair defaults to XOR/DAI. KUSD, VAL and ETH remain available. The new
review compares Smart with **Smart Classic** (v2) using the same prices and fees, including any
tokens still held at the end. The choice applies only to the bot the user reviews. Saved approvals,
including the prior public v1 rule, retain their original policy. No bot was created or started
during the deployment and no wallet transaction was signed.

The [strategy guide](../bots-smart-pairs.md) describes entry timing and sale checks. The
[historical comparison](smart-pairs-retests.md) uses overlapping development windows. The release
checks establish that users can select the strategy and see its terms. Future trades can lose money
or leave tokens unsold at expiry.

## Package identity

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeibyogjv5mrldyf2us3craoaofdneoc4zole2lwts6zwtunynfxjs4` | `bafybeiek5aeyj2t554vqyyblysyt5k7buzjrc7nj2wdtepimqjy5ovglzq` |
| Testnet | `bafybeidzsj44vr35jl2aatagmspzbmiabivmdeqn3pts3pdaiah3bn5i6a` | `bafybeidunkh5iulzhxcipzsdnyruzzlxtq47po5slto6olq27y6yyl5oie` |

Production CIDv0 is `QmXgtBnHJthAEJDymy5pnxMvXAsUXJ2X4o9Ksx5o7CkCew` and testnet CIDv0 is `QmWB6FEpV7qdNXTFoDTQX3BWYGdd91EhF86hKqMfJi7Zmi`. The production Bunny origin
is `https://pi.soramitsu.io/ipfs/bafybeiek5aeyj2t554vqyyblysyt5k7buzjrc7nj2wdtepimqjy5ovglzq` with host header `pi.soramitsu.io`.

## Source and checks

The previous public root matched the retained December 28 production build of
`febd5d5fc984a26afed9ad63dd61123a5ea79c43`. Its HTML and network configuration matched the live site.
The candidate is based on that exact revision with the Smart changes applied to seven bot source
files, 31 locale catalogs and six unit test files. The wallet, order ledger, mode controls, Stats,
Store, payment package, bridges and other features retain the live source.

The build tree is `f7be33811be22adc5c1da9f68459224ba34df073` and the version is `1.46.0-febd5d5fc984-f7be33811be2`. The release patch has SHA-256
`a9843bfdb3e454d61cd0f743983a4478b340b8dbe0ab62edb28fe5c827cbee37`. Applying the patch to the base index reproduced the build tree. The source worktree
was `/private/tmp/ps-smart-v6-20261228`. Local evidence is in
`output/playwright/smart-v6-release-20261228/`, including `release.patch`, `source.json`, build logs,
network manifests, transport and pin receipts, WebKit results and Bunny confirmations.

- Node 26.15.1 and Yarn 4.18.1 completed an offline immutable install. App TypeScript checks, lint
  and formatting passed. All 3,180 bot cases across 16 files, 331 IPFS tooling cases and 13 translation
  cases passed. The offline release checks included 25 operator tests, seven Bunny tests and three
  tests of the Smart selector check.
- The isolated build ran `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io yarn ipfs:publish` with
  static feature parity enabled. Both network builds contain 927 files and differ only in
  `env.json`. Both locally pinned roots matched their respective build directories.
- The dedicated OVH Pi origin received separate production and testnet CAR files. Both transfers
  matched their SHA-256 digests. All 161 recursive pins passed the integrity check. Direct HTTPS
  checks covered the root, entry assets, lazy routes and all files for both networks.
- All 12 candidate routes passed WebKit. The first Bridge visit reached the page and verified
  mainnet, but two requests to the SORA v2 nodes were cancelled. A separate Bridge check passed
  on the same build without failed requests or console errors.
- Bunny saved the production origin in zone 5860217 and accepted the purge at 15:57:14 JST.
  Readback confirmed the required settings and both edge rules. The second homepage request
  showed the new root. The entry script, stylesheet and 93 sequentially warmed dependencies passed.
  The full public audit matched all 927 files plus the root on the first attempt.
- WebKit checked Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge, Statistics,
  SORA v2 staking and Polkamarkt. The separate Smart checks confirmed the v6 default, all four
  assets and the switch to Classic and back on both the candidate and the public site.
  All 12 public routes passed on the first attempt. The separate final WebKit visit reached
  **Swap - Polkaswap** at the production root with the controls mounted, a verified mainnet
  connection, zero failed requests and zero console errors.

## Rollback

Verify the two previous recursive pins and the previous production root and assets on Pi. Restore
the previous production CIDv1 under the same origin path in Bunny zone 5860217, retain the host
header and edge rules, verify the saved settings, purge and repeat public checks. The old build
predates the newer pair policies. Check any outstanding sessions and orders before a rollback and
preserve the current release for users who reviewed the newer terms.
