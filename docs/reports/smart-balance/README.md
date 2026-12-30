# Smart retry fees and profitable exits before expiry

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

**Keep [Screen](../smart-unwind/README.md) as the reference and the original partial sale sizes.** The new Balance rule kept the original split on every eligible Next-entry decision at 25% and 33% sale depth. It matched [Replacement](../smart-replacement/README.md) across all five one-hour depths and all 3,064 standard paired outcomes. The [promotion tests](verdict.json) failed against Screen, Wait and Recheck. The live strategy is unchanged. The holdout was untouched.

**The cost of a second failed sale matters.** On the same June 8 price move, eight overlapping positions each paid two failed balance fees. At 25% depth no later full-balance quote could guarantee a profit, cover the stressed floor and survive the one-hour delay. At 33% depth all eight eventually closed profitably. These eight positions represent one retry hour in each scenario.

## What happened after a partial fill

The [five-depth replay](depth.json) follows the remaining DAI from the first successful partial receipt until closure or expiry. A miss is a paid failure on the balance. A miss on the original partial is excluded from this count and still charged to the trade. Hours are the mean until closure or expiry. A no-miss lot may never have had an executable exit.

| Depth | Balance misses | Lots | Profitable | Losing | Unsold | Misses | Miss fees XOR | Hours |
| ----- | -------------- | ---: | ---------: | -----: | -----: | -----: | ------------: | ----: |
| 25%   | No miss        |   25 |         11 |      6 |      8 |      0 |      0.000000 |  59.7 |
| 25%   | At least one   |   11 |          0 |      0 |     11 |     27 |      2.700557 | 109.5 |
| 33%   | No miss        |   12 |          6 |      4 |      2 |      0 |      0.000000 |  10.1 |
| 33%   | At least one   |    9 |          8 |      0 |      1 |     17 |      1.700350 |   6.8 |

At 25% depth all 11 positions with a balance miss expired with DAI. Their 27 misses cost 2.700557 XOR across overlapping starts. At 33% depth, eight of nine recovered profitably despite paying two balance fees on failed orders apiece. The other remained open. Each depth is a separate simulation.

### Did the next fee rule out a profitable exit?

A [post-score check](costs.json) froze each position immediately after a miss. It tested later full-balance quotes at the actual depleted depth with no intervening trades. A qualifying credit had to cover the larger of the fee-inclusive stressed floor and the amount needed for a strictly profitable trade, stay within 5% impact and survive one hour of delay before expiry. This gives an optimistic count of guaranteed-profit opportunities. Smart's timed premium, budget and other rules can still block them. A signature below break-even that later benefits from favorable execution is outside this check.

- **After the first miss** at 15:00 UTC on June 8, all eight positions at either depth had a later qualifying quote. Its earliest receipt would have been three hours later.
- **After the second miss** at 17:00, the best surviving credits at 25% depth fell short by 0.030845 to 0.049331 XOR. All eight had at least one affordable signature, but those signatures failed at inclusion. At 33% depth the best surviving credits cleared the requirement by 0.006523 to 0.025809 XOR.
- **After a third miss** at 25% depth, the best surviving credits fell short by 0.178147 to 0.197993 XOR. Removing the already paid balance fees from the accounting would have restored at least one qualifying quote in each case. This sensitivity keeps actual inventory and prices fixed. It is not an executable fee waiver.

### A separate test of skipping one retry

After scoring, the [omission replay](skip.json) skipped exactly the first submitted retry after a missed first balance receipt. Each copy retained the original order and receipt history until the skipped hour, then returned to Smart's own rules through expiry. The comparison includes every such retry on the original split. There was no price or date filter. This exploratory test did not change the frozen policy or its score.

| Depth | Initial balance receipt | Retries skipped | Distinct hours |  Misses | Profitable closures | Total cash Δ XOR |
| ----- | ----------------------- | --------------: | -------------: | ------: | ------------------: | ---------------: |
| 25%   | Ordinary                |               8 |              1 |  24 → 8 |               0 → 8 |        +5.671617 |
| 25%   | Forced miss             |              18 |              3 | 34 → 30 |              10 → 8 |        −1.274113 |
| 33%   | Ordinary                |               8 |              1 |  16 → 8 |               8 → 8 |        +0.569053 |
| 33%   | Forced miss             |              12 |              4 | 21 → 12 |             10 → 10 |        +0.695236 |

