# SORA v2 Hashi bridge follow-up checks

13 December 2026, Tokyo

## Release status

The fixes are in the shared checkout and a separately built production candidate. The live root on [Polkaswap](https://polkaswap.io/#/bridge) still matches the [earlier release](hashi-bridge-release-2026-12-13.md), `bafybeidluodsaqqm342tjcp2koup3obpvi5eeqntfnn34verdatkptarlq`. No new IPFS publication, Bunny origin update or purge was performed for this follow-up.

## What changed

| Reproduction | Corrected behavior |
| --- | --- |
| A decimal comma in the fiat field multiplied a German amount by 100 | Both editors parse `12,34` as `12.34` in German. |
| A lost SORA v2 send reply appeared to confirm failure | A signed row stays available for read-only lookup by extrinsic ID and sender. Missing evidence never starts a second transfer. |
| Hashi requests kept polling after a failure | Both SDK paths decode the payload-bearing `Failed` and `Broken` variants. Terminal failures stop polling. |
| Retry kept checking a reverted Ethereum receipt | Recovery preserves the old hash, verifies the claim is still unused and requires a separate confirmation. The transfer rechecks eligibility before signing. |
| Changing direction could freeze the outgoing limit | The subscription survives a reversal and stays bound to the asset and network. |
| A missing gas estimate appeared to be free | Editing requests a new estimate. Missing gas blocks Next, and Retry only requests the estimate. A changed estimate dismisses an open review. |
| Fiat conversion or a token change left too many decimal places | Conversion drops fractional base units. The form clears incompatible amounts and blocks unrepresentable drafts. |
| Wallet opened Bridge without its selected token | Wallet forwards the SORA v2 asset ID. Bridge selects it after loading the registry, with no prefilled amount. |
| Stats blocked the sidebar's capability check | The current period loads ahead of the comparison. The 15-second timeout and coverage requirements are unchanged. |

See [transfer recovery](../hashi-status-recovery.md), [amounts and Wallet navigation](../hashi-amounts.md), [gas pricing](../hashi-gas.md) and [Stats loading](../stats-loading.md).

## Evidence

The candidate at `/private/tmp/ps-hashi-fixes-20261213-source` starts with all 13,184 retained release files. The [patch](../../output/playwright/hashi-fixes-20261213/release.patch) applies to that baseline. It contains 37 files and excludes unrelated edits in the shared checkout. Yarn regenerated its install cache. The [source and build manifest](../../output/playwright/hashi-fixes-20261213/verified-build.json) records the hashes, including all 933 built files. Production configuration matched byte for byte. Static feature checks covered 841 modules and 8,371 relative imports.

- The [candidate unit run](../../output/playwright/hashi-fixes-20261213/candidate-mobile.log) passed 1,257 tests in 85 suites. The same selection on the [shared checkout](../../output/playwright/hashi-fixes-20261213/shared-final.log) passed 1,264 tests, with the [two form suites](../../output/playwright/hashi-fixes-20261213/shared-mobile.log) rerun after the final mobile adjustment. The checkouts have different pre-existing tests. All 13 translation tests passed on each.
- Scoped ESLint found no errors and seven existing formatting warnings. A separate compiler comparison on affected TypeScript files found 129 diagnostics, down from 131, with no new diagnostics. Neither check establishes a clean repository-wide type check.
- The [66,800 VAL simulation](../../output/playwright/hashi-fixes-20261213/probes/local-fixed-both-2026-12-13T13-29-30-393Z/result.json) ran in Chromium and WebKit. A stale tab and a cancelled prompt each produced zero calls to the transfer stub. A confirmed prompt produced one. The intentional cancellation logged `Cancelled`. Network traffic was blocked for this simulation.
- The [mobile gas failure](../../output/playwright/hashi-fixes-20261213/mobile/2026-12-13T13-29-30-284Z/webkit-unavailable.png) and [desktop retry](../../output/playwright/hashi-fixes-20261213/fee-preview/2026-12-13T13-29-38-399Z/webkit-ready.png) used synthetic balances and provider responses. The final 375-pixel tests check that the warning clears the footer and that Retry can receive a tap. Clearing the amount withdraws the estimate.
- The [official WebKit checks](../../output/playwright/hashi-fixes-20261213/browser-results.json) mounted Bridge, Stats, Swap, Bots, Store, Buy XOR and Get TS on their requested routes with zero failed requests and zero console errors.
- Wallet opened VAL with blank amounts and retained it after reload in [desktop Chromium](../../output/playwright/hashi-fixes-20261213/wallet/candidate-chromium.json) and [mobile WebKit](../../output/playwright/hashi-fixes-20261213/wallet/candidate-webkit.json). One forced Chromium reload cancelled an in-flight Pi request. The rerun waited for the active read to finish before reloading and passed without failures.
- The [Stats trace](../../output/playwright/hashi-fixes-20261213/polished-stats-graphql.json) used the real production indexer. All five requests returned HTTP 200. The three capability reads took 565, 6,232 and 717 ms. The two underlying chart reads still took about nine to ten seconds each.

These checks exercised a local static build. No funded wallet signed or sent a transaction. The screenshot alone cannot establish whether the original transfer settled.
