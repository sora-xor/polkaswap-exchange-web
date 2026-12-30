# Should Smart wait for the next profitable exit?

SORA v2 · XOR/DAI · December 19, 2026 · Development replay

**Keep Screen unchanged.** At half depth with an hour of delay, waiting avoided two paid failures across the 14 disjoint starts. It also reduced mean spendable XOR by 0.020464 per scheduled start. There was no gain at full depth. Neither depth produced another completed round or fewer idle sessions on the primary calendar.

The [Passage model](../../../scripts/bots/smart-passage-model.ts) follows both choices through the remaining 336-hour authorization. It estimates the time to a profitable receipt, the chance of never getting one, fees paid along the way and how long the proceeds would be available. Each lot can wait once. The two comparison rules test time and cost separately. All three rules were fixed in the [protocol](protocol.md) before replay.

## Account results

Each approved start has 10 XOR, including a 2 XOR network fee allowance, and 87.2% protected capital. Mean cash is the net change in spendable XOR after fees, including zero for refusals. Marked value adds conservative residual inventory. The pool fee is 0.6%, the signed haircut is 50 basis points and each paid attempt on these clocks costs 0.100020612589707326 XOR. Paid failures include unsuccessful purchases and sales. An idle session is an approved start with no order. A fee-only session is counted separately.

Ten of the 14 disjoint starts and 117 of the 177 overlapping daily starts passed the original review. The daily calendar includes the disjoint starts. The repeated hours make these diagnostics dependent.

### 14 disjoint starts

| Execution       | Rule      | Fills | Closed | Idle | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | --------- | ----: | -----: | ---: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen    |    28 |     14 |    3 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Time only |    28 |     14 |    3 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Cost only |    28 |     14 |    3 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Passage   |    28 |     14 |    3 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | Screen    |     8 |      4 |    6 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Time only |     8 |      4 |    6 |           0 |            2 |    0 |     +0.062016 |  +0.062016 |          5.93% |
| 1 h, full depth | Cost only |     8 |      4 |    6 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Passage   |     8 |      4 |    6 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, half depth | Screen    |     8 |      4 |    6 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Time only |     8 |      4 |    6 |           0 |            2 |    0 |     +0.025038 |  +0.025038 |          6.66% |
| 1 h, half depth | Cost only |     8 |      4 |    6 |           0 |            2 |    0 |     +0.025038 |  +0.025038 |          6.66% |
| 1 h, half depth | Passage   |     8 |      4 |    6 |           0 |            2 |    0 |     +0.025038 |  +0.025038 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule      | Fills | Closed | Idle | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | --------- | ----: | -----: | ---: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen    |   322 |    161 |   41 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Time only |   322 |    161 |   41 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Cost only |   322 |    161 |   41 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Passage   |   322 |    161 |   41 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| 1 h, full depth | Screen    |    77 |     38 |   76 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Time only |    75 |     36 |   76 |           2 |           43 |    3 |     +0.007151 |  +0.028372 |          9.11% |
| 1 h, full depth | Cost only |    75 |     36 |   76 |           2 |           33 |    3 |     −0.007340 |  +0.008397 |          9.11% |
| 1 h, full depth | Passage   |    77 |     38 |   76 |           2 |           24 |    1 |     +0.018627 |  +0.025978 |          9.11% |
| 1 h, half depth | Screen    |    72 |     33 |   76 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Time only |    72 |     33 |   76 |           2 |           51 |    6 |     −0.036927 |  −0.002969 |          9.01% |
| 1 h, half depth | Cost only |    72 |     33 |   76 |           2 |           46 |    6 |     −0.032341 |  +0.001617 |          9.01% |
| 1 h, half depth | Passage   |    73 |     34 |   76 |           2 |           40 |    5 |     −0.018100 |  +0.009273 |          9.01% |

All three policies preserved [first bid sizes and times](passage/openings.json). With one-hour delays, 41 of 117 approved daily starts attempted a purchase, 39 filled and two paid a failure fee. The other 76 never had an exit decision to change. Increasing activity in those sessions would require another entry opportunity.

The time-only rule earned more at full depth on the primary calendar. Failures doubled from one to two and drawdown rose from 3.45% to 5.93%. It lost the cash advantage on the overlapping calendar. At half depth all three rules made the same change on the disjoint starts.

### Where the XOR went