The arrows run from submitting to skipping. Cash is the combined difference on the affected purchases after all fees. Most of the 25% gain came from recovering principal previously tied up in DAI. The eight purchases went from −5.036276 spendable XOR to +0.635341. They shared the June 8 16:00 UTC retry and only one belonged to the disjoint calendar. At both depths, skipping let the next hour's lower signed price fill.

In the separate forced-miss replay, skipping at 25% depth rescued those eight positions but lost two profitable closures at a different June hour and eight more in December. At 33% it improved aggregate cash without changing the number of profitable closures. The forced scenario includes naturally missed orders. Its results cannot be added to ordinary execution. **The evidence does not justify a blanket wait.**

## What changing the first sale accomplished

The [paired sizing comparison](forks.json) includes 39 eligible decisions in ten signing hours at 25% depth, and 23 decisions in six hours at 33%. Four and two respectively came from disjoint starts. The new two-fee reserve allowed increases only for eight orders sharing the December 2 09:00 UTC book at 25%. Five had only one complete pre-purchase path and three had two. None passed both forecast checks.

Under ordinary one-hour settlement, selling 3.626226 DAI initially instead of 2.790038 raised the gain on each of these eight closed trades from 0.223341 to 0.250253 XOR. The 0.215296 XOR combined improvement disappears on removing one signing hour.

After forcing the first balance receipt to miss, the original 2.282758 DAI balance recovered for +0.082787 XOR per purchase. The smaller 1.446570 DAI balance expired unsold at −0.192081 spendable XOR. Its best surviving credit fell 0.047743 XOR short of the fee-inclusive floor. The eight larger first sales together left 2.198942 less spendable XOR. Both the original and larger sales had passed the initial quote checks.

## Activity, risk and after-fee XOR

Each start has 10 XOR for 336 hours, 2 XOR of fee budget and 87.2% protection. Each settled attempt costs 0.100020612589707326 XOR plus applicable pool costs. Quotes include a 50 bp haircut. Fills count settled buys and sales. Idle counts approved starts without a signature. Open counts positions held at expiry. Fees are totals, while cash and marked changes are means per scheduled start, with refusals at zero. Cash gives unsold DAI zero credit. Marked change includes its conservative valuation.

### Main schedules

Ten of 14 disjoint starts and 117 of 177 overlapping daily starts were approved. The daily observations include the disjoint starts and repeat price moves. Totals across them cannot be compounded as a portfolio return. Screen and all new arms tied on the disjoint results below.

| Starts | Execution |    Rule | Fills | Idle | Failed | Open |  Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| ------ | --------- | ------: | ----: | ---: | -----: | ---: | --------: | --------: | ---------: | -------------: |
| 14     | Immediate |     All |    28 |    3 |      0 |    0 |  3.036069 | +0.216117 |  +0.216117 |          4.21% |
| 14     | 1 h, full |     All |     8 |    6 |      1 |    0 |  0.965459 | +0.039878 |  +0.039878 |          3.45% |
| 14     | 1 h, half |     All |     8 |    6 |      4 |    0 |  1.267819 | +0.045502 |  +0.045502 |          6.66% |
| 177    | Immediate |  Screen |   322 |   41 |      0 |    0 | 34.881180 | +0.180493 |  +0.180493 |          4.75% |
| 177    | Immediate | Balance |   366 |   35 |      0 |    0 | 39.652751 | +0.204109 |  +0.204109 |          4.75% |
| 177    | 1 h, full |  Screen |    77 |   76 |      7 |    1 |  9.021362 | +0.021369 |  +0.026312 |          5.77% |
| 177    | 1 h, full | Balance |    83 |   73 |      7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |
| 177    | 1 h, half |  Screen |    72 |   76 |     50 |    6 | 12.808038 | −0.013242 |  +0.020716 |          6.66% |
| 177    | 1 h, half | Balance |    79 |   73 |     42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |

