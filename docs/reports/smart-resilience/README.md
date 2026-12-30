# Smart XOR/DAI opening bids and profitable sales

SORA v2 · December 18, 2026 · Development replay

**Keep production Smart unchanged.** The new rule lost less spendable XOR under both sustained one-hour delays. It also traded less often, left more starts idle and failed more often in the disjoint half-liquidity test. Worst drawdown stayed the same as in the [previous experiment](../smart-patience/README.md). The [precommitted checks](protocol.md) failed.

## What changed

The [research rule](../../../scripts/bots/smart-resilience-rule.ts) tests the DAI promised by each opening size against the last 503 closed pools. A historical sale counts only if it would have covered principal and fees at half depth and cleared its signed minimum one hour later. Two such quotes must be at least a day apart. Historical liquidity and a sale of the minimum inventory cannot guarantee an exit for the actual DAI received.

The [replay overlay](../../../scripts/bots/smart-resilience-ledger.patch) checks smaller bids independently even when a preferred initial quote fails. A steady alternative bid can qualify with an extra failure fee covered in at least 42 of the last 168 hourly pairs. It must clear Smart's separate stressed recovery floor and the existing impact, exposure and approval checks. The original 5% sale limit, dynamic size grid, half-depth reserve projections, single outstanding order and full signed quote minima remain in place. For early whole sales following a slow buy, the rule also reserves the estimated cost of further failures. The estimate uses only earlier observations and confirmed receipts. No original eligible sale is deferred.

## Results per 10 XOR start

The [paired ledger](grants.csv) contains 14 disjoint 336-hour starts. Ten passed review. Four impact refusals remained in cash at zero change. Each arrow compares the prior rule, patience, with the new candidate, resilience. Fills count successful legs. Spendable XOR is mean cash change after fees, excluding unsold DAI. Marked change includes the replay's conservative value of remaining DAI. Worst drawdown is the largest within-start decline from a marked peak.

| Execution                          |   Fills | Paid failures | Unsold |         Spendable XOR |            Marked XOR | Worst drawdown |
| ---------------------------------- | ------: | ------------: | -----: | --------------------: | --------------------: | -------------: |
| Immediate                          | 36 → 34 |         0 → 0 |  0 → 0 | +0.267799 → +0.265466 | +0.267799 → +0.265466 |  4.21% → 4.21% |
| One hour late                      |  10 → 9 |         5 → 4 |  2 → 1 | −0.165373 → −0.066804 | −0.022938 → +0.001854 |  5.93% → 5.93% |
| One hour late, half sale liquidity |  10 → 9 |         7 → 8 |  2 → 1 | −0.186829 → −0.068841 | −0.046471 → −0.001134 |  6.66% → 6.66% |

At each delay five starts got fills, three paid only a failure fee and two were idle. Four round trips closed. All four made money at full depth and three made money at half depth. The half-depth failure rate rose from 7/17 to 8/17 settled attempts. [Exposure after a failed sale](inventory.csv) fell from 296 to 206 hours at full depth and rose from 352 to 384 hours at half depth.

Each settled attempt, including a failure, cost 0.100020612589707326 XOR. Buy and sale pool fees of 0.6% and 0.600000000000000018% are already in the receipts. The main stress uses the full 50 bp signed tolerance as a settlement haircut, leaving no extra margin for an adverse move. These are fixed development costs.

**Latest development fortnight, December 2 at 07:00 to December 16 at 06:00 UTC.** Results were unchanged. Immediate execution earned 0.763862 XOR on six fills. One-hour execution earned 0.466554 XOR on two fills at full depth and 0.442161 XOR on two fills at half depth.

For context, v22 in the same simulation earned 0.281788 XOR immediately and lost 0.271733 and 0.279918 spendable XOR with delay. Its worst combined drawdown was 15.14%. Earlier work already reduced that to 6.66%. The earlier forecast with the liquidity cap (anchorNow) lost less spendable XOR than this candidate with delays, at 0.058888 and 0.059928 XOR, but made only 22 immediate fills. See [all four comparisons](comparison.json).

## What explains the change

The [matched opening decisions](openings.json) and [receipts](fills.json) isolate three disjoint starts.

- **August 9.** Skipping an opening avoided a 1.379963 XOR cash shortfall from unsold DAI at either delay. That single change explains the entire full-depth improvement. It also sacrificed a 0.032659 XOR immediate profit. The June 28 start still held DAI at cutoff.
- **May 31.** At half liquidity, requiring a larger surplus before an early sale raised net receipts from +0.036850 to +0.314434 XOR, even after two more paid failures.
- **July 26.** At half liquidity the same change reduced net receipts from +0.013680 to +0.007961 XOR.

No previously failed first bid became a fill. On 117 approved daily starts the alternative signal advanced just one opening, which still failed. The 99 shared first bids kept the same size. A [synthetic reserve shock](../../../tests/unit/scripts/bots/fixtures/smart-resilience-size.ts) reduced a pending 1.179921875 XOR opening to 1.15 XOR and blocked a subeconomic cap. This tests sizing behavior only.

## Overlapping starts

The 177 daily starts include the 14 disjoint ones and 60 refusals. They share price paths and cannot be counted as independent replications.

