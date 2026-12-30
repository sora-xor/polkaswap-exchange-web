# Do reserve updates predict failed Smart orders?

SORA v2 · XOR/DAI · December 19, 2026 · Development replay

**Keep [Screen](../smart-unwind/README.md) as the trading reference.** Separating the probability of a reserve update from the direction of the move improved the fill forecast on 4,850 matched hourly bids. It performed poorly on the extra orders selected by the strategy. The model estimated a 69.0% average fill probability across 49 new signatures per delayed scenario. Four filled.

Immediate execution increased completed rounds from 14 to 17 on the disjoint calendar. Mean spendable change after fees rose from +0.216117 to +0.266047 XOR. With a one-hour delay, the three newly active approvals all paid a fee without filling. Completed rounds stayed at four. Mean spendable change fell from +0.039878 to +0.018497 XOR at full depth and from +0.045502 to +0.024113 at half depth.

No app default, wallet, live order or deployment changed. The holdout and its metadata remained untouched.

## From a quote to a fill probability

The [model](../../../scripts/bots/smart-refresh-model.ts) asks two questions about the exact proposed order.

1. **Will either reserve differ at execution?** Average the update rate over the last 24 hours with the historical update rate after similar books. Scale this by the estimated fraction of an hour to execution. Estimate the clock from settled receipts, with a full hour of exposure when no history is available.
2. **If reserves differ, will the order fail?** Transfer each comparable historical reserve change to the signing pool and reprice the order with the original integer floors, pool charge and signed haircut. A receipt below the minimum or above the position cap is adverse.

Multiplying the two probabilities gives the estimated chance of failure. A flat endpoint can conceal trades that reversed before the observation. Each binary frequency includes one extra example of each outcome to avoid assigning certainty from limited data.

The model uses 500 historical transitions with two prior observations in a 503-book window. It distinguishes the first unchanged book after an update, a longer pause, a rapid rise, a rapid fall and other reserve changes. A rapid move exceeds 50 symmetric basis points per hour in the protected DAI receipt for the same XOR input. Rising means the buyer can receive more DAI. A reserve change counts even when rounding leaves the protected quote unchanged.

### What could change a decision

[RefreshEntry](../../../scripts/bots/smart-refresh-rule.ts) may sign an opening Screen rejected. Even after dropping each day in turn, the purchase must be more likely to fill than miss. At both full and half sale depth, [Horizon’s terminal inventory test](../smart-horizon/protocol.md) must show positive expected spendable XOR after removing the best path’s gain. It charges failed attempts and gives no credit for unclosed lots. Average stranded debit conditional on a fill must fit within one sale fee.

**RefreshRisk** may skip an opening only when even the most favorable estimate has a majority of misses and negative expected cash at both depths. **Refresh** combines the two and is the only candidate for promotion. All changes require matching updates in at least three distinct 24-hour blocks. Omitting the latest block uses the preceding day’s update rate. These omissions measure sensitivity. They do not create independent samples.

All variants retain Screen on an established fast clock, in the final day and after any paid attempt. They preserve the original size, impact guard, signed minimum, budget, protections, retry logic and exits. The [protocol](protocol.md) and [input hashes](protocol.sha256) were frozen before scoring. No threshold changed afterward. Both development panels have been reused across studies. The final development hour is December 16, 2026 at 06:00 UTC.

## Account results

Ten of 14 disjoint starts were approved. The overlapping calendar contains those same starts and has 117 approvals out of 177. Each approval begins with 10 XOR for 336 hours, protects 87.2% of capital and budgets 2 XOR for network fees. Each paid attempt costs 0.100020612589707326 XOR. Cash changes include network and pool costs once. Both delayed scenarios apply a 50 basis point haircut. Half depth affects sales.

Means include refusals at zero. Cash is spendable XOR. Marked results also value unsold DAI at conservative liquidation prices. A fill is one successful buy or sale. A completed round closes a DAI lot. Idle and fee-only counts refer to approvals.

### 14 disjoint starts