The daily activity gains over Screen came from [Next entries](../smart-next/README.md). The combined rule and fee-reserve variant matched Next and Replacement on every standard grant field apart from the policy label. The variant with Screen entries matched Screen. Across the [reconciled accounts](attribution.json) at half depth, the combined rule completed 37 cycles versus Screen's 33. Each lost money on four cycles. Five positions were still open under Balance, leaving −0.856598 spendable XOR across the overlapping starts.

### One-hour delay at five depths

Each row below had 73 idle approvals on the daily calendar. The [earlier Remainder experiment](../smart-remainder/README.md) sized against a one-day forecast. Fee reserve uses the new sizing bound alone. Balance requires the full forecast checks. The combined rule returned to Replacement's results at every depth.

| Depth | Rule        | Fills | Failed | Open |  Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| ----- | ----------- | ----: | -----: | ---: | --------: | --------: | ---------: | -------------: |
| 25%   | Remainder   |    94 |     52 |   26 | 15.172160 | −0.101063 |  −0.085899 |         14.76% |
| 25%   | Fee reserve |    95 |     51 |   25 | 15.170472 | −0.102636 |  −0.087472 |         14.76% |
| 25%   | Balance     |    95 |     51 |   25 | 15.169165 | −0.103852 |  −0.088688 |         14.76% |
| 33%   | Remainder   |    96 |     42 |    9 | 14.441075 | −0.032210 |  −0.016408 |         14.76% |
| 33%   | Fee reserve |    97 |     41 |    8 | 14.443690 | −0.029774 |  −0.013972 |         14.76% |
| 33%   | Balance     |    97 |     41 |    8 | 14.443690 | −0.029774 |  −0.013972 |         14.76% |
| 50%   | Balance     |    79 |     42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |
| 75%   | Balance     |    79 |      7 |    5 |  9.232610 | −0.009710 |  +0.015326 |          6.15% |
| 100%  | Balance     |    83 |      7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |

Against Remainder, Balance gained one fill, avoided one failure and left one fewer position open at each of the two thinnest depths. Cash per start fell 0.002789 XOR at 25% and rose 0.002436 XOR at 33%. Worst drawdown at both depths remained 14.76%. On the 14 disjoint starts Balance averaged −0.081961 XOR at 25% and +0.021274 XOR at 33%. The fee reserve alone improved just one of the 14 starts at 25%, with 13 ties.

## Forecast reliability

The table compares the combined forecast and realized replay for all eligible initial decisions, giving each order or each distinct signing hour equal weight. Profit requires full liquidation before expiry and positive cash after fees. Miss fees here cover only failed sales after a successful partial fill, per eligible decision. Probabilities are truncated to basis points.

| Depth | Weight | Predicted first fill | Actual first fill | Predicted profit | Actual profit | Predicted miss fees XOR | Actual miss fees XOR |
| ----- | ------ | -------------------: | ----------------: | ---------------: | ------------: | ----------------------: | -------------------: |
| 25%   | Order  |               88.96% |            48.71% |           66.72% |        28.20% |                0.026689 |             0.069245 |
| 25%   | Hour   |               90.49% |            60.00% |           63.62% |        30.00% |                0.026110 |             0.062740 |
| 33%   | Order  |               91.11% |            17.39% |           70.67% |        60.86% |                0.028018 |             0.073928 |
| 33%   | Hour   |               95.82% |            50.00% |           67.58% |        86.36% |                0.039246 |             0.068196 |

The model overestimated initial fills and underestimated failed balance fees at both depths. Only two of 11 actual first balance misses at 25% and one of nine at 33% had a nonzero forecast probability for that miss. Conditional estimates for the others were undefined. At 25% depth, under the separate forced miss the model estimated 53.55% profitable recovery given a first balance miss versus 35.71% observed. At 33% it estimated 50.41% versus 52.63%. Full-length histories are scarce. Seventeen of 39 decisions and ten of 23 respectively had a single usable history.

## Method and validation

