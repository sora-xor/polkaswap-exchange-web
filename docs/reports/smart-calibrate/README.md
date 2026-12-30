# Smart first entry and sale fill calibration

SORA v2 · XOR/DAI · December 19, 2026 UTC · Offline development study

**Keep [Screen](../smart-unwind/README.md) as the reference.** Calibrate matched Screen on all 14 disjoint starts. It failed both the [promotion and risk criteria](verdict.json). No application behavior, live orders or deployments changed. The holdout and its metadata remained untouched.

Across 177 overlapping starts, Calibrate traded more often than Screen and improved mean spendable XOR in all three main schedules. [Split](../smart-split/README.md) still traded more and earned more cash than Calibrate in all three. In the one-hour, half-depth stress, Calibrate cut failures from 50 to 42 versus Screen. The average cash change remained negative at −0.006639 XOR per start. The apparent gain depended on one quote hour.

Two results matter for the next study. The new probability estimates improved forecasts of a later buy after skipping an entry. All four delayed entry changes came before matching history was available, so the gains give no evidence that calibration improved trades. The sale model systematically overestimated half-depth fills and never triggered a wait on the main schedules.

## Decisions fixed before replay

The [protocol](protocol.md) and [manifest](protocol.sha256) freeze the rules. The two development panels end by December 16, 2026 at 06:00 UTC. The three arms change just the first entry, just the handling of profitable sale quotes, or both together. Only the combined rule, Calibrate, is eligible to replace Screen.

**First entry.** [Split](../smart-split/README.md) estimates the chance of filling now and separates another signature from a successful receipt after a skip. The [calibration](../../../scripts/bots/smart-calibrate-model.ts) uses its forecast as one vote. For each approval, it can also use the [original Screen forks](../smart-split/forecast.json) for earlier first proposals. Those compare signing immediately with skipping once and resuming Screen. An earlier approval must have finished at least a day before the current 502-hour price history began. This requires at least 862 hours between approval starts. The filter uses the start of the approval even if the first proposal comes much later.

History matches Screen admission and whether Split assigned at least even odds to a replacement fill. Within each sale depth, repeated proposals at one hour share a vote. The hours in each 336-hour block then share one vote, scaled by estimated delay as a fraction of an hour. The cash calculation caps each historical gain or relative advantage at one sale fee and retains losses in full. It removes the best positive block contribution in addition to Split's removal of the best projected gain. A lack of matching history leaves the forecast unchanged.

The [entry rule](../../../scripts/bots/smart-calibrate-rule.ts) can change only the first proposal. Both sale depths must agree. An addition requires majority fill and profit probabilities, a fill advantage over waiting, at least as many expected wins, positive cash and relative gains after trimming, and bounded projected failure and inventory costs. A deferral requires Split's waiting test, majority replacement fill probability, no reduction in fill or win probability, and a cash advantage for waiting. Later proposals use Screen. This narrower scope and the revised decision criteria also distinguish the rule from Split. Account differences alone cannot identify the effect of probability calibration.

**Sale.** For an ordinary profitable whole-lot sale with over six hours and two fees left, the [sale model](../../../scripts/bots/smart-calibrate-sale.ts) gives the [22 nearest historical paths](../../../scripts/bots/smart-survival-rule.ts) two votes. It adds one vote per day with a matching hourly move at the signed lot size. It transports both reserve changes, accounts for the estimated delay and checks the signed XOR minimum after fees and slippage. The current receipt and future books are unavailable. At least three days must support a wait, fill odds must remain below half after dropping one adverse day, and the fee saving must remain positive after dropping the best projected saving. An unsigned wait uses no fee. The next decision reassesses the position and no second wait is allowed for that lot. Protective exits stay available.

## Account results

Each approval starts with 10 XOR for 336 hours, a 2 XOR network fee budget and 87.2% capital protection. Each paid attempt costs 0.100020612589707326 XOR. All three main schedules apply a 50 bp haircut. Half depth applies to sales.

Ten of the 14 disjoint starts were approved. The 177 overlapping daily starts include those disjoint starts and had 117 approvals. Mean cash is the change in spendable XOR after pool and network fees per scheduled start, including refusals at zero. Mean marked change also values remaining DAI at conservative liquidation prices. A fill is one buy or sale. A round closes when the lot has been sold. The five rules are Screen, Split, CalibrateEntry, CalibrateSale and Calibrate. An idle approval submitted nothing. A fee-only approval paid for an attempt without a fill.

