# SORA v2 finality and Pi statistics, 15 December 2026

**Recovery confirmed on the public site at 13:51 JST (04:51 UTC).** Both Bots practice and Statistics passed guest WebKit checks. The cause of the original finality stall and the exact recovery time remain unknown. This investigation made no production changes.

## Recovery evidence

At 04:51 UTC, [Pi](../../output/playwright/pi-recovery-20261215/recheck1-pi.json) matched the [two production RPCs and archive](../../output/playwright/pi-recovery-20261215/recheck1-rpc.txt) at finalized block 28,730,249. On the [second check](../../output/playwright/pi-recovery-20261215/recheck2-pi.json), the indexed block advanced to 28,730,252 with the [same hash reported by all three sources](../../output/playwright/pi-recovery-20261215/recheck2-rpc.txt). Both samples preserved the hash at 28,729,615. Worker, statistics, history and core views were ready. Separate entitlement and full current-view capabilities remained off.

- [Statistics](../../output/playwright/pi-recovery-20261215/stats-recovered.json) displayed all five daily counters and both charts with zero GraphQL errors. [WebKit capture](../../output/playwright/pi-recovery-20261215/stats-recovered.png)
- [Bots practice](../../output/playwright/pi-recovery-20261215/pair-live.json) loaded 1,008 consecutive hourly closes through 13:00 JST on 15 December. Six checks covered direct, reversed and cross-token pairs, size changes and duration changes with 11 strategies. Layout checks passed at 1,440, 390 and 320 pixels. [Desktop](../../output/playwright/pi-recovery-20261215/pair-live-desktop.png) and [mobile](../../output/playwright/pi-recovery-20261215/pair-live-mobile.png) captures show the practice UI.

Both routes served the chart release with zero failed requests and browser errors. These checks used no wallet or trading actions.

## During the stall

**Current statistics remained unavailable at the 03:38 UTC check (12:38 JST).** Pi had indexed the latest finalized block reported by both SORA v2 nodes. Finality had not advanced during the checks. The cause remains undetermined.

## What users saw

