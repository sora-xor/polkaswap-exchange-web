# Smart sale targets and executable prices under delay

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

**Keep [Screen](../smart-unwind/README.md) as the reference.** Projecting the changing sale target helped identify two inaccessible exits. It did not improve after-fee XOR, activity, failures or worst drawdown on the 14 disjoint starts. Against [Revisit](../smart-revisit/README.md) the new combined rule changed three of 3,064 paired outcomes. All three lost cash relative to signing immediately. They came from one hour at half liquidity. The [promotion tests](verdict.json) failed against Screen, Wait and Recheck. The holdout was untouched. No application or live trading behavior changed.

## What actually changed

**A rising target can remove a profitable exit.** On September 14 at 13:00 UTC three overlapping sessions had a full-depth sale worth 1.478338 XOR, enough to earn 0.007026 XOR after fees. Skipping one hour left the same executable price. In two sessions the target rose from 1.471312 to 1.588437 XOR. The price would have survived settlement, but Smart could no longer sign.

| Time left | Forecast of higher target | Signing probability with fixed target | With changing target | Actual next signature | Outcome after forcing a skip                          |
| --------: | ------------------------: | ------------------------------------: | -------------------: | --------------------- | ----------------------------------------------------- |
|      84 h |                        0% |                                76.92% |               76.92% | Yes                   | +0.007026 XOR in 2 h                                  |
|     108 h |                    83.33% |                                83.33% |                8.33% | No                    | −0.278195 XOR in 107 h                                |
|     132 h |                    81.81% |                                90.90% |                9.09% | No                    | −1.371291 spendable XOR with DAI still open at expiry |

Each session had 11 to 13 historical paths. Every path predicted eventual profit after skipping. The economic rule still signed the two vulnerable retries because waiting increased expected failure fees and reduced capped cash after trimming. It waited on the shortest session, with no change in profit. Revisit made the same decisions. The majority probability rule waited on all three.

**A steady target can hide an execution loss.** On July 31 at 15:00 UTC, three overlapping half-depth sessions signed in the original strategy and earned 0.021315 XOR each. The new rule waited. The replacement at 1.596397 XOR cleared the 1.575082 target, then fell to 1.408474 at inclusion. Each sale failed. The additional fee was 0.100021 XOR per session.

| Time left | Revisit estimated benefit of waiting | New estimated benefit | Actual change in spendable XOR | Time to close after waiting |
| --------: | -----------------------------------: | --------------------: | -----------------------------: | --------------------------: |
|      58 h |                            −0.011294 |             +0.012682 |                      −0.104712 |                        53 h |
|      82 h |                            −0.012787 |             +0.013435 |                      −0.012294 |                        70 h |
|     106 h |                            −0.015345 |             +0.016011 |                      −0.012294 |                        70 h |

The estimates compare capped cash after removing the strongest positive origin. The [prior forecasts](../smart-revisit/forks.json) and [new forecasts](forks.json) agreed on profitable closure probabilities and expected failed fees in each of these cases. Repricing future targets and crediting losing liquidations changed the value of the remaining inventory. The estimated advantage flipped sign. One profitable round trip became a loss. Two remained profitable after a long delay. These sessions repeated one market move and cannot establish three independent effects.

## Forecast checks

The [paired replay](../../../scripts/bots/smart-retarget-forks.ts) reproduced [Next](../smart-next/README.md) without waits and then skipped each eligible retry separately. It checked the unchanged prefix, original quote and subsequent lot outcomes against Revisit. The next quote and the price one hour later were repriced independently, even if the replacement did not sign. Actual future prices and target decisions were used only for labels. No alternative paths are added together as portfolio returns.

Four full-depth retries came from two hours and 31 half-depth retries came from four hours. Only one full-depth and three half-depth retries belonged to disjoint starts. The combined rule waited on none of those four. The table weights each quote hour equally. Brier scores are mean squared probability errors, so lower is better. Fill probabilities use the observed delay history. The fixed comparator uses the same reserve paths with the current target.

| Liquidity | Orders signed / filled after skip | Target error, fixed → changing (XOR) | Signing Brier, fixed → changing | Fill Brier, fixed → changing | Profit by expiry Brier, Revisit → new |
| --------- | --------------------------------: | -----------------------------------: | ------------------------------: | ---------------------------: | ------------------------------------: |
| Full      |                        2 / 2 of 4 |                  0.039042 → 0.006803 |                 0.3873 → 0.1364 |              0.3986 → 0.2316 |                       0.4350 → 0.4350 |
| Half      |                      13 / 7 of 31 |                                0 → 0 |                 0.3329 → 0.3329 |              0.2646 → 0.2646 |                       0.1203 → 0.1179 |

With equal order weights, the full-depth fill score moved from 0.3918 to 0.1413 and half depth stayed at 0.2729. Removing the September hour erased the entire signing and fill improvement. Half-depth targets never moved. There the model predicted a 47.6% next fill rate versus 25% observed by hour.

