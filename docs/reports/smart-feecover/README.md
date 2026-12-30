# Smart Fee Cover for delayed sale retries

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

**Keep immediate retries as the reference.** Fee Cover avoided the [Last Chance](../smart-lastchance/README.md) July loss and rescued one thin-liquidity balance in June. Neither result appeared on the disjoint calendar at those depths. The stricter rule did not improve trading frequency, idle approvals, failures, drawdown or after-fee XOR across the three main disjoint schedules. It failed the [promotion tests](verdict.json). The holdout was untouched. No application or live trading behavior changed.

## How often profit survived another failure

The [paired ledger](forks.json) compared signing immediately with skipping the current sale and resuming normal checks an hour later. Each decision came after a paid failure on the current inventory. Both choices retained the same prior balances and fees. A sale counted as profitable only after the **entire purchase** closed with positive spendable XOR after costs. Open balances never counted as profits.

The result depends on which sale fails.

- **First settled attempt, as specified before scoring.** Of 40 immediate retries, 34 already failed naturally. Forcing a failure here changes only six sales. Two of these six remained profitable after the miss, both from the same July hour. Counting the natural failures as well, 22 of 26 ordinarily profitable purchases survived. After a skip, 22 of 36 survived. Each choice had 22 profitable recoveries out of 40 when its first settled attempt failed. One skip produced no replacement.
- **First actual fill, an additional diagnostic.** To assess a genuinely new failure, preserve all natural misses and replace the first successful sale with a paid failure. Only **4 of 26** ordinarily profitable purchases still earned XOR after signing immediately. After skipping once, **15 of 36** survived. These denominators differ because waiting can change which purchases earn a profit.

Among the **same 23 purchases profitable under both choices**, four survived after signing and 15 after waiting. All 11 additional recoveries came from two market hours, eight at 33% depth on June 8 and three at 50% on July 23. These cases were identified using eventual profitability. They cannot be selected at signing time.

### Outcomes when the first actual fill was removed

Each side starts with its ordinary profitable purchases. “Offer” counts purchases for which a later approved full-size sale could settle profitably if all intervening attempts were skipped for free. “Survived” counts actual profitable closures following the normal retry rules. “Open” counts positions left at expiry. The rest closed at break-even or a loss. The disjoint row is a subset. The separate prior-miss stress can repeat normal cases.

| Depth      | Decisions | Hours | Now profit | Offer | Survived | Open | Wait profit | Offer | Survived | Open |
| ---------- | --------: | ----: | ---------: | ----: | -------: | ---: | ----------: | ----: | -------: | ---: |
| 25%        |         8 |     1 |          0 |     0 |        0 |    0 |           8 |     0 |        0 |    8 |
| 33%        |         8 |     1 |          8 |     0 |        0 |    8 |           8 |     8 |        8 |    0 |
| 50%        |        19 |     3 |         13 |     9 |        2 |    7 |          17 |    12 |        5 |    9 |
| 75%        |         1 |     1 |          1 |     1 |        1 |    0 |           1 |     1 |        1 |    0 |
| 100%       |         4 |     2 |          4 |     1 |        1 |    3 |           2 |     1 |        1 |    1 |
| All        |        40 |     6 |         26 |    11 |        4 |   18 |          36 |    22 |       15 |   18 |
| Disjoint   |         5 |     4 |          3 |     1 |        0 |    3 |           3 |     2 |        1 |    2 |
| Prior miss |        28 |     4 |         20 |     0 |        0 |   20 |          18 |     8 |        8 |   10 |

The 40 decisions came from six hours across 177 overlapping starts at five depths. In the separate stress at 25% and 33% depth the ledger first forced the initial settled sale after a partial fill to miss once, preserving natural misses once. It then found 28 eligible balances in four hours. After removing the first actual fill on each profitable path, **all 20** profitable immediate paths expired open. Eight of 18 remained profitable after a skip. All eight shared the same June hour.

## What the rule did

The [forecast](../../../scripts/bots/smart-feecover-model.ts) pairs each timing choice with a forced miss on that choice's first settled signature. A miss uses one fee and occupies the sale through its receipt hour. The next quote uses the updated reserve depth, depletion, time, profit target and available budget. The [decision rule](../../../scripts/bots/smart-feecover-rule.ts) evaluates expected cash, closures, paid failures and the chance of retaining an ordinary profit. It tests the cash advantage again after dropping its strongest historical contribution.

