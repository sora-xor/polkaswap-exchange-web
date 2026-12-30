# Do extreme price moves predict failed Smart trades?

SORA v2 · XOR/DAI · December 19, 2026 UTC · Development replay

**Keep [Screen](../smart-unwind/README.md) as the trading reference.** Measuring the latest quote against local volatility helped identify risky extra orders. It did not increase completed rounds, reduce idle approvals, cut failures or improve cash on the 14 disjoint starts. All three variants matched Screen on those starts.

On 177 overlapping starts, the new rule, Shock, kept three of [Refresh’s](../smart-refresh/README.md) 49 extra delayed bids in each depth scenario. This avoided 45 misses and skipped one winner. The three retained bids filled and eventually earned XOR, each after at least one failed sale. All three replaced later orders. Two displaced more profitable trades at full depth.

Relative to Screen, Shock closed one more round at each delayed depth. Full-depth cash fell by 0.000387 XOR per scheduled start and half-depth cash rose by 0.002255 XOR but remained negative. Failures rose at both depths and no idle session began trading. The overlap and concentration in three quote hours make this insufficient evidence to change Smart.

The holdout and its metadata remained untouched. No production code, wallet, live trade or deployment changed.

## What changed

The [model](../../../scripts/bots/smart-shock-model.ts) follows the amount of DAI Smart would receive for the same XOR after pool charges, protection and integer rounding. A rise means more DAI per XOR. The model compares the signed move with the root mean square (RMS) of the preceding 24 hourly moves. The current move cannot inflate its own reference. An extreme move must strictly exceed twice that scale. A 50 basis point (bp) floor keeps nearly flat periods from turning tiny changes into extremes.

A 200 bp move qualifies as extreme in a market with a 60 bp local scale. In a market with a 120 bp scale it falls below the threshold. The model treats an extreme rise, an extreme fall and the next observation after each as separate cases. A new extreme takes priority. All other moves keep the [Refresh classifications](../smart-refresh/protocol.md).

The model estimates the chance of a reserve update during the delay and the chance of an adverse fill conditional on that update. It reprices the signed amount after transferring each comparable pair of reserve changes to the current pool. A receipt below the minimum or above the position cap counts as a miss. Both rates are smoothed. The model uses 503 books to find 476 complete transitions before matching on the current state. A partial observation may change the current signal. It never supplies an outcome label.

[ShockEntry](../../../scripts/bots/smart-shock-rule.ts) can sign a bid Screen declined. During an extreme or the following observation, it tests whether the bid would still be more likely to fill than miss if a reserve update were certain. This is a stress test, separate from the estimated fill probability. Every extra order must also pass the [terminal inventory test](../smart-horizon/protocol.md) at both sale depths. Estimated net cash must remain positive after dropping the largest gain, with no proceeds for unsold DAI. The average unsold debit conditional on purchase cannot exceed one sale fee.

ShockRisk can skip an accepted bid only if the most favorable estimate still predicts a majority of misses and a cash loss at both depths. Shock combines the two and is the only candidate eligible for promotion. Both decisions require matching updates in at least three 24-hour blocks. Sensitivity checks omit one block at a time, replacing the latest day with the preceding day when needed. Overlapping histories remain correlated.

All three variants leave Screen in control after a paid attempt, during the final day or when a fast clock is established. They preserve its sizing, protections, signature minima, retry logic and sales. The [protocol](protocol.md) and [input hashes](protocol.sha256) were frozen before scoring. The two development panels end by December 16, 2026 at 06:00 UTC. Reuse of these panels across studies limits what this experiment can establish about future performance.

## Account results

Each approval starts with 10 XOR for 336 hours, a 2 XOR network fee budget and 87.2% capital protection. Each paid attempt costs 0.100020612589707326 XOR. Both one-hour scenarios apply a 50 bp haircut. Half depth applies to sales.

