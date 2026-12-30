# Smart XOR/DAI exit retries under thin liquidity

SORA v2 · December 19, 2026 · Development study

**Keep the previous strategy in place.** The new rule avoided 19 paid failures with delayed execution and half sale liquidity, but left two more positions unsold and reduced spendable XOR. One repeated market move accounted for the entire reduction in failures. At full depth, paid failures doubled and worst drawdown rose. The candidate failed the [promotion checks](scorecard.json) against both [Wait](../smart-wait/README.md) and [Margin](../smart-margin/README.md). No production, wallet or release changes were made. The holdout and its metadata stayed untouched.

## After-fee results

The main evidence is 14 disjoint 336-hour starts. Ten were approved, and four of those submitted no orders in every main scenario. Each account began with 10 XOR including a 2 XOR fee budget. A fill counts one purchase or sale. Each failure paid a network fee. Open positions still held DAI at expiry. Cash measures the change in spendable XOR per scheduled start including refusals at zero. Marked change also includes a conservative value for the remaining DAI. Both measures include fees.

| Execution                      | Rule  | Fills | Failures | Open | Mean cash XOR | Mean marked XOR | Worst drawdown |
| ------------------------------ | ----- | ----: | -------: | ---: | ------------: | --------------: | -------------: |
| Immediate                      | Both  |    24 |        0 |    0 |     +0.133556 |       +0.133556 |          4.21% |
| One hour late                  | Wait  |     9 |        3 |    1 |     −0.054770 |       +0.013888 |          5.93% |
| One hour late                  | Retry |     9 |        5 |    1 |     −0.069003 |       −0.000344 |          6.77% |
| One hour late, half sale depth | Wait  |     9 |        6 |    1 |     −0.049145 |       +0.018563 |          6.66% |
| One hour late, half sale depth | Retry |     8 |        5 |    2 |     −0.174294 |       −0.035049 |          6.66% |

At half depth, 12 cash comparisons tied and two deteriorated. In the May 31 account an earlier sale on June 3 earned 0.017303 XOR. Wait paid for two failed sales but recovered on June 8 with 0.314434 XOR net. In the September 6 account Retry's earlier sale failed and the DAI remained unsold. Wait closed that position with a gain of 0.083668 XOR. These are [observed replay outcomes](fills.json) and give no basis for selecting particular dates to trade.

The latest complete development interval, December 2 at 07:00 through December 16 at 06:00 UTC, was unchanged. Immediate execution produced six fills and +0.763862 XOR. With the one-hour delay there were two fills and +0.466554 XOR at full depth or +0.442161 XOR at half depth. All three closed with no paid failures.

### Overlapping daily starts

The [paired comparison](comparison.json) includes 177 scheduled starts, 117 approvals and 60 refusals. Idle counts approved starts without submissions. These starts share prices and are not independent samples. Their aggregate changes cannot be treated as a wallet return.

| Execution                      | Rule  | Fills | Idle | Failed buys | Failed sales | Open | Mean cash XOR | Mean marked XOR | Worst drawdown |
| ------------------------------ | ----- | ----: | ---: | ----------: | -----------: | ---: | ------------: | --------------: | -------------: |
| Immediate                      | Both  |   264 |   52 |           0 |            0 |    0 |     +0.116945 |       +0.116945 |          4.21% |
| One hour late                  | Wait  |    93 |   55 |          11 |           13 |    9 |     −0.038739 |       +0.006544 |          5.93% |
| One hour late                  | Retry |    91 |   55 |          11 |           37 |   11 |     −0.060459 |       −0.001306 |          6.77% |
| One hour late, half sale depth | Wait  |    87 |   55 |          11 |           57 |   15 |     −0.083807 |       −0.005691 |          6.66% |
| One hour late, half sale depth | Retry |    85 |   55 |          11 |           38 |   17 |     −0.114556 |       −0.025892 |          6.66% |

At half depth, 14 starts lost cash relative to Wait, 162 tied and one improved. The 19 fewer sale failures saved 1.900392 XOR in network charges across the simulations. After accounting for all receipts, spendable XOR fell by 5.442561 in aggregate. The difference averaged −0.030749 per start. At full depth losing round trips increased from zero to four. At half depth both rules recorded six.