### 14 disjoint starts

| Execution       | Rule     | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | -------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | All five |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | All five |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, half depth | All five |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule           | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | -------------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen         |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Split          |   360 |    180 |   36 |        0 |           0 |            0 |    0 |     +0.200860 |  +0.200860 |          4.75% |
| Immediate       | CalibrateEntry |   354 |    177 |   37 |        0 |           0 |            0 |    0 |     +0.197402 |  +0.197402 |          4.75% |
| Immediate       | CalibrateSale  |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Calibrate      |   354 |    177 |   37 |        0 |           0 |            0 |    0 |     +0.197402 |  +0.197402 |          4.75% |
| 1 h, full depth | Screen         |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Split          |    81 |     40 |   74 |        2 |           2 |            5 |    1 |     +0.022019 |  +0.026963 |          5.77% |
| 1 h, full depth | CalibrateEntry |    79 |     39 |   75 |        2 |           2 |            5 |    1 |     +0.021634 |  +0.026577 |          5.77% |
| 1 h, full depth | CalibrateSale  |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Calibrate      |    79 |     39 |   75 |        2 |           2 |            5 |    1 |     +0.021634 |  +0.026577 |          5.77% |
| 1 h, half depth | Screen         |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Split          |    77 |     36 |   74 |        2 |           2 |           40 |    5 |     −0.006379 |  +0.020371 |          6.66% |
| 1 h, half depth | CalibrateEntry |    75 |     35 |   75 |        2 |           2 |           40 |    5 |     −0.006639 |  +0.020111 |          6.66% |
| 1 h, half depth | CalibrateSale  |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Calibrate      |    75 |     35 |   75 |        2 |           2 |           40 |    5 |     −0.006639 |  +0.020111 |          6.66% |

[CalibrateSale](calibrateSale/grants.csv) matched Screen and [CalibrateEntry](calibrateEntry/grants.csv) matched Calibrate across all ten stresses. Worst drawdown was unchanged. Average drawdown across the overlapping starts moved from 130.0 to 137.3 bp for immediate inclusion, from 63.2 to 65.5 bp for delayed full depth and from 109.1 to 106.3 bp for delayed half depth. At half depth, the improved spendable balance came with a lower mean marked balance.

## What changed in the delayed accounts

One idle approval began trading and three approvals entered earlier. The [first purchases](retries.json) filled within a day in ten approvals, up from seven for Screen and equal to Split. Two failed buys still consumed a fee without a later purchase. The four changed buys all filled and closed profitably. Three also met Split's original addition rule on the same first proposal. None used any historical calibration votes.

The [cash differences](impact.json) below sum the affected overlapping starts by first changed quote. Removing the May 25 hour changes the half-depth advantage from +1.168780 XOR to −0.544144 XOR. Three fewer first-sale failures and five fewer retry failures saved 0.800165 XOR in network charges. Entering earlier on May 26 and 27 still earned less than waiting, even after accounting for the extra fees on the later sales.

| First changed quote, UTC | Starts | Full depth Δ XOR | Half depth Δ XOR | Half depth Δ failures |
| ------------------------ | -----: | ---------------: | ---------------: | --------------------: |
| May 25, 22:00            |      2 |        +0.043592 |        +1.712924 |                    −4 |
| May 26, 01:00            |      1 |        +0.001617 |        −0.272082 |                    −2 |
| May 27, 01:00            |      1 |        +0.001637 |        −0.272062 |                    −2 |

At half depth [closed lots](outcomes.json) earned +5.960019 XOR. Five open lots left 6.935091 XOR in cash debits and the two failed buys spent another 0.200041 XOR. This brings the overlapping sum to −1.175114 XOR. The five lots held 36.223982 DAI in total. These sums describe separate hypothetical approvals with overlapping dates. They cannot be compounded as one account.

## Did the forecasts improve?

