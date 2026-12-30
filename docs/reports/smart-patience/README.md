# Smart XOR/DAI execution after slow receipts

SORA v2 · December 18, 2026 · Offline development study

**Keep Smart v22 unchanged.** With one-hour inclusion, the new timing rule halved paid failures and reduced worst drawdown from 6.77% to 5.93% relative to the liquidity-only model. The same six sessions still traded. Under half sale liquidity, closing some positions sooner saved fees but gave up more XOR than it saved. Both delayed scenarios still lost spendable XOR on average. The rule passed seven of the ten [prespecified checks](comparison.json). It failed the requirements for more fills and higher spendable and marked XOR across both calendars and both delayed scenarios.

## Primary results

Each of 14 non-overlapping 336-hour sessions started with 10 XOR including 2 XOR reserved for network fees. Ten launches passed review. The four refusals stay in cash and in the averages. A fill counts one purchase or sale. A session with only paid failures is separate from an idle approved session.

The [liquidity-only model](nativeNow.csv), previously called nativeNow, is the primary comparison. It kept 36 immediate fills in the [last study](../smart-timing/README.md). The [new timing rule](grants.csv) is labeled patience in the code and ledgers. Smart v22 is the application control. Spendable and marked XOR are mean changes after fees. Spendable excludes unsold DAI. Marked includes conservative liquidation credit. Drawdown is the worst peak-to-trough decline in marked value within a session.

| Execution                          | Model          | Fills | Paid failures | Unsold | Spendable XOR | Marked XOR | Drawdown |
| ---------------------------------- | -------------- | ----: | ------------: | -----: | ------------: | ---------: | -------: |
| Immediate                          | Smart v22      |    38 |             0 |      0 |     +0.281788 |  +0.281788 |    4.21% |
| Immediate                          | Liquidity only |    36 |             0 |      0 |     +0.267799 |  +0.267799 |    4.21% |
| Immediate                          | New timing     |    36 |             0 |      0 |     +0.267799 |  +0.267799 |    4.21% |
| One hour late                      | Smart v22      |    11 |            13 |      3 |     −0.271733 |  −0.063697 |    6.83% |
| One hour late                      | Liquidity only |    10 |            10 |      2 |     −0.166370 |  −0.023934 |    6.77% |
| One hour late                      | New timing     |    10 |             5 |      2 |     −0.165373 |  −0.022938 |    5.93% |
| One hour late, half sale liquidity | Smart v22      |    11 |            13 |      3 |     −0.279918 |  −0.075679 |   15.14% |
| One hour late, half sale liquidity | Liquidity only |    10 |             9 |      2 |     −0.167410 |  −0.027052 |    6.66% |
| One hour late, half sale liquidity | New timing     |    10 |             7 |      2 |     −0.186829 |  −0.046471 |    6.66% |

Both research models had one idle session. Each had three fee-only sessions under either delay. At full liquidity the failure rate on settled attempts fell from 10/20 to 5/15. Under half liquidity it fell from 9/19 to 7/17. Earlier exits preserved the set of sessions with fills. The improvement from 15.14% to 6.66% in combined drawdown was already present with the liquidity limit. The new timing decision added no reduction in that maximum.

**Latest development fortnight, December 2 at 07:00 through December 16 at 06:00 UTC.** Immediate execution stayed at six fills for +0.763862 XOR. With one-hour inclusion the stability test rejected an unstable repeat purchase at hour 14. This avoided one failure and raised the net result from +0.366533 to +0.466554 XOR with two fills. With half sale liquidity both rules earned +0.442161 on two fills.

## What changed

The [protocol](protocol.md) and [source manifest](protocol.sha256) fixed the strategy and scoring before replay. Earlier trades and some missed historical quotes were already known. Only the previously used development panels from March 1 at 01:00 to September 20 at 00:00 and November 4 at 07:00 to December 16 at 06:00 UTC in 2026 were in scope. The holdout and its metadata were excluded.

