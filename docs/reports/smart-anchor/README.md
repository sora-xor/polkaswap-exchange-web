# Smart XOR/DAI under delayed execution

SORA v2 · Development results · December 18, 2026

**Keep Smart v22 unchanged.** The new candidate restored three of the five idle sessions and raised mean after-fee cash by 0.039256 XOR over the [previous recovery model](../smart-recovery/README.md) with immediate execution. Its additional trades lost money under sustained delay. At half sale liquidity, worst delayed drawdown rose from 6.46% to 15.14%. The [predeclared comparison](comparison.json) failed. The candidate remains offline. No change was made to live trading, approvals or the site.

## Results on 14 disjoint fortnights

Each cell compares **previous recovery model → new candidate** on the same calendar. The first two numeric columns are mean changes in XOR per fresh 10 XOR balance, after fees and including four refusals. Fills and paid failures count transactions. Drawdown uses the worst marked decline.

| Execution                          |         Spendable XOR |            Marked XOR |   Fills | Paid failures |        Drawdown |
| ---------------------------------- | --------------------: | --------------------: | ------: | ------------: | --------------: |
| Immediate                          | +0.167649 → +0.206905 | +0.167649 → +0.206905 | 18 → 24 |         0 → 0 |   4.21% → 4.21% |
| One hour late                      | −0.136926 → −0.157106 | −0.006724 → −0.024635 |  6 → 10 |        7 → 10 |   6.57% → 6.83% |
| One hour late, half sale liquidity | −0.134359 → −0.158147 | −0.006643 → −0.028301 |  6 → 10 |         6 → 9 |  6.46% → 15.14% |
| Alternating fast and slow days     | +0.063265 → +0.077957 | +0.124808 → +0.143557 | 17 → 21 |         2 → 4 |   6.57% → 6.83% |
| First sale forced to fail          | −0.004134 → +0.006091 | +0.064525 → +0.072962 |  9 → 15 |         5 → 8 |   8.16% → 8.16% |
| Immediate at 14% sale liquidity    | −0.081120 → −0.159711 | −0.081120 → −0.159711 | 15 → 24 |         0 → 0 | 12.80% → 12.80% |

**Smart v22 as a separate control.** With immediate execution v22 had no idle starts, 38 fills and +0.281788 XOR, ahead of both experiments. It lost 0.271733 XOR in spendable cash under delay and 0.279918 XOR with combined stress. It paid 13 failed transactions in each test. The new candidate reduced both losses and failures relative to v22 while matching its worst drawdowns. It passed only two of the [eight original checks](summary.json) and two of the [six checks against the opening model](checks.json).

**Latest development fortnight, December 2 at 07:00 through December 16 at 06:00 UTC.** Immediate cash fell from +0.763862 to +0.743466 XOR. Four fills replaced six. Drawdown eased from 2.55% to 2.51%. The first two trips were unchanged. At hour 87 no size passed the new check. The forgone third trip earned 0.020396 XOR in the earlier replay. Delayed cash stayed at +0.366533 XOR and combined-stress cash stayed at +0.442161 XOR. Across the 20 intrahour schedules cash, fills and worst drawdown all decreased in eight and matched in twelve.

## Where the extra trades came from

The [paired participation report](participation.json) tracks genuine fills separately from fee-only attempts. With immediate execution, eight out of ten approved sessions traded. The five previously active starts kept trading and earned 0.070605 XOR more in total. The three restored starts earned another 0.478978 XOR. Total pool and network fees across the calendar increased from 1.950507 to 2.599672 XOR. All 12 immediate round trips closed above cost.

| Previously idle start | Immediate cash |     One hour late | Late with half liquidity |
| --------------------- | -------------: | ----------------: | -----------------------: |
| July 12               |       +0.05643 |          −0.17748 |                 −0.20323 |
| July 26               |       +0.00963 |          +0.03271 |                 +0.00796 |
| August 9              |           Idle |              Idle |                     Idle |
| August 23             |       +0.41292 | −0.10002 fee only |        −0.10002 fee only |
| September 6           |           Idle |              Idle |                     Idle |

Only July 26 gained cash in all three cases. Under either sustained delay, six sessions had fills, two paid failure fees only and two stayed idle. The previous policy had four filled, one fee-only and five idle. Additional paid failures came from two July 12 sales and the August 23 purchase. Time holding DAI rose from 635 to 758 hours, including an increase from 534 to 590 hours after failed sales. Two positions were still open at expiry under both policies. The [hourly attribution](attribution.json) separates inadequate liquidity, stale quotes, inadequate proceeds and actual sales.

**Overlapping daily starts.** Of 117 approvals, immediate activity rose from 49 to 93 filled sessions. Idle starts fell from 68 to 24. Fills rose from 182 to 342 and mean cash across all 177 starts rose from +0.125184 to +0.216431 XOR. Worst drawdown stayed at 4.22%. There were no immediate paid failures. Under either sustained delay, 19 previously idle starts gained a fill and another 25 only paid fees. Total fee-only sessions rose from 30 to 56. With half liquidity, failures rose from 45 to 99, open lots from 6 to 9, and mean cash fell from −0.032801 to −0.074321 XOR. These windows overlap and cannot be counted as independent trials.

