# Can Smart predict which purchases will fill and exit profitably?

SORA v2 · XOR/DAI · December 19, 2026 · Development replay

**Keep Screen as the research reference.** Joint earned 0.004934 more spendable XOR per scheduled start with a one-hour delay at full sale depth. At half depth it earned 0.014756 less despite saving two failed sales. One changed account explains both differences across the 14 disjoint starts. Neither depth gained a completed round or reduced idle sessions or worst drawdown.

The add-only rule produced exactly the same outcomes as Screen on all 3,064 comparisons. Joint matched the veto-only rule throughout. No variant was promoted. The [frozen criteria](protocol.md) were applied once, without tuning on the results. The holdout and its metadata remained untouched.

## What changed

[Screen](../smart-unwind/README.md) is the paper reference. [Joint](../../../scripts/bots/smart-joint-model.ts) projects both reserve balances from the current pool using each matched historical path. The delayed purchase must meet its own signed minimum. If it fills, the model carries the amount actually received through the remaining path. A sale must fit the impact cap, be profitable at signing after all fees, and settle at or above its own minimum before expiry. Each failed sale consumes a fee and raises the next hurdle. Unsold DAI earns no spendable credit.

The [rule](../../../scripts/bots/smart-joint-rule.ts) reviews proposals before any paid attempt, including on the first day. It uses a delay estimate from previously visible receipts. An empty history receives the full one-hour delay weight. The same clock applies to both legs of a simulated path. The [protocol](protocol.md) fixed all three policies and the promotion criteria before replay.

- **JointCash** may add an unsigned bid. More than half the simulated weight must both fill and exit profitably. Expected cash must stay positive after omitting the best 24-hour block of sale gains. Both tests must pass at both sale depths.
- **JointRisk** may block a Screen admission without a reliable fast clock. Fewer than half the paths must fill and cash must stay negative even after forgiving the largest loss from one origin, at both depths.
- **Joint** combines the two decisions. It alone was eligible for promotion.

The forecast uses a simplified first-profitable-sale rule. The scored accounts retain Screen's original sizing, signature checks, protective sales, retries and exit logic. Future books, realized delay and actual sale depth remain hidden from the decision. This is offline research with no wallet or live trading changes.

## Account results

Each approval covers 336 hours with 10 XOR, a 2 XOR network fee allowance and 87.2% protected capital. Of 14 disjoint starts, ten were approved. The 177 daily starts include those 14 and have 117 approvals. Overlapping accounts can trade the same market move many times. The disjoint calendar is primary.

Mean spendable and marked changes are per scheduled start, counting refusals as zero. Marked change includes remaining DAI at conservative liquidation value. The three schedules shown include pool fees, a 50 basis point haircut and 0.100020612589707326 XOR per paid order. Closed counts whole completed rounds. Idle counts approvals without an order. Fee only counts starts that paid for failed orders without a fill.

### 14 disjoint starts

| Execution       | Rule   | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------ | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Joint  |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.221574 |  +0.221574 |          3.10% |
| 1 h, full depth | Screen |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Joint  |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.044811 |  +0.044811 |          3.45% |
| 1 h, half depth | Screen |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Joint  |     8 |      4 |    6 |        0 |           0 |            2 |    0 |     +0.030746 |  +0.030746 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule   | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------ | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Joint  |   320 |    160 |   41 |        0 |           0 |            0 |    0 |     +0.181875 |  +0.181875 |          4.75% |
| 1 h, full depth | Screen |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Joint  |    73 |     36 |   77 |        3 |           3 |            4 |    1 |     +0.021881 |  +0.026824 |          5.27% |
| 1 h, half depth | Screen |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Joint  |    68 |     31 |   77 |        3 |           3 |           35 |    6 |     −0.020363 |  +0.013595 |          6.66% |

## Why fewer failures earned less at half depth

The [matched orders](outcomes.json) and [whole-session effects](impact.json) trace both disjoint changes to the grant that began on May 31 at 01:00 UTC.

