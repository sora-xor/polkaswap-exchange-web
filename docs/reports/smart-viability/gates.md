# Predeclared research gates

SORA v2 · XOR/DAI · Consolidated 22 December 2026 UTC from the existing protocols. No gate was added or softened.

> **No policy can pass the existing gate set against this reference.** Every one of the 48 primary schedules must show _strictly fewer_ paid failures. The one-early-entry reference has **zero** failures in 34 of them: 15 of 24 with hourly replenishment and 19 of 24 with persistent impact. Four earlier protocols already say so. Report the strict result as failed, state how many schedules could have passed, and never call this gate waived.

`scripts/bots/smart-viability-gates.ts` applies the measured gates to a study's `summary.json`:

```sh
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
  scripts/bots/smart-viability-gates.ts docs/reports/smart-NAME/summary.json
```

It refuses a different comparator, missing wallets, schedules or starts, and unreconciled per-start changes. On the archived `smart-affordable` and `smart-cycle` summaries it reproduces every gate those reports recorded, including zero of 48 schedules passed.

## Checklist

Both liquidity books must pass every line. "More", "higher", "fewer" and "lower" are strict. Changes are candidate minus the sealed [one-early-entry reference](../smart-second-entry/README.md).

### A. In each of the 24 primary schedules per book

| #   | Requirement                                                 | Key in the summary        |
| --- | ----------------------------------------------------------- | ------------------------- |
| A1  | Positive mean spendable XOR after fees                      | `positiveCash`            |
| A2  | Higher mean spendable XOR                                   | `moreCash`                |
| A3  | More filled orders                                          | `moreFills`               |
| A4  | Fewer idle approved wallets                                 | `fewerIdle`               |
| A5  | Fewer paid failures. Unattainable in 34 of 48 schedules     | `fewerFailures`           |
| A6  | Lower worst individual drawdown                             | `lowerDrawdown`           |
| A7  | No additional unsold positions                              | `noMoreOpen`              |
| A8  | No worse mean marked change                                 | `nonWorseMarked`          |
| A9  | Positive cash improvement after omitting each start in turn | `positiveWithoutAnyStart` |

### B. Over all 1,800 approved sessions per book

| #   | Requirement                                                  | Reference, hourly / persistent |
| --- | ------------------------------------------------------------ | ------------------------------ |
| B1  | More settled dual wins                                       | 192 / 166                      |
| B2  | More dual wins that survive one extra network charge         | 61 / 49                        |
| B3  | No fewer dual wins where passive XOR was flat or down in DAI | 74 / 74                        |
| B4  | Higher spendable XOR                                         | 64.970013 / 67.102659          |
| B5  | Higher marked XOR                                            | 92.465932 / 85.825519          |
| B6  | More completed round trips                                   | 606 / 505                      |
| B7  | More filled orders                                           | 1,239 / 1,029                  |
| B8  | Fewer idle approvals                                         | 1,328 / 1,434                  |
| B9  | Fewer paid failures                                          | 9 / 5                          |
| B10 | Lower worst drawdown                                         | 7.91% / 7.91%                  |
| B11 | No more unfinished sessions                                  | 27 / 19                        |

### C. Concentration, per book

| #   | Requirement                                                                                                                       |
| --- | --------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Additional dual wins **and** spendable XOR stay positive after removing any one of the 14 starts, with all its wallets and clocks |
| C2  | Both stay positive after removing any of the 12 adjacent pairs of starts within a panel                                           |

### D. Reported separately, never pooled with A to C

| #   | Requirement                                                                               |
| --- | ----------------------------------------------------------------------------------------- |
| D1  | The 12 fixed-profile checks (12–90 seconds, 180–900 seconds, one hour)                    |
| D2  | The four overlapping calendars                                                            |
| D3  | The one-hour stress, called out on its own. The protocols set no numeric threshold for it |

### E. Evidence, checked by hand

