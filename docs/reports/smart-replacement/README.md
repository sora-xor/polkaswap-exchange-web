# Smart replacement sale fill risk under delays and thin liquidity

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

**Keep [Screen](../smart-unwind/README.md) as the reference.** The new rule avoided three failed sales introduced by [Retarget](../smart-retarget/README.md). It recovered 0.129300 spendable XOR after fees across the 177 overlapping half-depth starts. It matched [Next](../smart-next/README.md) on every one of 3,064 paired outcomes. On the 14 disjoint starts, it tied Screen on activity, idle approvals, failures, after-fee XOR and worst drawdown in all three main scenarios. The [promotion tests](verdict.json) failed against all three benchmarks. The holdout was untouched and Smart's live behavior is unchanged.

**The main forecasting error was assuming the replacement would fill.** At half depth, the model put the chance of a fill given a signature at 69.6%. Only 33.3% filled when each decision hour counted equally. A rule using just the conditional improvement would have skipped five successful half-depth sales. All five replacements failed. The stricter checks kept those original sales. Across all five depths the combined policy never took a wait, so this study provides no positive evidence for deferring a retry.

## Account results

Each start had 10 XOR for 336 hours, a 2 XOR fee budget and 87.2% capital protection. Each paid attempt cost 0.100020612589707326 XOR plus applicable pool fees. Quotes included a 50 bp haircut. Fees below are totals. Cash is mean change in spendable XOR per scheduled start after fees. Marked change also credits conservative residual DAI value. A fill is one settled buy or sale. An idle approval signed nothing. Refusals enter averages at zero.

### Disjoint starts

Ten of 14 starts were approved. Screen, Next, Retarget, Replacement and Replacement Screen matched on these measures. Only the conditional rule, Replacement Risk, differed on the full-depth delay. Its marked result there was +0.014064 XOR per start, including the remaining DAI.

| Execution | Rule             | Fills | Idle | Failures | Open | Fees XOR |  Cash XOR | Worst drawdown |
| --------- | ---------------- | ----: | ---: | -------: | ---: | -------: | --------: | -------------: |
| Immediate | All              |    28 |    3 |        0 |    0 | 3.036069 | +0.216117 |          4.21% |
| 1 h, full | Replacement      |     8 |    6 |        1 |    0 | 0.965459 | +0.039878 |          3.45% |
| 1 h, full | Replacement Risk |     7 |    6 |        1 |    1 | 0.856470 | −0.058574 |          4.63% |
| 1 h, half | All              |     8 |    6 |        4 |    0 | 1.267819 | +0.045502 |          6.66% |

### Overlapping daily starts

This calendar includes the disjoint starts. Of 177 starts, 117 were approved. Overlapping approvals repeat market moves and cannot be added together as returns on one account.

| Execution | Rule             | Fills | Idle | Failures | Open |  Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| --------- | ---------------- | ----: | ---: | -------: | ---: | --------: | --------: | ---------: | -------------: |
| Immediate | Screen           |   322 |   41 |        0 |    0 | 34.881180 | +0.180493 |  +0.180493 |          4.75% |
| Immediate | Replacement      |   366 |   35 |        0 |    0 | 39.652751 | +0.204109 |  +0.204109 |          4.75% |
| 1 h, full | Screen           |    77 |   76 |        7 |    1 |  9.021362 | +0.021369 |  +0.026312 |          5.77% |
| 1 h, full | Replacement      |    83 |   73 |        7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |
| 1 h, full | Replacement Risk |    82 |   73 |        7 |    2 |  9.560296 | +0.014321 |  +0.025010 |          5.77% |
| 1 h, half | Screen           |    72 |   76 |       50 |    6 | 12.808038 | −0.013242 |  +0.020716 |          6.66% |
| 1 h, half | Retarget         |    79 |   73 |       45 |    5 | 13.060896 | −0.005570 |  +0.021180 |          6.66% |
| 1 h, half | Replacement      |    79 |   73 |       42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |
| 1 h, half | Replacement Risk |    79 |   73 |       47 |    5 | 13.260805 | −0.006823 |  +0.019927 |          6.66% |

