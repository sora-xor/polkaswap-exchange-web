# Smart XOR/DAI and the cost of waiting for confirmation

SORA v2 · December 19, 2026 · Development results

**Keep the candidate offline.** The rule recovered 12 openings that [Confirm](../smart-confirm/README.md) missed under delay. Against [Margin](../smart-margin/README.md), the stronger benchmark, it saved two fees but left two more approvals idle. It did not improve drawdown or any of the 14 disjoint results. Both [promotion checks](scorecard.json) failed. The holdout and its metadata remained untouched. No production settings, wallet operations or public releases changed.

## What changed after fees

The daily comparison uses the same 177 overlapping starts, with 117 approvals and 60 refusals. Each 336-hour grant starts with 10 XOR including a 2 XOR fee budget. Refusals remain in cash. Idle means an approved start without a submission. Fills count purchases and sales separately. Cash is the mean change in spendable XOR per scheduled start. Marked change adds a conservative value for unsold DAI. Both include fees. The [complete comparison](comparison.json) includes Latency and Smart v22.

| Execution                      | Rule    | Fills | Idle | Failed first bids | All paid failures | Unsold | Mean cash XOR | Mean marked XOR | Worst drawdown |
| ------------------------------ | ------- | ----: | ---: | ----------------: | ----------------: | -----: | ------------: | --------------: | -------------: |
| Immediate                      | Margin  |   272 |   49 |                 0 |                 0 |      0 |     +0.117898 |       +0.117898 |          4.21% |
| Immediate                      | Confirm |   260 |   53 |                 0 |                 0 |      0 |     +0.115023 |       +0.115023 |          4.21% |
| Immediate                      | Wait    |   264 |   52 |                 0 |                 0 |      0 |     +0.116945 |       +0.116945 |          4.21% |
| One hour late                  | Margin  |    93 |   53 |                13 |                26 |      9 |     −0.039869 |       +0.005414 |          5.93% |
| One hour late                  | Confirm |    71 |   56 |                21 |                34 |      9 |     −0.046068 |       −0.000785 |          5.93% |
| One hour late                  | Wait    |    93 |   55 |                11 |                24 |      9 |     −0.038739 |       +0.006544 |          5.93% |
| One hour late, half sale depth | Margin  |    87 |   53 |                13 |                70 |     15 |     −0.084937 |       −0.006821 |          6.66% |
| One hour late, half sale depth | Confirm |    67 |   56 |                21 |                55 |     13 |     −0.068459 |       −0.003943 |          6.21% |
| One hour late, half sale depth | Wait    |    87 |   55 |                11 |                68 |     15 |     −0.083807 |       −0.005691 |          6.66% |

### Why opening failures fell

The [matched first-bid audit](timing-audit.json) shows the same opening transitions at both delayed depths.

- **Compared with Confirm**, 12 failed purchases became fills. Eleven shared the July 22 quote and one used the June 4 quote. One previously successful July 25 opening became a failure at an earlier hour, and one previously idle start incurred a fee. First-bid failures fell from 21 of 61 to 11 of 62. At half depth those additional positions increased paid sale failures from 34 to 57 and losing round trips from two to six.
- **Compared with Margin**, none of its failed first bids became a fill. Three overlapping June 3 failures became idle and one June 9 idle approval became a failed purchase. Ten earlier failures remained failures, including nine at the same August 3 quote. Both rules had 51 delayed starts with a purchase. The entire aggregate cash advantage of 0.200041225179414652 XOR at each depth came from two fewer charges of 0.100020612589707326 XOR. These are overlapping simulations, not additive wallet returns.

The positive mean cash change relative to Margin was only 0.001130 XOR per delayed start. Deleting all starts that used June 3 at 04:00 UTC on either side reversed that advantage to −0.000575 XOR. Deleting the July 22 07:00 group reversed the full-depth advantage over Confirm from +0.007329 to −0.000256 XOR. The grouped calculation omits paired results without retraining or rerunning the policy.

### What the model actually decided

Of 451 logged opening decisions across the recorded scenarios, 89 reached the new comparison. **None favored waiting under every condition.** The fallback to the already price-qualified order explains the recovered openings. The added fast surplus exception did not activate. This study provides no evidence that the forecast reliably selects when to wait.

Under either delay the 27 comparisons represented seven distinct hours. Thirteen showed a positive cash advantage for waiting at both depths after dropping the best path separately. Only two had any weighted profitable completion from waiting at both depths. None met both sets of requirements. The separate two-reading check for below-target entries remained active.

The July 22 comparison illustrates a limitation. The 07:00 UTC quote had just three disjoint historical paths. On the observed books, submitting 1.175 XOR then filled an hour later, while a new quote at 08:00 would have failed. The short model tried a sale at the first profitable quote and incurred a failed sale, leaving the position unsold. The [actual strategy replay](fills.json) used its own sale timing. For the July 12 disjoint start it sold at 18:00 UTC on July 22 for a net gain of 0.021778 XOR at full depth. At half depth it paid for two failed sales and closed on July 25 at a net loss of 0.203234 XOR. Waiting would have cost just the failed purchase fee in that case. The same earlier purchase can improve or reduce cash depending on exit liquidity.

## Disjoint results

Ten of 14 disjoint starts were approved. Four approvals stayed idle in each main scenario. The new policy and Margin had identical aggregate results across all ten disjoint stresses, and every main cash pair tied. The latest complete development interval ran from December 2 at 07:00 to December 16 at 06:00 UTC. All three main results for that interval were unchanged, with no paid failures or remaining inventory.

