# What is Smart’s shared entry slot worth?

SORA v2 · XOR/DAI · Development simulation · December 21, 2026 UTC

**Keep the existing one-entry rule.** Estimating the slot's future value saved 0.411393 XOR relative to the previous displacement model in the hourly simulation. It changed one of 48 primary schedules. The new policy still earned less spendable XOR than the reference under both liquidity assumptions. Reconsidering additional pairs of hourly quotes produced the same primary trades.

## Outcomes under mixed delays

Each row covers 2,520 scheduled wallet sessions, 1,800 approved. Net XOR is the change in spendable XOR per scheduled wallet after all settled costs. Fees are mean pool and network fees in XOR. An idle wallet or group is an approved session with no submissions. Each successful buy or sale counts as a fill. A completed round trip requires selling the whole lot.

| Liquidity  | Rule       |   Net XOR |     Fees | Fills | Round trips | Idle wallets | Idle groups | Paid failures | Unsold | Pending | Worst drawdown |
| ---------- | ---------- | --------: | -------: | ----: | ----------: | -----------: | ----------: | ------------: | -----: | ------: | -------------: |
| Hourly     | Reference  | +0.025782 | 0.053494 | 1,239 |         606 |        1,328 |          80 |             9 |     27 |       8 |          7.91% |
| Hourly     | Slot value | +0.022676 | 0.053988 | 1,251 |         612 |        1,322 |          56 |             9 |     27 |       8 |          7.91% |
| Hourly     | Reconsider | +0.022676 | 0.053988 | 1,251 |         612 |        1,322 |          56 |             9 |     27 |       8 |          7.91% |
| Persistent | Reference  | +0.026628 | 0.044341 | 1,029 |         505 |        1,434 |          80 |             5 |     19 |       0 |          7.91% |
| Persistent | Slot value | +0.023398 | 0.046374 | 1,077 |         529 |        1,414 |          56 |             5 |     19 |       0 |          7.91% |
| Persistent | Reconsider | +0.023398 | 0.046374 | 1,077 |         529 |        1,414 |          56 |             5 |     19 |       0 |          7.91% |

The 24 schedules per liquidity assumption span five and ten wallets, full and half sale depth, 25 and 50 basis point settlement haircuts and three clock seeds. Delays range from 12 seconds to one hour, with 70% fast, 20% slow and 10% stressed six-hour blocks. Hourly replenishment resets simulated impact at each close. Persistent impact carries it forward through unchanged observations. Each wallet starts fresh with 10 XOR and 2 XOR for fees. Refusals contribute zero. Unsold DAI may retain market value but has no spendable XOR credit.

All 46 extra purchases in the hourly simulation and all 48 under persistent impact closed profitably after fees. In each simulation, 24 of 80 originally idle groups became active and earned a combined 0.604419 XOR. **All 24 came from the August 9 start.** For the groups starting August 23, each additional purchase displaced a more valuable round trip by another wallet 264 hours later. Changes in receipt history also affected grants starting September 6.

| Change in spendable XOR versus the reference |        Hourly |    Persistent |
| -------------------------------------------- | ------------: | ------------: |
| Added lots after all fees                    |     +1.147041 |     +1.189269 |
| Later trades by the same buyers              |             0 |             0 |
| Other wallets in affected grants             |     −8.781702 |     −9.570451 |
| Later grants without a direct intervention   |     −0.193063 |     +0.240717 |
| **Total across repeated allocations**        | **−7.827724** | **−8.140465** |

Only two of the 48 primary schedules beat the reference on spendable XOR. Neither gain survived deletion of its strongest start. After dropping the strongest whole date across all scheduled allocations, average cash still trailed by 0.003603 XOR per wallet under hourly replenishment and 0.003737 XOR under persistent impact. Mean marked gains also fell, from 0.036693 to 0.033587 XOR and from 0.034058 to 0.030827 XOR respectively. None of the schedules met the [joint criteria](../smart-queue/protocol.md). Some controls already had zero paid failures. Allowing ties there would still leave the cash and drawdown tests unmet.

## The decision that changed

One five-wallet schedule with half sale depth and a 50 basis point haircut reserved the slot. On August 23 the previous model estimated 0.019434 XOR after fees on the new lot and 0.011403 XOR of temporary displacement. That left 0.008032 XOR in favor of entering.

The new calculation priced ordinary contention at 0.011117 XOR and the shared slot at 0.008561 XOR. The combined cost exceeded expected earnings by **0.000244 XOR**, so Smart waited. The group retained 0.365666 XOR more than the previous model. Its subsequent receipt history added another 0.045727 XOR on September 6. This very small forecast margin, one changed schedule and one historical example of slot use provide weak evidence for a general improvement.

## Why the estimate was too low

The [paired replays](../../../scripts/bots/smart-slot-value-pairs.ts) measured how much the reference's early orders added when ordinary alternatives were still available. The following table shows **enabled minus disabled** in XOR across the 24 schedules per date and liquidity assumption. These figures measure the value of preserving a slot for the existing rule. The previous table measured the effect of spending it earlier.