- **July 31 at 15:00 UTC, half depth.** Waiting raised modeled ordinary profit probability from 48.23% to 62.74%. Conditional survival fell from 82.92% to 63.75%, so the stricter rule signed and earned **0.018435 XOR**. The simpler Value rule waited, paid a failed-sale fee, and closed 125 hours later for **−0.092671 XOR**. Forcing the immediate fill to fail produced the same loss. Only three approved full-size offers remained in the independent scan. One missed, one was unprofitable and one was pending at expiry.
- **June 8 at 16:00 UTC, quarter depth.** One selected wait closed the balance two hours later for **0.070579 XOR**. Signing would have incurred two more failures and left the position open, with spendable cash down 0.640665 XOR. The **0.711243 XOR** difference includes returned capital. Removing the delayed fill erased the entire gain. The model had assigned 100% recovery on just five matched paths.

This table compares waiting at every eligible retry with signing immediately on the same histories. Rescues and lost profits are changes in the number of profitable closures. Cash changes sum the lot-level differences including principal left in inventory. The final two columns restrict the comparison to the waits selected by Fee Cover. Rows do not represent independent portfolios.

| Depth      | Decisions | Rescues | Lost profits | Failure change | Wait all Δ XOR | Selected waits | Selected Δ XOR |
| ---------- | --------: | ------: | -----------: | -------------: | -------------: | -------------: | -------------: |
| 25%        |         8 |       8 |            0 |            -16 |      +5.671617 |              1 |      +0.711243 |
| 33%        |         8 |       0 |            0 |             -8 |      +0.569053 |              0 |      +0.000000 |
| 50%        |        19 |       5 |            1 |            -12 |      +3.713910 |              0 |      +0.000000 |
| 75%        |         1 |       0 |            0 |              0 |      +0.000000 |              0 |      +0.000000 |
| 100%       |         4 |       0 |            2 |              0 |      −1.663538 |              0 |      +0.000000 |
| All        |        40 |      13 |            3 |            -36 |      +8.291042 |              1 |      +0.711243 |
| Prior miss |        28 |       8 |           10 |            -12 |      −0.678897 |              1 |      +0.711243 |

The simpler Value rule waited nine times across four hours. Its 1.525310 XOR advantage became **−0.111105 XOR** when the June 8 balance hour was omitted. The stricter rule waited once. Its benefit fell to zero after omitting that hour. The [replay](../../../scripts/bots/smart-feecover-forks.ts) removes all starts and depths at each decision hour together.

### Forecast calibration

The first-attempt stress is the only stress predicted by the model. Recovery is the probability of profit after that miss. Survival is conditional on ordinary profit and uses only supported forecasts for purchases that actually closed profitably on the ordinary branch. Each eligible hour has equal weight. [Per-order and hourly scores](forks.json) include Brier losses. With so few distinct hours, even a high forecast offers little assurance.

| Group      | Choice | Decisions | Hours | Recovery forecast | Observed | Profit hours | Survival forecast | Observed |
| ---------- | -----: | --------: | ----: | ----------------: | -------: | -----------: | ----------------: | -------: |
| Whole      |   Sign |        24 |     5 |            58.72% |   49.09% |            5 |            79.06% |   60.00% |
| Whole      |   Wait |        24 |     5 |            58.72% |   49.09% |            4 |            73.00% |   62.50% |
| Balance    |   Sign |        16 |     1 |            83.32% |   50.00% |            1 |            99.98% |  100.00% |
| Balance    |   Wait |        16 |     1 |            82.01% |   50.00% |            1 |            86.49% |   50.00% |
| All        |   Sign |        40 |     6 |            62.82% |   49.24% |            6 |            82.54% |   66.66% |
| All        |   Wait |        40 |     6 |            62.60% |   49.24% |            5 |            75.70% |   60.00% |
| Prior miss |   Sign |        28 |     4 |            93.06% |   12.50% |            4 |            97.23% |   25.00% |
| Prior miss |   Wait |        28 |     4 |            92.73% |   12.50% |            2 |            93.24% |   25.00% |