The older Smart v22 control helps explain why idle counts need a fee check. At half depth with delay it recorded zero idle approvals, but 67 approvals spent fees without a fill. Retry had 55 idle and 11 fee-only approvals. Retry improved on v22's 79 fills, 131 failures and 15.14% drawdown in that scenario. Wait had already reduced drawdown to 6.66% with more fills and higher cash than Retry. With immediate execution, v22 completed 456 fills and averaged +0.254726 XOR, ahead of both experimental rules.

The [grouped omissions](retry-audit.json) remove all paired starts with a first failed sale receipt in the same hour on either side. Omitting the ten starts sharing June 3 at 11:00 UTC reverses the half-depth failure result from 68 versus 49 to **46 versus 49**. Exposure after failure also reverses from 4,501 versus 3,960 hours to 3,293 versus 3,960. At full depth, removing the eleven starts sharing July 22 at 14:00 brings failures to 24 each. The new rule's cash disadvantage remains after every individual group removal at both depths.

## When did the inventory recover?

A [failure episode](retry-audit.json) starts with a position's first paid sale failure. Later attempts stay in that episode. Recovery means that closing proceeds covered the position's principal and all network fees, including failed attempts. Closing at a loss ends exposure. An open position contributes observed time up to expiry and is censored there. The table counts only positions with a paid sale failure, so open totals differ from the account table.

| Delayed execution | Episodes | Retry submissions | Failed retries | Recovered | Sold at loss | Still open | Exposed hours | Hours per episode |
| ----------------- | -------: | ----------------: | -------------: | --------: | -----------: | ---------: | ------------: | ----------------: |
| Wait, full depth  |       13 |                 4 |              0 |         4 |            0 |          9 |         1,696 |             130.5 |
| Retry, full depth |       24 |                26 |             13 |         9 |            4 |         11 |         3,630 |             151.3 |
| Wait, half depth  |       32 |                45 |             25 |        16 |            4 |         12 |         4,501 |             140.7 |
| Retry, half depth |       25 |                24 |             13 |         7 |            4 |         14 |         3,960 |             158.4 |

At half depth only 13 of 25 positions with a failed sale reached another submission. Their first retry came after an average of 39.9 hours, up from 29.8 hours for Wait's 23 retried positions. Total exposure fell because fewer positions entered this group. Exposure **per affected position rose**. On disjoint starts alone exposure rose from 384 to 447 hours and the number of recoveries fell from one to zero.

**The 24-hour forecast missed most of the recovery period.** At half depth one of Retry's 25 affected positions recovered by hour 24. Five of its seven observed recoveries took 218 hours, all sharing a first failure hour. At seven days, between one and ten of the 25 could have recovered, counting every earlier censoring as unknown. Wait's corresponding bounds are ten to 17 of 32. These are bounds on these episodes, without extrapolating the outcome of an unresolved sale or assuming independent censoring. The diagnostics at 24, 72 and 168 hours were added after scoring.

### What prevented another sale?

The [retrospective audit](windows.json) prices the same DAI lot at each hour following a paid failure. It independently checks whether an order could have signed and still met its minimum one hour later. It neither chains hypothetical orders nor credits them to the ledger. Passing this economic test alone does not establish that every strategy condition permitted submission.

| Half-depth hours after failure                     |      Wait |     Retry |
| -------------------------------------------------- | --------: | --------: |
| Receipt hour or too late for inclusion             |        69 |        52 |
| Insufficient fee budget or over 5% sale impact     |         0 |         0 |
| Uneconomic even excluding failed sale charges      |     3,248 |     3,412 |
| Prior failed sale fees erased the remaining margin |     1,146 |       477 |
| Profitable at signing, stale at inclusion          |        21 |        11 |
| Profitable and able to settle                      |        17 |         8 |
| **Total**                                          | **4,501** | **3,960** |

Retry submitted seven of the eight economically viable opportunities. The [size check](slippage.json) also found that every disjoint paid failure under the two main delays would have gone stale across the economic size interval tested at that hour. A larger impact allowance would not address the main observed issue. The clearest risk to investigate is the **first discretionary sale** when an adverse move could push the next profitable quote days away.

## What the rule changed

