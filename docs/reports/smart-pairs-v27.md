# Smart v27 on the same 872 sessions

At five-minute fills, **526 of 872 sessions completed a sale**, up from
523. One KUSD start and two overlapping VAL starts traded for the first
time. Four DAI starts each completed an extra round trip. Mean net cash
per start rose from +0.45390 to **+0.45720 XOR**. Failed orders fell
from 75 to 71 and unsold positions stayed at 27.

In the **latest 92**, sessions with sales rose from 79 to **81** and
round trips from 191 to **193**. Mean cash after fees rose from +1.86091
to **+1.86844 XOR**. Both extra starts were VAL. DAI and KUSD supplied
just over half of the additional net cash. Without VAL and the largest
block's entire UTC hour, mean cash rose from +1.24767 to **+1.25290 XOR**.

**One-minute coverage remained 652 of 872.** The [hindsight search](smart-pairs-v14.md#how-much-coverage-was-possible)
found no more eligible starts with these recorded pools, order limits
and execution assumptions. At five minutes the upper bound was 635,
including 59 of the 69 recent non-VAL starts. Smart matched the latter
count. These historical sessions overlap and have been used repeatedly
to select rules, including the latest 92. In the non-overlapping sample
of 64, one DAI start added a round trip. The eight recent non-overlapping
starts were unchanged. These results cannot establish future profitability.

## Changes and accounting

[Smart v27](../bots-smart-pairs.md#smart-v27) allows a confirmed first
recovery with over 60 hours left, recognizes a flat retest in a rising
range and can wait for the next close after a sharp rebound on a young
first position. It also lets a young repeat position wait longer in a
contained recovery. It increases the sizing allowance for some deep pullbacks and
some sharp drops after a stable plateau. Larger orders and waiting can
increase losses. Saved approvals retain the reviewed version and market.

The tables compare v26 → v27. Each 14-day session starts with 10 XOR,
including a 2 XOR fee reserve. The base replay charges 0.100021 XOR for
each successful or failed order. Pool fees are 0.6% and the slippage
limit is 0.5%. Both versions retain 1–8 XOR orders, a 12% pool share
cap, a 14% sale impact limit, the opening token allowance and a 3%
projected margin. Cash includes idle starts and deducts fees. Unsold
tokens receive **zero cash credit**. Each session independently uses
the same recorded liquidity. Simultaneous trades could compete for it.

## Five-minute fills

| Starts | With a sale | Round trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 523 → 526 | 755 → 762 | 75 → 71 | 27 → 27 | 39 → 39 | +0.45390 → +0.45720 |
| Without VAL, 654 | 374 → 375 | 564 → 569 | 57 → 53 | 2 → 2 | 10 → 10 | +0.55359 → +0.55748 |
| Latest 92 | 79 → 81 | 191 → 193 | 7 → 7 | 0 → 0 | 1 → 1 | +1.86091 → +1.86844 |
| Latest without VAL, 69 | 59 → 59 | 171 → 171 | 0 → 0 | 0 → 0 | 0 → 0 | +2.42196 → +2.42719 |
| Earlier 728 | 418 → 419 | 531 → 534 | 66 → 64 | 27 → 27 | 38 → 38 | +0.29803 → +0.29960 |
| Non-overlapping 64 | 41 → 41 | 57 → 58 | 8 → 7 | 0 → 0 | 2 → 2 | +0.51945 → +0.52754 |
| Recent non-overlapping 8 | 6 → 6 | 13 → 13 | 1 → 1 | 0 → 0 | 1 → 1 | +2.32702 → +2.32702 |

Of the 526 starts with a sale, 519 ended without tokens and **508
finished fully closed and ahead**, up from 516 and 505. Network fees
rose from 161.233852 to 162.234062 XOR. Worst cash change held at
−2.650021 XOR and maximum drawdown held at 38.81%. Cash improved in
22 sessions and was unchanged in 850. Median cash stayed at +0.12786 XOR.

To check the effect of choosing a start date, take every 14th daily
start per market and vary the first day from 0 to 13. Mean cash rose
for 12 of the 14 offsets, but only three gained a session with a sale.
Repeating this from the start of the latest 92, mean cash rose for ten
offsets and only two gained a session with a sale. The remaining offsets
were unchanged. Each offset avoids overlap within a market, but different
offsets still share observations.

| Market, 218 starts each | With a sale | Round trips | Failed orders | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 197 → 197 | 357 → 361 | 36 → 32 | 2 → 2 | +1.06223 → +1.07309 |
| KUSD | 164 → 165 | 187 → 188 | 21 → 21 | 0 → 0 | +0.55234 → +0.55314 |
| ETH | 13 → 13 | 20 → 20 | 0 → 0 | 0 → 0 | +0.04619 → +0.04619 |
| VAL | 149 → 151 | 191 → 193 | 18 → 18 | 25 → 25 | +0.15484 → +0.15637 |

Smart spent 1.59 XOR on KUSD after two advances and earned +0.11112 XOR
on the round trip. Both VAL starts used the same purchase and sale
blocks, each paying 2.04 XOR to enter and making +0.16613 XOR net. Removing each
of the four [purchase and sale hours](smart-pairs-v27-first-sales.csv)
separately left one to three additional starts with sales. Mean cash
improved in all four checks. Removing the April 10 KUSD sale hour left
one extra position open (28 → 29), with mean cash up from +0.45172
to +0.45284 XOR.

Four overlapping DAI starts shared the same rebound. Waiting through
it avoided a failed sale in each start and allowed another purchase
and sale. Mean cash in those four rose from +0.64047 to +1.15808 XOR,
accounting for +2.07042 of the +2.87465 XOR improvement overall.
[Removing each of six trade hours](smart-pairs-v27-repeats.csv) showed
how concentrated this gain was. Without the September 7 purchase hour,
the DAI improvement disappeared. Without the September 8 sale hour, only
the fee savings remained. Without the September 14 sale hour, both
versions left all four positions open and lost cash. Both omission
files report mean cash in XOR base units.

## Dependence on individual blocks

Of the latest 92 starts, 17 improved and 75 were unchanged. DAI
contributed +0.29722 XOR from eight starts, KUSD +0.06363 across
seven and VAL +0.33226 across two. ETH was unchanged. DAI waited
another nine hours on one repeat position. Seven other DAI starts
increased an order from 5.62 to 6.55 XOR and seven KUSD starts from
2.14 to 2.34 XOR. Maximum recent drawdown stayed at 11.77%. Median
cash rose from +0.34642 to +0.34801 XOR and held at +0.94064 without VAL.

Block 27,942,373 contributed **95.13883 XOR** to both versions. Recent
net cash rose from 171.20370 to 171.89681 XOR. The peak share fell
from 55.57% to **55.35%**, or from 56.93% to 56.81% excluding VAL.
Distinct recent sale blocks fell from 24 to 23 as the later DAI sale
coincided with other starts. The 13 hours around the peak still
supplied 64.40% of net cash, down from 64.66%. Across all 872 sessions
the largest share fell from 24.04% to 23.86%.

| Five-minute check | Mean cash in XOR, latest 92 | Mean cash in XOR, latest 69 without VAL |
| --- | ---: | ---: |
| Subtract peak block gains, keep trades fixed | +0.82679 → +0.83433 | +1.04313 → +1.04836 |
| Replay without the peak UTC hour | +0.98019 → +0.98773 | +1.24767 → +1.25290 |
| Replay without 13 hours around the peak | +0.81816 → +0.82570 | +1.03162 → +1.03685 |

The first row subtracts gains without changing trades. The other
rows remove observations and rebuild the hourly history before trading.
Removing the 13 hours left 177 recent round trips and no open positions.
[Longer interruptions](smart-pairs-v27-interruptions.csv) exclude starts
missing their opening pools from both versions. With 49 hours removed,
both left six positions open among 84 available recent starts.

Removing each [successful execution block](smart-pairs-v27-blocks.csv)
used by either version improved mean cash relative to v26 in **47 of 47**
five-minute checks and **58 of 58** one-minute checks, including when
VAL was excluded. Removing block 28,095,973 left one position open in
both versions with five-minute fills.

The [combined checks](smart-pairs-v27-combined.csv) remove the peak hour,
then one other quote or fill block used in a successful recent trade by
either version. Mean cash improved in **95 of 95** checks with and without
VAL. The lowest v27 means were +0.81668 XOR overall and +1.02484 without
VAL when block 27,945,773 was also absent. That case had 29 failed orders.
Four omissions left positions open, including five without 27,953,273.

## One-minute fills

| Starts | With a sale | Round trips | Failed orders | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,395 → 1,395 | 3 → 3 | +0.69635 → +0.69660 |
| Without VAL, 654 | 434 → 434 | 989 → 989 | 3 → 3 | +0.76424 → +0.76457 |
| Latest 92 | 82 → 82 | 221 → 221 | 0 → 0 | +1.72234 → +1.72471 |
| Latest without VAL, 69 | 59 → 59 | 176 → 176 | 0 → 0 | +1.84225 → +1.84541 |

All 652 sessions with a sale finished closed and ahead. Eight starts
earned more and the rest were unchanged. The 220 idle starts comprised
205 ETH, 14 KUSD and one DAI. The ten recent idle starts were all ETH.

### Choice of market before approval

Selecting the deepest non-VAL market by opening XOR reserve picked DAI
on every date. In the latest 23 dates at five minutes, DAI completed
118 trips across all 23 starts. Mean cash rose from +4.47993 to +4.49285
XOR, with 47.46% from one block. This alternative concentrates exposure
in a single market and reuses existing starts. It adds nothing to the
872 fixed-market sessions. Switching markets requires a fresh review.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 451 → 454 | 648 → 655 | 45 → 45 | +0.36672 → +0.37002 | +1.86256 → +1.87009 |
| Six-minute fills | 352 → 355 | 514 → 517 | 65 → 65 | +0.23543 → +0.23579 | +1.79947 → +1.80371 |
| Five minutes each for quote and fill | 220 → 220 | 302 → 309 | 1 → 1 | +0.29894 → +0.30362 | +1.88481 → +1.88982 |
| Five-minute fill with competition | 503 → 505 | 715 → 721 | 26 → 26 | +0.40942 → +0.41208 | +1.74098 → +1.74716 |
| Five-minute fill with 25% higher fees | 354 → 356 | 481 → 483 | 38 → 38 | +0.41241 → +0.41297 | +2.37104 → +2.37640 |
| Competition and higher fees | 347 → 349 | 432 → 434 | 42 → 42 | +0.35222 → +0.35243 | +1.95246 → +1.95448 |
| Five-minute fill, starts 12 hours later | 521 → 522 | 753 → 758 | 31 → 31 | +0.42935 → +0.43256 | +1.81285 → +1.82075 |
| Five-minute fill capped at quote | 521 → 524 | 669 → 676 | 46 → 46 | +0.30964 → +0.31259 | +0.77206 → +0.77680 |

At 270, 285, 315 and 330 seconds each replay added three sessions
with a sale, with higher mean cash overall and in the latest 92. The
first three waits added seven round trips each and the last added three.
With ten seconds added to five-minute fills, failures fell from 87 to 83
and cash losses stayed at 58. At six minutes, failures fell from 98 to
91 and cash losses stayed at 85. At that delay, waiting on the first DAI
sale cost 0.19426 XOR across seven starts and the larger DAI pullback
order earned 0.07870 XOR less across seven other starts.

In the latest 92, both the 310-second and six-minute tests went from
79 to 81 sessions with a sale, with seven failed orders and no open
positions. Excluding VAL, both kept 59 of 69 sessions with a sale.
Mean cash without VAL rose from +2.42415 to +2.42938 XOR at 310 seconds
and from +2.34420 to +2.34608 XOR at six minutes.

With competition at five minutes, total failures fell from 116 to 113.
The additional KUSD buy failed, raising cash losses from 65 to 66. With
competition and higher fees the peak block supplied 92.47% of recent
net cash and maximum recent drawdown rose from 12.26% to 12.50%.
Excluding VAL in this stress case, recent mean cash fell slightly from
+2.56640 to +2.56607 XOR, with four positions open in both versions.

Capping favorable fills at quoted output still left 16 recent positions
open, with 14 failures in both versions. With one-minute fills and
competition, both versions had 1,344 round trips, 23 failures and three
open positions. The immediate minimum-output replay at hourly closes
held at 599 starts with a sale, 1,207 round trips and 82 open positions.
Its mean cash rose from +0.20285 to +0.20290 XOR.

## Sensitivity to missing observations

A [separate replay](smart-pairs-v27-supplement.csv) uses the additional
1,414 [development observations](smart-pairs/data/development-signing.ndjson)
described in the [v12 report](smart-pairs-v12.md). These cover the
same period. The first eligible quote or fill can change when previously
missing observations are available.

**The extra three starts did not carry over.** With five-minute fills both
versions had 631 starts with a sale, 1,131 round trips, 224 failed orders
and 17 unsold positions. Mean cash rose from +0.36494 to +0.36519 XOR.
Both versions still had 652 sessions with sales at one minute.

In the latest 92 at five minutes, both had 81 starts with sales, 200
round trips, 29 failed orders and no open positions. Mean cash rose
from +0.96410 to +0.96647 XOR, well below the original replay. Without
VAL it rose from +1.05401 to +1.05717 XOR. The peak on this history
was block 27,945,873. Removing its hour and VAL left 59 of 69 recent
starts with sales and mean cash of +0.85521 → +0.85837 XOR.

## Reproduction

The [comparison CSV](smart-pairs-v27.csv) uses all 16,390 observations from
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
UTC hours containing fills for the three newly active starts. For the
repeat-sale checks, take the four DAI starts at hours 4488, 4512, 4536 and
4560. Omit each hour containing a successful fill in either version. Keep the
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
