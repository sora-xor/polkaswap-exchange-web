# Can Smart v22 accumulate more XOR after fees?

SORA v2 XOR/DAI · Historical validation · December 18, 2026 in Tokyo

**Keep v22 in evaluation.** Compared with v21, it earned an extra 0.018034 XOR per 14-day opportunity in the ordinary replay. One June opportunity accounted for more than that entire advantage. In the last four chronological tests, the difference fell to **0.000444 XOR per 10 XOR**, with 16 swaps and 2.65% worst drawdown for each version. Delayed execution and shallow sale liquidity erased the gains. Neither the new selector nor v22 has earned a production recommendation from this study.

The [original study](../bots-smart-v22-2026-12-18.md) and earlier strategy changes used this history. A fresh split can isolate individual fitting decisions, but cannot erase what the strategy designers already knew. The **reserved forward test is still pending**. No strategy, user limit, wallet or public deployment changed.

[Protocol](protocol.md) · [Full results and split dates](summary.json) · [1,512 exact outcomes](grants.csv) · [Parameter tests](stability.json) · [Checksums](evidence.sha256)

## What the historical record can support

Two archives supply 4,872 hourly observations from March 1 to September 20 and 1,008 from November 4 to December 16, 2026. No session crosses the gap. Each starts with 10 XOR including 2 XOR reserved for fees, a 2 XOR base order and a 3 XOR review ceiling. Each resets after 336 hours. There is no continuous compounded equity curve. A grant is one of these 14-day sessions.

The 177 possible daily starts overlap. Starting at each archive's end and stepping back 14 days yields **14 non-overlapping opportunities**, 13 in the older archive and one in the recent archive. Both versions refused four on impact grounds. These enter the calendar with zero change. All ten accepted grants traded in ordinary conditions. Neighboring grants still share earlier market observations. The prior study's 4,206 hourly starts cannot be treated as 4,206 independent bets.

Cash is the change in spendable XOR. Marked change adds a conservative estimate of executable sale proceeds for remaining DAI, with no credit for blocked exits. Both include modeled fees. Drawdown is the largest decline from a running peak in marked equity inside a single grant. Holding XOR has zero change and zero drawdown in XOR terms. These figures say nothing about the fiat value of XOR.

| Direct execution | Mean XOR per opportunity | Mean XOR per accepted grant | Swaps | Total fees in XOR | Mean drawdown | Worst drawdown |
| ---------------- | -----------------------: | --------------------------: | ----: | ----------------: | ------------: | -------------: |
| Hold XOR         |                        0 |                           — |     0 |                 0 |            0% |             0% |
| Smart v21        |                +0.263754 |                   +0.369256 |    36 |          3.898415 |        2.003% |          4.26% |
| Smart v22        |                +0.281788 |                   +0.394503 |    38 |          4.116599 |        2.034% |          4.21% |

**Concentration check added after the replay.** The June 14 grant contributed +0.255121 XOR of the +0.252471 XOR total difference across 14 fresh allocations. Removing only that grant leaves v22 behind by 0.000204 XOR per remaining opportunity. Six of 14 differences were positive, seven were zero and one was negative. Across all 14 calendar alignments, 13 favored v22. Eight had exactly the same swap count as v21 and an absolute difference below 0.00036 XOR per opportunity. The alignments reuse the same events.

In the most recent complete comparison, December 2 at 07:00 through December 16 at 06:00 UTC, both versions filled six swaps. V22 gained 0.763862 XOR after costs, 0.000958 XOR more than v21. That one window was already visible during development.

## Execution matters more than the version change

The [December 16 fee snapshot](../../../tests/fixtures/bot-trading/xorDaiSmartTen20261216.json) supplies a fixed cost model across the entire archive. It charges 0.100020612589707326 XOR per swap, a pool fee of 0.6% on buys and 0.600000000000000018% on sales, and a 0.5% slippage allowance. Earlier folds therefore assume later-observed costs. The [replay](../../../scripts/bots/smart-validation-replay.ts) uses exact base units, hourly reserves and the production decision clock. The direct case allows same-close execution. Historical reserves cannot prove these quotes would have been available to a live user.

The following means include all 14 opportunities. Losses count grants ending with a negative marked change. An open position is unsold DAI. The same 10 grants passed review in each case.

