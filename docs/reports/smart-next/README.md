# Smart time to the next executable entry or expiry

SORA v2 · XOR/DAI · December 19, 2026 UTC · Offline development replay

**Keep [Screen](../smart-unwind/README.md) as the reference.** Next traded sooner and more often on overlapping starts. The 14 disjoint starts showed no change in any of the three main schedules. Next failed the [promotion criteria](verdict.json). The holdout and its metadata remained untouched. No live orders, deployment or app changes were made.

Under a one-hour delay, three idle approvals became profitable round trips at both sale depths. The average wait to a fill or expiry fell by 10.83 hours. All six changed delayed entries came from three quote hours on May 26–27. At full depth average drawdown rose. At half depth there were eight fewer failed sales, but spendable XOR still declined after fees.

The new forecast improved on [Defer](../smart-defer/README.md). It still assigned too much probability to another order filling, especially in sessions that ultimately remained idle.

## How the model uses time

[Defer](../smart-defer/README.md) treated a stable pair of price quotes as the next opportunity. Yet a prospective purchase can pass the price checks with little evidence that Smart could sell it. The [Next model](../../../scripts/bots/smart-next-model.ts) asks how long the account would wait for a purchase receipt that meets the signed minimum. A signature starts execution. A receipt makes the DAI available.

For each unsigned opening, compare entering now with waiting on the same historical reserve paths. Each path ends before the latest completed close. Origins are a day or more apart and can share history. The model moves both reserve series to the current pool, uses the same order size and fee budget on both branches, and weights immediate and one-hour inclusion from prior visible receipts.

1. **Find the first plausible later order.** At each hour before the final day, check price, the reviewed impact limit and the lot cap. Price the guaranteed DAI against sales at half depth during the preceding 502 hours. Require two profitable sale quotes at least a day apart that both survived an hour to inclusion. The 5% sale impact cap applies at signing. Both sale receipts must predate the projected decision. The latest sale quote must be within a week or the shorter remaining horizon.
2. **Confirm and settle.** A current Screen watch can seed confirmation. Otherwise the forecast starts with no watch. An invalid future proposal resets confirmation. Take the first consecutive qualifying quotes within 50 bp. Lock the bid before seeing the next book. On a fill, [Horizon](../smart-horizon/protocol.md) models the sale, charging each failed attempt and raising the next hurdle. At expiry, open DAI has zero spendable XOR proceeds.
3. **Measure the cost of waiting.** Record the chance of no signature, a failed first purchase and a fill. The time estimate averages hours to the filled receipt, charging the full remaining horizon to both missed and unsigned paths. A missed order also costs its network fee. Report conditional time separately for the paths that sign or fill.
4. **Act only with evidence at both depths.** [NextEntry](../../../scripts/bots/smart-next-rule.ts) can add a bid only if expected time to fill or expiry falls. More than half of the weighted outcomes must be profitable and more than half of the stressed buys must fill. NextRisk can drop an admission only if waiting has majority fill probability at least as high as entering now and improves failures or unsold risk. Both retain Defer’s other checks, including positive cash after discarding the best gain and a positive advantage after discarding the largest paired gain. Next combines both and is the only candidate eligible for promotion.

This is an approximation of the next signature. The actual [replay](../../../scripts/bots/smart-next-ledger.ts) runs fresh Screen checks, including signal, sizing, fee, retry and settlement rules. Waiting creates no commitment. The model uses only the first attempted purchase on each branch. The evaluation separately follows any later buy after a failed attempt. The [protocol](protocol.md) and [input hashes](protocol.sha256) were fixed before scoring. Repeated development use of these two panels through December 16, 2026 at 06:00 UTC limits generalization.

## Account results

Each approval starts with 10 XOR for 336 hours, a 2 XOR network fee budget and 87.2% capital protection. Each paid attempt costs 0.100020612589707326 XOR. All three main schedules apply a 50 bp haircut. Half depth applies to sales.

Ten of the 14 disjoint starts were approved. The 177 overlapping daily starts include those disjoint starts and had 117 approvals. Mean cash is the change in spendable XOR after pool and network fees per scheduled start, including refusals at zero. Mean marked change also values remaining DAI at conservative liquidation prices. A fill is one buy or sale. A round closes when the lot has been sold. The five rules are Screen, Defer, NextEntry, NextRisk and Next. An idle approval submitted nothing. A fee-only approval paid for an attempt without a fill.

### 14 disjoint starts