| Execution       | Rule    | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen  |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Refresh |    34 |     17 |    2 |        0 |           0 |            0 |    0 |     +0.266047 |  +0.266047 |          4.21% |
| 1 h, full depth | Screen  |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Refresh |     8 |      4 |    3 |        3 |           3 |            1 |    0 |     +0.018497 |  +0.018497 |          3.46% |
| 1 h, half depth | Screen  |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Refresh |     8 |      4 |    3 |        3 |           3 |            4 |    0 |     +0.024113 |  +0.024113 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule    | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen  |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Refresh |   388 |    194 |   24 |        0 |           0 |            0 |    0 |     +0.227137 |  +0.227137 |          4.75% |
| 1 h, full depth | Screen  |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Refresh |    72 |     36 |   35 |       46 |          48 |            7 |    0 |     +0.000351 |  +0.000351 |          5.72% |
| 1 h, half depth | Screen  |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Refresh |    67 |     31 |   35 |       46 |          48 |           42 |    5 |     −0.037574 |  −0.008493 |          6.66% |

RefreshEntry matched Refresh across all 3,064 comparisons. RefreshRisk matched Screen. No veto appeared in the recorded decisions. The [full attribution](attribution.json) includes both separate variants.

Worst drawdown stayed at 4.21% on the immediate disjoint calendar. Mean drawdown rose from 1.47% to 1.66%. At delayed full depth it rose from 0.80% to 1.02%, and at half depth from 1.27% to 1.49%. All three overlapping runs also had higher mean drawdown.

## Why fewer idle sessions did not translate into more delayed fills

The [matched starts](impact.json) distinguish an approval with a fill, a paid miss with no fill and a genuinely idle approval. Total changes below are summed across overlapping starts. They are not a compounded wallet return.

- **Immediate.** All 17 newly active approvals acquired DAI. Spendable XOR across all starts rose by 8.255912 after fees, including 6.848106 from the newly active starts.
- **One hour.** All 41 newly active approvals were fee-only at both depths. Together they lost 4.100845 XOR in each scenario. Eleven previously active approvals changed their first order. Starts with a fill fell from 39 to 36. The net change across all starts was −3.720161 XOR at full depth and −4.306729 at half depth.
- **Concentration.** Dropping any one changed quote hour left the immediate gain positive and both delayed changes negative. The newly active delayed approvals shared just five quote hours. The same 41 approvals appear at both sale depths.

### Five hours explain all new fee-only starts

The [forecast audit](forecast.json) independently priced 1,283 unsigned proposals on 75 original idle histories. The remaining idle approval had no opening. Five proposals failed the access test and 1,235 failed the terminal cash requirement. The remaining 43 proposals covered 41 starts. Only the first accepted proposal in a start can actually be submitted under this rule.

| Quote UTC          | Eligible proposals | Actual new starts | Update estimate | Adverse if updated | Fill estimate | Lowest fill after omissions | Filled |
| ------------------ | -----------------: | ----------------: | --------------: | -----------------: | ------------: | --------------------------: | -----: |
| June 19, 20:00     |                 13 |                13 |          61.80% |             63.33% |        60.85% |                      59.37% |      0 |
| July 5, 20:00      |                  2 |                 2 |          30.64% |             72.41% |        77.81% |                      77.06% |      0 |
| July 6, 13:00      |                 10 |                 8 |          38.26% |             71.42% |        72.66% |                      71.70% |      0 |
| August 3, 16:00    |                  5 |                 5 |          40.23% |             46.66% |        81.22% |                      77.40% |      0 |
| September 3, 18:00 |                 13 |                13 |          34.89% |             84.21% |        70.61% |                      68.15% |      0 |

Reserves changed adversely in all five hours. For example, on September 3 the model recognized a high conditional risk but gave a reserve update only a 34.89% chance. That left the combined fill estimate above 70%. Grouping all rapid rises together borrowed evidence from much smaller moves.

The original idle alternatives included 114 profitable single-bid outcomes at full depth and 74 at half depth. All were in the group that failed the terminal cash test. The same group also contained 467 and 489 unclosed lots respectively. Counting the profitable alternatives alone would rely on hindsight.

