# Smart XOR/DAI execution timing and position sizing

SORA v2 · December 18, 2026 · Development replay

**Keep Smart v22 unchanged.** A new position limit and timing rule cut the worst drawdown with delayed trades and half sale liquidity from 15.14% to 6.66%. Skipping a single March position accounts for the entire improvement in that maximum. The rule also missed profitable trades, including the first eligible purchase in December. It passed four of ten [checks against the previous experiment](comparison.json). The code runs offline. The holdout, wallet and deployed site were untouched.

## Results on 14 disjoint starts

The table compares [anchor](../smart-anchor/README.md), the previous research model, with the new [timing rule](protocol.md). Each start gets a fresh 10 XOR. The two XOR columns show mean net changes per start after fees. Spendable XOR excludes unsold DAI. Marked XOR includes a conservative sale valuation. Drawdown is the worst peak-to-trough decline in marked value within any start. Fills and paid failures count individual transactions.

| Execution                               |         Spendable XOR |            Marked XOR |   Fills | Failures |        Drawdown |
| --------------------------------------- | --------------------: | --------------------: | ------: | -------: | --------------: |
| Immediate                               | +0.206905 → +0.070333 | +0.206905 → +0.070333 | 24 → 14 |    0 → 0 |   4.21% → 3.91% |
| One hour late                           | −0.157106 → −0.112422 | −0.024635 → −0.043764 |  10 → 5 |   10 → 5 |   6.83% → 6.77% |
| One hour late, half sale liquidity      | −0.158147 → −0.099134 | −0.028301 → −0.031426 |  10 → 5 |    9 → 7 |  15.14% → 6.66% |
| Alternating delay                       | +0.077957 → +0.047556 | +0.143557 → +0.047556 | 21 → 10 |    4 → 2 |   6.83% → 3.91% |
| Half sale liquidity                     | +0.175406 → +0.053598 | +0.175406 → +0.053598 | 22 → 10 |    0 → 0 |   4.34% → 4.02% |
| Quarter sale liquidity                  | −0.021013 → −0.025402 | −0.021013 → −0.025402 | 23 → 13 |    0 → 0 | 12.80% → 12.80% |
| 14% sale liquidity                      | −0.159711 → −0.105319 | −0.159711 → −0.105319 | 24 → 15 |    0 → 0 | 12.80% → 12.80% |
| Higher fees                             |         +0.031539 → 0 |         +0.031539 → 0 |   2 → 0 |    0 → 0 |      2.76% → 0% |
| First sale fails                        | +0.006091 → −0.054474 | +0.072962 → +0.014184 |  15 → 9 |    8 → 5 |   8.16% → 5.93% |
| One hour late, 25 bp settlement haircut | −0.154771 → −0.024163 | −0.021938 → −0.024163 |  10 → 6 |   10 → 4 |   6.84% → 6.78% |

[Smart v22](summary.json) earned +0.281788 spendable XOR with 38 immediate fills and no idle starts. It lost 0.271733 XOR under sustained delay and 0.279918 with the additional liquidity shock. Both delayed scenarios had 11 fills and 13 paid failures. The new model failed four of the eight economic checks against v22 and four of the six [earlier checks](checks.json) against the opening model.

## What happened at the quote