The largest errors occurred after a prior balance miss. When signing, the model forecast 93.06% recovery but observed 12.50% across four hours. This is a material limitation for thin liquidity.

## Activity and risk

Each approval starts with 10 XOR for 336 hours, 87.2% protection and a 2 XOR network budget. Each settled attempt costs 0.100020612589707326 XOR plus applicable pool fees. Both signatures and inclusion prices include a 50 bp haircut. Fills count settled buys and sales. Idle counts approvals without a submission. Open counts positions at expiry. Fees are totals. Cash is the mean spendable XOR change per scheduled start with refusals at zero. Marked value includes conservative residual DAI value.

The 14 disjoint starts include ten approvals. The 177 overlapping starts include these starts and have 117 approvals. Each has its own allocation. Returns cannot be compounded. Retry means [Replacement](../smart-replacement/README.md), signing immediately with the same [Next entries](../smart-next/README.md) as Fee Cover. Screen is the earlier reference.

| Starts |  Schedule |        Rule | Fills | Idle | Failed | Open |  Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| ------ | --------: | ----------: | ----: | ---: | -----: | ---: | --------: | --------: | ---------: | -------------: |
| 14     |    Prompt |         All |    28 |    3 |      0 |    0 |  3.036069 | +0.216117 |  +0.216117 |          4.21% |
| 14     | 1 h, full |         All |     8 |    6 |      1 |    0 |  0.965459 | +0.039878 |  +0.039878 |          3.45% |
| 14     | 1 h, half |         All |     8 |    6 |      4 |    0 |  1.267819 | +0.045502 |  +0.045502 |          6.66% |
| 177    |    Prompt |      Screen |   322 |   41 |      0 |    0 | 34.881180 | +0.180493 |  +0.180493 |          4.75% |
| 177    |    Prompt |       Retry |   366 |   35 |      0 |    0 | 39.652751 | +0.204109 |  +0.204109 |          4.75% |
| 177    |    Prompt | Last Chance |   366 |   35 |      0 |    0 | 39.652751 | +0.204109 |  +0.204109 |          4.75% |
| 177    |    Prompt |   Fee Cover |   366 |   35 |      0 |    0 | 39.652751 | +0.204109 |  +0.204109 |          4.75% |
| 177    | 1 h, full |      Screen |    77 |   76 |      7 |    1 |  9.021362 | +0.021369 |  +0.026312 |          5.77% |
| 177    | 1 h, full |       Retry |    83 |   73 |      7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |
| 177    | 1 h, full | Last Chance |    83 |   73 |      7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |
| 177    | 1 h, full |   Fee Cover |    83 |   73 |      7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |
| 177    | 1 h, half |      Screen |    72 |   76 |     50 |    6 | 12.808038 | −0.013242 |  +0.020716 |          6.66% |
| 177    | 1 h, half |       Retry |    79 |   73 |     42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |
| 177    | 1 h, half | Last Chance |    79 |   73 |     43 |    5 | 12.859752 | −0.005467 |  +0.021283 |          6.66% |
| 177    | 1 h, half |   Fee Cover |    79 |   73 |     42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |

Fee Cover matched Retry on all 3,064 standard grant comparisons. The only difference from Last Chance was the July sale at half depth. It saved 0.111105 XOR and one failed sale. The [account audit](attribution.json) found 33 profitable cycles out of 37 at half depth, with five residual positions. Across the overlapping starts here, spendable XOR fell by 0.856598 in aggregate while the marked change was positive. The increase in activity over Screen came from the earlier entry policy.

### One-hour execution at different depths

The [depth comparison](depth.json) includes independent account histories. All rows had 73 idle approvals. Value requires the ordinary and stressed value tests. Fee Cover adds the stricter protection. The increase in mean cash at quarter depth was 0.004018 XOR per scheduled start. Removing the one improved start left zero difference. Mean cash stayed negative there.