| Execution                                | v21 marked XOR | v22 marked XOR | v22 cash XOR | v22 swaps | Losses | Open | v22 worst drawdown |
| ---------------------------------------- | -------------: | -------------: | -----------: | --------: | -----: | ---: | -----------------: |
| Direct                                   |      +0.263754 |      +0.281788 |    +0.281788 |        38 |      0 |    0 |              4.21% |
| One-hour inclusion delay                 |      −0.062679 |      −0.063697 |    −0.271733 |        11 |      7 |    3 |              6.83% |
| 50% sale depth                           |      +0.187967 |      +0.187816 |    +0.187816 |        30 |      0 |    0 |              4.34% |
| Network fee up 25% from the second close |      +0.031495 |      +0.031539 |    +0.031539 |         2 |      0 |    0 |              2.76% |
| 14% sale depth                           |      −0.223053 |      −0.223423 |    −0.223423 |        29 |      7 |    4 |             12.80% |
| First sale fails                         |      +0.051838 |      +0.051365 |    −0.091070 |        18 |      3 |    2 |              8.16% |

There were 13 failed attempts with delayed inclusion and nine idle grants after the fee increase. Under the forced sale failure, a positive average mark concealed a cash shortfall. Stress cases are separate counterfactuals with unknown real-world frequencies. The 12.80% observed drawdown cannot bound future losses.

## Four outer tests with three inner tests each

