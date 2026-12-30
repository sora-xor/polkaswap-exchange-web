# Smart v19 on the original 872 sessions

With five-minute fills, **481 starts completed a sale**, six more than v18.
The latest 92 still had **79 starts with a sale**. They gained one KUSD
round trip and averaged **+1.63037 XOR** after fees, up from +1.53543.
All the additional cash came from DAI and KUSD. One-minute coverage
remained **652 of 872**, with four more round trips.

The largest block supplied **63.43%** of recent five-minute net cash, down
from 67.35%. The surrounding 13 hours supplied **69.33%**, up from 68.88%.
This remains a concentrated result. The same history was used to develop
and compare the rules. It gives no independent estimate of future earnings.

## What changed

[Standard Smart v19](../bots-smart-pairs.md#smart-v19) adds a fee-limited first
purchase, a second check after a new low and a smaller purchase on a late
discount. It can re-enter a deep decline at the ordinary mean and wait for
a stronger sale on a quiet recovery. Existing approvals keep their rules.
A shallow unsigned review now checks alternative markets once. Changing
markets always requires the user to choose a new review. The replay holds
every market fixed and gives no credit for switching.

All tables compare v18 → v19 of standard Smart. The separate slow-fill preset
is unchanged. Each start has 10 XOR for 14 days, including 2 XOR reserved for
network fees. Cash is the change in spendable XOR per start, including idle
starts and **zero credit for unsold tokens**. Each successful or failed order
costs 0.100021 XOR. Pool fees are 0.6% and the slippage limit is 0.5%. The
simulation keeps price impact, the 1–8 XOR order range, 12% pool share cap,
14% sale impact limit, opening token allowance and 3% minimum projected margin.

## Five-minute fills

| Starts | With a sale | Round trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 475 → 481 | 677 → 684 | 90 → 86 | 35 → 35 | 74 → 70 | +0.36884 → +0.38197 |
| Without VAL, 654 | 326 → 332 | 486 → 493 | 72 → 68 | 10 → 10 | 45 → 41 | +0.44017 → +0.45768 |
| Latest 92 | 79 → 79 | 175 → 176 | 7 → 7 | 0 → 0 | 1 → 1 | +1.53543 → +1.63037 |
| Latest without VAL, 69 | 59 → 59 | 155 → 156 | 0 → 0 | 0 → 0 | 0 → 0 | +1.98798 → +2.11457 |
| Earlier 728 | 371 → 377 | 470 → 476 | 81 → 77 | 35 → 35 | 73 → 69 | +0.23774 → +0.24146 |
| Non-overlapping 64 | 36 → 36 | 51 → 51 | 9 → 9 | 0 → 0 | 4 → 4 | +0.49175 → +0.49175 |
| Recent non-overlapping 8 | 6 → 6 | 12 → 12 | 1 → 1 | 0 → 0 | 1 → 1 | +2.23664 → +2.23664 |

A round trip ends with a whole-position sale. A start can later buy again
and finish unsold. Starts with a sale and no remaining position rose from
465 to 471. Those also finishing ahead in cash rose from 449 to 455.
Total simulated network fees rose from 147.931059 to 148.931269 XOR.
Worst cash change held at −3.130021 XOR and maximum drawdown at 38.81%.

| Market, 218 starts each | With a sale | Round trips | Failed orders | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 179 → 179 | 323 → 323 | 40 → 40 | 10 → 10 | +0.80365 → +0.84334 |
| KUSD | 134 → 140 | 143 → 150 | 32 → 28 | 0 → 0 | +0.49011 → +0.50293 |
| ETH | 13 → 13 | 20 → 20 | 0 → 0 | 0 → 0 | +0.02675 → +0.02675 |
| VAL | 149 → 149 | 191 → 191 | 18 → 18 | 25 → 25 | +0.15484 → +0.15484 |

All six additional KUSD starts bought at block 25,739,858 and sold at
25,815,759. They share one opportunity. The extra recent KUSD trip ran
from 27,801,317 to 27,809,343. Five recent DAI starts sold at 27,945,873,
six hours after the peak hour. Six others sold at 28,094,973. Across all
872 starts, 18 finished with more cash, none with less. Of the latest 92,
12 finished with more cash. Distinct recent sale blocks rose from 19 to 21.

## Dependence on the largest payout

Block 27,942,373 still contributed 95.13883 XOR across the latest starts.
Total net cash rose from 141.25967 to 149.99384 XOR. Without VAL, that
block's share fell from 69.36% to 65.21%.

| Five-minute check | Mean cash in XOR, latest 92 | Mean cash in XOR, latest 69 without VAL |
| --- | ---: | ---: |
| Subtract peak block gains, keep trades fixed | +0.50131 → +0.59625 | +0.60916 → +0.73574 |
| Replay without the peak UTC hour | +0.66736 → +0.76230 | +0.83056 → +0.95714 |
| Replay without 13 hours around the peak | −0.24381 → −0.22868 | −0.38433 → −0.36416 |

The [single-block checks](smart-pairs-v19-blocks.csv) remove each successful
buy or sale block used by either version in the latest starts, one at a time.
They rebuild quotes, fills and closes across every market. In all 45 five-minute
checks, v19 improved mean cash both with and without VAL. The smallest increase
was +0.02225 XOR per start across the latest 92. Sales increased in 44 checks
and tied in one. Removing 27,945,873 increased failed orders by five. No check
increased the number of unsold positions relative to v18.

The wider test covers 07:00 through 19:59 UTC on October 7. Subtracting the
gains from sales during those hours while holding all trades fixed leaves
+0.47787 versus +0.50012 XOR per recent start. Removing the observations
before replay also removes opportunities to sell and interrupts the 48-hour
history. Both versions then finish with 15 unsold positions in the latest 92.
This models a data outage. It cannot establish how prices would have moved
without the rally.

## One-minute fills

| Starts | With a sale | Round trips | Failed orders | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,363 → 1,367 | 6 → 6 | +0.67574 → +0.67811 |
| Without VAL, 654 | 434 → 434 | 957 → 961 | 6 → 6 | +0.73676 → +0.73992 |
| Latest 92 | 82 → 82 | 209 → 209 | 0 → 0 | +1.60482 → +1.62303 |
| Latest without VAL, 69 | 59 → 59 | 164 → 164 | 0 → 0 | +1.68554 → +1.70983 |

Neither version had cash losses or unsold positions here. Removing each of
63 recent trade blocks separately improved v19 mean cash over v18 in 61 cases,
tied in one and reduced it by 0.00215 XOR when 28,094,973 was missing.

The [hindsight search](smart-pairs-v14.md#how-much-coverage-was-possible)
found 652 possible starts at one minute with the original limits. Of the
220 idle starts, 183 lacked even one timely execution with sufficient depth.
In separate trials, lowering the minimum to 0.75 or 0.50 XOR added no trades
in the 220 with the v19 signals. The minimum remains 1 XOR. At five minutes,
the optimistic search found 635 possible starts overall, 82 recent and 59
recent without VAL. The remaining gaps are 154, three and zero respectively.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 405 → 414 | 572 → 582 | 54 → 54 | +0.27341 → +0.28722 | +1.53813 → +1.63306 |
| Six-minute fills | 302 → 313 | 442 → 453 | 70 → 70 | +0.15376 → +0.16558 | +1.49035 → +1.56203 |
| Five minutes each for quote and fill | 212 → 219 | 271 → 282 | 3 → 3 | +0.26600 → +0.27663 | +1.65228 → +1.75120 |
| Five-minute fill with competition | 455 → 461 | 638 → 644 | 36 → 36 | +0.32244 → +0.33512 | +1.43647 → +1.52870 |
| Five-minute fill with 25% higher fees | 345 → 345 | 458 → 458 | 49 → 49 | +0.28836 → +0.29062 | +1.61627 → +1.63762 |
| Competition and higher fees | 339 → 339 | 410 → 410 | 53 → 53 | +0.23466 → +0.23690 | +1.24848 → +1.26968 |
| Five-minute fill, starts 12 hours later | 474 → 480 | 676 → 682 | 38 → 38 | +0.34912 → +0.36227 | +1.51735 → +1.61140 |
| Five-minute fill capped at quote | 473 → 479 | 601 → 608 | 54 → 54 | +0.23771 → +0.24896 | +0.54496 → +0.62213 |

With five minutes for both stages, recent coverage improved from 64 to 69
and trips from 111 to 120. Without VAL those counts rose from 46 to 51 and
90 to 99, with one unsold position. In the competing-order and six-minute
cases, one recent KUSD start earned about 0.09 XOR less. Capping favorable
fills preserved adverse moves and left 16 recent positions open for both
versions. With capped six-minute fills the full mean was +0.02870 XOR and
93 positions remained open.

## Reproduction

The [comparison CSV](smart-pairs-v19.csv) uses all 16,390 observations from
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
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-hour-of=27942373
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --cap-improvement
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill-plus-signing
yarn tsx scripts/bots/pairs-compare.ts --signing-study --six-minute-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --five-minutes
yarn tsx scripts/bots/pairs-capacity.ts --intrahour
yarn tsx scripts/bots/pairs-capacity.ts --intrahour --slow-fill
```
