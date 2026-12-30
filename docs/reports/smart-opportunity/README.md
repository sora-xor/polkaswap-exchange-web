# What does a missed Smart exit cost?

SORA v2 · XOR/DAI · December 18, 2026 · Historical development study

**Keep Smart v22 in place.** The candidate passed six of eight [checks fixed before replay](protocol.md). With one-hour delays and half sale liquidity, it avoided two paid failures, reduced worst drawdown by 0.19 percentage points and retained an extra 0.018483 XOR per opportunity. It still lost money on average under that stress. With alternating delays it missed a profitable trade, taking mean spendable XOR from a gain to a loss. No changes were made to the app, signed orders or live bots. The holdout and its metadata stayed untouched.

## After-fee results

Each cell shows v22 → candidate across the same 14 nonoverlapping fortnights. Differences use unrounded values. Each starts separately with 10 XOR including 2 XOR reserved for network fees. Four declined launches count as zero. Cash is the mean change in spendable XOR. Marked change includes conservative liquidation credit for DAI. Drawdown is the worst decline from a marked peak within any session. Fills, paid failures and sessions ending with DAI are totals.

| Execution                          |              Cash XOR |            Marked XOR |  Worst drawdown |   Fills | Paid failures |  Open |
| ---------------------------------- | --------------------: | --------------------: | --------------: | ------: | ------------: | ----: |
| Ordinary                           | +0.281788 → +0.281788 | +0.281788 → +0.281788 |   4.21% → 4.21% | 38 → 38 |         0 → 0 | 0 → 0 |
| One hour late                      | −0.271733 → −0.260280 | −0.063697 → −0.052245 |   6.83% → 6.83% | 11 → 11 |       13 → 12 | 3 → 3 |
| One hour late and half sale depth  | −0.279918 → −0.261434 | −0.075679 → −0.057196 | 15.14% → 14.95% | 11 → 11 |       13 → 11 | 3 → 3 |
| One hour late with 25 bp haircut   | −0.080314 → −0.068840 | −0.014535 → −0.003061 |   6.84% → 6.84% | 13 → 13 |       11 → 10 | 1 → 1 |
| Alternating immediate and one hour | +0.022680 → −0.003287 | +0.162057 → +0.136090 |   6.83% → 6.83% | 28 → 26 |         6 → 6 | 2 → 2 |

The two failed checks were the strict drawdown improvement under delay alone and preservation of cash and marks under alternating delays. Each policy lost spendable XOR in seven primary sessions under delay and seven under joint stress, with one losing round trip in each test. No accepted session in the table was idle. No orders were pending at those cutoffs. Both policies tied throughout the 91 depth tests with a worst drawdown of 12.80%. Higher fees alone left nine admitted sessions idle for both. A forced first-sale failure also gave identical results.

**December 2 at 07:00 through December 16 at 06:00 UTC** was the latest archived fortnight. Ordinary execution was unchanged at +0.763862 XOR, six fills and 2.55% drawdown. One-hour delay earned +0.366533 with 2.51% drawdown for both. Adding half depth earned +0.342141 for both. Across 20 combinations of quote minute and inclusion delay, the candidate tied on cash in 13 and earned less in seven. Those seven reduced drawdown from 2.55% to 2.51%. Total fills fell from 82 to 68, failures stayed at nine and worst drawdown stayed at 8.16%. These are repeated clocks on one market path.

## What waiting changed

For each of 63 scored sales, the [audit](../../../scripts/bots/smart-opportunity-audit.ts) reran the session with only that decision reversed. Both branches used the same earlier orders, sale size, signed minimum, fees and market. Later decisions followed the candidate, so cash differences include subsequent trades and the use of the one permitted wait. Each counterfactual is local to its decision. **Do not sum them.**

The [attribution table](attribution.json) gives submit-now minus wait in XOR. A positive difference is the cost of waiting. The [independent calculation](../../../scripts/bots/smart-opportunity-attribution.ts) reprices each signed minimum and hypothetical receipt from historical reserves. It compares short-term marks only when both have observations exactly two hours later. All 36 hourly decisions and seven of 27 additional timing decisions qualified. Fourteen others had earlier observations and six had different timestamps across branches. All 63 have session-end comparisons.

