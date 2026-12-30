# Mobile bridge fee fix on Polkaswap · 23 December 2026 JST

The [bridge](https://polkaswap.io/#/bridge) again estimates the Ethereum fee for wallets that connect through WalletConnect, which is how most phones connect. Since the December 14 bridge work, these wallets saw **Ethereum Network Fee is not available** with **Retry**, and **Next** stayed disabled whatever their ETH balance. The same account worked through a desktop extension.

WalletConnect answers `eth_chainId` with a number (`1`). Extensions return hex (`0x1`). The fee estimate accepted only hex, failed on the number and set the fee to zero. A shared parser, `src/utils/connection/evm/chainId.ts`, now reads both forms. It also replaces the same strict comparison in the Ethereum claim check and in the Buy XOR and Get TS wallet checks. Gas prices, nonces and balances still require strict hex, and a wallet on another network is still asked to change it. See [Hashi transfers](../hashi-transfers.md).

The report that led to this fix did not name a wallet. WalletConnect is inferred from the symptoms and from reproducing them.

## Release identity

| Network    | Previous CID and CIDv1                                                                                           | Published CID and CIDv1                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Production | `QmRMGrRjEHiQuEr3Ko4dvBzHJaBNrjuiWhfG3CP1mKiztf` / `bafybeibmxpw2mjs4ektw3gsmvzzzjvyr67hyu7d3gi3m3s2xvyaj5ak5ya` | `QmZ99xsi73dc1dQxBT4ydktMJy5kbfoQoe47iPP3iiD34e` / `bafybeifap2vdaawnckvvn2exywh3anytnrdu3zdvaw7q66vnlirafo4wvm` |
| Testnet    | `QmUaEH5YWX6LmZib5mMyrjsjLdsQYA82vcQhFXXGSpHebM` / `bafybeic4ucqmvckbyxrwvmu6iea5wkzr32bulbaqbmd7imsxcfobqtm5zq` | `QmZpWoDcek67oWaKU5RHm1x5B86jgJmzQV13u9ANkTaWNT` / `bafybeifksppxil2qeup2pa5adalvkmxv5yo25juv2inrpgmm2rwxri7qla` |

Each package contains 927 files. Only `env.json` differs between them.

## Source

The public CID, HTML and network configuration matched the [bridge guidance release](bridge-guidance-release-2026-12-22.md) before the build, as did all 13,685 source files in its tree `1920a61c8046350a62f8b694dcf586c3896a24c0` and its 34 recorded evidence hashes. The release changes 13 paths: the parser, the five files that use it, six test files and the Hashi document. Unshipped work in the shared checkout was excluded, and 31 protected files covering the network configuration, Store and SORA Pay packages, entitlement guards, staking and the bridge store are unchanged.

The build used Node 26.15.1 and Yarn 4.18.1 in `/private/tmp/ps-bridge-mobile-fee-20261223-source`, version `1.46.0-572989e2239e-9b2b0fbc4038`. Applying the retained `overlay.patch` to commit `572989e2239e482f878e28ac1314267d2273f538` in a separate index reproduced tree `9b2b0fbc4038946de465ef82cd4587736c5de1fe` with 13,687 files. The smaller `fix.patch` applies to the previous production tree.

## Verification before the switch

- Lint reported no errors and one formatting warning that the previous release also has. 1,108 bridge tests, 830 Buy XOR and related tests, 13 translation checks, 327 IPFS tests and 16 release tooling checks passed.
- The 47 wider regression suites passed 1,244 of 1,246 tests. Two Bots simulations in `useQuantStudio.spec.ts` hit their 30-second limit while unrelated work overloaded the machine. That whole file then passed alone, 19 of 19, with the same limits. This release changes no Bots code.
- The standard publisher used `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io`. Separate production and testnet CARs matched their transfer hashes on the approved OVH origin. Both new recursive pins and all 123 prior pins passed full verification. All 92 checked origin responses matched the build with no redirects. Static parity covered 45 route fragments and 8,378 relative imports.
- The compiled app differs from the previous one by one renamed file: the fix joined the shared Ethereum library chunk, now `chainId-*.js`.

## Bridge checks

A phone-sized browser used a simulated wallet that answers like WalletConnect, with 0.05 ETH and 0.01 ETH to send. Every static file was checked against the build. No real wallet, phone or transfer was involved, and nothing was signed.

| Wallet's network answer | Previous release                           | This release                               |
| ----------------------- | ------------------------------------------ | ------------------------------------------ |
| `1` (WalletConnect)     | Fee 0, **Retry** shown, **Next** disabled  | Fee 0.00006613272924 ETH, **Next** enabled |
| `0x1` (extension)       | Fee 0.00006613272924 ETH, **Next** enabled | Same                                       |
| `137` (another network) | **Change network in wallet**               | Same                                       |

WebKit and Chromium gave the same results for the local build, the pinned candidate and the public site. The canceled-confirmation, missing Web Locks and older-record checks from the previous release also passed at each stage.

## Pi data service outage

The first candidate run failed on every route because `https://pi.soramitsu.io/graphql` returned 502. The public site failed the same way. At 17:26 JST the archive gateway (`pi-stats-canonical-gateway.service`) had timed out while verifying the archive node. It restarted repeatedly until 17:31. `pi-canonical-stats-live.service` depends on it, used up its three automatic starts by 17:27 and stayed down. The first import for this release was at 17:51.

With the user's approval, the service was started at 17:57 JST with its existing configuration. It resumed at block 28,835,100, answered queries from 17:58 and reported statistics and history ready at 18:08 with no restart. The campaign admission job that had failed during the outage later succeeded without intervention. After the release, at 18:54 JST, the gateway was set to wait for the archive before it starts, so an interruption like this one no longer exhausts the service's start limit. The change is recorded in `../polkaswap-indexer/ops/archive-gateway-wait/README.md`.

After recovery, heavy unrelated load on the build machine made some browser runs time out before the page loaded, and one hung checker was stopped. Those attempts are retained. Every gate then passed with its limits unchanged.

## Public site

Bunny's previous origin was confirmed again before the change. It now serves `https://pi.soramitsu.io/ipfs/bafybeifap2vdaawnckvvn2exywh3anytnrdu3zdvaw7q66vnlirafo4wvm` with host header `pi.soramitsu.io`, and the other settings and both edge rules are unchanged. Bunny accepted the purge after the save. The first public read, at 18:33 JST, still returned the previous release; the second matched the new CID and HTML.

All 11 routes passed their live WebKit checks on the first attempt with zero failed requests and zero console errors: Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge, Statistics and SORA v2 staking. Staking guest checks on desktop and mobile and a separate mobile navigation check also passed. All 927 public files and both root reads matched the build in 929 responses, with no retries or redirects. A final 30-second WebKit check confirmed **Swap - Polkaswap**, HTTP 200, the production CID and a mainnet RPC connection.

Verification finished at 18:40 JST on 23 December 2026. Local evidence is in `output/playwright/bridge-mobile-fee-release-20261223`. Its `completed.json` has SHA-256 `864f522a70941157021779886e33cdef255e4398b2f936a686a5d61be263c487`.

To roll back, verify the previous pins and bytes, restore the previous production CIDv1 on the same origin host, read back the settings, purge, warm in order and repeat the public checks. Rolling back brings the mobile fee fault back.