| Depth |      Rule | Waits | Fills | Failed | Open |  Fees XOR |  Cash XOR | Worst drawdown |
| ----- | --------: | ----: | ----: | -----: | ---: | --------: | --------: | -------------: |
| 25%   |     Retry |     0 |    95 |     51 |   25 | 15.169165 | −0.103852 |         14.76% |
| 25%   |     Value |     2 |    97 |     47 |   23 | 14.976540 | −0.095816 |         14.76% |
| 25%   | Fee Cover |     1 |    96 |     49 |   24 | 15.072853 | −0.099834 |         14.76% |
| 33%   |     Retry |     0 |    97 |     41 |    8 | 14.443690 | −0.029774 |         14.76% |
| 33%   |     Value |     3 |    97 |     38 |    8 | 14.143106 | −0.028565 |         14.76% |
| 33%   | Fee Cover |     0 |    97 |     41 |    8 | 14.443690 | −0.029774 |         14.76% |
| 50%   |     Retry |     0 |    79 |     42 |    5 | 12.759798 | −0.004840 |          6.66% |
| 50%   |     Value |     2 |    79 |     43 |    5 | 12.859752 | −0.005467 |          6.66% |
| 50%   | Fee Cover |     0 |    79 |     42 |    5 | 12.759798 | −0.004840 |          6.66% |
| 75%   |     Retry |     0 |    79 |      7 |    5 |  9.232610 | −0.009710 |          6.15% |
| 75%   |     Value |     1 |    79 |      7 |    5 |  9.232610 | −0.009710 |          6.15% |
| 75%   | Fee Cover |     0 |    79 |      7 |    5 |  9.232610 | −0.009710 |          6.15% |
| 100%  |     Retry |     0 |    83 |      7 |    1 |  9.671016 | +0.023720 |          5.77% |
| 100%  |     Value |     1 |    83 |      7 |    1 |  9.671016 | +0.023720 |          5.77% |
| 100%  | Fee Cover |     0 |    83 |      7 |    1 |  9.671016 | +0.023720 |          5.77% |

### Changing execution speeds

The [supplementary replay](sweep.json) used the 14 disjoint starts, 91 fixed depths and 50 switching schedules. Cash up and down count changed grant results versus Retry. The same starts recur across schedules.

| Clock       |      Rule | Schedules | Retries | Hours | Waits | Wait hours | Cash up | Cash down | Failure change |
| ----------- | --------: | --------: | ------: | ----: | ----: | ---------: | ------: | --------: | -------------: |
| Fixed delay | Fee Cover |        91 |      84 |     4 |     0 |          0 |       0 |         0 |              0 |
| Fixed delay |     Value |        91 |      84 |     4 |     2 |          2 |       1 |         0 |             -1 |
| Switching   | Fee Cover |        50 |      30 |     5 |     1 |          1 |       1 |         0 |              0 |
| Switching   |     Value |        50 |      30 |     5 |     3 |          1 |       3 |         0 |              0 |

Fee Cover earned an additional 0.030844 XOR in one half-depth simulation with 12-hour changes in speed. Fills, failures and drawdown were unchanged. Value gained 0.024219 XOR and avoided one failure at fixed 41% depth. At 51% it increased drawdown by six basis points with no cash gain. All three switching gains for Value shared one hour.

## Can the remaining idle approvals support a retry?

A sale rule cannot change a start that never submitted a purchase. The [idle audit](idle.json) independently priced every recorded unsigned opening in the delayed idle starts. It used the quoted size, buy floor, original cap, one-hour inclusion, whole-sale impact limit, all fees and the original expiry. It gave each opening a fresh simulation. A start counts once per column whenever any reviewed bid reached that stage.

Ideal timing skips all reversing quotes for free. Backup removes the first executable profitable sale and looks for another after its fee and receipt. The mechanical rule signs the first legal whole sale above all paid costs, pays every miss and recomputes the threshold. Its survival test removes its first successful sale. The last column restricts this test to each start's very first proposal. These use later books only for diagnosis. They omit more restrictive strategy targets, partial sales and unreviewed quotes.

| Starts | Depth | Idle | Reviewed | Buy fills | Ideal profit | Backup | First profitable sale rule | Survived | First bid survived |
| ------ | ----: | ---: | -------: | --------: | -----------: | -----: | -------------------------: | -------: | -----------------: |
| 14     |  Full |    6 |        5 |         4 |            2 |      0 |                          0 |        0 |                  0 |
| 14     |  Half |    6 |        5 |         4 |            1 |      0 |                          1 |        0 |                  0 |
| 177    |  Full |   73 |       72 |        43 |           24 |     10 |                         19 |        0 |                  0 |
| 177    |  Half |   73 |       72 |        43 |           14 |      7 |                         10 |        0 |                  0 |