| Hourly decision | Decisions | Chosen action ahead at two hours | Ahead at session end | Tied at end | Behind at end |
| --------------- | --------: | -------------------------------: | -------------------: | ----------: | ------------: |
| Wait            |         9 |                                8 |                    4 |           2 |             3 |
| Submit          |        27 |                                7 |                   12 |           6 |             9 |

The two-hour comparison uses marked equity. At the end, cash and marks agree on the direction of each difference. These counts reuse the same events under several stresses. The nine additional waits in the timing tests were cash-neutral by session end.

- **March 22 start, hour 108.** Waiting appeared to save 0.100021 XOR after two hours. With a constant one-hour delay the next sales at hours 113 and 161 both failed. Forcing submission at hour 108 paid one failure but preserved the option to wait at hour 161. By the end, the early wait had cost one extra fee. This reversal also appeared with the 25 bp haircut and alternating delays. The v22 control has no discretionary wait, so it also paid two failures under constant delay. With half liquidity too, the candidate paid one failure against v22's two.
- **July 26 start, hour 243.** Waiting one hour increased net cash by 0.060317 XOR under delay and 0.058724 with half depth. Submitting immediately would have filled. Filtering out likely failures alone cannot explain this improvement.
- **December 2 start, hour 2.** Under delay, submitting earned 0.263060 XOR more by session end than forcing a wait. The candidate kept the profitable v22 exit that the [previous timing experiment](../smart-cadence/README.md) had missed.

## Where sizing helped and hurt

In the May 31 session at hour 229 the repeat order would have failed under steady delay. Skipping it saved 0.100020612589707326 XOR. Under alternating latency, v22 instead bought with 1.221640625 XOR and sold six hours later for a net gain of 0.423851 XOR. The candidate skipped that repeat too. That single missed gain outweighed the July improvement. The previous purchase delay was a poor predictor once execution sped up.

In December with a quote on the hour and 30 minutes to inclusion, the second buy fell from 1.2396875 to 1.15140625 XOR. Net profit on that round trip fell from 0.276912 to 0.245752 XOR and the next round trip disappeared. At 60 minutes the smaller buy still failed. Smaller orders can limit exposure while leaving the same failure fee.

## Decision model

