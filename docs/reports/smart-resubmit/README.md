# Smart Resubmit after a failed remainder sale

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

**Keep the existing retry behavior.** The selective rule made no changes. Always waiting one hour after a failed remainder sale improved cash at 16 of 91 tested liquidity levels. Every favorable comparison came from the same June 8 price move. Waiting lost a profitable exit in another hour. There is too little independent evidence to change Smart. The [promotion tests](verdict.json) failed. The holdout was left untouched.

## Immediate retry versus a one-hour wait

The [paired replay](forks.json) uses the first eligible retry after a paid failure on the final DAI balance. A wait skips one signature. It pays nothing and checks the next hour's actual quote from scratch. A new order takes another hour to settle. A missed retry costs 0.100020612589707326 XOR and raises the next minimum. The model and ledger give no cash credit for inventory at expiry.

Each row below sums the affected purchases across overlapping starts. Failures count only additional paid misses from the retry onward. Cash is the change in spendable XOR on those purchases after principal and all fees, including the earlier failed sale. A profitable exit must close all DAI with positive net cash. The selective rule chose immediate retry throughout these pairs.

| Miss     | Depth | Retries | Hours | Failed now | Failed waiting | Profitable now | Profitable waiting |  Cash now | Cash waiting | Change XOR |
| -------- | ----- | ------: | ----: | ---------: | -------------: | -------------: | -----------------: | --------: | -----------: | ---------: |
| Observed | 25%   |       8 |     1 |         16 |              0 |              0 |                  8 | −5.036276 |    +0.635341 |  +5.671617 |
| Observed | 33%   |       8 |     1 |          8 |              0 |              8 |                  8 | +0.246176 |    +0.815229 |  +0.569053 |
| Forced   | 25%   |      18 |     3 |         16 |             12 |             10 |                  8 | −4.238407 |    −5.512520 |  −1.274113 |
| Forced   | 33%   |      10 |     2 |          8 |              0 |             10 |                 10 | +0.471416 |    +1.066632 |  +0.595216 |

- **Observed failures.** Both depths had eight eligible starts, all at June 8, 16:00 UTC. Only one was on the disjoint calendar. Every immediate order missed. Every deferred order signed at the next hour and filled an hour later. At 25% depth immediate retry left all eight balances open. Most of the apparent cash improvement came from recovering principal. Closed trades earned 0.635341 XOR in total. At 33% both choices closed profitably, with waiting saving one failure per start. Removing that hour leaves no observed comparison at either depth.
- **Forced failures.** A separate replay forced the first settled attempt after the initial partial fill to fail once. These results include naturally missed orders and overlap the observed group. At 25% depth, delaying rescued eight June positions but lost two profitable exits at another June hour and eight in December. Omitting one decision hour at a time puts the cash difference between −6.945730 and +4.031996 XOR. For the December group the same wait raised drawdown from 3.81% to 8.51%. At 33% both choices closed all ten eligible balances. Two more retries fell within the final six hours and retained the original action.

The [independent check](../../../scripts/bots/smart-resubmit-forks.ts) used all 39 and 23 staged purchases at the respective depths from [Balance](../smart-balance/forks.json). It reconstructed each inclusion from depleted reserves and verified identical receipts before the decision. The waits matched the corresponding [earlier exploratory skips](../smart-balance/skip.json). Those observations motivated this experiment and cannot independently validate it.

## Why the forecast missed

The [model](../../../scripts/bots/smart-resubmit-model.ts) searches for recoveries after adverse moves in the preceding 502 hours. It matches the elapsed time, change in credited XOR, recent move and DAI depth. Each historical continuation ends before the current purchase. Both actions see the same paths, weighted between prompt and delayed inclusion by previously settled delays. Each forecast sale faces the recalculated timed target, cumulative sale proceeds, failed fees, impact and stress limits. The forecast uses a constant fee and fixed speed per simulated path. It can miss an abrupt regime change. Historical origins are spaced by at least a day, but longer continuations can share books.