## Why risk increased

**A larger March trade.** The new rule advanced the purchase from hour 98 to hour 97 of the March 22 grant. At that quote the smaller 1.0125 XOR lot failed its own cost check and the 1.075 XOR lot passed only under immediate full liquidity. The larger purchase received 5.196648 DAI. For a whole sale under the 5% limit, the pool needed at least 19 times the DAI lot, or 98.736306 DAI. The smallest observed half-depth book after the first failed sale held only 94.452303 DAI. The previous order required 93.101399 DAI. Zero-credit time climbed from zero to five hours. The extra grid choice offered no hard protection when even the smallest lot lacked stressed capacity. Excluding March, worst combined drawdown still increased from 5.85% to 6.66%.

**Limits of resizing.** The separate [post-score slippage audit](slippage.json) found that **all 10 full-depth and 9 half-depth failures** would still have failed at the same quote time across the entire economic input interval. The two tests reuse ten distinct quote hours. This statement holds for the same observed books, fixed one-hour delay and 50 bp haircut at both quote and settlement. It says nothing about changing the quote time, a different inclusion speed, skipping the order or altering an earlier transaction. The calculation uses the next book exclusively for diagnosis.

For input m after any input-side fee and book reserves U and V, the continuous gross output is m V / (U + m). For a later book A and B the deterioration equals

```text
m [V(A + m) − B(U + m)] / [(U + m)(A + m)]
```

The bracket is affine. Bound it at both endpoints and use the largest denominator and smallest input. After the output-side fees and haircut the lower bound must still cover three integer units of possible rounding. For purchases the interval covers the five-times-fees minimum through the 3 XOR review ceiling. For sales it extends from the smallest input that could gross more than the network fee through the 5% impact ceiling. The [independent test](../../../tests/unit/scripts/bots/smart-anchor-slippage.spec.ts) also checks nonnegative coefficients of the quadratic in the Bernstein basis over that interval. The result isolates timing as a source of failures. Order size still affects exposure, proceeds and whether a future exit is possible.

**Forecast error.** All 122 submitted purchases across the archived candidate traces passed their own size check, including nine below the proposed ceiling. The [first-purchase comparison](calibration.json) shows the limitation of that check. For either sustained delay the model projected 18.0% purchase failures and 58.7% profitable disposals. Actual outcomes were two failed purchases and three profitable disposals among eight submissions. Eight observations cannot establish reliable probabilities.

## What changed

Smart still needs an eligible quote under its existing approvals. The earlier model projected every historical price change relative to the current price. A sharp dip at purchase could persist in the forecast long after a similar historical move had reversed. The new [reserve model](../../../scripts/bots/smart-anchor-model.ts) estimates persistence from 502 consecutive hourly pairs of square-root prices. It preserves the full historical one-hour move, then allows the simulated price to move toward the historical level at that estimated rate. The reciprocal reserve correction preserves the relative pool product before floor rounding. A rebound is an assumption to test. A permanent change of trading range can make it misleading.

The [order rule](../../../scripts/bots/smart-anchor-rule.ts) compares up to four sizes on the approved grid. The additional size is the largest whose quoted DAI could fit a single 5% sale at half the lowest trailing DAI reserve. It is an option and cannot guarantee future liquidity. Each size must independently show a profitable liquidation and a positive projected sum in the same branch after excluding that branch's worst historical origin. This optimistic screen prevents one lot from borrowing another's cost pass. Once receipts exist the same depth must also pass after pairing fast and slow outcomes using observed delays. The previous utility discounts time underwater, time exposed and squared shortfall. The [full protocol](protocol.md) specifies the equations, costs and criteria.

## How to read the numbers

- The only market panels run from March 1 at 01:00 to September 20 at 00:00 and November 4 at 07:00 to December 16 at 06:00 UTC in 2026. They have been used repeatedly for development. No holdout data or metadata was accessed.
- Every 336-hour session starts afresh with 10 XOR, including a 2 XOR fee budget. Four of 14 disjoint launches and 60 of 177 overlapping daily launches were refused by the existing review. They contribute zero change to the calendar mean. Idle counts cover approved sessions with no fills, pending orders or paid failures. A fill is one successful purchase or sale. A paid failure without a fill cannot count as restored activity.
- Cash is the **change in spendable XOR**. Marked results add executable liquidation credit for residual DAI. Drawdown is the largest fall from a marked peak within a session. Cash and marks can disagree when inventory remains at expiry. These are separate hypothetical sessions, with no reinvestment between starts.
- Normal network fees are 0.100020612589707326 XOR per confirmed attempt, including failures. Pool charges of 0.6% on entry and 0.600000000000000018% on exit are embedded in the receipts. Reported fees include both and are never deducted twice. The one-hour stress uses the full 50 basis point signed haircut at settlement. A worse quote can therefore fail even on a small move. It is a stress scenario and gives no estimate of actual network delays.