[Cont and Kukanov](https://arxiv.org/abs/1210.1625) study execution choices under fees and uncertain fills in order books. [Bergault, Hafsi and Sánchez-Betancourt](https://arxiv.org/abs/2602.10798) model stochastic delays and pending trades across exchanges. The following integer approximation is specific to this experiment. Neither paper establishes its profitability.

The [rule](../../../scripts/bots/smart-opportunity-rule.ts) activates after a completed purchase took over five minutes. Let d be that lag as a fraction of an hour, capped at one. A fast purchase resets it. The rule takes up to 83 pairs of successive hourly returns from the latest 168 closes, matching the current preceding move within, above or below the signed 50 bp band. It rescales the quoted constant-product pool by each relative price path using integer square roots. Pairs use disjoint returns but can share closes and are dependent.

For either action let V be sale proceeds or conservative residual value after fees. Unsold DAI gets at most its basis including paid sale failures. A blocked or unfunded whole sale gets zero in this estimate. With M equal to the currently signed sale minimum less its fee, shortfall is **L = max(0, M − V)**. The rule gives weight d to one-hour inclusion and 1 − d to immediate inclusion. It waits only if modeled failures, mean L and mean L² all fall, and both shortfall advantages survive dropping any one matched path. This checks sensitivity to individual paths. It cannot establish statistical confidence. A wait discards the quote. The next decision starts fresh. Staged and stressed sales and the last six hours are protected.

For repeat buys let R be cash remaining above 87.2% of peak after the buy fee and estimated retry provisions. Let T be the average of the five largest adverse two-hour changes among the latest 48, expressed as a fraction. The constraint **q + ceil(q × d × T) ≤ R** gives **q ≤ floor(R / (1 + d × T))** in base units. The largest eligible v22 grid size must also fit the original proposal, fee budget, economic minimum and [half-depth liquidity bound](../smart-capacity/README.md) on the full DAI quote. Provisions reduce sizing room. Only incurred fees reduce cash.

The simulator charges 0.100020612589707326 XOR per attempt including failures, with pool fees of 0.6% buying and 0.600000000000000018% selling. It keeps the 5% sale impact limit and 50 bp signed minimum tolerance. The default fill haircut is also 50 bp, leaving little room for adverse movement. The 25 bp test changes only the simulated fill. Delay schedules, future liquidity and receipt outcomes stay hidden at decision time. The model approximates a single attempt over two hours and cannot capture all later retries, actual broadcast delays or changes in liquidity.

## Robustness and limitations

One policy and its checks were frozen before scoring. The [ledger](../../../scripts/bots/smart-opportunity-ledger.ts) verifies prior sources and applies the [replay](../../../scripts/bots/smart-opportunity-ledger.patch) and [study](../../../scripts/bots/smart-opportunity-study.patch) patches to temporary copies only. All 3,064 v22 control rows matched their archived counterparts. The [paired sessions](grants.csv) include stress variations on the same prices. The [summary](summary.json) records eligibility, drawdowns, outcomes and input hashes. The [decision traces](fills.json) and [branch outcomes](audit.json) retain exact values.

The historical panels span March 1 to September 20 and November 4 to December 16, 2026. Each launch uses its opening close and 502 preceding hours. For the four chronological outer tests, purging the review and 336-hour session plus a 24-hour embargo left 105, 119, 133 and 169 eligible earlier daily starts. The rule was fixed throughout, with no fitting or selection inside the folds. Outer aggregate outcomes tied in all ten scenarios. These dates have already informed development. This exercise provides no independent test of future profitability.

Of 177 overlapping daily starts, 117 were admitted. Delay alone cut failures from 130 to 126 and improved mean cash from −0.153507 to −0.150489 XOR. With half depth too, failures fell from 131 to 126 and mean cash went from −0.182676 to −0.179114. Alternating delays reduced failures from 78 to 66 and worst drawdown from 8.49% to 7.54%, while fills fell from 321 to 268 and mean cash from +0.107293 to +0.092943. Both policies had one unresolved order in each of these three daily comparisons. Pending orders received no proceeds beyond the cutoff.

Mean cash improved in six of 14 calendar alignments under steady delay, both with and without reduced depth. The other eight tied. Under alternating delays, one improved, one tied and 12 worsened. The paired moving-block bootstrap resampled within panels 10,000 times per block length from one to four, with seed 20261218. Thirteen primary sessions were in the older panel. The single recent session stayed fixed. With two-session blocks the middle 95% of resampled mean marked differences in XOR were [0, +0.027214] under delay, [0, +0.032772] with half depth too, and [−0.090825, +0.012925] under alternating delays. These ranges include zero. The summary stores returns normalized by 10 XOR.

The main unresolved issue is the value of keeping a later exit available. The two-hour model misses the effect of spending a single deferral early. The repeat limit also assumes the last delay will persist. A subsequent study should price those two future choices explicitly before replay. No parameter was adjusted after these results.

## Reproduce locally

Use Node 26, Git and the pinned Yarn release from the repository root in Bash or Zsh. The separate attribution check reads the archived results after verifying their hashes. The comparison below checks those results against a fresh run.

```sh
evidence=docs/reports/smart-opportunity
shasum -a 256 -c "$evidence/evidence.sha256" || exit 1
out=$(mktemp -d)
node --import tsx scripts/bots/smart-opportunity-ledger.ts "$out/results" || exit 1
node --import tsx scripts/bots/smart-opportunity-attribution.ts > "$out/results/attribution.json" || exit 1
for file in grants.csv fills.json summary.json audit.json attribution.json
do
  cmp "$evidence/$file" "$out/results/$file" || exit 1
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
  tests/unit/scripts/bots/smart-opportunity-*.spec.ts \
  tests/unit/scripts/bots/smart-cadence-*.spec.ts \
  tests/unit/scripts/bots/smart-capacity*.spec.ts \
  tests/unit/scripts/bots/smart-execution-{capacity,rule,recovery,metrics}.spec.ts \
  tests/unit/scripts/bots/smart-validation-{bootstrap,folds,statistics,replay,stability}.spec.ts
```

All five outputs reproduced byte for byte. The 128 focused tests in 24 suites passed. They cover truncated and shocked future books, forced decisions, receipt and fee reconciliation, the eight acceptance checks and exhaustive sizing across 84 synthetic cases. ESLint and Prettier passed on the new TypeScript. The targeted TypeScript check including the temporary copies reproduced the existing 370 diagnostics in `src/lib/substrate` byte for byte. Type checking remains unresolved.
