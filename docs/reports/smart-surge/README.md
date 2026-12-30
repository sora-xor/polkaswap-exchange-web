# Can Smart predict failed purchases during rapid price moves?

SORA v2 · XOR/DAI · December 19, 2026 · Development replay

**Keep [Screen](../smart-unwind/README.md) as the research reference.** Surge made no difference to the 14 disjoint starts under immediate or one-hour execution. Six of ten approvals stayed idle under either delay. Across 177 overlapping starts, each delayed scenario gained one completed round. Mean spendable XOR after fees rose by 0.000890 per start at full sale depth and 0.000623 at half depth. The half-depth result stayed negative. Neither delay reduced idle approvals.

All of the improvement came from one previously studied July 25 start during a pause. Entering earlier during a rapid rise on July 23 earned less than waiting. The rapid-move veto had no effect. The new model also had higher forecast error than the prior model on rapid moves across both panels. No app default, wallet or live order changed.

## What changed

In the [previous Horizon run](../smart-horizon/README.md), all 36 newly active delayed starts paid for bids that failed. Those bids shared just three quote hours. This study tests whether the size, direction and pace of the move predict which bids can survive the delay. No dates, known future execution conditions or unpaid proceeds enter an order.

- The [fill model](../../../scripts/bots/smart-surge-model.ts) reprices the proposed XOR input at the preceding book with identical costs. A rapid move exceeds 50 symmetric basis points per hour in the protected DAI received for the same XOR. A rise means the bidder can buy more DAI. Historical rapid moves must be at least as large and in the same direction. The distance also uses the previous hour, the preceding separate day and the change in the product of pool reserves.
- Each match contributes one next-hour reserve move, transferred to the current pool. The forecast mixes immediate and delayed execution using the estimated lag. It charges one additional miss for uncertainty. The stress calculation also checks the next changed book when a historical quote stayed flat. It counts an unavailable update within a day as adverse. A missing forecast stays missing.
- [SurgeEntry](../../../scripts/bots/smart-surge-rule.ts) can add an unsigned proposal with more than a day remaining. At least three matched days must support the estimate, stressed fill probability must exceed half, and the guaranteed DAI lot must pass [Horizon’s terminal cash test](../smart-horizon/protocol.md) at full and half sale depth. That test includes failed buy fees, removes the best path’s gain and limits average unsold debit to one sale fee.
- **SurgeRisk** can skip a rapid-move admission. It requires at least three matched days, a majority of misses even after forgiving one, and negative expected spendable XOR at both depths. **Surge** combines these two rules and is the only promotion candidate. All three keep Screen’s established fast clock, order size, signed minimum, budget, protections, subsequent orders and exits.

The [protocol](protocol.md) and [input hashes](protocol.sha256) were fixed before scoring. The same two development panels have informed earlier studies. The last development hour was December 16, 2026 at 06:00 UTC. No threshold changed after scoring. The holdout and its metadata were left untouched.

## Account results

Ten of the 14 disjoint starts received approval. The 177 overlapping daily starts include those 14 and have 117 approvals. Each approval starts with 10 XOR, runs for 336 hours and protects 87.2% of capital with a 2 XOR network fee budget. Each paid attempt costs 0.100020612589707326 XOR. Pool fees affect the receipt. The reported changes include both costs once. Refusals contribute zero to mean changes per scheduled start.

A fill is one successful buy or sale. A completed round closes the DAI lot. Idle and fee-only counts use approved starts. Mean cash measures spendable XOR. The marked change includes remaining DAI at a conservative liquidation value. Both one-hour scenarios apply a 50 basis point haircut. Half depth affects sales.

### 14 disjoint starts

| Execution       | Rule   | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------ | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Surge  |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | Screen |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Surge  |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, half depth | Screen |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Surge  |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule   | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------ | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Surge  |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| 1 h, full depth | Screen |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Surge  |    79 |     39 |   76 |        1 |           1 |            5 |    1 |     +0.022259 |  +0.027202 |          5.72% |
| 1 h, half depth | Screen |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Surge  |    74 |     34 |   76 |        1 |           1 |           49 |    6 |     −0.012620 |  +0.021339 |          6.66% |

