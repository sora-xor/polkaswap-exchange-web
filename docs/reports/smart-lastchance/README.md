# Smart Last Chance for delayed sale retries

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

**Keep the existing retry behavior.** In the five-depth replay the model kept both last profitable sales, but they shared one market hour. It also delayed a profitable July sale and lost 0.111105 XOR relative to immediate execution. Across the 14 disjoint starts, the new rule matched the existing strategy on all three main schedules. It did not increase activity or reduce idle approvals, failures or worst drawdown. The [promotion tests](verdict.json) failed. The holdout was untouched. No application or live trading behavior changed.

## When an exit was the last one

The [paired replay](forks.json) followed each eligible purchase through expiry. It tested three choices on the same history. One signed now. One skipped the current signature and returned to normal trading the next hour. The third kept the position open without paying further fees to check every subsequent approved quote. An opportunity counted only if the full signed amount could settle profitably one hour later, before expiry. Prices include pool fees, a 50 bp haircut and depletion from earlier partial fills.

A **last exit** required an immediate profitable fill and no later profitable full-size offer that would settle. A **lost profit** meant that the immediate fill was profitable but skipping once led to an open or unprofitable position. A later offer can exist and still be lost to intervening fees, a stricter target or time spent waiting for a pending receipt. A **rescue** meant that the normal retry path ended without a profitable closure and the one-skip path closed profitably.

### One September hour accounted for both last exits

Three overlapping starts reached the same September 14, 13:00 UTC whole-lot retry at full depth. All earned 0.007026 XOR if signed. The remaining time changed the future targets. The new rule signed all three, as did [Replacement](../smart-replacement/README.md). It assigned modest probabilities to the two last exits. Keeping them does not establish good calibration.

| Hours left | Forecast last exit | Later profitable offers | Retry XOR |  Wait XOR | After waiting |
| ---------- | -----------------: | ----------------------: | --------: | --------: | ------------: |
| 84         |              0.00% |                       1 | +0.007026 | +0.007026 |        Profit |
| 108        |             10.00% |                       0 | +0.007026 | −0.278195 |          Loss |
| 132        |             11.11% |                       0 | +0.007026 | −1.371291 |          Open |

### The last affordable sale can precede the last profitable quote

At 50% depth on July 31 at 15:00 UTC, signing now earned **0.018435 XOR**. The model assigned a 2.74% probability to losing a profitable immediate fill by waiting. It skipped. The next sale missed, cost 0.100020612589707326 XOR and raised the next minimum. The purchase finally closed 125 hours after the original decision for **−0.092671 XOR**.

The observer found 22 profitable later signatures without another paid failure. Their best after-fee gain was 0.099943480084311768 XOR. **Even that best offer fell 0.000077132505395558 XOR short of covering one more failed attempt.** The order was economically vulnerable despite 130 hours remaining. This single mistake explains the difference from Replacement in the main schedules.

The [post-score fee check](../../../scripts/bots/smart-lastchance-forks.ts) holds observer offers fixed and subtracts one extra network fee, then separately excludes the time blocked by a replacement receipt. It measures room for error. The full ledger also updates the signing hurdle and available budget. No rule was fitted to this finding.

## How much evidence supports waiting

The table shows what would have happened if every eligible retry had been skipped once. Failures and cash are changes relative to signing now on the affected purchases. These are sums within each depth across overlapping starts. A cash gain can include recovered principal. The same market move appears in several rows.

| Depth | Retries | Hours | Filled now | Last exits | Lost | Rescued | Failure change | Cash change XOR |
| ----- | ------: | ----: | ---------: | ---------: | ---: | ------: | -------------: | --------------: |
| 25%   |       8 |     1 |          0 |          0 |    0 |       8 |            -16 |       +5.671617 |
| 33%   |       8 |     1 |          0 |          0 |    0 |       0 |             -8 |       +0.569053 |
| 50%   |      19 |     3 |          1 |          0 |    1 |       5 |            -12 |       +3.713910 |
| 75%   |       1 |     1 |          1 |          0 |    0 |       0 |              0 |       +0.000000 |
| 100%  |       4 |     2 |          4 |          2 |    2 |       0 |              0 |       −1.663538 |

