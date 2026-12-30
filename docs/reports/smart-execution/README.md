# Smart execution risk on SORA v2 XOR/DAI

December 18, 2026 in Tokyo · Offline research · 10 XOR per 14-day session

**Keep v22 unchanged.** Both proposed policies reduced the worst drawdown after a forced first sale failure from 8.16% to 5.93%. Both lost more spendable XOR than v22 under one-hour inclusion delays. The second policy preserved ordinary gains but increased the worst observed drawdown under simultaneous delay and half sale liquidity from 15.14% to 16.12%. Neither met the full improvement criteria.

The forward holdout was excluded from the work. The experiments used the development history through December 16 at 06:00 UTC. No policy was deployed or added to the wallet. The second proposal followed the first failure and is exploratory. These results cannot establish future profitability.

[Initial plan](protocol.md) · [Recovery plan](recovery.md) · [Initial results](initial.json) · [Recovery results and sources](summary.json) · [Grant outcomes](grants.csv) · [Trade receipts](fills.json) · [Liquidity bounds](capacity.csv)

## Results after costs

Each cell gives **mean change in spendable XOR / worst within-session drawdown**. The 14 primary opportunities do not overlap. Four failed the common impact review, leaving cash unchanged. Each session resets to 10 XOR including the 2 XOR fee reserve. Unsold DAI contributes zero to spendable XOR. Drawdown uses conservative marked equity. Do not sum these results into one trading account.

| Scenario                               |                V22 | Reserve and early exits | Recovery after disruption |
| -------------------------------------- | -----------------: | ----------------------: | ------------------------: |
| Direct                                 |  +0.281788 / 4.21% |       +0.262465 / 4.12% |         +0.281788 / 4.21% |
| One-hour delay                         |  −0.271733 / 6.83% |       −0.299169 / 6.83% |         −0.305474 / 7.81% |
| One-hour delay, 25 bp of slippage used |  −0.080314 / 6.84% |       −0.109878 / 6.84% |         −0.114223 / 7.82% |
| 50% sale depth                         |  +0.187816 / 4.34% |       +0.073247 / 4.25% |         +0.187816 / 4.34% |
| 25% sale depth                         | −0.111702 / 12.80% |      −0.103085 / 12.58% |        −0.124519 / 12.80% |
| 14% sale depth                         | −0.223423 / 12.80% |      −0.246765 / 12.65% |        −0.224325 / 12.80% |
| Delay and 50% sale depth               | −0.279918 / 15.14% |      −0.299087 / 15.14% |        −0.305580 / 16.12% |
| First sale fails                       |  −0.091070 / 8.16% |       −0.057635 / 5.93% |         −0.087505 / 5.93% |
| Network fees rise 25% after launch     |  +0.031539 / 2.76% |       +0.030973 / 2.75% |         +0.031539 / 2.76% |

The one-hour test left three positions open under every rule. Even including estimated liquidation, the respective mean changes were −0.063697, −0.092654 and −0.097439 XOR. V22 had 13 failed transactions and seven cash-losing grants. The first candidate had 12 failures and nine cash-losing grants. The second had 13 failures and eight cash-losing grants. Fewer failed submissions alone did not protect balances.

In ordinary trading, v22 and recovery both completed 38 swaps with no losses or open positions. The first candidate completed 34, with no losses on the primary calendar. In the most recent complete historical session on December 2–16, v22 and recovery both earned 0.763862 XOR over six swaps. The first earned 0.721727 over four. Among 20 combinations of quote minute and inclusion delay on that same session, recovery improved four, tied 14 and worsened two. Those combinations reuse one price path.

### Why the two approaches failed

- **Reserve and early exits.** The [sizing rule](../../../scripts/bots/smart-execution-rule.ts) solves for the largest allowable purchase on the existing integer grid. For principal q, estimated impact i and adverse delay fraction d, the additional cash reserve is q(i+d)/(1+i), bounded above by a sale fee and below by the observed delay fraction of that fee. This follows from the change in XYK retention when depth halves. After buying, the rule compresses the discretionary sale premium as observed delay or pool contraction increases. The pool reserve product separates a change in liquidity from a move along a constant-product curve. A lower premium can surrender a profitable later sale. With half depth, sizing alone earned 0.17207 XOR per opportunity and exit changes alone earned 0.07341, compared with 0.18782 for v22.
- **Recovery after disruption.** The [second rule](../../../scripts/bots/smart-execution-recovery.ts) leaves the first purchase alone. After a slow receipt, earlier realized profit must cover the elapsed fraction of two fees and a quarter of any new principal. On retry, the price target may absorb one sunk fee. The ledger charges every failure. The final two blocked-sale slices balance fixed fee per token when both would fit after depletion. This trades realized losses for earlier recovery in some cases. With a forced first sale failure, swaps rose from 18 to 22 and losing round trips rose from one to five. At 14% depth across overlapping daily starts, losing trips fell from 35 to 21 but open positions rose from 41 to 55. Equalizing the slices can also lower the immediately executable mark.
- **Depth sweep.** Across 91 integer depths from 10% to 100%, the first candidate lowered worst drawdown at 87 depths and raised it at two. Mean spendable XOR was worse at 63 depths. Recovery lowered worst drawdown at zero depths, tied 79 and worsened 12. The 12.65% maximum for the first candidate applies only to this sweep without delay.

### Evidence against selecting a new rule

The [historical calendar](../smart-validation-v22/README.md) contains 13 primary grants in the older panel and one in the recent panel. The four chronological outer dates retain the 502-hour lookback, 336-hour scoring window and 24-hour gap. The audit found 105, 119, 133 and 169 eligible earlier daily starts. These policies are fixed. None was fitted on those starts or selected inside a fold. The outer dates had already informed prior research.

