# Smart XOR/DAI opening bids and execution speed

SORA v2 · December 19, 2026 · Development results

**Keep the current production strategy.** Earlier opening bids increased fills and spendable XOR in the immediate execution simulation. Under an hour of delay, all 13 previously idle starts that began trading paid a fee and got no fill. Four more starts lost successful purchases. The [promotion criteria](scorecard.json) failed. No live wallet behavior changed.

The [protocol](protocol.md) and [hashes](protocol.sha256) fixed one candidate, Tempo, against the previous [Arrival study](../smart-arrival/README.md) before scoring. The two development panels end December 16 at 06:00 UTC. They informed the rule and have been examined many times. The holdout and its metadata stayed untouched.

## Results after fees

Each independently funded 14-day start had 10 XOR and a 2 XOR fee budget. Fills count purchases and sales. Idle means an approved start with no fill, paid failure or pending order. First failures are included in all paid failures. Cash is mean change in spendable XOR per scheduled start, including refusals at zero. Marked change also includes the conservative value of any unsold DAI. Worst drawdown is the largest within-start decline in marked value. The [ledger](grants.csv) includes network and pool fees. The arrows go from Arrival to Tempo without prior receipt history.

### Daily starts

Of the 177 overlapping starts, 117 passed launch review. The remaining 60 stayed in cash. These are alternate launch dates on the same markets. Adding their balances would count the same opportunities many times.

| Execution                      |    Idle |     Fills | First failures | All failures |         Spendable XOR |            Marked XOR | Worst drawdown |
| ------------------------------ | ------: | --------: | -------------: | -----------: | --------------------: | --------------------: | -------------: |
| Immediate                      | 50 → 37 | 270 → 316 |          0 → 0 |        0 → 0 | +0.118231 → +0.138506 | +0.118231 → +0.138506 |  4.21% → 4.21% |
| One hour late                  | 50 → 37 |   93 → 85 |        16 → 33 |      29 → 43 | −0.041564 → −0.052409 | +0.003719 → −0.007126 |  5.93% → 5.93% |
| One hour late, half sale depth | 50 → 37 |   87 → 79 |        16 → 33 |      73 → 90 | −0.086633 → −0.098635 | −0.008516 → −0.020519 |  6.66% → 6.66% |

Immediate closed trips rose from 135 to 158. Under delay the number of starts with a purchase fell from 51 to 47. The [inventory records](inventory.csv) show nine positions still open at full depth and 15 at half depth under both rules. At half depth six completed trips lost XOR under each rule. Fees across the daily starts rose from 29.198450 to 34.164737 XOR immediately, 12.931653 to 13.469307 under delay and 16.707100 to 17.545393 with delay and half depth. These totals measure simulated charges across overlapping tests.

### Disjoint starts

Ten of 14 starts passed review. Four stayed in cash.

| Execution                      |  Idle |   Fills | First failures | All failures |         Spendable XOR |            Marked XOR | Worst drawdown |
| ------------------------------ | ----: | ------: | -------------: | -----------: | --------------------: | --------------------: | -------------: |
| Immediate                      | 4 → 4 | 24 → 28 |          0 → 0 |        0 → 0 | +0.133556 → +0.153991 | +0.133556 → +0.153991 |  4.21% → 4.21% |
| One hour late                  | 4 → 4 |   9 → 7 |          1 → 2 |        3 → 3 | −0.054770 → −0.062416 | +0.013888 → +0.006242 |  5.93% → 5.93% |
| One hour late, half sale depth | 4 → 4 |   9 → 7 |          1 → 2 |        6 → 7 | −0.049145 → −0.062266 | +0.018563 → +0.005442 |  6.66% → 6.66% |

**One start explains the entire disjoint difference.** On the September 6 start, Tempo bid 1.05 XOR on September 8. Arrival waited until September 12 and bid 1.17125 XOR. The earlier entry improved immediate cash by 0.286092 XOR. Under delay it became a paid failure and reduced cash by 0.107046 XOR at full depth and 0.183688 at half depth. Removing that start erased the entire difference in mean cash. One position stayed open per delayed scenario.

The **latest development fortnight**, December 2 at 07:00 through December 16 at 06:00 UTC, was unchanged. Immediate execution gained 0.763862 XOR on six fills. Delayed execution gained 0.466554 XOR on two fills at full depth or 0.442161 XOR on two fills at half depth.

The [comparisons](comparison.json) also include Resilience, Patience and production Smart v22. On the disjoint calendar v22 had 38 immediate fills and gained 0.281788 XOR on average. It had 13 failures at each delayed depth, with worst drawdown of 6.83% and 15.14% respectively. Those larger stress losses remain a concern even though Tempo did not beat Arrival.

