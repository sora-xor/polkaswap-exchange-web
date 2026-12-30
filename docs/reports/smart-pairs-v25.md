# Smart v25 on the same 872 sessions

With five-minute fills, **520 sessions completed a sale**, up from 517.
Two additional DAI starts and one KUSD start closed in profit after fees.
Round trips rose from 749 to **752**. Failed orders stayed at 79 and
unsold positions stayed at 29. The mean cash change per start rose from
+0.44170 to **+0.44425 XOR**.

The **latest 92** still had 79 sessions with sales and 191 round trips.
Mean cash change rose from +1.82013 to **+1.83695 XOR**. All of the increase
came from DAI, KUSD and ETH. The largest block still supplied **56.30%**
of net cash, down from 56.82%. Excluding both VAL and the peak hour,
mean cash rose from +1.19329 to **+1.21572 XOR**.

**One-minute coverage remained 652 of 872.** This is the upper bound
found by the [perfect-timing search](smart-pairs-v14.md#how-much-coverage-was-possible)
on these recorded pools with the current order and execution limits.
At five minutes the same search found room for 635 starts overall and
59 of the latest 69 non-VAL starts. Smart reached the latter bound.
The starts overlap and the same observations, including the latest 92,
were used to choose these rules. They cannot establish future profitability.

## Changes and accounting

[Smart v25](../bots-smart-pairs.md#smart-v25) watches a narrow range for
longer, rechecks a steep drop and permits a first recovery attempt after
a failed order under tighter timing and fee checks. It changes the order
size for some recoveries and can wait up to six hours for a recent high.
Larger orders and waiting to sell can increase losses. The market stays
fixed after approval. Existing approvals keep the reviewed version.

Each table compares v24 → v25. A start runs for 14 days with 10 XOR,
including a 2 XOR fee reserve. The base replay charges 0.100021 XOR
per successful or failed order and uses a 0.6% pool fee and 0.5%
slippage limit. Both versions use 1–8 XOR orders, a 12% pool share
cap, a 14% sale impact limit, an opening token allowance and a 3%
projected margin. A sale counts as one completed round trip. Mean cash change includes
idle starts, deducts fees
and credits **zero cash for unsold tokens**. Sessions use the same
recorded liquidity independently. Concurrent orders could do worse.

## Five-minute fills

| Starts | With a sale | Round trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 517 → 520 | 749 → 752 | 79 → 79 | 29 → 29 | 46 → 45 | +0.44170 → +0.44425 |
| Without VAL, 654 | 368 → 371 | 558 → 561 | 61 → 61 | 4 → 4 | 17 → 16 | +0.53732 → +0.54072 |
| Latest 92 | 79 → 79 | 191 → 191 | 7 → 7 | 0 → 0 | 1 → 1 | +1.82013 → +1.83695 |
| Latest without VAL, 69 | 59 → 59 | 171 → 171 | 0 → 0 | 0 → 0 | 0 → 0 | +2.36758 → +2.39001 |
| Earlier 728 | 413 → 415 | 526 → 528 | 70 → 70 | 29 → 29 | 45 → 44 | +0.28889 → +0.28949 |
| Non-overlapping 64 | 40 → 41 | 56 → 57 | 8 → 8 | 0 → 0 | 2 → 2 | +0.51490 → +0.51792 |
| Recent non-overlapping 8 | 6 → 6 | 13 → 13 | 1 → 1 | 0 → 0 | 1 → 1 | +2.30532 → +2.31474 |

Of the 520 starts with a sale, 513 ended without tokens and
**502 finished fully closed and ahead**, up from 510 and 499.
Network fees rose from 160.633726 to 161.233852 XOR. Worst cash change
was −3.000021 XOR and maximum drawdown was 38.81% in both versions.
Across 872 starts, 41 improved and three earned 0.00801 XOR less each.

| Market, 218 starts each | With a sale | Round trips | Failed orders | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 193 → 195 | 353 → 355 | 36 → 36 | 4 → 4 | +1.02558 → +1.03323 |
| KUSD | 162 → 163 | 185 → 186 | 25 → 25 | 0 → 0 | +0.54276 → +0.54473 |
| ETH | 13 → 13 | 20 → 20 | 0 → 0 | 0 → 0 | +0.04362 → +0.04419 |
| VAL | 149 → 149 | 191 → 191 | 18 → 18 | 25 → 25 | +0.15484 → +0.15484 |

The two new DAI starts earned 0.11749 and 0.23170 XOR. KUSD moved from
one failed purchase and a loss of 0.100021 XOR to a net gain of 0.07080
XOR after a successful retry. Removing each of the six [purchase and sale
hours](smart-pairs-v25-first-sales.csv) separately left two or three
additional starts with sales. Removing either the April 11 KUSD exit
hour or the September 26 DAI exit hour left one extra position open
and reduced mean cash relative to v24. The other four checks improved
mean cash. The CSV records cash in XOR base units.

## Dependence on individual blocks

In the latest 92 starts, 32 improved and 60 were unchanged. The extra
1.54757 XOR came from DAI (+1.16613), KUSD (+0.25772) and ETH (+0.12371),
with no change to VAL. Median cash change stayed at +0.33892 XOR and
rose from +0.84515 to +0.85466 without VAL. Maximum drawdown stayed
at 10.00%.

Block 27,942,373 contributed **95.13883 XOR** in both versions.
Recent net cash rose from 167.45159 to 168.99915 XOR on the same count
of 22 distinct sale blocks. The share divides gains on the largest sale block by total cash change
after fees across all starts in the group. The peak share without VAL fell from 58.24%
to 57.69%. Across all 872 sessions the peak share fell from 24.70% to
24.56%. The surrounding 13 hours supplied 65.50% of recent net cash,
down from 65.88%.

| Five-minute check | Mean cash in XOR, latest 92 | Mean cash in XOR, latest 69 without VAL |
| --- | ---: | ---: |
| Subtract peak block gains, keep trades fixed | +0.78601 → +0.80283 | +0.98875 → +1.01118 |
| Replay without the peak UTC hour | +0.93941 → +0.95623 | +1.19329 → +1.21572 |
| Replay without 13 hours around the peak | +0.78180 → +0.79420 | +0.98314 → +0.99967 |

The first row subtracts gains on the peak block without changing trades.
The other rows rebuild the history before running Smart. With the 13 hours
removed, v25 completed 175 round trips and left no recent positions open.
[Longer interruptions](smart-pairs-v25-interruptions.csv) exclude starts
with missing opening pools from both versions. The 49-hour interruption
left six open positions among 84 available starts.

Removing each [successful execution block](smart-pairs-v25-blocks.csv)
used by either version improved mean cash relative to v24 in **46 of 46**
five-minute checks and 58 of 59 one-minute checks. Removing 28,095,973
left one open position at five minutes in both versions. Removing
27,998,373 reduced the one-minute mean by 0.00598 XOR relative to v24.

The [combined checks](smart-pairs-v25-combined.csv) remove the peak hour
and then one additional quote or fill block from a successful recent
trade in either version. Mean cash improved in **93 of 93** checks with
and without VAL. The lowest v25 means were +0.78519 XOR overall and
+0.98766 without VAL when block 27,945,773 was also absent. That replay
had 29 failed orders. Four omissions left positions open, including five
when 27,953,273 was absent.

## One-minute fills

| Starts | With a sale | Round trips | Failed orders | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,395 → 1,395 | 3 → 3 | +0.69328 → +0.69418 |
| Without VAL, 654 | 434 → 434 | 989 → 989 | 3 → 3 | +0.76015 → +0.76135 |
| Latest 92 | 82 → 82 | 221 → 221 | 0 → 0 | +1.69815 → +1.70668 |
| Latest without VAL, 69 | 59 → 59 | 176 → 176 | 0 → 0 | +1.80999 → +1.82136 |

All 652 sessions with a sale finished closed and ahead. Three KUSD
sessions earned 0.01720 XOR less each. Of 220 idle starts, 205 were
ETH, 14 KUSD and one DAI. In 183 there was no timely quote and fill
with room for the minimum purchase. In the latest 92, ten ETH starts
were idle. At five minutes three additional VAL starts had no sale.

### Market choice before approval

The deepest eligible non-VAL market by opening XOR reserve was DAI
on all 218 dates. This choice had 217 sale dates at one minute and
195 at five minutes, up from 193 at five minutes. On the 213 dates
when ETH was too shallow at opening for a 1 XOR order under the 12%
limit, ETH had 12 starts with sales at five minutes. DAI had 190 with
36 failed orders, four open positions and ten cash losses on those
dates. This comparison reuses existing starts and concentrates exposure
in one market. It adds nothing to the fixed-pair session total.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 438 → 447 | 635 → 644 | 48 → 48 | +0.34421 → +0.35359 | +1.82282 → +1.83964 |
| Six-minute fills | 340 → 349 | 502 → 511 | 67 → 67 | +0.21640 → +0.22589 | +1.75974 → +1.77656 |
| Five minutes each for quote and fill | 219 → 220 | 301 → 302 | 1 → 1 | +0.29738 → +0.29824 | +1.87287 → +1.87819 |
| Five-minute fill with competition | 497 → 501 | 709 → 713 | 30 → 28 | +0.39156 → +0.40021 | +1.70388 → +1.71834 |
| Five-minute fill with 25% higher fees | 352 → 352 | 479 → 479 | 42 → 40 | +0.39478 → +0.40331 | +2.34266 → +2.35087 |
| Competition and higher fees | 346 → 345 | 431 → 430 | 46 → 44 | +0.33590 → +0.34342 | +1.93271 → +1.93454 |
| Five-minute fill, starts 12 hours later | 515 → 518 | 747 → 750 | 33 → 33 | +0.41655 → +0.41886 | +1.77427 → +1.78996 |
| Five-minute fill capped at quote | 515 → 518 | 663 → 666 | 48 → 48 | +0.29921 → +0.30074 | +0.74756 → +0.75483 |

With ten seconds added for signing, failed orders held at 91 and cash
losses fell from 68 to 65. At six minutes, failures held at 102 and
cash losses fell from 94 to 91. At 270, 285, 315 and 330 seconds,
starts with sales rose by two, two, nine and nine respectively. Each
wait improved mean cash overall and in the latest 92.

Competition alone added one failure relative to v24. With competition
and higher fees, v25 had **one fewer sale, one more failure and two
fewer unsold positions**. The peak block supplied 93.43% of recent
net cash and four recent positions remained open. Maximum recent
drawdown rose from 12.30% to 12.31%. With favorable fills capped at
the quoted output, both versions left 16 recent positions open and
had 14 failed orders. Requiring every signature by the end of the hour
left 109 open positions overall in both versions.

An immediate minimum-output replay at hourly closes kept 599 starts
with sales, 1,207 round trips, 82 open positions and a mean change
of +0.20207 XOR in both versions.

## Reproduction

The [comparison CSV](smart-pairs-v25.csv) uses all 16,390 observations from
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
sample with `pairResults`. Means and percentages here use rounded values.

For the execution checks, collect distinct fill timestamps across both
versions in the latest 92. Match each timestamp to its recorded block
height and replay after removing that block across all pairs. For the
combined checks, first remove the peak UTC hour, then collect the quote
and fill timestamps of successful orders in the new runs and omit each
corresponding block separately. For the first-sale checks, use the six
UTC hours containing fills for the three newly active starts. Keep the
original daily starts throughout and rebuild the hourly series after
each omission.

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