Across those four dates, mean direct cash fell from +0.378752 to +0.333967 XOR for the first candidate and was unchanged for recovery. The initial sizing policy also produced seven cash losses in the 117 admitted daily sessions that the smaller disjoint sample missed. Recovery failed to improve mean delayed cash in any of the 14 calendar alignments. The 177 daily opportunities include 60 refusals and overlap heavily.

Paired moving-block resampling keeps the two panels separate and the single recent observation fixed. Results include 10,000 draws for each length from one to four grants, seed 20261218. With two-grant blocks, the middle 95% range for the first candidate's change in **marked** XOR versus v22 was [−0.033081, −0.005294] under direct execution and [−0.075512, −0.000566] with delay. Recovery's delayed range was [−0.076627, 0]. Removing any one primary grant left both candidates behind on mean delayed cash. These are resampled histories with little independent information. No third policy was fitted to rescue a failed comparison.

## A limit on dynamic sizing

The [capacity calculation](../../../scripts/bots/smart-execution-capacity.ts) is a separate mathematical diagnostic. It uses the exact 19 ordinary v22 buys as reference orders, without simulating another policy. The constant-product relation and the distinction between proportional and fixed costs follow [Angeris and colleagues](https://arxiv.org/abs/2204.05238). The following bound assumes a common pre-sale pool for all pieces with no replenishment except for the trader's own DAI sales.

Let X and Y be the initial sale reserves in XOR and DAI base units, K = XY, and Q the DAI inventory. Each sale can add at most Y/19 to the current DAI reserve under the 5% limit. After n sales, clearing Q requires Y ≥ Q/h where h = (20/19)ⁿ − 1. Before fees the combined proceeds are at most

**KQ / [Y(Y + Q)] ≤ K h² / [Q(1 + h)].**

For each allowed number of sales, invert the slippage and sell fees with upward rounding to obtain the gross amount needed to recover principal, purchase fee, each sale fee and optionally a failed fee. This gives a minimum required K. As principal and signed DAI rise that minimum cannot fall. Binary search on the finest v22 grid therefore gives an optimistic upper bound on principal. Openings permit up to three sales. Repeats permit one. A zero rules out a full break-even exit under these assumptions. A positive result still needs an executable quote, a favorable price and all other approvals.

| Retained sale liquidity | Original size passes the bound | Smaller economic size possible | No economic size |
| ----------------------: | -----------------------------: | -----------------------------: | ---------------: |
|                    100% |                             19 |                              0 |                0 |
|                     50% |                             19 |                              0 |                0 |
|                     25% |                             12 |                              0 |                7 |
|                     14% |                              9 |                              0 |               10 |
|                     10% |                              2 |                              2 |               15 |

At 14% depth the ten infeasible orders included all nine repeat purchases. At 10% depth the August 18 opening of 1.179921875 XOR had a best-case ceiling of 1.066640625 XOR, or 1.02515625 after budgeting one failed fee. The depth here is hypothetical and cannot be known at the original purchase. Different sale prices between pieces or new liquidity change the bound. A smaller order cannot always pay the fixed fees. This calculation grants no trading permission.

## Implementation and verification

The [offline runner](../../../scripts/bots/smart-execution.ts) uses the original buy review and a [hashed research patch](../../../scripts/bots/smart-execution-ledger.patch) applied to a temporary TypeScript copy. The unmodified version supplies every baseline. Disabling both interventions must reproduce the original ledger exactly on the primary tests. The 84 shared control records must equal the earlier archive, including refusals. The first attempted verification caught the different ordering of two scenarios. Restoring the archive order fixed the comparison without changing either rule. All results and receipts of the initial study were reproduced after adding recovery.

The fixed December 16 cost snapshot uses 0.100020612589707326 XOR per swap, 0.6% purchase fee, 0.600000000000000018% sale fee and a signed 0.5% slippage tolerance. The standard delayed simulation charges all 50 bp upon inclusion, so even a small adverse move can cause a paid failure. The alternative charges 25 bp without changing the signed threshold. The quote-time 5% ceiling does not guarantee the same impact at inclusion. Actual market and network behavior can differ.

The CSV labels are control for v22, reserve and exit for the two initial component checks, combined for the initial fixed candidate and recovery for the second experiment. The two JSON summaries refer to those same component checks. Bootstrap numbers are normalized returns. Multiply them by 10 to recover XOR per session. The source and results can be checked locally with Node 26 and Git installed.

```sh
evidence=docs/reports/smart-execution
shasum -a 256 -c "$evidence/evidence.sha256"
out="$(mktemp -d)"
node --import tsx scripts/bots/smart-execution.ts "$out/replay"
for file in summary.json initial.json fills.json grants.csv
do
  cmp "$out/replay/$file" "$evidence/$file"
done
node --import tsx scripts/bots/smart-execution-capacity.ts > "$out/capacity.csv"
cmp "$out/capacity.csv" "$evidence/capacity.csv"
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts tests/unit/scripts/bots/smart-execution*.spec.ts tests/unit/scripts/bots/smart-validation-{statistics,folds,bootstrap,replay}.spec.ts
```

All 65 targeted tests passed, including the complete historical replay and byte comparisons, future-data truncation, grid optimality, the fixed-fee inversion and the 5% capacity boundary. The scoped TypeScript comparison included the privately patched ledger and returned the same 370 existing Substrate diagnostics as the baseline. Targeted ESLint and Prettier checks passed. [Checksums](evidence.sha256) cover both plans, code, tests and archived results.