The 40 decisions came from six market hours. The 16 final balances at 25% and 33% depth all shared June 8 at 16:00 UTC. The other 24 were whole positions. Of six immediate profitable fills, only two were the last executable profitable offers. The third loss from waiting was the July fee case. On the disjoint calendar alone there were five comparisons across four hours. One skip rescued a trade and one lost a profitable sale. The sum of the five cash differences was −0.572732 XOR across simulated depths.

The simpler Value rule selected ten waits in four hours. Its combined lot cash advantage of 2.218224 XOR disappeared on removing June 8 at 16:00 UTC, leaving −0.111105 XOR. Last Chance selected three waits in two hours. Two were neutral and one was harmful. The [omissions](forks.json) keep all starts and depths from each decision hour together. These comparisons reuse the combined policy's history. The independently replayed accounts below measure each policy on its own history.

### Forecast errors

Percentages give each distinct decision hour equal weight. The last-exit and lost-profit probabilities include the chance of the current signature failing. The [recorded scores](forks.json) include conditional probabilities among immediate fills, per-order results and Brier scores.

| Group          | Orders | Hours | Fill forecast | Actual | Last exit forecast | Actual | Loss of profit forecast | Actual |
| -------------- | -----: | ----: | ------------: | -----: | -----------------: | -----: | ----------------------: | -----: |
| Whole          |     24 |     5 |        60.62% | 60.00% |              3.79% | 13.33% |                   4.97% | 33.33% |
| Balance        |     16 |     1 |        76.31% |  0.00% |              0.00% |  0.00% |                   0.62% |  0.00% |
| All            |     40 |     6 |        63.23% | 50.00% |              3.16% | 11.11% |                   4.25% | 27.77% |
| Forced balance |     28 |     4 |        68.22% | 75.00% |              0.00% |  0.00% |                   0.15% | 50.00% |

In the separate stress replay the first settled attempt after a partial fill was forced to miss once, including naturally missed orders. There were 28 eligible balances across four hours. No immediate fill was the final profitable offer, yet skipping lost ten profitable closures and rescued eight. It reduced additional failures by twelve and left 0.678897 less spendable XOR across those repeated comparisons. The stress overlaps the ordinary sample.

For the two stressed June 8 13:00 UTC balances, neither later profitable quote covered an extra failed fee. In eight December 2 cases, one of four later profitable quotes still had room for that fee before applying the updated hurdle. All eight balances expired unsold after the skip. Price headroom alone cannot certify a later sale.

## Activity, fees and drawdown

Each approval starts with 10 XOR for 336 hours, a 2 XOR network budget and 87.2% protection. Each settled attempt costs 0.100020612589707326 XOR plus applicable pool fees. Fills are settled buys and sales. Idle counts approved starts without a submission. Open counts positions at expiry. Fees are totals. Cash is mean spendable XOR change per scheduled start, with refusals at zero. Marked value also includes conservative residual DAI value.

The main calendar has 14 disjoint starts and ten approvals. The diagnostic daily calendar has 177 overlapping starts with 117 approvals, including the disjoint starts. These are separate allocations. They cannot be compounded into a portfolio return. Retry uses Replacement with the same [Next entries](../smart-next/README.md) as Last Chance. Screen is the earlier reference.

| Starts |  Schedule |        Rule | Fills | Idle | Failed | Open |  Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| ------ | --------: | ----------: | ----: | ---: | -----: | ---: | --------: | --------: | ---------: | -------------: |
| 14     |    Prompt |         All |    28 |    3 |      0 |    0 |  3.036069 | +0.216117 |  +0.216117 |          4.21% |
| 14     | 1 h, full |         All |     8 |    6 |      1 |    0 |  0.965459 | +0.039878 |  +0.039878 |          3.45% |
| 14     | 1 h, half |         All |     8 |    6 |      4 |    0 |  1.267819 | +0.045502 |  +0.045502 |          6.66% |
| 177    |    Prompt |      Screen |   322 |   41 |      0 |    0 | 34.881180 | +0.180493 |  +0.180493 |          4.75% |
| 177    |    Prompt |       Retry |   366 |   35 |      0 |    0 | 39.652751 | +0.204109 |  +0.204109 |          4.75% |
| 177    |    Prompt | Last Chance |   366 |   35 |      0 |    0 | 39.652751 | +0.204109 |  +0.204109 |          4.75% |
| 177    | 1 h, full |      Screen |    77 |   76 |      7 |    1 |  9.021362 | +0.021369 |  +0.026312 |          5.77% |
| 177    | 1 h, full |       Retry |    83 |   73 |      7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |
| 177    | 1 h, full | Last Chance |    83 |   73 |      7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |
| 177    | 1 h, half |      Screen |    72 |   76 |     50 |    6 | 12.808038 | −0.013242 |  +0.020716 |          6.66% |
| 177    | 1 h, half |       Retry |    79 |   73 |     42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |
| 177    | 1 h, half | Last Chance |    79 |   73 |     43 |    5 | 12.859752 | −0.005467 |  +0.021283 |          6.66% |

