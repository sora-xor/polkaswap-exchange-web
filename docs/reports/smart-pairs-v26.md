# Smart v26 on the same 872 sessions

With five-minute fills, **523 of 872 sessions completed a sale**, up from
520. Two DAI starts and one KUSD start accounted for all three additional
round trips. Failed orders fell from 79 to 75 and unsold positions from
29 to 27. Mean cash change after fees rose from +0.44425 to **+0.45390 XOR**.

In the **latest 92**, coverage stayed at 79 sessions and 191 round trips.
Mean cash change rose from +1.83695 to **+1.86091 XOR**. All of the gain
came from KUSD, DAI and ETH. The largest block still supplied **55.57%**
of recent net cash, down from 56.30%. Excluding VAL and replaying without
the peak hour raised the mean from +1.21572 to **+1.24767 XOR**. Larger
repeat DAI purchases raised maximum recent drawdown from 10.00% to **11.77%**.

**One-minute coverage remained 652 of 872.** The [hindsight search](smart-pairs-v14.md#how-much-coverage-was-possible)
found no more qualifying starts on these fixed markets under the same
liquidity, margin, order and timing limits. At five minutes it found an
upper bound of 635 overall and 59 of the latest 69 outside VAL. Smart
reached 59 of those 69. The archive was used repeatedly to develop these
rules, including the latest 92. Many starts share the same trades.
These figures cannot establish future profitability.

## Changes and accounting

[Smart v26](../bots-smart-pairs.md#smart-v26) avoids some first purchases
in falling markets, checks a two-step recovery again before signing,
and adjusts first sales to the age of the position and time remaining.
A repeat purchase after a supported breakout can be larger. Waiting to
sell and increasing order size can both increase losses. Before approval
the review also compares alternative markets when the selected pool is too
shallow for the fee-adjusted minimum on extended entries. Switching markets
requires a separate review. Existing approvals keep their rules and market.

The tables compare v25 → v26. Each 14-day start uses 10 XOR including
a 2 XOR fee reserve. The base replay charges 0.100021 XOR for each
successful or failed order, a 0.6% pool fee and a 0.5% slippage limit.
Both versions retain 1–8 XOR orders, a 12% pool share cap, a 14% sale
impact limit, an opening token allowance and a 3% projected margin.
Mean cash change includes idle starts, deducts fees and credits **zero
cash for unsold tokens**. Each session uses the recorded liquidity
independently. Simultaneous orders could compete for that liquidity.

## Five-minute fills

| Starts | With a sale | Round trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 520 → 523 | 752 → 755 | 79 → 75 | 29 → 27 | 45 → 39 | +0.44425 → +0.45390 |
| Without VAL, 654 | 371 → 374 | 561 → 564 | 61 → 57 | 4 → 2 | 16 → 10 | +0.54072 → +0.55359 |
| Latest 92 | 79 → 79 | 191 → 191 | 7 → 7 | 0 → 0 | 1 → 1 | +1.83695 → +1.86091 |
| Latest without VAL, 69 | 59 → 59 | 171 → 171 | 0 → 0 | 0 → 0 | 0 → 0 | +2.39001 → +2.42196 |
| Earlier 728 | 415 → 418 | 528 → 531 | 70 → 66 | 29 → 27 | 44 → 38 | +0.28949 → +0.29803 |
| Non-overlapping 64 | 41 → 41 | 57 → 57 | 8 → 8 | 0 → 0 | 2 → 2 | +0.51792 → +0.51945 |
| Recent non-overlapping 8 | 6 → 6 | 13 → 13 | 1 → 1 | 0 → 0 | 1 → 1 | +2.31474 → +2.32702 |

Of the 523 starts with a sale, 516 ended without tokens and **505
finished fully closed and ahead**, up from 513 and 502. The total
network fee was 161.233852 XOR for both versions. Worst cash change
improved from −3.000021 to −2.650021 XOR. Maximum drawdown across all
872 starts remained 38.81%. Cash increased in 32 starts, was unchanged
in 840 and fell in none. Median cash change stayed at +0.12786 XOR.

| Market, 218 starts each | With a sale | Round trips | Failed orders | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 195 → 197 | 355 → 357 | 36 → 36 | 4 → 2 | +1.03323 → +1.06223 |
| KUSD | 163 → 164 | 186 → 187 | 25 → 21 | 0 → 0 | +0.54473 → +0.55234 |
| ETH | 13 → 13 | 20 → 20 | 0 → 0 | 0 → 0 | +0.04419 → +0.04619 |
| VAL | 149 → 149 | 191 → 191 | 18 → 18 | 25 → 25 | +0.15484 → +0.15484 |

The two DAI starts skipped earlier buys that had left them holding
tokens. Both subsequently bought and sold on the same blocks, each
finishing +0.26130 XOR. The KUSD start went from a failed order costing
0.100021 XOR to +0.11112 XOR. Removing each of the four [purchase and sale
hours](smart-pairs-v26-first-sales.csv) separately left one to three
additional starts with sales, higher mean cash, fewer failed orders
and fewer open positions than v25 on the same reduced history. Cash
in that file is in XOR base units.

## Dependence on individual blocks

Of the latest 92 starts, 26 improved and 66 were unchanged. The extra
2.20454 XOR came from KUSD (+1.14880 across four starts), DAI (+0.61978
across eleven) and ETH (+0.43596 across eleven). VAL was unchanged.
The four KUSD gains shared one later exit. The DAI order rose from
4.58 to 5.60 XOR in eleven overlapping starts, increasing drawdown in
four. Median cash change rose from +0.33892 to +0.34642 XOR overall
and from +0.85466 to +0.94064 without VAL.

Block 27,942,373 contributed the same **95.13883 XOR** in both versions.
Total recent net cash rose from 168.99915 to 171.20370 XOR and the
number of distinct recent sale blocks rose from 22 to 24. The peak
share without VAL fell from 57.69% to 56.93%. Across all 872 starts
the peak share fell from 24.56% to 24.04%. The 13 hours around the
peak still supplied 64.66% of recent net cash, down from 65.50%.

| Five-minute check | Mean cash in XOR, latest 92 | Mean cash in XOR, latest 69 without VAL |
| --- | ---: | ---: |
| Subtract peak block gains, keep trades fixed | +0.80283 → +0.82679 | +1.01118 → +1.04313 |
| Replay without the peak UTC hour | +0.95623 → +0.98019 | +1.21572 → +1.24767 |
| Replay without 13 hours around the peak | +0.79420 → +0.81816 | +0.99967 → +1.03162 |

The first row subtracts gains while keeping the original trades. The
other rows rebuild the series before trading. Without the 13 hours,
both versions completed 175 recent round trips and left no positions
open. [Longer interruptions](smart-pairs-v26-interruptions.csv) exclude
starts missing their opening pools from both versions. A 49-hour gap
left six open positions among 84 available starts.

Removing each [successful execution block](smart-pairs-v26-blocks.csv)
used by either version raised mean cash relative to v25 in **47 of 47**
five-minute checks and **59 of 59** one-minute checks, both overall
in the latest 92 and without VAL. Omitting 28,095,973 left one position
open at five minutes in both versions.

The [combined checks](smart-pairs-v26-combined.csv) remove the peak
hour and then one additional quote or fill block from a successful
recent trade in either version. Mean cash improved in **95 of 95**
checks with and without VAL. The lowest v26 means were +0.80915 XOR
overall and +1.01961 without VAL when block 27,945,773 was also absent.
That replay had 29 failed orders. Four omissions left positions open,
including five when 27,953,273 was absent.

## One-minute fills

| Starts | With a sale | Round trips | Failed orders | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,395 → 1,395 | 3 → 3 | +0.69418 → +0.69635 |
| Without VAL, 654 | 434 → 434 | 989 → 989 | 3 → 3 | +0.76135 → +0.76424 |
| Latest 92 | 82 → 82 | 221 → 221 | 0 → 0 | +1.70668 → +1.72234 |
| Latest without VAL, 69 | 59 → 59 | 176 → 176 | 0 → 0 | +1.82136 → +1.84225 |

All 652 starts with a sale ended closed and ahead. The 220 idle starts
comprised 205 ETH, 14 KUSD and one DAI. Ten recent ETH starts were idle.
At five minutes three additional recent VAL starts had no sale.

### Market choice before approval

At the base fee, the minimum for an extended recovery is 2.04 XOR.
The opening pool could accommodate 1 XOR but less than 2.04 XOR
under the share cap on four ETH dates and 45 VAL dates. These reviews
can now prompt a depth comparison even if the simulation already
completed a trade. The quote ranking uses current price impact. It
neither forecasts a sale nor automatically changes the pair.

Across the 217 dates when ETH could not support 2.04 XOR at opening,
ETH had 12 starts with a sale at either fill speed. The deepest non-VAL
pool at opening was DAI. On those dates DAI had 216 starts with sales
at one minute and 196 at five minutes. The five-minute DAI runs also
had 36 failed orders, two open positions and eight cash losses, compared
with zero of each on ETH. These are alternative choices on the same
dates and concentrate exposure in one market. They add nothing to
the 872 fixed-market starts.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 447 → 451 | 644 → 648 | 48 → 45 | +0.35359 → +0.36672 | +1.83964 → +1.86256 |
| Six-minute fills | 349 → 352 | 511 → 514 | 67 → 65 | +0.22589 → +0.23543 | +1.77656 → +1.79947 |
| Five minutes each for quote and fill | 220 → 220 | 302 → 302 | 1 → 1 | +0.29824 → +0.29894 | +1.87819 → +1.88481 |
| Five-minute fill with competition | 501 → 503 | 713 → 715 | 28 → 26 | +0.40021 → +0.40942 | +1.71834 → +1.74098 |
| Five-minute fill with 25% higher fees | 352 → 354 | 479 → 481 | 40 → 38 | +0.40331 → +0.41241 | +2.35087 → +2.37104 |
| Competition and higher fees | 345 → 347 | 430 → 432 | 44 → 42 | +0.34342 → +0.35222 | +1.93454 → +1.95246 |
| Five-minute fill, starts 12 hours later | 518 → 521 | 750 → 753 | 33 → 31 | +0.41886 → +0.42935 | +1.78996 → +1.81285 |
| Five-minute fill capped at quote | 518 → 521 | 666 → 669 | 48 → 46 | +0.30074 → +0.30964 | +0.75483 → +0.77206 |

With ten seconds added for signing, failed orders fell from 91 to 87
and cash losses from 65 to 58. At six minutes, failures fell from 102
to 98 and cash losses from 91 to 85. At 270, 285, 315 and 330 seconds,
starts with sales rose by three, three, four and three respectively.
Mean cash improved at each of those waits overall and in the latest 92.

With competition and higher fees, the largest block still supplied
92.57% of recent net cash and four recent positions remained open.
Capping favorable fills at the quoted output left 16 recent positions
open and 14 failed orders in both versions. Requiring every signature
by the end of the hour left 107 positions open overall, down from 109.

**One-minute fills with 25% higher fees regressed.** The new entry
checks skipped four profitable DAI round trips in two earlier starts.
Total trips fell from 953 to 949 and overall mean cash fell from
+0.50726 to +0.50645 XOR, despite an increase from +1.90619 to
+1.91932 XOR in the latest 92. Both versions had 507 starts with
sales and left 37 positions open.

An immediate minimum-output replay at hourly closes kept 599 starts
with sales, 1,207 round trips and 82 open positions. Its mean cash
change rose from +0.20207 to +0.20285 XOR.

## Sensitivity to missing observations

A [separate replay](smart-pairs-v26-supplement.csv) adds the 1,414
[supplemental development observations](smart-pairs/data/development-signing.ndjson)
described in the [v12 report](smart-pairs-v12.md). These cover the same
dates. Adding earlier eligible fills can change which orders succeed,
what they pay and when another purchase is possible.

At five minutes, both versions recorded 631 starts with sales, 1,131
round trips and 17 open positions. **The three additional starts on
the original history did not carry over.** V26 incurred two additional
failed DAI orders, raising failures from 222 to 224. Mean cash change
rose from +0.36354 to +0.36494 XOR. At one minute both versions still
had 652 starts with sales and no open positions.

In the latest 92 at five minutes, both versions had 81 starts with sales,
200 round trips, 29 failed orders and no open positions. Mean cash rose
from +0.95311 to +0.96410 XOR, well below the original replay. The
largest block was now 27,945,873 with 19.95% of v26 net cash. Removing
the original peak hour left cash unchanged. Removing the new peak hour
instead and excluding VAL left 59 starts with sales in 69 and mean cash
of +0.84566 → +0.85521 XOR. Maximum drawdown in that last check was
13.32% for both versions.

## Reproduction

The [comparison CSV](smart-pairs-v26.csv) uses all 16,390 observations from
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
corresponding block separately. For the first-sale checks, use the four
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
yarn tsx scripts/bots/pairs-compare.ts --signing-study --fill-gaps
yarn tsx scripts/bots/pairs-compare.ts --signing-study --fill-gaps --slow-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --fill-gaps --slow-fill --omit-hour-of=27942373
yarn tsx scripts/bots/pairs-compare.ts --signing-study --fill-gaps --slow-fill --omit-hour-of=27945873
yarn tsx scripts/bots/pairs-capacity.ts --intrahour
yarn tsx scripts/bots/pairs-capacity.ts --intrahour --slow-fill
```
