# Smart Bid and the cost of delaying an XOR/DAI purchase

SORA v2 · December 19, 2026 · Offline development study

**Keep [Wait](../smart-wait/README.md) as the research reference.** Bid ended with a higher average spendable XOR balance in all six main comparisons, but it failed the [promotion tests](scorecard.json). With one-hour execution, the improvement came from avoiding open inventory. Completed trades earned less and the extra attempts by previously idle accounts all failed. In each comparison, removing accounts tied to one quote hour reversed the cash advantage. Smart in the app is unchanged. The holdout and its metadata were left untouched.

## After-fee results

Each account starts with 10 XOR including 2 XOR reserved for fees and runs for 336 hours. A fill is one executed buy or sale. Idle means an approved account with no submission. Fee only means paid failures with no fill. Open counts accounts ending with DAI. Cash is mean change in spendable XOR per scheduled start. Marked change also includes a conservative value for remaining DAI. Both include pool and network fees. Rejected starts stay in cash at zero.

### Fourteen disjoint starts

Ten approvals and four refusals. At both sale depths with a one-hour delay, Bid finished with no open positions, three completed purchases and three successful sales. Wait had five purchases and four successful sales. Each comparison improved spendable XOR on just one start, lost on two and tied on eleven.

| Execution            | Policy | Fills | Idle | Fee only | Failures | Open |  Cash XOR | Marked XOR | Worst drawdown |
| -------------------- | ------ | ----: | ---: | -------: | -------: | ---: | --------: | ---------: | -------------: |
| Immediate            | Wait   |    24 |    4 |        0 |        0 |    0 | +0.133556 |  +0.133556 |          4.21% |
| Immediate            | Bid    |    24 |    4 |        0 |        0 |    0 | +0.201037 |  +0.201037 |          4.11% |
| One hour             | Wait   |     9 |    4 |        1 |        3 |    1 | −0.054770 |  +0.013888 |          5.93% |
| One hour             | Bid    |     6 |    4 |        3 |        4 |    0 | +0.013950 |  +0.013950 |          3.45% |
| One hour, half depth | Wait   |     9 |    4 |        1 |        6 |    1 | −0.049145 |  +0.018563 |          6.66% |
| One hour, half depth | Bid    |     6 |    4 |        3 |        5 |    0 | +0.001610 |  +0.001610 |          6.66% |

### Overlapping daily starts

Of 177 starts, 117 passed review. These accounts frequently trade the same price event and include the disjoint starts. Their sums describe attribution across simulated accounts and cannot be treated as a wallet return.

| Execution            | Policy | Fills | Idle | Fee only | Failures | Open |  Cash XOR | Marked XOR | Worst drawdown |
| -------------------- | ------ | ----: | ---: | -------: | -------: | ---: | --------: | ---------: | -------------: |
| Immediate            | Wait   |   264 |   52 |        0 |        0 |    0 | +0.116945 |  +0.116945 |          4.21% |
| Immediate            | Bid    |   290 |   48 |        0 |        0 |    0 | +0.168728 |  +0.168728 |          4.45% |
| One hour             | Wait   |    93 |   55 |       11 |       24 |    9 | −0.038739 |  +0.006544 |          5.93% |
| One hour             | Bid    |    69 |   49 |       32 |       41 |    3 | −0.012571 |  +0.002283 |          5.96% |
| One hour, half depth | Wait   |    87 |   55 |       11 |       68 |   15 | −0.083807 |  −0.005691 |          6.66% |
| One hour, half depth | Bid    |    64 |   49 |       32 |       62 |    8 | −0.060516 |  −0.019625 |          6.66% |

The latest complete development account ran from December 2 at 07:00 to December 16 at 06:00 UTC. Both rules made six immediate fills for +0.763862 XOR. Both made two delayed fills for +0.466554 at full sale depth and +0.442161 at half depth. All three cases ended with no failures or DAI.

The [paired results](comparison.json) also include Margin, Regime and the app's Smart v22 control. With one-hour execution at full depth v22 produced 82 fills, 130 failures, 6.83% drawdown and −0.153507 mean cash on the overlapping calendar. With immediate execution it produced 456 fills and +0.254726 mean cash. The costs of waiting depend heavily on execution speed.

## What changed in the accounts

The [paired attribution](attribution.json) reconciles [cash](grants.csv) against the [individual receipts](fills.json) and charges all failures to the corresponding cycle or the remaining account balance. The following values are differences from Wait summed across pairs. The last column includes principal and fees on open positions and fees paid while flat.

| Calendar and execution            | Total cash difference | Completed trades | Open positions and remaining fees |
| --------------------------------- | --------------------: | ---------------: | --------------------------------: |
| Disjoint, immediate               |             +0.944741 |        +0.944741 |                         +0.000000 |
| Overlapping, immediate            |             +9.165471 |        +9.165471 |                         +0.000000 |
| Disjoint, one hour                |             +0.962072 |        −0.062928 |                         +1.025000 |
| Overlapping, one hour             |             +4.631630 |        −0.618184 |                         +5.249814 |
| Disjoint, one hour, half depth    |             +0.710566 |        −0.314434 |                         +1.025000 |
| Overlapping, one hour, half depth |             +4.122559 |        −2.777359 |                         +6.899918 |