- On June 3 at 02:00 UTC, Screen signed for 1.15 XOR. Its minimum was 7.235781 DAI. It received 7.832471 DAI an hour later. Joint forecast only three fills across seven historical origins. It blocked that bid and the next one an hour later.
- On June 4 at 04:00 UTC, Joint retained an ordinary 1.025 XOR bid. It received 7.565821 DAI. Both policies eventually exited profitably at both sale depths.
- **Full depth** gave Screen +0.062928 XOR and Joint +0.132000. At **half depth** Screen missed two sale quotes and sold on June 8 for +0.314434 after all fees. Joint sold on June 4 for +0.107852. It cut the holding time from 130 to seven hours but gave up 0.206582 XOR.

### Overlapping starts

At either delayed depth, 15 vetoes occurred across eight approvals. Only eight were direct comparisons with an identical Screen history and proposal prefix. The remaining seven occurred after the paths had diverged. The eight direct comparisons came from four quote hours. Seven of those original bids would have completed profitable rounds, one would have missed. Of seven replacement bids, five closed profitably and two missed. The eighth account stayed idle.

| One-hour execution | Matched starts | Original failed sales | Joint failed sales | Original profitable rounds | Joint profitable rounds | Better starts | Worse starts | Total change in spendable XOR |
| ------------------ | -------------: | --------------------: | -----------------: | -------------------------: | ----------------------: | ------------: | -----------: | ----------------------------: |
| Full depth         |              8 |                     1 |                  0 |                          7 |                       5 |             6 |            2 |                     +0.090585 |
| Half depth         |              8 |                    13 |                  0 |                          7 |                       5 |             1 |            7 |                     −1.260315 |

At full depth, removing the five starts sharing the June 3 opening reverses the daily cash difference to −0.022757 XOR. At half depth, those five starts alone account for −1.240783 XOR. All 13 avoided sale failures belonged to lots that Screen ultimately sold profitably. Joint saved 1.651772 XOR in total fees at half depth, including the reduction in trading activity. Its additional paid purchase failure brought total failures from 50 to 38. Worst drawdown stayed at 6.66%.

### Alternating execution speeds

The [clock replay](switch.json) alternates immediate and one-hour execution across successive starts within each panel and calendar phase, keeping each policy’s own receipt history. Joint raises mean cash on both disjoint alternations, with the same 14 fills and five idle approvals. On the daily calendar it loses four fills under either ordering. When the first grant is fast, idle approvals rise from 60 to 61. When it is slow, failures rise from ten to eleven.

## Does pairing buy and sale help?

The [forecast audit](forecast.json) replays proposals from the original Screen histories before the first paid attempt. A successful forecast requires both a purchase and a profitable exit. Signed rows use the observed first bid and resulting lot through its complete sale or expiry. A failed first bid ends that example. Unsigned rows use the actual later books to price a hypothetical bid and the first profitable whole-sale rule with paid retries. Idle rows are the subset of unsigned proposals from sessions where Screen never submitted. Each proposal is an alternative, so their returns cannot be added.

Four estimates use the same scoring labels. Only the middle two isolate the effect of pairing the outcomes.

1. **Window** multiplies the previous separate access and sale frequencies. Its matching, treatment of missed buys and use of historical prices differ from Joint.
2. **Product** uses Joint's matched reserve paths and multiplies the purchase frequency by the profitable sale frequency for the signed minimum, assuming that amount was always available.
3. **Paired** counts a win only when both events occur on the same path, still selling the signed minimum.
4. **Joint** also replaces the signed minimum with the DAI actually received on each simulated path.

The table shows Brier scores for profitable round trips. Lower is better. Each distinct quote hour receives equal weight after averaging squared errors across all accounts quoting in that hour. Counts and the observed win rate among fills are unweighted. The underlying estimates and errors per proposal and per hour are in the audit.

