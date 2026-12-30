# Smart auto trading for SORA v2 on Polkaswap

## What the user authorizes

[Open Bots](https://polkaswap.io/#/bots) to review Smart for XOR / DAI or choose one of 11 standard rules. **Start auto trading** connects the wallet if necessary and prepares an unsigned review. The user must confirm the account, spending limits and time window. The built-in wallet can sign within the approved session while the tab stays open. An external wallet still asks for each signature. The page offers pause and stop controls. Resuming Smart requires renewed authorization and keeps the same expiry.

Smart uses the [Orbit revision](bots-xor-dai-super-smart-orbit.md). New menus offer one Smart choice. Existing paper records keep their original rules. The 14-day live preset starts with 10 XOR including 2 XOR reserved for network fees. Its 2 XOR base can vary up to 3 XOR. Standard presets use 2 XOR per order and a 24-hour session. See [Trading limits and usage](../bots-quant-loop.md).

Smart can skip trades. Its drawdown calculation limits entry decisions and gives no credit to an unavailable exit. It can accept a loss of up to 25% of an order on a sale in the last six hours. Unsold DAI can lose more. Stopping or reaching expiry does not automatically liquidate inventory. Failed on-chain orders can consume fees.

## Verification of the investment logic

Pi returned 1,008 consecutive hourly observations for all seven required assets through 15 December 2026 at 14:00 UTC. The actual archive parser accepted all 11 pages. The SORA v2 runtime returned direct quotes in both directions at finalized block 28,735,132. The estimated network fee was 0.100020612589707326 XOR per swap. Both the unsigned launch and the live policy accepted the observed data.

A replay of the 14 days ending at that close simulated 12 swaps across six episodes. It estimated a 19.85% increase in XOR after modeled costs and a maximum drawdown of 3.46%. This run applied one fee snapshot to historical observations, used no independent holdout and cannot establish future profitability. The [study](bots-xor-dai-super-smart-orbit.md) describes wider stress cases. No user's wallet was unlocked and no real transaction was submitted. The integration test used a mocked signer and chain receipts to cover a purchase, pause, resume and sale.

## Source and release checks

The prior public HTML, network configuration and Bunny origin matched the [combined release](combined-release-2026-12-15.md) from `af7cf73bf`. The new build used base `3ac6b9bd41c7e47e9c63a75366a0de129a1ef9ca` plus the retained patch. The full Git tree is `3c314f93a8cb1838df5f906bbd1c37eb3ceae014`. Its 13,543 file hashes match the isolated source at `/private/tmp/ps-smart-launch-20261215-source`. Compared to the deployed release, 72 files changed, 24 were added and none were removed. All 22 critical files checked were identical, including the Store configuration, both SORA Pay archives, the network configuration, wallet signing context, entitlement checks and release tools.

An early run started without the frozen Orbit fixture. The complete isolated snapshot includes it. A long simulation exceeded its time limit during the first parallel run. The final application run passed 13,653 tests in 1,175 suites with the original time limits. All 13 translation checks and 16 operator tests passed. The 3,692 script tests passed across all 188 suites. After WebKit caught a Sass grid issue, only launch styles and their test changed. The first pair of pins was retained without switching the site. The final rebuild repeated the entire application run and 351 focused IPFS and strategy script checks. The focused checks overlap the full script suite.

ESLint found no errors in the changed files. The scoped TypeScript comparison still reported 600 diagnostics in both releases. They matched after normalizing checkout paths and source positions. This includes the existing optional scoped flag in the stylesheet test helper. Locale checks verify catalog consistency. Ancient-language wording still needs specialist review.

The standard pinned Yarn publisher used the dedicated Pi gateway. Both builds passed route parity. Each contained 924 files with only `env.json` differing. Separate production and testnet CAR exports went to the approved OVH origin. Both recursive pins and all 103 retained pins passed verification. The root, entry and lazy JavaScript samples had the expected content types. All 78 complete origin responses matched without redirects.

## Publication and recovery

Bunny accepted the origin change at 14:59 UTC on 15 December 2026. The API read back the approved host header, HTTPS validation, redirect handling, disabled host forwarding and disabled error caching. The existing `RawDwebOriginHeaders` and `SetPolkaswapCSP` rules were unchanged. The operator purged `polkaswap` once after verifying the saved zone. The first public response still showed the preceding root. Four seconds later the public HTML matched the new production CID and the entry JavaScript and CSS matched the build.

| Artifact | Production | Testnet |
| --- | --- | --- |
| CID | `QmVkSS3whpYpUz3JBsDByUCS83daquTSXqmiyLZrRZhREx` | `Qmb5B9J6ph11K9j7ALTAwUZaHr1cGqnFqtWz1aiEnY3JwD` |
| CIDv1 | `bafybeidodho5bsau5nsjggzjdndf6a56m77hkswkoeada4zivo3wny3hbe` | `bafybeif5gegjy545s4he3dtlchyxfyhpbbz7gctvygptu4da4fjr6tl6zq` |
| Previous CIDv1 | `bafybeiaqfxe4hz7nhwm2okzmowxbpn67d4cofucesj3wlfwfbfvjpxo66a` | `bafybeig6bbxrmjvytwk2ap4f5co377dqjs4hj3cyir33y7264xsuiksjxa` |

The production origin is `https://pi.soramitsu.io/ipfs/bafybeidodho5bsau5nsjggzjdndf6a56m77hkswkoeada4zivo3wny3hbe` with Host header `pi.soramitsu.io`. Rollback uses the previous production root on the same origin. Verify static responses and the required pages, restore that URL, confirm the zone, purge, warm and repeat the public checks following the [origin runbook](../ipfs-origin-ovh.md). A static release rollback does not revoke existing sessions in open tabs or reverse finalized swaps. Stop active runs before moving those users to an earlier build.

The local evidence directory is `output/playwright/smart-launch-20261215`. It contains `source-evidence.json`, `source-comparison.json`, the Git patch `source-overlay.patch`, both CAR exports, observed fee and replay receipts in `data-check`, test logs, operator receipts, and the WebKit screenshots. To reconstruct the source, apply the retained binary patch to the base revision in an isolated checkout. Confirm the Git tree above, use `VITE_APP_VERSION=1.46.0-3ac6b9bd41c7-3c314f93a8cb` and check both manifests. The separate study freeze keeps its original source identity.

## Browser and asset evidence

The official WebKit checker passed Swap, Bots, Store, Buy XOR, Get TS, Wallet, Burn, Points, Bridge and Statistics on both the candidate and public site. Each route mounted its own UI with a 30-second settle, verified mainnet RPC, zero failed requests and zero console errors. Each public route reported the new production root.

A separate guest WebKit session verified the default selection, exactly 12 choices, a switch to Buy the dip and back, the order limits and duration, and the wallet picker. The select and start button measured 46 pixels tall. The layout had four limit columns at 1,440 pixels and two at 390 and 320 pixels, with no horizontal overflow. The browser stopped at account selection.

The Swap transaction page count changed from 89 to 74 across midnight in Tokyo. The visible rows and measured layout matched. Repeating the candidate check after midnight produced identical desktop and mobile screenshots to the public site. The earlier images remain under `before-midnight`. The Bots navigation icon matched in both comparisons. Applying the retained patch to a temporary index reproduced the exact source tree.

The sequential public check matched the HTML and entry assets, then all 272 paths required for Swap. All 924 static files and the initial and final root responses matched the release manifest, with no retries, redirects or failures. The historical archive downloaded slowly. The full 9,305,091 bytes were identical on its raw CID, pinned path and public URL. The fresh Smart review uses current hourly Pi data separately.

At 15:07:09 UTC on 15 December 2026 (00:07:09 on 16 December in Tokyo), the independent WebKit check reached `Swap - Polkaswap` on the production CID with the Swap UI mounted, mainnet RPC verified, zero failed requests and zero console errors. The final root request returned the exact production HTML. See `completed.json`, `final-title-verification.json` and `warm/live/public-complete-body-verification.json` in the release evidence.