Ten of the 14 disjoint starts were approved. The 177 overlapping daily starts include those disjoint starts and had 117 approvals. Mean cash is the change in spendable XOR after pool and network fees per scheduled start, including refusals at zero. Marked change also values remaining DAI at conservative liquidation prices. A fill is one buy or sale. A round closes when the lot has been sold. An idle approval submitted nothing. A fee-only approval paid for an attempt without a fill.

### 14 disjoint starts

| Execution       | Rule    | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen  |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Refresh |    34 |     17 |    2 |        0 |           0 |            0 |    0 |     +0.266047 |  +0.266047 |          4.21% |
| Immediate       | Shock   |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | Screen  |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Refresh |     8 |      4 |    3 |        3 |           3 |            1 |    0 |     +0.018497 |  +0.018497 |          3.46% |
| 1 h, full depth | Shock   |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, half depth | Screen  |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Refresh |     8 |      4 |    3 |        3 |           3 |            4 |    0 |     +0.024113 |  +0.024113 |          6.66% |
| 1 h, half depth | Shock   |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule    | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen  |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Refresh |   388 |    194 |   24 |        0 |           0 |            0 |    0 |     +0.227137 |  +0.227137 |          4.75% |
| Immediate       | Shock   |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180572 |  +0.180572 |          4.75% |
| 1 h, full depth | Screen  |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Refresh |    72 |     36 |   35 |       46 |          48 |            7 |    0 |     +0.000351 |  +0.000351 |          5.72% |
| 1 h, full depth | Shock   |    79 |     39 |   76 |        1 |           1 |            8 |    1 |     +0.020982 |  +0.025925 |          5.72% |
| 1 h, half depth | Screen  |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Refresh |    67 |     31 |   35 |       46 |          48 |           42 |    5 |     −0.037574 |  −0.008493 |          6.66% |
| 1 h, half depth | Shock   |    74 |     34 |   76 |        1 |           1 |           50 |    6 |     −0.010987 |  +0.022971 |          6.66% |

ShockEntry matched Shock on the main schedules. ShockRisk matched Screen. The [account comparison](impact.json) records 41 active and 76 idle approvals at both delayed depths for Screen and Shock. One previously fee-only start closed a profitable trade. Of the 76 idle approvals, 75 had unsigned proposals and one had no proposal.

## Why the three earlier buys mattered

A rapid move exceeds 50 basis points in magnitude. All three earlier bids followed rapid moves that were small relative to the preceding day. The [order audit](forecast.json) compares each move to its own local scale. The [cash differences](impact.json) include the orders Screen would have placed instead. Positive values favor Shock.

| Quote time UTC | Move, bp | Local RMS, bp | Full-depth profit | Full-depth difference | Half-depth profit | Half-depth difference |
| -------------- | -------: | ------------: | ----------------: | --------------------: | ----------------: | --------------------: |
| June 6, 00:00  |     −431 |           750 |         +0.039489 |             −0.162612 |         +0.435440 |             +0.262959 |
| July 23, 01:00 |     +472 |           720 |         +0.029269 |             −0.016947 |         +0.002103 |             −0.016332 |
| July 24, 04:00 |     +332 |           959 |         +0.011091 |             +0.111112 |         +0.052548 |             +0.152568 |
| Total XOR      |          |               |         +0.079850 |             −0.068448 |         +0.490090 |             +0.399195 |

The July 24 order replaced a failed buy. Its drawdown increased by 419 bp at full depth and 410 bp at half depth. The full-depth worst drawdown across all starts fell from 5.77% to 5.72%, while **mean drawdown rose** from 63.22 to 65.81 bp. At half depth the mean rose from 109.12 to 112.22 bp. Removing one of the three quote hours at a time left a full-depth cash difference between −0.179559 and +0.094165 XOR in total. At half depth the range was +0.136236 to +0.415527 XOR.

### Where the previous model missed

Of 49 Refresh additions per delayed depth, 40 followed an extreme rise in the DAI minimum across six quote hours. All 40 missed. Six more came in the hour after an extreme. Five missed at one quote time and one won at another. The forced-update check rejected all 46. The remaining three were the orders above. Screen itself had 11 successful signed buys after an extreme rise, all at a single quote hour. A blanket ban would have removed real fills.