A separate post-score check compared mean absolute price errors with carrying the current quote forward. Both projections start before the skip. The last column measures the change from signing to settlement against a prediction of zero change. All errors are XOR for the entire lot.

| Liquidity | Next price, unchanged → projected | Delayed price, unchanged → projected | Settlement move, zero → projected |
| --------- | --------------------------------: | -----------------------------------: | --------------------------------: |
| Full      |               0.015753 → 0.042780 |                  0.015753 → 0.036961 |                      0 → 0.011249 |
| Half      |               0.151039 → 0.160085 |                  0.231224 → 0.218715 |               0.080185 → 0.083451 |

The small half-depth improvement in delayed price reversed when the June 5 hour was removed. Even with a correct target, estimating the price change between signature and inclusion remains unreliable. The [order and hour diagnostics](forks.json) retain every hour deletion.

## Account results

Each scheduled start had 10 XOR for 336 hours, a 2 XOR fee budget and 87.2% capital protection. Each paid attempt cost 0.100020612589707326 XOR, with pool fees and a 50 bp quote haircut also applied. Refusals enter averages at zero. Idle counts approved sessions with no signed order. Each settled buy or sale counts as one fill. Cash is mean change in spendable XOR per scheduled start after fees. Marked change includes conservative residual DAI value. Fees are totals across the calendar.

### Disjoint starts

Ten of 14 starts were approved. [Retarget](retarget/summary.json), [Retarget Screen](retargetScreen/summary.json), Screen, Next and Revisit matched on all measures below. Marked change equaled cash for those five policies.

| Execution | Rule          | Fills | Idle | Failures | Open | Fees XOR |  Cash XOR | Worst drawdown |
| --------- | ------------- | ----: | ---: | -------: | ---: | -------: | --------: | -------------: |
| Immediate | All           |    28 |    3 |        0 |    0 | 3.036069 | +0.216117 |          4.21% |
| 1 h, full | Retarget      |     8 |    6 |        1 |    0 | 0.965459 | +0.039878 |          3.45% |
| 1 h, full | Retarget Odds |     7 |    6 |        1 |    1 | 0.856470 | −0.058574 |          4.63% |
| 1 h, half | Retarget      |     8 |    6 |        4 |    0 | 1.267819 | +0.045502 |          6.66% |
| 1 h, half | Retarget Odds |     8 |    6 |        3 |    0 | 1.167333 | +0.047168 |          5.82% |

### Overlapping daily starts

This diagnostic calendar includes the disjoint starts. Of 177 starts, 117 were approved.

| Execution | Rule             | Fills | Idle | Failures | Open |  Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| --------- | ---------------- | ----: | ---: | -------: | ---: | --------: | --------: | ---------: | -------------: |
| Immediate | Screen           |   322 |   41 |        0 |    0 | 34.881180 | +0.180493 |  +0.180493 |          4.75% |
| Immediate | Retarget         |   366 |   35 |        0 |    0 | 39.652751 | +0.204109 |  +0.204109 |          4.75% |
| 1 h, full | Screen           |    77 |   76 |        7 |    1 |  9.021362 | +0.021369 |  +0.026312 |          5.77% |
| 1 h, full | Retarget         |    83 |   73 |        7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |
| 1 h, full | Retarget Odds    |    82 |   73 |        7 |    2 |  9.560296 | +0.014321 |  +0.025010 |          5.77% |
| 1 h, half | Screen           |    72 |   76 |       50 |    6 | 12.808038 | −0.013242 |  +0.020716 |          6.66% |
| 1 h, half | Retarget Screen  |    72 |   76 |       53 |    6 | 13.109136 | −0.013973 |  +0.019985 |          6.66% |
| 1 h, half | Next and Revisit |    79 |   73 |       42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |
| 1 h, half | Retarget         |    79 |   73 |       45 |    5 | 13.060896 | −0.005570 |  +0.021180 |          6.66% |
| 1 h, half | Retarget Odds    |    81 |   73 |       30 |    3 | 11.776055 | +0.016143 |  +0.029292 |          6.21% |

The [account reconciliation](attribution.json) traces the higher activity to Next entries. At half depth the combined strategy completed 37 cycles against Screen's 33, with five losing cycles against four. It had two failed buys and 43 failed sales. The three extra failures versus Revisit were repeat sales. Fees rose by 0.301098 XOR across 177 starts and spendable cash fell by 0.000731 XOR per start. The positive marked result still included five unsold positions.

Across all stresses, [Retarget](retarget/grants.csv) changed 88 of 3,064 outcomes versus Screen. [Retarget Screen](retargetScreen/grants.csv) changed only three outcomes versus Screen. These were the same three half-depth starts that changed versus Next. [Retarget Odds](retargetOdds/grants.csv) matched [Relapse](../smart-relapse/README.md) on every final grant field except the policy name. Its half-depth savings came with worse full-depth cash and an extra open position.

## Modeling and safeguards

The [protocol](protocol.md) fixes the three decisions and the comparisons. Only the two pinned development panels ending by December 16 at 06:00 UTC were used. A preliminary run was stopped before scores were produced to make a diagnostic flag explicitly boolean and fix a test typo. Only the observer patch digest changed among the [19 new pins](protocol.sha256). No decision, parameter or score threshold changed.