SurgeEntry matched Surge and SurgeRisk matched Screen on every account result. The [full comparison](attribution.json) includes the separate variants. No idle approval began trading. At both delayed depths the number of approved starts with at least one fill rose from 39 to 40. One formerly fee-only start closed a profitable round. Failed buys fell from two to one. A new failed sale offset that reduction at half depth.

Worst full-depth drawdown fell from 5.77% to 5.72% on the overlapping calendar. Mean drawdown rose from 0.6322% to 0.6406% at full depth and from 1.0912% to 1.1061% at half depth. Total fees rose by 0.113951 and 0.214292 XOR respectively. Six unsold lots explain the positive mark and negative spendable change at half depth.

## Which decisions mattered?

Both changed first bids were signed an hour earlier than Screen. The [matched orders](outcomes.json) hold approvals and prior histories fixed. Each row measures the first trade after fees, including a paid miss. Times are UTC.

| Surge bid      | DAI per XOR move | Stressed fill | Sale depth | Screen XOR | Surge XOR | Change XOR |
| -------------- | ---------------: | ------------: | ---------- | ---------: | --------: | ---------: |
| July 23, 01:00 |          +472 bp |        63.63% | Full       |  +0.046216 | +0.029269 |  −0.016947 |
| July 23, 01:00 |          +472 bp |        63.63% | Half       |  +0.018435 | +0.002103 |  −0.016332 |
| July 25, 03:00 |             0 bp |        56.25% | Full       |  −0.100021 | +0.074451 |  +0.174471 |
| July 25, 03:00 |             0 bp |        56.25% | Half       |  −0.100021 | +0.026518 |  +0.126539 |

On July 23 both bids filled, but entering earlier tied up DAI for 206 hours and reduced profit. On July 25 Screen’s later bid missed. Surge closed in 14 hours at full depth and recovered after one failed sale in 19 hours at half depth. [Omitting July 25](impact.json) turns the summed delayed gains of 0.157524 and 0.110207 XOR into losses of 0.016947 and 0.016332. The July 25 result also appeared in [Rebound](../smart-rebound/README.md). Reusing that start provides no independent confirmation.

The one remaining failed purchase came after a +1,070 bp move on July 24 at 19:00. Three of four matched moves missed. Including one extra adverse example gave a 20% fill forecast. Forgiving one historical miss gave exactly 50% success. The rule required a strict majority of misses to veto. We kept the tie rule fixed.

## Did the model identify Horizon’s failed purchases?

[Reconstructing all 40 Horizon additions](forecast.json) at each delayed depth showed why Surge did not repeat any of the 36 misses. Two hours had no equally large prior move in the same direction. Those 26 cases were abstentions. The remaining ten had exactly 50% stressed access. Surge also skipped two bids that would have filled profitably. Counting only the misses it avoided would overstate its value.

| Horizon signing time UTC | Starts | Original estimated fill | Surge stressed fill | Observed fills |
| ------------------------ | -----: | ----------------------: | ------------------: | -------------: |
| June 19, 20:00           |     13 |                  66.66% |            No match |              0 |
| July 6, 13:00            |     10 |                  60.00% |              50.00% |              0 |
| September 3, 18:00       |     13 |                  64.28% |            No match |              0 |

## Why the idle count held steady

Of 76 idle approvals under each delay, one had no opening and 75 produced unsigned proposals. The [single-bid alternatives](../smart-rebound/entry.json) use those original Screen histories. Each calculation submits just one hypothetical proposal on the original history. Multiple proposals can describe the same start, so their profits cannot be added to a portfolio.

| First unmet condition        | Proposals | Missed | Filled | Profitable, full | Unsold, full | Profitable, half | Unsold, half |
| ---------------------------- | --------: | -----: | -----: | ---------------: | -----------: | ---------------: | -----------: |
| Three matched days           |        41 |     40 |      1 |                1 |            0 |                1 |            0 |
| Majority under stress        |     1,026 |    176 |    850 |               92 |          410 |               52 |          427 |
| Terminal cash at both depths |       216 |      9 |    207 |               21 |           57 |               21 |           62 |
| Total                        |     1,283 |    225 |  1,058 |              114 |          467 |               74 |          489 |

