# Smart v20 on the original 872 sessions

With a one-minute quote and five-minute fill, **484 starts completed a sale**,
up from 481. **465 finished in profit with no open position**, up from 455.
The latest 92 starts gained two round trips and averaged **+1.67018 XOR**
after fees, up from +1.63037. Coverage stayed at 79 of 92. At one-minute
fills, coverage stayed at 652 of 872.

The largest block supplied **61.92%** of recent five-minute net cash, down
from 63.43%. No extra cash came from VAL. Most of the improvement came from
DAI. The strategy still depends heavily on one period of trading. The rules
were developed against these same overlapping sessions. These figures cannot
establish live profitability.

## What changed

[Standard Smart v20](../bots-smart-pairs.md#smart-v20) checks the cost of a
failed attempt before some retries, waits for confirmation after sharp falls
and adjusts repeat entries and exits using price history and time remaining.
New reviews use the same rules on all four markets. Existing approvals, the
slow-fill preset and Classic keep their versions. Each replay stays on the
selected market for the entire session.

Tables compare v19 → v20. A start has 10 XOR for 14 days, including 2 XOR
reserved for network fees. Mean cash is the change in spendable XOR per
start, including idle starts and **zero credit for unsold tokens**. The base
case charges 0.100021 XOR for each successful or failed order, 0.6% pool
fees and 0.5% slippage tolerance. It keeps the 1–8 XOR order range, 12%
pool share cap, 14% sale impact limit, opening token allowance and 3% minimum
projected margin. Each session faces the observed pool independently.

## Five-minute fills

| Starts | With a sale | Round trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 481 → 484 | 684 → 696 | 86 → 79 | 35 → 35 | 70 → 58 | +0.38197 → +0.39394 |
| Without VAL, 654 | 332 → 335 | 493 → 505 | 68 → 61 | 10 → 10 | 41 → 29 | +0.45768 → +0.47363 |
| Latest 92 | 79 → 79 | 176 → 178 | 7 → 7 | 0 → 0 | 1 → 1 | +1.63037 → +1.67018 |
| Latest without VAL, 69 | 59 → 59 | 156 → 158 | 0 → 0 | 0 → 0 | 0 → 0 | +2.11457 → +2.16764 |
| Earlier 728 | 377 → 380 | 476 → 486 | 77 → 70 | 35 → 35 | 69 → 57 | +0.24146 → +0.25062 |
| Non-overlapping 64 | 36 → 37 | 51 → 53 | 9 → 8 | 0 → 0 | 4 → 2 | +0.49175 → +0.50733 |
| Recent non-overlapping 8 | 6 → 6 | 12 → 13 | 1 → 1 | 0 → 0 | 1 → 1 | +2.23664 → +2.30079 |

A round trip ends in a full sale. Ten starts in each version bought again
and finished with an open position. Starts with a sale and no unsold tokens
rose from 471 to 474. Of these, 455 and 465 respectively finished ahead.
Across all 872, 60 starts finished with more cash than under v19 and none
with less. Network fees rose from 148.931269 to 150.631626 XOR. Worst cash
change stayed at −3.130021 XOR and maximum drawdown at 38.81%.

| Market, 218 starts each | With a sale | Round trips | Failed orders | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 179 → 180 | 323 → 327 | 40 → 36 | 10 → 10 | +0.84334 → +0.88489 |
| KUSD | 140 → 142 | 150 → 158 | 28 → 25 | 0 → 0 | +0.50293 → +0.50879 |
| ETH | 13 → 13 | 20 → 20 | 0 → 0 | 0 → 0 | +0.02675 → +0.02723 |
| VAL | 149 → 149 | 191 → 191 | 18 → 18 | 25 → 25 | +0.15484 → +0.15484 |

All three newly active starts previously lost 0.100021 XOR on a failed order.
One DAI start finished at +0.26942 XOR. Two KUSD starts shared the same buy
and sale and each finished at **−0.01301 XOR**. The new retry rule requires a projection
that covers the earlier fee. The eventual sale still uses the position's own
costs and failed sales. Requiring that sale to recover the earlier failed
purchase too left an additional position open in a separate trial.

In the latest 92, 30 starts improved and none lost ground. The extra
+3.66227 XOR comprised +3.27822 on DAI, +0.28057 on KUSD and +0.10347
on ETH. Both extra trips bought DAI at block 27,899,073 and sold at
27,925,473. Distinct sale blocks rose from 21 to 22. Median cash stayed at +0.33892 XOR. Maximum
drawdown rose from 9.51% to 9.83%.

## Dependence on the largest payout

Block 27,942,373 contributed 95.13883 XOR across the latest starts in both
versions. Total net cash rose from 149.99384 to 153.65611 XOR. Excluding VAL,
the largest block's share fell from 65.21% to 63.61%.

| Five-minute check | Mean cash in XOR, latest 92 | Mean cash in XOR, latest 69 without VAL |
| --- | ---: | ---: |
| Subtract peak block gains, keep trades fixed | +0.59625 → +0.63606 | +0.73574 → +0.78882 |
| Replay without the peak UTC hour | +0.76230 → +0.78946 | +0.95714 → +0.99336 |
| Replay without 13 hours around the peak | −0.22868 → −0.20341 | −0.36416 → −0.33047 |

The [single-block checks](smart-pairs-v20-blocks.csv) exclude each distinct
successful buy or sale block used by either version in the latest starts, one at a time.
Each run rebuilds closes, quotes and fills across all markets. All 47
five-minute runs kept recent v20 mean cash positive with and without VAL.
V20 improved on v19 in 46 runs. Removing 27,869,273 raised v19 to +2.06214
and v20 to +1.67789 XOR per recent start. The number of sales rose in 46
checks and tied in one. No check increased unsold positions versus v19.
Failed orders rose by as many as 11 in one check.

Sales between 07:00 and 19:59 UTC on October 7 contributed 103.98324 XOR
in each version, or 69.33% and 67.67% of recent net cash. Subtracting those
gains with trades fixed leaves +0.50012 and +0.53992 XOR per recent start.
Removing all observations in the same interval before replay interrupts
the 48-hour history and removes exit opportunities. Both versions then
finish with 15 unsold positions in the latest 92 and **negative mean cash**.

## One-minute fills

| Starts | With a sale | Round trips | Failed orders | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,367 → 1,371 | 6 → 3 | +0.67811 → +0.68142 |
| Without VAL, 654 | 434 → 434 | 961 → 965 | 6 → 3 | +0.73992 → +0.74433 |
| Latest 92 | 82 → 82 | 209 → 211 | 0 → 0 | +1.62303 → +1.64528 |
| Latest without VAL, 69 | 59 → 59 | 164 → 166 | 0 → 0 | +1.70983 → +1.73950 |

All starts with a sale closed in profit in both versions. Across all 872
starts, 31 finished with more cash than v19 and five with less. Recent mean
cash improved in all 65 individual block omissions, with and without VAL.

The [hindsight search](smart-pairs-v14.md#how-much-coverage-was-possible)
found 652 possible starts under the one-minute execution and order limits
on this fixed-market archive. The 220 inactive starts comprised 205 ETH,
14 KUSD and one DAI. Of those, 183 had no timely execution with enough depth.

Five-minute hindsight coverage was 635 overall and 425 without VAL. That
leaves room for up to 151 more starts overall, including 90 outside VAL.
In the latest 92, the bound was 82 overall and 59 without VAL. All 23 DAI,
23 KUSD and 13 feasible ETH starts already completed sales. The three
remaining feasible starts were VAL. This upper bound uses future prices
and cannot serve as a trading signal.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 414 → 417 | 582 → 593 | 54 → 54 | +0.28722 → +0.29727 | +1.63306 → +1.67287 |
| Six-minute fills | 313 → 321 | 453 → 469 | 70 → 70 | +0.16558 → +0.19047 | +1.56203 → +1.60344 |
| Five minutes each for quote and fill | 219 → 219 | 282 → 284 | 3 → 3 | +0.27663 → +0.28056 | +1.75120 → +1.78732 |
| Five-minute fill with competition | 461 → 464 | 644 → 656 | 36 → 36 | +0.33512 → +0.34619 | +1.52870 → +1.56518 |
| Five-minute fill with 25% higher fees | 345 → 345 | 458 → 464 | 49 → 49 | +0.29062 → +0.29734 | +1.63762 → +1.68420 |
| Competition and higher fees | 339 → 339 | 410 → 416 | 53 → 53 | +0.23690 → +0.24062 | +1.26968 → +1.28914 |
| Five-minute fill, starts 12 hours later | 480 → 481 | 682 → 693 | 38 → 38 | +0.36227 → +0.37571 | +1.61140 → +1.65211 |
| Five-minute fill capped at quote | 479 → 482 | 608 → 620 | 54 → 54 | +0.24896 → +0.25785 | +0.62213 → +0.63275 |

With five minutes each for quote and fill, failed orders rose from 91 to 92.
At 270, 285, 315 and 330 seconds to fill, more sessions completed sales and
mean cash improved on all 872 and on the latest 92. Six-minute fills left
70 open positions, one recent. Capping favorable fills at the quote while
retaining adverse moves left 16 recent positions open at five minutes.
With that cap and six-minute fills, mean cash rose from +0.02870 to +0.05051
XOR across all starts and 93 remained open.

## Reproduction

The [comparison CSV](smart-pairs-v20.csv) uses all 16,390 observations from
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