| Execution       | Rule     | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | -------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | All five |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | All five |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, half depth | All five |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule   | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------ | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Defer  |   360 |    180 |   36 |        0 |           0 |            0 |    0 |     +0.200523 |  +0.200523 |          4.75% |
| Immediate       | Next   |   366 |    183 |   35 |        0 |           0 |            0 |    0 |     +0.204109 |  +0.204109 |          4.75% |
| 1 h, full depth | Screen |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Defer  |    81 |     40 |   74 |        2 |           2 |            5 |    1 |     +0.022321 |  +0.027264 |          5.77% |
| 1 h, full depth | Next   |    83 |     41 |   73 |        2 |           2 |            5 |    1 |     +0.023720 |  +0.028663 |          5.77% |
| 1 h, half depth | Screen |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Defer  |    77 |     36 |   74 |        2 |           2 |           40 |    5 |     −0.006069 |  +0.020681 |          6.66% |
| 1 h, half depth | Next   |    79 |     37 |   73 |        2 |           2 |           40 |    5 |     −0.004840 |  +0.021910 |          6.66% |

The [entry-only rule](nextEntry/grants.csv) produced the same account results as Next. The [deferral-only rule](nextRisk/grants.csv) matched Screen. The [attribution](attribution.json) and [settled positions](outcomes.json) separate completed rounds, fees, cash and remaining inventory. Worst drawdown held steady. Mean drawdown rose from 130.0 to 141.3 bp for immediate inclusion and from 63.2 to 67.6 bp for delayed full depth. It fell from 109.1 to 108.6 bp for delayed half depth.

## When the money became available

Each [first-lot timeline](retries.json) starts at approval. A buy counts when the receipt arrives. An approval without a filled buy contributes all 336 hours. Both delayed depths have the same opening times. The two failed buys in each schedule never recovered.

| Across 117 overlapping approvals           |  Screen |   Defer |    Next |
| ------------------------------------------ | ------: | ------: | ------: |
| Filled within 24 hours                     |       7 |       9 |       9 |
| Filled within a week                       |      29 |      34 |      35 |
| Filled before expiry                       |      39 |      41 |      42 |
| Mean hours to fill or expiry               |  258.75 |  250.13 |  247.92 |
| Mean hours among fills                     |  104.26 |   90.95 |   90.64 |
| Profitable first rounds, full / half depth | 38 / 29 | 40 / 32 | 41 / 33 |

Relative to Screen, three approvals bought 178, 178 and 169 hours earlier. Another three moved from idle to a filled buy at hours 112, 88 and 66. All six completed profitably. At half depth two would have earned more by waiting. Compared with Defer, Next had one additional filled approval and the same number of failed sales.

### Concentration of the cash gains

The [hourly breakdown](impact.json) attributes each changed session to the first differing order. Cash differences in XOR are sums across overlapping simulations. They cannot be earned together using the same capital.

| First changed quote, UTC | Newly active | Earlier buys | Full depth | Half depth | Half-depth failures avoided |
| ------------------------ | -----------: | -----------: | ---------: | ---------: | --------------------------: |
| May 26, 16:00            |            2 |            2 |  +0.359407 |  +1.725106 |                           6 |
| May 26, 18:00            |            1 |            0 |  +0.055088 |  +0.034252 |                           0 |
| May 27, 01:00            |            0 |            1 |  +0.001637 |  −0.272062 |                           2 |
| Total                    |            3 |            3 |  +0.416132 |  +1.487296 |                           8 |

The three newly active sessions contributed +0.297719 XOR at full depth and +0.228971 at half depth. Excluding the strongest quote hour leaves +0.056725 and **−0.237810** respectively. Excluding all May 26 changes leaves +0.001637 and −0.272062. These checks remove contributions while holding later histories fixed. With immediate inclusion the total difference was +4.179894 across 11 changed starts, including +2.797779 from six newly active starts.

### Failed sales and inventory

At half depth, first sale failures fell from 23 of 37 attempts to 20 of 40. Retry failures fell from 25 of 44 to 20 of 37. This saved **0.800165 XOR** in failed-sale fees. All fees combined fell by just 0.048240 XOR as the strategy also traded more. Thirteen positions recovered a combined +2.326047 XOR after a sale failure. On two others, failed-sale charges turned a small combined gain into −0.344913 XOR. At full depth both rules had five missed sales and four successful retries.

| Half-depth cash across starts, XOR |    Screen |      Next | Difference |
| ---------------------------------- | --------: | --------: | ---------: |
| Closed positions after fees        | +6.441342 | +6.278535 |  −0.162807 |
| Debit in open positions            | −8.585194 | −6.935091 |  +1.650103 |
| Failed buys without a position     | −0.200041 | −0.200041 |          0 |
| Spendable cash change              | −2.343894 | −0.856598 |  +1.487296 |

One fewer position stayed open. That released more XOR than the total cash improvement, while completed trades earned less. Valuing the remaining DAI at the conservative mark reduces the difference to +0.211429 XOR.