Shock’s ordinary forecast still overestimated these 49 extra bids. Average predicted fill fell from 69.0% for Refresh to 63.6% for Shock, against 8.2% observed. Weighting each distinct hour equally gave 65.5% predicted and 36.4% observed. The stress test left only three orders eligible. These figures give little confidence in using the ordinary estimate to size up.

### Idle approvals

The [unsigned alternatives](forecast.json) are separate one-bid continuations of each original idle start. They share histories and capital, so their profits cannot be added as a strategy return.

| Depth | Proposals | Missed | Filled | Won | Closed at a loss | Unsold | Lots with failed sales |
| ----- | --------: | -----: | -----: | --: | ---------------: | -----: | ---------------------: |
| Full  |     1,283 |    225 |  1,058 | 114 |              477 |    467 |                    461 |
| Half  |     1,283 |    225 |  1,058 |  74 |              495 |    489 |                    461 |

The proposals cover 166 hours in 75 starts. The fill check rejected 142. The remaining 1,141 failed the terminal cash test. Across all proposals, only 14 passed the full-depth terminal test and none passed at half depth. In hindsight 74 won at both depths, across 14 starts and 34 hours. The 59 that also avoided all sale failures came from just four starts and 27 hours. The [paired audit](../../../tests/unit/scripts/bots/smart-shock-evidence.spec.ts) matches the two depths by start and quote time. These outcomes were unavailable at signing.

## What local volatility predicted

The [calibration audit](calibration.json) reprices a fixed one-XOR bid at each eligible development close. It measures whether the protected order would fill after an hour. A reserve change means that the endpoint books differ. Reversals within the interval may be invisible.

Across all 422 extremes, reserves changed 59.0% of the time, versus 38.3% outside extremes and the following hour. **Direction mattered.** After an extreme rise, 74.6% of changed books were adverse. After an extreme fall, 25.2% were adverse. Shock underestimated the frequency of book changes after extremes at 51.3%.

The error columns show mean squared probability error, also called the Brier score. Lower is better. “Common” counts hours with support for all models. Actual and predicted fills use that same sample. The prediction is Shock's ordinary forecast. The rapid group overlaps the other groups.

| Signal         | Hours | Common | Filled | Predicted | Trailing | Window |  Surge | Refresh |  Shock |
| -------------- | ----: | -----: | -----: | --------: | -------: | -----: | -----: | ------: | -----: |
| All            |  4874 |   4850 |  80.5% |     80.0% |   0.1542 | 0.1741 | 0.1847 |  0.1438 | 0.1439 |
| Extreme rise   |   212 |    198 |  59.1% |     63.7% |   0.2752 | 0.2353 | 0.2685 |  0.2418 | 0.2398 |
| Extreme fall   |   210 |    201 |  85.1% |     84.6% |   0.1386 | 0.1375 | 0.1778 |  0.1307 | 0.1310 |
| Following hour |   330 |    330 |  75.8% |     78.3% |   0.1878 | 0.1940 | 0.1977 |  0.1857 | 0.1793 |
| Other          |  4122 |   4121 |  81.7% |     80.7% |   0.1465 | 0.1714 | 0.1800 |  0.1364 | 0.1370 |
| Rapid          |  1750 |   1726 |  69.6% |     71.2% |   0.2196 | 0.2095 | 0.2250 |  0.2004 | 0.2011 |
| Extreme        |   422 |    399 |  72.2% |     74.3% |   0.2064 | 0.1860 | 0.2228 |  0.1859 | 0.1850 |

The best evidence for local volatility came in the **hour after an extreme**. Error fell from 0.1897 to 0.1849 in the older panel and 0.1490 to 0.1275 in the recent panel. Across all 330 such observations, conditional adverse error on 177 changed books fell from 0.2656 to 0.2307. Update error rose from 0.2285 to 0.2304. Across the complete seven-day blocks, the following-hour fill forecast improved in 15 of 26 older weeks and two of three recent weeks. Its total improvement persisted in each panel when the best week was omitted. For extreme moves themselves the older improvement disappeared on removing the best week, and recent error rose.

