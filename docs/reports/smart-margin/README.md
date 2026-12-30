# Smart XOR/DAI opening size after fixed fees

SORA v2 · December 19, 2026 · Development results

**Keep the new rule offline.** It recovered one profitable exit that appeared in three previously unsold sessions. Its full-depth cash advantage disappeared when all five overlapping starts using that quote were removed together. It introduced a paid failure and did not improve any of the 14 disjoint starts in the three main scenarios. Both [promotion checks](scorecard.json) failed. No live orders, wallet changes, public release or holdout access occurred.

## What changed

The [previous strategy](../smart-latency/README.md) could reduce the opening principal in response to past execution delays and failed bids. Smaller lots had to recover the same two fixed network fees. The [new rule](../../../scripts/bots/smart-margin-rule.ts) prices an independently approved original lot and a reduced lot against the same 502 completed hourly pairs. It uses the signed DAI minimum and works backwards through each integer rounding step to find the minimum XOR pool reserve for positive net proceeds. It preserves every historically profitable delayed exit and its break-even threshold at both full and half depth. This test only compares opportunities already observed when sizing the bid.

The [frozen protocol](protocol.md) also permits reopening a skipped bid with extra historical fee coverage. The test retained the 5% sale impact limit, 50 basis points of signed slippage and existing protections. The [independent audit](coverage.json) rechecked the signed bids and tested each minimum reserve and the unit below it with a separate forward pricer. Subsequent hypothetical sales were priced separately after scoring.

## Results after fees

Each cell shows the previous Latency result followed by the new result. The 177 daily starts overlap. Each represents a fresh 10 XOR allocation with a 2 XOR fee budget. Of 117 approved starts, idle means no submission. The 60 refusals remain in the averages as unchanged cash. Fills count individual successful swaps. Mean cash measures the change in spendable XOR per scheduled start. The marked result also values unsold DAI conservatively. Both include pool and network charges, including paid failures.

| Execution                      |     Fills |    Idle | Paid failures |  Unsold |         Mean cash XOR |       Mean marked XOR | Worst drawdown |
| ------------------------------ | --------: | ------: | ------------: | ------: | --------------------: | --------------------: | -------------: |
| Immediate                      | 272 → 272 | 49 → 49 |         0 → 0 |   0 → 0 | +0.117898 → +0.117898 | +0.117898 → +0.117898 |  4.21% → 4.21% |
| One hour late                  |   92 → 93 | 53 → 53 |       25 → 26 |  12 → 9 | −0.063455 → −0.039869 | −0.005508 → +0.005414 |  6.07% → 5.93% |
| One hour late, half sale depth |   89 → 87 | 53 → 53 |       70 → 70 | 15 → 15 | −0.083884 → −0.084937 | −0.005912 → −0.006821 |  6.66% → 6.66% |

Under both delays, approvals with any fill fell from 52 to 51 and fee-only sessions rose from 12 to 13. The [inventory audit](exit-audit.json) shows that three previously unsold positions actually closed at full depth. Losing round trips fell from two to zero at full depth and stayed at six at half depth. The number of starts ending with less spendable XOR fell from 26 to 22 at full depth and rose from 33 to 34 at half depth.

Compared with the earlier [Arrival](../smart-arrival/README.md) rule, the new strategy had three fewer failures at each delayed depth, three more idle approvals and identical fill counts. It gained about 0.001695 XOR per scheduled start under either delay but gave up 0.000332 XOR on immediate execution. The [paired comparison](comparison.json) includes Tempo and Smart v22.

### Disjoint starts and the latest development fortnight

The two strategies had the same aggregate outcomes across all ten disjoint scenarios. Ten of the 14 starts were approved, with four idle approvals in each main scenario. The latest complete development grant ran from December 2 at 07:00 through December 16 at 06:00 UTC. Neither strategy incurred a failure or ended with unsold DAI in that grant.

| Execution                      | Fills across 14 starts | Paid failures | Mean cash XOR | Mean marked XOR | Worst drawdown | Latest fills | Latest cash XOR |
| ------------------------------ | ---------------------: | ------------: | ------------: | --------------: | -------------: | -----------: | --------------: |
| Immediate                      |                     24 |             0 |     +0.133556 |       +0.133556 |          4.21% |            6 |       +0.763862 |
| One hour late                  |                      9 |             3 |     −0.054770 |       +0.013888 |          5.93% |            2 |       +0.466554 |
| One hour late, half sale depth |                      9 |             6 |     −0.049145 |       +0.018563 |          6.66% |            2 |       +0.442161 |

### Where the full-depth gain came from

In each delayed calendar, 21 size comparisons involved only seven distinct quote hours. The smaller bid would have lost a historical exit in three cases and raised the minimum profitable reserve in another 17. One bid was restored. None of the 20 paired reductions survived this test. Immediate execution had no binding comparisons.

