# Can Smart predict whether an exit quote will survive?

SORA v2 · XOR/DAI · December 19, 2026 · Development replay

**Keep Screen unchanged.** The combined rule estimated at least a 55% chance of success on every eligible sale under steady one-hour delays. It deferred none of them. At half depth just 29 of 73 eligible sales actually cleared their signed minimum. The cost-only rule did defer sales, but it increased paid failures and reduced spendable XOR on the overlapping calendar at both depths. Neither approach increased completed trades or reduced idle starts.

The [combined rule](../../../scripts/bots/smart-survival-rule.ts) can defer an already approved, profitable sale for a fresh hourly quote. It requires a majority of modeled attempts to fail and a positive estimated saving after removing the most favorable historical path. Rate only tests the majority condition. Cost only tests whether the expected saving is positive before that removal. No parameters were refitted and no alternative was promoted.

## What happened to the accounts

The [paired accounts](attribution.json) each start with 10 XOR for 336 hours. The fee reserve is 2 XOR, the protected capital fraction is 87.2% and the signed haircut is 50 basis points. Cash is the mean change in spendable XOR per scheduled start after pool charges and network fees. The mark adds a conservative liquidation value for any remaining DAI. Refusals count as zero. Fills count both directions. Closed counts completed rounds including losses. Idle means an approved account submitted no order. Open means it finished with DAI.

Ten of the 14 disjoint starts were approved. They are the primary comparison. The 177 daily starts include those 14 and share many hours of market activity. Of these, 117 were approved. The first purchase had identical terms and timing across the three treatments and Screen on these paths. A sale decision cannot activate a session that never acquired DAI.

### 14 disjoint starts

| Execution       | Rule      | Fills | Closed | Idle | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | --------- | ----: | -----: | ---: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen    |    28 |     14 |    3 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Cost only |    28 |     14 |    3 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Survival  |    28 |     14 |    3 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | Screen    |     8 |      4 |    6 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Cost only |     7 |      3 |    6 |           0 |            3 |    1 |     −0.037774 |  +0.034864 |          5.93% |
| 1 h, full depth | Survival  |     8 |      4 |    6 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, half depth | Screen    |     8 |      4 |    6 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Cost only |     8 |      4 |    6 |           0 |            3 |    0 |     +0.047168 |  +0.047168 |          5.97% |
| 1 h, half depth | Survival  |     8 |      4 |    6 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule      | Fills | Closed | Idle | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | --------- | ----: | -----: | ---: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen    |   322 |    161 |   41 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Cost only |   322 |    161 |   41 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Survival  |   322 |    161 |   41 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| 1 h, full depth | Screen    |    77 |     38 |   76 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Cost only |    73 |     34 |   76 |           2 |           29 |    5 |     +0.001491 |  +0.027918 |          7.13% |
| 1 h, full depth | Survival  |    77 |     38 |   76 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, half depth | Screen    |    72 |     33 |   76 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Cost only |    72 |     33 |   76 |           2 |           51 |    6 |     −0.014090 |  +0.019868 |          6.21% |
| 1 h, half depth | Survival  |    72 |     33 |   76 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |

The [rate-only](survivalRate/scorecard.json) and [combined](survival/scorecard.json) rules matched Screen on all 3,064 scored rows. The [cost-only](survivalCost/scorecard.json) rule changed outcomes in 46 rows across 29 start dates. The [v22 control](survival/comparison.json) was more active, with 82 fills and 130 failures at full depth and 79 fills and 131 failures at half depth on the delayed daily calendar. Mean spendable changes were −0.153507 and −0.182676 XOR. At immediate execution v22 earned +0.254726 XOR on average from 456 fills. The delayed advantage over v22 already existed in Screen.

## Why waiting sometimes cost more

The [matched sale histories](impact.json) track the first sale where the cost-only rule diverged from Screen. They follow each resulting account through expiry, including new purchases, later failures and unsold inventory.