The [account reconciliation](attribution.json) attributes the higher activity versus Screen to the existing Next entries. At half depth, Replacement completed 37 cycles against Screen's 33. Both had four losing cycles. Replacement lost 0.856598 spendable XOR across those starts, with five positions still open. Retarget's three additional failures came from the same hour. Avoiding them reduced fees by 0.301098 XOR and raised mean spendable XOR by 0.000731 per start. The difference reflects what the later sales actually earned.

[Replacement Screen](replacementScreen/grants.csv) matched Screen on all grant fields except the identifier. [Replacement](replacement/grants.csv) differed from Screen on 85 outcomes, all shared with Next. [Replacement Risk](replacementRisk/grants.csv) changed ten outcomes versus Next. The extra risk of the conditional rule outweighed its apparent fill advantage.

## What happened after skipping a retry

The [paired replays](forks.json) took each eligible Next retry, reproduced the signed path, then forced that one decision to wait. Each replay verified the original decision history, quote, position and outcome against [Retarget](../smart-retarget/forks.json). Forecasts were fixed before seeing replacement prices. Only the first subsequent signature counts for this check. It must occur within 24 hours, with an additional hour for settlement before expiry. Recovery on a later attempt cannot erase a paid failure.

| Sale depth | Eligible retries | Decision hours | Signed within 24 h | Filled | Paid failures | First signed later | Never signed |
| ---------- | ---------------: | -------------: | -----------------: | -----: | ------------: | -----------------: | -----------: |
| Full       |                4 |              2 |                  2 |      2 |             0 |                  1 |            1 |
| Half       |               31 |              4 |                 20 |      7 |            13 |                 11 |            0 |

Only four retries belonged to disjoint starts. One had no replacement within the day at full depth. The three at half depth produced one fill, one miss and one without a signature in the day. The daily starts below include those starts. Each row groups approvals sharing one decision hour. Counts of fees across alternative paths cannot be treated as a portfolio return.

| Half-depth decision, UTC | Approvals | First signature after waiting | First receipt    | Mean predicted fill given a signature within 24 h |
| ------------------------ | --------: | ----------------------------- | ---------------- | ------------------------------------------------: |
| June 5, 05:00            |         7 | 12 hours                      | All failed       |                                            73.18% |
| June 8, 12:00            |         7 | 1 hour                        | All filled       |                                            63.82% |
| July 23, 20:00           |        11 | 47 or 73 hours                | All filled later |                   No in-window signature to score |
| July 31, 15:00           |         6 | 1 hour                        | All failed       |                                            71.72% |

At half depth, stopping at the next hour finds only six paid misses. The first-day check finds seven more at hour 12, adding 0.700144 XOR of failure fees across those alternative paths. The 11 later sales on July 23 included ten profitable closures and one loss. Extending the horizon to capture those recoveries after seeing them would reuse a single favorable episode.

The five half-depth waits suggested by the conditional rule all belonged to July 31. In each case the original retry filled, the replacement signed at 1.596397 XOR and its delayed value fell short by 0.187923 XOR. At full depth the same rule suggested all four waits, including the two [September target increases](../smart-retarget/README.md). One replacement appeared after 106 hours and sold at a loss. The other position expired unsold.

### Forecast accuracy

The [forecast audit](../../../scripts/bots/smart-replacement-forks.ts) first averages errors within each original decision hour and then across hours. For conditional fills it uses only hours with an actual signature in the day and a supported probability for all models. Brier scores are mean squared probability errors. Lower is better. The current-sale comparison uses the same matching windows to value immediate submission. The retry comparison carries forward Relapse's existing risk estimate.