## Did waiting lead to another executable entry?

The [forecast audit](forecast.json) starts the clock at each proposal. For every original Screen decision up to and including its first bid, skip that opportunity once and follow Screen until a purchase fills or the approval expires. The [continuation replay](../../../scripts/bots/smart-next-continuation.ts) checks the original trace and follows the skipped order even after a paid miss. [Earlier cash outcomes](../smart-defer/forecast.json) are hash checked. The [scoring script](../../../scripts/bots/smart-next-forecast.ts) reconstructs each forecast from information available at the decision. The 2,680 decisions with matching inputs across the two depths reproduced the recorded Next forecasts exactly.

One of the 117 approvals never proposed an opening. The other 116 generated 1,436 proposals across 183 quote hours per depth. The timing outcomes matched between depths, so each proposal counts once. After skipping, 1,284 proposals expired unsigned, 20 led to a failed buy with no later recovery, and 132 led to a filled buy. These alternatives share future prices and cannot be treated as independent observations.

### Forecast error

The daily and disjoint rows average within each quote hour first, then give each hour equal weight. The last row gives each approval with a proposal one vote at its first decision. Mean absolute error measures hours to fill or expiry. The Brier score averages the squared difference between the forecast probability and the observed fill indicator. Lower is better for both. Expiry always predicts zero fills and waits the entire remaining horizon.

| Sample                        | Actual fill | Actual mean hours | Defer error, h | Next error, h | History error, h | Expiry error, h |
| ----------------------------- | ----------: | ----------------: | -------------: | ------------: | ---------------: | --------------: |
| Disjoint, 98 hours            |       8.16% |            140.40 |         118.76 |         73.50 |            26.08 |           15.11 |
| Daily, 183 hours              |      13.92% |            194.53 |         155.71 |         89.38 |            49.22 |           25.94 |
| First proposal, 116 approvals |      31.03% |            198.32 |         160.48 |        114.55 |            98.35 |           67.57 |

| Sample         | Defer Brier | Next Brier | History Brier | Expiry Brier |
| -------------- | ----------: | ---------: | ------------: | -----------: |
| Disjoint       |     0.68665 |    0.32402 |       0.09091 |      0.08163 |
| Daily          |     0.60145 |    0.33009 |       0.19813 |      0.13916 |
| First proposal |     0.46756 |    0.33658 |       0.36891 |      0.31034 |

[History](history.json) is an exploratory benchmark added after seeing the Next errors. It uses [completed Screen approvals](../../../scripts/bots/smart-next-history.ts) in the same panel, calendar phase and delay schedule that ended at least a day before the current start and were still unsigned at the same elapsed hour. It had evidence for 903 proposals and fell back to expiry for 533. Neither benchmark influenced a trade or parameter. Predicting expiry minimizes error among these four forecasts in every sample, but gives no indication of which profitable opportunities to take.

### Where the forecast missed

Across daily quote hours, Defer predicted a 78.43% chance of a later fill, Next 47.32% and History 14.66%. Next assigned its highest probabilities to a group where very few orders filled. Weights below are equal per quote hour within each band.

| Next fill estimate | Proposals | Predicted | Observed |
| ------------------ | --------: | --------: | -------: |
| Below 25%          |       590 |     7.94% |    9.20% |
| 25% to below 50%   |       205 |    35.90% |   10.95% |
| 50% to below 75%   |       234 |    60.58% |   27.49% |
| At least 75%       |       407 |    84.28% |    6.25% |

Even with the realized reserve path supplied **only for diagnosis**, the simplified order checks falsely confirmed another bid for 564 of 1,283 proposals from 75 idle approvals, down from 1,217 with Defer. They identified the exact signing hour for only 21 of 152 later bids, down from 27.

- On 112 rejected proposals before an eventual Screen bid, median predicted time to signature rose from 4.33 to 41.50 hours. Actual median time was 164.50 hours. For the 105 filled cases with conditional estimates from both models, the predicted median time to receipt rose from 5.50 to 42.50 hours. The actual median was 169 hours.
- On the 41 proposals Screen accepted, skipping produced another signature in 40 cases. The median wait was one hour. The forecast moved further away, from 6.64 to 8.58 hours. Seventeen of those later orders failed.

### Is entering now better than waiting?

Next would add 23 bids across seven approvals and 12 distinct quote hours on the original Screen histories. All 23 immediate decisions closed profitably under both delayed sale depths. At full depth 19 earned more than waiting. At half depth only nine did. Giving each hour equal weight, the predicted advantage of acting now was +0.178950 XOR at full depth and +0.137680 at half depth. The observed differences were **+0.001443 and −0.044445 XOR**. No bid was vetoed. The account replay took six of these earlier opportunities. Once a purchase fills, later decisions and receipt history can change.