The activity gains over Screen came from the earlier entry rule. A retry can only occur after a purchase. It cannot activate an idle session. Relative to Retry, the combined policy changed one of 3,064 matched grant results. At half depth it completed the same 37 cycles, with 32 profitable instead of 33, one more failed sale and five open positions. The [account audit](attribution.json) records −0.967703 spendable XOR across those overlapping starts. Marked value remained positive.

### One-hour inclusion at five liquidity levels

All rows below had 73 idle approvals. Value was the simpler fee-saving policy. Its gains at 25% and 33% came from the single June hour. At both depths mean after-fee cash stayed negative. The [detailed accounts](depth.json) also include the Screen-entry variant.

| Depth |        Rule | Waits | Fills | Failed | Open |  Fees XOR |  Cash XOR | Worst drawdown |
| ----- | ----------: | ----: | ----: | -----: | ---: | --------: | --------: | -------------: |
| 25%   |       Retry |     0 |    95 |     51 |   25 | 15.169165 | −0.103852 |         14.76% |
| 25%   |       Value |     3 |    98 |     45 |   22 | 14.880116 | −0.091901 |         14.76% |
| 25%   | Last Chance |     0 |    95 |     51 |   25 | 15.169165 | −0.103852 |         14.76% |
| 33%   |       Retry |     0 |    97 |     41 |    8 | 14.443690 | −0.029774 |         14.76% |
| 33%   |       Value |     3 |    97 |     38 |    8 | 14.143106 | −0.028565 |         14.76% |
| 33%   | Last Chance |     0 |    97 |     41 |    8 | 14.443690 | −0.029774 |         14.76% |
| 50%   |       Retry |     0 |    79 |     42 |    5 | 12.759798 | −0.004840 |          6.66% |
| 50%   |       Value |     2 |    79 |     43 |    5 | 12.859752 | −0.005467 |          6.66% |
| 50%   | Last Chance |     1 |    79 |     43 |    5 | 12.859752 | −0.005467 |          6.66% |
| 75%   |       Retry |     0 |    79 |      7 |    5 |  9.232610 | −0.009710 |          6.15% |
| 75%   |       Value |     1 |    79 |      7 |    5 |  9.232610 | −0.009710 |          6.15% |
| 75%   | Last Chance |     1 |    79 |      7 |    5 |  9.232610 | −0.009710 |          6.15% |
| 100%  |       Retry |     0 |    83 |      7 |    1 |  9.671016 | +0.023720 |          5.77% |
| 100%  |       Value |     1 |    83 |      7 |    1 |  9.671016 | +0.023720 |          5.77% |
| 100%  | Last Chance |     1 |    83 |      7 |    1 |  9.671016 | +0.023720 |          5.77% |

### Changing execution speeds

The [supplementary disjoint test](sweep.json) covered every integer sale depth from 10% to 100% at one-hour delay. It separately tested five depths with both directions of five speed schedules, including a single mid-grant change. Cash up and down count changed grant results against Replacement. Hours are distinct decision times across schedules. Repeated schedules share the same price observations.

| Clock       |        Rule | Schedules | Retries | Hours | Waits | Wait hours | Cash up | Cash down | Failure change |
| ----------- | ----------: | --------: | ------: | ----: | ----: | ---------: | ------: | --------: | -------------: |
| Fixed delay | Last Chance |        91 |      84 |     4 |     0 |          0 |       0 |         0 |              0 |
| Fixed delay |       Value |        91 |      84 |     4 |     2 |          2 |       1 |         0 |             -1 |
| Switching   | Last Chance |        50 |      30 |     5 |     3 |          1 |       3 |         0 |              0 |
| Switching   |       Value |        50 |      30 |     5 |     3 |          1 |       3 |         0 |              0 |

