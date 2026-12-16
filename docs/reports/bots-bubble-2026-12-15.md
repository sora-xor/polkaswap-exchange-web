# Bots bubble fix on Polkaswap, 15 December 2026

The [Bots page](https://polkaswap.io/#/bots) keeps the ETH bubble inside the left edge and the XOR bubble below the top edge during drift and swipes. Drawing and pointer tracking share the same limits. The static artwork uses the updated positions. The shader shades only the water surface, removing a faint extra outline. See [Water art](../bots-quant-loop.md#water-art).

## Published builds

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeiag5qtvrmzbzg6qdudju427ceqqaw3fenl3cjuum7nyen3sbmlhym` | `bafybeiauocejkul3ngpiw2cjrlkqc25t52jeed4cf4pq6orqq45skuxh7e` |
| Testnet | `bafybeibhbf7flg4arwy46tqi7lumybkqmpnazkfb5nr2ydvxicev3f76ci` | `bafybeiexiqqigzj67dosmi5k2dchmw5aixktmv63lp674cylywvdda67by` |

The [publisher](../../output/playwright/bots-bubble-release-20261215/publisher-receipt.json) returned production CIDv0 `QmPiSPVtpFibcNPn3ERs5kaCVYDA5fcdRXvyxyHvoosGAc` and testnet CIDv0 `QmYX8XLD8SAwmf2HfRE6P5JVrWqF3Pt1fCSCzFrwrCfVkZ`. Bunny uses `https://pi.soramitsu.io/ipfs/bafybeiauocejkul3ngpiw2cjrlkqc25t52jeed4cf4pq6orqq45skuxh7e` with host header `pi.soramitsu.io`.

The [live source comparison](../../output/playwright/bots-bubble-release-20261215/source-comparison.json) matched the previous production index and network configuration to the [Bots token pairs deployment](bots-pairs-2026-12-14.md). Only three source files, two test files and one documentation line changed. Store configuration and SORA Pay 0.2.2, Bots practice pairs, Telegram recovery, the import icon, SORA v2 Hashi, RPC defaults, entitlement guards and all other shipped features carry forward. No service or indexer update was needed.

Build source is `/private/tmp/ps-bots-bubble-release-20261215-source`. A [replay](../../output/playwright/bots-bubble-release-20261215/reconstruct-bubble.py) from Git `cb34418d9fc247a45e64ca4587f2481cbe059752` through the seven earlier patches and the [bubble patch](../../output/playwright/bots-bubble-release-20261215/bubble.patch) reproduced [all 13,286 files](../../output/playwright/bots-bubble-release-20261215/git-reproduced.json). The [six-file archive](../../output/playwright/bots-bubble-release-20261215/source-delta.tar.gz) also matched.

## Checks

[Release checks](../../output/playwright/bots-bubble-release-20261215/build-review.json) passed with 11,934 application tests in 1,129 suites, 13 translation checks, 343 IPFS and preview-related tests, and 16 operator tests. The changed code passed ESLint and scoped TypeScript checks.

The Node 26 and Yarn 4.18.1 publisher ran with the dedicated Pi override. [Static feature parity](../../output/playwright/bots-bubble-release-20261215/origin-feature-parity.json) passed. Each network has 935 files. Only env.json differs. Separate [CAR transfers](../../output/playwright/bots-bubble-release-20261215/replication-completed.json) matched their SHA-256 hashes and were imported on the approved Pi origin. All [87 recursive pins](../../output/playwright/bots-bubble-release-20261215/origin-full-pin-verification.json) passed full verification. All [72 sampled origin responses](../../output/playwright/bots-bubble-release-20261215/origin-complete-body-verification.json) matched the builds without redirects, including the water shaders, simulation and Bots page on both networks.

The WebKit [candidate](../../output/playwright/bots-bubble-release-20261215/candidate/release-routes.json) and [live](../../output/playwright/bots-bubble-release-20261215/live/release-routes.json) checks mounted Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and Stats on their requested routes. Each passed with zero failed requests and console errors. The [candidate](../../output/playwright/bots-bubble-release-20261215/bubble-candidate.json), [live light](../../output/playwright/bots-bubble-release-20261215/bubble-live.json) and [live dark](../../output/playwright/bots-bubble-release-20261215/bubble-live-dark.json) swipe checks read the WebGL uniforms and measured the gap from the outer bound of each wobbling bubble to the nearest canvas edge. The table gives the smallest gap in CSS pixels across sampled frames.

| WebKit check | Frames | ETH | XOR |
| --- | ---: | ---: | ---: |
| [Candidate desktop](../../output/playwright/bots-bubble-release-20261215/bubble-candidate-desktop-ETH.png) | 59 | 3.99 px | 3.78 px |
| [Candidate mobile](../../output/playwright/bots-bubble-release-20261215/bubble-candidate-mobile-ETH.png) | 55 | 2.42 px | 2.69 px |
| [Live desktop](../../output/playwright/bots-bubble-release-20261215/bubble-live-desktop-ETH.png) | 54 | 3.74 px | 3.90 px |
| [Live mobile](../../output/playwright/bots-bubble-release-20261215/bubble-live-mobile-ETH.png) | 51 | 2.26 px | 2.11 px |
| [Live Dark desktop](../../output/playwright/bots-bubble-release-20261215/bubble-live-dark-desktop-ETH.png) | 53 | 3.61 px | 3.81 px |
| [Live Dark mobile](../../output/playwright/bots-bubble-release-20261215/bubble-live-dark-mobile-ETH.png) | 53 | 2.12 px | 2.28 px |

[Practice controls](../../output/playwright/bots-bubble-release-20261215/pair-live.json) passed on 1,008 hourly observations. All [28 offline wallet cases](../../output/playwright/bots-bubble-release-20261215/probes/candidate/summary.json) and [four public bundle checks](../../output/playwright/bots-bubble-release-20261215/probes/public/summary.json) passed with isolated browser profiles and simulated Telegram. No user wallet was used.

## Delivery and rollback

Bunny zone 5860217 [saved and confirmed the production origin](../../output/playwright/bots-bubble-release-20261215/bunny-release-saved.json) at 2026-12-15 00:21:56 JST and [accepted the purge](../../output/playwright/bots-bubble-release-20261215/bunny-release-purged.json) at 2026-12-15 00:21:57 JST. The host header, TLS, redirect and cache settings and both edge rules were [confirmed](../../output/playwright/bots-bubble-release-20261215/bunny-confirmation.json). The [edge checks](../../output/playwright/bots-bubble-release-20261215/public-root-reads.jsonl) returned the previous production CID on the first request and the new production CID and matching HTML on the second request. The [sequential warm-up](../../output/playwright/bots-bubble-release-20261215/warm/live/public-complete-body-summary.json) covered entry JS and CSS, Swap dependencies, all remaining files and the root again. All 935 public files matched with 0 retries. The [final WebKit check](../../output/playwright/bots-bubble-release-20261215/final-title-verification.json) reached **Swap - Polkaswap** on the production CID at 2026-12-15 00:29:11 JST with mounted Swap controls, zero failed requests and zero console errors.

Both previous roots remain pinned. To roll back, revalidate the previous production root on Pi, restore its URL, verify the saved zone settings, purge and repeat the public checks. That restores the earlier bubble behavior. The [release receipt](../../output/playwright/bots-bubble-release-20261215/verified-release.json) records evidence hashes.