The 216 proposals passing the buy test spanned 25 starts and 29 quote hours. Just 21 closed profitably at each depth. Of the other filled proposals, 129 closed at a loss and 57 remained open at full depth. At half depth the corresponding counts were 124 and 62. This is the main obstacle to converting idle time into profitable trades.

### Errors on proposed and signed orders

The [forecast audit](forecast.json) reconstructs decisions before attaching outcomes. Brier scores use identical bids with available estimates. For equal-hour scoring, average the errors within a quote hour first. Scores below apply at either delayed depth because the purchase receipts match.

| Sample                | Scored bids | Hours | Window per bid | Surge per bid | Window per hour | Surge per hour |
| --------------------- | ----------: | ----: | -------------: | ------------: | --------------: | -------------: |
| Screen signed         |          41 |    12 |         0.2850 |        0.4337 |          0.1869 |         0.2601 |
| Screen signed, rapid  |          23 |     4 |         0.4254 |        0.6640 |          0.3346 |         0.4658 |
| Screen idle proposals |       1,251 |   161 |         0.1622 |        0.1636 |          0.1777 |         0.1721 |
| Screen idle, rapid    |         190 |    30 |         0.1946 |        0.1774 |          0.2062 |         0.1574 |
| Horizon additions     |          14 |     5 |         0.2751 |        0.2198 |          0.1222 |         0.1655 |
| Surge signed          |          41 |    12 |         0.2778 |        0.4263 |          0.1622 |         0.2347 |

The model performed better on rapid idle proposals with historical matches. It abstained on 32 of 222 rapid idle proposals. Its apparent per-bid advantage on Horizon additions reversed when each distinct quote hour received equal weight.

## What a rapid move predicts

The [hourly audit](calibration.json) priced one hypothetical 1 XOR bid at each of 4,874 eligible development hours, independently of Smart’s triggers. It retained the same signed minimum, 5% impact limit and position cap from signing through a one-hour delay. All 959 misses were below the minimum. None exceeded the cap. This exercise measures purchase execution alone.

Of 888 rapid rises in DAI per XOR, 348 missed (39.2%). After rapid falls, 189 of 862 missed (21.9%). After quiet moves the count was 422 of 3,124 (13.5%). The gap between directions largely disappeared in the recent panel. The 1,750 rapid hours included 697 with unchanged next books.

The proportion of unchanged books also shifted. At the next hourly close, 633 of 1,647 rapid moves in the older panel had unchanged reserves, compared with 64 of 103 in the recent panel. Among changed books after rapid rises, 338 of 511 older bids missed (66.1%) and 10 of 23 recent bids missed (43.5%). After rapid falls the figures were 183 of 503 and six of 16. The next book is known only afterward. These small recent counts are a reason to separate the chance of a reserve update from the chance of an adverse change.

The table compares forecasts where both models had prior matches. Brier error measures mean squared probability error, with zero best. The Window column uses the [earlier fill model](../../../scripts/bots/smart-window-model.ts). Stress gives the conservative estimate used for additions. The best constant uses a constant fitted to the realized rate in each row, for context only.

