# Smart XOR/DAI opening confirmation under delay

SORA v2 · December 19, 2026 · Development results

**Keep the trading change offline.** With one-hour execution, the new timing rule raised opening failures from 13 of 64 submissions (20.3%) to 21 of 61 (34.4%). It rejected 12 bids that would have filled and submitted unsuccessful bids one hour later. It reduced drawdown under the half-liquidity stress, but much of that reduction came from missing exposure. Both [promotion checks](scorecard.json) failed. The holdout and its metadata remained untouched. No production, wallet or publication changes were made.

## What waiting cost

The [paired audit](timing-audit.json) compares the first bid under the previous [Margin](../smart-margin/README.md) rule with this candidate, Confirm. The table covers 117 approvals under a one-hour delay. Both full and half sale depth produced the same opening transitions.

| Previous first bid | Now idle | Now failed | Now filled |
| ------------------ | -------: | ---------: | ---------: |
| Idle               |       53 |          0 |          0 |
| Failed             |        3 |          9 |          1 |
| Filled             |        0 |         12 |         39 |

Of 13 later submissions, one recovered an old failure. The July 24 bid at 05:00 UTC was deferred and the July 25 bid at 03:00 cleared. On June 4 and July 22 the rule delayed a good order by one hour, turning 12 filled starts into fee-only starts. Three June 3 failures became idle approvals. Nine August 3 failures persisted. The extra eight opening failures cost 0.800165 XOR in total across overlapping simulations.

**The July 22 quote explains most of the change.** At 07:00 UTC, one of five comparable earlier moves had held up for an hour. Smart waited. At 08:00, 26 of 38 comparable moves supported bidding. It submitted the same 1.175 XOR, missed the signed minimum and paid a fee. Eleven daily starts shared this event. A favorable move was followed by another favorable move, then a reversal. A rule based on the most recent move overlooked how far the quote had already traveled.

The [independent quote audit](opportunities.json) reconstructed each recorded hourly minimum and repriced the same lot an hour later. The 21 failed submissions were concentrated in three quote hours. At every one of these hours, the [constant-product bound](../../../scripts/bots/smart-anchor-slippage.ts) ruled out every principal from 1.00020612589707326 to 3 XOR under the modeled 50 bp fill haircut.

- Of 56 idle approvals, 21 never reached a recorded opening decision. The other 35 had only stale opportunities across that whole principal interval at the recorded hours. Forcing those submissions would have incurred fees.
- Of 21 starts ending in a failed purchase, 13 had an earlier rejected quote that would have filled and had at least one later profitable whole-lot sale opportunity at both depths. The sale check assumes perfect timing within the remaining grant. It ignores extra strategy gates and does not turn a hypothetical sale into a realized return.
- The new stable-entry route and uncapped fast credit produced no recorded opening decisions on the three main calendars. Twenty-four immediate decisions used the fast-history exception. These results give no evidence of a benefit from the unused branches.

## After-fee results

Each cell compares Margin with Confirm. Of 177 overlapping starts, 117 passed launch review. Sixty refusals remained in cash. Fills count individual successful buys and sales. Idle approvals have no submission. Each grant starts with 10 XOR and a 2 XOR fee budget. Mean cash is the change in spendable XOR per scheduled start. Mean marked XOR also values remaining DAI conservatively. Both include swap and network charges.

| Execution                      |     Fills |    Idle | Paid failures |  Unsold |         Mean cash XOR |       Mean marked XOR | Worst drawdown |
| ------------------------------ | --------: | ------: | ------------: | ------: | --------------------: | --------------------: | -------------: |
| Immediate                      | 272 → 260 | 49 → 53 |         0 → 0 |   0 → 0 | +0.117898 → +0.115023 | +0.117898 → +0.115023 |  4.21% → 4.21% |
| One hour late                  |   93 → 71 | 53 → 56 |       26 → 34 |   9 → 9 | −0.039869 → −0.046068 | +0.005414 → −0.000785 |  5.93% → 5.93% |
| One hour late, half sale depth |   87 → 67 | 53 → 56 |       70 → 55 | 15 → 13 | −0.084937 → −0.068459 | −0.006821 → −0.003943 |  6.66% → 6.21% |

Under both delays the number of starts with a purchase fell from 51 to 40. At half depth, failed sales fell from 57 to 34 and total hours exposed after a failed sale fell from 4,501 to 2,825. Losing round trips fell from six to two, yet the number of starts losing cash increased from 34 to 36. Full-depth failed sales stayed at 13. See the [inventory ledger](inventory.csv) and [comparisons](comparison.json) with Margin, Latency, Arrival and Smart v22.

### Disjoint starts and the latest development grant

Ten of 14 nonoverlapping starts passed review. Both policies left four approvals idle in each scenario. Only the July 12 start changed cash in any main scenario. With half sale depth the failed bid lost 0.100021 XOR, which was 0.103213 XOR better than entering the losing trade. At full depth the same decision cost 0.121799 XOR relative to Margin.

| Execution                      |   Fills | Paid failures |         Mean cash XOR |       Mean marked XOR | Worst drawdown |
| ------------------------------ | ------: | ------------: | --------------------: | --------------------: | -------------: |
| Immediate                      | 24 → 24 |         0 → 0 | +0.133556 → +0.135633 | +0.133556 → +0.135633 |  4.21% → 4.21% |
| One hour late                  |   9 → 7 |         3 → 4 | −0.054770 → −0.063470 | +0.013888 → +0.005189 |  5.93% → 5.93% |
| One hour late, half sale depth |   9 → 7 |         6 → 5 | −0.049145 → −0.041773 | +0.018563 → +0.025935 |  6.66% → 5.85% |