The [public WebKit check](../../output/playwright/pi-recovery-20261215/stats-baseline.json) ran from 03:25:50 to 03:26:52 UTC. [Statistics](https://polkaswap.io/#/stats) loaded without failed requests or browser errors. All five one-day network cards, Volume and Fees displayed “Statistics unavailable”. The active-account query returned null and three price queries returned `STATS_CORE_NOT_READY` over HTTP 200. TVL and token supply displayed values, but the check did not establish their freshness.

[Bots practice](../../output/playwright/trading-charts-final-20261215/feature-status-live.json) could not obtain the latest complete hour on either side of the chart release. The route itself mounted. The browser requires both a completed hourly window and a fresh, finalized fee quote for a current study.

## Finalized head and worker

At [03:28:17 UTC](../../output/playwright/pi-recovery-20261215/rpc-detailed.txt), `ws.mof.sora.org` and `mof2.sora.org` agreed on finalized block **28,729,615** and best block 28,729,739. At [03:36:01 UTC](../../output/playwright/pi-recovery-20261215/rpc-3.txt), both nodes and the MOF2 archive still reported the same finalized hash while best had reached 28,729,741.

At [03:38:16 UTC](../../output/playwright/pi-recovery-20261215/resample-rpc.txt), the best height was 28,729,742, with 127 blocks still unfinalized. [Pi](../../output/playwright/pi-recovery-20261215/resample-pi.json) remained at 28,729,615. The [MOF node log](../../output/playwright/pi-recovery-20261215/finality-observation.txt) last showed the finalized height changing in its 00:56:08 UTC sample. [Reorganizations](../../output/playwright/pi-recovery-20261215/node-metrics.txt) at heights 28,729,616 and 28,729,617 each had a common ancestor at 28,729,615. They illustrate the risk of relying on the best chain. Their role in the stall is unknown.

The finalized block bears the timestamp **00:55:48 UTC** (09:55:48 JST). The time it reached finality is unknown. Its hash matches Pi’s checkpoint, `0xa8e4c7330c5717308acd5d636fe07b0b98efe62c90a5dba7709fa33cd2b8f856`.

Pi’s [initial](../../output/playwright/pi-recovery-20261215/health-initial.json) and [repeat](../../output/playwright/pi-recovery-20261215/health-4.json) checks showed a running worker with no recorded error. Its last successful index operation was at **00:56:09 UTC**. Lag was zero relative to the finalized head. The freshness check returned `last-success-stale`, with `workerReady`, `statsReady`, `historyReady` and `coreViewsReady` false.

The [archive comparison](../../output/playwright/pi-recovery-20261215/successor.txt) found the same 15 GRANDPA authorities in set 8,134 at the finalized block, its unfinalized successor and best block 28,729,740. All three reported `Live` with no pending change. Neither public node exposed `grandpa_roundState`, so actual vote participation remains unknown.

The approved RPC node showed a [synchronized best height](../../output/playwright/pi-recovery-20261215/voter-recheck.txt) and no GRANDPA messages waiting for block import. Its metrics cannot establish which validators are voting. SORA v2 operators need to check the active GRANDPA voters, peer connectivity, authority set 8,134 and vote targets around the 00:56 UTC incident. The observed set has 15 equal-weight authorities and a threshold of 11. The production worker, database, validators, IPFS pins and Bunny settings were left unchanged during this investigation.

## Verified historical data

- [14 December, 00:00–24:00 UTC](../../output/playwright/pi-recovery-20261215/completed-day.json) covered 24 complete calendar hours. The totals were 26 transactions, 11 active accounts, zero new accounts, one incoming and zero outgoing Ethereum bridge transactions, USD 367.23199357 in volume and [1.79048134535576113 XOR in fees](../../output/playwright/pi-recovery-20261215/replay.log).
- The [pool archive check](../../output/playwright/pi-recovery-20261215/validated.txt) validated 1,008 consecutive hourly closes ending at 00:00 UTC on 15 December for XOR pools with VAL, PSWAP, DAI, ETH, XSTUSD and XST. The last close used block 28,729,166.

Keep these closed periods separate from rolling one-day statistics and live quotes. Preserve Pi’s checkpoint and freshness checks. Do not index unfinalized blocks, fill gaps with zeros or infer personal reward eligibility from historical coverage.

## Offline practice replay

Open [the self-contained historical replay](../../output/playwright/pi-recovery-20261215/Polkaswap-replay.html) locally. Its embedded data came from the pinned production Pi endpoint and the production SORA v2 RPC. The published application's archive parser and practice engine ran in the retained release directory. The isolated read-only quote client used the application's historical research option and checked the genesis, denominator, height, block hash, chain timestamp, both route directions and the final hourly boundary hashes. There was no wallet connection, signing or transaction submission.

The 11 strategies run for 1, 3, 7 or 14 days on XOR against DAI, ETH, VAL or PSWAP. Each simulation uses 10 XOR starting capital, 2 XOR per order and 0.5% slippage. Network and pool fees estimated at block 28,729,615 apply across the historical window. XST and XSTUSD did not qualify for the minimum median depth of 20 XOR. The XSTUSD quote also failed fee validation. [WebKit tests](../../output/playwright/pi-recovery-20261215/test-replay.log) exercised all 176 selections at each of two widths, 1,280 and 390 pixels, with networking disabled. This offline file has no live actions.

## How to repeat the recovery checks

1. Poll `chain_getFinalizedHead` and `chain_getHeader` on both nodes and the archive. Verify repeated advances beyond 28,729,615 and matching `chain_getBlockHash` results at shared finalized heights, including the checkpoint.
2. At `https://pi.soramitsu.io/graphql`, check `_health` and `indexerCapabilities`. Verify the indexed height and last successful index timestamp advance, the indexed hash matches the chain at that height, and the worker catches up. Require `workerReady`, `statsReady`, `historyReady` and `coreViewsReady` to return true. Current views and entitlements have separate requirements.
3. From the web repo, run `node output/playwright/pi-recovery-20261215/stats-check.cjs recheck-1` with a fresh label each time. Require `passed: true`, zero GraphQL or browser errors and zero failed requests. Confirm all five cards and both one-day charts show values with complete coverage and that the footer’s indexer height advances.
4. Run the [guest practice check](../../output/playwright/trading-charts-final-20261215/check-pair-live.cjs) in a fresh evidence directory using the deployed release manifest and CID. Verify the latest 1,008 hours, matching close evidence, fee reads and practice output on desktop and mobile. A mounted Bots route alone does not confirm recovery.