The daily calendar shows why fewer idle sessions can be misleading.

- Under either delay, 12 previously idle approvals incurred a failed purchase. Six previously filled starts stayed idle, all avoiding the same stranded position. Ten earlier successes became failures and one failed opening became a successful purchase. Accounts with any fill fell from 51 to 36. The [opening comparison](openings.json) matches attempts by start, quote hour and terms.
- Failed purchases increased from 11 to 32. At full depth, failed sales dropped from 13 to 9 and [time after failed sales](inventory.csv) fell from 1,696 to 699 hours. At half depth, failed sales dropped from 57 to 30 and exposure fell from 4,501 to 2,294 hours. Fewer purchases reduced the number of positions exposed to sale failures. At half depth both rules still had six losing round trips.
- With immediate execution, ten idle accounts gained a purchase and six filled accounts became idle. Thirteen accounts gained cash and 19 lost cash relative to Wait. Two accounts ended with a loss, versus zero for Wait.

**Sensitivity to individual market moves.** Removing the ten paired daily starts linked to the June 19 20:00 UTC opening changed the immediate fill difference from +26 to −16 and cash from +9.165471 to −1.466307 XOR. With delay, removing the nine pairs linked to June 30 at 23:00 UTC changed the full-depth cash difference to −2.718617 and the half-depth difference to −3.227689. The same omissions also reversed the respective disjoint cash advantages. These checks drop whole pairs without refitting.

## How well the model recognized an opportunity

The [access audit](access.json) checks the original bid at its one-hour receipt and a hypothetical fresh bid signed then for settlement one hour later. For the latter it requires the same principal, at least as much guaranteed DAI, space under the original impact and inventory limits, and a second receipt meeting the new minimum. It cannot measure the value of a smaller but still profitable replacement. Only actually submitted orders receive transaction labels.

Under both delayed scenarios 68 first submissions came from 16 distinct quote hours. Of 13 additional bids relative to the timing decision on the same account state, 12 shared one hour on June 19 and failed. The other, on July 24, settled profitably and would have failed on a recheck. The estimated stale rate for these 13 orders was 26.5%, versus 92.3% observed. The model also deferred 36 bids across four distinct quote hours. Eighteen could have filled then but would have gone stale on a recheck. Ten had access at both times and eight at neither. Fillability alone does not establish profit.

| State at submission | Bids | Unique hours | Failed buys | Profitable first cycles, full | Profitable first cycles, half |
| ------------------- | ---: | -----------: | ----------: | ----------------------------: | ----------------------------: |
| Quiet               |   13 |            3 |           0 |                            13 |                             8 |
| Initial shock       |    3 |            3 |           1 |                             2 |                             2 |
| Continued move      |   26 |            4 |          12 |                            14 |                             8 |
| Pause after a move  |   26 |            6 |          19 |                             4 |                             4 |

No purchase followed a rebound. All 13 quiet bids came from just three hours. No subgroup is large enough to warrant a new trading rule. The one-hour probability check uses the fraction of stale matches. For profitable closure it multiplies the fraction of usable purchases by the conditional historical recovery fraction. A successful first cycle must liquidate fully at a net gain after all fees before expiry. Unknown forecasts and rejected quotes receive no score. Brier scores measure squared probability error. The hour-weighted version gives each quote hour equal mass.

| Event                                | Forecast | Observed | Brier per start | Brier per hour |
| ------------------------------------ | -------: | -------: | --------------: | -------------: |
| Stale bid                            |    32.5% |    47.1% |           0.307 |          0.175 |
| Profitable first cycle at full depth |    58.9% |    48.5% |           0.306 |          0.196 |
| Profitable first cycle at half depth |    55.8% |    32.4% |           0.290 |          0.196 |

### Opportunities in accounts without a fill

For each recorded unsigned bid, the audit additionally checks for any legal profitable whole sale that can settle an hour after signing. It uses later books only after scoring and assumes perfect sale timing. It ignores discretionary exit signals, unrecorded sizes, partial sales and failed sales that a trader could not reliably avoid. A recheck also assumes a new signal and all remaining review checks would allow the purchase. This is an optimistic feasibility check.

Of the 49 idle approvals, one had no recorded bid and 11 had no fillable one. At full depth another 22 could fill but had no profitable delayed exit. At half depth 29 had that problem. The remaining 15 and eight respectively had a possible round trip, with only seven and six distinct first profitable sale hours. Every such account still had at least one possible round trip after a one-hour recheck. Among 32 accounts that only paid fees, 11 had a possible prior unsigned opportunity at each depth, ten after rechecking. This suggests testing whether a fresh confirmation can avoid fees while preserving a viable exit. The current evidence cannot identify a reliable trigger.