These are totals across the designated starts. Holding time counts every hour with DAI. Post-failure time begins at the first paid sale failure for that inventory. Total cash includes fees from failed purchases with no subsequent position. Their cost on each delayed daily calendar was 0.200041 XOR. Sums across overlapping starts describe separate simulations.

| Calendar | Depth | Rule    | Holding h | After failure h | Losing rounds |  Fees XOR | Closed cash XOR | Open cash XOR | Total cash XOR |
| -------- | ----- | ------- | --------: | --------------: | ------------: | --------: | --------------: | ------------: | -------------: |
| Disjoint | Full  | Screen  |        60 |              29 |             0 |  0.965459 |       +0.558285 |     +0.000000 |      +0.558285 |
| Disjoint | Full  | Passage |        60 |              29 |             0 |  0.965459 |       +0.558285 |     +0.000000 |      +0.558285 |
| Daily    | Full  | Screen  |       765 |             335 |             0 |  9.021362 |       +5.207380 |     −1.225041 |      +3.782298 |
| Daily    | Full  | Passage |      2276 |            1694 |             2 | 10.930338 |       +5.147131 |     −1.650103 |      +3.296987 |
| Disjoint | Half  | Screen  |       260 |             178 |             1 |  1.267819 |       +0.637029 |     +0.000000 |      +0.637029 |
| Disjoint | Half  | Passage |       141 |              56 |             1 |  1.064826 |       +0.350526 |     +0.000000 |      +0.350526 |
| Daily    | Half  | Screen  |      4369 |            3063 |             4 | 12.808038 |       +6.441342 |     −8.585194 |      −2.343894 |
| Daily    | Half  | Passage |      3986 |            2588 |             3 | 12.098430 |       +3.906463 |     −6.910091 |      −3.203670 |

**One changed disjoint sale.** On June 3 at 10:00 UTC at half depth, Screen's first two submissions failed. It closed 123 hours after the original decision with +0.314434 XOR for the round. Passage skipped the first quote, qualified again and closed after four hours with +0.027931 XOR. The faster sale saved 0.200041 XOR in network fees but returned 0.486544 less XOR after pool costs. That single decision explains all 119 hours saved and the entire 0.286503 XOR reduction in spendable cash.

**Full depth on the daily calendar.** Of 13 [matched first waits](impact.json), 11 declined sales that would have succeeded. Ten of the 13 replacement attempts failed. Exposure on these positions rose from 261 to 1,772 hours. Eight starts earned more and three earned less, yet the total cash change was −0.485311 XOR. Omitting the four starts that first waited on June 3 at 07:00 UTC reverses the sign to +0.354116 XOR.

**Half depth on the daily calendar.** Of 20 first waits, 14 avoided an immediate failure. Twelve replacement attempts succeeded, seven failed and one never occurred. Passage closed one more round and spent 0.709608 XOR less in total fees. Cash from completed rounds fell by 2.534879 XOR, outweighing the smaller debit on open inventory. The total difference of −0.859776 XOR becomes +0.774362 XOR if the four starts that first waited on December 2 at 09:00 UTC are omitted. These omissions measure dependence on particular hours. They were never used to pick dates to trade.

Against the [previous cost-only rule](../smart-survival/README.md), Passage did recover four completed rounds at full depth and one at half depth on the overlapping calendar. Failures fell from 31 to 26 and from 53 to 42 respectively. Worst drawdown increased at both depths. Screen remains the stronger benchmark for cash and drawdown.

## Did Smart estimate the wait correctly?

The [forecast audit](forecast.json) reconstructs every delayed policy prediction. It also replays the same 116 eligible Screen decisions twice, first with the original submission and then with just that signature skipped. Every earlier order is identical. Each branch then follows Screen. A later purchase cannot improve the outcome of the original position. A failed, unprofitable or still-open exit that never yields a profitable full receipt counts through session expiry. This differs from actual inventory holding time, which stops at any complete sale.

The two action rows for each sample are paired. “Passage signals” applies the combined test independently to each original Screen quote. These include quotes the running policy may never see. The first table weights each original decision equally. Time is measured in hours through a profitable receipt or expiry. Error is mean absolute time error. Fees are mean network fees from that decision through sale or expiry. Pool costs already reduce proceeds.