| #   | Requirement                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| E1  | Rule, model form and outcome definition frozen in `protocol.md` with a `protocol.sha256` before scoring. No change after scores                  |
| E2  | Only the two pinned panels through 2026-12-16T06:00Z. Holdout untouched                                                                          |
| E3  | The reference reproduced exactly in shadow, action by action, before the candidate changes anything                                              |
| E4  | Two complete passes with different partitions and byte-identical records                                                                         |
| E5  | Forecasts audited from the historical prefix alone. No endpoint, realized delay or future idle status in a decision. Labels mature before launch |
| E6  | Every signature, fee, receipt, reservation and balance reconciled. No failed order caused by a participating peer (`collisionMisses` is zero)    |
| E7  | Full calendars replayed by schedule, without resetting receipt histories                                                                         |
| E8  | 14 disjoint starts, ten approved, as the unit of evidence. A list of all attempted ideas kept with the result                                    |

Passing everything would still not be a profitability claim. The protocols reserve that for new observations.

## Where the sources differ

| Topic                   | Wordings                                                                                                       | Kept              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------- |
| Wins after one more fee | Dual margin: no decline. Cycle and execution research: must improve                                            | Must improve (B2) |
| Marked XOR              | Queue, per schedule: no worse. Dual margin, per book: must improve                                             | Both (A8, B5)     |
| Start deletion          | Queue: spendable XOR in each schedule. Dual margin and cycle: spendable XOR and dual wins per book             | Both (A9, C1)     |
| Adjacent pairs          | Only cycle and execution research                                                                              | C2                |
| Fills                   | Named in the queue and dual margin protocols, not in the cycle protocol                                        | A3, B7            |
| Unfinished sessions     | Queue: unsold positions per schedule. Dual margin and cycle: unfinished sessions, which include pending orders | Both (A7, B11)    |

One reading stays open. "Reject a result dependent on any single start or adjacent pair" could also cover the wins that survive another fee. The module reports that number as `buffered` without gating on it, because no protocol names it.

## Attainability

Measured from the archived reference (`docs/reports/smart-second-entry/replay.ndjson.gz`):

|                                                          | Hourly   | Persistent |
| -------------------------------------------------------- | -------- | ---------- |
| Primary schedules with zero paid failures                | 15 of 24 | 19 of 24   |
| Total paid failures                                      | 9        | 5          |
| Schedules whose worst drawdown falls on the 31 May start | 15 of 24 | 15 of 24   |
| On the 28 June start                                     | 6 of 24  | 6 of 24    |
| On the 14 June start                                     | 3 of 24  | 3 of 24    |

An earlier report found the same failure counts (`docs/reports/smart-regime-odds/README.md:33`):

> Fifteen ordinary and nineteen persistent controls already had zero failures, making a strict reduction impossible there. The original requirement remains in force for this experiment.

A single wallet sets the worst drawdown in every schedule, and it belongs to a trade the reference already makes. A policy that only adds entries and leaves those trades alone cannot pass A6 or B10. Passing needs a change to incumbent entries, sizes or exits on those starts.

## Sources, verbatim

`docs/reports/smart-queue/protocol.md:21`, the shared queue criteria:

> Use the inherited economic criteria in each primary comparison. Require positive and higher spendable XOR after fees, more fills, fewer idle approvals and failures, lower worst individual drawdown, no additional unsold positions, no worse mean marked change and a positive cash improvement after omitting each start in turn. Require all 24 comparisons on both books for each timing policy. Keep the outsider stress separate. Count post-refusal fills, completed cycles, session gains and losses, concentration and changes in priority effects.

`docs/reports/smart-queue/protocol.md:17,20`:

> Run twice with different partitions.

> Reject any same-output overlap among participants. Verify every signed order, fee, refusal and reservation interval separately.

`docs/reports/smart-cycle/protocol.md:19`, the full-cycle criteria:

> Require the [shared queue criteria](../smart-queue/protocol.md) for all primary comparisons plus higher completed cycles, joint gains and gains surviving one extra fee in each liquidity book. No increase in unfinished sessions or decline in dual wins where passive XOR did not appreciate. Spendable and dual improvements must survive removing any one start or any adjacent pair of 14-day starts in the same panel, with all wallets and clocks removed together from attribution. Check the one-hour stress separately. No selection by results. Fourteen disjoint starts, ten approved, and repeated exploration of the same panels cannot establish live profitability.

`docs/reports/smart-cycle/protocol.md:17`:

> Use the two frozen development panels through December 16, 2026 at 06:00 UTC. Reproduce the entire comparator in shadow, then replay the challenger on the same clocks. All labels for the original rule must mature before launch. Record unsigned forecasts and signed receipts. Audit forecasts using only the historical prefix and reconcile all signatures. Keep all 48 primary mixed-delay schedules, 12 fixed-delay checks and four overlapping calendars separate. Replay full calendars by schedule, with no resetting of learned receipt histories to improve outcomes. Repeat with a different partitioning and compare ledgers. No endpoint, realized delay or future idle status may inform an order.

`docs/reports/smart-dual-margin/protocol.md:25`, further consideration:

> Neither policy is eligible for a live change. Further consideration requires both liquidity assumptions to improve settled dual wins, spendable and marked XOR, completed trades, fills, inactivity, paid failures and worst drawdown, with no increase in unfinished sessions or decline in wins after another fee. Incremental dual wins and cash must remain positive without any one calendar start. Count displacements and delayed consequences in the whole group. Do not choose a model or retune by observed outcomes.

`docs/reports/smart-execution-research/README.md:224`, the two added requirements:

> Preserve the [joint evaluation criteria](../smart-queue/protocol.md) and add two requirements in both books. The number of dual winners surviving one extra charge must improve, and the number beating both benchmarks when passive XOR is flat or down must not fall. Reject a result dependent on any single start or adjacent pair. Include signed attempts, fills, closed cycles, idle and refused sessions, paid failures, unfinished positions, drawdown and after-fee spendable and marked balances. Keep the one-hour stress separate.

`docs/reports/smart-affordable/protocol.md:16`:

> Use the [full-cycle criteria](../smart-cycle/protocol.md), including all 48 primary schedule comparisons and both book-level tests, 12 fixed-profile checks and four overlapping calendars separately. [...] Verify the second pass with a different partition or independent reconstruction. Audit both sets of decisions, balances, queue and execution.

`docs/reports/smart-second-entry/protocol.md:22`:

> Keep every [original economic requirement](../smart-queue/protocol.md) in each of 24 primary comparisons on each book. This includes strictly fewer failures and lower worst drawdown. Some controls already have zero failures, so this test alone cannot qualify a release.

`docs/reports/smart-cohort/protocol.md:20`, the origin of the nine criteria:

> A pass requires positive and higher mean spendable XOR after fees, more fills, fewer idle approvals, fewer failures and lower worst individual drawdown, no additional open positions, no lower mean marked change, and positive cash improvement after omitting any one start. Require every primary comparison to pass. Measure distribution across wallets and earlier versus recent panel sensitivity. No search for a better seed or timing threshold.

Referenced protocols that repeat the same criteria and add nothing stricter for this purpose: `smart-rotate/protocol.md:18`, `smart-admission/protocol.md:25`, `smart-regime-odds/protocol.md:25`, `smart-first-group/protocol.md:23` ("Some controls have zero failures, so strict promotion is already out of reach"), `smart-idle-timing/protocol.md:28` ("making universal strict improvement impossible"), `smart-displacement/protocol.md:31`, `smart-slot-value/protocol.md:29`, `smart-backlog/protocol.md:21` and `smart-wallet-earnings/protocol.md:17`. The last also asks for "no decline in active median or increase in losses" for an exit rule. Four of them add a claim test: at least one formerly idle group must complete a profitable cycle before a study may claim new profitable activity.