### Forecast accuracy on selected orders

The [receipt reconciliation](outcomes.json) checks the original signed terms, failed attempts and later replacement orders. Of 49 earlier or additional signatures on the overlapping delayed calendar, 45 failed. Four filled and closed profitably at both depths. Seven of the eleven signing hours had no successful purchase. The following Brier errors average within each distinct signing hour before pooling. The error columns use bids for which all three models supplied forecasts.

| Population                           | Proposals | Matched | Window |  Surge | Refresh |
| ------------------------------------ | --------: | ------: | -----: | -----: | ------: |
| Screen signed                        |        41 |      41 | 0.1869 | 0.2601 |  0.1395 |
| Idle alternatives                    |     1,283 |   1,251 | 0.1777 | 0.1721 |  0.1244 |
| Idle alternatives during rapid moves |       222 |     190 | 0.2062 | 0.1574 |  0.2318 |
| Refresh additions                    |        49 |      21 | 0.1809 | 0.2023 |  0.3215 |
| Refresh signed                       |        82 |      54 | 0.2029 | 0.2647 |  0.2180 |

Across all eleven hours of Refresh additions, mean predicted update probability was 51.6% and eight books changed (72.7%). On those eight hours the model predicted 61.0% adverse outcomes. Seven were adverse (87.5%). Both components underestimated risk after the entry and exit filters selected these orders.

## Which delay erased the apparent gains?

The [four-clock replay](legs.json) keeps the first signed price, original history and 50 basis point haircut fixed. It varies the time to the first purchase receipt and to subsequent sale receipts independently. Each cell sums the first lot’s change in spendable XOR through closure or expiry, or just the fee if the first bid missed. Overlapping starts share quotes. The sums isolate execution effects and cannot be compounded.

| Signed first bids | Sale depth | Bids | Both immediate | Only buys delayed | Only sales delayed | Both delayed |
| ----------------- | ---------- | ---: | -------------: | ----------------: | -----------------: | -----------: |
| Screen            | Full       |   41 |      +5.662393 |         +4.880111 |          +0.674279 |    +3.782298 |
| Surge             | Full       |   41 |      +5.662393 |         +4.990036 |          +0.674279 |    +3.939822 |
| Refresh           | Full       |   82 |     +22.957245 |         +0.227972 |         +16.170799 |    +0.262178 |
| Refresh additions | Full       |   49 |     +17.596395 |         −4.269601 |         +16.888316 |    −4.346627 |
| Screen            | Half       |   41 |      +2.481600 |         +2.341187 |          −0.509184 |    −2.343894 |
| Surge             | Half       |   41 |      +2.481600 |         +2.476105 |          −0.509184 |    −2.233687 |
| Refresh           | Half       |   82 |     +18.377104 |         −2.202101 |         +12.662392 |    −6.450582 |
| Refresh additions | Half       |   49 |     +16.265517 |         −4.318610 |         +14.521540 |    −3.984319 |

All 49 added signatures earned a profit with immediate execution on both legs. Delaying only sales left 46 profitable rounds at full depth and 47 at half depth. Delaying the purchase left just four at either depth, even with immediate sales. Improving sale execution alone could not recover the paid misses.

## Did separating the two risks help?

The [fixed-size audit](calibration.json) priced a hypothetical 1 XOR purchase at every eligible hourly close with 502 prior hours and a next book, independently of Smart’s triggers. Every bid retained its own protected minimum and cap. There were 4,874 eligible hours, 2,003 changes in reserves at the next close and 959 misses. All misses were below the minimum.

Brier error measures mean squared probability error. Lower is better. The trailing comparison uses the previous 502 transitions at each signing time, without grouping by price movement. Only changed books contribute to conditional adverse error. Fill and update errors use all eligible hours.