### Same signed move, different volatility

To separate the local scale from the size of the move, the [diagnostic](../../../scripts/bots/smart-shock-calibration.ts) pairs identical signed integer basis points within a panel, excluding observations that immediately followed an extreme. It weights each shared move equally and then weights hours within each side equally.

The older panel supplied 40 comparable moves, observed in 42 extreme and 50 non-extreme hours. When the same move was extreme, updates were **less** frequent at 40.0% versus 61.9% and fill rates were higher at 87.5% versus 70.0%. The recent panel supplied just two comparable moves and the order reversed. The unadjusted 59.0% update rate mixes different move sizes and market conditions. The matched data are too sparse to attribute higher failure risk to local volatility alone.

### Execution delay

Of 505 recent eligible signing hours, 352 had complete observations at all four delays. The comparison keeps those same hours throughout. Each lag has 25 extreme observations and 23 observations following extremes.

| Lag    | Group          | Bids | Changed | Missed | Predicted fill | Actual fill | Trailing | Refresh |  Shock |
| ------ | -------------- | ---: | ------: | -----: | -------------: | ----------: | -------: | ------: | -----: |
| 15 min | All            |  352 |      26 |     13 |          97.3% |       96.3% |   0.0357 |  0.0356 | 0.0356 |
| 15 min | Extreme        |   25 |       2 |      1 |          96.4% |       96.0% |   0.0387 |  0.0394 | 0.0396 |
| 15 min | Following hour |   23 |       5 |      1 |          96.3% |       95.7% |   0.0421 |  0.0429 | 0.0427 |
| 30 min | All            |  352 |      41 |     20 |          94.6% |       94.3% |   0.0537 |  0.0533 | 0.0530 |
| 30 min | Extreme        |   25 |       5 |      4 |          92.8% |       84.0% |   0.1468 |  0.1474 | 0.1479 |
| 30 min | Following hour |   23 |       7 |      2 |          92.7% |       91.3% |   0.0800 |  0.0823 | 0.0785 |
| 45 min | All            |  352 |      61 |     28 |          91.9% |       92.0% |   0.0734 |  0.0740 | 0.0730 |
| 45 min | Extreme        |   25 |       6 |      4 |          89.2% |       84.0% |   0.1427 |  0.1455 | 0.1460 |
| 45 min | Following hour |   23 |       9 |      4 |          89.0% |       82.6% |   0.1534 |  0.1563 | 0.1386 |
| 60 min | All            |  352 |      77 |     34 |          89.2% |       90.3% |   0.0877 |  0.0870 | 0.0862 |
| 60 min | Extreme        |   25 |       6 |      3 |          85.6% |       88.0% |   0.1074 |  0.1150 | 0.1165 |
| 60 min | Following hour |   23 |      10 |      4 |          85.4% |       82.6% |   0.1499 |  0.1536 | 0.1352 |

At 30 and 45 minutes four of the extreme bids missed. Three missed at 60 minutes. A bid can recover before inclusion. Linear scaling of an hourly update estimate misses some of this behavior. Observed rates use the actual quarter-hour books.

## Separating buy and sale delays

The [four timing paths](legs.json) hold the first order and its visible history fixed. The table shows the summed cash change for the 41 signed starts on the overlapping calendar under each combination. Every delayed leg takes one hour. These alternatives cannot be added together.

| Depth | Policy | Neither delayed | Only sale delayed | Only buy delayed | Both delayed |
| ----- | ------ | --------------: | ----------------: | ---------------: | -----------: |
| Full  | Screen |       +5.662393 |         +0.674279 |        +4.880111 |    +3.782298 |
| Full  | Shock  |       +5.717312 |         +0.862883 |        +4.971539 |    +3.713850 |
| Half  | Screen |       +2.481600 |         −0.509184 |        +2.341187 |    −2.343894 |
| Half  | Shock  |       +2.496328 |         −0.306056 |        +2.409831 |    −1.944699 |