- The first bid keeps the [integer liquidity limit](../../../scripts/bots/smart-timing-capacity.ts). It sizes against half of today's sale reserves and half of each one-hour reserve projection. The existing exposure and fee limits still apply. A sale must fit the 5% impact ceiling.
- After a slow confirmed purchase, the [timing rule](../../../scripts/bots/smart-patience-rule.ts) reduces the discretionary profit target in proportion to measured lag. An earlier sale requires two consistent hourly quotes that cover principal, paid fees and a strict gain. The order signs the full current quoted minimum. Any existing eligible sale still proceeds, including stressed, partial and settlement sales.
- After a slow receipt, a repeat buy must also pass a stability test on the same size against the preceding book. A single replacement for a confirmed stale opening would have to promise at least the original DAI, with its input and new fee together no greater than the first principal. It cannot resubmit a pending order. **No historical replacement qualified.** The synthetic test exercises successful replacement, fee recovery, competing quotes, a failed second attempt and missing receipts. It supplies no evidence of market returns.
- The normal network fee is 0.100020612589707326 XOR per settled attempt, including failures. Purchase and sale pool charges are 0.6% and 0.600000000000000018% respectively. They are embedded in the receipts. The main stress applies the entire 50 bp signed haircut again to the inclusion book when computing the receipt. A deterioration can therefore cause a paid failure even on a small price move.

The [ledger patch](../../../scripts/bots/smart-patience-ledger.patch) applies only to a temporary replay engine. The experiment changes the discretionary target and tests an exception to the application's stop after an opening failure. Existing approvals do not enable it. Implementing the rule live would also require reliable history for the reserve bound and verified timing for failed orders and sales. The [current receipt flow](../../../src/features/bot-trading/live.ts) reads the inclusion timestamp for successful purchases.

## Costs of exiting earlier

The [order traces](fills.json) show why fee savings and spendable XOR diverged.

| Start      | One hour late, full liquidity | One hour late, half liquidity |
| ---------- | ----------------------------: | ----------------------------: |
| May 31     |         +0.354129 → +0.062928 |         +0.314434 → +0.036850 |
| July 12    |         −0.177481 → +0.021778 |                     Unchanged |
| July 26    |         +0.032710 → +0.038582 |         +0.007961 → +0.013680 |
| December 2 |         +0.366533 → +0.466554 |                     Unchanged |

The early exit in the session starting May 31 avoided two failures, but forfeited a later, higher sale. Under full liquidity the July 12 trade and avoided December fee offset that cost. Under half liquidity those two gains did not occur. Over all 14 starts the total difference was +0.013951 XOR at full depth and −0.271866 at half depth. [Time exposed after a failed sale](inventory.csv) fell from 453 to 296 hours at full depth and to 352 hours at half depth.

## Overlapping calendar

Daily launches give 177 overlapping starts with 117 approvals. They share much of their history. They test sensitivity to launch date and cannot be treated as independent replications.

| One-hour inclusion  |   Fills | Paid failures |  Unsold |         Spendable XOR |            Marked XOR | Worst drawdown |
| ------------------- | ------: | ------------: | ------: | --------------------: | --------------------: | -------------: |
| Full sale liquidity | 81 → 83 |      124 → 84 | 17 → 15 | −0.143478 → −0.124197 | −0.046755 → −0.041344 |  6.77% → 5.93% |
| Half sale liquidity | 78 → 78 |     117 → 109 | 20 → 20 | −0.168126 → −0.174367 | −0.060250 → −0.066491 |  6.66% → 6.66% |

Both policies filled on the same 49 starts under either delay, with 67 fee-only starts and one idle start. At full liquidity the new rule saved 3.803137 XOR in aggregate fees, improved cash on 15 starts and reduced it on nine. Eleven of 14 calendar alignments improved cash. The two extra fills occurred in just two alignments. At half liquidity four alignments lost cash and ten tied. Immediate results matched on every launch, with 454 fills and +0.253620 XOR on average.

## Limits of changing the submission hour

Three separate diagnostics ran after the primary comparison. None feeds a policy decision or selects a setting.