The [frozen protocol](protocol.md) preserves the previous approval, fee budget, dynamic size limits and signed protections. The [opening model](../../../scripts/bots/smart-retry-opening.ts) now continues through failures, charging each fee at inclusion and requiring a new, nondecreasing pair of profitable quotes after a failed sale. The separate support check for stable opening bids requires demonstrated recovery on at least four of seven recent days at half depth. No recorded main opening used this route. None of the 27 opening comparisons per delayed scenario chose to wait. First-bid failures and idle counts stayed unchanged.

The [exit model](../../../scripts/bots/smart-retry-rule.ts) compares selling now with waiting an hour using disjoint historical changes in both reserves, the visible sale book, the last settled latency including failures and a common deadline. It weighs terminal cash and cash available over time, deleting the best contributing path before changing an action. It leaves staged, stressed, protective and final-six-hour exits under the previous rules. Each live-style decision uses a fresh quote. The simulation never signs on the network.

No eligible sale was deferred in either main delayed scenario. At half depth the rule advanced 26 sales over just four distinct quote hours. Twelve cleared and 14 failed. At full depth only two of 16 advances cleared. **All advances preceded the first paid sale failure of that position.** The comparison supplied no evidence of improved retry timing once a fee had been paid.

## Validation and limits

The candidate and evaluation code were hashed before the replays. No tuning followed scoring. All 3,064 Smart v22 controls matched. The [chronological evaluation](validation.json) used 11 forward folds, 502 hours of lookback and at least 24 hours of embargo. The selector chose ruleNone six times and v22 five times. It never chose Retry. The within-panel paired bootstrap used 10,000 draws at each block length from one to four. With two-start blocks the central 95% range for the half-depth cash return difference against Wait was −2.50 to 0 percentage points of the starting 10 XOR. Joint sign flips covered 28 recorded policies, ten stresses and four metrics. At block length one the family-adjusted cash p-values against v22 were 0.971 at full delayed depth and 1.000 at half depth.

In the [alternating schedule](switch.json) starting slow, daily fills fell from 154 to 152 and failures rose from nine to 33. Starting fast, fills stayed at 193 with 18 failures. The separate [mixed schedule](summary.json) produced two extra fills but 19 extra paid failures. All 91 depth and 20 intrahour results matched Wait. Worst drawdown across the depth sweep remained 12.80%.

The panels have been used repeatedly for development. Selection checks cannot undo that reuse. The simulated delays, fee schedule and reserve shocks do not establish future profitability. The two sale rules can expose different positions to failure, so changes in recovery rates alone cannot identify a causal improvement.

## Local verification

Two complete replays, two clock-switch runs and both copies of each audit matched byte for byte. The 46 new tests cover synthetic retry paths, actual fees and durations, delayed exits, projection and order invariance with future observations removed or hidden receipts changed, and validation replay. All 79 existing receipt tests passed. One earlier strategy test timed out during parallel replay. It passed alone under the original time limit and all 249 strategy tests passed together on the final run. Scoped ESLint and Prettier passed. The focused TypeScript diagnostics were byte-identical to the existing 370 Substrate errors. The project type check remains unresolved. No production build or deployment was attempted.

## Reproduce the development run

Use Node 26.15 and the project's Yarn 4.18.1 from the repository root in Bash. The [input manifest](protocol.sha256) binds the new rule and the prior checksums. The runner verifies 390 inputs and applies the research changes to a temporary copy. Each audit reads archived results, with the window audit also reading the two fixed development panels. The decision code never reads audit outcomes.

```bash
set -e
evidence=docs/reports/smart-retry
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-retry-ledger.ts "$out/replay"
node --import tsx scripts/bots/smart-retry-switch.ts > "$out/replay/switch.json"
for file in "$out"/replay/*
do
  cmp "$file" "$evidence/$(basename "$file")"
done
node --import tsx scripts/bots/smart-retry-audit.ts > "$out/retry-audit.json"
cmp "$out/retry-audit.json" "$evidence/retry-audit.json"
node --import tsx scripts/bots/smart-retry-windows.ts > "$out/windows.json"
cmp "$out/windows.json" "$evidence/windows.json"
yarnfile=.yarn/releases/yarn-4.18.1.cjs
node "$yarnfile" vitest run --project unit-scripts tests/unit/scripts/bots/smart-{retry,wait,confirm,margin,latency,tempo,arrival}-*.spec.ts
node "$yarnfile" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
```