- **July 13 at 01:00 UTC.** Both principals retained 45 profitable historical pairs at each depth. Cutting 1.179921875 to 1.167578125 XOR raised the break-even reserve for all 45. At full depth the larger lot later had one profitable quote that cleared an hour later. Its July 14 sale returned 1.381272794678643069 XOR. After principal and two charges of 0.100020612589707326 XOR, the net gain was **0.001309694499228417 XOR**. Most of the cash improvement was returned principal. The July 9–11 starts cleared their inventory and the July 7–8 starts avoided later losses. At half depth neither size had a profitable delayed quote over those remaining grant windows.
- **July 24 at 05:00 UTC.** The extra-fee test restored a 1.025 XOR bid even though the reduced bid did not qualify. Despite 398 historical pairs at both depths, the purchase failed an hour later. It cost 0.100020612589707326 XOR and displaced a later profitable round trip. The cash disadvantage was 0.171644 XOR at full depth and 0.123389 XOR at half depth.

Deleting one start at a time left a positive full-depth cash difference of at least 0.016510 XOR. The post-score [grouped sensitivity check](coverage.json) removes all copies of each quote hour together, without rerunning or changing either policy. Removing the five July 13 observations changed the advantage from +0.023586 to **−0.000704 XOR per remaining start**. At half depth every such deletion left a negative difference. These overlapping observations cannot establish a repeatable gain.

### Why sizing did not fix the failed bids

All 13 failed bids per delayed path came from three hours, June 3 at 04:00, July 24 at 05:00 and August 3 at 16:00 UTC. The [interval bound](../../../scripts/bots/smart-anchor-slippage.ts) verified that every principal from 1.00020612589707326 to 3 XOR would have missed its own signed minimum at those hours under the simulated one-hour delay and 50 bp fill haircut. This is a hindsight diagnostic. The next question for development is whether information known before signing can distinguish bids that should wait. Historical exit profitability alone did not justify restoring the skipped opening.

## Robustness and verification

The [11 chronological folds](validation.json) enforced a minimum 862 hours between training and evaluation starts, covering 336 grant hours, 502 history hours and 24 hours of embargo. The selector chose the earlier ruleNone variant six times and Smart v22 five times. It never selected this candidate. Paired block resampling of the disjoint calendar used 10,000 draws at each length from one through four within the panels. Each main cash difference against Latency was zero. The joint sign-flip check covered 25 recorded policies, ten scenarios and four outcomes. The family-adjusted cash p-values against v22 at block length one were 0.921 and 0.878 at the two delayed depths.

The [stress report](summary.json) shows mixed timing improving from 175 to 178 fills, 19 failures in both runs and worst drawdown falling from 6.07% to 4.21% on overlapping starts. With one-hour delay and a smaller 25 bp fill haircut, fills fell from 104 to 102, failures rose from 16 to 17 and worst drawdown rose from 5.64% to 5.73%. Across the separate 91-depth sweep the maximum drawdown remained **12.80%**. The 20 intrahour cases were unchanged.

The [alternating delay diagnostic](switch.json) kept both strategies on their own rolling receipt histories. Beginning fast, overlapping starts went from 199 to 201 fills and +0.048200 to +0.048918 mean cash XOR. Beginning slow, fills went from 147 to 150 and mean cash XOR moved from −0.009870 to +0.014274. Paid failures were unchanged in each sequence. These paths and the [clock](clocks.json), [transition](transitions.json), [lifecycle](lifecycle.json) and [slippage](slippage.json) diagnostics did not determine the rule.

The two development panels had already informed prior experiments, including the July 13 failure. We froze this rule before scoring and did not retune it. The delay and liquidity paths are simulations. Repeated use, overlapping periods, sparse receipts and persistent policy history limit inference. The holdout and its metadata stayed untouched.

Both complete replays, both timing comparisons and both post-score audits reproduced byte for byte. All 3,064 v22 controls matched. The 33 new tests, 100 prior strategy tests and 79 receipt tests passed. Scoped ESLint and Prettier passed. The focused TypeScript check matched all 370 existing Substrate diagnostics byte for byte. The project type check remains unresolved. No release build was made.

## Reproduce locally

The [preregistered inputs](protocol.sha256) include the rule, ledger changes, protocol, scoring and reference evidence. The runner verifies the previous studies recursively, applies the overlay to a private temporary copy, and refuses to replace an existing result directory. The [post-score evidence](evidence.sha256) includes both audits and the tests. From the repository root with Node 26.15.0 and Yarn 4.18.1, run the following in Bash.

```bash
set -e
evidence=docs/reports/smart-margin
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-margin-ledger.ts "$out/run"
node --import tsx scripts/bots/smart-margin-switch.ts > "$out/run/switch.json"
node --import tsx scripts/bots/smart-margin-audit.ts > "$out/run/exit-audit.json"
node --import tsx scripts/bots/smart-margin-coverage.ts > "$out/run/coverage.json"
for file in "$out"/run/*
do
  cmp "$file" "$evidence/$(basename "$file")"
done
yarnfile=.yarn/releases/yarn-4.18.1.cjs
node "$yarnfile" vitest run --project unit-scripts tests/unit/scripts/bots/smart-{margin,latency,tempo,arrival}-*.spec.ts
node "$yarnfile" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
```