## Decision and limits

The [protocol](protocol.md) and [input manifest](protocol.sha256) fixed one candidate before replay. The [entry model](../../../scripts/bots/smart-bid-model.ts) separates price movement from the DAI that a signed purchase can actually deliver. A 50 bp band distinguishes shocks, continuation, pauses, rebounds and quiet hours. The model compares the latest two price moves and the preceding day's trend, then selects matching historical origins a day apart. The two following books must already have closed. Distance ranks same-state matches without a maximum cutoff. Some matches may be poor. Fewer than three leave Wait unchanged.

The [rule](../../../scripts/bots/smart-bid-rule.ts) uses already finalized purchase delays and failures. It compares access now with a recheck one hour later. Both actions use the same conditional value for the minimum lot and the same recovery horizon. The model omits the additional hour consumed by rechecking and any extra upside from a better replacement. Recoveries use historical price levels and are estimated separately from execution, so they can overstate the value of an order during a sustained decline. A sale forecast uses the first eligible profitable exit and confirmed retries. The scored ledger uses Wait's actual exit policy.

An extra entry must cover failed fees and locked principal at both sale depths after removing gains from the strongest continuous recovery episode. It must also preserve its timing advantage after removing the best matched timing contribution. Wait's discretionary timing checks can be overridden in either direction. The signed haircut, recovery floor, fee and impact limits, 87.2% capital protection and review requirements remain binding. The [ledger patch](../../../scripts/bots/smart-bid-ledger.patch) applies only to a private replay copy. The optional smaller order passed five times under immediate execution and never under either sustained delay.

## Robustness and verification

Both complete replays, the [independent clock comparison](switch.json), the attribution and the access audit reproduced byte for byte. All 3,064 Smart v22 controls matched. The [ten scenarios](summary.json) include execution changing every UTC day. With that clock, daily-start fills rose from 172 to 194 and mean cash rose from +0.070745 to +0.128117 XOR, but failures rose from 17 to 24 and worst drawdown from 4.21% to 5.29%. With an hour of delay and a 25 bp settlement haircut, cash fell from +0.025516 to −0.004264 XOR. Across the 91 sale depths the worst drawdown reached 12.80% for both rules. All 20 intrahour schedules on the latest interval tied Wait. See the [clock](clocks.json), [transition](transitions.json), [lifecycle](lifecycle.json) and [slippage](slippage.json) checks.

The [chronological selector](validation.json) used 11 folds, 502 hours of history and at least 24 hours of embargo. It selected ruleNone six times and v22 five times. It never selected Bid. In 10,000 paired within-panel bootstrap draws for each block length from one to four, the length-two central 95% ranges for the disjoint cash return difference versus Wait included zero. They were −0.2740 to +2.3129 percentage points immediately, −0.4471 to +2.5087 under delay and −0.9596 to +2.4822 under delay at half depth. Sign flips covered 31 policies, ten scenarios and four metrics. At block length one the family-adjusted cash p-values against v22 were 0.877 and 0.892 at the two delayed depths. Extensive reuse of development data further limits inference.

The 45 new tests, 351 prior research tests and 79 app execution and receipt tests passed. Prefix checks varied unresolved receipts and truncated later books. An independent simulation agreed on 25,866 synthetic liquidation windows at the two depths. A scaling error in the initial post-score diagnostic's lot ceiling was corrected and checked against actual fills. It never entered replay or policy selection. Scoped ESLint and Prettier passed. The focused TypeScript check reproduced the 370 existing Substrate diagnostics byte for byte and remains unresolved. No wallet, production build, deployment or live order was involved.

## Reproduce locally

Use Bash from the project root with Node 26.15 and the pinned Yarn 4.18.1. The runner checks 429 inputs through the prior manifests. The [evidence manifest](evidence.sha256) also covers diagnostics and tests. Repeat in a fresh directory to verify determinism.

```bash
set -e
r=docs/reports/smart-bid
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$r/protocol.sha256"
shasum -a 256 -c "$r/evidence.sha256"
out=$(mktemp -d)
node --import tsx "$t/smart-bid-ledger.ts" "$out/replay"
node --import tsx "$t/smart-bid-switch.ts" > "$out/replay/switch.json"
node --import tsx "$t/smart-bid-attribution.ts" "$out/replay/grants.csv" "$out/replay/fills.json" > "$out/replay/attribution.json"
node --import tsx "$t/smart-bid-access.ts" "$out/replay/fills.json" > "$out/replay/access.json"
for file in "$out"/replay/*
do
  cmp "$file" "$r/$(basename "$file")"
done
node "$y" vitest run --project unit-scripts --testTimeout=120000 "$d"/smart-bid-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=120000 "$d"/smart-{regime,expiry,retry,wait,confirm,margin,latency,tempo,arrival}-*.spec.ts
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
```