The [entry audit](forecast.json) reconstructs the original first decision with [both fork outcomes](../../../scripts/bots/smart-calibrate-forecast.ts). Of 117 approvals, 116 proposed a buy over 40 distinct quote hours. One never proposed. For the forced bid, 65 first purchases filled. After a skip, 41 approvals signed later, 36 of those filled and five spent a fee on a miss. These counts are the same at both sale depths. A positive entry means the purchase closed profitably after fees. A filled purchase can still lose money or remain unsold.

The forecasts below weight each quote hour equally, averaging within each hour. Brier scores measure mean squared probability error, so lower is better. The observed and predicted rates use the same weighting. Only profitable-entry outcomes differ by sale depth.

| Event on overlapping starts   | Observed | Calibrate forecast | Next Brier | Split Brier | Calibrate Brier |
| ----------------------------- | -------: | -----------------: | ---------: | ----------: | --------------: |
| Buy fills now                 |    72.5% |              64.6% |     0.2224 |      0.1696 |          0.2086 |
| Entry wins at full depth      |    38.3% |              40.8% |          — |      0.2751 |          0.2151 |
| Entry wins at half depth      |    35.8% |              35.2% |          — |      0.2222 |          0.1915 |
| Sign after skipping           |    42.8% |              67.0% |     0.4663 |      0.4391 |          0.3816 |
| Sign and fill after skipping  |    32.8% |              57.7% |     0.3860 |      0.4048 |          0.3843 |
| Pay for a miss after skipping |    10.0% |               9.3% |     0.2354 |      0.1068 |          0.0954 |

The replacement forecast improved slightly on [Next](../smart-next/README.md) and beat Split. It remained overconfident. In the top probability band, 20 proposals over 12 hours had an average predicted replacement fill rate of 81.5% and an observed rate of only 8.3% by hour. Giving every start equal weight instead yields a replacement Brier score of 0.3277 versus 0.4380 for Split and 0.3366 for Next. For immediate fills this weighting reverses the comparison with Split, from worse by hour to better by start (0.1960 versus 0.2237).

Only 70 of the 116 first proposals had earlier matches. Among those, replacement Brier improved from 0.3815 to 0.3519 by hour, while immediate fill Brier worsened from 0.1489 to 0.2143. The mean absolute error of the predicted cash advantage of signing now across all 40 hours fell from 0.406032 to 0.331568 XOR at full depth and from 0.408314 to 0.360655 XOR at half depth. The newer panel accounted for only two quote hours. The nine disjoint first proposals tell a mixed story. Replacement Brier improved from 0.5436 to 0.3744, immediate fill worsened from 0.1987 to 0.2719, and profit forecasts worsened at both depths.

All three recorded rules were checked against their own first quotes. For the June 8 and 9 approvals at each delayed depth, earlier account decisions changed the next permitted size under the entry and combined rules. The audit reconstructed these four records at their actual size and retained the original Screen size for the matched forecast comparison. Both rules still declined those proposals.

### Sale risk

The [sale audit](exits.json) recalculates the quote before [checking the next book](../../../scripts/bots/smart-calibrate-exits.ts). It separates ordinary whole sales eligible for a wait from protected or otherwise excluded sales. The table uses the combined rule on overlapping starts. Several orders share a market move. Each quote hour gets one vote within each row.

| Depth and attempt | Quotes | Hours | Observed fills | Predicted fills | Survival Brier | Calibrate Brier |
| ----------------- | -----: | ----: | -------------: | --------------: | -------------: | --------------: |
| Full, all         |     44 |    12 |          75.0% |           76.9% |         0.2095 |          0.2226 |
| Full, first       |     40 |    10 |          70.0% |           77.5% |         0.2357 |          0.2529 |
| Full, retry       |      4 |     2 |         100.0% |           73.9% |         0.0788 |          0.0714 |
| Half, all         |     69 |    13 |          53.8% |           74.2% |         0.2976 |          0.3117 |
| Half, first       |     38 |     9 |          55.6% |           75.6% |         0.3140 |          0.3113 |
| Half, retry       |     31 |     4 |          50.0% |           71.2% |         0.2606 |          0.3126 |

