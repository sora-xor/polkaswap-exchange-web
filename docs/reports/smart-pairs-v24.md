# Smart v24 on the same 872 sessions

Five-minute fills produced **517 sessions with a sale**, up from 508.
All nine additions came from DAI or KUSD. Seven finished ahead after fees.
Round trips rose from 740 to **749** and mean cash change rose from
+0.43838 to **+0.44170 XOR**. There were still 79 failed orders and
29 unsold positions.

In the **latest 92**, the same 79 sessions completed 191 round trips.
Mean cash rose from +1.81201 to **+1.82013 XOR**. One block still
contributed **56.82%** of net cash, down from 57.07%. All the recent
improvement came from DAI. With both VAL and the entire peak hour
excluded, the mean rose from +1.18247 in v23 to **+1.19329 XOR** in v24.

**One-minute coverage remained 652 of 872.** The recorded history
contains no additional qualifying sessions under the original order
and market constraints. The 872 starts overlap heavily. We used these
data, including the latest 92, to select the changes. The results
cannot establish future profitability.

## What changed

[Standard Smart v24](../bots-smart-pairs.md#smart-v24) checks a fresh
price after a floor breaks, allows a small rebound on a paid retry,
and can take a first discount to the mean on the penultimate day.
A supported repeat can use a larger order. A recent position can wait
through a pullback or sell earlier on a second decline near expiry.
New reviews can compare fresh market depth after an inactive or
unfinished replay. The selected market stays fixed until the user
chooses another one and reviews it. Prior approvals keep their rules.

Each table compares v23 → v24. Every fixed-pair session starts with
10 XOR, including 2 XOR for network fees, and runs for 14 days. Both
versions charge 0.100021 XOR per successful or failed order in the base
case. Both apply a 0.6% pool fee and allow 0.5% slippage. The 1–8 XOR order
limits, 12% pool share cap, 14% sale impact limit, opening token
allowance and 3% projected margin are unchanged. Mean cash change
includes inactive starts and gives **zero cash credit to unsold tokens**.
Sessions use the same recorded liquidity independently. Simultaneous
orders could receive worse prices.

## Five-minute fills

| Starts | With a sale | Round trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 508 → 517 | 740 → 749 | 79 → 79 | 29 → 29 | 48 → 46 | +0.43838 → +0.44170 |
| Without VAL, 654 | 359 → 368 | 549 → 558 | 61 → 61 | 4 → 4 | 19 → 17 | +0.53289 → +0.53732 |
| Latest 92 | 79 → 79 | 191 → 191 | 7 → 7 | 0 → 0 | 1 → 1 | +1.81201 → +1.82013 |
| Latest without VAL, 69 | 59 → 59 | 171 → 171 | 0 → 0 | 0 → 0 | 0 → 0 | +2.35676 → +2.36758 |
| Earlier 728 | 404 → 413 | 517 → 526 | 70 → 70 | 29 → 29 | 47 → 45 | +0.28593 → +0.28889 |
| Non-overlapping 64 | 40 → 40 | 56 → 56 | 8 → 8 | 0 → 0 | 2 → 2 | +0.51434 → +0.51490 |
| Recent non-overlapping 8 | 6 → 6 | 13 → 13 | 1 → 1 | 0 → 0 | 1 → 1 | +2.30079 → +2.30532 |

Of the 517 sessions with a sale, 510 finished without tokens and
**499 finished without tokens and in profit**, up from 501 and 492
respectively. The number of starts with a cash loss fell by two.
The network fee total rose from 158.833348 to 160.633726 XOR.
Worst cash change stayed at −3.000021 XOR and maximum drawdown
stayed at 38.81%. Across all starts 33 improved and 839 were unchanged.

| Market, 218 starts each | With a sale | Round trips | Failed orders | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 187 → 193 | 347 → 353 | 36 → 36 | 4 → 4 | +1.01543 → +1.02558 |
| KUSD | 159 → 162 | 182 → 185 | 25 → 25 | 0 → 0 | +0.53963 → +0.54276 |
| ETH | 13 → 13 | 20 → 20 | 0 → 0 | 0 → 0 | +0.04362 → +0.04362 |
| VAL | 149 → 149 | 191 → 191 | 18 → 18 | 25 → 25 | +0.15484 → +0.15484 |

The nine new sales came from five entry opportunities. Four DAI
sessions shared one rebound following a failed order. Two of those
had already paid two failed-order fees apiece and ended **0.01948 XOR
down** each, an improvement on losing both fees in full. Two other
DAI entries and three KUSD starts completed profitable round trips.

The [first-sale checks](smart-pairs-v24-first-sales.csv) omit the
entire UTC hour of each of those five purchases and five sales in
turn across all markets. Between five and nine additional starts
still completed a sale in each replay. Removing the May 6 purchase
hour cost four additions. Removing the May 31 sale hour left one
extra position open. Mean cash improved in all ten checks. For the
July 21 omission, four starts had no opening pool in either version.
The CSV records mean cash in XOR base units.

## Dependence on individual blocks

In the latest 92, 13 starts improved and 79 were unchanged. Median
cash change stayed at +0.33892 XOR overall and +0.84515 without VAL.
Maximum drawdown stayed at 10.00%. Of the 0.74632 XOR added across
the 92 starts, 0.35196 came from one later sale near the peak.
The rest came from trades outside the surrounding 13 hours.

Block 27,942,373 contributed **95.13883 XOR** in both versions.
Recent net cash rose from 166.70527 to 167.45159 XOR. The number
of distinct recent sale blocks fell from 23 to 22. The peak share
without VAL fell from 58.51% to 58.24%. Across all 872 starts the
share fell from 24.89% to 24.70%. The surrounding 13 hours still
supplied 65.88% of recent net cash, down from 65.96%.

| Five-minute check | Mean cash in XOR, latest 92 | Mean cash in XOR, latest 69 without VAL |
| --- | ---: | ---: |
| Subtract peak block gains, keep trades fixed | +0.77790 → +0.78601 | +0.97794 → +0.98875 |
| Replay without the peak UTC hour | +0.93130 → +0.93941 | +1.18247 → +1.19329 |
| Replay without 13 hours around the peak | +0.77762 → +0.78180 | +0.97757 → +0.98314 |

The first row subtracts gains on the largest block with trades held
fixed. The other two rows rebuild the history before running Smart.
The [interruption checks](smart-pairs-v24-interruptions.csv) also
cover longer gaps, excluding the same starts from both versions
if the opening pool was unavailable.

We removed each [individual execution block](smart-pairs-v24-blocks.csv)
used by either version for a successful recent trade. Mean cash rose
in 45 of 46 five-minute checks and 57 of 58 one-minute checks. Omitting
27,945,873 raised failures by two at both delays and reduced the
five-minute mean by 0.00405 XOR relative to v23. Removing 28,095,973
left one unsold position at five minutes in both versions.

The [combined checks](smart-pairs-v24-combined.csv) omit the peak
hour and then one more block. This covers each distinct quote or fill
on a successful trade in either five-minute replay without that hour.
Mean cash improved in 89 of 91 checks with and without VAL. Two checks
added failed orders. Omitting 27,953,273 as well left five unsold
positions and the lowest mean, +0.76854 XOR overall and +0.96547
without VAL.

## One-minute fills

| Starts | With a sale | Round trips | Failed orders | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,394 → 1,395 | 3 → 3 | +0.69214 → +0.69328 |
| Without VAL, 654 | 434 → 434 | 988 → 989 | 3 → 3 | +0.75863 → +0.76015 |
| Latest 92 | 82 → 82 | 221 → 221 | 0 → 0 | +1.69000 → +1.69815 |
| Latest without VAL, 69 | 59 → 59 | 176 → 176 | 0 → 0 | +1.79912 → +1.80999 |

All 652 sessions with a sale ended ahead after fees and fully closed.
Of the 220 idle starts, 205 were ETH, 14 KUSD and one DAI. In 183
there was no timely quote and fill with room for the minimum purchase.
The [hindsight search](smart-pairs-v14.md#how-much-coverage-was-possible)
allows perfect timing and ignores trading signals. Its upper bounds
for this archive and execution model were 652 starts at one minute,
635 at five minutes and 59 of the latest 69 non-VAL starts at either
wait. Ten recent ETH starts and three VAL starts had no five-minute
sale. The 59 non-VAL sessions already met the recent bound, leaving
room for earlier non-VAL gains and three more recent VAL sessions.

### Market choice before approval

Selecting the deepest eligible non-VAL market by opening XOR reserve
picked DAI on all 218 dates. One-minute coverage stayed at 217 dates.
Five-minute coverage improved from 187 to 193 dates, including 23
of 23 recent dates in both versions. This comparison concentrates
exposure in one market.

On the 213 dates when ETH could not accommodate 1 XOR at opening
under the 12% limit, staying with ETH produced 12 sessions with a sale
at five minutes. Choosing the deepest eligible non-VAL market on those
dates produced 188, with 36 failed orders, four unsold positions and
ten cash losses. The alternative uses the existing DAI starts. Adding
them to the fixed-pair total would double count trades. The bot
never moves an approved session to another market.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 435 → 438 | 632 → 635 | 48 → 48 | +0.34203 → +0.34421 | +1.81471 → +1.82282 |
| Six-minute fills | 332 → 340 | 494 → 502 | 69 → 67 | +0.20754 → +0.21640 | +1.74967 → +1.75974 |
| Five minutes each for quote and fill | 219 → 219 | 301 → 301 | 1 → 1 | +0.29706 → +0.29738 | +1.87013 → +1.87287 |
| Five-minute fill with competition | 488 → 497 | 700 → 709 | 30 → 30 | +0.38863 → +0.39156 | +1.69674 → +1.70388 |
| Five-minute fill with 25% higher fees | 345 → 352 | 472 → 479 | 42 → 42 | +0.39180 → +0.39478 | +2.33199 → +2.34266 |
| Competition and higher fees | 339 → 346 | 424 → 431 | 46 → 46 | +0.33377 → +0.33590 | +1.92769 → +1.93271 |
| Five-minute fill, starts 12 hours later | 504 → 515 | 736 → 747 | 33 → 33 | +0.41281 → +0.41655 | +1.76607 → +1.77427 |
| Five-minute fill capped at quote | 506 → 515 | 654 → 663 | 48 → 48 | +0.29675 → +0.29921 | +0.74373 → +0.74756 |

A six-minute wait left two fewer open positions. At 270, 285, 315
and 330 seconds, the number of starts with a sale rose by nine,
nine, three and six respectively. At each wait, mean cash increased
both overall and in the latest 92.

With higher fees and competing orders, the strongest block supplied
93.51% of recent net cash and four positions went unsold. Capping
better fills at the quoted output left **16 recent positions unsold**
and 14 failed orders in both versions. When both the quote and the
fill took five minutes, recent maximum drawdown rose from 10.21%
to 10.78%. The one-minute maximum rose from 9.86% to 9.95%.
A separate close-only run at minimum outputs had 599 sessions
with a sale and 82 open positions in both versions. It added one
round trip, from 1,206 to 1,207, and mean cash rose from +0.19866
to +0.20207 XOR.

## Reproduction

The [comparison CSV](smart-pairs-v24.csv) uses all 16,390 observations from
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