The [model](../../../scripts/bots/smart-retarget-model.ts) compares submitting now with waiting one hour on identical reserve paths. It matches hourly and daily credit moves in 502 trailing hours. Each origin is at least a day apart and all follow-up ends before the first failed sale signature on the lot. Follow-up windows can overlap. Both reserves change at visible sale depth. Unscaled market closes drive trend, dip and range signals. Remaining time, lot age, fees, gain and price impact determine the Smart v22 scheduled target. Prior offers and the evolving receipt clock determine the effective hurdle.

The hurdle controls whether to sign. The entire credited quote becomes the minimum at execution. Delay history weights prompt and one-hour receipts. A failed signature charges one fee and the model waits until after its receipt before retrying. A sale at a loss counts as closed. Unsold DAI receives zero spendable proceeds. A receipt exactly at expiry is too late. The projection covers whole lots. The [account replay](../../../scripts/bots/smart-retarget-ledger.ts) retains the original partial and protective sales.

The [rule](../../../scripts/bots/smart-retarget-rule.ts) considers ordinary profitable retries after a paid sale failure with measured delay, at least two fees left and more than six hours remaining. It permits one unsigned wait per lot. Retarget Odds combines Next entries with the Relapse fee test and a majority chance of eventual profit after waiting. Retarget also requires no decline in profitable or total closure probability, lower expected failed fees and positive capped cash advantage after removing the best positive origin. Capping proceeds at the current credit limits the influence of price spikes. Retarget Screen uses the same economic check with Screen entries. Only Retarget was eligible for promotion.

### Sensitivity

The [one-hour depth replay](depth.json) repeated all 177 starts. At 25%, 33%, 75% and 100% depth Retarget matched Revisit on aggregate cash and failures. Only 50% changed. The [alternating execution checks](switch.json) used each strategy's own receipts. With prompt receipts first, daily fills increased from 176 to 210 versus Screen, failures rose from 17 to 18 and cash increased from +0.064498 to +0.083835 XOR. Slow receipts first gave 111 versus 117 fills, ten failures each and +0.041193 versus +0.043544 XOR.

| Sale depth | Fills | Failures | Repeat failures | Open |  Cash XOR | Worst drawdown |
| ---------: | ----: | -------: | --------------: | ---: | --------: | -------------: |
|        25% |    95 |       51 |              18 |   25 | −0.103852 |         14.76% |
|        33% |    97 |       41 |              10 |    8 | −0.029774 |         14.76% |
|        50% |    79 |       45 |              23 |    5 | −0.005570 |          6.66% |
|        75% |    79 |        7 |               0 |    5 | −0.009710 |          6.15% |
|       100% |    83 |        7 |               0 |    1 | +0.023720 |          5.77% |

Aggregate candidate results matched Screen in the [ten clock schedules](retarget/clocks.json), [337 hourly accelerations](retarget/transitions.json) and separate [91-depth and 20 intrahour schedules](retarget/summary.json). The [paired bootstrap](retarget/comparison.json) used 10,000 draws within panels at each block length from one to four. The three primary schedules had zero cash differences versus Screen in every draw because the underlying differences were zero. This gives no evidence of equivalence on new markets.

The [chronological check](validation.json) used 11 folds with at least a day of separation. It selected ruleNone six times and v22 five times. Shared sign flips covered 91 policies, ten scenarios and four metrics. Minimum adjusted cash p-values against v22 were 1 for immediate, 0.5 for full-depth delay and 0.4375 for half-depth delay. Whole-panel flips gave 1 for all three. This adjustment cannot remove the dependence from repeatedly studying the same histories. No rule was refitted to the observed misses.

## Verification

Both independent runs reproduced all 39 output files byte for byte. A fresh snapshot verified the same 818 inputs in all three summaries. The [evidence manifest](evidence.sha256) also covers the report, implementation and tests. All 44 new tests, 1,535 earlier strategy tests and 79 application tests passed. The timing checks truncate observations at each decision and alter hidden settlement. ESLint and Prettier passed. The focused TypeScript check reproduced the 370 existing vendored Substrate diagnostics byte for byte.

## Reproduction

Use Bash with Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-calibrate-snapshot.ts) restores the archived practice engine and bot sources in a temporary directory. All runs check the previous policy's source hashes. The checkout's engine is left intact. Each run writes to a fresh directory.

```bash
set -e
a=docs/reports/smart-retarget
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in retargetScreen retargetOdds retarget
do
  node --import tsx "$t/smart-retarget-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-retarget-comparison.ts" "$out"
for tool in switch depth forks
do
  node --import tsx "$t/smart-retarget-$tool.ts" > "$out/$tool.json"
done
for tool in attribution verdict
do
  node --import tsx "$t/smart-retarget-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{retargetScreen,retargetOdds,retarget}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-retarget-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{revisit,relapse,calibrate,split,next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,unwind,sizing,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
