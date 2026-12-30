# Smart XOR/DAI after a failed exit

SORA v2 · Development study · December 18, 2026

**Keep Smart v22 unchanged.** Sizing the first buy for delayed recovery cut five of ten opening orders. It prevented no additional failed swaps versus the [previous opening rule](../smart-opening/README.md). The worst drawdowns still reached 6.83% with one hour of delay and 15.14% when sale liquidity also halved. Both scenarios left three positions open. The new rule passed three of eight economic checks and failed both recovery checks.

The most useful finding came from repricing the unsold DAI. During **671 of 680 hours** after failed sales in the combined stress, the entire lot fit the 5% impact limit but would have sold for less than its cost after fees. Depth blocked the whole sale for five hours. Of the four quotes that covered cost, three would have failed the signed minimum after one hour. Smart submitted the one that settled.

This was one frozen offline experiment using previously studied development data. The holdout and its metadata were untouched. No website, wallet permissions or live trading code changed.

## What changed

The [model](../../../scripts/bots/smart-trapped-model.ts) first finds the [previously permitted size](../../../scripts/bots/smart-opening-size.ts). For that inventory it solves the integer constant-product equation for a hypothetical first profitable sale at half liquidity. Both network fees, pool charges, the haircut and one base unit of surplus must be covered. It then applies paired changes in XOR and DAI reserves from the preceding 168 closed hours to that book. The 143 overlapping paths retain price and liquidity changes together. Each begins with a signed sale and a one-hour delay.

A failed sale spends a fee. The next attempted exit must cover that fee too. A receipt hour cannot also launch the next sale. Across all paths, S counts hours between the first paid failure and full recovery, capped at 24 hours per path. B counts those hours in which a whole sale breaches the impact limit or lacks the fees to proceed. Successful opening sales contribute zero hours. S divided by 143 is the empirical restricted mean duration under this stress. The overlapping paths supply scenarios, with no assumption of independent trials or calibrated probabilities.

For the first buy, let R be the available cash above the 87.2% post-purchase floor after the buy fee, F the sale fee and M = 143 × 24. The [frozen rule](protocol.md) sets the following upper bound, rounding down again to an admissible order on the existing grid.

```text
q ≤ floor((M R − S F) / (M + B))
```

The two allowances cover a fraction of one fee and a fraction of principal proportional to time without whole-sale capacity. All token calculations use integer base units. The original minimum order, impact and fee limits, quote rechecks, repeat sizing and submission of all eligible sales stay in force. Only actual attempts incur fees. The sizing rule sees neither later prices nor the simulated execution schedule.