Every eligible forecast gave at least a 53.04% chance of a fill. No wait was triggered. At half depth 31 of the 69 eligible quotes filled. Six additional sale attempts were outside the screen. Among the 31 eligible quotes assigned at least 75% probability, only 12 filled. On July 23, 11 overlapping lots missed sales at 12:00 UTC and all 11 retries missed again at 20:00 UTC. Estimated fill probability rose from 68.88% to 79.32%. June 3 and June 5 contributed another seven failures each. Four hours account for 36 of 40 failed sales.

With unchanged Screen entries, the sale-only model also worsened Brier by hour, from 0.2119 to 0.2247 at full depth and 0.3071 to 0.3210 at half depth. On disjoint starts the combined rule had just five eligible full-depth quotes and seven half-depth quotes. Both Brier scores worsened slightly. The data give no observed evidence on the benefit of actually deferring a sale. Lowering a threshold to catch those specific hours would tune the rule to repeated events.

## Execution and selection checks

[Separate execution clocks](legs.json) keep the first signed bid fixed and move buy and sale inclusion independently. The table sums spendable XOR on the first lots for the overlapping delayed accounts. A different clock here leaves the original bid choice in place, unlike a full strategy replay.

| Sale depth | Rule      | Neither delayed | Sale only |  Buy only | Both delayed |
| ---------- | --------- | --------------: | --------: | --------: | -----------: |
| Full       | Screen    |       +5.662393 | +0.674279 | +4.880111 |    +3.782298 |
| Full       | Calibrate |       +5.682549 | +1.828580 | +4.970282 |    +3.829144 |
| Half       | Screen    |       +2.481600 | −0.509184 | +2.341187 |    −2.343894 |
| Half       | Calibrate |       +2.487865 | +0.625343 | +2.408945 |    −1.175114 |

Delaying sales after already delaying buys changed half-depth cash from +2.408945 to −1.175114 XOR for Calibrate. The next question is whether a recent failed sale predicts another miss on the same lot after accounting for reserve changes. That requires more distinct retry hours than the four here.

[Alternating delays](switch.json) matched Screen on the disjoint calendar. Starting fast on the daily calendar increased fills from 176 to 198 and failures from 17 to 18. Idle approvals fell from 60 to 58 and mean cash increased from +0.064498 to +0.076986 XOR. Starting slow increased fills from 111 to 113 with ten failures under each rule. Idle approvals fell from 70 to 69 and mean cash rose from +0.041193 to +0.041458 XOR. Average drawdown increased in both alternating schedules.

Across ten stresses, 57 of 3,064 [paired outcomes](calibrate/grants.csv) differed from Screen, spanning 12 starts. The [91 depths and 20 intrahour schedules](calibrate/summary.json), [ten clock cases](calibrate/clocks.json), [337 acceleration times](calibrate/transitions.json) and the latest complete start on December 2 at 07:00 UTC matched Screen on the main outcomes.

The [chronological selector](validation.json) chose ruleNone six times and v22 five times across eleven folds with a day of embargo. For each of four block lengths, 10,000 paired draws within panels gave [95% intervals](calibrate/comparison.json) of [0, 0] for the disjoint mean cash return difference against Screen on all three schedules. Identical outcomes provide little information about future performance. Shared sign flips covered 82 policies, ten scenarios and four metrics, or 3,280 comparisons. The smallest adjusted cash p-values versus v22 were 1 for immediate inclusion, 0.5 for delayed full depth and 0.4375 for delayed half depth. Whole-panel flips gave 1 in all three. These checks cannot account for unrecorded experiments or guarantee independence across related development studies.

Two runs reproduced all 43 outputs byte for byte. All three variants verified the same 761 inputs. The [evidence manifest](evidence.sha256) includes the code, tests, archived inputs and results. All 68 new tests, 1,366 earlier strategy tests and 79 application tests passed. ESLint and Prettier passed. Focused TypeScript checking produced byte-identical output to the existing baseline with 370 errors in vendored Substrate code.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-calibrate-snapshot.ts) restores the archived practice engine, five additional pinned bot files and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-calibrate
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in calibrateEntry calibrateSale calibrate
do
  node --import tsx "$t/smart-calibrate-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-calibrate-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-calibrate-comparison.ts" "$out"
for tool in attribution verdict impact outcomes forecast exits legs retries
do
  node --import tsx "$t/smart-calibrate-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{calibrateEntry,calibrateSale,calibrate}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-calibrate-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{split,next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