| Depth | Screen bids | Quotes | Hours | Filled | Wins | Win rate if filled | Window error | Product error | Paired error | Joint error |
| ----- | ----------- | -----: | ----: | -----: | ---: | -----------------: | -----------: | ------------: | -----------: | ----------: |
| Full  | Signed      |     41 |    12 |     39 |   38 |              97.4% |       0.2382 |        0.3883 |       0.4552 |      0.4353 |
| Full  | Unsigned    |   1395 |   174 |   1134 |  205 |              18.1% |       0.1678 |        0.1750 |       0.1882 |      0.1901 |
| Full  | Idle only   |   1283 |   166 |   1058 |  132 |              12.5% |       0.1712 |        0.1597 |       0.1741 |      0.1776 |
| Half  | Signed      |     41 |    12 |     39 |   29 |              74.4% |       0.2112 |        0.2783 |       0.3257 |      0.3225 |
| Half  | Unsigned    |   1395 |   174 |   1134 |  163 |              14.4% |       0.1987 |        0.0888 |       0.0874 |      0.0916 |
| Half  | Idle only   |   1283 |   166 |   1058 |   93 |               8.8% |       0.1971 |        0.0681 |       0.0672 |      0.0713 |

**Joint badly underestimated profitable exits on Screen's selected bids.** For the twelve distinct signing hours at full depth, it predicted 21.4% joint success against 75.0% observed with equal hour weighting. At half depth it predicted 19.5% against 61.3%. The estimate for a profitable sale given a fill was 42.7% against 90.0% at full depth and 38.9% against 73.5% at half depth. The hour-weighted figures differ from the unweighted counts because many accounts chose the same bid.

At half depth, most of the improvement on unsigned quotes came from changing the path construction. The product on the new paths cut error from 0.1987 to 0.0888. Pairing lowered it to 0.0874. Using the simulated purchase amount raised it to 0.0916. At full depth pairing increased error. The combined forecast offered no consistent advantage.

Only four to sixteen historical origins supported each original delayed proposal. Even though origins were spaced at least a day apart, sale windows overlapped. Removing the best 24-hour block cannot remove a price episode that extends across several blocks. In particular, a low estimated fill rate can reflect few relevant observations. The 2,952 delayed decisions in Joint included 30 vetoes across the two sale depths. Neither the depth copies nor the overlapping starts are independent evidence.

## What did Joint miss during idle sessions?

The [single-bid replay](forks.json) separately tested each reviewed, unsigned bid in the original delayed idle sessions after scoring. It first reproduced 234 approved Screen accounts across both depths. For bids that would have filled, a private copy changed one admission and followed Screen's actual sale logic until the first lot closed or expired. The cash label for a stale first bid is its lost fee. Earlier history and orders in other accounts stay fixed. Losses are closed negative rounds. Unclosed positions include pending orders. An approval without a proposal has no row.

These are mutually exclusive alternatives. A start with a win had at least one bid that hindsight shows could have closed profitably. The replay does not establish that a trader could identify that bid at the time.

| Calendar | Depth | Quotes | Stale | Filled | Profitable | Starts with a win | Winning hours | Unclosed | Lost | Wins identified |
| -------- | ----- | -----: | ----: | -----: | ---------: | ----------------: | ------------: | -------: | ---: | --------------: |
| Disjoint | Full  |     88 |    13 |     75 |          1 |                 1 |             1 |       28 |   46 |               0 |
| Daily    | Full  |   1283 |   225 |   1058 |        114 |                24 |            46 |      467 |  477 |               0 |
| Disjoint | Half  |     88 |    13 |     75 |          1 |                 1 |             1 |       29 |   45 |               0 |
| Daily    | Half  |   1283 |   225 |   1058 |         74 |                14 |            34 |      489 |  495 |               0 |

**The 74 bids that worked at both depths shared only six half-depth exit hours.** The [cross-depth check](concentration.json) matches the account, signing hour, amount, minimum, fee and decision at both depths. Those 74 alternatives appeared in 34 bid hours across 14 overlapping starts. Of these, 58 relied on the May 27 sale receipt at 19:00 UTC. Removing that single exit leaves 16 alternatives.

A weaker concentration requirement looks tempting in hindsight. Of 37 proposals that passed the probability and cash checks but failed best-day removal, 34 were profitable at both depths, two would have missed and one stayed open. **All 34 successes closed at that same May 27 hour**, across just three overlapping starts. None belonged to the disjoint calendar. Relaxing the rule to capture that event would reward one price recovery. The other 40 profitable proposals failed first on purchase likelihood (nine), joint success at both depths (29) or expected cash (two).