The [rule](../../../scripts/bots/smart-resubmit-rule.ts) requires at least two paths, a chance of profit, no reduction in closure or profitable closure, fewer failed fees and higher cash. After capping the final receipt at the current credit, the cash advantage must survive removing the strongest path. All eight observed comparisons at both depths favored waiting on mean uncapped cash. Only three per depth predicted fewer failed fees. None retained a positive capped gain after dropping the best path. These conditions stayed fixed.

The table weights each distinct retry hour equally. First fill means the first new signature succeeded. Profit means the full purchase eventually closed above cost. Time runs from the decision until closure or expiry. The [full scores](forks.json) also include per-order errors, next-hour signing and fee forecasts.

| Miss     | Depth | Choice | First fill forecast |  Actual | Profit forecast |  Actual | Hours forecast | Actual |
| -------- | ----- | -----: | ------------------: | ------: | --------------: | ------: | -------------: | -----: |
| Observed | 25%   |  Retry |              76.31% |   0.00% |          83.37% |   0.00% |           29.3 |  141.0 |
| Observed | 25%   |   Wait |              68.27% | 100.00% |          90.16% | 100.00% |           20.5 |    2.0 |
| Observed | 33%   |  Retry |              76.31% |   0.00% |          95.81% | 100.00% |            8.8 |    4.0 |
| Observed | 33%   |   Wait |              68.27% | 100.00% |          95.81% | 100.00% |            8.2 |    2.0 |
| Forced   | 25%   |  Retry |              88.13% |  66.66% |          94.45% |  66.66% |           13.1 |   47.7 |
| Forced   | 25%   |   Wait |              70.19% |  33.33% |          96.72% |  33.33% |           12.9 |  170.7 |
| Forced   | 33%   |  Retry |              42.40% |  50.00% |          97.90% | 100.00% |           55.9 |    2.5 |
| Forced   | 33%   |   Wait |              84.13% | 100.00% |          97.90% | 100.00% |            5.1 |    2.0 |

At 25% depth under forced failure the wait forecast overstated the probability of a profitable exit and understated inventory time. Predicting the next signature was easier than predicting the subsequent receipt. There were only three distinct hours in this comparison. These percentages describe forecast errors on the development sample.

## Trading activity and drawdown

The [protocol](protocol.md) and [23 new input digests](protocol.sha256) were frozen before scoring. [Replacement](../smart-replacement/README.md) is the immediate control. All Next arms keep its purchases and native partial sizes. Only the first approved full retry on a mandatory, final balance can change. There must be settled positive delay, no previous wait, the ordinary fee, funds for two attempts and over six hours left. A separate arm keeps Screen entries. The [isolated ledger](../../../scripts/bots/smart-resubmit-ledger.ts) leaves the application unchanged.

Each start gets 10 XOR, 336 hours, a 2 XOR network budget, 87.2% protection, actual panel pool fees and a 50 bp quote haircut. Fourteen disjoint starts include ten approvals. The 177 overlapping daily starts include 117 approvals, including the same disjoint starts. Fills are settled buys and sales. Idle counts approvals with no submission. Open counts positions at expiry. Fees are totals. Cash and marked values are mean changes per scheduled start, with refusals at zero. Marked value includes conservative inventory marks. Daily results cannot be compounded into a portfolio return.

### One-hour inclusion

In the [five matched depths](depth.json), Retry includes the selective policy and immediate control, which agreed throughout. Wait skips the first eligible retry. At half depth and above no remainder retry qualified. This exit decision cannot activate an idle account.

| Starts | Depth | Choice | Fills | Idle | Failed | Open |  Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| ------ | ----- | -----: | ----: | ---: | -----: | ---: | --------: | --------: | ---------: | -------------: |
| 177    | 25%   |  Retry |    95 |   73 |     51 |   25 | 15.169165 | −0.103852 |  −0.088688 |         14.76% |
| 177    | 25%   |   Wait |   103 |   73 |     35 |   17 | 14.398553 | −0.071809 |  −0.056645 |         14.76% |
| 14     | 25%   |  Retry |    10 |    6 |      5 |    2 |  1.558875 | −0.081961 |  −0.081961 |         13.76% |
| 14     | 25%   |   Wait |    11 |    6 |      3 |    1 |  1.462562 | −0.031158 |  −0.031158 |         13.76% |
| 177    | 33%   |  Retry |    97 |   73 |     41 |    8 | 14.443690 | −0.029774 |  −0.013972 |         14.76% |
| 177    | 33%   |   Wait |    97 |   73 |     33 |    8 | 13.642123 | −0.026559 |  −0.010757 |         14.76% |
| 14     | 33%   |  Retry |    10 |    6 |      4 |    0 |  1.467016 | +0.021274 |  +0.021274 |         13.76% |
| 14     | 33%   |   Wait |    10 |    6 |      3 |    0 |  1.366819 | +0.026347 |  +0.026347 |         13.76% |
| 177    | 50%   |  Retry |    79 |   73 |     42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |
| 177    | 75%   |  Retry |    79 |   73 |      7 |    5 |  9.232610 | −0.009710 |  +0.015326 |          6.15% |
| 177    | 100%  |  Retry |    83 |   73 |      7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |

### Additional depth check

After seeing the five-depth results, I ran an [exploratory sweep](sweep.json) using every integer depth from 10% through 100% with one-hour inclusion. The rules were unchanged. Each depth starts from the same calendar. The [sweep](../../../scripts/bots/smart-resubmit-sweep.ts) replays both alternatives on a tagged order and checks the same earlier receipts and purchases. The table counts depths with at least one wait and compares them with immediate retry. Hours count distinct decision times across depths. Nearby depths often repeat the same order and price move.

| Starts | Rule      | Hours | Depths with waits | Cash up | Cash down | Flat | More fills | Fewer failures | Fewer open | Lower drawdown | Higher drawdown |
| ------ | --------- | ----: | ----------------: | ------: | --------: | ---: | ---------: | -------------: | ---------: | -------------: | --------------: |
| 14     | Wait      |     1 |                16 |      16 |         0 |    0 |         12 |             16 |         12 |              0 |               0 |
| 14     | Selective |     0 |                 0 |       0 |         0 |    0 |          0 |              0 |          0 |              0 |               0 |
| 177    | Wait      |     3 |                20 |      16 |         1 |    3 |         12 |             17 |         12 |              0 |               0 |
| 177    | Selective |     0 |                 0 |       0 |         0 |    0 |          0 |              0 |          0 |              0 |               0 |

The 142 eligible comparisons came from ten starts and just three decision hours. A single disjoint start accounted for all 16 comparisons on that calendar.

| Decision hour in UTC | Start and depth pairs | Profitable with retry | Profitable with wait | Effect of waiting       |
| -------------------- | --------------------: | --------------------: | -------------------: | ----------------------- |
| June 8 13:00         |                     1 |                     1 |                    0 | Lost a profitable exit  |
| June 8 16:00         |                   135 |                    40 |                  135 | More cash in every pair |
| June 9 20:00         |                     6 |                     0 |                    0 | Same cash and failures  |

At 35% depth, seven gains at 16:00 failed to offset one lost closure at 13:00. That purchase went from +0.098270 XOR to −0.786378 cash with unsold DAI. Its drawdown rose from 6.61% to 8.77%. At 16% through 18% depth the next signature came two hours later. Neither choice closed the position. Across all 20 depths with eligible decisions, mean cash per daily start stayed negative after waiting.

The gain from waiting disappears after excluding June 8 at 16:00. Outside that hour there is one adverse pair and six ties. The uncapped forecast favored waiting for 124 of the 135 favorable pairs, but none retained a positive capped edge after omitting the best historical origin. Removing that guard based on these results would fit a single market move.

### Main schedules

| Starts | Execution |     Rule | Fills | Idle | Failed | Open |  Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| ------ | --------- | -------: | ----: | ---: | -----: | ---: | --------: | --------: | ---------: | -------------: |
| 14     | Immediate |      All |    28 |    3 |      0 |    0 |  3.036069 | +0.216117 |  +0.216117 |          4.21% |
| 14     | 1 h, full |      All |     8 |    6 |      1 |    0 |  0.965459 | +0.039878 |  +0.039878 |          3.45% |
| 14     | 1 h, half |      All |     8 |    6 |      4 |    0 |  1.267819 | +0.045502 |  +0.045502 |          6.66% |
| 177    | Immediate |   Screen |   322 |   41 |      0 |    0 | 34.881180 | +0.180493 |  +0.180493 |          4.75% |
| 177    | Immediate | Resubmit |   366 |   35 |      0 |    0 | 39.652751 | +0.204109 |  +0.204109 |          4.75% |
| 177    | 1 h, full |   Screen |    77 |   76 |      7 |    1 |  9.021362 | +0.021369 |  +0.026312 |          5.77% |
| 177    | 1 h, full | Resubmit |    83 |   73 |      7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |
| 177    | 1 h, half |   Screen |    72 |   76 |     50 |    6 | 12.808038 | −0.013242 |  +0.020716 |          6.66% |
| 177    | 1 h, half | Resubmit |    79 |   73 |     42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |

Across the ten standard scenarios, no tagged retry appeared in the recorded orders. The [combined arm](resubmit/summary.json) and blanket wait matched [Replacement](../smart-replacement/README.md) and [Next](../smart-next/README.md) on every grant field except the policy label. The Screen variant matched Screen. Activity gains over Screen came from the earlier entry changes. At half depth with one-hour delay, the [reconciled accounts](attribution.json) show 37 completed cycles including 33 profitable ones, five open positions and a combined cash change of −0.856598 XOR across overlapping starts. Marked gains depend on inventory valuation.

## Validation and limitations

The [paired bootstrap](resubmit/comparison.json) used 10,000 within-panel draws at each of four block lengths. The disjoint difference in mean cash versus Screen was zero on all three main schedules. The [chronological test](validation.json) selected ruleNone six times and v22 five times across 11 embargoed folds. Shared sign flips covered 103 policies, ten scenarios and four metrics. The smallest adjusted cash p-values against v22 across the block lengths were 1, 0.5 and 0.4375 for prompt, delayed full-depth and delayed half-depth execution. Whole-panel flips gave 1 throughout. The extra sweep is descriptive and sits outside that test.

With [changing speeds](switch.json), starting fast produced 210 fills versus Screen's 176 and 18 failures versus 17. Starting slow gave 117 versus 111 fills with ten failures each. The separate [ten alternating clocks](resubmit/clocks.json), [337 switches](resubmit/transitions.json) and [standard depth and intrahour schedules](resubmit/summary.json) matched Screen. The retry comparison uses quotes on the hour. The forecast approximates fractional delays with two speeds and can project an extra final observation for fractional quote times. The fixed one-hour tests use integer-hour quotes and receipts. These development panels end by December 16 at 06:00 UTC. They have been used repeatedly for strategy development.

**Next useful test.** Collect additional development episodes of failed balance sales. Evaluate immediate retry and waiting by distinct market hour, including hours where the current quote is the last executable one. For the separate idle-session objective, test entry opportunities before the first signature. A retry rule acts only after a purchase and a partial exit.

## Verification

Two complete runs matched across 40 result files. An early sweep worker stalled while applying a local patch. It was stopped and both complete sweeps ran in fresh processes. A fresh [snapshot](../../../scripts/bots/smart-calibrate-snapshot.ts) verified 898 inputs for each arm. The [evidence manifest](evidence.sha256) covers code, tests, protocol, results and this report. All 57 new tests, 1,724 previous strategy tests and 79 application tests passed. The causal checks truncated later books and changed hidden settlement outcomes. Prettier and ESLint passed. The focused TypeScript check reproduced the existing 370 vendored Substrate diagnostics byte for byte.

## Reproduction

Use Bash with Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-calibrate-snapshot.ts) restores the archived practice engine and bot sources in a temporary directory. All runs check the previous policy's source hashes. The checkout's engine is left intact. Each run writes to a fresh directory.

```bash
set -e
a=docs/reports/smart-resubmit
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in resubmitScreen resubmitWait resubmit
do
  node --import tsx "$t/smart-resubmit-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-resubmit-comparison.ts" "$out"
for tool in switch depth forks sweep
do
  node --import tsx "$t/smart-resubmit-$tool.ts" > "$out/$tool.json"
done
for tool in attribution verdict
do
  node --import tsx "$t/smart-resubmit-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{resubmitScreen,resubmitWait,resubmit}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-resubmit-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{balance,remainder,replacement,retarget,revisit,relapse,calibrate,split,next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,unwind,sizing,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