| Depth | Predicted / observed signing | Predicted / observed paid miss | Predicted / observed joint fill | Predicted / observed fill given signature |
| ----- | ---------------------------: | -----------------------------: | ------------------------------: | ----------------------------------------: |
| Full  |                72.2% / 66.7% |                     20.0% / 0% |                   52.2% / 66.7% |                              70.4% / 100% |
| Half  |                  93.0% / 75% |                    28.7% / 50% |                     64.3% / 25% |                             69.6% / 33.3% |

| Conditional fill score                 | Current sale | Prior retry | Replacement | Replacement assuming 1 h delay |
| -------------------------------------- | -----------: | ----------: | ----------: | -----------------------------: |
| Full depth, two hours                  |       0.2008 |      0.0326 |      0.0927 |                         0.1231 |
| Half depth, three hours                |       0.3133 |      0.3844 |      0.3956 |                         0.3734 |
| Half depth, 20 orders equally weighted |       0.3084 |      0.3756 |      0.3893 |                         0.3685 |

At half depth, omitting any one decision hour left the replacement estimate worse than the current-sale comparison. The small number of market events limits inference. In particular, the seven failures at hour 12 all share a single price move.

## Where thin liquidity matters

The [coverage audit](coverage.json) uses the original pre-signing partial flag, prior settled sales and actual receipts. A remainder is a sale of the balance after a successful partial exit. The last six hours take precedence in this classification. The experiment preserves both forms of protection.

| Sale depth | Failed buys | Failed first sales | Failed ordinary retries | Failed remainder retries | Failed final-six-hour retries | Open at expiry | Cash XOR per start | Worst drawdown |
| ---------: | ----------: | -----------------: | ----------------------: | -----------------------: | ----------------------------: | -------------: | -----------------: | -------------: |
|        25% |           2 |                 31 |                       0 |                       16 |                             2 |             25 |          −0.103852 |         14.76% |
|        33% |           2 |                 29 |                       0 |                        8 |                             2 |              8 |          −0.029774 |         14.76% |
|        50% |           2 |                 20 |                      18 |                        0 |                             2 |              5 |          −0.004840 |          6.66% |
|        75% |           2 |                  5 |                       0 |                        0 |                             0 |              5 |          −0.009710 |          6.15% |
|       100% |           2 |                  5 |                       0 |                        0 |                             0 |              1 |          +0.023720 |          5.77% |

All ten partial retries at each of the two thinnest depths filled. The remaining balances were much harder to sell. At 25% depth all 16 remainder retries failed across two hours and cost 1.600330 XOR in network fees. At 33%, eight of 16 failed in one hour and cost 0.800165 XOR. No ordinary profitable retry qualified at either depth. The [five-depth replay](depth.json) also separates failed attempts from eventual recoveries for each policy.

An exploratory [signature check](../../../scripts/bots/smart-replacement-coverage.ts) after scoring estimated the survival of protected signatures. It replayed prior days' one-hour changes at the same UTC hour, with all follow-up before the lot's first failed sale. It applied the fixed DAI already sold to the shifted pool before quoting the remaining amount. Weighting by observed delay predicted 73.0% fills versus 0% observed for 25% depth remainders, and 70.9% versus 50% at 33%. This check had only two hours per depth. It has no effect on any decision or promotion test.

## Decision and validation

The [protocol](protocol.md) and [19 new hashes](protocol.sha256) were frozen before scoring. Only two pinned development panels ending by December 16 at 06:00 UTC were used. The [model](../../../scripts/bots/smart-replacement-model.ts) compares submitting now and skipping one eligible retry on the same projected reserve paths. It ranks historical origins by hourly changes in the whole-lot credit and DAI reserves. Each of the 7 to 13 selected origins in the forced comparisons had 25 hours of follow-up ending strictly before the first paid miss on the lot. Within one forecast, the origins and follow-up books are disjoint. Historical features and different decisions can still share observations.