| Depth | Sample          | Action | Orders | Forecast h | Actual h | Abs. error h | Forecast fee XOR | Actual fee XOR | Forecast profitable | Actual profitable |
| ----- | --------------- | ------ | -----: | ---------: | -------: | -----------: | ---------------: | -------------: | ------------------: | ----------------: |
| Full  | All             | Sign   |     43 |       17.4 |      8.8 |         20.1 |           0.1360 |         0.1093 |              96.42% |            97.67% |
| Full  | All             | Wait   |     43 |       13.5 |    108.6 |         99.1 |           0.1235 |         0.2373 |              97.14% |            72.09% |
| Full  | Passage signals | Sign   |     13 |       16.7 |     20.1 |         27.2 |           0.1337 |         0.1077 |              94.04% |            92.30% |
| Full  | Passage signals | Wait   |     13 |        9.5 |    136.5 |        128.6 |           0.1165 |         0.2539 |              97.46% |            76.92% |
| Half  | All             | Sign   |     73 |       25.4 |     75.8 |         64.5 |           0.1287 |         0.1905 |              88.18% |            79.45% |
| Half  | All             | Wait   |     73 |       28.8 |     70.3 |         57.2 |           0.1311 |         0.1740 |              89.60% |            82.19% |
| Half  | Passage signals | Sign   |     24 |       31.8 |    100.5 |         83.6 |           0.1334 |         0.1917 |              85.77% |            75.00% |
| Half  | Passage signals | Wait   |     24 |       22.8 |     81.7 |         62.3 |           0.1200 |         0.1625 |              94.18% |            83.33% |

At full depth, none of the 13 signaled waits was faster or cheaper. Eight improved the final cash on that lot, but mean proceeds net of new network fees fell from 1.242372 to 1.205040 XOR. At half depth, 12 of 24 signaled waits were both faster and cheaper. Only four improved cash. The model expected waiting to add 0.149273 XOR on average at half depth. It actually lost 0.032499 XOR.

### Sensitivity to repeated quote hours

The 43 full-depth opportunities represent only 11 distinct market hours. The 73 half-depth opportunities represent 12. Giving each hour equal weight within each sample reduces the influence of repeated starts. The apparent half-depth timing advantage disappears for the signaled waits. Exposure through profitable receipt or expiry rises from 75.9 to 77.3 hours. The model expected a fall from 25.5 to 18.7 hours. Reusing each hour only once in the averages cannot create independent observations.

| Depth | Sample          | Action | Distinct hours | Forecast h | Actual h | Abs. error h | Forecast fee XOR | Actual fee XOR | Forecast profitable | Actual profitable |
| ----- | --------------- | ------ | -------------: | ---------: | -------: | -----------: | ---------------: | -------------: | ------------------: | ----------------: |
| Full  | All             | Sign   |             11 |       20.6 |     26.2 |         33.5 |           0.1371 |         0.1182 |              94.57% |            90.90% |
| Full  | All             | Wait   |             11 |       17.2 |     85.6 |         78.9 |           0.1285 |         0.1615 |              95.73% |            69.88% |
| Full  | Passage signals | Sign   |              6 |       18.0 |     42.3 |         42.0 |           0.1335 |         0.1167 |              93.79% |            83.33% |
| Full  | Passage signals | Wait   |              6 |       11.4 |    118.0 |        108.4 |           0.1174 |         0.2209 |              97.27% |            70.83% |
| Half  | All             | Sign   |             12 |       24.6 |     57.1 |         51.6 |           0.1345 |         0.1600 |              89.51% |            80.90% |
| Half  | All             | Wait   |             12 |       26.3 |     57.6 |         48.6 |           0.1345 |         0.1425 |              91.21% |            79.97% |
| Half  | Passage signals | Sign   |              7 |       25.5 |     75.9 |         68.3 |           0.1324 |         0.1715 |              86.59% |            70.83% |
| Half  | Passage signals | Wait   |              7 |       18.7 |     77.3 |         62.4 |           0.1196 |         0.1572 |              94.20% |            69.04% |

## Decision and robustness

Passage failed the [full requirements](verdict.json) against Screen, Wait and Recheck. It also failed the narrower Screen risk comparison. Skips need to preserve sale proceeds as well as reduce time and retry costs. The historical paths here often projected a quick recovery after a successful quote disappeared. On the primary calendar only five eligible full-depth and seven half-depth decisions were available. That is too little evidence to fit a new cutoff or a separate rule for each depth.