## Robustness and limitations

**Against recovery.** Immediate cash was higher on five of the 14 disjoint starts, tied on eight and lower on one. The improvement ranged from +0.010512 to +0.043844 XOR after omitting any one start. All 14 calendar alignments had fewer idle sessions, more fills and higher immediate cash. Under combined stress 12 of 14 alignments had lower cash and all 14 had more failures and higher worst drawdown. In the [extra paired analysis](contrast.json), the central 95% of 10,000 two-start block resamples gave immediate changes from +0.002574 to +0.098959 XOR and combined-stress cash changes from −0.052252 to +0.000569 XOR. The immediate interval also included zero with three- and four-start blocks. The newest panel contains just one disjoint start and remains fixed in these draws.

**Against v22.** The [chronological selector](validation.json) preferred v22 in all 11 eligible folds. A training grant had to finish at least 24 hours before the 502-hour history used by the test. Over the last four disjoint starts, immediate mean cash was +0.289097 XOR versus +0.190965 for recovery and +0.378752 for v22. The family comparison covered nine candidates, ten scenarios and four outcomes. For the reduction in combined-stress failures relative to v22, the unadjusted single-start sign-reversal tail fraction was 0.0625. It rose to 0.3486 with simultaneous adjustment and 0.75 using whole panels. Only four panel assignments exist. These are sensitivity measures on reused data with unverified sign symmetry. They cannot correct for unrecorded trials or establish an expected profit.

**Execution stresses.** Compared with recovery, immediate fills rose at all 91 tested liquidity levels. Mean cash improved at 69 levels and fell at 22. Worst drawdown worsened at 19 and was unchanged elsewhere. Across [ten alternating schedules](clocks.json), average cash increased from +0.028459 to +0.032521 XOR while failures rose from 32 to 53. Across [337 execution speedups](transitions.json), average cash increased from −0.021204 to +0.005808 XOR and failures rose from 1,575 to 1,744. All ten eligible sales at the point of acceleration were submitted. The [sale audit](audit.json) evaluates 65 alternative waits without changing actual decisions.

The [504 lifecycle rows](lifecycle.json) include refusals and untriggered interventions. In the eight candidate sessions with a target, pre-broadcast fee or quote drift cancelled all affected orders. When an interrupted sale later proved to have failed, all eight lots remained open. Pending receipts carry no final economic value. These synthetic checks cannot reconstruct live wallet latency or second-by-second changes from hourly data.

**Decision.** The first-entry screen admitted a ceiling order on the strength of a single favorable branch even when its delayed branches lost money. The risk to tackle next is the decision to submit when delay is uncertain, together with a hard pre-trade check for exit capacity after a liquidity loss. A stronger veto could also cost successful trades. No second policy was tuned or scored on these outcomes. No live deployment or wallet operation was attempted.

## Reproducibility

Use Node 26, Git and the repository's pinned Yarn release from the project root in Zsh or Bash. The [ledger](../../../scripts/bots/smart-anchor-ledger.ts) and [validator](../../../scripts/bots/smart-anchor-validation.ts) apply the changes to private copies of prior sources and verify the inputs. The [protocol manifest](protocol.sha256) covers the decision and grading code frozen before scoring. The [additional contrast](../../../scripts/bots/smart-anchor-contrast.ts) was written separately after the freeze. It reads completed results and has no role in selection. It applies the same panel-preserving resampling to the paired difference against the previous recovery study for cash and marked holdings separately. The separate [slippage calculation](../../../scripts/bots/smart-anchor-slippage.ts) was written after scoring and has no path into the ledger.

```sh
set -e
evidence=docs/reports/smart-anchor
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-anchor-ledger.ts "$out/run"
node --import tsx scripts/bots/smart-anchor-contrast.ts "$out/run/grants.csv" > "$out/run/contrast.json"
node --import tsx scripts/bots/smart-anchor-slippage.ts "$out/run/fills.json" > "$out/run/slippage.json"
for name in grants.csv inventory.csv fills.json summary.json clocks.json transitions.json checks.json \
  participation.json comparison.json validation.json attribution.json audit.json calibration.json \
  lifecycle.json contrast.json slippage.json
do
  cmp "$out/run/$name" "$evidence/$name"
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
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

Two runs reproduced all 16 data files byte for byte. The runner checked 256 input hashes. The 324 tests in 62 focused suites passed, including checks on 8,400 inventory records, 240 new paired traces and earlier controls. Shortening the market at the first decision, changing later books or altering hidden settlement conditions preserved the opening decision. ESLint and Prettier passed for the new code and tests. A scoped TypeScript check including the private patched ledger and study reproduced all 370 pre-existing Substrate diagnostics in the comparison baseline byte for byte. Type checking remains unresolved.
