# Smart v23 on the same 872 sessions

With five-minute fills, **508 sessions completed a sale**, up from 500.
Seven additional starts were DAI and one was KUSD. All eight ended with
more spendable XOR after fees. Smart completed 740 round trips, up from
725. Mean cash change rose from +0.42114 to **+0.43838 XOR**. Failed
orders stayed at 79 and unsold positions fell from 32 to 29.

In the **latest 92**, five-minute turnover rose from 184 to **191 round
trips**. Mean cash change rose from +1.75870 to **+1.81201 XOR**.
The same 79 sessions traded. The largest block still contributed
**57.07%** of recent net cash, down from 58.80%. Without VAL and with
the entire peak hour removed, mean cash rose from +1.11139 to
**+1.18247 XOR** per recent start.

**One-minute coverage stayed at 652.** The hindsight search found no
further eligible sessions under the original market and order limits.
The latest starts were used in development. They overlap, and the eight
non-overlapping recent starts showed no improvement. These results
cannot establish future profitability.

## What changed

[Standard Smart v23](../bots-smart-pairs.md#smart-v23) waits for a
rebound before attempting an initial buy after a sharp break below
recent prices. It limits the order size when fees are high. A late
repeat in a rising range needs a fresh quote near the close. Smart
also allows a first visit to quiet support, rechecks a paid retry
until the two-day cutoff and waits on some repeat buys after a slow
sale. A stalled recovery or a retreat from a spike can trigger a sale
above the mean. Existing approvals keep their original rules.

The tables compare v22 → v23 on identical fixed-pair starts. Each starts
with 10 XOR, including 2 XOR for fees, and runs for 14 days. A successful
or failed order costs 0.100021 XOR in the base case. Both versions use a
0.6% pool fee, 0.5% slippage allowance, 1–8 XOR orders, 12% maximum pool
share, 14% sale impact limit, opening token allowance and 3% projected
margin. Mean cash change includes inactive starts and gives **zero cash
credit to unsold tokens**. Each start sees the recorded pool independently.
The same liquidity may be unavailable to simultaneous users.

## Five-minute fills

| Starts | With a sale | Round trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 500 → 508 | 725 → 740 | 79 → 79 | 32 → 29 | 52 → 48 | +0.42114 → +0.43838 |
| Without VAL, 654 | 351 → 359 | 534 → 549 | 61 → 61 | 7 → 4 | 23 → 19 | +0.50990 → +0.53289 |
| Latest 92 | 79 → 79 | 184 → 191 | 7 → 7 | 0 → 0 | 1 → 1 | +1.75870 → +1.81201 |
| Latest without VAL, 69 | 59 → 59 | 164 → 171 | 0 → 0 | 0 → 0 | 0 → 0 | +2.28568 → +2.35676 |
| Earlier 728 | 396 → 404 | 509 → 517 | 70 → 70 | 32 → 29 | 51 → 47 | +0.27201 → +0.28593 |
| Non-overlapping 64 | 40 → 40 | 56 → 56 | 8 → 8 | 0 → 0 | 2 → 2 | +0.51434 → +0.51434 |
| Recent non-overlapping 8 | 6 → 6 | 13 → 13 | 1 → 1 | 0 → 0 | 1 → 1 | +2.30079 → +2.30079 |

Of the 508 sessions with a sale, **501** ended without tokens and
**492** also ended in profit. Those counts were 490 and 481 in v22.
Network fees rose from 156.132781 to 158.833348 XOR across the replay.
The worst cash change was −3.000021 XOR in both versions. Maximum
drawdown stayed at 38.81%.

| Market, 218 starts each | With a sale | Round trips | Failed orders | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 180 → 187 | 333 → 347 | 36 → 36 | 7 → 4 | +0.95047 → +1.01543 |
| KUSD | 158 → 159 | 181 → 182 | 25 → 25 | 0 → 0 | +0.53715 → +0.53963 |
| ETH | 13 → 13 | 20 → 20 | 0 → 0 | 0 → 0 | +0.04208 → +0.04362 |
| VAL | 149 → 149 | 191 → 191 | 18 → 18 | 25 → 25 | +0.15484 → +0.15484 |

All 15 extra round trips came from non-VAL markets. Across the 872
starts, 27 improved, one earned 1.35891 XOR less after skipping a
profitable repeat, and 844 were unchanged. Total spendable cash rose
by 15.03760 XOR. Three sessions avoided an unsold second purchase.
Their avoided purchase cost and fee accounted for 8.340063 XOR of
the improvement. One of those starts later completed another trade.

The eight additional sessions came from **two entry opportunities**.
Seven overlapping DAI sessions bought on the same rebound and sold
across two blocks. KUSD recovered the fee from an earlier failure
and finished 0.07080 XOR ahead. Removing the DAI entry hour (May 16,
2026 at 10:00 UTC) reduced the coverage gain to one session, 485 to
486. Omitting either DAI sale hour separately left the full gain of
eight sessions. Dropping the KUSD entry hour (April 11 at 09:00 UTC)
or its sale hour (13:00 UTC) left seven additional sessions. In the
latter case the new KUSD purchase went unsold. These checks remove
the hour across every market before replay.

In the latest 92, 16 starts improved and none earned less. Five DAI
starts used the same new entry at quiet support. Another two DAI
repeats earned 2.96444 XOR together near the peak. A later DAI sale,
a KUSD sale and larger ETH repeats also helped. The median stayed
at +0.33892 XOR. Without VAL the median rose from +0.69737 to
+0.84515 XOR. Recent maximum drawdown fell from 10.18% to 10.00%.

## Dependence on individual blocks

Block 27,942,373 contributed 95.13883 XOR in both versions. The recent
total rose from 161.80058 to 166.70527 XOR. The number of recent sale
blocks stayed at 23. Excluding VAL, the peak share fell from 60.32%
to 58.51%. Across all 872 starts it fell from 25.91% to 24.89%.

The surrounding 13 hours still supplied 65.96% of recent net cash,
down from 66.13%. Subtracting the gains during those hours leaves
+0.61682 XOR per recent start, up from +0.59573. Most of the new
recent profit still came from that period.

| Five-minute check | Mean cash in XOR, latest 92 | Mean cash in XOR, latest 69 without VAL |
| --- | ---: | ---: |
| Subtract peak block gains, keep trades fixed | +0.72458 → +0.77790 | +0.90686 → +0.97794 |
| Replay without the peak UTC hour | +0.87799 → +0.93130 | +1.11139 → +1.18247 |
| Replay without 13 hours around the peak | +0.73245 → +0.77762 | +0.91734 → +0.97757 |

The first row holds the trades fixed. The other rows remove observations
from all four markets before rebuilding the hourly series and making
new decisions. The [interruption tests](smart-pairs-v23-interruptions.csv)
also cover longer gaps. Where the opening pool is missing, both versions
exclude the same starts and report the reduced count.

The [individual block tests](smart-pairs-v23-blocks.csv) omit each distinct
successful buy or sale execution block used by either version in the latest
starts. Mean cash improved in 46 of 47 five-minute checks. Removing
27,899,073 lowered the result relative to v22 from +2.14999 to +1.78104
XOR. Removing 27,945,873 raised failed orders from 15 to 17. Removing
28,095,973 left one unsold position in both versions. Mean cash improved
in all 60 one-minute checks.

The [combined checks](smart-pairs-v23-combined.csv) remove the peak
UTC hour, then one more block at a time. The second omission covers
each distinct quote or execution block of every successful remaining
trade in either five-minute replay. Mean cash improved across all 93
checks, both with and without VAL. Three checks had more failed orders.
Four left positions open. The worst omission was 27,953,273, with five
positions unsold and mean cash of +0.76043 XOR across 92 starts, or
+0.95465 across the 69 without VAL.

## One-minute fills

| Starts | With a sale | Round trips | Failed orders | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,383 → 1,394 | 3 → 3 | +0.68834 → +0.69214 |
| Without VAL, 654 | 434 → 434 | 977 → 988 | 3 → 3 | +0.75356 → +0.75863 |
| Latest 92 | 82 → 82 | 216 → 221 | 0 → 0 | +1.67058 → +1.69000 |
| Latest without VAL, 69 | 59 → 59 | 171 → 176 | 0 → 0 | +1.77323 → +1.79912 |

All 652 sessions with a sale ended in profit without an unsold position.
The 220 idle starts comprised 205 ETH, 14 KUSD and one DAI. Of these,
183 had no timely purchase quote and fill at sufficient depth. Rerunning
the [hindsight search](smart-pairs-v14.md#how-much-coverage-was-possible)
found at most 652 qualifying starts at one minute, 635 at five minutes
and 59 recent non-VAL starts at either wait. The search ignores entry
signals and assumes perfect timing. The result only applies to this
archive, market selection, order grid, execution model and wallet limits.

For comparison, selecting the deepest eligible non-VAL market at launch
picked DAI on all 218 dates, with sales on 217 dates at one minute and
187 at five minutes. That is a separate market choice. The 872-start
results never substitute another market for the signed pair.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 428 → 435 | 617 → 632 | 51 → 48 | +0.32343 → +0.34203 | +1.76140 → +1.81471 |
| Six-minute fills | 332 → 332 | 487 → 494 | 69 → 69 | +0.20284 → +0.20754 | +1.70505 → +1.74967 |
| Five minutes each for quote and fill | 219 → 219 | 296 → 301 | 2 → 1 | +0.29260 → +0.29706 | +1.82781 → +1.87013 |
| Five-minute fill with competition | 480 → 488 | 685 → 700 | 33 → 30 | +0.37204 → +0.38863 | +1.64782 → +1.69674 |
| Five-minute fill with 25% higher fees | 345 → 345 | 469 → 472 | 45 → 42 | +0.37699 → +0.39180 | +2.28854 → +2.33199 |
| Competition and higher fees | 339 → 339 | 421 → 424 | 49 → 46 | +0.31930 → +0.33377 | +1.88719 → +1.92769 |
| Five-minute fill, starts 12 hours later | 497 → 504 | 721 → 736 | 36 → 33 | +0.39570 → +0.41281 | +1.71149 → +1.76607 |
| Five-minute fill capped at quote | 498 → 506 | 644 → 654 | 51 → 48 | +0.28175 → +0.29675 | +0.70565 → +0.74373 |

With 25% higher fees the strongest block supplied 78.63% of recent net
cash. Adding competition pushed this to 93.76%, with four unsold
positions in the latest starts. Higher fees alone raised the recent
maximum drawdown from 11.33% in v22 to 11.97% in v23. The larger
supported repeat orders increased exposure on seven ETH starts.

Capping favorable fills at quoted output left 16 positions unsold
in the latest starts in both versions. Failures there increased from
nine to 14. Five attempts after the quiet support entry incurred an
extra fee. A separate close-only simulation with every order receiving
its minimum payout had 599 starts with a sale, 1,206 round trips and
82 open positions in both versions. Mean cash rose from +0.19592 to
+0.19866 XOR.

## Reproduction

The [comparison CSV](smart-pairs-v23.csv) uses all 16,390 observations from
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