The [protocol](protocol.md) and [19 new input digests](protocol.sha256) were frozen before replay on two development panels ending by December 16 at 06:00 UTC. The [model](../../../scripts/bots/smart-balance-model.ts) reserves enough residual DAI for the allocated stress floor and two fees at current depth after conservative first-leg depletion. It can enlarge only the first eligible forced sale with more than six hours remaining. The [ledger](../../../scripts/bots/smart-balance-ledger.ts) signs the selected amount only after requoting under the original limits. A failed initial signature returns future sizing to the original policy.

The model partitions 502 trailing hours into complete disjoint paths through expiry ending before the purchase. It moves both reserves and depletes each book by cumulative sold DAI once. It recomputes timed targets, fee budget, impact, possible third legs and sale floors. Failed receipts cost one fee and raise the next minimum. A later receipt clears that charge once. Results at or beyond expiry bring no proceeds or fees. The [rule](../../../scripts/bots/smart-balance-rule.ts) separately tests a forced miss on the first balance receipt, including naturally failed signatures once. The decision requires evidence of profitable recovery under that stress. It requires ordinary cash gains that survive removal of the most favorable path. Full checks are in the protocol.

The forecast weights prompt and one-hour receipts by settled history, assumes a constant fee and does not project optional waits on ordinary whole sales after a missed initial slice. The ledger still uses the original safeguards and clock. Repeated forecasts can share historical books. The new conditions never selected a larger sale in the thin paired comparisons, so the data do not demonstrate improved sizing.

The [paired bootstrap](balance/comparison.json) used 10,000 within-panel draws at each of four block lengths. The disjoint cash difference against Screen was zero throughout the three main scenarios. The [chronological validation](validation.json) selected ruleNone six times and v22 five times across 11 embargoed folds. Shared sign flips covered 100 policies, ten scenarios and four metrics. Minimum adjusted cash p-values against v22 were 1, 0.5 and 0.4375 for immediate, delayed full-depth and delayed half-depth execution. Whole-panel flips gave 1 throughout. No thresholds were retuned after scoring.

The [alternating delay replays](switch.json) gave Balance 210 fills versus Screen's 176 with prompt execution first and 18 versus 17 failures. Starting slow gave 117 versus 111 fills and ten failures each. The separate [ten clocks](balance/clocks.json), [337 accelerations](balance/transitions.json), [91 depth points and 20 intrahour schedules](balance/summary.json) matched Screen.

**Next research question.** Before paying another fee, can observed changes in the pool predict whether another missed sale would remove the last affordable exit? Compare that forecast with submitting immediately and skipping once. Count independent retry hours and test new development observations before drawing conclusions from June 8.

## Verification

Two runs reproduced all 41 result files byte for byte. A fresh snapshot verified all 875 inputs for each arm. The [evidence manifest](evidence.sha256) covers scripts, tests, protocol, report and outputs. All 49 new tests, 1,675 prior strategy tests and 79 application tests passed. One prior Arrival validation subprocess stalled under concurrent load and was stopped. All three tests in that file passed unchanged in isolation. The causal checks removed later books and altered hidden settlement data. Prettier and ESLint passed. Focused TypeScript checks reproduced all 370 existing vendored Substrate diagnostics byte for byte.

## Reproduction

Use Bash with Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-calibrate-snapshot.ts) restores the archived practice engine and bot sources in a temporary directory. All runs check the previous policy's source hashes. The checkout's engine is left intact. Each run writes to a fresh directory.

```bash
set -e
a=docs/reports/smart-balance
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in balanceScreen balanceFees balance
do
  node --import tsx "$t/smart-balance-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-balance-comparison.ts" "$out"
for tool in switch depth forks
do
  node --import tsx "$t/smart-balance-$tool.ts" > "$out/$tool.json"
done
for tool in costs skip
do
  node --import tsx "$t/smart-balance-$tool.ts" "$out/forks.json" > "$out/$tool.json"
done
for tool in attribution verdict
do
  node --import tsx "$t/smart-balance-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{balanceScreen,balanceFees,balance}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-balance-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{remainder,replacement,retarget,revisit,relapse,calibrate,split,next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,unwind,sizing,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