At each depth the [audit](../../../scripts/bots/smart-feecover-idle.ts) examined 1,186 proposals across 132 bid hours. After an extra failure, **none** of the profitable mechanical exits still closed profitably. With perfect timing, ten starts at full depth could recover across three distinct backup receipt hours. All seven at half depth required the same backup hour, June 27 at 01:00 UTC. On the disjoint calendar, even perfect timing found no backup in the six idle approvals at either depth.

**Next test.** Evaluate the time to a second affordable sale at the first bid, allowing for intervening natural failures. Compare it against the current entry rule on new development hours when available. These panels provide little support for admitting more marginal bids.

## Method and checks

The [protocol](protocol.md) and [22 new input hashes](protocol.sha256) were frozen before scoring. The [paper ledger](../../../scripts/bots/smart-feecover-ledger.ts) tests one profitable full retry per purchase, covering ordinary whole lots and final balances that cannot split again. It requires a settled positive delay estimate, an hourly quote, budget for two attempts, no previous wait and more than six hours left. A skip costs nothing. Buying, sizing, sale protections, staged execution and expiry remain unchanged.

Historical matching uses the preceding 502 hours with complete follow-up ending before purchase. Both choices see the same paths with prompt and one-hour weights based on prior receipts. Each path holds execution speed and fee fixed and models full sales. The ledger can still stage a sale. Historical origins at least a day apart can share long continuations. Only the two pinned development panels ending by December 16 at 06:00 UTC were used. Repeated use of those panels adds selection risk. No parameter was adjusted after scoring. The additional removal and idle diagnostics had no role in selecting the rule.

The [paired bootstrap](feecover/comparison.json) used 10,000 draws per block length within each panel. All four lengths produced zero disjoint cash differences against Screen across the three main schedules. The [chronological comparison](validation.json) selected ruleNone on six of 11 embargoed folds and v22 on five. Sign flips covered 109 policies, ten scenarios and four metrics. The smallest adjusted cash p-values versus v22 were 1, 0.5 and 0.4375 for prompt, delayed full depth and delayed half depth. Whole-panel flips gave 1 throughout.

[Alternating grants](switch.json) gave Fee Cover 210 fills and 18 failures against Screen's 176 and 17 when starting fast. Starting slow gave 117 versus 111 fills and ten failures each. The standard [ten switching clocks](feecover/clocks.json), [337 speed changes](feecover/transitions.json), [91 standard depths and 20 intrahour schedules](feecover/summary.json) matched Screen on the candidate metrics.

Two independent runs produced 41 byte-identical result files. The extra fill-removal diagnostic preserved every field of the original paired replay. A fresh snapshot verified 942 inputs for each arm. The [evidence manifest](evidence.sha256) covers scripts, tests, protocol, results and report. All 74 new tests, 1,840 earlier strategy tests and 79 application tests passed. Changing future books and hidden settlement outcomes left decisions unchanged. Prettier and ESLint passed. Focused TypeScript checking reproduced the 370 existing diagnostics in vendored Substrate code byte for byte.

## Reproduction

Use Bash with Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-calibrate-snapshot.ts) restores the archived practice engine and bot sources in a temporary directory. All runs check the previous policy's source hashes. The checkout's engine is left intact. Each run writes to a fresh directory.

```bash
set -e
a=docs/reports/smart-feecover
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in feecoverScreen feecoverValue feecover
do
  node --import tsx "$t/smart-feecover-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-feecover-comparison.ts" "$out"
for tool in switch depth forks sweep
do
  node --import tsx "$t/smart-feecover-$tool.ts" > "$out/$tool.json"
done
for tool in attribution verdict idle
do
  node --import tsx "$t/smart-feecover-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{feecoverScreen,feecoverValue,feecover}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-feecover-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{lastchance,resubmit,balance,remainder,replacement,retarget,revisit,relapse,calibrate,split,next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,unwind,sizing,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