- **Liquidity.** The [integer limit](../../../scripts/bots/smart-timing-capacity.ts) works backward from a 5% sale impact ceiling through both purchase rounding steps. It tests all 502 recent reserve moves with half sale depth, including larger receipts after a one-hour delay and a further change before sale. On March 26 at 02:00 UTC the old purchase of 1.075 XOR required 98.736306 DAI of sale liquidity. The stressed book later fell to 94.452303. Before submission the new cap was 0.902972 XOR, below even the 1.000206 XOR fee floor. All 25 eligible quotes in that session failed capacity. Without March, worst combined drawdown was 6.66% for both models and the new model lost an additional 0.042222 spendable XOR per remaining start.
- **Resizing.** At hour 73 of the May 31 start, the bound of 1.021336 XOR allowed a 1.0125 purchase in place of 1.15. With full liquidity and delayed inclusion, two failed sales disappeared. The session earned 0.02865 XOR versus 0.35413 before. With half liquidity both models still paid for two failures. Across the disjoint immediate starts, the [decision log](diagnostics.json) records 31 capacity vetoes, 26 economic vetoes, eight decisions to wait and seven submitted purchases, one of them downsized.
- **Timing.** The [forecast](../../../scripts/bots/smart-timing-model.ts) matches historical origins on trailing price rank and one-hour movement. The [decision](../../../scripts/bots/smart-timing-rule.ts) weighs the closed gains missed by waiting against fees for stale bids, using settled inclusion times. It keeps the prior sale logic. Under combined stress, both models paid exactly as many failures on the three starts where both filled. The new model earned 0.098760 less total spendable XOR there. The reduction in failures came from changes in participation. Two sessions under each sustained delay still incurred fees without a fill.
- **Latest development fortnight, December 2 at 07:00 through December 16 at 06:00 UTC.** Both experiments made four immediate fills. Spendable gains fell from 0.743466 to 0.289734 XOR. Smart v22 made six fills for 0.763862. The new economic check rejected hour zero. The bid at hour 14 failed with a one-hour delay and cost 0.100021 XOR in either liquidity case, versus gains of 0.366533 and 0.442161 for anchor. The separate wait test did not cause that first veto.
- **Failures.** In the [post-run calculation](diagnostics.json), all 12 delayed failures at seven distinct quote times missed their minimum throughout the economic size interval. This is conditional on unchanged books, the modeled delay and the same 50 bp haircut at quote and settlement. It cannot predict which future bids will fail. Of five first purchases attempted under each sustained delay, two failed and only one recovered profitably. The [forecasts](calibration.json) gave 41% mean failure probability and roughly 50–54% profitable recovery. Five observations cannot validate those probabilities.

## Overlapping starts and execution risk

The [177 daily starts](participation.json) reuse the same hours. They expose sensitivity to launch time. They provide no additional independent sample. Of 117 approved starts, immediate idle sessions rose from 24 to 47. Two previously idle starts traded and 25 previously active starts went idle. Fills fell from 342 to 212, and mean spendable XOR from +0.216431 to +0.111505. All 14 calendar alignments lost immediate cash relative to anchor.

With one-hour inclusion, failures fell from 104 to 72, while spendable XOR declined from −0.054112 to −0.081773. Adding half sale liquidity lowered failures from 99 to 78 but cut spendable XOR from −0.074321 to −0.101222. Unsold positions rose from nine to twelve. [Exposure after failed sales](inventory.csv) increased from 3,289 to 3,350 hours summed across overlapping starts. Absolute failure counts by themselves overstate the improvement.

Across 20 quote and inclusion schedules the new rule improved cash on five, tied two and lost ground on 13. Across 91 sale depths it improved cash on 17 and filled less often on all 91. Mean spendable XOR across [ten alternating schedules](clocks.json) fell from +0.032521 to −0.027204 and across [337 changes from slow to fast](transitions.json) from +0.005808 to −0.027960. Many of these scenarios share the same fills. The [lifecycle simulations](lifecycle.json) cancelled affected orders when fees or quotes drifted before broadcast. All five late failed sales left inventory open. An unresolved receipt has no assigned final profit.

## Which decision changed the result?

After scoring the timing policy, a separate [component study](components.md) crossed four decision rules with three size limits. The column labeled **None** retains the old ceiling. **Now** checks an immediate purchase against a fall in sale reserves. **Both** also checks a larger delayed purchase and another reserve change. All decisions use the original economic minimum. Each matched forecast includes the economic screen. The last row group adds the wait test. Each combination ran against the same control, with exact matches required on the three archived policies.

Each execution cell reports **fills / paid failures / mean spendable XOR** on the 14 disjoint starts. The last column gives the worst drawdown with delayed execution and half sale liquidity. See the [complete results](components/summary.json) for marked holdings, idle starts, every additional stress and overlapping daily starts.