## Why fewer idle approvals can mean less trading

- The [paired first submissions](openings.json) show 13 new bids and seven earlier bids across 117 daily approvals. The 13 starts added 34 immediate fills and 2.793328 XOR of cash in aggregate. Under delay, the same 13 starts lost a combined 1.300268 XOR entirely in fees. Three quote hours account for all 13, on June 19, July 6 and September 8.
- The [price audit](audit.json) found 20 submitted bids where the surprise exceeded Arrival's fee cutoff. Only three filled an hour later. Nine required the price credit even after scaling down the risk for elapsed time. Only one of those nine filled late.
- All 33 delayed first failures came from [eight quote hours](staleness.json). At each hour the constant-product output bound proves that every input from 1.000206125897073260 through 3 XOR would have fallen below its own quoted minimum with the fixed 50 bp settlement haircut. The calculation checks both ends of the range and allows for integer rounding. Smaller orders could limit exposure on a successful fill, but resizing alone could not rescue these bids. This diagnostic uses the next book, which the policy cannot observe before signing.
- Of the [37 remaining idle approvals](idle.json), 21 never reached the timing test. The other 16 saw a deferred offer in one of two distinct quote hours. None of those recorded offers could have settled an hour later at its signed minimum. This checks only the retained size per veto, without claiming that every possible strategy was blocked.

## What changed when a trader had previous receipts

The [opening rule](../../../scripts/bots/smart-tempo-rule.ts) compares the cost of a reversal during the estimated wait with the buy fee and the value of favorable terms that could disappear. After a fast history the rule gives more weight to that opportunity. Slow receipts push the test toward Arrival's stricter limit. Smart tries eligible sizes in descending order and keeps the signed minimum, the recovery floor and the half-depth exit check. Credit only affects this decision. The ledger books actual receipts and fees.

In the [renewal experiment](renewals.json), an earlier paper purchase could inform the next independently funded grant in the same sequence. Failed purchases counted too. The estimate could use only receipts reconciled before the current quote, with one hour allowed for reporting. No observations crossed panels, start alignments or scenarios. The youngest relevant prior receipt was 69 hours old on the immediate path and 68 hours old under delay. This history says little about sudden changes in speed.

- **Immediate execution.** Of 96 starts that reached the timing test, 46 had recent evidence at the first decision. Against Tempo with no receipts, idle approvals fell from 37 to 30, fills rose from 316 to 348, mean spendable change rose from +0.138506 to +0.181753 XOR and worst drawdown stayed at 4.21%. Seven starts gained cash, 170 tied and none lost cash relative to the same rule without receipts. Those gains came from seven of 14 alignments. On the disjoint calendar idle approvals fell from four to three, fills rose from 28 to 32 and mean cash rose from +0.153991 to +0.236618 XOR.
- **An hour late.** At either depth, 28 of the 96 first decisions had evidence. Their estimates were roughly 32 to 36 minutes. The historical receipts changed no cash outcome on either calendar. This comparison isolates the effect of the receipt history. The main comparison against Arrival still shows the cost of assuming a 30-minute delay when no evidence is available.

These are simulated purchases. The current [receipt reader](../../../src/features/bot-trading/live.ts) only obtains an inclusion timestamp for successful timing-policy purchases. The [order record](../../../src/features/bot-trading/types.ts) has a creation time, which does not establish a matched quote, inclusion and observation time for every paid failure. A live implementation needs consistent quote and receipt clocks, independently reconciled failures and filtering by route and network. The experiment provides no such live feed.

### What if the observed speed is wrong?

The [controlled stress](speed.json) gives each launch 24 hypothetical earlier purchases at a fixed lag, ending before the launch. The simulated wallet neither funds nor profits from them. Rows show the 177 daily starts. The observed lag is independent of the time taken by the new order. The first submitted bid was identical across all three eventual execution paths for the same history. Each row keeps actual fees and the 50 bp settlement haircut.

| Prior lag | Idle approvals | Immediate fills | Immediate mean cash | Late first failures | Late fills | Late mean cash | Late mean cash, half depth |
| --------- | -------------: | --------------: | ------------------: | ------------------: | ---------: | -------------: | -------------------------: |
| None      |             37 |             316 |           +0.138506 |                  33 |         85 |      −0.052409 |                  −0.098635 |
| 0 min     |             21 |             412 |           +0.246632 |                  54 |         75 |      −0.066191 |                  −0.110017 |
| 15 min    |             21 |             412 |           +0.246683 |                  55 |         73 |      −0.066974 |                  −0.110627 |
| 30 min    |             37 |             316 |           +0.138506 |                  33 |         85 |      −0.052409 |                  −0.098635 |
| 45 min    |             41 |             308 |           +0.127842 |                  29 |         85 |      −0.050149 |                  −0.096375 |
| 60 min    |             50 |             270 |           +0.118231 |                  16 |         93 |      −0.041564 |                  −0.086633 |

