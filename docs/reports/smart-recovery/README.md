# Smart XOR/DAI before committing capital

SORA v2 · Development evidence · December 18, 2026

**Keep Smart v22 unchanged.** The new rule cut the worst combined-stress drawdown from 15.14% to 6.46%. It also left five of ten approved sessions completely idle. With immediate execution it reduced mean after-fee cash gain from 0.281788 to 0.167649 XOR. It passed five of eight economic checks and two of six additional checks. Historical evidence does not support a general improvement or live use.

The holdout and its metadata remained untouched. The experiment used the two existing development panels. It changed no live strategy, website, wallet, approval or network configuration. The [protocol](protocol.md) and the scoring sources were hashed before running the historical comparisons. No thresholds or candidate decisions were changed afterward.

## Performance on the disjoint starts

Each cell compares **v22 → recovery candidate**. Cash and marked changes are means in XOR per 10 XOR starting balance including the four refusals. Fills and failures are totals. Drawdown is the worst marked peak-to-trough decline.

| Execution                      |      Mean cash change |    Mean marked change |   Fills | Paid failures |  Worst drawdown |
| ------------------------------ | --------------------: | --------------------: | ------: | ------------: | --------------: |
| Immediate                      | +0.281788 → +0.167649 | +0.281788 → +0.167649 | 38 → 18 |         0 → 0 |   4.21% → 4.21% |
| One hour late                  | −0.271733 → −0.136926 | −0.063697 → −0.006724 |  11 → 6 |        13 → 7 |   6.83% → 6.57% |
| Late with half sale liquidity  | −0.279918 → −0.134359 | −0.075679 → −0.006643 |  11 → 6 |        13 → 6 |  15.14% → 6.46% |
| Alternating fast and slow days | +0.022680 → +0.063265 | +0.162057 → +0.124808 | 28 → 17 |         6 → 2 |   6.83% → 6.57% |
| First sale forced to fail      | −0.091070 → −0.004134 | +0.051365 → +0.064525 |  18 → 9 |        10 → 5 |   8.16% → 8.16% |
| Immediate at 14% depth         | −0.223423 → −0.081120 | −0.223423 → −0.081120 | 29 → 15 |         0 → 0 | 12.80% → 12.80% |

The [preceding 24-hour model](../smart-trapped/README.md) produced +0.280445 XOR with immediate execution, −0.265156 with delay and −0.266081 under both stresses. Its worst delayed drawdowns were 6.83% and 15.14%. The [earlier opening rule](../smart-opening/README.md) preserved v22 immediate gains and reduced failed purchases. It is the comparison for isolating the new rule's incremental effect below.

**Latest development fortnight, December 2 at 07:00 through December 16 at 06:00 UTC.** Six immediate fills earned +0.763862 XOR with 2.55% worst drawdown, matching v22 and the opening rule. Delay returned +0.366533 XOR, also unchanged. With half liquidity and delay, two fills returned +0.442161 XOR versus +0.342141 for v22. The opening rule already achieved that gain. All 20 intrahour cases matched v22 on cash, fills, failures and worst drawdown.

## Why failures and drawdown changed

**The March position got smaller.** At the March 22 start, the opening rule bought at hour 97 for 1.075 XOR. The new rule passed over that quote and bought at hour 98 for 1.0125 XOR. When delayed, the two purchases delivered 5.196648 and 4.900074 DAI. Both had the same two failed sale receipts and still held DAI at expiry. At 5% impact a whole sale needs a DAI reserve at least 19 times the lot. Required reserves fell from 98.736306 to 93.101399 DAI. The smallest observed half-depth book after the first failure was 94.452303 DAI. Five hours with no executable credit became zero, and the worst combined drawdown fell to 6.46%. Both entry timing and size changed.

**The drop in paid failures came from fewer attempts.** In each sustained delay test, the opening rule had fills in seven starts and paid only failure fees in three. The new rule had fills in four, paid only failure fees in one and skipped five. On the four starts with fills under both policies, failures and fills were unchanged. For the combined stress, total cash on those four improved by 0.062500 XOR and total marked value by 0.008288 XOR. The five failures avoided versus the opening rule all came from starts the new policy skipped. The other two versus v22 were already avoided by the repeat policy. Without March the combined-stress worst drawdown still changed from 6.66% to 5.85%, with different participation.

**Immediate gains suffered even on common starts.** The five starts active under both rules earned 0.780742 XOR less in total, with six fewer fills. The five omitted starts had all earned positive returns under immediate execution. Total fees dropped from 4.116599 to 1.950507 XOR. Lower turnover saved fees but sacrificed more proceeds.

### Inventory and economic recovery