The evidence favors testing two separate questions in future development work. How often does Screen sign another bid after a rejection or a skipped admission? Conditional on signing, how often does the bid survive the delay? This run made no changes after scoring.

## Delay and robustness checks

The [separate buy and sale clocks](legs.json) hold each first signed bid and its earlier history fixed, then replay the first lot with immediate or one-hour inclusion on each leg. Values sum spendable XOR changes across the overlapping starts. The changed clocks cannot change which bid is signed. Subsequent lots are excluded.

| Sale depth | Rule   | First bids | Neither delayed | Sale only |  Buy only | Both delayed |
| ---------- | ------ | ---------: | --------------: | --------: | --------: | -----------: |
| Full       | Screen |         41 |       +5.662393 | +0.674279 | +4.880111 |    +3.782298 |
| Full       | Next   |         44 |       +5.762104 | +1.922103 | +5.324245 |    +4.198430 |
| Half       | Screen |         41 |       +2.481600 | −0.509184 | +2.341187 |    −2.343894 |
| Half       | Next   |         44 |       +2.525494 | +0.676629 | +2.712511 |    −0.856598 |

At half depth for Next, adding sale delay to delayed buys took the sum from +2.712511 to −0.856598 XOR. The six new or earlier orders themselves contributed +0.466061 XOR with both delays, with no failed buys or sales. Sale timing on the other positions remains a risk.

The [alternating schedules](switch.json) changed no primary outcomes. On overlapping starts, alternating from immediate inclusion increased fills from 176 to 210 and failures from 17 to 18. Idle approvals fell from 60 to 56. Mean cash rose from +0.064498 to +0.083835 XOR while mean drawdown increased from 82.3 to 88.0 bp. Alternating from slow inclusion raised fills from 111 to 117 and left failures at ten. Idle approvals fell from 70 to 67. Mean cash rose from +0.041193 to +0.043544 XOR while mean drawdown increased from 72.8 to 77.2 bp.

Across all ten stresses, 85 of 3,064 [paired accounts](next/grants.csv) differed from Screen, spanning 19 starts. Next matched Screen in the [91 depth and 20 intrahour checks](next/summary.json), [ten speed schedules](next/clocks.json) and [337 acceleration times](next/transitions.json). The latest complete start on December 2 at 07:00 UTC matched Screen on all three main schedules.

### Limits of the projected orders

The forecast treats a purchase above the lot cap as a fee-only miss. An actual excess credit could leave DAI in the account. It also omits the separate 2.5% impact limit for enlarged openings. The [audit](forecast.json) checked 12,854 projected one-hour paths per depth, including 8,027 projected later bids. No projected receipt exceeded the cap and no such impact violation occurred. Fractional-hour stresses approximate execution in hourly steps in the forecast. A transition can span 75 to 105 minutes and a projected sale can settle beyond the last hourly book. The account ledger uses the actual scheduled clocks. The main schedules use whole hours throughout.

### Selection and verification

The [chronological evaluation](validation.json) separates 336 hours of outcomes from 502 hours of lookback with at least a day of embargo. Its 11 folds selected ruleNone six times and v22 five times. The [paired comparison](next/comparison.json) took 10,000 draws within panels for each block length from one to four starts. All disjoint 95% intervals for the difference in mean cash return versus Screen were [0, 0] because the paired outcomes were identical. This tells us little about unseen conditions.

Shared sign flips covered 76 policies, ten stresses and four metrics, or 3,040 comparisons. Against v22, the smallest family-adjusted cash p-values over those block lengths were 1 for immediate inclusion, 0.50 for delayed full depth and 0.4375 for delayed half depth. Flipping whole panels gave 1 for all three. The [decision](verdict.json) failed the required activity and drawdown improvements against Screen, Wait and Recheck. The cash, inventory and failure checks also gave no basis for promotion. These tests reuse development history, cover only recorded trials and assume sign symmetry within blocks.

The two isolated replays produced 43 byte-identical output files. The study verified 716 pinned inputs. The [evidence manifest](evidence.sha256) covers the report, outputs, study source, patches, fixtures and tests. All 65 new cases, 1,235 previous study cases and 79 application cases passed. ESLint and Prettier passed for the new TypeScript. The focused TypeScript check still reports 370 existing errors in the vendored Substrate code, with output byte-identical to the baseline.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-next
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in nextEntry nextRisk next
do
  node --import tsx "$t/smart-next-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-next-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-next-comparison.ts" "$out"
for tool in attribution verdict impact outcomes forecast history legs retries
do
  node --import tsx "$t/smart-next-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{nextEntry,nextRisk,next}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-next-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