| Panel  | Stage   | Cases | Observed | Predicted | Trailing | Refresh |
| ------ | ------- | ----: | -------: | --------: | -------: | ------: |
| Older  | update  |  4369 |   43.31% |    44.26% |   0.2326 |  0.2065 |
| Older  | adverse |  1892 |   48.36% |    47.61% |   0.2511 |  0.2400 |
| Older  | fill    |  4369 |   79.06% |    78.91% |   0.1641 |  0.1521 |
| Recent | update  |   505 |   21.98% |    24.36% |   0.1739 |  0.1645 |
| Recent | adverse |   111 |   39.64% |    44.23% |   0.2454 |  0.2508 |
| Recent | fill    |   505 |   91.29% |    89.15% |   0.0799 |  0.0799 |
| Pooled | update  |  4874 |   41.10% |    42.20% |   0.2265 |  0.2021 |
| Pooled | adverse |  2003 |   47.88% |    47.43% |   0.2508 |  0.2406 |
| Pooled | fill    |  4874 |   80.32% |    79.97% |   0.1553 |  0.1446 |
| Rapid  | update  |  1750 |   60.17% |    57.45% |   0.2572 |  0.2256 |
| Rapid  | adverse |  1053 |   51.00% |    50.20% |   0.2516 |  0.2295 |
| Rapid  | fill    |  1750 |   69.31% |    71.08% |   0.2219 |  0.2019 |

The update estimate improved on the trailing rate in both panels. Conditional adverse forecasts improved on the older panel but were worse on the recent one. Only 111 recent reserve changes informed that comparison.

### Same bids across models

The table compares [Window](../smart-window/README.md), [Surge](../smart-surge/README.md), the trailing rate and Refresh only where every method supplied a forecast. The observed and predicted rates cover those matched bids. All four error columns use the same bids in each row.

| Panel  | Move       | Bids | Fills | Matched | Observed | Predicted | Trailing | Window |  Surge | Refresh |
| ------ | ---------- | ---: | ----: | ------: | -------: | --------: | -------: | -----: | -----: | ------: |
| Older  | All        | 4369 |  3454 |    4347 |   79.23% |    78.95% |   0.1630 | 0.1787 | 0.1892 |  0.1513 |
| Older  | Rapid      | 1647 |  1126 |    1625 |   68.68% |    70.47% |   0.2253 | 0.2133 | 0.2286 |  0.2046 |
| Recent | All        |  505 |   461 |     503 |   91.45% |    89.15% |   0.0786 | 0.1343 | 0.1459 |  0.0787 |
| Recent | Rapid      |  103 |    87 |     101 |   85.15% |    80.63% |   0.1285 | 0.1493 | 0.1672 |  0.1334 |
| Pooled | All        | 4874 |  3915 |    4850 |   80.49% |    80.01% |   0.1542 | 0.1741 | 0.1847 |  0.1438 |
| Pooled | Quiet      | 3124 |  2702 |    3124 |   86.49% |    84.95% |   0.1181 | 0.1545 | 0.1625 |  0.1125 |
| Pooled | Rapid      | 1750 |  1213 |    1726 |   69.64% |    71.06% |   0.2196 | 0.2095 | 0.2250 |  0.2004 |
| Pooled | Rapid rise |  888 |   540 |     873 |   61.40% |    62.60% |   0.2609 | 0.2438 | 0.2644 |  0.2304 |
| Pooled | Rapid fall |  862 |   673 |     853 |   78.08% |    79.73% |   0.1774 | 0.1745 | 0.1847 |  0.1698 |

Across 4,850 matched bids, Refresh improved on all three comparisons. On the 1,726 matched rapid moves the error fell from 0.2250 for Surge to 0.2004 for Refresh. On the recent panel, the trailing rate narrowly beat Refresh overall and on rapid moves. This limits the evidence that the improvement will persist.

### Shorter execution delays

The recent panel contained 352 complete sets of books at the signing hour and 15, 30, 45 and 60 minutes later. The other 153 eligible hours were excluded from every shorter-clock comparison. These fixed-clock projections use the stated lag. There are no repeat submissions or sales in this exercise.