- **Full depth.** All 16 first deferrals would have filled. The next attempt succeeded in three starts, failed in twelve and never occurred in one. The time to resubmission ranged from one to 106 hours. Four fewer rounds closed. Across the 177 separate accounts, closed gains rose from 5.207380 to 7.470398 XOR, while open debits increased from 1.225041 to 7.006362 XOR. Net spendable XOR fell by 3.518302. The conservative mark rose by 0.284169. Open DAI explains why those two measures moved in opposite directions.
- **Half depth.** All 13 first deferrals would have failed. Twelve replacement attempts also failed after waits of 8 to 92 hours. One account made no further attempt. Counting subsequent decisions, the rule skipped 24 stale sales and 18 sales that would have filled. Failures on actual sales rose from 48 to 51. Losing rounds rose from four to seven, and total exposure after a paid sale failure increased from 3,063 to 3,166 account-hours. Worst drawdown improved by 0.45 percentage points.
- **Disjoint evidence.** At half depth, the cost-only rule avoided one fee and improved mean spendable XOR by 0.001665. At full depth it lost one completed round, left DAI outstanding, and turned a positive mean into a negative one. This sign change makes a liquidity-specific trading rule difficult to justify from these data.

A skipped attempt saves a fee only if later attempts do not consume it. In the actual daily replay, paid sale fees increased by 2.400495 XOR at full depth and 0.300062 XOR at half depth. Removing any one of the first changed sale hours still left the cost-only rule behind Screen on daily cash at both depths.

## How accurate were the forecasts?

The [forecast audit](forecast.json) reconstructs each eligible Screen sale using the books and finalized receipts available at signing. It then checks the order against the actual inclusion book one hour later. Screen's eligible opportunities are the common benchmark, including any orders a new rule might skip. At half depth four of Screen's 48 failed sales were outside the eligible set. The remaining 44 failures arose in only six distinct hours. Four of those hours accounted for 42 of the failures.

A lower Brier score indicates a more accurate probability forecast. An even 50% forecast scores 0.250. Unmatched uses all 476 earlier paths with the same lot and clock. The last column tests the matched model with the delay fixed at one hour for diagnosis. Per-hour rows give equal weight to each distinct quote hour, averaging within it first.

| Depth | Weighting | Samples | Predicted | Observed | Brier | Unmatched Brier | 1 h only Brier |
| ----- | --------- | ------: | --------: | -------: | ----: | --------------: | -------------: |
| Full  | Per order |      43 |     72.4% |    88.4% | 0.150 |           0.113 |          0.155 |
| Full  | Per hour  |      11 |     71.1% |    72.7% | 0.212 |           0.228 |          0.209 |
| Half  | Per order |      73 |     68.9% |    39.7% | 0.344 |           0.426 |          0.327 |
| Half  | Per hour  |      12 |     69.4% |    50.0% | 0.307 |           0.369 |          0.289 |

At half depth, imposing the full hour still predicted 65.8% survival per order against 39.7% observed. The lag estimate explains only part of the overestimate. The selected historical price and liquidity paths also missed reversals. At full depth, matching helped when each hour had equal weight but hurt when repeated orders received separate weight.

## What one skipped sale could change

In [116 separate replays](forks.json), each eligible sale was skipped in isolation. Every earlier order and receipt had to match Screen, then the account resumed Screen through its original expiry. These experiments use the actual outcome to group results after replay. They cannot be combined into a trading strategy or summed as independent gains.

The last column requires strictly more spendable cash and fewer failures with no deterioration in marks, drawdown, open inventory, completed rounds or exposure after failed sales. Counts refer to replays in which the measure changed.

| Depth | Screen sale | Replays | Quote hours | Fewer failures | More cash | Less cash | Worse drawdown | Fewer rounds | More rounds | Joint gains |
| ----- | ----------- | ------: | ----------: | -------------: | --------: | --------: | -------------: | -----------: | ----------: | ----------: |
| Full  | Stale       |       5 |           3 |              4 |         4 |         0 |              0 |            0 |           1 |           4 |
| Full  | Filled      |      38 |           8 |              0 |        14 |        19 |             33 |            6 |           0 |           0 |
| Half  | Stale       |      44 |           6 |             23 |         8 |        15 |             10 |            0 |           3 |           8 |
| Half  | Filled      |      29 |           6 |              0 |         9 |        14 |              8 |            0 |           0 |           0 |

The four full-depth joint gains came from two hours. The eight half-depth joint gains came from three. On the disjoint calendar, skipping the June 3 sale at 10:00 UTC at half depth avoided two failures but cost 0.286503 XOR by expiry. Skipping the July 23 sale at 20:00 UTC instead avoided one failure and increased cash by 0.023316 XOR. The next submission took 47 hours. A one-hour wait does not ensure another eligible quote an hour later.

## Execution changes and decision

The combined rule matched Screen on all [91 disjoint depth settings and 20 intrahour schedules](survival/summary.json), [alternating grants](switch.json), [ten varying clocks](survival/clocks.json) and [337 possible hourly accelerations](survival/transitions.json). The cost-only rule missed two eligible exits right as settlement accelerated. The latest complete start, December 2 at 07:00 UTC, earned +0.763862 XOR immediately, +0.466554 with one hour of delay and +0.442161 with that delay at half depth for both Screen and Survival.