| Grant start | Liquidity  | Slots used | Groups with higher cash | Gain to slot owners | Change for peers | Net group benefit |
| ----------- | ---------- | ---------: | ----------------------: | ------------------: | ---------------: | ----------------: |
| Jul 26      | Hourly     |         24 |                      24 |           +0.536797 |        +0.233963 |         +0.770760 |
| Aug 23      | Hourly     |         24 |                      24 |           +9.570451 |        +0.000000 |         +9.570451 |
| Sep 06      | Hourly     |         24 |                      24 |           +2.283697 |        −1.283794 |         +0.999903 |
| Jul 26      | Persistent |         24 |                      24 |           +0.490406 |        +0.000000 |         +0.490406 |
| Aug 23      | Persistent |         24 |                      24 |           +9.570451 |        +0.000000 |         +9.570451 |
| Sep 06      | Persistent |         24 |                      23 |           +1.865781 |        −1.518795 |         +0.346986 |

The [forecast audit](../../../scripts/bots/smart-slot-value-scores.ts) covers all 48 mechanical one-hour opportunities per liquidity simulation, including declines. On August 9 no qualifying historical slot use remained at the elapsed time of the quote. The estimated value was zero. The reference never used its slot in those grants. On August 23 just one of seven earlier unsigned grants had a qualifying use. The model assigned about a 14.3% chance of exercise and expected it 189 hours later. The reference exercised the slot 264 hours later in every schedule for that start.

| August 23 estimates and outcomes, summed XOR                          |   Hourly | Persistent |
| --------------------------------------------------------------------- | -------: | ---------: |
| Estimated benefit from keeping the slot                               | 0.110109 |   0.070058 |
| Benefit if exercise were known with certainty at the estimated payoff | 0.770760 |   0.490406 |
| Actual benefit from keeping the slot                                  | 9.570451 |   9.570451 |
| Estimated earnings from entering early                                | 3.230477 |   3.129385 |
| Actual earnings on the early lots                                     | 0.584850 |   0.584850 |

Correcting only the chance of slot use would have left most of the forecast error. The historical payoff came from July 26 alone. The later slot proved much more valuable, while the early lots earned less than a fifth of their projected profit. This comparison uses the realized exercise decision only for error attribution. It never enters the trading rule.

For four of the 48 opportunities in each liquidity simulation, earlier orders changed both the size and the delay estimate on the mechanical path. Restricting the comparison to the other 44 identical quotes leaves the same conclusion. The estimated slot values summed to 0.096509 and 0.056458 XOR, against a realized 7.975376 XOR under either assumption. Repeated schedules offer little evidence about how often this pattern will recur.

## Execution and frequency checks

The 12 fixed-delay checks used five or ten wallets, half sale depth, a 50 basis point haircut and seed 17. The primary model earned less cash than the reference in 11 of the 12 checks. All added lots in the 12–90 second and 3–15 minute checks closed profitably. With one hour of delay, none of eight added orders recovered their fees by expiry. Three of the four hour-long checks added an unsold position. Two increased paid failures. The sole cash improvement of 0.000534 XOR per scheduled wallet became a loss of 0.021230 XOR after removing the strongest start. Worst drawdown rose by as much as 1.98 percentage points across the fixed checks.

Reconsidering later consecutive hours added one losing round trip to each five-wallet, 3–15 minute simulation. In the four overlapping calendar checks below, it left two or three additional positions unsold and earned less than the single opportunity in every case. Changes are relative to the reference across 163 daily starts per schedule, including 107 approvals. Worst drawdown was unchanged in these four checks.

| Liquidity  | Wallets | Rule       | Fills | Round trips | Idle wallets | Paid failures | Unsold | Net XOR per wallet | After best start removed |
| ---------- | ------: | ---------- | ----: | ----------: | -----------: | ------------: | -----: | -----------------: | -----------------------: |
| Hourly     |       5 | Slot value |   +16 |          +8 |           −8 |             0 |      0 |          −0.001002 |                −0.001118 |
| Hourly     |       5 | Reconsider |   +21 |          +9 |          −12 |             0 |     +3 |          −0.006050 |                −0.006197 |
| Hourly     |      10 | Slot value |   +14 |          +7 |           −7 |             0 |      0 |          −0.000645 |                −0.000704 |
| Hourly     |      10 | Reconsider |   +16 |          +7 |           −9 |             0 |     +2 |          −0.002215 |                −0.002284 |
| Persistent |       5 | Slot value |   +18 |          +9 |           −9 |             0 |      0 |          −0.001147 |                −0.001264 |
| Persistent |       5 | Reconsider |   +27 |         +12 |          −15 |             0 |     +3 |          −0.006539 |                −0.006689 |
| Persistent |      10 | Slot value |   +12 |          +6 |           −6 |             0 |      0 |          −0.000562 |                −0.000621 |
| Persistent |      10 | Reconsider |   +14 |          +6 |           −8 |             0 |     +2 |          −0.002133 |                −0.002201 |

