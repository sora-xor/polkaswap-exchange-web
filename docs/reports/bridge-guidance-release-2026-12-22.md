# Bridge failure guidance on Polkaswap · 22 December 2026 JST

The [bridge](https://polkaswap.io/#/bridge) now shows the recorded reason for a failed transfer below **Status** and explains the next step. An unsigned draft can ask the user to confirm in their wallet. A possible submission calls for a status check. A failed Ethereum claim can require action on Ethereum while keeping the original SORA v2 transfer. Older records without a recognized reason direct the user to check wallet activity and **Bridge History**. The notice uses localized messages and keeps provider payloads out of the UI.

See [Hashi transfers](../hashi-transfers.md) for recovery guidance. This release changes the transaction page and how the app preserves known failures. It leaves the signing protocol, fees and token arithmetic unchanged.

## Release identity

| Network | Previous CID and CIDv1 | Published CID and CIDv1 |
| --- | --- | --- |
| Production | `QmaBZHwAVA4H6GQnovwie3DLM5kVy9n9UEsfxDnALUma4a` / `bafybeifp67sb4qi5xfpenxmzbsyhyhjdyiprue2nkoiadpxkt343wrkxum` | `QmRMGrRjEHiQuEr3Ko4dvBzHJaBNrjuiWhfG3CP1mKiztf` / `bafybeibmxpw2mjs4ektw3gsmvzzzjvyr67hyu7d3gi3m3s2xvyaj5ak5ya` |
| Testnet | `QmSHgfZr89NX7nEbqkqQF6VEywBmbJQtViDAehismH54o1` / `bafybeib2vq3zr7jo4cgfpdzwvmm3wdigslzwfb2bvouz3owoqzm4opfh7a` | `QmUaEH5YWX6LmZib5mMyrjsjLdsQYA82vcQhFXXGSpHebM` / `bafybeic4ucqmvckbyxrwvmu6iea5wkzr32bulbaqbmd7imsxcfobqtm5zq` |

Bunny serves `https://pi.soramitsu.io/ipfs/bafybeibmxpw2mjs4ektw3gsmvzzzjvyr67hyu7d3gi3m3s2xvyaj5ak5ya` with host header `pi.soramitsu.io`. Each package contains 927 files. Only `env.json` differs.

## Source and verification

The production CID, HTML and network configuration matched the [staking release](staking-release-2026-12-22.md) before the build. All 13,683 source files in its tree `a882f1633408d3abfed48946bb9ae66190f181e5` and 33 recorded evidence hashes matched. A detached worktree preserved the staking dashboard, Bots startup behavior, Store configuration and SORA Pay packages, entitlement guards and the combined site. The 43 changed paths include only the bridge changes, tests, documentation, types and the new message group in all 31 catalogs. The Ethereum history change adds a failure code for a reverted receipt. Unrelated edits in the shared checkout were excluded.

The build used Node 26.15.1 and Yarn 4.18.1 in `/private/tmp/ps-bridge-guidance-20261222-source` with version `1.46.0-572989e2239e-1920a61c8046`. Applying the retained `overlay.patch` to commit `572989e2239e482f878e28ac1314267d2273f538` in a separate index reproduced tree `1920a61c8046350a62f8b694dcf586c3896a24c0` with 13,685 files. The smaller `bridge.patch` applies to the previous production tree.

- Scoped lint, 953 bridge and related unit tests, 13 translation checks, 327 IPFS tests and 16 release tooling checks passed. A separate test worktree passed 1,246 regression tests across 47 suites with the retained, hash-verified Bots fixture. These are targeted checks. The Akkadian and Egyptian wording has not been reviewed by a language specialist.
- The standard publisher used `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io`. Static parity covered 45 route fragments and 8,378 relative imports. Separate production and testnet CARs matched their transfer hashes on the approved OVH origin. Both new recursive pins and all 121 prior pins passed full verification. All 88 origin responses matched the expected bytes with no redirects, including both bridge transaction bundles.
- The candidate WebKit checks used the official same-origin static preview after origin verification. The direct gateway document has a restrictive sandbox policy. The Bunny API confirmed the previous origin again before saving the new production URL on zone 5860217. Readback verified TLS and redirect following on, host forwarding and error caching off, and both required edge rules unchanged. Bunny accepted the purge after the save. The first public read still returned the previous release. The second matched the new CID and HTML.

## Bridge checks

Chromium and WebKit exercised the locally built files, the candidate from the pinned gateway, and the public site. The probes verified fetched static files against the build manifest. Each used a disposable synthetic account, blocked wallet and RPC traffic and recorded simulated transfer calls. No real transaction was signed or sent.

| Simulated case | Verified result |
| --- | --- |
| Canceled wallet confirmation | The page named the cancellation and explained how to confirm a retry. |
| Missing Web Locks | The page explained that the browser could not prevent duplicate submissions and recommended an up-to-date browser and a history check. |
| Older failed record without a reason | The page said no specific error was recorded and warned against resending a pending or completed transfer. **Show History** opened the history route without a wallet unlock, signature prompt or transfer. |

The first two cases made zero transfer calls on failure. After correcting the simulated condition and explicitly confirming, each retry recorded exactly one call for 1,997.209 DAI and cleared the error. A simulated submission from another tab remained pending without another transfer. The notices fit at 320 and 375 pixels and were checked in light and dark themes. The examples do not establish the cause of a historical failure.

The first local attempt to simulate a missing reason still had a previously saved cancellation in the SDK record. The corrected fixture explicitly cleared the field and asserted that it was absent before opening history. The production code and both CIDs were unchanged.

## Public site

All 11 routes passed their candidate and live WebKit checks. Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge, Statistics and the SORA v2 staking overview each mounted the intended page with zero failed requests and zero console errors. Staking also passed guest checks on desktop and mobile. A separate mobile visit exercised navigation, refresh and returning to the staking overview.

Sequential warming verified the root, entry JavaScript and CSS, then Swap dependencies before the remaining files. All 927 public files and both root reads matched the build, with 929 successful responses, zero retries and zero redirects. A fresh 30-second WebKit check confirmed **Swap - Polkaswap**, the mounted Swap page, HTTP 200, the production CID, a mainnet RPC connection, zero failed requests and zero console errors. A final Bunny readback confirmed the saved settings.

Verification finished at 06:40 JST on 22 December 2026. Local evidence in `output/playwright/bridge-guidance-release-20261222` includes `completed.json`, the manifests, patches, CARs, browser reports, bridge screenshots under `probes/`, the public byte comparison and `final-title-verification.json`. The completion receipt has SHA-256 `202bc3c95b4d8c1a252238cc5bcf08a0b9df5084267ade95824bd5f2571f69c5`.

To roll back, verify both previous pins, the earlier production bytes and the required routes. Restore the previous production CIDv1 on the same origin host, read back the settings, purge, warm in order and repeat the public checks. This deployment made no changes to the indexer, nodes or bridge infrastructure.
