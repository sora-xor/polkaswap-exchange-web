# Smart v28 on the same 872 sessions

**One more KUSD session completed a trade at five-minute fills.** Net
cash rose by 0.45506 XOR across all 872 starts. The latest 92 gained
0.11834 XOR, all from DAI. They still completed 193 round trips in 81
sessions. Removing VAL and the largest payout hour together left a
small improvement in mean cash, from +1.25290 to +1.25461 XOR.

**The two main constraints remain.** At one minute, 652 sessions
completed a trade. At five minutes, one block still supplied 55.31% of
recent net cash. These overlapping historical sessions, including the
latest 92, have been used repeatedly to develop the rules. They cannot
establish future profitability.

## What changed

[Smart v28](../bots-smart-pairs.md#smart-v28) allows a first purchase
after a break below a stable floor with over eight days left, down from
nine. It keeps the delayed quote and checks the cutoff again before
signing. Supported dips can use more of the available depth when the
48-hour mean is at least 10% above the dip price. A repeat purchase after
a confirmed retest of a rising range can also be larger. Higher exposure
can increase losses when the market fails to recover.

An unsigned Smart review with limited depth, no completed trades or an
unsold position keeps the other eligible markets available if the price
impact comparison fails or expires. Changing markets requires a fresh
review. Existing approvals keep their original market and rules.

## Five-minute fills

The tables compare v27 → v28. Each independent 14-day session starts with
10 XOR including 2 XOR for fees. Each successful or failed order costs
0.100021 XOR. The pool fee is 0.6%, with 0.5% slippage allowed. The same
1–8 XOR order limits, 12% pool share, 14% sale impact, opening token
allowance and 3% projected margin apply. Net cash includes idle sessions,
deducts fees and gives **zero cash credit for unsold tokens**. The same
liquidity appears in overlapping starts. Summed earnings do not represent
a portfolio trading all these positions simultaneously.

| Starts | With a sale | Round trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 526 → 527 | 762 → 763 | 71 → 71 | 27 → 27 | 39 → 39 | +0.45720 → +0.45772 |
| Without VAL, 654 | 375 → 376 | 569 → 570 | 53 → 53 | 2 → 2 | 10 → 10 | +0.55748 → +0.55817 |
| Latest 92 | 81 → 81 | 193 → 193 | 7 → 7 | 0 → 0 | 1 → 1 | +1.86844 → +1.86973 |
| Latest without VAL, 69 | 59 → 59 | 171 → 171 | 0 → 0 | 0 → 0 | 0 → 0 | +2.42719 → +2.42890 |
| Earlier 728 | 419 → 420 | 534 → 535 | 64 → 64 | 27 → 27 | 38 → 38 | +0.29960 → +0.29992 |
| Non-overlapping 64 | 41 → 41 | 58 → 58 | 7 → 7 | 0 → 0 | 2 → 2 | +0.52754 → +0.52754 |
| Recent non-overlapping 8 | 6 → 6 | 13 → 13 | 1 → 1 | 0 → 0 | 1 → 1 | +2.32702 → +2.32702 |

Of the 527 starts with a sale, 520 finished without tokens and **509
closed ahead**, up from 519 and 508. Cash rose in 17 sessions and stayed
unchanged in 855. Median cash held at +0.12786 XOR. Network fees rose
from 162.234062 to 162.434104 XOR. The worst cash change stayed at
−2.650021 XOR and maximum drawdown at 38.81%.

| Market, 218 starts each | With a sale | Round trips | Failed orders | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 197 → 197 | 361 → 361 | 32 → 32 | 2 → 2 | +1.07309 → +1.07412 |
| KUSD | 165 → 166 | 188 → 189 | 21 → 21 | 0 → 0 | +0.55314 → +0.55420 |
| ETH | 13 → 13 | 20 → 20 | 0 → 0 | 0 → 0 | +0.04619 → +0.04619 |
| VAL | 151 → 151 | 193 → 193 | 18 → 18 | 25 → 25 | +0.15637 → +0.15637 |

KUSD gained +0.22991 XOR after a 2.39 XOR purchase and a sale 131
decision hours later. DAI accounted for the other +0.22515 XOR. The
new sale shared a block with five existing sales. The count of distinct
sale blocks across all starts stayed at 95.

The two non-overlapping samples in the table showed no change. Varying
the first start from day 0 to 13 and taking every 14th start per market
raised mean cash for 12 of 14 offsets overall and 12 of 14 offsets in
the latest sample. Only one offset gained coverage overall. Different
offsets still share observations.

## Latest 92 and concentration

Net cash rose from 171.89681 to 172.01515 XOR. Fourteen DAI starts gained
and 78 starts were unchanged. Three purchases account for these gains.
Twelve starts increased one order from 3.53 to 3.75 XOR, two of those
also increased a later order from 5.89 to 6.17 XOR and two other starts
increased a purchase from 4.22 to 4.75 XOR. Median cash stayed at
+0.34801 XOR and maximum drawdown moved from 11.77% to 11.76%.

Block 27,942,373 supplied **95.13883 XOR** in both versions. Its share
of recent net cash fell from 55.35% to **55.31%**, or from 56.81% to
56.77% without VAL. Both versions used 23 distinct recent sale blocks.
The 13 hours around the largest payout still supplied 64.40% of recent
net cash. Across all 872 starts the largest share moved from 23.86%
to 23.84%.

| Five-minute check | Mean cash in XOR, latest 92 | Mean cash in XOR, latest 69 without VAL |
| --- | ---: | ---: |
| Subtract peak block gains, keep trades fixed | +0.83433 → +0.83561 | +1.04836 → +1.05008 |
| Replay without the peak UTC hour | +0.98773 → +0.98901 | +1.25290 → +1.25461 |
| Replay without 13 hours around the peak | +0.82570 → +0.82677 | +1.03685 → +1.03828 |

The first check leaves trades unchanged and subtracts the largest block's
realized gains. The other two rebuild history and replay decisions.
Removing 13 hours left 177 recent trips and no open positions. With a
[49-hour gap](smart-pairs-v28-interruptions.csv), six positions remained
open in both versions among 84 recent starts with an opening pool.

Removing each [successful execution block](smart-pairs-v28-blocks.csv)
in turn improved mean cash over v27 in all 46 five-minute and all 57
one-minute comparisons, including when VAL was excluded. Removing
28,095,973 left one position open in both five-minute replays.

The [combined checks](smart-pairs-v28-combined.csv) remove the peak
UTC hour and then one more block used to quote or fill a successful
trade. Mean cash rose in **92 of 93** comparisons with and without VAL.
When sale quote 27,883,973 was also absent, the latest mean fell from
+0.90059 to +0.89891 XOR. Both versions left two positions open. Four
combined checks left open positions. The lowest v28 mean was +0.81718
XOR with 29 failures when block 27,945,773 was also missing.

## One-minute fills

| Starts | With a sale | Round trips | Failed orders | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,395 → 1,395 | 3 → 3 | +0.69660 → +0.69666 |
| Without VAL, 654 | 434 → 434 | 989 → 989 | 3 → 3 | +0.76457 → +0.76466 |
| Latest 92 | 82 → 82 | 221 → 221 | 0 → 0 | +1.72471 → +1.72517 |
| Latest without VAL, 69 | 59 → 59 | 176 → 176 | 0 → 0 | +1.84541 → +1.84602 |

All 652 starts with a sale finished closed and ahead. Net cash increased
in 15 sessions and stayed unchanged in 857. Of 220 idle starts, 205 were
ETH, 14 KUSD and one DAI. The ten idle recent starts were ETH. The
[archive capacity analysis](smart-pairs-v14.md#how-much-coverage-was-possible)
found 652 possible starts at one minute even with perfect timing under
the recorded pool, cost, size and execution limits. At five minutes the
bound was 635 overall and 59 of the latest 69 without VAL. Smart reached
the latter count.

### Reviewing an alternative before approval

The [opening depth comparison](smart-pairs-v28-depth.csv) takes the
213 dates on which 12% of the opening ETH pool's XOR reserve was below
the 1 XOR minimum. It compares ETH with the deepest other eligible
non-VAL pool on each date, chosen solely by opening XOR reserve. That
was DAI on all 213 dates. Both sets of starts already appear in the
872 sessions. The comparison assumes independent reviews, with no
switch after approval.

At one minute, 12 ETH starts and 212 DAI starts completed a trade. At
five minutes, 12 ETH starts and 192 DAI starts did. DAI had 32 failures,
two open positions and eight cash losses across those dates, against
zero for ETH. Among the latest 22 such dates, five-minute DAI completed
113 trips on 22 dates and ETH completed 18 on 12 dates. One block still
accounted for 48.67% of DAI net cash in that subset.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 454 → 455 | 655 → 656 | 45 → 45 | +0.37002 → +0.37054 | +1.87009 → +1.87138 |
| Six-minute fills | 355 → 356 | 517 → 518 | 65 → 65 | +0.23579 → +0.23623 | +1.80371 → +1.80500 |
| Five minutes each for quote and fill | 220 → 220 | 309 → 309 | 1 → 1 | +0.30362 → +0.30389 | +1.88982 → +1.89002 |
| Five-minute fill with competition | 505 → 506 | 721 → 722 | 26 → 26 | +0.41208 → +0.41252 | +1.74716 → +1.74803 |
| Five-minute fill with 25% higher fees | 356 → 357 | 483 → 484 | 38 → 38 | +0.41297 → +0.41327 | +2.37640 → +2.37641 |
| Competition and higher fees | 349 → 350 | 434 → 435 | 42 → 42 | +0.35243 → +0.35268 | +1.95448 → +1.95448 |
| Five-minute fill, starts 12 hours later | 522 → 523 | 758 → 759 | 31 → 31 | +0.43256 → +0.43308 | +1.82075 → +1.82202 |
| Five-minute fill capped at quote | 524 → 525 | 676 → 677 | 46 → 46 | +0.31259 → +0.31336 | +0.77680 → +0.78043 |

At 270, 285, 310, 315, 330 and 360 seconds the new KUSD entry added a
completed trade. Removing its [purchase hour](smart-pairs-v28-first-sales.csv)
removed that advantage at five minutes. Removing its sale hour still
allowed another profitable exit. At six minutes the sale occurred in
the last decision hour. [Omitting that hour](smart-pairs-v28-first-sales-360.csv)
left 71 unsold positions versus 70 for v27 and reduced mean cash from
+0.22097 to +0.21824 XOR across the 868 available starts. These two
files report mean cash in XOR base units.

With competing volume, ten recent sessions earned less and four earned
more, despite the improvement in the overall mean. Combining competition
and higher fees left four recent positions open and raised the largest
block's share to 92.47% of recent net cash. Capping favorable fills at
the quoted amount lowered recent failed orders from 14 to 12, with 16
unsold positions in both versions. The immediate minimum-output replay
held at 599 sessions with sales, 1,207 trips and 82 unsold positions.

## Sensitivity to missing observations

The [supplemental replay](smart-pairs-v28-supplement.csv) adds 1,414
[development observations](smart-pairs/data/development-signing.ndjson)
from the same period. They can change the first available quote or fill.
**The extra KUSD trade did not carry over.** Both versions had 631
sessions with sales, 1,131 trips, 224 failures and 17 unsold positions
at five minutes. Mean cash rose from +0.36519 to +0.36530 XOR.

The latest 92 had 81 starts with sales, 200 trips, 29 failed orders
and no unsold positions. Mean cash rose from +0.96647 to +0.96692 XOR.
Without VAL it went from +1.05717 to +1.05778 XOR. Excluding VAL and
the hour of this history's peak block 27,945,873 left +0.85837 →
+0.85932 XOR per start.

## Reproduction

The [comparison CSV](smart-pairs-v28.csv) uses all 16,390 observations from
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
corresponding block separately. For the first-sale checks, find the new KUSD session
at hour 3384. Remove each of its purchase and sale hours separately
at five and six minutes. Keep the original daily starts and rebuild
the hourly series after each omission. Exclude starts missing their
opening pool from both versions.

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
