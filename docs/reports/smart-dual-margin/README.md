# Can a Smart entry earn both XOR and DAI?

SORA v2 · XOR/DAI · Development study · December 21, 2026 UTC

**Expansion put 32 more wallets ahead in both XOR and DAI and reduced idle sessions by 56 under each liquidity assumption.** Deducting one additional network fee erased the increase in the number of winners. Four more buys failed in each. Spendable XOR fell with hourly replenishment and increased with persistent impact. Keep the one-entry reference for comparison. Neither new rule passed the predeclared criteria for further consideration.

## Results across the main schedules

Each row represents 2,520 fresh simulated wallet sessions across the same 14 starts. Of these, 1,800 were approved and 720 refused. Active sessions include failed submissions. The four currency outcomes cover settled active wallets only. An unfinished wallet holds DAI or has a pending order. “Still ahead” is a subset of the dual winners. Each row uses the same historical dates and repeated allocations.

| Liquidity  | Rule      | Active | Idle | Settled dual gains | Still ahead after one more fee | XOR gain only | DAI gain only | Neither | Unfinished | Median active gain in XOR |
| ---------- | --------- | -----: | ---: | -----------------: | -----------------------------: | ------------: | ------------: | ------: | ---------: | ------------------------: |
| Hourly     | Reference |    472 | 1328 |                192 |                             61 |           249 |             0 |       4 |         27 |                 +0.090575 |
| Hourly     | Expansion |    528 | 1272 |                224 |                             61 |           265 |             0 |       8 |         31 |                 +0.081584 |
| Hourly     | Strict    |     96 | 1704 |                 60 |                              0 |            36 |             0 |       0 |          0 |                 +0.229279 |
| Persistent | Reference |    366 | 1434 |                166 |                             49 |           181 |             0 |       0 |         19 |                 +0.115533 |
| Persistent | Expansion |    422 | 1378 |                198 |                             49 |           201 |             0 |       4 |         19 |                 +0.082731 |
| Persistent | Strict    |     96 | 1704 |                 60 |                              0 |            36 |             0 |       0 |          0 |                 +0.229279 |

The [reference](../smart-second-entry/README.md) allows one early buyer per group. Expansion gives the group another opportunity to use that slot before anyone signs. Strict applies the same test to **all** available buys. Fewer than half of approved wallets submitted any order under every rule, so median spendable gain across all approvals remained zero. The strict rule’s higher median active gain came with just 96 active wallets out of 1,800.

**Purchasing power matters.** Expansion increased the share of approvals that gained in both currencies from 10.67% to 12.44% with hourly replenishment and from 9.22% to 11.00% with persistent impact. The overall number with a positive DAI mark stayed at 621 in each case. Simply holding XOR would have produced 540 such sessions. The median DAI return across approvals remained about −0.63% for every rule, compared with −0.64% for passive XOR. Gains in one currency can mask a loss in the other.

These are total gains and fees in XOR across repeated allocations. Fees have already been deducted. Each successful buy or sale counts as one fill. A round trip ends when its last DAI is sold. Pending sales can overlap unsold inventory. Idle groups have no submissions from any wallet.

| Liquidity  | Rule      | Spendable gain in XOR | Marked gain in XOR | Fees in XOR | Fills | Round trips | Idle groups | Paid failures | Unsold | Pending | Worst drawdown |
| ---------- | --------- | --------------------: | -----------------: | ----------: | ----: | ----------: | ----------: | ------------: | -----: | ------: | -------------: |
| Hourly     | Reference |            +64.970013 |         +92.465932 |  134.804906 |  1239 |         606 |          80 |             9 |     27 |       8 |          7.91% |
| Hourly     | Expansion |            +63.216703 |         +95.113841 |  145.982484 |  1339 |         654 |          48 |            13 |     31 |       8 |          7.91% |
| Hourly     | Strict    |            +30.024148 |         +30.024148 |   20.843617 |   192 |          96 |         144 |             0 |      0 |       0 |          3.05% |
| Persistent | Reference |            +67.102659 |         +85.825519 |  111.740364 |  1029 |         505 |          80 |             5 |     19 |       0 |          7.91% |
| Persistent | Expansion |            +69.929326 |         +88.652199 |  123.341631 |  1133 |         557 |          48 |             9 |     19 |       0 |          7.91% |
| Persistent | Strict    |            +30.024148 |         +30.024148 |   20.843617 |   192 |          96 |         144 |             0 |      0 |       0 |          3.05% |

Expansion gained 48 completed cycles with hourly replenishment and 52 with persistent impact. The strict test reduced the worst drawdown to 3.05% and eliminated paid failures, but removed most of the trades and earned far less XOR. A low failure count alone gives a misleading picture when so many sessions stay idle.

