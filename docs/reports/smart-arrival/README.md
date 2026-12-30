# Smart XOR/DAI opening execution

SORA v2 · December 19, 2026 · Development replay

**Keep production Smart unchanged.** Waiting through sudden jumps in the DAI quote reduced failed opening bids. The new candidate also got more fills in the overlapping delayed tests. It gave up almost half the immediate cash gain on disjoint starts, left more sessions idle and did not lower worst delayed drawdown. The [promotion checks](scorecard.json) failed.

The [protocol](protocol.md) and [source hashes](protocol.sha256) fixed one candidate, arrival, before scoring. Its primary comparison is the [previous experiment](../smart-resilience/README.md), resilience. Only the two previously examined development panels ending December 16 at 06:00 UTC were used. The holdout and its metadata remained untouched. The [scripts](../../../scripts/bots/smart-arrival-ledger.ts) run against a temporary copy of the engine and do not change public trading.

## Outcomes after fees

Each start has a 10 XOR budget for 336 hours. Arrows compare resilience with arrival. Fills count settled purchases and sales. A paid failure costs a fee and delivers no fill. An idle approval has no settled or pending attempt. Cash is mean spendable XOR change per scheduled start, including refusals at zero and excluding unsold DAI. Marked change includes the conservative value of remaining inventory. Worst drawdown is measured within each start on the marked balance.

### Fourteen disjoint starts

Ten passed review. Four impact refusals stayed in cash. [Complete paired results](grants.csv) retain all sessions.

| Execution                          |   Fills | Paid failures | Idle approvals |         Spendable XOR |            Marked XOR | Worst drawdown |
| ---------------------------------- | ------: | ------------: | -------------: | --------------------: | --------------------: | -------------: |
| Immediate                          | 34 → 24 |         0 → 0 |          2 → 4 | +0.265466 → +0.133556 | +0.265466 → +0.133556 |  4.21% → 4.21% |
| One hour late                      |   9 → 9 |         4 → 3 |          2 → 4 | −0.066804 → −0.054770 | +0.001854 → +0.013888 |  5.93% → 5.93% |
| One hour late, half sale liquidity |   9 → 9 |         8 → 6 |          2 → 4 | −0.068841 → −0.049145 | −0.001134 → +0.018563 |  6.66% → 6.66% |

At either delay, the new rule had one failed first bid instead of three. Both rules completed four round trips and left one position open. All four closed profitably at full depth, and three did at half depth. Both delayed scenarios still lost spendable XOR. Compared with Smart v22, which made 38 immediate fills and averaged +0.281788 XOR, the immediate opportunity cost was larger still. See the [four comparisons](comparison.json) including patience and anchorNow.

**Latest development fortnight, December 2 at 07:00 through December 16 at 06:00 UTC.** All three results were unchanged. Immediate execution earned 0.763862 XOR on six fills. One-hour execution earned 0.466554 XOR on two fills and 0.442161 XOR on two fills with half sale liquidity.

### Overlapping daily starts

Of 177 scheduled starts, 117 passed review. These include the 14 disjoint starts. Shared prices and repeated quote hours mean the 177 outcomes cannot be counted as independent trials.

| Execution                          |     Fills | Paid failures | Idle approvals |  Unsold |         Spendable XOR |            Marked XOR | Worst drawdown |
| ---------------------------------- | --------: | ------------: | -------------: | ------: | --------------------: | --------------------: | -------------: |
| Immediate                          | 422 → 270 |         0 → 0 |        18 → 50 |   0 → 0 | +0.252236 → +0.118231 | +0.252236 → +0.118231 |  4.22% → 4.21% |
| One hour late                      |   72 → 93 |       67 → 29 |        18 → 50 |   6 → 9 | −0.048819 → −0.041564 | −0.018325 → +0.003719 |  5.93% → 5.93% |
| One hour late, half sale liquidity |   67 → 87 |      100 → 73 |        18 → 50 | 11 → 15 | −0.092644 → −0.086633 | −0.036327 → −0.008516 |  6.66% → 6.66% |

The [first-bid comparison](openings.json) explains how more sessions got fills even as inactivity increased. Of the previous 60 failed openings, 13 became successful purchases, 15 still failed and 32 became idle. One earlier success became a failure. First-bid failure rates fell from 60/99 to 16/67. The failed openings came from 11 distinct quote hours before and four afterward.

More positions created more exposure to failed sales. At full depth, sale failures rose from 7 to 13 and total hours exposed after a failed sale rose from 1,351 to 1,696. At half depth these rose from 40 to 57 and from 3,522 to 4,501 hours. Profitable closed trips increased from 33 to 42 at full depth and 22 to 30 at half depth. Six half-depth round trips closed at a loss in each version. See the [inventory records](inventory.csv).

## How the opening decision works

The [timing rule](../../../scripts/bots/smart-arrival-rule.ts) reprices each eligible size at the two previous closed pools. It projects the last favorable change forward, scaling for the interval to the current quote. If the extra DAI in the fresh quote beyond that projection is worth more than a network fee at the projected rate, Smart tries a smaller size. If none qualifies, it waits for a fresh quote. A skipped quote costs nothing and supplies no information about actual execution speed. A fast reversal can make this test useful. It can also suppress an immediately profitable bid.

A second route can open earlier when a fresh minimum is steady or rising within the signed band. The minimum DAI must have supported two historically feasible sales at least 24 hours apart in the last week. Each sale must clear its own signed minimum an hour later at half liquidity and still pay for one failure after a delay stress. This test can replace the ordinary price model's recovery floor in the experiment. It does not change the actual minimum signed on the fresh quote. This matters because historical sales cannot guarantee future proceeds. The [private replay overlay](../../../scripts/bots/smart-arrival-ledger.patch) leaves the existing approval, 5% sale impact, reserve, fee, receipt, repeat and exit rules in place.