| Panel  | Move       | Bids | Fills | Matched | Observed | Predicted | Window error | Surge error | Stress error | Best constant |
| ------ | ---------- | ---: | ----: | ------: | -------: | --------: | -----------: | ----------: | -----------: | ------------: |
| Older  | Rapid      | 1647 |  1126 |    1625 |   68.68% |    60.39% |       0.2133 |      0.2286 |       0.2767 |        0.2151 |
| Older  | Rapid rise |  826 |   488 |     812 |   59.61% |    46.33% |       0.2506 |      0.2707 |       0.3455 |        0.2408 |
| Older  | Rapid fall |  821 |   638 |     813 |   77.74% |    74.43% |       0.1761 |      0.1866 |       0.2079 |        0.1731 |
| Recent | Rapid      |  103 |    87 |     101 |   85.15% |    70.19% |       0.1493 |      0.1672 |       0.3740 |        0.1265 |
| Recent | Rapid rise |   62 |    52 |      61 |   85.25% |    68.12% |       0.1535 |      0.1810 |       0.4788 |        0.1258 |
| Recent | Rapid fall |   41 |    35 |      40 |   85.00% |    73.34% |       0.1429 |      0.1460 |       0.2140 |        0.1275 |
| Pooled | All        | 4874 |  3915 |    4850 |   80.49% |    65.85% |       0.1741 |      0.1847 |       0.2790 |        0.1570 |
| Pooled | Quiet      | 3124 |  2702 |    3124 |   86.49% |    68.54% |       0.1545 |      0.1625 |       0.2771 |        0.1168 |
| Pooled | Rapid      | 1750 |  1213 |    1726 |   69.64% |    60.97% |       0.2095 |      0.2250 |       0.2823 |        0.2114 |
| Pooled | Rapid rise |  888 |   540 |     873 |   61.40% |    47.86% |       0.2438 |      0.2644 |       0.3548 |        0.2370 |
| Pooled | Rapid fall |  862 |   673 |     853 |   78.08% |    74.38% |       0.1745 |      0.1847 |       0.2082 |        0.1712 |

Surge underestimated fills on both panels. On the 1,674 rapid hours with both forecasts and at least three Surge examples, Brier error was 0.2223 for Surge and 0.2091 for Window. Restricting the comparison to those better-supported hours gave the same ranking.

### Actual quarter-hour books

Of the 505 recent hourly opportunities, 352 had all five books from signing through minute 60. The other 153 were excluded from every delay here. Each comparison keeps the signing hour and amount fixed and sets the forecast lag to that delay. These are sampling times for a single bid. No retries or sale gains are assumed. Forecast columns cover the same 71 rapid hours with both forecasts. The final two columns count all bids filling at just one of the two compared times.

| Lag, min | All fills | Rapid fills | Matched rapid | Observed | Predicted | Window error | Surge error | Stress error | Earlier only | Hour only |
| -------- | --------: | ----------: | ------------: | -------: | --------: | -----------: | ----------: | -----------: | -----------: | --------: |
| 15       |   339/352 |       69/73 |            71 |   94.37% |    92.70% |       0.0557 |      0.0558 |       0.0626 |           24 |         3 |
| 30       |   332/352 |       64/73 |            71 |   88.73% |    85.41% |       0.1067 |      0.1067 |       0.1432 |           16 |         2 |
| 45       |   324/352 |       64/73 |            71 |   88.73% |    78.11% |       0.1110 |      0.1163 |       0.2185 |            7 |         1 |
| 60       |   318/352 |       61/73 |            71 |   84.51% |    70.81% |       0.1532 |      0.1689 |       0.3241 |            0 |         0 |

Of the 73 rapid bids, 58 would fill at all four times and two would miss at every time. Eleven lost an earlier fill and three gained one after a miss. One did both. An hour-end quote can therefore hide a temporary failure. These quarter-hour observations cover the recent panel only.

## Separating purchase and sale delays

The [four timing replays](legs.json) retain the same first signature, prior history and 50 basis point haircut. Each cell sums spendable XOR change through the first lot’s closure or expiry, or the fee on a failed first purchase. All rows use overlapping daily starts. These sums isolate timing effects and cannot be compounded into a wallet return.

| First bids        | Sale depth | Count | Both immediate | Buy delayed only | Sales delayed only | Both delayed |
| ----------------- | ---------- | ----: | -------------: | ---------------: | -----------------: | -----------: |
| Horizon additions | Full       |    40 |     +16.291382 |        −3.325619 |         +15.766841 |    −3.222866 |
| Horizon additions | Half       |    40 |     +15.112659 |        −3.375521 |         +14.711469 |    −3.353430 |
| Surge             | Full       |    41 |      +5.662393 |        +4.990036 |          +0.674279 |    +3.939822 |
| Surge             | Half       |    41 |      +2.481600 |        +2.476105 |          −0.509184 |    −2.233687 |
| Surge rapid       | Full       |    24 |      +1.398385 |        +0.693996 |          −2.372806 |    +0.930083 |
| Surge rapid       | Half       |    24 |      +0.832656 |        +0.827161 |          −0.884031 |    −2.608533 |