| Execution                          |     Fills | Paid failures |  Unsold |         Spendable XOR |            Marked XOR | Worst drawdown |
| ---------------------------------- | --------: | ------------: | ------: | --------------------: | --------------------: | -------------: |
| Immediate                          | 454 → 422 |         0 → 0 |   0 → 0 | +0.253620 → +0.252236 | +0.253620 → +0.252236 |  4.22% → 4.22% |
| One hour late                      |   83 → 72 |       84 → 67 |  15 → 6 | −0.124197 → −0.048819 | −0.041344 → −0.018325 |  5.93% → 5.93% |
| One hour late, half sale liquidity |   78 → 67 |     109 → 100 | 20 → 11 | −0.174367 → −0.092644 | −0.066491 → −0.036327 |  6.66% → 6.66% |

Idle approvals increased from one to 18. Under both delays the candidate skipped seven fee-only starts and ten previously filled starts. The remaining 60 failed first bids came from just 11 distinct quote hours. Cash improved across all 14 calendar alignments under each delay. Restricting to the 39 starts where both rules filled, full-depth cash and failures were identical. At half liquidity those shared starts gained a combined 1.104619 XOR while paid failures rose from 32 to 40. Aggregate failure counts hide this tradeoff.

## Could better timing alone fix the failed openings?

The [hindsight audit](opportunities.json) ran only after scoring. It skipped each eligible opening for free, kept the grant flat and rechecked later first bids with the frozen rule. For each possible delayed purchase the audit searched all later hourly whole-sale quotes with time to settle. It required a positive signed surplus after both fees, the impact limit at quote time and a receipt at least as large as the signed minimum. It ignored the discretionary sale target and the cost of failed attempts. This is an optimistic feasibility bound at the rule's selected sizes. A trader would not know which quotes to skip.

- Of the 60 fee-only daily starts, 15 had a later bid that could settle. Only 11 had a later purchase with a profitable whole sale at full depth, and 11 at half depth. Among the three disjoint fee-only starts only one had such a pair.
- A paid failure changes the constraint. For first principal q and fresh fees b and s, replacement principal must be at most q − b and at least 5(b + s). In 31 of the 60 starts, including 10 of the 11 with a possible half-depth pair, the interval was empty. No actual replacement qualified.
- The [fixed-hour size check](slippage.json) found that all four full-depth and eight half-depth failures would still miss the signed minimum across the tested economic size interval.

The most useful next measurement is a sequence of executable quotes between hourly closes and the corresponding inclusion receipts, including failed submissions. That would help separate an avoidable stale opening from one where there was never time to exit at a profit.

## Robustness and selection bias

The [protocol and input hashes](protocol.sha256) fixed one candidate before scoring. Both 2026 development panels had already been examined, including some failed quotes. No holdout data or metadata was accessed. The research engine applies patches to a temporary copy. It does not update wallets, approvals, or production behavior.

- [Settlement sensitivity](sensitivity.json) kept the signed minimum fixed and swept all 51 integral haircuts from 0 to 50 bp at each delayed depth. Fills were lower at every setting. Mean cash improved against patience in 10/51 cases at full depth and 28/51 at half depth. At full depth the candidate had positive mean cash for 0–30 bp. At half depth it lost cash at every setting. Paid failures rose in 49/51 half-depth cases.
- [Paired block resampling](comparison.json) kept panels separate. In 10,000 draws with two-start blocks, the central 95% range of the change in mean cash was 0 to +0.295706 XOR at full depth and −0.000408 to +0.315534 at half depth. The latest panel has one disjoint start and stays fixed. Omitting August 9 eliminated the full-depth cash advantage.
- The [chronological validation](validation.json) covered 11 forward folds with a 502-hour lookback and at least 24 hours of embargo. It selected the older uncapped waiting rule six times and v22 five times. It never selected this candidate. Under 21 recorded trials × ten stresses × four measures, the single-start sign-flip tail fractions for cash gains versus v22 rose from 0.0781 to 0.9668 and 0.0625 to 0.9238 after joint adjustment. Sign symmetry is unverified. Unrecorded earlier research choices remain outside the correction.
- [Ten alternating clocks](clocks.json) improved average spendable change from −0.021131 to +0.026987 XOR. Across [337 slow-to-fast switches](transitions.json) it rose from +0.033851 to +0.058764 XOR. Both groups made fewer fills. All 20 [intrahour schedules](summary.json) matched patience. Worst drawdown across 91 sale depths remained 12.80%. The [lifecycle replay](lifecycle.json) covers 252 cases including timeouts and late receipts.

## Reproduction

From the repository root with Node 26.15.0 and pinned Yarn 4.18.1, run the following offline. Both main replays matched byte for byte. The two secondary diagnostics reproduced separately. All 3,064 Smart v22 controls matched the original archive. The broader focused run passed 434 tests in 87 files. After adding a synthetic sizing test the seven new files passed all 24 tests. ESLint and Prettier passed on the new sources and tests. TypeScript on the patched engine and new files reproduced the existing 370 diagnostics in the vendored Substrate code with no additional diagnostics. No full application build or release was attempted.

```bash
set -e
evidence=docs/reports/smart-resilience
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-resilience-ledger.ts "$out/run"
for name in grants.csv openings.json inventory.csv summary.json comparison.json validation.json \
  clocks.json transitions.json lifecycle.json fills.json slippage.json
do
  cmp "$out/run/$name" "$evidence/$name"
done
for test in opportunities sensitivity
do
  node --import tsx "scripts/bots/smart-resilience-$test.ts" > "$out/$test.json"
  cmp "$out/$test.json" "$evidence/$test.json"
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
  tests/unit/scripts/bots/smart-resilience-*.spec.ts \
  tests/unit/scripts/bots/smart-patience-*.spec.ts \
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