| Lag    | Component | Cases | Observed | Forecast | Trailing error | Refresh error |
| ------ | --------- | ----: | -------: | -------: | -------------: | ------------: |
| 15 min | update    |   352 |    7.39% |    6.04% |         0.0686 |        0.0678 |
| 15 min | adverse   |    26 |   50.00% |   43.27% |         0.2612 |        0.2700 |
| 15 min | fill      |   352 |   96.31% |   97.35% |         0.0357 |        0.0356 |
| 30 min | update    |   352 |   11.65% |   12.08% |         0.1033 |        0.0996 |
| 30 min | adverse   |    41 |   48.78% |   43.37% |         0.2564 |        0.2616 |
| 30 min | fill      |   352 |   94.32% |   94.70% |         0.0537 |        0.0533 |
| 45 min | update    |   352 |   17.33% |   18.13% |         0.1442 |        0.1383 |
| 45 min | adverse   |    61 |   45.90% |   43.43% |         0.2521 |        0.2598 |
| 45 min | fill      |   352 |   92.05% |   92.05% |         0.0734 |        0.0740 |
| 60 min | update    |   352 |   21.88% |   24.17% |         0.1739 |        0.1653 |
| 60 min | adverse   |    77 |   44.16% |   43.17% |         0.2478 |        0.2523 |
| 60 min | fill      |   352 |   90.34% |   89.40% |         0.0877 |        0.0870 |

There were 13 misses after 15 minutes and 34 after an hour. The update estimate improved at all four delays. The adverse estimate was worse at all four, with only 26 to 77 changed books per delay. A better estimate of overall execution frequency can mask weak direction forecasts on the books that moved.

### Stability across weeks

Each panel starts a new set of disjoint seven-day blocks at its first scorable hour. This diagnostic excludes the last partial week of each panel. Counts show how often Refresh had lower Brier error than the trailing rate.

| Panel  | Complete weeks | Update | Adverse after update | Matched fill |
| ------ | -------------: | -----: | -------------------: | -----------: |
| Older  |             26 |     25 |                   19 |           25 |
| Recent |              3 |      3 |                    1 |            1 |

Against Surge, Refresh improved matched fill error in 25 of 26 older weeks and all three recent weeks. Weekly estimates still share trailing history. They describe consistency within this sample.

## How did the sale forecasts perform?

The [separate audit of signed sales](sales.json) reprices the actual DAI amount at the visible depth, including any previous partial sale. A retry follows a failed sale before the next successful receipt. No sale forecast influenced the trading decisions. The trailing model counts previous one-hour changes and misses on the same size.

| Refresh sales | Settled attempts | Changed | Failed | Failure fees XOR | Actual fill | Predicted fill | Trailing error | Refresh error |
| ------------- | ---------------: | ------: | -----: | ---------------: | ----------: | -------------: | -------------: | ------------: |
| Full depth    |               43 |      15 |      7 |         0.700144 |       83.7% |          74.9% |         0.1360 |        0.1486 |
| Half depth    |               73 |      51 |     42 |         4.200866 |       42.5% |          65.9% |         0.4017 |        0.2581 |

At half depth, 21 of 34 first attempts failed and 21 of 39 retries failed. The model expected updates on 55.9% of sales and adverse receipts on 63.0% of those updates. The observed rates were 69.9% and 82.4%. Even though the score improved on the trailing model, expected fill remained too optimistic. Giving each quote hour equal weight yielded errors of 0.2399 for Refresh versus 0.3235 for the trailing model at half depth and 0.2243 versus 0.2513 at full depth.

## When execution speed changed

The [alternating schedules](switch.json) preserve each policy’s own history of settled receipts. They alternate immediate and delayed starts within each panel and calendar phase. The first clock determines which starts face a delay.

| Starting clock | Starts | Fills, Screen → Refresh | Failures | Unsold |         Mean cash XOR | Worst drawdown |
| -------------- | -----: | ----------------------: | -------: | -----: | --------------------: | -------------: |
| Fast           |     14 |                 14 → 19 |    0 → 2 |  0 → 1 | +0.067234 → +0.061521 |  2.94% → 5.96% |
| Slow           |     14 |                 14 → 16 |    2 → 2 |  0 → 0 | +0.086775 → +0.114014 |  4.21% → 4.21% |
| Fast           |    177 |               176 → 222 |  17 → 39 |  0 → 6 | +0.064498 → +0.057852 |  4.21% → 6.65% |
| Slow           |    177 |               111 → 189 |  10 → 23 |  1 → 3 | +0.041193 → +0.087426 |  5.77% → 5.96% |