Purchase delay alone erased Horizon’s gains on its additional bids. For Surge at half depth, the larger cost was delayed sales. With both delays, 47 of the 49 failed sales followed rapid bids. Of those, 22 followed June 3 at 02:00 and 24 followed July 22 at 07:00. Those two signing hours also account for all three unsold rapid lots. The four clocks interact because the actual DAI received changes later sale eligibility and timing.

## Robustness and decision

**Retain Screen.** Surge failed the [full promotion, activity and risk checks](verdict.json). An earlier bid during a pause converted one paid miss to a profitable round. The earlier rapid-move bid earned less than waiting. There was no independent gain on the disjoint calendar and no reduction in idle approvals. The quarter-hour results show that time to inclusion matters, but even a filled bid can lead to repeated paid sale failures.

- Only seven of [3,064 account comparisons](surge/grants.csv) differed from Screen. All seven came from the same two starts across four execution scenarios. SurgeEntry reproduced all seven and SurgeRisk produced none. The latest complete grant, starting December 2 at 07:00 UTC, matched Screen on the three main schedules.
- All 91 depth checks, 20 intrahour schedules, [337 acceleration times](surge/transitions.json) and [ten changing clocks](surge/clocks.json) matched Screen on the disjoint calendar. The [alternating start schedules](switch.json) on the overlapping calendar matched Screen when execution began fast. Starting slow reduced mean cash from +0.041193 to +0.041097 XOR, with identical fill and failure counts.
- The [chronological selector](validation.json) used 502 hours of history and an embargo of at least one day. It selected ruleNone in six folds and v22 in five. Shared sign flips covered 64 policies, ten scenarios and four metrics. The lowest family-adjusted cash p-values versus v22 over block lengths one to four were 1 for immediate execution, 0.50 for delayed full depth and 0.4375 for delayed half depth. Whole-panel flips gave 1 for both delays.
- The [paired bootstrap](surge/comparison.json) used 10,000 draws within panels for each block length against Screen and Wait. Against Screen, the disjoint cash difference and its entire 95% interval were zero on all three main schedules at every block length. Those outcomes matched in every start. Repeated development testing and concentrated overlapping starts limit what these results say about future trading.

A follow-up could estimate whether reserves will update before inclusion and, conditional on an update, whether the signed minimum will fail. Grade the two probabilities separately at each delay. Evaluate the likely cost of repeated sale attempts on the resulting lot before admitting more bids. The two unusually costly hours are diagnostics only.

## Verification

Two independent runs with 636 frozen inputs produced 42 byte-identical outputs. The [receipt audit](attribution.json) reconciled 441 account traces per variant, including approvals that did nothing. The [causality tests](../../../tests/unit/scripts/bots/fixtures/smart-surge-causality.ts) changed future market books, hidden speed and undisclosed receipts. Reconstructing Surge from the visible quotes and settled history reproduced all 2,868 annotated decisions on the two delayed calendars. The audit also matched every original single-bid label and first paid receipt.

All 60 new tests, 993 earlier Smart research tests and 79 app execution and receipt tests passed. The earlier Regime causality test exceeded its 120-second timeout during concurrent replays. Both tests in that file passed on an isolated rerun with the original timeout. ESLint and Prettier passed. The focused TypeScript check including the patched simulator produced the same 370 pre-existing Substrate diagnostics byte for byte.

The [previous evidence](../smart-horizon/evidence.sha256) verified. The [new evidence manifest](evidence.sha256) covers the protocol, report, results, scripts, patches, fixtures and tests. The post-score calibration and attribution scripts are isolated from the policy.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-surge
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in surgeEntry surgeRisk surge
do
  node --import tsx "$t/smart-surge-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-surge-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-surge-comparison.ts" "$out"
for tool in attribution verdict impact outcomes forecast legs
do
  node --import tsx "$t/smart-surge-$tool.ts" "$out" > "$out/$tool.json"
done
node --import tsx "$t/smart-surge-calibration.ts" > "$out/calibration.json"
for file in "$out"/*.json "$out"/{surgeEntry,surgeRisk,surge}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-surge-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{horizon,rebound,joint,window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