Each settled attempt, including a failure, costs 0.100020612589707326 XOR. Buy and sale pool fees of 0.6% and 0.600000000000000018% are embedded in receipts. The main stress uses the full 50 bp signed band as a settlement haircut. Even a small adverse move can then cause a paid failure.

## Where the cash improvement came from

Avoiding 32 failed opening attempts saved **3.200660 XOR** in each delayed calendar. That exceeded the entire cash improvement of 1.283990 XOR at full depth and 1.064022 XOR at half depth. The 13 recovered openings occurred at just four distinct quote times. Compared with the earlier fee-only outcomes, these 13 improved marked value by 0.773575 and 1.764672 XOR respectively, but reduced spendable XOR by 1.844213 and 2.093934. Three of those positions remained open at full depth and four at half depth.

The [order traces](fills.json) show that 29 of the 67 shared first bids were later, 38 occurred at the same time and none were earlier. Ten were smaller, 12 larger and 45 unchanged. Three daily starts used the new steady signal, all at the same quote hour. All three failed under delay. No observed first bid fell below the old recovery floor. No paid replacement qualified.

The [post-score audit](audit.json) independently repriced the first deferred offer in every affected start. Of 49 such starts, 45 offers would have failed with one-hour inclusion. The other four could have settled and had at least one later profitable whole-sale opportunity at either depth under perfect timing. The 49 offers came from only ten distinct quote hours. The audit checks the signed minimum, both network fees, swap charges and sale impact. It ignores the voluntary sale premium and assumes perfect selection of the sale hour. Its outcomes never inform decisions.

Two disjoint examples illustrate the cost of waiting.

- In the September 6 start, the policy waited through the September 8 jump and bought on September 12. A fee-only result became +0.007026 XOR at full depth and +0.083668 at half depth.
- In the July 26 start, postponing the August 3 purchase by an hour turned a successful round trip into a paid failure. The June 14 and August 23 starts went idle. Those two avoided charges under delay but gave up 1.569702 XOR of immediate gains together.

## Execution speed and uncertainty

The [settlement sweep](sensitivity.json) reproduced twice. All 102 disjoint comparisons had fewer paid failures, more spendable XOR, the same number of fills and two extra idle starts. With full sale liquidity, mean cash was positive from 0 through 30 bp and negative from 31 through 50 bp. At half depth it was negative across all 51 settings. Worst drawdown increased for 12 of the full-depth settings. A trader cannot choose the settlement haircut.

The candidate lost cash relative to resilience on 282 of 337 [switches from slow to fast](transitions.json). Across those switches mean cash fell from +0.058764 to +0.004859 XOR. Across ten [alternating clocks](clocks.json) it fell from +0.026987 to +0.008494 XOR. The 20 intrahour schedules matched the reference exactly. Worst drawdown across the [91 depth cases](summary.json) stayed at 12.80%. All three full-depth and six half-depth paid failures in the disjoint sustained tests remained stale throughout the [economic size interval](slippage.json). The [receipt audit](lifecycle.json) includes 252 normal, pending, failed and delayed cases.

A simple illustration shows how sensitive the result is to assuming a slow network. If entire disjoint sessions were drawn only from immediate execution or one-hour delay at full depth, the observed immediate disadvantage of 1.846751 XOR across 14 starts would offset the delayed advantage of 0.168485 XOR until roughly 91.6% of sessions were slow. This is an arithmetic comparison on the development scenarios. It gives no estimate of actual network conditions or usable switching threshold. The policy cannot know the first receipt time before submitting.

## Overfitting checks

- The [paired resampling](comparison.json) kept the two panels separate. In 10,000 draws with two-start blocks the central 95% ranges for change in mean cash were −0.022556 to +0.043870 XOR at full depth and −0.015995 to +0.054818 at half depth. Both include zero. The latest panel has only one disjoint start and stays fixed. The cash difference was positive after each single-start omission for both delays. It improved in 11 of 14 calendar alignments under delay and fell in all 14 immediate alignments.
- The [chronological selector](validation.json) used 11 forward folds, a 502-hour lookback and at least a 24-hour embargo. It selected an older waiting rule six times and v22 five times. It never selected arrival. For the cash comparison with v22, the single-start sign-flip tail fractions increased from 0.0605 and 0.0234 to 0.9199 and 0.8779 after accounting for 22 recorded trials, ten stresses and four metrics. Sign symmetry is unverified. Earlier design work outside that family and inspection of past outcomes limit inference.
- No rule was retuned after scoring. The largest unresolved question is whether an observable, pre-submission estimate of inclusion delay can distinguish slow periods from immediate execution. Real quote-to-receipt observations including failures would allow that to be assessed independently.

## Reproduction

Run from the repository root with Node 26.15.0 and pinned Yarn 4.18.1. Two independent main runs matched byte for byte. All 3,064 v22 controls matched the archive. The new tests passed 25 checks in eight files and the prior regression set passed 435 in 87 files. ESLint and Prettier passed for the new sources and tests. The scoped TypeScript check including the patched engine matched the 370 existing diagnostics in vendored Substrate code exactly. No full application build or deployment was attempted.

```bash
set -e
evidence=docs/reports/smart-arrival
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-arrival-ledger.ts "$out/run"
for name in grants.csv openings.json inventory.csv summary.json comparison.json validation.json \
  clocks.json transitions.json lifecycle.json fills.json slippage.json
do
  cmp "$out/run/$name" "$evidence/$name"
done
for test in sensitivity audit scorecard
do
  node --import tsx "scripts/bots/smart-arrival-$test.ts" > "$out/$test.json"
  cmp "$out/$test.json" "$evidence/$test.json"
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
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
