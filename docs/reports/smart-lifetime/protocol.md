# Orders that expire: protocol

SORA v2 · XOR/DAI · Development simulation · Frozen 22 December 2026 before any replay of an expiring order

## Question

What happens to the [one-early-entry reference](../smart-second-entry/README.md) when a signed order can only be included for a limited time after its quote, as in the shipped app?

This is mostly a correction of the simulator. The policy is unchanged. Nothing is fitted, and no threshold is chosen from results.

## The rule

Every signed order gets a window `L`, measured from its quote.

- Drawn delay at most `L`: the order settles exactly as in the reference. It fills, or it fails and pays 0.100020612589707326 XOR.
- Drawn delay above `L`: the order **expires** at quote + `L`. It has no receipt, fill or charge. Cash, DAI and the fee budget do not change.

Two windows, both reported whatever they show:

| Arm       |     `L` | Source                                                                                              |
| --------- | ------: | --------------------------------------------------------------------------------------------------- |
| `life414` |   414 s | Shipped app: at most 30 s from preparation to broadcast, then `era: 64`, 64 blocks of 6 s           |
| `life126` |   126 s | The same with `era: 16`. This is an app change that has not been made                               |
| `shadow`  | 3,600 s | The longest delay the clock can draw, so nothing expires. Must equal the archived reference exactly |

No other window will be run.

## State after an expiry

The reference point is an **unsigned refusal**: the wallet proposes an order, the group's reservation is taken, nothing is signed and the wallet quotes again at its next slot. An expiry leaves the wallet in the state of a refusal at the same instant, or in a stricter one.

| State                        | After an expiry                                                                            | Compared with a refusal       |
| ---------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------- |
| Cash, DAI, fees, trade count | Unchanged                                                                                  | Same                          |
| Time                         | The wallet is busy until quote + `L`. It acts again at its next scheduled quote after that | Stricter                      |
| Entry watch and confirmation | Used up by the signature. A new entry needs a new watch and a new confirmation             | Same                          |
| Retry permission             | Only a paid failure grants one. An expiry neither grants nor removes it                    | Same                          |
| Previous sale offer          | Void, as after any signature. The lower target for a second consecutive offer is lost      | Stricter                      |
| Quote slot                   | Returns to the rotation. The offset is not held for a consecutive offer                    | Follows from the previous row |
| Group's one early entry      | Spent when signed. Not refunded                                                            | No refused case exists        |
| Eligibility for early entry  | Lost for this session once the wallet has signed anything                                  | Stricter                      |
| Measured delays              | No observation, in this session or in later starts                                         | Same                          |
| Mark-to-market and drawdown  | No extra mark. Hourly marks continue                                                       | Same                          |
| Group reservation            | Held until quote + `L`, then released. A quote at that exact instant can take it           | Stricter                      |

**Why no delay observation.** The policy learns from inclusion times. An expired order has none. The alternatives are worse. Recording `L` would tell the policy that inclusion took less than the one-hour stress it assumes without evidence, and it would switch on sale rules that need a measured delay. Recording one hour would invent a measurement. The consequence is reported: a wallet's history now holds only orders that were included in time.

**The app is stricter than this simulation.** It stops the session when an order is not final after 90 s and keeps the reservation until it finds the order on chain. The simulated wallet continues at its next scheduled quote. The difference is described in the report and is not simulated.

## Event order and liquidity

- Receipts and expiries due at an instant are processed before new quotes at that instant.
- An expiry does not touch the pool, the fill sequence or the collision counters. This holds for hourly replenishment (`phaseReplay`) and persistent impact (`withCarryReplay`). Only the reservation and the wallet's own clock change.
- An order whose window closes at or before the last observation expires. One whose window closes later stays pending, with no receipt, as in the reference.
- The policy is told only that the order lapsed and when. It gets no book, no drawn delay and no hint of whether the order would have filled.

## What stays fixed

The reference's code decides everything else: signals, sizes, minimums, sale targets, confirmations, quote rotation, reservations and the one early entry per group. The delay draws are the archived ones, by seed, wallet and hour. The regime rule keeps its archived wait-only labels. Those were simulated with the old delays, so they still contain one-hour orders. Changing them would change the policy.

## Known before any scoring

- In the reference's 48 primary schedules, 2,241 orders with delays up to 2,700 s had no paid failure. The 49 with 3,600 s had 14, and 8 more were pending at the end.
- Books change on the hour and quotes fall in the first 15 minutes. No order with a delay of at most 414 s can meet a changed historical book, and reservations exclude same-side peers. **Both arms will therefore show zero paid failures by construction.** That is a property of the replay, not a result.
- With one hour of delay on every order, both arms can never fill. With 12 to 90 s, both arms must equal the reference.
- Reducing failures in every schedule is impossible in the 34 of 48 schedules where the reference has none. That gate will be reported as failed.
- The replay has no price moves inside an hour, so it cannot compare the two windows on failure risk.

## Runs

All 64 cases of the reference: 48 primary schedules, 12 fixed delay profiles and 4 overlapping calendars, each replayed over its full calendar with uninterrupted histories. Two complete passes with different partitions must agree byte for byte. The shadow uses the same patched code as the two arms and must reproduce the archived reference text exactly.

## Audit

The audit reads the ledger and the pinned panels. It does not import the replay, the book, the reservations, the clock or the older audits. It checks:

1. Each order's drawn delay, recomputed from the seed, wallet and hour. Expired orders have a delay above `L`, all others at most `L`.
2. Each expired order: closed at quote + `L`, no receipt, no fee, no balance change, and its side is free again from that instant.
3. Each included order: priced on the pool rebuilt from historical reserves and earlier fills, with the reference's formula, haircut and fee.
4. Cash, DAI, fees, fills, failures and round trips of every wallet, rebuilt from its receipts.
5. One outstanding buy and one outstanding sale per group. Every refusal has an active holder.
6. Every quote time follows the rotation, and every missing quote is explained by an outstanding order.
7. The arm equals the shadow up to the first expiry of each chain of starts.

Two causality checks use the engine. Replacing every drawn delay above `L` with other values above `L` must change nothing but the recorded delay. Changing later reserves, the haircut or later delays must not change earlier signatures.

## Scoring

`viabilitySummary` and `viabilityGates` against the fixed comparator, per liquidity book, never pooled. An expired order is not a trade: a wallet with only expired orders counts as idle and is also counted separately. The predeclared [gates](../smart-viability/gates.md) apply as written.

**Three effects, by identity.** For each wallet session, change in spendable XOR = removed failures + lost fills + everything after.

- _Removed failures_: reference orders with a delay above `L` that failed. Each returns one network charge.
- _Lost fills_: reference orders with a delay above `L` that filled. For a purchase, remove the net cash of its whole lot, including its sales. For a sale of a lot bought in time, remove the sale's proceeds net of its network charge. The lot is then unsold.
- _Everything after_: the remainder. New quotes, repeated sales, freed reservations, different pool impact and different delay histories.

The same split is reported for fills and round trips.

## Decision rule

The arm qualifies only if every gate passes in both books. Any failed gate means it is reported as failed and is not proposed as a policy or a new baseline. Whatever the result, both panels have been used for at least 138 earlier policy arms, so nothing here is predictive validation.