## Where the earnings went

The table compares each new policy with the same wallet in the reference. “Without best start” removes all wallets and schedules from the single most favorable date for the indicated change, independently for each column. Subsequent decisions stay fixed.

| Liquidity  | Rule      | Added dual gains | Lost dual gains | Net dual change | Net without best start | Cash change in XOR | Cash change without best start |
| ---------- | --------- | ---------------: | --------------: | --------------: | ---------------------: | -----------------: | -----------------------------: |
| Hourly     | Expansion |               44 |              12 |              32 |                      8 |          −1.753310 |                      −3.606461 |
| Hourly     | Strict    |               44 |             176 |            -132 |                   -156 |         -34.945865 |                     -57.291421 |
| Persistent | Expansion |               40 |               8 |              32 |                      8 |          +2.826668 |                      +1.613296 |
| Persistent | Strict    |               44 |             150 |            -106 |                   -130 |         -37.078510 |                     -49.560510 |

Both expansion runs advanced 44 purchases. All 44 completed at a profit in XOR. The **32 in previously idle groups** earned 1.655803 XOR combined, including both pool and network charges. All 32 also beat the initial DAI value at expiry. None would retain both gains after one additional fee. Membership in a previously idle group is known only from the paired replay. The decision sees only that no order has been signed yet.

The other 12 purchases came from the June 14 start and earned 8.864751 XOR on the new lots. None of those lots alone earned enough to keep the starting DAI value at expiry. Other wallets in the affected groups lost trading opportunities. Changes in settled buy history also affected later sessions, including groups with no early purchase.

| Expansion cash change by source     |        Hourly |    Persistent |
| ----------------------------------- | ------------: | ------------: |
| Added lots through their final sale |    +10.520554 |    +10.520554 |
| Other trades by the same wallets    |     +1.006438 |     +1.006438 |
| Other wallets in those groups       |     −8.018038 |     −8.657818 |
| Groups with no added purchase       |     −5.262264 |     −0.042506 |
| **Total XOR**                       | **−1.753310** | **+2.826668** |

The June 28 start accounted for four net additional open positions with hourly replenishment. Across all groups on that date spendable XOR fell 4.585600 and marked value fell 0.184380. July 26 accounted for all four additional failed buys under both assumptions. The [wallet history](../../../scripts/bots/smart-latency-history.ts) carries completed purchase observations into later allocations even though the cash balance resets. Simply adding up the returns of the new lots misses those consequences.

The count of dual winners still increased by eight after deleting July 12, the most favorable start for that count. Under hourly replenishment the spendable gain relative to the reference was already negative before dropping any start. Under persistent impact the improvement remained +1.613296 XOR without its best start. Marked gains increased by 2.647910 and 2.826679 XOR respectively across the full main schedules.

## Delay sensitivity

The following changes are relative to the reference and summed within each separate diagnostic profile. The overlapping schedules use 163 additional starts per schedule and reuse market history. Their totals have a different denominator from the main comparison.

| Delay check               | Extra settled dual wins, hourly | Cash change, hourly XOR | Extra settled dual wins, persistent | Cash change, persistent XOR |
| ------------------------- | ------------------------------: | ----------------------: | ----------------------------------: | --------------------------: |
| Normal, 12–90 seconds     |                              +2 |               +0.083439 |                                  +2 |                   +0.077452 |
| Slow, 3–15 minutes        |                              +4 |               +1.073997 |                                  +4 |                   +1.027758 |
| One hour                  |                               0 |               −0.806550 |                                   0 |                   −0.806550 |
| Overlapping starts, mixed |                             +23 |               +4.389915 |                                 +15 |                   +3.038168 |

Expansion’s normal and slow profiles showed small improvements. At a full hour of delay the improvement disappeared and spendable XOR fell under both assumptions. The strict screen reduced the number of settled dual winners in all four diagnostics. No primary schedule for either policy passed all [original joint criteria](../smart-queue/protocol.md). Additional trades in this study were too sensitive to fees, later order failures and inventory risk to justify a live change.

## What the model knows before a purchase

The [entry model](../../../scripts/bots/smart-dual-margin-model.ts) knows the current bid, the wallet’s settled balance and fee allowance, the pool’s launch rate and the time remaining. Each 336-hour allocation starts with **10 XOR including the 2 XOR fee allowance**. A gain in both currencies requires a final spendable balance above 10 XOR and a final DAI value above the DAI equivalent of 10 XOR at launch. All calculations use integer base units and exact comparisons. A wallet with inventory or a pending swap cannot count as a settled winner.

