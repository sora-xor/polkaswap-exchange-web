# Smart v15 on the original 872 sessions

With a one-minute quote and a five-minute fill, **433 sessions completed a sale**.
That is 25 more than v14. DAI added 20 active sessions, KUSD three and ETH two.
VAL was unchanged. Of the 45 additional round trips, 21 occurred in the latest
92 sessions. The largest payout still contributed **72.5% of recent net cash**.

With one-minute fills, the same 648 sessions completed at least one sale. Smart
completed 22 more round trips in those sessions. The [fixed-pair capacity check](smart-pairs-v14.md#how-much-coverage-was-possible)
found only four more feasible starts under the original timing, order and margin
constraints, all on VAL. The 434 active starts outside VAL match that estimate.
The [review choices](#choosing-a-different-market) below are a separate scenario.

[Smart v15](../bots-smart-pairs.md#smart-v15) changes entry timing, order sizes on
supported dips and how the bot exits a stalled recovery or a fading rally. This study
tests the standard Smart policy. The separate slow-fill preset and existing approvals
keep their prior rules. No production deployment or live trade is part of this study.

All 11 recent non-VAL starts without a sale at five-minute fills were ETH.
Nine never had enough pool depth to place even a 1 XOR order before the
first-purchase cutoff. In this period, ETH first cleared the pool-share
requirement at block 27,982,573. DAI and KUSD
each completed a sale on all 23 recent starts. The two new ETH starts both
depend on the same purchase block, as shown in the block tests below.

## How to read the comparison

Values show **v14 → v15**. A single number means both results match. Each 14-day
start has 10 XOR including a 2 XOR fee reserve, one approved token, 1 to 8 XOR
orders and one open position at most. Network fees are 0.100021 XOR on each
submission, including failures. The model also charges 0.6% on the XOR side of
each pool swap and uses a 0.5% slippage limit. The minimum sale proceeds after the
sale fee must recover the order, purchase fee and any failed sale fees plus 3%.
Failed buys reduce cash separately.

- **With sale** counts sessions with at least one completed round trip. **Trips**
  counts all whole-position sales. A session can close a trade and later hold an
  unsold position. Fully exited sessions have a sale and no open position at expiry.
- **Mean cash** is the change in spendable XOR per start after costs, including idle
  sessions. Unsold tokens receive no cash credit. Mean marked includes a hypothetical
  sale at the final minimum less a fee, floored at zero. That sale may be impossible.
- There are 218 daily starts for each of four markets. Of these 872 starts, 728
  finish by September 19, 2026 at 01:00 UTC, 52 cross the boundary and 92 begin
  then or later. Adjacent starts overlap for 13 days. Non-overlapping rows take
  one start per market every 14 days, restarting at the split for the latest group.
- The replay takes the first qualifying quote and the first eligible recorded fill
  after the wait, with a ten-minute fill limit. It cannot choose a replacement quote
  after seeing a fill. Each session trades independently, with no lasting impact
  on the recorded pool. Monitored orders need ten seconds to sign within the wait.
- The rules were developed using this same sample. The latest 92 include just eight
  non-overlapping starts. No results here establish likely live profits.

## One-minute quote and five-minute fill

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 408 → 433 | 560 → 605 | 126 → 100 | 64 → 50 | +0.22500 → +0.29276 | +0.36461 → +0.39953 |
| Excluding VAL, 654 | 271 → 296 | 381 → 426 | 108 → 82 | 34 → 20 | +0.26817 → +0.35852 | +0.38177 → +0.42833 |
| Latest, 92 | 65 → 67 | 128 → 149 | 7 | 0 | +1.32600 → +1.42619 | +1.32600 → +1.42619 |
| Latest excluding VAL, 69 | 56 → 58 | 119 → 140 | 0 | 0 | +1.75496 → +1.88854 | +1.75496 → +1.88854 |
| Before split, 728 | 318 → 341 | 405 → 429 | 117 → 91 | 64 → 50 | +0.09525 → +0.16375 | +0.26248 → +0.29165 |
| Non-overlapping, 64 | 31 → 33 | 43 → 46 | 11 → 10 | 2 → 1 | +0.35840 → +0.42300 | +0.42846 → +0.46249 |
| Non-overlapping excluding VAL, 48 | 19 → 21 | 29 → 32 | 8 → 7 | 2 → 1 | +0.36091 → +0.44705 | +0.45433 → +0.49970 |
| Latest non-overlapping, 8 | 6 | 10 → 11 | 1 | 0 | +2.13180 → +2.19546 | +2.13180 → +2.19546 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 395 → 410 | 381 → 396 | 133 → 110 | −3.71002 → −3.13002 | −2.24125 → −1.39418 | 71 → 72 |
| Excluding VAL, 654 | 270 → 285 | 259 → 274 | 93 → 70 | −3.71002 → −3.13002 | −2.24125 → −1.39418 | 50 → 51 |
| Latest, 92 | 65 → 67 | 65 → 67 | 7 | −0.10002 | −0.10002 | 15 → 16 |
| Latest excluding VAL, 69 | 56 → 58 | 56 → 58 | 0 | 0 | 0 | 14 → 15 |

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 140 → 160 | 237 → 274 | 50 → 42 | 20 → 18 | +0.45253 → +0.60310 | +0.68359 → +0.79574 |
| KUSD, 218 | 121 → 124 | 127 → 133 | 58 → 40 | 14 → 2 | +0.33047 → +0.44847 | +0.44021 → +0.46525 |
| VAL, 218 | 137 | 179 | 18 | 30 | +0.09548 | +0.31314 |
| ETH, 218 | 10 → 12 | 17 → 19 | 0 | 0 | +0.02150 → +0.02400 | +0.02150 → +0.02400 |
| Latest DAI, 23 | 23 | 73 → 89 | 0 | 0 | +2.92722 → +3.25287 | +2.92722 → +3.25287 |
| Latest KUSD, 23 | 23 | 29 → 32 | 0 | 0 | +2.13388 → +2.18531 | +2.13388 → +2.18531 |
| Latest VAL, 23 | 9 | 9 | 7 | 0 | +0.03912 | +0.03912 |
| Latest ETH, 23 | 10 → 12 | 17 → 19 | 0 | 0 | +0.20379 → +0.22744 | +0.20379 → +0.22744 |

Of the 872 matched starts, 68 ended with more cash than v14, 9 with less and 795 with the same amount.

## One-minute quote and one-minute fill

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 648 | 1316 → 1338 | 12 → 8 | 0 | +0.65267 → +0.66436 | +0.65267 → +0.66436 |
| Excluding VAL, 654 | 434 | 919 → 941 | 12 → 8 | 0 | +0.70852 → +0.72412 | +0.70852 → +0.72412 |
| Latest, 92 | 82 | 184 → 200 | 0 | 0 | +1.47976 → +1.56243 | +1.47976 → +1.56243 |
| Latest excluding VAL, 69 | 59 | 144 → 160 | 0 | 0 | +1.53682 → +1.64705 | +1.53682 → +1.64705 |
| Before split, 728 | 530 | 1078 → 1084 | 12 → 8 | 0 | +0.58112 → +0.58468 | +0.58112 → +0.58468 |
| Non-overlapping, 64 | 48 | 97 → 98 | 0 | 0 | +0.67030 → +0.67861 | +0.67030 → +0.67861 |
| Non-overlapping excluding VAL, 48 | 32 | 69 → 70 | 0 | 0 | +0.74640 → +0.75747 | +0.74640 → +0.75747 |
| Latest non-overlapping, 8 | 7 | 14 → 15 | 0 | 0 | +1.48198 → +1.54841 | +1.48198 → +1.54841 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 648 | 648 | 0 | 0 | 0 | 167 → 168 |
| Excluding VAL, 654 | 434 | 434 | 0 | 0 | 0 | 122 → 123 |
| Latest, 92 | 82 | 82 | 0 | 0 | 0 | 27 → 29 |
| Latest excluding VAL, 69 | 59 | 59 | 0 | 0 | 0 | 23 → 25 |

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 217 | 516 → 537 | 5 | 0 | +1.31460 → +1.35798 | +1.31460 → +1.35798 |
| KUSD, 218 | 204 | 382 | 7 → 3 | 0 | +0.78602 → +0.78779 | +0.78602 → +0.78779 |
| VAL, 218 | 214 | 397 | 0 | 0 | +0.48509 | +0.48509 |
| ETH, 218 | 13 | 21 → 22 | 0 | 0 | +0.02495 → +0.02657 | +0.02495 → +0.02657 |
| Latest DAI, 23 | 23 | 88 → 103 | 0 | 0 | +2.15046 → +2.46636 | +2.15046 → +2.46636 |
| Latest KUSD, 23 | 23 | 35 | 0 | 0 | +2.22353 → +2.22296 | +2.22353 → +2.22296 |
| Latest VAL, 23 | 23 | 40 | 0 | 0 | +1.30858 | +1.30858 |
| Latest ETH, 23 | 13 | 21 → 22 | 0 | 0 | +0.23647 → +0.25182 | +0.23647 → +0.25182 |

Of the 872 matched starts, 21 ended with more cash than v14, 2 with less and 849 with the same amount.

## Concentration in individual blocks

The largest payout came from block 27,942,373 at 13:26:06 UTC on October 7.
The share sums realized sale gains at that time across overlapping starts and
divides by net cash change. The last two columns simply subtract those gains
without assuming replacement sales.

| Latest sample | v14 share | v15 share | v14 cash without gains | v15 cash without gains |
| --- | ---: | ---: | ---: | ---: |
| One minute | 41.1% | 38.9% | +0.87212 | +0.95479 |
| One minute excluding VAL | 52.7% | 49.2% | +0.72663 | +0.83686 |
| Five minutes | 78.0% | 72.5% | +0.29188 | +0.39207 |
| Five minutes excluding VAL | 78.6% | 73.0% | +0.37614 | +0.50972 |

### Replaying without the payouts

Removing observations **before** deriving closes and seeking quotes allows different
signals and replacement sales. The first test removes all seven observations from
13:00 up to 14:00 UTC on October 7. The second also removes the October 11 fill
block 27,993,473 shared by the new ETH and DAI purchases. The final rows restrict
the comparison to recent starts whose entire 14-day window missed October 7 from
12:00 to 18:00 UTC. The underlying price history stays unchanged in that last test.

| Latest five-minute fills | With sale | Trips | Failures | Unsold | Mean cash |
| --- | ---: | ---: | ---: | ---: | ---: |
| Remove payout hour, 92 | 65 → 67 | 128 → 149 | 7 | 0 | +0.45793 → +0.55811 |
| Remove payout hour excluding VAL, 69 | 56 → 58 | 119 → 140 | 0 | 0 | +0.59753 → +0.73111 |
| Also remove shared buy, 92 | 62 | 118 → 125 | 7 | 0 | +0.42837 → +0.46831 |
| Also remove shared buy excluding VAL, 69 | 53 | 109 → 116 | 0 | 0 | +0.55812 → +0.61137 |
| Starts outside event, 36 | 26 | 47 → 51 | 5 | 0 | +0.30782 → +0.37764 |
| Starts outside event excluding VAL, 27 | 22 | 43 → 47 | 0 | 0 | +0.40261 → +0.49570 |

The [individual block tests](smart-pairs-v15-blocks.csv) remove each distinct
successful buy or sale fill block used by either version in the latest 92 starts.
Each test removes that block across all markets. Quotes without fills and unseen
prices during gaps fall outside this test.

- With five-minute fills, v15 led on cash and trips in all 33 removals, with or
  without VAL. Its smallest lead was seven trips and +0.03994 XOR per latest
  start (+0.05325 excluding VAL). Removing block 27,993,473 erased both
  newly active sessions and 14 of the 21 extra trips. Removing block
  28,000,173 increased failures by 12 versus v14, from seven to 19.
- With one-minute fills, v15 led on cash and trips in all 54 removals. The
  smallest lead was four trips and +0.02833 XOR (+0.03778 excluding VAL).
  Coverage held steady. Removing block 28,012,554 increased failures by one.
- Neither timing left a recent position unsold in these individual removals.

Removing only the largest payout block gave the following v15 mean cash changes.
At six minutes the average without VAL is just +0.01144 XOR across 654 starts.
That small margin is sensitive to costs and execution.

| Quote/fill | All 872 | Excluding VAL, 654 | Latest 92 | Latest excluding VAL, 69 |
| --- | ---: | ---: | ---: | ---: |
| 60/60 s | +0.61029 | +0.65202 | +1.04993 | +0.96371 |
| 60/300 s | +0.20117 | +0.23641 | +0.55811 | +0.73111 |
| 60/310 s | +0.10206 | +0.11876 | +0.55206 | +0.72304 |
| 60/360 s | +0.02150 | +0.01144 | +0.51966 | +0.68399 |

### Removing both events and VAL

This replay removes both the October 7 payout hour and block 27,993,473
before building any price history. All 654 starts are outside VAL, including
the 69 recent starts. Quotes take one minute. The final row combines a 25%
network fee increase with a rival trade before each fill.

| Fill | With sale | Trips | Failures | Unsold | Mean cash | Latest trips | Latest cash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 300 s | 268 → 291 | 371 → 402 | 108 → 82 | 34 → 20 | +0.14190 → +0.22377 | 109 → 116 | +0.55812 → +0.61137 |
| 310 s | 219 → 241 | 294 → 323 | 112 → 97 | 50 → 38 | +0.03921 → +0.10613 | 107 → 114 | +0.55005 → +0.60329 |
| 360 s | 149 → 152 | 215 → 225 | 107 → 101 | 59 → 47 | −0.04246 → −0.00119 | 106 → 113 | +0.51050 → +0.56425 |
| 300 s, higher fee and rival | 168 → 193 | 205 → 234 | 98 → 87 | 49 → 38 | −0.01210 → +0.05683 | 54 → 62 | +0.08932 → +0.11123 |

At six minutes, losing access to both events turns the small positive
average across the full non-VAL sample into a loss. With higher costs and
competition, five recent positions remain open and 17 orders fail under
both policies. Recent mean cash remains positive in these simulations.

## Choosing a different market

At the opening quote, 213 ETH starts and eight VAL starts had too little XOR
for even a 1 XOR purchase under the 12% pool-share cap. The other two markets
always had enough depth at that moment. A shallow pool can later gain liquidity.
The new warning lets the user discard the unsigned draft and select another
eligible pair for a fresh review. It never switches a running bot.

This hypothetical comparison uses the same start time and budget. Whenever the
original opening reserve fails `fitsPairMinimum`, it assumes the user chooses the
indicated alternative, receives the same quote as that market's same-time start
and approves it. It counts one outcome per original choice. Some rows therefore
repeat identical market and date combinations and put more weight on DAI or KUSD.
The DAI scenario yields 848 choices with a sale using the same underlying market
observations. Under slow fills, either substitution also
increases failures and unsold positions.

| Fill and review choice | With sale | Trips | Failures | Unsold | Mean cash | Latest with sale | Latest cash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 60 s, original | 648 | 1338 | 8 | 0 | +0.66436 | 82 | +1.56243 |
| 60 s, DAI | 848 | 1862 | 13 | 0 | +1.00536 | 92 | +2.09955 |
| 60 s, KUSD | 835 | 1702 | 12 | 0 | +0.85989 | 92 | +2.05452 |
| 300 s, original | 433 | 605 | 100 | 50 | +0.29276 | 67 | +1.42619 |
| 300 s, DAI | 582 | 857 | 145 | 71 | +0.42666 | 78 | +2.16775 |
| 300 s, KUSD | 546 | 721 | 146 | 54 | +0.39431 | 78 | +1.91910 |

## Execution and start time

The 310-second case adds ten seconds to the five-minute wait and also enforces
time to sign ordinary timed purchases. The strict-hour case requires signing
before the hour changes even for monitored sales. Its mean cash gain is only
+0.00300 XOR across all starts, with a loss of 0.00500 XOR excluding VAL.
When both waits reach five minutes, v15 adds three round trips at unchanged
coverage, failures and unsold positions. The rival trades 0.25%
of the pool's XOR before each fill. The higher fee is 0.12502625 XOR per order.
The instant minimum test uses hourly closes alone, without intrahour signals.

| Scenario | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 60/310 s v14 | 328 | 446 | 130 | 81 | +0.13710 | +0.16548 | +1.31995 | +1.74689 |
| 60/310 s v15 | 352 | 489 | 115 | 69 | +0.19364 | +0.24088 | +1.42013 | +1.88047 |
| 60/360 s v14 | 241 | 344 | 134 | 87 | +0.07575 | +0.08377 | +1.28689 | +1.70696 |
| 60/360 s v15 | 246 | 368 | 128 | 75 | +0.11306 | +0.13351 | +1.38745 | +1.84104 |
| 300/300 s v14 | 200 | 243 | 91 | 4 | +0.24739 | +0.29899 | +1.56080 | +1.82997 |
| 300/300 s v15 | 200 | 246 | 91 | 4 | +0.24920 | +0.30141 | +1.57799 | +1.85289 |
| 60/300 s strict hour v14 | 347 | 466 | 129 | 133 | −0.02927 | −0.04803 | +1.32600 | +1.75496 |
| 60/300 s strict hour v15 | 358 | 496 | 115 | 123 | +0.00300 | −0.00500 | +1.42619 | +1.88854 |
| 60/60 s rival v14 | 643 | 1254 | 55 | 4 | +0.56320 | +0.60339 | +1.30499 | +1.32171 |
| 60/60 s rival v15 | 643 | 1287 | 28 | 3 | +0.58152 | +0.62780 | +1.45278 | +1.51877 |
| 60/300 s rival v14 | 387 | 519 | 188 | 66 | +0.17881 | +0.21750 | +1.23455 | +1.63625 |
| 60/300 s rival v15 | 413 | 575 | 139 | 51 | +0.25214 | +0.31528 | +1.35557 | +1.79760 |
| 60/60 s higher fee v14 | 512 | 911 | 20 | 35 | +0.46165 | +0.53560 | +1.43388 | +1.50070 |
| 60/60 s higher fee v15 | 508 | 923 | 12 | 39 | +0.44940 | +0.51927 | +1.50625 | +1.59720 |
| 60/300 s higher fee v14 | 284 | 358 | 99 | 70 | +0.16704 | +0.19826 | +1.45759 | +1.93821 |
| 60/300 s higher fee v15 | 311 | 403 | 88 | 59 | +0.22689 | +0.27805 | +1.54204 | +2.05082 |
| 60/300 s higher fee and rival v14 | 278 | 331 | 125 | 74 | +0.12524 | +0.14279 | +1.16939 | +1.55748 |
| 60/300 s higher fee and rival v15 | 305 | 364 | 114 | 63 | +0.17815 | +0.21334 | +1.19726 | +1.59465 |
| Instant minimum at close v14 | 603 | 1199 | 0 | 75 | +0.21678 | +0.17295 | +0.53957 | +0.40073 |
| Instant minimum at close v15 | 603 | 1202 | 0 | 77 | +0.21233 | +0.16701 | +0.53947 | +0.40061 |

Moving starts and the latest split twelve hours later leaves the sessions overlapping the same prices.

| Quote/fill | With sale | Trips | Unsold | Failures | Mean cash | Latest with sale | Latest trips | Latest cash | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 60/300 s v14 | 408 | 562 | 70 | 128 | +0.19808 | 67 | 130 | +1.31851 | +1.74239 |
| 60/300 s v15 | 432 | 606 | 54 | 102 | +0.27129 | 69 | 150 | +1.41661 | +1.87320 |
| 60/60 s v14 | 640 | 1304 | 8 | 13 | +0.61235 | 82 | 182 | +1.30915 | +1.30676 |
| 60/60 s v15 | 640 | 1323 | 8 | 9 | +0.62262 | 82 | 198 | +1.39118 | +1.41613 |

## Reproduction

The [512 comparison rows](smart-pairs-v15.csv) use the original nine files in the
[development manifest](smart-pairs/development.json) with 16,390 distinct blocks.
The CSV uses XOR. Commands return base units. Compare the `pair-v14` and
`pair-v15` rows. Only the development data was used.

```sh
yarn tsx scripts/bots/pairs-compare.ts --signing-study
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill-plus-signing
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --strict-hour
yarn tsx scripts/bots/pairs-compare.ts --signing-study --six-minute-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --five-minutes
yarn tsx scripts/bots/pairs-compare.ts --signing-study --higher-fees
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --higher-fees
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-height=27942373
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-hour-of=27942373
yarn tsx scripts/bots/pairs-capacity.ts --intrahour
yarn tsx scripts/bots/pairs-capacity.ts --intrahour --slow-fill
```

The first eight calls correspond to `complete`, `fill`, `sign`, `strict`, `long`,
`slow`, `fees` and `fillFees`. The main waits retain all three scenarios, the
higher fee cases keep recorded and rival, and the other timing tests use recorded
fills. For the block tests, substitute each listed height at its matching delay
and compare `later` and `later-withoutVAL`. For the joint stress test filter height
27,993,473 from the hour-omitted rows before calling `buildSeries`. To shift starts,
use `preparePairReplay` from index 180 every 24 hours while 336 hours remain,
with the latest subset starting at index 4860.