The [accounting checks](checks.json) cover all positions. Under either sustained delay, total time holding DAI fell from 878 to 635 hours versus the opening rule. Time after a failed sale fell from 680 to 534 hours. That change includes different participation. The longest position still lasted 266 hours. Of three post-failure episodes, one fully recovered its cost and two were still open. A complete sale at a loss is tracked separately.

The [corrected hourly attribution](attribution.json) separates signed terms from hypothetical settlement. The previous report's 671 hours were below-cost **quotes** under combined stress. Of these, 11 could not be submitted on the clock, 146 would have missed the minimum, 510 would have settled below cost and four could have covered it. For the new rule, 531 of 534 exposure hours had a below-cost signed minimum. Seven were unavailable, 120 would have gone stale, 401 would have settled below cost and three would have covered it. Of the other three, two would have gone stale and one settled profitably. These independent repricings use subsequent books only after scoring. They cannot be summed into a realizable strategy.

### Overlapping starts

Of 177 daily starts, 117 passed launch review. These comparisons use the **opening rule → recovery candidate**.

| Scenario             | Starts with fills | Fee-only starts | Idle starts | Open at expiry | Paid failures | Holding hours | Hours after failed sales |
| -------------------- | ----------------: | --------------: | ----------: | -------------: | ------------: | ------------: | -----------------------: |
| Immediate            |          117 → 49 |           0 → 0 |      0 → 68 |          0 → 0 |         0 → 0 | 7,707 → 3,172 |                    0 → 0 |
| One hour late        |           50 → 19 |         67 → 30 |      0 → 68 |         18 → 6 |      126 → 51 | 7,069 → 2,144 |            5,636 → 1,661 |
| Late, half liquidity |           50 → 19 |         67 → 30 |      0 → 68 |         21 → 6 |      119 → 45 | 8,078 → 2,144 |            5,644 → 1,661 |
| Alternating days     |           91 → 38 |         26 → 11 |      0 → 68 |         10 → 1 |       71 → 22 | 8,151 → 2,830 |              2,862 → 473 |

The candidate spent fees without a fill on 30 of the 49 delayed starts where it attempted to trade. The earlier rule did that on 67 of 117. That rate increased from 57.3% to 61.2%. Restricting comparison to the 19 starts with fills in both rules saves one failure with delay and zero with delay plus half liquidity. A session can be trapped without any paid sale failure. At 14% depth, nine candidate positions were still open at expiry with zero post-failure hours. The previous duration-based candidate had 46 such positions.

## What changed

The earlier forecast started from an imagined profitable sale. This [projection](../../../scripts/bots/smart-recovery-model.ts) starts before every qualifying purchase, including repeats. It can produce a paid failure without a fill, a profitable or losing sale, an unsold lot or a partial sale with a residual balance. Each path runs to the last observable quote of the current session, up to 336 hourly observations. The previous model stopped after 24 hours of exposure.

For each admissible order, use the last 503 closed reserve observations. Take all complete paths spaced one day apart, working back from the latest possible endpoint. Rebase the paired reserves to the live decision book. Earlier closes seed the sale signals. There are seven origins at a full 336-hour horizon. More origins fit a shorter remaining session. These paths overlap and cannot be treated as independent observations.

The four branches, in [forecast record](fills.json) order, are immediate full liquidity, immediate half sale liquidity, one hour of delay with full liquidity, and one hour of delay with half sale liquidity. A projected purchase first has to meet its signed minimum. For a filled purchase, sale limits depend on position age, trend, current impact, time remaining and previous fees. The projection uses the existing Smart sale targets, accounts for earlier sales depleting the pool, and never credits a failed attempt as an exit. The last mark gives credit only for a currently executable amount. A profitable recovery in the forecast needs a full disposal at a strictly positive net change. The observed inventory ledger also counts exact break-even disposals as recovering cost.

The [sizing rule](../../../scripts/bots/smart-recovery-rule.ts) evaluates the original admitted order, the smallest economic grid size and the largest size that would leave 87.2% of peak cash after the buy fee and another failed sale. Duplicate and ineligible sizes drop out. The original approval and all price, liquidity, fee and inventory checks still apply. No submission can be resized after signing. This cash allowance cannot guarantee protection through multiple failures.

Each path gives a terminal marked change N after fees, a largest positive deficit L against paid cost, cumulative deficit A in XOR-hours and held hours T. With sale fee F and starting capital C, the comparison uses

```text
U = N − (A + T F) / 336 − L² / C
```

The last two terms penalize long and deep deficits. They do not debit the replay wallet. Integer arithmetic retains the common scale through comparison. The two depths receive equal weight. Delayed execution receives weight (observed hours of lag + ½) / (settled orders + 1). The first order gives the clocks equal weight. No future latency, fee change or sale-depth stress is supplied to the sizing rule.