Both reserves change at the observed sale depth. Smart v22's timed hurdle determines whether another sale can sign. The full signed credit must survive the delay. Prompt and one-hour settlement are weighted by settled delay history. A receipt at expiry is pending and produces no spendable proceeds or fee. A paid miss costs one fee. A loss-making fill remains a fill. The model values the first attempt at most at today's signed credit and gives unresolved DAI zero proceeds. The [actual replay](../../../scripts/bots/smart-replacement-ledger.ts) retains later attempts, protected and partial sales, all fees and the original expiry.

The [rule](../../../scripts/bots/smart-replacement-rule.ts) applies after a failed sale when a profitable ordinary whole-lot retry passes the existing fee check. It requires measured delay, two remaining fees and more than six hours left. At most one wait is allowed per lot.

- Replacement Risk uses Next entries and requires a higher chance of execution given a replacement signature than on the current sale, with at least two origins.
- Replacement Screen uses Screen entries. It adds Retarget's majority probability of eventual profit, plus three checks on the first attempt. Waiting must preserve or improve the unconditional profitable fill rate, reduce expected paid misses and improve capped cash. All three checks must also pass after dropping any single origin. The conditional and eventual probability checks use the full sample.
- Replacement combines those stricter checks with Next entries. Only this combination was eligible for promotion.

The [alternating delay checks](switch.json) kept each strategy's receipts separate. Starting with prompt execution raised daily fills from 176 to 210 and cash from +0.064498 to +0.083835 XOR per start versus Screen, with failures rising from 17 to 18. Starting with slow execution raised fills from 111 to 117 and cash from +0.041193 to +0.043544 XOR, with ten failures each. Aggregate results matched Screen on [ten other clocks](replacement/clocks.json), [337 hourly accelerations](replacement/transitions.json) and the separate [91-depth and 20 intrahour schedules](replacement/summary.json).

The [paired bootstrap](replacement/comparison.json) used 10,000 within-panel draws at each block length one through four. Disjoint cash differences versus Screen were zero throughout the three main schedules. This provides no evidence of an advantage on fresh data. The [chronological comparison](validation.json) selected ruleNone six times and v22 five times across 11 folds separated by at least a day. Shared sign flips covered 94 policies, ten scenarios and four metrics. Minimum adjusted cash p-values against v22 were 1 for prompt, 0.5 for full-depth delayed and 0.4375 for half-depth delayed execution. All three were 1 under whole-panel flips. Repeated development on the same panels still limits inference. No thresholds were refitted after scoring.

## Verification

Two runs reproduced all 40 replay and diagnostic files byte for byte. A fresh snapshot verified all 837 inputs for each arm. The [evidence manifest](evidence.sha256) covers code, tests, protocol, report and results. All 50 new tests, 1,579 earlier strategy tests and 79 application tests passed. One older Confirm validation subprocess timed out during concurrent runs and passed unchanged in isolation. Timing checks truncated each decision history and altered hidden settlement details. Prettier and ESLint passed. The focused TypeScript check matched the existing 370 vendored Substrate diagnostics byte for byte.

## Reproduction

Use Bash with Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-calibrate-snapshot.ts) restores the archived practice engine and bot sources in a temporary directory. All runs check the previous policy's source hashes. The checkout's engine is left intact. Each run writes to a fresh directory.

```bash
set -e
a=docs/reports/smart-replacement
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in replacementScreen replacementRisk replacement
do
  node --import tsx "$t/smart-replacement-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-replacement-comparison.ts" "$out"
for tool in switch depth forks coverage
do
  node --import tsx "$t/smart-replacement-$tool.ts" > "$out/$tool.json"
done
for tool in attribution verdict
do
  node --import tsx "$t/smart-replacement-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{replacementScreen,replacementRisk,replacement}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-replacement-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{retarget,revisit,relapse,calibrate,split,next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,unwind,sizing,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