- The [chronological validation](validation.json) used 11 folds, 502 prior hours and at least one day of embargo. It selected ruleNone six times and v22 five times. Shared sign flips covered 49 policies, ten scenarios and four metrics. With one-start blocks the family-adjusted cash p-values versus v22 were 0.707 at full depth and 0.748 at half depth.
- The [paired bootstrap](passage/comparison.json) used 10,000 within-panel draws for each block length from one through four. The disjoint cash difference versus Screen was zero at full depth. At half depth the 95% interval for the difference in mean cash return ran from −0.614 to 0 percentage points at each block length.
- The [91 depth settings](passage/summary.json), [ten changing clocks](passage/clocks.json) and [337 hourly accelerations](passage/transitions.json) matched Screen on the primary outcomes. Three of 20 intrahour schedules differed. Passage skipped no eligible sale immediately as execution accelerated. The time-only rule missed two at that boundary.
- For [alternating execution speeds](switch.json), the disjoint outcomes matched Screen in either order. Daily mean cash fell from +0.064498 to +0.062887 XOR when fast execution came first and from +0.041193 to +0.039992 XOR when slow execution came first. The latest complete start on December 2 at 07:00 UTC matched Screen at +0.763862 XOR immediately, +0.466554 XOR with one hour of delay and +0.442161 XOR with that delay at half depth.

## Verification

Two independent runs reproduced all 39 output files byte for byte. Each policy checked 536 inputs, matched 3,064 v22 controls and retained 441 traces. The [account audit](attribution.json) reconciles fees, completed rounds, open DAI and spendable cash. Causality tests removed future books and changed hidden receipts at each sale. The earlier decisions stayed identical. The [evidence manifest](evidence.sha256) covers the report, protocol, code, tests and generated results.

All 51 new tests, 697 earlier Smart tests and 79 app execution and receipt tests passed locally. ESLint and Prettier passed for the new code. The focused TypeScript check including the patched replay reproduced the same 370 pre-existing Substrate diagnostics as the baseline, byte for byte.

## What the rule knew at signing

The [protocol](protocol.md) and [20 new hashes](protocol.sha256) fixed the design before scoring. The two development panels end by December 16, 2026 at 06:00 UTC. The holdout and its metadata stayed untouched. Only the isolated research replay changed. The app, wallet and trading defaults are unchanged.

The [decision](../../../scripts/bots/smart-passage-rule.ts) starts from Screen. Only an eligible, ordinary, whole sale can wait, after a delayed receipt and with more than six hours left and funding for at least two fees. Its signed minimum must cover the purchase, accrued network fees including failed sales, the next fee and a strictly positive profit. Each held lot can skip one signature. Any later order must qualify again. A skip has no fee.

The [receipt model](../../../scripts/bots/smart-passage-model.ts) matches one-hour and one-day moves of the executable XOR credit for the held DAI amount. It uses 502 past hourly books plus the current one. Each historical outcome ends before the decision. For each remaining authorization period it uses the square root of the available example count, rounded up. Starts must be at least three hours apart. Longer paths can overlap substantially.

For each origin the model applies observed changes in both reserves to the visible pool. It signs only within the 5% impact limit and tests the resulting minimum at receipt. The pool fee and 50 bp haircut are included in quoted credit. A failed receipt consumes its network fee and raises the next required credit. The next signature must follow that receipt. A position with no profitable receipt is charged time through expiry. Its unsold DAI earns no cash credit. An earlier sale makes the proceeds spendable for more of the remaining session.

The policy compares both actions on the same paths. Its estimated lag from settled orders weights persistent immediate and one-hour settlement. The time rule asks whether waiting shortens the expected time to a profitable receipt without reducing its probability. The cost rule asks whether it saves failed fees and increases cash at expiry. Passage requires the cost test, no decrease in sale probability and higher cash integrated over time even after dropping the best paired origin. This can accept a longer wait if the projected extra proceeds compensate for it.

The model holds the current target fixed except for paid retries. The ledger can change its target and apply protective exits. Forecasts include only cash flows from the current decision through the original lot's exit. Past principal and fees are common to both actions. The complete account replay also includes earlier spending and any subsequent rounds. On intrahour stress clocks the model can allow a last receipt before authorization ends but beyond the final archived close. The primary hourly schedules have aligned cutoffs.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-passage
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in passageTime passageCost passage
do
  node --import tsx "$t/smart-passage-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-passage-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-passage-comparison.ts" "$out"
for tool in attribution verdict forecast impact
do
  node --import tsx "$t/smart-passage-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{passageTime,passageCost,passage}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-passage-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