The design draws on [execution costs in automated markets](https://arxiv.org/abs/2307.03499) and [restricted mean survival time](https://pmc.ncbi.nlm.nih.gov/articles/PMC5114026/). The sizing formula and stress assumptions are specific to this study.

## Where time and money went

The [duration ledger](durations.csv) starts an episode at the first paid failed sale receipt and ends it at full disposal or exclusive session expiry. A repeat failure or partial sale keeps the episode open. Each hourly or receipt mark lasts until the next observation. Zero credit means Smart could assign no executable liquidation proceeds. A positive partial quote counts separately. The decision model's B is broader because it only considers whole sales.

All three policies had the same five episodes in each primary delay test. Eight failed sales led to two recoveries and three positions still held at expiry. Exposure for the latter is a lower bound. None of these hours had positive partial credit.

| Session start in 2026 | Observed hours after failure | Outcome        | Hours without credit at half liquidity |
| --------------------- | ---------------------------: | -------------- | -------------------------------------: |
| March 22              |                          227 | Open at expiry |                                      5 |
| May 31                |                          101 | Sold           |                                      0 |
| June 28               |                          206 | Open at expiry |                                      0 |
| July 12               |                           56 | Sold at a loss |                                      0 |
| August 9              |                           90 | Open at expiry |                                      0 |
| Total                 |                          680 | 3 unresolved   |                                      5 |

A separate [post-score audit](../../../scripts/bots/smart-trapped-attribution.ts) reconstructed receipts and marks for all 60 accepted runs across the two clocks and three policies. For each exposed hour, it priced an independent whole sale, including the purchase, buy fee, paid sale failures, pool charges, haircut and final fee. If that covered cost it checked the next hour against the signed minimum. These hypothetical sales cannot be combined into a trading path. The audit reads later books and is isolated from decisions. It requires one unsplit position in the affected runs and checks the remaining fee budget.

| Disjoint hourly outcomes           | One hour late | One hour late at half liquidity |
| ---------------------------------- | ------------: | ------------------------------: |
| Whole sale above 5% impact         |             0 |                               5 |
| Fits but below cost                |           676 |                             671 |
| Covers cost but clock unavailable  |             0 |                               0 |
| Covers cost but would miss minimum |             3 |                               3 |
| Covers cost and would settle       |             1 |                               1 |

The [same audit](attribution.json) sums the positive difference between paid cost and conservative liquidation credit over exposed hours. This measures the depth and duration of deficits in XOR-hours. The previous and new rules recorded 225.918 → 225.907 at full liquidity and 243.761 → 243.718 at half liquidity. These small reductions left recovery time unchanged. The [predeclared test](protocol.md) required less exposure, zero-credit time or unresolved inventory without worsening the other measures in each scenario.

**Why the largest loss remained.** For the March 22 start the model projected 53 failures in 143 paths. All 53 remained unresolved at 24 hours. Of 1,272 exposed hours, 138 lost whole-sale capacity. Averaging over every path gave a cap of 1.098729 XOR, above the previously approved 1.075 XOR. The rule therefore left the order intact. Five hours of zero credit were enough for the worst drawdown even though they represented less than 1% of all exposure under combined stress. All five observed episodes lasted longer than the projection horizon.

There is also a hard cash constraint. With 10 XOR and the archived fee F, a buy and two failed exits would require q ≤ 1.28 − 3 F = 0.979938162230878022 XOR to preserve 8.72 XOR cash. The existing economic minimum is 10 F = 1.000206125897073260 XOR. No permitted size meets both conditions under that scenario. The 87.2% check applies immediately after buying. It cannot guarantee the same cash floor through repeated failures, and marked drawdown also depends on the later peak.

## After-fee outcomes

Each cell shows **v22 / previous opening rule / new rule** across 14 disjoint two-week starts. Each began with 10 XOR including 2 XOR for network fees. Four launch refusals stayed in cash at zero change. Mean cash excludes unsold DAI. Mean marked change adds executable liquidation credit. Drawdown is measured from the marked peak within each session. Each submitted attempt cost 0.100020612589707326 XOR, including failures. Pool charges were 0.6% on buys and 0.600000000000000018% on sales. Signed tolerance and default simulated haircut were 50 basis points.

| Execution                      |           Mean cash change in XOR |         Mean marked change in XOR |        Fills | Failed swaps |           Worst drawdown |
| ------------------------------ | --------------------------------: | --------------------------------: | -----------: | -----------: | -----------------------: |
| Immediate                      | +0.281788 / +0.281788 / +0.280445 | +0.281788 / +0.281788 / +0.280445 | 38 / 38 / 38 |    0 / 0 / 0 |    4.21% / 4.21% / 4.21% |
| One hour late                  | −0.271733 / −0.264588 / −0.265156 | −0.063697 / −0.056553 / −0.057376 | 11 / 11 / 11 | 13 / 12 / 12 |    6.83% / 6.83% / 6.83% |
| Late at half liquidity         | −0.279918 / −0.265629 / −0.266081 | −0.075679 / −0.061390 / −0.062090 | 11 / 11 / 11 | 13 / 11 / 11 | 15.14% / 15.14% / 15.14% |
| Alternating fast and slow days | +0.022680 / +0.022680 / +0.021643 | +0.162057 / +0.162057 / +0.160765 | 28 / 28 / 28 |    6 / 6 / 6 |    6.83% / 6.83% / 6.83% |
| First sale forced to fail      | −0.091070 / −0.091070 / −0.091767 | +0.051365 / +0.051365 / +0.050413 | 18 / 18 / 18 | 10 / 10 / 10 |    8.16% / 8.16% / 8.07% |

All ten accepted starts stayed active in these tests. No primary swaps remained pending. The [receipts](fills.json) show that the earlier repeat policy accounts for all fewer failures versus v22. Under delay, failed purchases fell from five to four at full liquidity and from five to three at half liquidity. The eight failed sales were unchanged. Ordinary total fees fell from 4.116599 to 4.115780 XOR versus the previous rule. The smaller positions earned less after those fees in all five resized sessions. There were no newly idle starts to remove.

**Most recent development fortnight, December 2 at 07:00 through December 16 at 06:00 UTC.** The opening amount fell from 1.179921875 to 1.16484375 XOR. Six immediate fills returned +0.755395 XOR versus +0.763862 previously, both with 2.55% drawdown. Delayed execution returned +0.358572 versus +0.366533. Delay with half liquidity returned +0.434801 versus +0.442161 previously and +0.342141 for v22. This single period cannot establish expected returns.

## How stable were these results?

The two panels covered March 1 to September 20 and November 4 to December 16, 2026. The [runner](../../../scripts/bots/smart-trapped-ledger.ts) pinned the protocol, decision inputs and previous archives. It reproduced all 3,064 control rows and all 3,064 previous candidate rows. The [paired ledger](grants.csv) and [summary](summary.json) retain the ten named scenarios, rejected starts, liquidity and timing tests. No settings were changed after scoring. The extra hourly attribution was developed afterward to diagnose the result.

- **Chronological checks.** The four later tests used eligible earlier starts separated by the 502-hour lookback, 336-hour session and 24-hour embargo. There was no model fit. Across those four starts immediate mean cash slipped from +0.378752 to +0.375036 XOR. The new rule passed the ordinary loss counts, 25 bp delayed haircut and worst depth-sweep checks. It failed ordinary and later-period cash, both sustained delays and alternating-day execution.
- **Influence of March.** Removing the first start reduces the delayed worst drawdown from 6.77% to 6.72% versus the previous rule, and from 6.66% to 6.62% with half liquidity. Cash still fell by 0.000612 and 0.000487 XOR per start respectively. No additional failures were prevented.
- **Overlapping starts.** Of 177 daily starts, 117 passed review. Ordinary mean cash fell from +0.254726 to +0.229945 XOR, fills from 456 to 451 and worst drawdown rose from 4.22% to 6.08% versus the previous rule. All 14 calendar alignments underperformed v22 on immediate cash. Full-depth delay produced 126 failures and 5,636 hours after failed exits for both offline rules. With half liquidity, both produced 119 failures and 5,644 hours. The worst observed wait was 306 hours for each clock. The alternating-day case worsened from 71 to 77 failures, 2,862 to 2,988 hours exposed and 10 to 13 unresolved episodes. One swap remained pending on each of these three daily scenarios. These sessions share market hours.
- **Liquidity and timing.** Across 91 immediate sale depths, the worst drawdown decreased from 12.80% to 12.77%. Drawdown improved at 26 depths, but cash fell at 75 and fills at six. Of 20 recent intrahour tests, cash fell in 19 and tied in one. Fills and failures were unchanged. Drawdown fell in eight, tied in eleven and rose from 2.53% to 2.54% with immediate settlement at minute 45.
- **Speed changes.** Across [ten alternating clocks](clocks.json), the new and previous rules each recorded 213 fills and 74 failures. Average cash moved from −0.029464 to −0.030523 XOR. Across [337 one-time accelerations](transitions.json), both recorded 6,787 fills and 2,114 failures. Average cash moved from −0.003200 to −0.004391 XOR. All 11 eligible exits coinciding with acceleration settled immediately. The [separate sale audit](audit.json) compares 76 submitted sales with deliberately withholding each one. No discretionary wait was used for scoring.
- **Resampling.** The original paired moving-block procedure used seed 20261218, 10,000 draws per length from one to four sessions and separate contiguous panels. At length two the central 95% of resampled differences in mean **marked** XOR versus v22 were [−0.002301, −0.000605] for immediate execution, [−0.001228, +0.020864] for delay and [+0.006150, +0.028052] for delay with half liquidity. The apparent advantage in the last case is inherited from the previous repeat policy. This resampling cannot remove selection bias from repeated use of the same historical sessions.

A future experiment should test whether the expected price recovery can pay the fixed fee burden before committing capital. Here, five failed-sale episodes are too few to estimate recovery beyond one day reliably. Fitting a cutoff to the March loss or these particular waits would make the comparison less credible.

## Reproduction

Use Node 26, Git and the pinned Yarn release from the repository root in Bash or Zsh. The ledger uses private temporary copies and refuses an existing destination. The diagnostic reads the checked archives.

```sh
set -e
evidence=docs/reports/smart-trapped
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-trapped-ledger.ts "$out/run"
node --import tsx scripts/bots/smart-trapped-attribution.ts > "$out/run/attribution.json"
for f in grants.csv durations.csv fills.json summary.json audit.json clocks.json transitions.json attribution.json
do
  cmp "$out/run/$f" "$evidence/$f"
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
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

All eight files reproduced byte for byte. All 231 focused tests across 44 suites passed. Checks covered exact trailing-window reconstruction, perturbing future books and hidden execution conditions, retry fee rounding, the last possible settlement, repeated failures, partial exits and all 3,570 duration rows. ESLint and Prettier passed for the new source and tests. The targeted TypeScript check including the patched ledger reproduced the 370 existing diagnostics in `src/lib/substrate` byte for byte. Type checking still fails.
