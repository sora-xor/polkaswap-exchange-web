# What is a later Smart exit worth when execution speeds change?

SORA v2 · XOR/DAI · December 18, 2026 · Historical development study

**Keep Smart v22 in place.** Pricing future retries passed seven of eight [predeclared checks](protocol.md). It reduced failures and worst drawdown under steady one-hour inclusion, both with full and half sale liquidity. It also recovered the profitable repeat missed by the [previous candidate](../smart-opportunity/README.md) under alternating delays. One missed exit with a smaller fill haircut erased the benefit of saving several fees. Across ten changing schedules the candidate ended more sessions with unsold DAI and lost spendable XOR relative to v22 on average.

The experiment ran offline. The website, wallet, approvals and live orders are unchanged. The holdout and its metadata were excluded throughout.

## Primary results

Each cell gives **v22 → candidate**. Each of 14 nonoverlapping fortnights starts separately with 10 XOR including a 2 XOR network fee reserve. Four refused launches remain at zero. Cash is the mean change in spendable XOR per opportunity after all fees. Marked change includes conservative executable credit for remaining DAI. Drawdown is the worst within-session decline from a marked peak. Fills, paid failures and sessions ending with DAI are totals.

| Execution                        |              Cash XOR |            Marked XOR |  Worst drawdown |   Fills | Paid failures |  Open |
| -------------------------------- | --------------------: | --------------------: | --------------: | ------: | ------------: | ----: |
| Ordinary                         | +0.281788 → +0.281788 | +0.281788 → +0.281788 |   4.21% → 4.21% | 38 → 38 |         0 → 0 | 0 → 0 |
| One hour late                    | −0.271733 → −0.257444 | −0.063697 → −0.049409 |   6.83% → 6.77% | 11 → 11 |       13 → 11 | 3 → 3 |
| One hour late and half depth     | −0.279918 → −0.261434 | −0.075679 → −0.057196 | 15.14% → 14.15% | 11 → 11 |       13 → 11 | 3 → 3 |
| Alternating fast and slow days   | +0.022680 → +0.029824 | +0.162057 → +0.169202 |   6.83% → 5.85% | 28 → 28 |         6 → 5 | 2 → 2 |
| One hour late with 25 bp haircut | −0.080314 → −0.168088 | −0.014535 → −0.033464 |   6.84% → 6.84% | 13 → 12 |       11 → 12 | 1 → 2 |

Seven sessions lost cash under steady delay for each policy, both at full and half depth. Each had one losing round trip under each stress. With a 25 bp haircut cash losses rose from five to six. No admitted session in the table was idle or pending at the cutoff. All 91 depth-only comparisons tied with worst drawdown of 12.80%. Both policies tied under a forced first-sale failure and the isolated fee increase. The fee increase left nine accepted sessions idle.

**Latest archived fortnight, December 2 at 07:00 through December 16 at 06:00 UTC.** Both earned +0.763862 XOR on six ordinary fills with 2.55% drawdown. One-hour delay returned +0.366533 XOR for both, or +0.342141 with half depth. Across the 20 quote-minute and inclusion combinations, cash tied in 19. A 45-minute delay from the hourly quote cost 0.002403 XOR relative to v22. The second buy fell from 1.2396875 to 1.23296875 XOR. Drawdown tied across all 20, with 82 fills and nine failures for each policy. The previous candidate had 68 fills. These combinations repeat one market path.

## Why the decision changed

The [clock and recovery model](../../../scripts/bots/smart-continuation-rule.ts) observes confirmed successes and paid failures. The latest lag gradually gives way to the session's smoothed average as the observation ages. A fast latest receipt returns the bot to v22. The forecast approximates the next inclusion as immediate or delayed one hour. It has no access to the simulator's hidden schedule.

The rule projects the current pool along matched historical paths from 168 closed hourly prices. It compares submitting now and waiting one hour. Both choices include the future value of a fresh exit after a failure. At an eligible offer with slow weight p, the fast fraction 1 − p settles immediately. The slow fraction settles one step later or pays a failure fee. Only the surviving, unsold fraction continues. Each failure raises the recovery target and reduces the fee budget. The next attempt must follow the receipt. The calculation uses up to 24 hours and values any unfilled position conservatively at the end. Real decisions refresh at each quote. A wait blocks another wait on the next hourly quote.

