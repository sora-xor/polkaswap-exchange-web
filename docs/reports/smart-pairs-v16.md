# Smart v16 on the original 872 sessions

With a one-minute quote and five-minute fill, **454 sessions completed a sale**, up from 433.
Smart completed 637 round trips, up from 605. Mean spendable cash after fees increased from
+0.29276 to +0.30585 XOR per start. The 32 extra trips came from five purchase blocks.
Failed orders stayed at 100 and unsold positions stayed at 50.

**The latest 92 starts still depend heavily on VAL and one large payout.** All 11 additional
starts with a sale were VAL purchases on the same block. Outside VAL, 58 of 69 recent starts
completed a sale in both versions. Three extra DAI trips increased mean cash in that group
by 0.00974 XOR. One sale block still provided 70.4% of recent net cash, down from 72.5%.
The eight non-overlapping recent starts showed no change.

The [new entry checks](../bots-smart-pairs.md#smart-v16) use the selected pool and the session's
own history. The optional minimum-order price impact comparison is separate. No replay
changes the chosen market. These results cover standard Smart with simulated delays.
Existing approvals and the separate slow-fill preset are unchanged.

## Reading the results

Tables compare **v15 → v16**. A single value means both versions matched. Mean cash is
the change in spendable XOR per start after pool and network fees, including idle starts
and giving no cash credit for unsold tokens. A session with a sale can later open another
position. Fully exited sessions have at least one sale and no position at expiry.

The [nine development files](smart-pairs/development.json) contain 16,390 distinct blocks.
Each market has 218 daily starts of 14 days each with 10 XOR including 2 XOR reserved for
fees. The 3% margin, 1 to 8 XOR order range, 12% pool share, 14% sale impact limit,
opening token allowance, 0.5% slippage, 0.6% pool fee and 0.100021 XOR network fee per
submission, including failures, are unchanged. Failed buys reduce session cash separately.
A delayed quote uses the first eligible recorded fill, with a ten-minute limit.
Monitored orders need ten seconds to sign inside the stated wait.

Adjacent starts share 13 days of prices. Each start uses the recorded pool independently.
The latest 92 start on or after September 19, 2026 at 01:00 UTC. Another 728 finish by
that time and 52 span the boundary. These observations informed the strategy and the
sensitivity checks. They do not establish future profitability.

## Five-minute fills

| Starts | With sale | Trips | Failed orders | Unsold | Cash losses | Mean cash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 433 → 454 | 605 → 637 | 100 | 50 | 110 → 96 | +0.29276 → +0.30585 |
| Excluding VAL, 654 | 296 → 306 | 426 → 447 | 82 | 20 | 70 → 62 | +0.35852 → +0.37109 |
| Latest 92 | 67 → 78 | 149 → 163 | 7 | 0 | 7 → 1 | +1.42619 → +1.46815 |
| Latest excluding VAL, 69 | 58 | 140 → 143 | 0 | 0 | 0 | +1.88854 → +1.89828 |
| Before split, 728 | 341 → 351 | 429 → 445 | 91 | 50 | 103 → 95 | +0.16375 → +0.17211 |
| Non-overlapping, 64 | 33 → 35 | 46 → 48 | 10 | 1 | 8 → 6 | +0.42300 → +0.43016 |
| Non-overlapping excluding VAL, 48 | 21 → 22 | 32 → 33 | 7 | 1 | 6 → 5 | +0.44705 → +0.45055 |
| Latest non-overlapping, 8 | 6 | 11 | 1 | 0 | 1 | +2.19546 |

Across all 872 starts, fully exited sessions rose from 410 to 431. Those finishing ahead
and fully exited rose from 396 to 415. Of 872 matched starts, 32 ended with more cash
and 840 with the same cash. The ten new DAI starts included two that still lost cash
after paying for failed orders. All 78 recent sessions with a sale finished ahead.

| Market | With sale | Trips | Failed orders | Unsold | Mean cash |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 160 → 170 | 274 → 295 | 42 | 18 | +0.60310 → +0.64081 |
| KUSD | 124 | 133 | 40 | 2 | +0.44847 |
| VAL | 137 → 148 | 179 → 190 | 18 | 30 | +0.09548 → +0.11011 |
| ETH | 12 | 19 | 0 | 0 | +0.02400 |
| Latest DAI | 23 | 89 → 92 | 0 | 0 | +3.25287 → +3.28210 |
| Latest KUSD | 23 | 32 | 0 | 0 | +2.18531 |
| Latest VAL | 9 → 20 | 9 → 20 | 7 | 0 | +0.03912 → +0.17777 |
| Latest ETH | 12 | 19 | 0 | 0 | +0.22744 |

The [hindsight search](smart-pairs-v14.md#how-much-coverage-was-possible) found up to
635 feasible five-minute starts with the fixed markets and these order constraints,
including 425 outside VAL. Smart still missed 181 of those starts. Among the latest
92, the corresponding gaps were three VAL starts and one ETH start.

## One-minute fills

| Starts | With sale | Trips | Failed orders | Unsold | Mean cash |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 648 → 652 | 1,338 → 1,362 | 8 | 0 | +0.66436 → +0.67310 |
| Excluding VAL, 654 | 434 | 941 → 956 | 8 | 0 | +0.72412 → +0.73335 |
| Latest 92 | 82 | 200 → 208 | 0 | 0 | +1.56243 → +1.58325 |
| Latest excluding VAL, 69 | 59 | 160 → 163 | 0 | 0 | +1.64705 → +1.65679 |
| Non-overlapping, 64 | 48 | 98 → 99 | 0 | 0 | +0.67861 → +0.68559 |
| Latest non-overlapping, 8 | 7 | 15 | 0 | 0 | +1.54841 |

All four newly active starts were VAL. Three bought on block 27,788,802 and one
on 27,078,506. The 652 active starts match the one-minute hindsight count for this
archive. DAI reached 217, KUSD 204, VAL 218 and ETH 13. The remaining 220 starts
include 205 ETH, 14 KUSD and one DAI. An optional review of another market cannot
be counted as a completed trade in one of these starts.

## What happens without individual blocks

The largest payout was block 27,942,373 on October 7 at 13:26:06 UTC. Its realized
round-trip gains totaled 95.1388 XOR across overlapping recent five-minute starts in
both versions. The share below divides that total by recent net cash. The last column
subtracts the gains without assuming any replacement trade.

| Latest starts | Largest block share | Mean cash excluding its gains |
| --- | ---: | ---: |
| Five minutes | 72.5% → 70.4% | +0.39207 → +0.43404 |
| Five minutes excluding VAL | 73.0% → 72.6% | +0.50972 → +0.51946 |
| One minute | 38.9% → 38.4% | +0.95479 → +0.97561 |
| One minute excluding VAL | 49.2% → 48.9% | +0.83686 → +0.84660 |

The next tests remove observations across all markets **before** deriving prices and
executing orders. This allows replacement buys and sales. Removing the peak block
alone and removing all seven observations in its UTC hour gave the same recent
five-minute totals. The shared buy on October 11 was block 27,993,473.

| Five-minute fills | With sale | Trips | Mean cash |
| --- | ---: | ---: | ---: |
| Latest without payout hour | 67 → 78 | 149 → 163 | +0.55811 → +0.60008 |
| Latest without payout hour or VAL | 58 | 140 → 143 | +0.73111 → +0.74085 |
| Latest without payout hour and shared buy | 62 → 73 | 125 → 139 | +0.46831 → +0.51027 |
| Same, excluding VAL | 53 | 116 → 119 | +0.61137 → +0.62111 |
| All without both buys that added coverage | 433 | 605 → 616 | +0.29276 → +0.30026 |
| Same, excluding VAL | 296 | 426 → 437 | +0.35852 → +0.36852 |

The two buys behind all 21 extra active sessions were DAI at 26,061,804 (ten starts)
and VAL at 27,842,973 (eleven). The remaining eleven extra trips were DAI purchases
at 27,591,608 (eight), 27,799,273 (one) and 27,875,173 (two). The latter two blocks
account for the entire recent gain outside VAL.

The [individual omissions](smart-pairs-v16-blocks.csv) cover every distinct successful
purchase or sale block used by either version in the latest 92, one block at a time.

- At five minutes, v16 led on trips and cash in all 36 omissions. The smallest leads
  were three trips and +0.00731 XOR per recent start, or one trip and +0.00449 excluding
  VAL. Removing 27,842,973 erased the entire recent coverage increase.
- At one minute, v16 led on trips and cash in all 58 omissions. The smallest leads
  were six trips and +0.01688 XOR, or one trip and +0.00449 excluding VAL.
- Failure and unsold counts matched v15 in each paired omission. An earlier candidate
  performed worse when 27,869,273 was removed. This informed the 24-hour mean check
  on first purchases near quiet lows. These are development checks on known data.

## Additional risks

| Scenario across 872 starts | With sale | Trips | Failed orders | Unsold | Mean cash | Latest mean cash excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 310 s fill including signing | 352 → 375 | 489 → 523 | 115 | 69 | +0.19364 → +0.20744 | +1.88047 → +1.89918 |
| 360 s fill | 246 → 267 | 368 → 394 | 128 | 75 | +0.11306 → +0.11964 | +1.84104 → +1.85366 |
| 300 s quote and fill | 200 → 212 | 246 → 265 | 91 | 4 | +0.24920 → +0.25767 | +1.85289 → +1.86060 |
| 300 s fill, strict hour | 358 → 379 | 496 → 528 | 115 | 123 | +0.00300 → +0.01144 | +1.88854 → +1.89828 |
| 300 s fill, competing order | 413 → 434 | 575 → 607 | 139 | 51 | +0.25214 → +0.26389 | +1.79760 → +1.80563 |
| 300 s fill, fee up 25% | 311 → 328 | 403 → 427 | 88 | 59 | +0.22689 → +0.24033 | +2.05082 → +2.05453 |
| 300 s fill, both stresses | 305 → 322 | 364 → 388 | 114 | 63 | +0.17815 → +0.19039 | +1.59465 → +1.59766 |
| 300 s fill, starts 12 hours later | 432 → 453 | 606 → 637 | 102 | 54 | +0.27129 → +0.28417 | +1.87320 → +1.88032 |

Unless stated otherwise the quote wait is 60 seconds. The competing order takes
0.25% of the pool's XOR before every fill. The strict hour test requires signing
before the next hour even for monitored sales. At six minutes, removing both
the largest payout hour and the shared October 11 purchase leaves a very small
mean cash change outside VAL over all 654 starts, from −0.00119 to +0.00270 XOR.
The instant minimum-output simulation at the hourly close adds one start but
reduces mean cash from +0.21233 to +0.21215 XOR. It misses intrahour trades.

## Reproduction

The [comparison CSV](smart-pairs-v16.csv) contains 608 rows in XOR. Commands emit
base units. Use Node 26, the original development manifest and the rows for
`pair-v15` and `pair-v16`. No supplemental files, live orders or production release
were used.

```sh
yarn tsx scripts/bots/pairs-compare.ts --signing-study
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill-plus-signing
yarn tsx scripts/bots/pairs-compare.ts --signing-study --six-minute-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --five-minutes
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --strict-hour
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --higher-fees
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-height=27942373
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-hour-of=27942373
yarn tsx scripts/bots/pairs-capacity.ts --intrahour
yarn tsx scripts/bots/pairs-capacity.ts --intrahour --slow-fill
```

Use the recorded, rival and minimum scenarios as labelled. Substitute each height
in the block CSV and use its fill delay for the individual omissions. For joint
omissions, remove the named blocks from the observations before calling
`buildSeries`. Use `preparePairReplay` from index 168 every 24 hours while 336 hours
remain, with the latest group beginning at 4848. Shift both indices by 12 for
the later starts. Non-overlapping samples step by 336 hours and restart at the
split for the recent subset. The extra early and recent non-overlapping subsets
without VAL filter the corresponding starts before calling `pairResults`.