The [sale audit](sales.json) used the same forecast on the protected XOR receipt for the exact DAI lot. It did not change the exit policy. At full depth seven of 40 first sales and one of seven retries failed. Shock’s sale fill error rose to 0.1757 from Refresh’s 0.1541 when evaluated on the same orders. At half depth 25 of 38 first sales and 25 of 46 retries failed. Error fell to 0.2605 from 0.2692, but the forecast still expected 65.2% fills compared with 40.5% observed. Failed sale fees across overlapping starts totaled 0.800165 XOR at full depth and 5.001031 XOR at half depth.

## Stability and decision

The combined candidate failed the [promotion criteria](verdict.json) against Screen, Recheck and Wait. It also failed the separate activity and risk criteria. The [frozen study](shock/summary.json) and [settled accounts](shock/grants.csv) show how little changed.

- Only 16 of 3,064 paired outcomes differed from Screen, across three start times. ShockRisk alone changed none. All 91 depth comparisons, 20 intrahour schedules, [337 acceleration times](shock/transitions.json) and [ten changing clocks](shock/clocks.json) matched Screen. The latest complete approval beginning December 2 at 07:00 UTC matched Screen on all three main schedules.
- The [alternating schedules](switch.json) retain separate histories of settled receipts. Disjoint results matched Screen. Across overlapping starts, starting fast increased fills by two and failures by one. Starting slow changed neither count. Mean cash fell slightly on both alternating schedules for overlapping starts.
- The [chronological selector](validation.json) used 502 hours of history and at least a day of embargo. Six folds chose ruleNone and five chose v22. The shared sign flips covered 70 policies, ten scenarios and four metrics. Minimum family-adjusted cash p-values against v22 across block lengths one through four were 1 for immediate execution, 0.50 for delayed full depth and 0.4375 for delayed half depth. Whole-panel flips gave 1 in all three cases.
- With identical primary account outcomes, all [paired bootstrap](shock/comparison.json) draws against Screen have zero cash difference. The 10,000 within-panel draws per block length supply no independent evidence about the three changed overlapping starts.

The next useful experiment is to estimate the net advantage of entering now over keeping the next opportunity, explicitly charging repeat sale fees at both depths. The three displaced trades show why a positive profit estimate alone can select a worse entry. No thresholds were changed in response to these results.

## Verification

Both independent replays used 676 pinned inputs and produced 43 byte-identical files. The [ledger tests](../../../tests/unit/scripts/bots/smart-shock-ledger.spec.ts) reconcile 441 traces per variant, including failed fees, order limits and inventory. The forecast audit reconstructed 2,860 decisions across the two delayed Shock calendars. The [causality tests](../../../tests/unit/scripts/bots/fixtures/smart-shock-causality.ts) alter future books, undisclosed receipts and hidden execution conditions while checking that past decisions stay fixed.

The [prior evidence](../smart-refresh/evidence.sha256) verified before and after replay. The [evidence manifest](evidence.sha256) covers the report, protocol, results, scripts, tests and fixtures. Post-score labels have no path into the entry rule.

All 67 new cases, 1,111 earlier Smart cases and 79 app execution and receipt cases passed across focused runs. One Shock causality test and the prior Horizon timing replay initially timed out under load. Both suites passed on rerun with the original limits. ESLint and Prettier passed. The focused TypeScript check with the patched simulator reproduced all 370 existing Substrate errors byte for byte and added none.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-shock
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in shockEntry shockRisk shock
do
  node --import tsx "$t/smart-shock-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-shock-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-shock-comparison.ts" "$out"
for tool in attribution verdict impact outcomes forecast legs sales
do
  node --import tsx "$t/smart-shock-$tool.ts" "$out" > "$out/$tool.json"
done
node --import tsx "$t/smart-shock-calibration.ts" > "$out/calibration.json"
for file in "$out"/*.json "$out"/{shockEntry,shockRisk,shock}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-shock-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