On the disjoint calendar the only profitable idle bid was the simulated purchase quoted on August 3 at 15:00 UTC. It earned +0.036548 XOR at full depth and +0.006489 at half depth. Joint estimated a 58.33% fill chance and only 25% joint success at either depth. The other 87 alternatives at each depth missed, closed at a loss or stayed open.

The simple sale label overstated 20 full-depth and 23 half-depth opportunities and missed two and four, respectively. Against the full Screen exit replay, the equal-hour Brier score at full depth was 0.1664 for Window and 0.1855 for Joint. At half depth it was 0.1679 for Window and 0.0854 for Joint. The separate product on Joint's matched paths scored 0.1692 and 0.0830, better than Joint at both depths. Lower average forecast error at half depth did not lead to any new trades.

## Reliability checks

The [verdict](verdict.json) fails the full requirements against Wait, Recheck and Screen, and both the separate risk and activity checks. The [chronological test](validation.json) selected the earlier ruleNone policy in six folds and v22 in five. It never selected a new variant. This analysis reuses development data across many studies and cannot establish future profitability.

- Across 55 policies, ten scenarios and four metrics, the 2,200-column family-adjusted cash p-values for Joint relative to v22 were at least 0.50 for delayed full depth and 0.4375 for delayed half depth across block lengths one through four. Whole-panel sign flips gave 1 at both depths.
- For each depth all four [paired bootstrap](joint/comparison.json) intervals against Screen included zero. Each block length used 10,000 within-panel draws. Using the 10 XOR starting capital, the 95% intervals for mean spendable change versus Screen were [0, +0.014801] XOR at delayed full depth and [−0.044268, 0] at delayed half depth. There are only 14 disjoint starts across two panels.
- The immediate sweep changed one start at each of 91 depths. Cash rose at 68 and fell at 23, always in that same May 31 account. Worst drawdown across the sweep reached 12.80% for both rules. The 20 intrahour schedules matched Screen.
- Joint gained cash on 332 of [337 simulated accelerations](joint/transitions.json) and six of [ten changing clocks](joint/clocks.json). None reduced idle starts. The acceleration schedules use the same 14 starts and leave paid failures unchanged. Maximum drawdown increased on 28 accelerations. The latest complete grant, starting December 2 at 07:00 UTC, matched Screen on all three main schedules.
- The two independent runs used the same 576 pinned inputs. Each of the three policies had 3,064 paired v22 controls. The [decision checks](../../../tests/unit/scripts/bots/fixtures/smart-joint-causality.ts) truncate the future, vary hidden execution conditions and change receipts that are not yet available. The original [Window evidence](../smart-window/evidence.sha256) also verified.

## Decision and verification

Keep Screen. A future study should measure whether a failed sale is likely to recover profitably, and how much cash an alternative bid would return after fees. In this replay several eventual winners had costly retries. A model that treats the retries alone as evidence against those purchases can save fees while reducing final XOR. Distinct sale hours matter as much as distinct entry hours when evaluating new signals.

Both independent runs produced identical results across 42 files, including the diagnostic forks. The [account audit](attribution.json) reconciles 441 traces per variant to fees, cash and remaining inventory. The [evidence manifest](evidence.sha256) covers this report, [protocol hashes](protocol.sha256), code, tests and results. The two pinned development panels ended by December 16, 2026 at 06:00 UTC.

All 60 new tests, 806 earlier Smart research tests and 79 app execution and receipt tests passed. One earlier retry test timed out under concurrent load, passed alone and passed again with its entire 396-test batch under the original time limit. ESLint and Prettier passed for the new code. The focused TypeScript check, including the patched simulator, reproduced the 370 pre-existing Substrate diagnostics byte for byte.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-joint
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in jointCash jointRisk joint
do
  node --import tsx "$t/smart-joint-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-joint-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-joint-comparison.ts" "$out"
for tool in attribution verdict impact forecast outcomes forks concentration
do
  node --import tsx "$t/smart-joint-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{jointCash,jointRisk,joint}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-joint-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