| Execution                      | Fills across 14 starts | Paid failures | Mean cash XOR | Mean marked XOR | Worst drawdown | Latest fills | Latest cash XOR |
| ------------------------------ | ---------------------: | ------------: | ------------: | --------------: | -------------: | -----------: | --------------: |
| Immediate                      |                     24 |             0 |     +0.133556 |       +0.133556 |          4.21% |            6 |       +0.763862 |
| One hour late                  |                      9 |             3 |     −0.054770 |       +0.013888 |          5.93% |            2 |       +0.466554 |
| One hour late, half sale depth |                      9 |             6 |     −0.049145 |       +0.018563 |          6.66% |            2 |       +0.442161 |

## How the cost is estimated

The [decision rule](../../../scripts/bots/smart-wait-rule.ts) compares submitting the final, price-qualified standard bid now with checking the same principal an hour later. It only runs on sharp moves. The other branches keep the previous two-reading confirmation for below-target entries, quiet quotes and rapid settlement evidence. An extra fast path can use surplus above the entry target when the historical weighted mean lag is at most five minutes, no known bid failed, the surplus covers a network fee and the clock-adjusted value of that surplus exceeds the projected failure cost. No projected value is credited to the account.

For each comparison, Smart selects earlier moves at least as fast in the same direction from 503 observed books. It chooses them in chronological order, without overlapping their signal and exit windows. Each path ends strictly before the quote. It scales the changes in both pool reserves onto today's pool, then prices both actions on that same path with a common 24-hour deadline. The first profitable whole-lot exit with at most 5% impact is attempted. A failed buy costs a fee. A failed sale costs a fee and leaves the principal locked. Remaining DAI gets no credit in this short cash calculation.

The model tracks terminal spendable XOR, the sum of spendable changes over the hours, paid failures and profitable completions. It blends immediate and delayed outcomes using only known purchase history, retaining the one-hour prior if history is missing. It removes the largest favorable contribution separately for each cash measure. Waiting must retain more than a fee of cash advantage, positive cumulative cash advantage, no extra failures and at least as many profitable completions, with at least one positively weighted completion. Both full and half sale depth must agree. Inconclusive evidence defaults to the already eligible Margin bid.

The [24-hour diagnostic](outcomes.json) independently reprices the event ledger using hourly cash balances. After verifying the decision inputs, it uses the next day's observed books to compare hypothetical actions. It freezes the current target, permits one sale attempt, and cannot predict every future eligibility check. Actual grant results in the [ledger](grants.csv) include fresh signals, later trades, retries and the original liquidation rules over 336 hours. A positive cost of waiting means more cash from submitting now in the short comparison.

## Validation and limits

The [protocol](protocol.md) and decision code were fixed before scoring. No thresholds were adjusted after scoring. The [validation](validation.json) includes 11 chronological folds with at least 862 hours between training and evaluation starts, covering the 336-hour grant, 502 hours of price history and a 24-hour embargo. The selector chose the previous ruleNone variant six times and v22 five times. It never selected Wait. Paired resampling within each panel used 10,000 draws for each block length from one through four. All main disjoint cash differences against Margin were zero. Joint sign flips covered 27 recorded policies, ten scenarios and four outcomes. The family-adjusted cash p-values against v22 at block length one were 0.923 at full delayed depth and 0.884 at half depth.

Both policies kept separate histories in the [execution speed comparison](switch.json). Alternating entire grants starting slow yielded 154 fills and nine failures versus Margin's 150 and 12. Starting fast yielded 193 fills versus 201 with 18 failures each. On the separate [mixed clock](summary.json), fills fell from 178 to 172 and paid failures from 19 to 17. All 91 sale-depth results and 20 intrahour schedules matched Margin. The worst drawdown in the depth sweep remained 12.80%. Further diagnostics cover [clocks](clocks.json), [transitions](transitions.json), [lifecycle](lifecycle.json) and [slippage](slippage.json).

Repeated development use, overlapping windows, older receipt state and the small number of distinct quote hours limit inference. The market panels do not measure real users' execution delays. The 24-hour proxy can penalize a recoverable position and understate the cost of multiple failed sales. These estimates cannot establish future profitability. No holdout data or metadata was accessed.

## Local checks

Both complete replays, both timing-switch runs and both post-score audits reproduced byte for byte. All 3,064 paired controls matched. The 35 new tests, 168 earlier strategy tests and 79 receipt tests passed. Prefix tests changed later execution speeds, liquidity and slippage and inserted observations unknown at the quote. The opening decisions were unchanged. Scoped ESLint and Prettier passed. The focused TypeScript diagnostics matched the existing 370 Substrate errors byte for byte. The project type check remains unresolved. No release build or live order tests were run.

## Reproducing the study

The [input checksums](protocol.sha256) bind the policy, previous evidence and evaluation code. The [evidence manifest](evidence.sha256) includes the separate diagnostics and tests. The runner applies the patch to a temporary copy of the previously verified ledger. Use Bash from the repository root with Node 26.15.0 and Yarn 4.18.1.

```bash
set -e
evidence=docs/reports/smart-wait
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-wait-ledger.ts "$out/run"
node --import tsx scripts/bots/smart-wait-switch.ts > "$out/run/switch.json"
node --import tsx scripts/bots/smart-wait-audit.ts > "$out/run/timing-audit.json"
node --import tsx scripts/bots/smart-wait-outcomes.ts > "$out/run/outcomes.json"
for file in "$out"/run/*
do
  cmp "$file" "$evidence/$(basename "$file")"
done
yarnfile=.yarn/releases/yarn-4.18.1.cjs
node "$yarnfile" vitest run --project unit-scripts tests/unit/scripts/bots/smart-{wait,confirm,margin,latency,tempo,arrival}-*.spec.ts
node "$yarnfile" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
```