| Decision                                     | Size limit |          Immediate |             Delayed | Delayed at half depth | Worst combined drawdown |
| -------------------------------------------- | ---------- | -----------------: | ------------------: | --------------------: | ----------------------: |
| [Opening](components/opening.csv)            | None       | 38 / 0 / +0.281788 | 11 / 12 / −0.264588 |   11 / 11 / −0.265629 |                  15.14% |
| [Opening](components/nativeNow.csv)          | Now        | 36 / 0 / +0.267799 | 10 / 10 / −0.166370 |    10 / 9 / −0.167410 |                   6.66% |
| [Opening](components/nativeBoth.csv)         | Both       | 26 / 0 / +0.129046 |  10 / 7 / −0.182474 |    10 / 8 / −0.165551 |                   6.66% |
| [Anchor](components/anchor.csv)              | None       | 24 / 0 / +0.206905 | 10 / 10 / −0.157106 |    10 / 9 / −0.158147 |                  15.14% |
| [Anchor](components/anchorNow.csv)           | Now        | 22 / 0 / +0.192916 |   9 / 8 / −0.058888 |     9 / 7 / −0.059928 |                   6.66% |
| [Anchor](components/anchorBoth.csv)          | Both       | 16 / 0 / +0.102937 |   9 / 5 / −0.074992 |     9 / 6 / −0.058069 |                   6.66% |
| [Matched forecast](components/costNone.csv)  | None       | 32 / 0 / +0.225964 |  8 / 11 / −0.194881 |    8 / 10 / −0.194179 |                   6.66% |
| [Matched forecast](components/costNow.csv)   | Now        | 30 / 0 / +0.213377 |   7 / 9 / −0.101126 |     7 / 9 / −0.107569 |                   6.66% |
| [Matched forecast](components/costBoth.csv)  | Both       | 22 / 0 / +0.092847 |   7 / 6 / −0.117230 |     7 / 8 / −0.105710 |                   6.66% |
| [Forecast and wait](components/ruleNone.csv) | None       | 24 / 0 / +0.210617 |   5 / 9 / −0.103463 |     5 / 9 / −0.108137 |                   6.66% |
| [Forecast and wait](components/ruleNow.csv)  | Now        | 22 / 0 / +0.190863 |   5 / 8 / −0.096318 |     5 / 8 / −0.100993 |                   6.66% |
| [Forecast and wait](components/timing.csv)   | Both       | 14 / 0 / +0.070333 |   5 / 5 / −0.112422 |     5 / 7 / −0.099134 |                   6.66% |

**The immediate size limit accounted for the March protection.** Applying just that limit to either opening or anchor changed the terminal ledger on only one date, March 22, even with daily starts. This preserved 36 of 38 immediate opening fills and 22 of 24 immediate anchor fills. On the latest fortnight, opening with that limit made six immediate fills for +0.763862 XOR, two delayed fills for +0.366533, and two combined-stress fills for +0.442161. The extra protection for delayed receipts cut immediate fills from 36 to 26 for opening and 22 to 16 for anchor. Neither case reduced the combined maximum any further.

**The matched forecast caused the December miss.** Every matched variant, with or without the wait rule and with any of the three capacity constraints, returned the same −0.100021 XOR under either delay in December. For the whole primary calendar and both clocks covered by the size limit, adding the wait rule cost eight immediate fills. It saved one paid failure under each sustained delay. All twelve policies still lost spendable XOR on average in both delayed tests. None met all ten requirements relative to anchor.

**The enlarged [chronological comparison](components/family.json) changed the selector.** It chose the matched forecast with the wait rule and no extra capacity limit for the first six folds, then v22 for the last five. Across all 11, mean immediate cash fell from v22's +0.340835 to +0.317643. The combined result moved from −0.231253 to −0.222160 with one fewer failure. The last four folds were identical to v22. March was in training for the first fold and never a test fold. No fold demonstrates that the March protection generalizes. Across the expanded 760 comparisons, the original timing rule's adjusted single-start tail fraction for combined failures rose to 0.234375. The component results explain the trade-offs and do not qualify a replacement policy.

## Validation and limits

Only the two development panels from March 1 at 01:00 to September 20 at 00:00 and November 4 at 07:00 to December 16 at 06:00 UTC in 2026 were used. The [protocol](protocol.md) and [scoring inputs](protocol.sha256) were fixed before running the new rule on these already studied periods. The earlier March loss and December performance were known at design time. No result here measures returns on unseen data.