1. **Opening bids.** The [opening feasibility audit](openings.json) reran the 67 fee-only daily starts. It discarded the first attempted bid without charge or receipt, then did the same for each subsequent stale first bid until a fill was possible or the session ended. An observer who knew which bids to skip could have found a later fill in 21 starts. The other 46 had no such first purchase under the same sizing and entry conditions. Only one of the three disjoint fee-only starts had an alternative. This is an optimistic bound on entry timing, with no assurance of a profitable sale afterward.
2. **Unsold DAI.** The [sale feasibility audit](availability.json) considered every later hourly quote allowing a one-hour receipt before cutoff. It ignored earlier failure costs and voluntary premiums. For the two unsold disjoint positions, 382 possible hours per scenario yielded just three profitable whole-sale quotes. All three missed their signed minimum on inclusion. Across the daily calendar, zero of 15 unsold positions at full liquidity and two of 20 at half liquidity had a profitable whole-sale quote that could settle. Selling below cost and hoping for a better receipt would take a different risk. The [size audit](slippage.json) found all five and seven remaining failures, respectively, would still fail at their original hours across the economic input interval.
3. **Settlement slippage.** The [settlement sweep](sensitivity.json) reran the unchanged rule and comparator at every integer haircut from 0 to 50 bp under a one-hour delay. The signed band stayed at 50 bp. Failures were lower in all 102 comparisons. Full-depth mean cash improved relative to the comparator in 43 of 51 cases, and half-depth cash improved in 18 of 51. The new rule had positive mean cash at full depth from 0 to 30 bp and negative mean cash from 31 to 50 bp. It lost spendable XOR at half depth across the entire range. The observed transition is specific to these books. A user cannot choose the eventual execution haircut.

## Stability and overfitting

- The [paired resampling](comparison.json) kept the two panels separate. With 10,000 two-start block draws the central 95% range for the change in mean spendable XOR was −0.055256 to +0.050262 at full depth and −0.059482 to +0.001225 at half depth. Both include zero for block lengths one through four. The newest panel has one disjoint start and remains fixed. Omitting any single disjoint start left three to five fewer full-depth failures, but the cash difference ranged from −0.014254 to +0.023473.
- The [20-policy diagnostic](validation.json) covered 800 comparisons of ten stresses and four metrics against v22. Each of the 11 forward folds separated the end of the last training session from the beginning of the test's 502-hour history by at least 24 hours. The selector chose the older matched forecast with a wait rule and no extra capacity cap on six folds, then v22 on five. It never chose patience. The single-start sign-reversal tail fraction for fewer failures versus v22 rose from 0.0625 to 0.6025 after simultaneous adjustment at full depth and from 0.1250 to 0.8857 at half depth. Sign symmetry is unverified, and previous unrecorded trials are outside this family.
- The [additional comparator with the older forecast and immediate capacity limit](../smart-timing/components/anchorNow.csv) lost less spendable XOR on the disjoint delayed starts, averaging −0.058888 at full depth and −0.059928 at half depth. It made nine fills in either scenario and 22 on immediate execution. These are descriptive comparisons on reused data.
- All 91 immediate sale depths matched the liquidity-only control. Both reached 12.80% drawdown in thin liquidity. Among the 20 [intrahour schedules](summary.json), the new policy improved cash on four, tied seven and lost ground on nine. Over [ten alternating schedules](clocks.json) mean spendable XOR declined from −0.009761 to −0.021131. Over [337 switches from slow to fast](transitions.json) it declined from +0.041102 to +0.033851. There were fewer paid failures and fewer fills across these switches. The [lifecycle tests](lifecycle.json) treat unresolved receipts as pending. Late failed sales left all nine affected lots open.
- These observations do not establish prospective earnings. The same data informed the design. None of the comparisons supports activating this rule on users' wallets.

## Local verification

All 411 tests in 80 targeted suites passed using Node 26.15.0 and Yarn 4.18.1. Checks cover fixed-point rounding, cash reconciliation, failed charges, stale and pending bids, observer neutrality, changed future books and altered inclusion outcomes. The synthetic recovery scenario uses fabricated post-launch reserves. ESLint and Prettier passed for the changed TypeScript. Scoped TypeScript output including the privately patched engine matched the baseline of 370 existing errors in the vendored dependency tree. No release build or deployment was performed.

Two runs of the [offline ledger](../../../scripts/bots/smart-patience-ledger.ts) reproduced all 11 files byte for byte. All 3,064 v22 control rows and all 629 previously archived pairs for the liquidity-only rule matched. The three supplementary diagnostics also reproduced byte for byte. The [evidence manifest](evidence.sha256) covers the implementation, tests and results.

From the project root in Zsh or Bash, use a new output directory for each run.

```sh
set -e
evidence=docs/reports/smart-patience
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-patience-ledger.ts "$out/run"
for name in grants.csv nativeNow.csv inventory.csv summary.json comparison.json validation.json \
  clocks.json transitions.json lifecycle.json fills.json slippage.json
do
  cmp "$out/run/$name" "$evidence/$name"
done
for test in openings availability sensitivity
do
  node --import tsx "scripts/bots/smart-patience-$test.ts" > "$out/$test.json"
  cmp "$out/$test.json" "$evidence/$test.json"
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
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