The [selection code](../../../scripts/bots/smart-validation-folds.ts) separates choosing a scoring rule from evaluating it, following [nested cross-validation](https://scikit-learn.org/stable/auto_examples/model_selection/plot_nested_cross_validation_iris.html) with [time-ordered training and a gap](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.TimeSeriesSplit.html). There is no random shuffling.

1. Each row uses the interval from 502 hours before launch through 336 scored closes, including the launch close. The review sees history only through that first close. Purge training rows whose complete information intervals overlap the held-out interval, then leave a further 24 hours free. Start times must be at least 862 hours apart. In the chronological tests only earlier rows qualify.
2. Reserve the last four disjoint grants as successive outer tests. For each, use the three latest eligible disjoint grants for inner validation. Before every inner test, fit each scoring rule on eligible earlier daily rows. Refit the winning rule on all eligible outer training rows and score that one choice on the outer test. An earlier test may enter a later training set once its embargo expires.
3. The candidates are holding XOR and all 18 comparable Smart releases from v5 through v22. V2–v4 lack the required timing support. The [protocol amendment](protocol.md#compatibility-correction-before-scoring) records the aborted attempt. All scored grants use the production clock. When replaying prior transactions to set the launch impact limit, the frozen review uses next-close decisions for v5–v10 and immediate quotes for v11–v22.
4. For cash change c in XOR and drawdown fraction d, the balanced score per scenario is **c + min(c, 0) − 2.5d**. The cautious rule doubles the drawdown charge. Weight direct execution three times and delayed, half-depth and higher-fee execution once each. The third rule considers direct net cash alone. Compare all three rules on balanced inner utility. Prefer balanced, then cautious, then direct on ties. Holding wins a nonpositive policy tie, then the oldest policy wins positive ties. No score rewards trading volume. The 14% depth and failed-sale cases stay out of the objective.

| Outer start, UTC in 2026 | Eligible daily rows | Accepted v22 rows | Accepted in each inner training set | Rule and choice | Chosen gain, XOR | v22 gain, XOR |
| ------------------------ | ------------------: | ----------------: | ----------------------------------- | --------------- | ---------------: | ------------: |
| Aug 9 01:00              |                 105 |                45 | 1, 1, 3                             | Direct v8       |        +0.123007 |     +0.032659 |
| Aug 23 01:00             |                 119 |                59 | 1, 3, 17                            | Direct v8       |        +0.465753 |     +0.412923 |
| Sep 6 01:00              |                 133 |                73 | 3, 17, 31                           | Direct v8       |        +0.785716 |     +0.305566 |
| Dec 2 07:00              |                 169 |               109 | 45, 59, 73                          | Balanced v13    |        +1.014719 |     +0.763862 |

**The procedure never picked v22.** Some inner fits had just one accepted row. The daily training rows also overlap. These are historical simulations of how a selector would behave if the entire menu had been available at each date. The original development of those policies used later data. Fixed v21 and v22 appear alongside the selector as comparisons and were never refitted.

| Across the four tests | Mean direct XOR | Worst direct drawdown | Mean delayed marked XOR | Worst delayed drawdown | Mean half-depth marked XOR | Worst half-depth drawdown |
| --------------------- | --------------: | --------------------: | ----------------------: | ---------------------: | -------------------------: | ------------------------: |
| Fixed v21             |       +0.378308 |                 2.65% |               −0.045282 |                  4.99% |                  +0.309390 |                     2.83% |
| Fixed v22             |       +0.378752 |                 2.65% |               −0.045147 |                  4.99% |                  +0.309754 |                     2.83% |
| Nested selection      |       +0.597299 |                 3.52% |               −0.252921 |                  9.01% |                  +0.221538 |                    22.22% |

## Sensitivity to splits and repeated searches

**Combinatorial purged cross-validation.** Following [López de Prado, chapter 12](https://www.oreilly.com/library/view/advances-in-financial/9781119482086/b_01.xhtml), group the 14 primary grants into seven successive pairs. Hold out every combination of two groups, giving 21 splits. Apply the same interval purge and gap on both sides. Fit the balanced objective to the surviving 2–8 primary grants per split, including 1–8 accepted by v22. Allocate successive test occurrences of each group to six complete paths. Every group appears once per path. Training here can include later dates. These paths reuse observations and describe sensitivity only.

| Path | Direct marked XOR | Delayed marked XOR | Half-depth marked XOR |
| ---- | ----------------: | -----------------: | --------------------: |
| 1    |         +0.238347 |          −0.029366 |             +0.079225 |
| 2    |         +0.222324 |          −0.039125 |             +0.064008 |
| 3    |         +0.145719 |          −0.069087 |             −0.089609 |
| 4    |         +0.237306 |          −0.070084 |             −0.004712 |
| 5    |         +0.294960 |          −0.022040 |             −0.331910 |
| 6    |         +0.219917 |          −0.076340 |             +0.058554 |

**Selection bias.** The [statistical checks](../../../scripts/bots/smart-validation-statistics.ts) use the 14 disjoint marked returns relative to holding XOR. [Bailey and colleagues' combinatorially symmetric cross-validation](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf) ranks the 18 variants by unannualized Sharpe on each of 3,432 oriented seven-versus-seven splits. The probability of backtest overfitting (PBO) here measures how often the training winner ranks below the median in the complementary half. Split a vote evenly among tied winners, use midranks and omit undefined ranks. Each scenario had 73 missing individual ranks on each side, with all 3,432 splits usable. These diagnostic halves share lookbacks and have no embargo. PBO concerns selecting from this menu. It cannot estimate an individual's chance of losing money.

The [Deflated Sharpe Ratio](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf) (DSR) compares v22 to the expected best Sharpe under a zero-skill model using cross-policy Sharpe dispersion, skewness and Pearson kurtosis. All 18 policies had defined full-sample ratios. Counts above 18 are sensitivity assumptions about independent attempts. The search history is incomplete, versions are correlated and the observations may be serially dependent. Interpret the values as diagnostics only.

| Scenario   | Tied training winners | PBO strict / including median | v22 Sharpe | DSR 18 | DSR 21 | DSR 100 | DSR 1,000 | DSR 10,000 |
| ---------- | --------------------: | ----------------------------: | ---------: | -----: | -----: | ------: | --------: | ---------: |
| Direct     |                 1,807 |               10.69% / 10.69% |      0.752 | 99.13% | 98.95% |  95.27% |    82.04% |     61.26% |
| Delayed    |                   547 |               47.57% / 47.57% |     −0.296 |  2.56% |  2.36% |   1.11% |     0.40% |      0.16% |
| Half depth |                     6 |               13.81% / 14.36% |      0.686 | 14.23% | 10.20% |   0.11% |    <0.01% |     <0.01% |

**Paired moving-block bootstrap.** Resample v22 and v21 together, including refusals, preserving the order within blocks and never crossing the archive gap. The [implementation](../../../scripts/bots/smart-validation-bootstrap.ts) uses [Künsch's block approach](https://doi.org/10.1214/aos/1176347265), seed 20261218 and 10,000 draws per block length. One grant is the independent-draw control. The recent panel contains a single grant and stays fixed in every draw. The table shows the 2.5th and 97.5th percentiles for the mean v22 minus v21 marked difference, converted from normalized returns to XOR per 10 XOR. Every interval contains zero. These resampled ranges cannot measure risk in an unseen market regime.

| Block length in grants |                 Direct |                Delayed |             Half depth |
| ---------------------: | ---------------------: | ---------------------: | ---------------------: |
|                      1 | [−0.000832, +0.054799] | [−0.003138, +0.000044] | [−0.000705, +0.000161] |
|                      2 | [−0.000525, +0.054503] | [−0.003132, +0.000044] | [−0.000716, +0.000182] |
|                      3 | [−0.000486, +0.054444] | [−0.003132, +0.000044] | [−0.000716, +0.000159] |
|                      4 | [−0.000257, +0.054143] | [−0.003127, +0.000039] | [−0.000716, +0.000158] |

## Does a small parameter change break the result?

The [stability test](../../../scripts/bots/smart-validation-stability.ts) reruns 24 isolated variations, changing one condition at a time. The cash floor moves by ±1 and ±10 basis points (bp), the opening delay threshold by ±5 and ±25 bp, the shock limit by ±2 and ±10 bp, both repeat windows individually by ±2 and ±12 hours, and the exit taper onset by ±5 and ±25 bp. The 5% maximum sale impact stays fixed. These checks do not search for a replacement setting.

**Increasing the cash floor from 87.2% to 87.3% produced seven cash losses** among the 117 accepted daily starts at ordinary depth. The variant had four losing round trips, three grants with unsold DAI and 6.08% worst drawdown. The control had zero losses and 4.22% worst drawdown on that calendar. Lowering the floor by just 1 bp cut swaps from 456 to 446. The smaller disjoint calendar missed all seven losses. These daily starts overlap, so the seven losses may reflect repeated exposure to the same events.

| Sale depth         | Accepted starts per variation | Mean cash change range, XOR | Grants with cash losses | Worst drawdown range |
| ------------------ | ----------------------------: | --------------------------: | ----------------------: | -------------------: |
| Ordinary, daily    |                           117 |      +0.335452 to +0.387536 |                     0–7 |           4.22–6.08% |
| Ordinary, disjoint |                            10 |      +0.366717 to +0.395398 |                       0 |           4.18–4.23% |
| 43%, daily         |                           117 |      +0.095609 to +0.102950 |                      15 |           6.20–6.28% |
| 14%, daily         |                           117 |      −0.346948 to −0.281732 |                      76 |         12.70–12.90% |

These means use accepted grants only. At 14% depth every variation left at least 41 of 117 daily grants with unsold DAI. In the latest historical grant, 95 of the 96 combinations of variant and quote minute had six swaps. The higher cash floor had four at minute 15. Four timing offsets within one grant give no additional independent history.

## Reserved forward sample

The [original manifest](../bots-smart-v22-forward-manifest.json) fixes v20, v21, v22, both cost schedules and all scenarios. The [initial receipt](../bots-smart-v22-forward-initial.json) covers 501 of 502 warmup closes and zero scored closes. The 672 scored hourly closes run from **December 17, 2026 at 17:00 UTC through January 14, 2027 at 16:00 UTC**. No partial returns were evaluated. Overlapping forward studies should remain uninspected until this comparison is complete.

After the interval ends, follow the [capture and review procedure](../../bots-super-smart-forward.md#resume-the-frozen-v22-study). The [scoring guard](../../../scripts/bots/smart-validation-holdout.ts) checks the date, manifest, source files, original page prefix, ordered evidence digest and complete receipt. It invokes the frozen evaluator and publishes a single local report without overwriting an existing report. This guards the documented workflow. Anyone with direct filesystem access could bypass it. Keep the source and completed report with their digests.

Compare cash after fees against v21, v20 and holding XOR in each of the two disjoint full grants. Report drawdown, open DAI, failed sales, stress cases and fees even if the direct case is profitable. The two seven-day observations are prefixes. They add no independent grants. Two favorable forward grants would still leave too little evidence for automatic promotion. Any later tuning on this interval would require an entirely new reserved interval.

## Reproduction and checks

Use Node 26 and the pinned Yarn release at the repository root. The [historical CLI](../../../scripts/bots/smart-validation.ts) verifies the recorded protocol and 46 manifest inputs before and after replay. The archived reserve panels are hashed separately. The tests pin both panel hashes. The historical commands do not need an indexer, forward prices or a wallet.

```sh
evidence=docs/reports/smart-validation-v22
shasum -a 256 -c "$evidence/evidence.sha256"
out="$(mktemp -d)"
node --import tsx scripts/bots/smart-validation.ts "$out/study"
node --import tsx scripts/bots/smart-validation-stability.ts > "$out/stability.json"
cmp "$out/study/summary.json" "$evidence/summary.json"
cmp "$out/study/grants.csv" "$evidence/grants.csv"
cmp "$out/stability.json" "$evidence/stability.json"
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts tests/unit/scripts/bots/*smart*.spec.ts
```

In the JSON results drawdowns and bootstrap returns are fractions. The raw CSV uses basis points for drawdown and exact XOR amounts. The stability file uses percentages for drawdown. The historical replay reproduced the full outcome CSV and all study metrics. The second stability run matched byte for byte. Independent calculations agreed on the nested choices, all 21 split selections, PBO and the 18-trial DSR.

All 203 tests across 17 Smart research suites passed, including 49 validation tests. The validation suites exercise the purge boundary, changed future labels, combinatorial coverage, exact fee arithmetic, resampling and sealed scoring with synthetic evidence. Targeted lint and formatting passed. Scoped TypeScript checking reported 370 existing errors in the vendored Substrate code. The diagnostic output was identical with the previous research imports alone. No runtime change or release was made.