- Each 336-hour replay includes 2 XOR for fees within the 10 XOR allocation. Four disjoint and 60 overlapping launches were refused by the unchanged review and kept as cash in every mean. An idle session is approved and has no fill, paid failure or pending order. The [paired ledger](grants.csv) keeps all three categories separate.
- The normal network charge is 0.100020612589707326 XOR per settled attempt, including failures. Pool charges of 0.6% on buys and 0.600000000000000018% on sales are embedded in realized receipts. Normal stress settlement uses the full signed 50 bp haircut. These simulated execution paths do not establish live transaction costs or latency.
- In [10,000 paired two-start block draws](contrast.json), the central 95% of immediate cash changes versus anchor ran from −0.301852 to −0.032798 XOR. Under combined stress the range was −0.049867 to +0.163085. The newest panel has just one disjoint start and stays fixed in these draws. All four block lengths include zero for combined cash.
- In the [original 11 chronological folds](validation.json), training sessions ended at least 24 hours before the next test's 502-hour history. At each fold the selector compared each trial's smallest accumulated cash improvement over v22 across immediate, delayed and combined execution. It chose v22 on all 11. The last four disjoint starts averaged +0.175664 XOR with immediate timing versus +0.289097 with anchor and +0.378752 with v22.
- The first joint comparison covered ten prior and current experiments, ten scenarios and four outcomes. For fewer combined failures versus v22 the single-start sign reversal tail fraction went from 0.03125 unadjusted to 0.20215 across the 400 comparisons. It reached 1 using whole panels. The drawdown comparison tests paired session declines, a different statistic from the single worst drawdown. With only four whole-panel assignments, uncertain sign symmetry and unrecorded past searches, none of these diagnostics establishes an expected profit.

## Local verification

Two full runs produced byte-identical copies of all 16 primary files and all 14 component files. The component check matched all 629 v22 rows per policy and the opening, anchor and timing outcomes from their prior ledgers. The [synthetic sizing tests](../../../tests/unit/scripts/bots/smart-timing-switches.spec.ts) also priced both caps forward across 32 generated histories and tested one base unit above every binding cap. Those checks cover integer arithmetic and the modeled shocks. They provide no further market observations.

All 382 tests in 72 targeted suites passed on Node 26.15.0 with Yarn 4.18.1. ESLint and Prettier passed for the new TypeScript and Prettier passed for the report. Scoped TypeScript checks for both patched engines matched the existing baseline of 370 errors in the dependency tree. A clean application type check and release build are outside these results.

## Reproducibility

Use Node 26, Git and the repository's pinned Yarn release from the project root in Zsh or Bash. The [ledger](../../../scripts/bots/smart-timing-ledger.ts) and [validator](../../../scripts/bots/smart-timing-validation.ts) apply the changes to private copies of prior sources and verify the inputs. The [protocol manifest](protocol.sha256) covers the decision and grading code frozen before scoring. The [diagnostics](../../../scripts/bots/smart-timing-diagnostics.ts) run separately after the study. They verify the same terminal ledgers and attribute declined entries. They do not change trade decisions or selection. The [component runner](../../../scripts/bots/smart-timing-components.ts) uses a separately frozen [manifest](components.sha256) and checks the original controls.

```sh
set -e
evidence=docs/reports/smart-timing
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/components.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-timing-ledger.ts "$out/run"
node --import tsx scripts/bots/smart-timing-diagnostics.ts "$out/run" > "$out/run/diagnostics.json"
for name in grants.csv inventory.csv fills.json summary.json clocks.json transitions.json checks.json \
  participation.json comparison.json validation.json attribution.json audit.json calibration.json \
  lifecycle.json contrast.json diagnostics.json
do
  cmp "$out/run/$name" "$evidence/$name"
done
node --import tsx scripts/bots/smart-timing-components.ts "$out/components"
diff -qr "$out/components" "$evidence/components"
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
  tests/unit/scripts/bots/smart-timing-*.spec.ts \
  tests/unit/scripts/bots/smart-anchor-*.spec.ts \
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