1. Take the preceding 502 hourly reserve observations, excluding the quote hour. For each possible historical origin with enough time to cover the remaining session, compare the same size’s buy quote one hour apart at the 50 basis point haircut. Charge a network fee on a miss. On success assume only the DAI guaranteed by the proposed bid.
2. Reprice that lot against the historical sale books at both full and half liquidity. Follow the first eligible sale through a further hour of delay. Apply the pool charge, slippage, impact ceiling and network fees. Charge failed sales and require fresh qualifying prices before retrying. Unsold DAI gets zero spendable proceeds.
3. After following the historical exit, compare the resulting wallet with its starting wealth in both currencies at the historical path’s end. The terminal rate cannot guide the simulated sale. Require a profitable lot and a session ahead in both units on a strict majority of paths. Also require positive aggregate spendable change. Both checks must survive deleting the strongest 24 adjacent origins for each measure at both depths.
4. The [study](../../../scripts/bots/smart-dual-margin-study.ts) tests those decisions in a shared pool. Expansion can advance an otherwise unsigned fresh proposal only before that group’s first submission. The strict screen also tests incumbent early bids, ordinary purchases, repeats and retries. They share the one-entry limit for early bids. Ordinary purchases can still follow. The original hourly confirmations, queue, rotation and sales stay in place.

A forecast assumes a return to levels seen in the past. The one-hour buy test approximates delay risk from a change in historical quotes. It does not claim that the proposed size could have filled at today's price on that historical book. The forecast isolates one lot. Each full policy replay follows later trades, actual simulated inclusion times and competing wallets through the cutoff. Fee sensitivity subtracts another 0.100020612589707326 XOR from settled outcomes, leaving every receipt fixed. It is separate from the fees actually charged.

## Limits and verification

The two development panels end on December 16, 2026 at 06:00 UTC. They were also used for earlier experiments. Only 14 disjoint starts exist, of which ten passed review. Wallets, clock seeds, reserve assumptions and historical paths reuse prices. They do not provide independent samples. Repeated use of this history creates selection risk even with a frozen [protocol](protocol.md) and no parameter sweep. The holdout data stayed untouched.

Simulated delays range from 12 seconds to one hour in six-hour blocks. The 24 primary schedules per liquidity assumption combine five or ten competing wallets, full or half sale depth, 25 or 50 basis point settlement haircuts and three clock seeds. The hourly model resets the pool at every close. The persistent model carries simulated impact through unchanged reserve observations. Twelve single-profile checks and four overlapping calendars are separate diagnostics.

The [audit](../../../scripts/bots/smart-dual-margin-audit.ts) reconstructs the margin forecasts using only historical prefixes, verifies the cash and fee budget before each decision, and matches the signed orders to their quotes and receipts. The [report](../../../scripts/bots/smart-dual-margin-report.ts) scores all wallets, including changes to other traders and later sessions. DAI results use historical reserve ratios. They are spot valuations, exclude an additional conversion and do not represent realized fiat gains. Marked XOR values unsold DAI using the existing conservative liquidation estimate. A quoted sale can still fail.

The eight-way and seven-way partitions produced byte-identical ledgers and [summaries](summary.json) on all 64 schedules. The audit checked 34,001 proposed buys across the two candidate policies, including the slot and pool for each logged unsigned decision. Complete reruns check reproducibility. An independent accounting pass repriced 11,729 receipts across the reference and both policies. The six sets of main results matched for cash, fees, dual gains and margins. All 16 new tests and 212 related regression tests passed locally. Formatting and lint passed. The targeted TypeScript comparison showed the same 370 existing diagnostics as the baseline. There were no app or live execution changes.

## Reproduction

From the repository root with Node 26 and the pinned Yarn release, verify the archived development results.

```sh
s=scripts/bots/smart-dual-margin
r=docs/reports/smart-dual-margin
out="$(mktemp -d)"
shasum -a 256 -c "$r/evidence.sha256"
node --import tsx "$s-study.ts" --manifest | cmp - "$r/protocol.sha256"
node --import tsx "$s-report.ts" "$r/replay.ndjson.gz" > "$out/summary.json"
cmp "$r/summary.json" "$out/summary.json"
yarn test:unit tests/unit/scripts/bots/smart-dual-margin-*.spec.ts
```

To regenerate the development simulation in a private calibration snapshot, use the same variables. The optional final two study arguments select a zero-based partition and total count. Use a fresh directory per complete run.

```sh
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(cd "$root" && node --import tsx "$s-study.ts" "$out/run")
node --import tsx "$s-report.ts" "$out/run" > "$out/repeated.json"
cmp "$r/summary.json" "$out/repeated.json"
```