Immediate execution following a fast history reduced inactivity, at the cost of a one-basis-point increase in immediate worst drawdown to 4.22%. After a switch from immediate receipts to an hour of delay, 54 of the 96 submitted first bids failed. The delayed drawdown remained 5.93% at full depth and 6.66% at half depth for every prior lag. Using the best prior lag for each future path would introduce look-ahead bias.

## Execution stresses and overfitting checks

The primary experiments use the same signed slippage limit of 50 basis points. A late order faces the next book as well as the settlement haircut. The [sweep](sensitivity.json) held the signed limit fixed while varying that haircut one basis point at a time. Across all 102 delayed comparisons on the disjoint calendar, Tempo had fewer fills and lower cash and marked returns than Arrival. Failures were higher in 70 settings and unchanged in 32. At full depth 12 settings reduced worst drawdown. No setting at half depth reduced it.

- Across ten [changing clocks](clocks.json), average cash per start fell from +0.008494 to −0.014756 XOR. Across the 337 [switches from slow to fast](transitions.json), it fell from +0.004859 to +0.001703 XOR. The 20 intrahour comparisons on the recent panel had identical results to Arrival. Across the 91 sale-depth settings, the worst drawdown reached **12.80%** for both policies. The main scenarios do not bound risk at other depths. The [summary](summary.json), [order lifecycle](lifecycle.json) and [slippage reconstruction](slippage.json) retain the stress results.
- The [paired bootstrap](comparison.json) used 10,000 draws per block size, preserving the development panels and grouping one through four contiguous disjoint starts. With two-start blocks, the central 95% ranges of the cash difference versus Arrival were 0 to +0.040870 XOR immediately, −0.015292 to 0 under delay, and −0.026241 to 0 under delay with half depth. The median difference was zero in all three.
- Immediate average cash rose on ten of 14 daily start alignments, fell on two and tied on two. At both delayed depths it fell on 12 and tied on two. Overlap precludes treating the daily starts as independent samples.
- The [forward selection and multiple comparisons](validation.json) used 11 chronological folds with 502 hours of history and at least 24 hours of embargo after each training allocation. The selector chose an earlier rule six times and v22 five times. It never chose Tempo. The joint sign-flip check covered 23 recorded policies, ten stresses and four measures. With single-start blocks, the cash comparisons against v22 had family-adjusted values of 0.951 at full delayed depth and 0.904 at half depth. These diagnostics cannot undo repeated use of the same panels or establish future profitability.

The practical limit is the missing observation between quote and inclusion. Before expanding opening bids, the next study needs independent timing data covering both failures and successes, especially transitions from quick to slow execution. Neither a synthetic clock nor a surviving purchase alone establishes that the next order will settle quickly.

## Reproduction

Run locally from the repository root with Node 26.15.0 and the pinned Yarn 4.18.1. The [runner](../../../scripts/bots/smart-tempo-ledger.ts) verifies the frozen sources and applies each study layer to a private engine copy. The commands below use the frozen development inputs and write fresh results to a temporary directory. The paired main runs, timing stresses, renewal and haircut replays and post-score audits each matched byte for byte. The 44 Tempo tests and 460 prior targeted tests passed, including the receipt boundary, signed amounts, future-book isolation, fee reconciliation and alignment checks. Scoped ESLint and Prettier passed. The focused TypeScript check reproduced all 370 existing diagnostics under `src/lib/substrate` byte for byte, so a clean type check remains outstanding.

```bash
set -e
evidence=docs/reports/smart-tempo
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-tempo-ledger.ts "$out/run"
for name in grants.csv openings.json inventory.csv summary.json comparison.json validation.json \
  clocks.json transitions.json lifecycle.json fills.json slippage.json
do
  cmp "$out/run/$name" "$evidence/$name"
done
for test in sensitivity speed renewals audit scorecard idle staleness
do
  node --import tsx "scripts/bots/smart-tempo-$test.ts" > "$out/$test.json"
  cmp "$out/$test.json" "$evidence/$test.json"
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
  tests/unit/scripts/bots/smart-tempo-*.spec.ts \
  tests/unit/scripts/bots/smart-arrival-*.spec.ts \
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