## How the model values the slot

Each group has one early signature across its 336-hour session. A qualifying watch lets the group buy before ordinary confirmation. Even a failed early buy uses the allowance. Selling the position does not restore it.

1. **Measure what the slot added.** For each [reference](../smart-second-entry/README.md) grant that exercised its slot, the [paired replay](../../../scripts/bots/smart-slot-value-pairs.ts) rebuilt every wallet's initial buy receipts, including failures. It had to reproduce the original watches, orders and outcomes exactly. It then disabled early signatures for that grant while keeping ordinary confirmations, queues, clocks and starting history. The change in total spendable XOR across the group measures the slot's benefit through expiry, including substitute trades. A grant that never spent the slot has zero benefit. The pairs isolate one grant at a time. A strategy run with the slot disabled across successive grants could generate different receipt histories.
2. **Estimate whether the group will use it.** At a quote the [model](../../../scripts/bots/smart-slot-value-model.ts) can see only grants that expired by this grant's start in the same panel, nonoverlapping calendar phase, liquidity simulation and delay schedule. It selects approved groups still unsigned at the same elapsed time, including idle ones. It counts later slot uses in currently eligible market directions per remaining first watch. Multiplying by the current number of wallets that still have a first watch yields an estimated probability, capped at one. Watches at the exact quote time do not reduce that count.
3. **Price the opportunity.** Multiply that probability by the mean signed group benefit on matching historical uses, floored at zero. A group with no possible qualifying direction or no remaining wallets has no future slot value in this model. If use remains possible and historical exposure is absent, the model declines the trade. With exposure but no matching historical uses it estimates zero. This last case carries considerable uncertainty.
4. **Compare with entering.** Keep the [previous fee and displacement checks](../smart-displacement/protocol.md). Using past first lots, lengthen each execution delay to at least the wallet's current estimate. Charge every settled fee, including failed sale retries, and stop at hour 335, the last observed close. On the disabled paths, estimate the ordinary trades blocked during the pending buy and the single wallet's share while holding DAI. The proposed lot's after-fee earnings must strictly exceed that temporary cost plus the lost slot value. The earlier cost estimate is a separate prerequisite. The two overlapping estimates are never added together.

The [primary policy](../../../scripts/bots/smart-slot-value-study.ts) skips the first fresh proposal and checks only the following signal hour. The activity diagnostic can reconsider after each pair of consecutive eligible hours. A gap restarts the pair. Both policies give ordinary orders priority, allow wallet rotation and end the extra opportunity on any signed buy, including a paid miss or a pending order. Each uses its own subsequent orders and receipt histories.

## Interpretation

The [protocol](protocol.md) and decision code were frozen before scoring. The two development panels end on December 16, 2026 at 06:00 UTC. Across all primary comparisons there are just 14 disjoint starts, ten approved. Repeated wallet counts, clocks and liquidity assumptions reuse those same prices. The same panels informed previous experiments. The separate overlapping calendar shares those prices as well. There was no threshold search. Removing a start excludes its earnings without retraining subsequent decisions.

The holdout stayed untouched. No app settings, signing behavior or live orders changed. The results cannot establish future profitability.

## Verification

The eight-part and seven-part runs produced identical ledgers for all 64 schedules. Rebuilding the [summary](summary.json) from the [archive](replay.ndjson.gz) and from the second run gave the same result. The [audit](../../../scripts/bots/smart-slot-value-audit.ts) reconstructed the decisions from logged wallet watches, quote terms and prior paired grants. Independent receipt accounting reconciled the reference, previous displacement policy and both new policies under both liquidity assumptions.

A separate calculation checked 264 grant pairs and 1,663 proposal forecasts, including both recurring and single opportunities. All 21 new tests and 178 related regression tests passed. Prettier and ESLint passed. The scoped TypeScript check reproduced 370 pre-existing diagnostics and added none.

## Reproduction

Use Node 26 and the repository's pinned Yarn dependencies. From the repository root, verify the sealed files and rebuild the summary from the development archives.

```sh
set -eu
out="$(mktemp -d)"
s=scripts/bots/smart-slot-value
r=docs/reports/smart-slot-value
shasum -a 256 -c "$r/evidence.sha256"
shasum -a 256 -c "$r/protocol.sha256"
node --import tsx "$s-study.ts" --manifest | cmp - "$r/protocol.sha256"
node --import tsx "$s-report.ts" "$r/replay.ndjson.gz" > "$out/summary.json"
cmp "$r/summary.json" "$out/summary.json"
```

Continue in the same shell to replay the calendars in a private copy of the archived engine. To partition the run, append a zero-based worker index and worker count to the study command. Each worker owns complete schedules.

```sh
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(cd "$root" && node --import tsx "$s-study.ts" "$out/run")
node --import tsx "$s-report.ts" "$out/run" > "$out/repeated.json"
cmp "$r/summary.json" "$out/repeated.json"
yarn test:unit tests/unit/scripts/bots/smart-slot-value-*.spec.ts
```