Shortfall is the positive gap to the current net signed minimum. Waiting requires fewer modeled failures and lower mean and mean squared shortfall. The two shortfall advantages must persist after removing all windows sharing any one source close. The [repeat size](../../../scripts/bots/smart-continuation-size.ts) credits the forecast fast fraction of realized gains against retry and downside provisions. It preserves the 87.2% peak cash floor, original order ceiling and grid, fee budget including a retry, economic minimum, and the full-quote half-depth [liquidity bound](../smart-capacity/README.md). All token calculations use integer base units.

The historical fee per submitted swap was 0.100020612589707326 XOR, including failures. Pool fees were 0.6% buying and 0.600000000000000018% selling. The 5% sale impact limit and 50 bp signed tolerance were unchanged. The default haircut uses all 50 bp. The 25 bp scenario changes only the simulated fill.

[Christensen, Irle and Jürgens](https://arxiv.org/abs/1205.1966) study repeated exercise opportunities with random waiting periods. [Bergault, Hafsi and Sánchez-Betancourt](https://arxiv.org/abs/2602.10798) study delayed trading decisions and outstanding orders. This experiment uses a fixed recovery policy and a two-outcome lag approximation. Neither study validates the lag weights, price paths or investment returns here.

## Costs of waiting

The [branch audit](audit.json) reversed one eligible decision at a time, preserving all earlier receipts and the signed terms. It covers 42 decisions in the named primary scenarios and 35 in the additional timing tests. Later orders follow the candidate and may change. The resulting differences cannot be added across decisions. Of five waits, four improved final cash, including three tests of the same March event.

- **March 22 start.** The model submitted at hour 108 and paid a failed sale fee. The updated forecast left the option to wait at hour 161. Under steady delay this saved 0.100021 XOR and reduced worst drawdown under joint stress from the previous experiment's 14.95% to 14.15%.
- **May 31 start.** In the alternating-day test the last swap took an hour. By hour 229 its forecast had fallen to 30.6 minutes. The candidate retained v22's repeat, worth +0.423851 XOR after fees. With steady delay it avoided the failed repeat and saved one fee.
- **June 28 start.** With a 25 bp haircut the candidate waited at hour 93. Submitting would have sold for 1.228845 XOR before the network fee. A fresh quote at hour 94 had the same minimum but failed on inclusion, as did another at hour 129. That missed sale cost 1.328866 spendable XOR or 0.365019 marked XOR, with DAI still held. This explains the failed acceptance check.
- **July 26 start.** With one-hour delay and half depth, waiting one hour at hour 243 improved net XOR by 0.058724.

## Switching delays

The [clock tests](clocks.json) use the same 14 opportunities each. Phase A starts slow on even UTC epoch intervals and phase B reverses the pattern. The last pair switches once at the session midpoint. Cash and marked differences are candidate minus v22, calculated before rounding.

| Switch interval | Phase      | Cash Δ XOR | Marked Δ XOR | Failures |   Fills |  Open | Worst drawdown |
| --------------- | ---------- | ---------: | -----------: | -------: | ------: | ----: | -------------: |
| 6 hours         | A          |  −0.097773 |    −0.032173 |    8 → 7 | 28 → 27 | 0 → 1 |  5.87% → 5.87% |
| 6 hours         | B          |          0 |            0 |    7 → 7 | 12 → 12 | 2 → 2 |  5.93% → 5.93% |
| 12 hours        | A          |  −0.003547 |    −0.003547 |    5 → 5 | 22 → 22 | 2 → 2 |  5.93% → 5.93% |
| 12 hours        | B          |  +0.013726 |    +0.013726 |  11 → 10 | 17 → 19 | 1 → 1 |  6.83% → 6.83% |
| 24 hours        | A          |  +0.007144 |    +0.007144 |    6 → 5 | 28 → 28 | 2 → 2 |  6.83% → 5.85% |
| 24 hours        | B          |          0 |            0 |    8 → 8 | 15 → 15 | 1 → 1 |  6.69% → 6.69% |
| 48 hours        | A          |  +0.007144 |    +0.007144 |   10 → 9 | 18 → 18 | 2 → 2 |  6.77% → 6.77% |
| 48 hours        | B          |  −0.105586 |    −0.039987 |    5 → 5 | 29 → 28 | 1 → 2 |  5.66% → 5.85% |
| Midpoint        | Slow first |  +0.007144 |    +0.007144 |    8 → 7 | 14 → 14 | 2 → 2 |  6.83% → 5.93% |
| Midpoint        | Fast first |          0 |            0 |    8 → 8 | 30 → 30 | 2 → 2 |  6.77% → 6.77% |

Failures fell from 76 to 71 with 213 fills each, while open positions rose from 15 to 17. Mean cash improved in four schedules, tied in three and declined in three. Equal weighting gives −0.017175 XOR cash and −0.004055 XOR marked relative to v22. All 10 schedules reuse the same prices. The weights do not estimate the frequency of real network conditions.

The [post-study diagnostic](../../../scripts/bots/smart-continuation-diagnostic.ts) checked all ten results again and independently reversed [66 decisions](switches.json). It grouped the decisions by grant, time, observable receipts and decision history. In six of 27 distinct groups, the sign of the cash advantage reversed across schedules. All four waits shared one identical history at March hour 161. Under slow inclusion waiting saved 0.100021 XOR. Under immediate inclusion it sacrificed 1.468845 spendable XOR, or 0.550447 marked XOR.

For that one realized pair of outcomes, waiting would have broken even at a slow probability of **93.6% for cash or 84.6% for marked value**, calculated as the immediate loss divided by the sum of that loss and the slow fee saving. The lag estimate was 88.6% of an hour. That estimate is uncalibrated. The break-even figures use hindsight and never enter the strategy. The example shows why a fresh observation of execution conditions could change the decision.

## Robustness and reproduction

The [ledger](../../../scripts/bots/smart-continuation-ledger.ts) applies a [temporary patch](../../../scripts/bots/smart-continuation-ledger.patch) and reuses the frozen prior study. All 3,064 [paired control rows](grants.csv) matched. The historical panels cover March 1 through September 20 and November 4 through December 16, 2026. They have been used for development before. The rule was fixed before scoring and left unchanged afterward. The four chronological outer comparisons, with 502 hours of prior history, 336 hours of scoring and a 24-hour embargo, tied in all ten scenarios. No model was fit on these folds.

Across 177 overlapping daily starts, 117 were admitted. With steady delay, failures went from 130 to 128. With half liquidity too, they went from 131 to 129. The mean cash improvement in each test appeared in only one of 14 calendar alignments. Under alternating delays daily failures fell from 78 to 71, fills fell from 321 to 302, and losing trips rose from one to two. Mean cash improved from +0.107293 to +0.112061 XOR but marked change fell from +0.172026 to +0.169609. Each policy had one pending order in each of these three daily comparisons. With the 25 bp haircut failures rose from 114 to 125 and open positions from three to nine.

The [summary and input hashes](summary.json) include paired moving-block resampling within panels, seed 20261218, 10,000 draws at each length from one to four. Thirteen primary opportunities are in the older panel and the single recent observation stays fixed. With two-session blocks the middle 95% of mean differences in marked XOR were [0, +0.028577] under delay, [0, +0.032772] with half depth too, [0, +0.014289] for alternating days and [−0.078218, +0.021433] with a 25 bp haircut. These ranges include zero. Repeated tests on familiar data cannot establish future profits.

From the repository root use Bash or Zsh with Node 26, Git and the pinned Yarn release. The diagnostic compares the regenerated clock results with the archived ones before it reverses decisions.

```sh
evidence=docs/reports/smart-continuation
shasum -a 256 -c "$evidence/evidence.sha256" || exit 1
out=$(mktemp -d)
node --import tsx scripts/bots/smart-continuation-ledger.ts "$out/results" || exit 1
node --import tsx scripts/bots/smart-continuation-diagnostic.ts > "$out/results/switches.json" || exit 1
for file in grants.csv fills.json summary.json audit.json clocks.json switches.json
do
  cmp "$evidence/$file" "$out/results/$file" || exit 1
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
  tests/unit/scripts/bots/smart-continuation-*.spec.ts \
  tests/unit/scripts/bots/smart-opportunity-*.spec.ts \
  tests/unit/scripts/bots/smart-cadence-*.spec.ts \
  tests/unit/scripts/bots/smart-capacity*.spec.ts \
  tests/unit/scripts/bots/smart-execution-{capacity,rule,recovery,metrics}.spec.ts \
  tests/unit/scripts/bots/smart-validation-{bootstrap,folds,statistics,replay,stability}.spec.ts
```

All six outputs reproduced byte for byte. The 152 focused tests in 29 suites passed. Tests independently checked the [decisions and receipts](fills.json), deferred sale prices and terminal cash, changes to future books, and exhaustive sizing across 192 synthetic combinations. ESLint and Prettier passed for the new TypeScript. The targeted TypeScript check including both temporary modules reproduced the existing 370 diagnostics in `src/lib/substrate` byte for byte. Type checking remains unresolved.