The sign of the cash change depended on which starts received fast execution. Treating the immediate result as a forecast for the next grant would require knowing the future clock.

## Robustness and decision

**Retain Screen.** Refresh failed the [promotion requirements](verdict.json) against Screen, Recheck and Wait, including the separate activity and risk checks. Lower error on ordinary hourly opportunities did not translate into reliable execution on the bids selected for trading.

- [Paired accounts](refresh/grants.csv) differed from Screen in 619 of 3,064 comparisons across 57 start times. All 91 immediate depth tests had more fills and fewer idle approvals. Cash rose at 83 depths and fell at eight. Worst drawdown increased at 16 depths. All 20 intrahour account schedules matched Screen. The latest complete grant, starting December 2 at 07:00 UTC, matched Screen on the three main schedules.
- Across [337 acceleration times](refresh/transitions.json), cash rose on 282 and fell on 55. Failures increased on 197 and worst drawdown increased on 66. Across [ten changing clocks](refresh/clocks.json), cash rose on six and fell on four. Failures increased on nine. These scenarios reuse the primary starts.
- The [chronological selector](validation.json) used 502 hours of history and at least one day of embargo. Six folds chose ruleNone and five chose v22. The shared sign flips included 67 policies across ten scenarios and four metrics. Across block lengths one to four, the lowest family-adjusted cash p-values versus v22 were 1 immediately, 0.50 at delayed full depth and 0.4375 at delayed half depth. Whole-panel flips yielded 1 for both delays.
- The [paired bootstrap](refresh/comparison.json) used 10,000 within-panel draws for each block length against Screen and Wait. With one-start blocks, 95% intervals for the cash change per disjoint start versus Screen were [0, +0.120294] XOR immediately and [−0.042866, 0] at each delayed depth. Three-start blocks still included zero. Repeated use of the development panels limits any inference about future performance.

For a follow-up, test whether the size of the recent move relative to local volatility predicts an imminent update. Score that forecast specifically on proposals that pass the terminal cash test, including the chance of a failed sale on the resulting lot. Avoid choosing cutoffs to explain the five observed hours.

## Verification

Two independent runs with 656 pinned inputs reproduced 43 byte-identical outputs. [Decision tests](../../../tests/unit/scripts/bots/fixtures/smart-refresh-causality.ts) changed future books, hidden execution conditions and undisclosed receipts. The forecast audit reproduced 2,614 opening decisions for Refresh across the delayed calendars. The ledger checks reconciled 441 traces per variant, including fees, signed limits and remaining balances.

All 58 new tests, 1,053 earlier Smart tests and 79 app execution and receipt tests passed. One older Regime validation subprocess timed out during concurrent replays. Its three-test file passed separately with the original timeout. ESLint and Prettier passed. The focused TypeScript check including the patched simulator reproduced the same 370 pre-existing Substrate diagnostics byte for byte.

The [Surge evidence](../smart-surge/evidence.sha256) verified before this run. The [new evidence manifest](evidence.sha256) covers the protocol, results, report, scripts, patches, tests and fixtures. Post-score diagnostics have no path back into the decision code.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-refresh
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in refreshEntry refreshRisk refresh
do
  node --import tsx "$t/smart-refresh-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-refresh-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-refresh-comparison.ts" "$out"
for tool in attribution verdict impact outcomes forecast legs sales
do
  node --import tsx "$t/smart-refresh-$tool.ts" "$out" > "$out/$tool.json"
done
node --import tsx "$t/smart-refresh-calibration.ts" > "$out/calibration.json"
for file in "$out"/*.json "$out"/{refreshEntry,refreshRisk,refresh}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-refresh-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{surge,horizon,rebound,joint,window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