The latest complete **development** interval ran from December 2 at 07:00 through December 16 at 06:00 UTC. Both rules gained 0.763862 XOR on six immediate fills, 0.466554 XOR on two delayed fills and 0.442161 XOR on two delayed fills with half sale depth. All ended with no unsold DAI or paid failures.

## Timing rule

The [protocol](protocol.md) fixed one [candidate](../../../scripts/bots/smart-confirm-rule.ts) before scoring. It keeps the previous price floor, size grid, fee and impact checks, and same-hour comparison of the two candidate lots. The final timing check runs after sizing. An unsigned rejection expires immediately. A later bid needs a fresh signal, book and complete set of checks.

- When the quote moves sharply, Smart reprices that same principal on completed books. For earlier moves at least as fast in the same direction, it counts how often a one-hour wait would still have cleared the signed minimum. One additional adverse observation penalizes sparse history.
- A standard bid can use a fast path when previously known purchases averaged at most five minutes on the weighted clock and none failed. With no receipts Smart assumes one hour. Actual simulated receipt delays and prices stay hidden until observable.
- Below the discretionary target, two consecutive quotes must be stable. A second route considers stable bids that still meet the hard recovery floor and have two historical half-depth exits a day apart covering an extra sale failure and price stress.

The simulation charges failed receipts and all swap fees. It does not credit projected gains. Each independent path retains its own eligible purchase history across nonoverlapping 336-hour launches. The model resets each allocation and reports receipts one hour after inclusion. Hourly development prices do not provide actual user execution lags.

## Robustness checks

The [11 forward folds](validation.json) enforce 862 hours between training and evaluation starts. That covers 336 grant hours, 502 hours of price history and 24 hours of embargo. The selector chose the earlier ruleNone variant six times and v22 five times. It never selected Confirm. The 10,000-draw paired bootstrap intervals at each within-panel block length of one through four all included zero for the three main cash differences against Margin. The joint sign-flip check spans 26 recorded policies, ten scenarios and four metrics. Against v22, family-adjusted cash p-values with single-grant blocks were 0.960 and 0.860 under full and half delayed depth.

The [grouped sensitivity check](timing-audit.json) removes every launch that used an affected first quote hour on either side. Dropping July 22 at 07:00 UTC changed the full-depth mean cash difference from −0.006199 to +0.001461 XOR per remaining launch. At half depth the advantage shrank from +0.016479 to +0.001318 XOR. Removing the corresponding disjoint start erased all three cash differences. No rule was adjusted after scoring. Repeated development use, overlapping quotes, earlier policy history and few independent outcomes limit inference.

The [alternating delay tests](switch.json) retained independent receipt histories. Starting fast, the two rules had 18 paid failures each and fills fell from 201 to 191. Starting slow, failures rose from 12 to 18 and fills fell from 150 to 132. The [stress report](summary.json) also shows 178 to 148 fills and 19 to 27 failures on the mixed clock. Results on the 20 intrahour schedules were unchanged. Across 91 sale depths the maximum drawdown remained 12.80%. The [clock](clocks.json), [transition](transitions.json), [lifecycle](lifecycle.json) and [slippage](slippage.json) diagnostics are included separately.

A useful next test would compare the cost of losing a currently executable quote against the risk of signing it. A higher historical clearance rate one hour later did not make that later quote safer in these examples. The intervals used to diagnose this cannot independently validate another timing rule.

## Local checks

Both full replays, both alternating-clock runs and the two independent audits reproduced byte for byte. All 3,064 Smart v22 controls matched. All 35 Confirm tests, 133 earlier strategy tests and 79 receipt tests passed. The prefix tests truncated the market at rejected decisions and first bids, changed later execution conditions and injected receipts unavailable at quote time. Opening decisions matched. Scoped ESLint and Prettier passed. Focused TypeScript diagnostics were byte-identical to the baseline of 370 existing Substrate errors. This was not a clean type check. No release build or live tests were run.

## Reproducing the study

The [input checksums](protocol.sha256) bind the policy, previous evidence and evaluation code. The [evidence manifest](evidence.sha256) includes the separate diagnostics and tests. The runner applies the patch to a temporary copy of the previously verified ledger. Use Bash from the repository root with Node 26.15.0 and Yarn 4.18.1.

```bash
set -e
evidence=docs/reports/smart-confirm
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-confirm-ledger.ts "$out/run"
node --import tsx scripts/bots/smart-confirm-switch.ts > "$out/run/switch.json"
node --import tsx scripts/bots/smart-confirm-audit.ts > "$out/run/timing-audit.json"
node --import tsx scripts/bots/smart-confirm-opportunities.ts > "$out/run/opportunities.json"
for file in "$out"/run/*
do
  cmp "$file" "$evidence/$(basename "$file")"
done
yarnfile=.yarn/releases/yarn-4.18.1.cjs
node "$yarnfile" vitest run --project unit-scripts tests/unit/scripts/bots/smart-{confirm,margin,latency,tempo,arrival}-*.spec.ts
node "$yarnfile" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
```
