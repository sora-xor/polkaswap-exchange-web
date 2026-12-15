# Hashi bridge release, 13 December 2026

The built-in SORA v2 wallet could fail before the signing prompt opened. The transaction screen then showed **Waiting for confirmation** and **Retry** together. The [bridge changes](../hashi-transfers.md) restore the prompt, distinguish a failed draft from a pending transfer, and withhold **Received** until completion. They also protect against stale drafts and correct network restoration, registry refresh, transfer limits and amount display.

| Network | Previous CIDv1 | Published CIDv1 |
| --- | --- | --- |
| Production | `bafybeihnslpkcg6t47hrjigpwgshzarduwslwpb5bxdvsbkowzgqgnwsjy` | `bafybeidluodsaqqm342tjcp2koup3obpvi5eeqntfnn34verdatkptarlq` |
| Testnet | `bafybeif3d6jtccn2ohe22jptdfv74ubr2jbrk4fb4syz5i4lrx6w67y6le` | `bafybeib7vitixpembaik4sgajdbycqnqmsxpa2imlvafqrbjqu7yvwtqze` |

## Release source

The public HTML, configuration and Bunny origin matched the [18 November release](dependency-release-2026-11-18.md). The isolated build at `/private/tmp/ps-hashi-20261213-source` preserved its 13,177 source files before applying the bridge patch. The patch changed 25 files and added seven. Yarn regenerated its install state. All 13,184 final file hashes matched the previous manifest plus the [retained source delta](../../output/playwright/hashi-deploy-20261213/source-delta.tar.gz). The [reconstruction receipt](../../output/playwright/hashi-deploy-20261213/source-reconstruction.json) records the hashes. Apply the delta to the reconstructed November source to recover this assembly.

The build retains Bots, Store and its vendored `sora-pay` 0.2.2 package, Buy XOR, Get TS, the entitlement guards and the previous network configurations. The [pre-deployment investigation](../../output/playwright/hashi-signing-20261213/README.md) records 818 focused tests in 62 suites on the isolated source, the translation checks and the wider test reruns.

## Publication and origin switch

The project publisher used `IPFS_PUBLIC_GATEWAY_URL=https://pi.soramitsu.io` and an IPFS-relative build. Static feature parity covered 841 reachable modules and 8,371 relative imports. Independent IPFS hashes matched the [published production and testnet roots](../../output/playwright/hashi-deploy-20261213/release-cids.json). Each build has 933 files. Only `env.json` differs.

Both CARs were exported, transferred and imported separately under `/srv/services/pi-ipfs/releases/20261213-hashi-bridge` on the approved Pi origin. All 65 recursive pins passed integrity verification. The 52 HTTPS responses checked across both roots matched the expected bytes and content types with no redirects. These checks included the entry and lazy bridge modules.

At 21:03:56 JST Bunny confirmed the saved origin `https://pi.soramitsu.io/ipfs/bafybeidluodsaqqm342tjcp2koup3obpvi5eeqntfnn34verdatkptarlq` with the `pi.soramitsu.io` host header and unchanged edge rules. Zone 5860217 accepted the purge at 21:03:57. At 21:03:58 the edge still served the previous root. The 21:04:09 check returned the new CID and HTML SHA-256 `9fdf07d1d315effd0c99ebc628ded35c6c9121b39d179f567ffae85d3f7f9385`. The entry JavaScript and CSS returned HTTP 200 and matched the build.

## Bridge verification

Both configured SORA v2 nodes agreed on finalized block 28,711,858. They reported Hashi network 0 as `Initialized` and the same VAL registration with 18 decimals on each side. The on-chain VAL master contract matched the production Ethereum mainnet configuration. [Finalized state](../../output/playwright/hashi-deploy-20261213/probes/finalized-28711858.json)

The live Bridge mounted at `/#/bridge` with the new root, a verified mainnet RPC connection, zero failed requests and zero console errors. Fresh profiles selected VAL from the live registry. Both sides showed the token and the wallet buttons for the requested direction. [Desktop Chromium](../../output/playwright/hashi-deploy-20261213/probes/selector-1797163636573/chromium.png) · [Mobile WebKit](../../output/playwright/hashi-deploy-20261213/probes/selector-1797163636573/webkit.png)

The 66,800 VAL regression test used a disposable account and a simulated transfer API. Both engines reproduced the missing signer and contradictory status on the [previous live build](../../output/playwright/hashi-deploy-20261213/probes/live-baseline-both-2026-12-13T11-57-01-920Z/result.json). Each engine verified 367 static assets in the [candidate test](../../output/playwright/hashi-deploy-20261213/probes/candidate-fixed-both-2026-12-13T11-58-06-198Z/result.json) and [live test](../../output/playwright/hashi-deploy-20261213/probes/live-fixed-both-2026-12-13T12-06-49-855Z/result.json).

| Action on new build | Observed result in both browsers |
| --- | --- |
| Dismiss signing | The wallet locked. The page showed **Transaction failed** and **Retry**, with no **Received** row. The mock recorded zero transfers. |
| Retry and confirm | The signing prompt opened. One call for exactly 66,800 VAL reached the simulated API, the wallet locked again and the row entered `SORA_PENDING`. |
| Discover a pending submission during a stale prompt | The existing transaction ID survived and the mock recorded zero additional transfers. |

The forced cancellation produced one expected cancellation log in each simulated test. No real key, signature, transaction, peer approval or Ethereum claim was involved. This test cannot determine whether the original user’s transfer was broadcast. Check the existing Bridge History entry and wallet activity before any resubmission.

## WebKit checks

Swap, Bots, Store, Buy XOR, Get TS, Bridge, Wallet, Burn and Points passed the official WebKit check on the candidate and the public site. Each passed on its requested route with the correct mounted UI, a verified mainnet RPC connection, zero failed requests and zero console errors. The first candidate Wallet check recorded a cancelled Pi request and passed on rerun. The live Wallet check passed on the first attempt.

The separate Stats diagnostic failed. All five candidate attempts and both live attempts recorded a cancelled Pi GraphQL read. The same issue occurred on the preceding public release immediately before the switch. On each live attempt the chart requests returned HTTP 200, while the second `IndexerCapabilities` request hit its 15-second deadline. The release kept the Stats and indexer code, configuration and timeouts unchanged. All five required release routes and Bridge passed before the switch. The full ten-route check remains red because of Stats. [Predecessor timing](../../output/playwright/hashi-deploy-20261213/prior-stats-timing.json) · [Candidate results](../../output/playwright/hashi-deploy-20261213/candidate/release-routes.json) · [Live timing](../../output/playwright/hashi-deploy-20261213/live/stats-2-timing.json) · [Live results](../../output/playwright/hashi-deploy-20261213/live/release-routes.json)

## Final verification

Sequential warming covered 374 entry and Swap paths first. After the new root propagated, all 935 public responses in the full pass matched, including all 933 build files and two root checks. No asset needed a retry. At 21:11:07 JST the [independent final WebKit check](../../output/playwright/hashi-deploy-20261213/final-title-verification.json) returned HTTP 200 from the new root, reached `Swap - Polkaswap`, verified mainnet RPC and recorded zero failed requests or console errors. [Deployment receipt](../../output/playwright/hashi-deploy-20261213/deployment-completed.json)