For each smaller size, subtract the ceiling's utility on the same paths, then omit the most favorable paired origin. Switch sizes only if the remaining total improvement is positive. The largest such improvement wins. Skip the purchase when even removing the worst origin leaves nonpositive mean net change for **every** size in **every** branch. This deliberately permissive abstention rule can accept orders with negative average utility. It gives the original Smart signal the benefit of uncertainty. The branch frequencies, weights and utility are experimental design choices, with no claim of calibrated probabilities or optimality.

[Cartea, Drissi and Monga](https://arxiv.org/abs/2307.03499) study liquidity-dependent execution costs, and [Bergault, Hafsi and Sánchez-Betancourt](https://arxiv.org/abs/2602.10798) model stochastic execution delays. The specific decision rule here was defined in the [frozen protocol](protocol.md). Neither paper establishes a return for XOR/DAI.

## What the replay measures

- Each of the 14 disjoint two-week starts resets to 10 XOR including 2 XOR for fees. Four refused reviews stay in cash. Recorded fee per submitted attempt is 0.100020612589707326 XOR in the ordinary case. Embedded pool charges are 0.6% on purchases and 0.600000000000000018% on sales. Signed tolerance and the default simulated haircut are 50 basis points. Sale impact remains capped at 5%. The higher-fee and smaller-haircut scenarios retain their earlier definitions.
- Cash change includes only spendable XOR. Marked change adds conservative liquidation credit. An unsold position can depress cash without an equivalent realized loss. Drawdown is the worst decline from the marked peak within a session. A fill is one executed leg. A completed round trip may require multiple sales.
- The [inventory ledger](inventory.csv) starts the clock at the purchase receipt and ends at complete disposal or exclusive expiry. Partial sales keep the clock running. A failed sale starts a separate clock. Repeated failures share one episode. Open durations are lower bounds. Time with zero liquidation credit and time with positive credit for only a partial sale are disjoint. Time underwater compares paid cost, realized proceeds and current executable credit.
- Only sessions with a fill count as trading. A session without a fill can be idle, pending or charged a failure fee. A failed purchase while flat is charged to the next position if acquired. A losing disposal closes the position without recovering its full cost.
- The two development panels cover March 1 through September 20 and November 4 through December 16, 2026. The latest development observation is December 16 at 06:00 UTC. All paired controls and both earlier candidate ledgers must reproduce across 3,064 rows each. The 177 daily starts and 14 alignments overlap. They check sensitivity to start dates and do not increase the independent sample to 177.

## Execution and validation limits

**Live interruptions.** The [lifecycle study](lifecycle.json) applies nine schedules independently to the first purchase and first sale of each strategy across all 14 starts. The [simulator](../../../scripts/bots/smart-recovery-lifecycle.ts) distinguishes signing-time fee and quote checks, send uncertainty, paid inclusion failures and late canonical receipts. An unsent cancellation costs zero. An ambiguous broadcast has unknown terminal cash, marks and drawdown. The 90-second timer wins a tie. A later receipt updates balances without restoring automatic signing. For comparison, the main one-hour delay stress lets the bot continue after each receipt. Neither experiment supplies real-world probabilities of interruptions.

The candidate submitted five first purchases and five first sales in the immediate reference. Rejecting each first sale before broadcast left the purchased DAI open in all five cases. With an on-time paid sale failure, four positions eventually closed. When the same failed sale was confirmed after the stop, all five remained open. Next-hour purchase repricing followed by late reconciliation produced four fills and one paid failure, with worst drawdown reaching 8.18%. There are 504 rows including refusals and starts with no target. These are isolated interventions on an hourly archive. They cannot reconstruct actual second-by-second book changes, wallet prompts, node outages, routing or user-initiated restarts.

**Forecast quality.** The separate [post-score diagnosis](calibration.json) compares the first submitted purchase in each of four clocks with actual simulated outcomes. For delay with half sale liquidity the estimated failure fraction was 20.7% and one of five purchases failed. The estimated fraction of profitable disposals was 36.7% and two of five achieved one. With immediate execution the estimate was 71.5% and all five first purchases achieved a profitable disposal. These are five selected entries in each case. Similar averages under delay do not establish calibration or generalization.

The separate [order check](../../../scripts/bots/smart-recovery-calibration.ts) found an important weakness. The original rule compares cash with the entire set of admissible sizes before making its relative size choice. In March the approved 1.075 XOR alternative had a positive projected total of 0.090659 XOR in one branch after dropping its worst origin. The selected 1.0125 XOR lot failed that same test in all four branches. The new audit requires the **selected lot** to qualify on its own and flags that order in all four clocks. This additional check failed. It was introduced after scoring and did not change the frozen candidate or any trade. Any future candidate using it to block execution needs separate evaluation. No return is claimed for a modified policy.

**Chronology and multiple comparisons.** The [validation archive](validation.json) compares the candidate, seven earlier trials and v22. Each chronological choice can use only starts whose 502-hour lookback, 336-hour grant and 24-hour embargo clear the test boundary. A diagnostic selector maximized the worst paired cash improvement over immediate, delayed and combined stress. It retained v22 in all 11 eligible folds. Across the last four disjoint starts, immediate mean cash was +0.190965 XOR for the new rule versus +0.378752 for v22.

The [sign-reversal analysis](../../../scripts/bots/smart-recovery-validation.ts) applies the same sign to each contiguous block across 320 candidate, scenario and metric comparisons. Against v22 the combined-stress failure reduction had an unadjusted upper-tail fraction of 0.015625 and a simultaneous fraction of 0.042969 for single-session blocks. The latter rose to 0.101563 with pairs and 0.75 with whole panels. The corresponding adjusted fractions for combined-stress cash were 0.855469, 0.960938 and 0.75. There are only four possible whole-panel sign assignments. Sign symmetry and independent blocks are unverified assumptions. The menu covers seven identifiable prior trials and this experiment. Earlier and undocumented searches remain outside the adjustment. A [review of selection bias in empirical asset pricing](https://academic.oup.com/rfs/article/33/5/1879/5758275) gives context for the multiple-testing concern.

The original paired moving-block analysis also remains in the [summary](summary.json), with 10,000 draws for each block length one through four and seed 20261218. For length two, central 95% resampled differences in mean marked XOR versus v22 ranged from −0.21194 to −0.02898 for immediate execution and +0.02202 to +0.12688 under combined stress. Ordinary cash fell across all 14 calendar alignments. Combined-stress cash improved across all 14. These descriptive comparisons come from repeatedly examined data.

**Other stresses.** Across 91 immediate depth settings, fills fell in all 91. Worst drawdown improved in 19 and held steady in 72. Mean cash fell in 62. Across [ten alternating schedules](clocks.json), average cash improved from −0.030442 to +0.028459 XOR versus v22, with 118 fills versus 213. Across [337 single accelerations](transitions.json), it fell from −0.002963 to −0.021204 XOR, with 3,154 fills versus 6,839. The candidate submitted all seven eligible exits exactly at acceleration. The [sale audit](audit.json) separately reverses 61 eligible submissions to assess waiting. Only the audit withholds a sale. No primary swaps were pending.

The original checks passed for immediate loss counts, sustained delay with and without half liquidity, delay with a smaller haircut, and worst depth-sweep drawdown. Ordinary cash, later-period ordinary cash and alternating-day execution failed. Only daily worst drawdown and daily losing trips passed the six extra checks. The two sustained-recovery checks failed because participation deteriorated. The historical gains under stress do not justify activation.

## Reproduce the evidence

From the repository root with Node 26, the pinned Yarn release and Git, use Bash or Zsh. The [runner](../../../scripts/bots/smart-recovery-ledger.ts) applies the research patches to private temporary copies. It refuses to overwrite its destination. The second command reads completed traces for the separate diagnosis.

```sh
set -e
evidence=docs/reports/smart-recovery
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-recovery-ledger.ts "$out/run"
node --import tsx scripts/bots/smart-recovery-calibration.ts "$out/run/fills.json" > "$out/run/calibration.json"
for name in grants.csv inventory.csv fills.json summary.json checks.json validation.json \
  audit.json attribution.json lifecycle.json clocks.json transitions.json calibration.json
do
  cmp "$out/run/$name" "$evidence/$name"
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
  tests/unit/scripts/bots/smart-recovery-*.spec.ts \
  tests/unit/scripts/bots/smart-trapped-*.spec.ts \
  tests/unit/scripts/bots/smart-opening-*.spec.ts \
  tests/unit/scripts/bots/smart-speed-*.spec.ts \
  tests/unit/scripts/bots/smart-continuation-*.spec.ts \
  tests/unit/scripts/bots/smart-opportunity-*.spec.ts \
  tests/unit/scripts/bots/smart-cadence-*.spec.ts \
  tests/unit/scripts/bots/smart-capacity*.spec.ts \
  tests/unit/scripts/bots/smart-execution-{capacity,rule,recovery,metrics}.spec.ts \
  tests/unit/scripts/bots/smart-validation-{bootstrap,folds,statistics,replay,stability}.spec.ts
```

The two runs reproduced all 12 data files byte for byte. All 291 tests in 54 focused suites passed, including independent checks of 8,400 inventory records and 480 receipt histories. Shortening the market at the first decision, changing later prices, changing hidden sale liquidity, accelerating settlement and injecting failures preserved the initial decision. ESLint and Prettier passed for the new sources and tests. Targeted TypeScript checks including the two patched modules reproduced the comparison baseline's 371 diagnostics byte for byte. This baseline includes the existing storage and execution fixtures, which bring in one pool codec error alongside 370 errors in the Substrate dependencies. Type checking remains unresolved. No public release or wallet action was attempted.