Last Chance never waited on the fixed-delay disjoint calendar. The three gains under changing speeds were all June 8 at 12:00 UTC, in the same start at different depths with a 12-hour switching period. Each improved cash by about 0.031 XOR without changing fills, failures or drawdown. Value avoided one failure at 41% depth, gaining 0.024219 XOR, and increased one start's drawdown by six basis points at 51% depth without gaining cash. These isolated outcomes do not justify a liquidity cutoff.

## Method and limits

The [protocol](protocol.md) and [22 input hashes](protocol.sha256) were frozen before scoring. The [ledger](../../../scripts/bots/smart-lastchance-ledger.ts) considers the first approved, profitable full retry per purchase after a paid sale failure. It covers ordinary whole positions and final balances that cannot split again. It requires an hourly quote, positive estimated delay, funds for two attempts, no prior wait and more than six hours remaining. Protection checks, sale sizes, buys and all later decisions stay in force.

The [model](../../../scripts/bots/smart-lastchance-model.ts) matches the current reserve changes against 502 previous hours. Historical follow-ups end before purchase. Whole lots reuse Replacement matching and balances use [Resubmit](../smart-resubmit/README.md) matching. Each choice sees the same historical paths, weighted between prompt and one-hour inclusion using settled delays. The [rule](../../../scripts/bots/smart-lastchance-rule.ts) first requires lower failed fees, more expected cash, and positive profit probability without reducing it. Last Chance also requires no fewer closures and higher cash capped at the current quote. After removing the strongest historical contribution to fee savings, the remaining savings must cover the modeled cash shortfall from losing immediate profits.

The forecast assumes constant fees and one speed per path. It models later full-size orders. The normal ledger can still choose a new partial sale on a whole position. Historical origins are separated by at least a day, but their continuations can overlap. Inputs come exclusively from two development panels ending by December 16 at 06:00 UTC. Repeated studies have used these panels. No parameter was retuned after scoring.

The [bootstrap](lastchance/comparison.json) used 10,000 paired within-panel draws at each of four block lengths. Disjoint cash differences versus Screen were zero throughout the three main schedules. The [chronological validation](validation.json) selected ruleNone six times and v22 five times across 11 embargoed folds. Shared sign flips covered 106 policies, ten scenarios and four metrics. The smallest adjusted cash p-values versus v22 were 1, 0.5 and 0.4375 for prompt, delayed full depth and delayed half depth. Whole-panel flips gave 1 throughout.

The [alternating grant replays](switch.json) gave the combined rule 210 fills and 18 failures versus Screen's 176 and 17 starting fast. Starting slow gave 117 versus 111 fills and ten failures each. The [ten switching clocks](lastchance/clocks.json) differed from Screen only on one 12-hour schedule. The [337 speed changes](lastchance/transitions.json), [91 standard depths and 20 intrahour schedules](lastchance/summary.json) matched Screen.

**Next useful test.** Estimate whether a profitable replacement will still clear the updated target after the first intervening miss, accounting for the hour occupied by settlement. Test it on additional development hours with the current retry rule as control. Improving idle sessions separately requires a decision before the first purchase.

## Verification

Two replays matched byte for byte across 40 result files. The extra fee diagnostic was repeated independently and all prior fork fields matched the original output. A fresh snapshot verified 920 inputs for each arm. The [evidence manifest](evidence.sha256) covers scripts, tests, protocol, results and report. All 59 new tests, 1,781 prior strategy tests and 79 application tests passed. Removing later books and changing hidden settlement outcomes left decisions unchanged. Prettier and ESLint passed. Focused TypeScript checks reproduced the 370 existing vendored Substrate diagnostics byte for byte.

## Reproduction

Use Bash with Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-calibrate-snapshot.ts) restores the archived practice engine and bot sources in a temporary directory. All runs check the previous policy's source hashes. The checkout's engine is left intact. Each run writes to a fresh directory.

```bash
set -e
a=docs/reports/smart-lastchance
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in lastchanceScreen lastchanceValue lastchance
do
  node --import tsx "$t/smart-lastchance-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-lastchance-comparison.ts" "$out"
for tool in switch depth forks sweep
do
  node --import tsx "$t/smart-lastchance-$tool.ts" > "$out/$tool.json"
done
for tool in attribution verdict
do
  node --import tsx "$t/smart-lastchance-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{lastchanceScreen,lastchanceValue,lastchance}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-lastchance-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{resubmit,balance,remainder,replacement,retarget,revisit,relapse,calibrate,split,next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,unwind,sizing,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