The [full verdict](verdict.json) failed against Wait, Recheck and Screen. The separate risk diagnostic failed because no disjoint delayed comparison improved cash or reduced paid sale failures. The combined rule took no new action. The cost-only results show why that missing evidence matters. Improving the model requires estimating what happens after an unsuccessful sale and how long the next profitable window takes to arrive. Lowering the cutoff on the same few hours would risk fitting those episodes.

The [chronological comparison](validation.json) used 11 folds, 502 hours of earlier history and at least a day of separation. It selected the earlier ruleNone policy six times and v22 five times. Shared sign flips covered 46 policies, ten scenarios and four metrics. For one-start blocks the family-adjusted cash p-values against v22 were 0.707 at full depth and 0.571 at half depth. The [paired bootstrap](survival/comparison.json) used 10,000 draws within panels for each block length from one through four. Every disjoint cash difference against Screen was zero. The delayed intervals against Wait included zero. All estimates come from reused development data.

## Verification

Two independent runs reproduced all 40 output files byte for byte. Each policy matched 3,064 v22 controls and recorded 441 traces. The receipt audit tied fees, holdings and spendable cash to actual orders. Tests truncated later books and changed the hidden result at each sale to check that neither altered the decision prefix. Single-sale replays verified the original grant and all orders and receipts before each skipped signature.

All 51 new tests, 646 earlier Smart research tests and 79 app execution and receipt tests passed locally. ESLint and Prettier passed for the new code. The focused TypeScript check including the patched engine reproduced the same 370 pre-existing Substrate diagnostics as the baseline, byte for byte. The [evidence manifest](evidence.sha256) covers this report, scripts, tests and data.

## Method and scope

The [protocol](protocol.md) and [19 new hashes](protocol.sha256) were fixed before scoring. The replay verifies 516 inputs. Only the two pinned development panels ending by December 16, 2026 at 06:00 UTC were used. The holdout and its metadata stayed untouched. The research runs in a private copy of the previous engine. The production app, wallet, approvals and trading behavior are unchanged.

The [rule](../../../scripts/bots/smart-survival-rule.ts) intervenes after Screen has accepted a whole sale. The last settled order must have been delayed, the signed minimum must exceed the purchase cost plus paid fees and the new fee, and at least two fees and more than six hours must remain. Protected, stressed and staged exits stay in force. A wait carries the DAI position forward and incurs no fee. Every later signature must pass a fresh review. The next close cannot be deferred a second consecutive time. The policy may still wait later if intermediate quotes fail the original checks.

The model reprices the actual DAI amount on 502 earlier books scaled to current liquidity. It compares changes in executable XOR over one hour and one day. It chooses the 22 closest examples from 476 earlier two-hour windows, with no shared price points in the selected three-book paths. The earlier daily features can overlap. All examples end before the current close. Twenty-two is the square root of the available example count rounded up. No neighbor count was selected from replay profits.

For each path, the model applies the observed reserve ratios to the present pool, then recomputes the pool fee and signed 50 bp haircut using integer arithmetic. A delayed receipt must meet the exact signed minimum. The lag forecast uses only earlier settled orders in this account. Its fraction of one hour determines how much weight goes to one-hour settlement. The remaining weight goes to immediate settlement.

The cost comparison subtracts profit forgone when a fresh sale fails or disappears. It charges failed fees and ignores speculative price appreciation from waiting. An unsold lot earns zero in this short comparison. That convention can understate the cost of having cash tied up. The separate 336-hour replay counts the outstanding purchase debit, resale proceeds, retries, network fees, inventory and drawdown. The model never receives the simulated future settlement time or price.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-survival
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in survivalRate survivalCost survival
do
  node --import tsx "$t/smart-survival-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-survival-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-survival-comparison.ts" "$out"
for tool in attribution verdict forecast impact
do
  node --import tsx "$t/smart-survival-$tool.ts" "$out" > "$out/$tool.json"
done
node --import tsx "$t/smart-survival-forks.ts" > "$out/forks.json"
for file in "$out"/*.json "$out"/{survivalRate,survivalCost,survival}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-survival-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{qualified,sizing,unwind,recheck,continuation,opportunity,speed,tempo,latency,wait,bid,confirm,margin,arrival,retry}-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{regime,expiry}-*.spec.ts
cd -
```
