# Smart v22 on the original 872 sessions

With five-minute fills, Smart completed a sale in **500 sessions**, up
from 494. All six new starts were KUSD and all six finished in profit.
Mean spendable cash after fees rose from +0.39892 to **+0.42114 XOR**
per start. Failed orders stayed at 79. Unsold positions fell from
35 to 32. With one-minute fills **652 starts completed a sale** in
both versions. They completed 12 more round trips in v22.

In the latest 92, five-minute round trips rose from **178 to 184**
and mean cash rose from +1.70536 to **+1.75870 XOR**. The gains came
from DAI. Coverage stayed at 79 starts. The largest block's share
fell from 60.64% to **58.80%**. It still supplied most of the net cash.

These are overlapping historical simulations. The same starts informed
the strategy, including the latest 92. They provide no independent
estimate of future returns.

## What changed

[Standard Smart v22](../bots-smart-pairs.md#smart-v22) waits for
confirmation after a sharp pullback. It can retry a failed initial order
on a small rebound if a return to the mean would pay for the earlier
failure too. It avoids buying a sharp break from a quiet plateau close
to expiry. A repeat order can use a confirmed discount or a rebound
within a rising range. Smart can take profit earlier after a fast reversal
and briefly wait on a repeated high. Previously approved bots keep
their reviewed rules.

The tables compare v21 → v22 on the same market and start. Each start
has 10 XOR, including a 2 XOR fee reserve, and runs for 14 days. Each
successful or failed order costs 0.100021 XOR in the base case. Both
versions retain the 0.6% pool fee, 0.5% slippage allowance, 1–8 XOR
orders, opening token allowance, 12% pool share limit, 14% sale impact
limit and 3% projected margin. The mean includes idle starts and gives
**zero cash credit for unsold tokens**. Every session faces the recorded
pool independently. Simultaneous users may compete for the same liquidity.

## Five-minute fills

| Starts | With a sale | Round trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 494 → 500 | 706 → 725 | 79 → 79 | 35 → 32 | 58 → 52 | +0.39892 → +0.42114 |
| Without VAL, 654 | 345 → 351 | 515 → 534 | 61 → 61 | 10 → 7 | 29 → 23 | +0.48028 → +0.50990 |
| Latest 92 | 79 → 79 | 178 → 184 | 7 → 7 | 0 → 0 | 1 → 1 | +1.70536 → +1.75870 |
| Latest without VAL, 69 | 59 → 59 | 158 → 164 | 0 → 0 | 0 → 0 | 0 → 0 | +2.21456 → +2.28568 |
| Earlier 728 | 390 → 396 | 496 → 509 | 70 → 70 | 35 → 32 | 57 → 51 | +0.25214 → +0.27201 |
| Non-overlapping 64 | 39 → 40 | 55 → 56 | 8 → 8 | 0 → 0 | 2 → 2 | +0.51078 → +0.51434 |
| Recent non-overlapping 8 | 6 → 6 | 13 → 13 | 1 → 1 | 0 → 0 | 1 → 1 | +2.30079 → +2.30079 |

The number of starts with a sale and no remaining tokens rose from 484
to 490. Those also ending in profit rose from **475 to 481**. Network
fees across the full replay rose from 152.632046 to 156.132781 XOR.
Worst cash change improved from −3.130021 to −3.000021 XOR.
Maximum drawdown across all starts stayed at 38.81%.

| Market, 218 starts each | With a sale | Round trips | Failed orders | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 180 → 180 | 327 → 333 | 36 → 36 | 10 → 7 | +0.88489 → +0.95047 |
| KUSD | 152 → 158 | 168 → 181 | 25 → 25 | 0 → 0 | +0.51387 → +0.53715 |
| ETH | 13 → 13 | 20 → 20 | 0 → 0 | 0 → 0 | +0.04208 → +0.04208 |
| VAL | 149 → 149 | 191 → 191 | 18 → 18 | 25 → 25 | +0.15484 → +0.15484 |

Six new KUSD starts shared three entry opportunities. They earned
0.44676 XOR in total after all fees. Another seven KUSD sessions
completed a repeat trade. Three DAI starts avoided an unsold 3.03 XOR
purchase. This preserved 9.390063 XOR of cash, including the avoided
buy fees. It accounts for nearly half of the 19.37235 XOR improvement.
Across all 872 starts, 31 gained cash, two lost ground and 839 were
unchanged relative to v21.

In the latest 92, nine DAI starts improved and one earned 0.01164 XOR
less. Five went through a second sale after waiting for a better
discount. One also completed another round trip on a later rebound.
The supported range allowance increased four orders from 4.41 to
5.88 XOR. Recent maximum drawdown increased from **9.83% to 10.18%**.
The recent median stayed at +0.33892 XOR. The eight non-overlapping
recent starts saw no gain. Excluding VAL, the recent median rose
from +0.64864 to +0.69737 XOR.

## Dependence on individual blocks

Block 27,942,373 contributed the same 95.13883 XOR in both versions.
Recent cash rose from 156.89344 to 161.80058 XOR. The number of distinct
sale blocks stayed at 23. Without VAL the peak share fell from 62.26%
to 60.32%. The surrounding 13 hours still supplied 66.13% of net cash,
down from 66.28%. Simply subtracting the gains during those hours leaves
+0.59573 XOR per recent start, up from +0.57511.

| Five-minute check | Mean cash in XOR, latest 92 | Mean cash in XOR, latest 69 without VAL |
| --- | ---: | ---: |
| Subtract peak block gains, keep trades fixed | +0.67125 → +0.72458 | +0.83574 → +0.90686 |
| Replay without the peak UTC hour | +0.82465 → +0.87799 | +1.04027 → +1.11139 |
| Replay without 13 hours around the peak | +0.68774 → +0.73245 | +0.85774 → +0.91734 |

The first row keeps the original orders. The other two remove observations
before replaying all four markets, which can change the orders themselves.

The [individual block checks](smart-pairs-v22-blocks.csv) remove each
distinct successful purchase or sale execution block used by either
version in the latest starts. Mean cash improved with and without VAL
in all 47 five-minute checks and all 61 one-minute checks. At five minutes,
removing 27,899,073 reduced v22 turnover by four trips relative to v21.
Removing 27,945,873 added three failures relative to v21. Removing
27,818,373 or 28,095,973 left one position open in each version.

The [combined checks](smart-pairs-v22-combined.csv) first remove the
whole peak UTC hour. For every successful purchase and sale remaining
in either five-minute replay, take the timestamp of the executable pool
quote and the timestamp of its fill. Deduplicate those timestamps across
both versions, map them to development heights and remove each height
separately in addition to the original hour. Rebuild the series and
recompute the same latest starts every time. No failed order is replaced
by an assumed fill.

V22 improved mean cash in **all 95 combined checks**, including without
VAL. The weakest result followed the additional removal of 27,953,273.
Five positions remained open, leaving +0.70712 XOR per recent start and
+0.88357 without VAL. V22 completed fewer trades than v21 in two checks
and had more failures in three. Neither version closed every position
in five of the 95 checks.

The [history interruptions](smart-pairs-v22-interruptions.csv) remove
a block or consecutive whole hours around the indicated block. Omitting
13 hours around the peak left no open position in either version.
Removing 49 hours left 84 eligible starts and six open positions in each
version. The interruption tests compare the same available openings.
The original benchmark retains all starts.

## One-minute fills

| Starts | With a sale | Round trips | Failed orders | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,371 → 1,383 | 3 → 3 | +0.68281 → +0.68834 |
| Without VAL, 654 | 434 → 434 | 965 → 977 | 3 → 3 | +0.74619 → +0.75356 |
| Latest 92 | 82 → 82 | 211 → 216 | 0 → 0 | +1.65859 → +1.67058 |
| Latest without VAL, 69 | 59 → 59 | 166 → 171 | 0 → 0 | +1.75724 → +1.77323 |

All 652 starts with a sale finished in profit in both versions. Eighteen
starts earned more and none earned less. The [capacity search](smart-pairs-v14.md#how-much-coverage-was-possible)
found no further one-minute starts even with hindsight under the same
fixed-market, fee, order and execution limits. Of the idle starts, 205
were ETH, 14 KUSD and one DAI. The separate optimistic five-minute
bound is 635 overall and 425 outside VAL. That leaves 135 potential
starts, 74 outside VAL. The latest 92 already include all 59 feasible
non-VAL starts with five-minute fills. Capacity uses future observations
and cannot tell a live bot when to trade.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 427 → 428 | 603 → 617 | 54 → 51 | +0.30244 → +0.32343 | +1.70806 → +1.76140 |
| Six-minute fills | 331 → 332 | 480 → 487 | 69 → 69 | +0.19710 → +0.20284 | +1.65171 → +1.70505 |
| Five minutes each for quote and fill | 219 → 219 | 284 → 296 | 3 → 2 | +0.28056 → +0.29260 | +1.78732 → +1.82781 |
| Five-minute fill with competition | 474 → 480 | 666 → 685 | 36 → 33 | +0.35079 → +0.37204 | +1.59931 → +1.64782 |
| Five-minute fill with 25% higher fees | 345 → 345 | 465 → 469 | 49 → 45 | +0.30131 → +0.37699 | +1.72190 → +2.28854 |
| Competition and higher fees | 339 → 339 | 417 → 421 | 53 → 49 | +0.24444 → +0.31930 | +1.32533 → +1.88719 |
| Five-minute fill, starts 12 hours later | 491 → 497 | 704 → 721 | 38 → 36 | +0.38019 → +0.39570 | +1.68135 → +1.71149 |
| Five-minute fill capped at quote | 492 → 498 | 630 → 644 | 54 → 51 | +0.26283 → +0.28175 | +0.66794 → +0.70565 |

The extra coverage shrinks to one start with ten more seconds to sign
or six minutes to fill. Higher fees remove the coverage gain. At 25%
higher fees the latest five-minute replay made three fewer trips than
v21 and finished with no unsold position. Under higher fees alone,
the largest block supplied 80.12% of recent net earnings. Capping favorable fills at
the quote still left 16 recent positions open in both versions.

At 270, 285, 315 and 330 seconds, coverage and mean cash improved in
the full sample. Moving starts by twelve hours cost one previously
profitable DAI start at both speeds. Under this shift, one-minute
coverage dropped from 643 to 642 and mean cash rose from +0.64118 to
+0.64584 XOR.

In the separate minimum-output simulation every order receives its
minimum payout at the close and there are no intrahour opportunities.
V22 completed 1,206 trips versus 1,210 and left 82 positions open in
both versions. Mean cash slipped from +0.19797 to +0.19592 XOR.
In the latest 92, trips fell from 139 to 135, unsold positions stayed at
11 and mean cash fell from +0.39423 to +0.37727 XOR. The close-only
review cannot reproduce the observed intrahour fills.

## Reproduction

The [comparison CSV](smart-pairs-v22.csv) uses all 16,390 observations from
the nine files in the [development manifest](smart-pairs/development.json).
Each pair starts at hour 168 and advances 24 hours per 336-hour session.
Adjacent starts share 13 days. The latest 23 starts per market begin on or
after September 19, 2026 at 01:00 UTC. The earlier subset excludes the 52
sessions straddling that split. Non-overlapping samples advance 336 hours
and restart at the split for the recent group. Shifted samples also shift
the split. Depth rows select one eligible market per date by opening XOR
reserve and are separate from fixed-pair results.

Use the first observation after each configured wait, within ten minutes
of the preceding step. The normal quote wait is one minute. Monitored orders
allow ten seconds to sign. The 310-second case includes the lead time on
timed purchases too. Competition takes 0.25% of the pool's XOR first.
For nearby waits set `fillMs` in `preparePairReplay` to 270000, 285000,
315000 or 330000. For `omit13h`, exclude rows within six UTC hour indices
of block 27,942,373 inclusive before calling `buildSeries`. Aggregate each
sample with `pairResults`. Values shown here round to five decimal places.

```sh
yarn tsx scripts/bots/pairs-compare.ts --signing-study
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-height=27942373
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-height=28072873
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-hour-of=27942373
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --cap-improvement
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill-plus-signing
yarn tsx scripts/bots/pairs-compare.ts --signing-study --six-minute-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --five-minutes
yarn tsx scripts/bots/pairs-capacity.ts --intrahour
yarn tsx scripts/bots/pairs-capacity.ts --intrahour --slow-fill
```
