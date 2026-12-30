# Smart v14 on the original nine development files

**The largest change was in the latest 92 starts with five-minute fills.** Standard Smart
completed a sale in 65 sessions, up from 62. It made 128 round trips, up from 91.
DAI added 27 trips and ETH added ten. Outside VAL, mean spendable XOR per start
rose from +1.54910 to +1.75496. All three newly active ETH sessions shared one purchase block.

With one-minute fills, 648 of the 872 starts completed a trade, up from 647. The new
start was KUSD. All 22 extra trips were outside VAL. The latest 92 still had 82 starts
with a sale. The 21 extra trips there came from two DAI purchases shared across
overlapping starts.

These results compare [standard Smart v13 and v14](../bots-smart-pairs.md#smart-v14)
under the same conditions. The development data informed the rules. Replaying the same
data with different assumptions cannot establish future profitability. The separate
slow-fill strategy and previously approved sessions retain their rules.

## How much coverage was possible?

An offline search gave each start hindsight over every recorded quote at least one
minute into each hour. It ignored the entry signals, projected recovery, polling
schedule, signing deadline and failed attempts. It allowed a first order until
24 hours before expiry, required a later decision hour for the sale, and used
the first recorded fill after the selected wait, within ten minutes of the quote.
It retained 48 consecutive closes, 1 to 8 XOR orders in 0.01 steps, 12% maximum
pool share, the opening token allowance, 14% maximum sale impact, costs and 3% margin.
The upper bound applies only to this archive, the selected single market, order
grid and execution assumptions. It cannot identify a profitable trade in advance.

| Starts | One-minute v14 | Hindsight | Five-minute v14 | Hindsight |
| --- | ---: | ---: | ---: | ---: |
| All, 872 | 648 | 652 | 408 | 635 |
| Excluding VAL, 654 | 434 | 434 | 271 | 425 |
| Latest, 92 | 82 | 82 | 65 | 82 |
| Latest excluding VAL, 69 | 59 | 59 | 56 | 59 |
| DAI, 218 | 217 | 217 | 140 | 213 |
| KUSD, 218 | 204 | 204 | 121 | 199 |
| VAL, 218 | 214 | 218 | 137 | 210 |
| ETH, 218 | 13 | 13 | 10 | 13 |

In the one-minute test there were 220 inactive starts outside VAL. Of these, 205 were
ETH, 14 KUSD and one DAI. In many ETH sessions even a 1 XOR order was too large for
12% of the pool. All four additional starts available under the optimistic assumptions
were VAL. With slow fills, 154 more non-VAL starts were theoretically possible, including
three ETH starts among the latest 92. Smart still misses opportunities there.

## What the numbers mean

Values show **v13 → v14**. A single number means the results match. Each independent
14-day session starts with 10 XOR, including a 2 XOR fee reserve. The replay charges
0.100021 XOR for every submitted swap, including failures, plus a 0.6% pool fee on the
XOR side. Each swap has a 0.5% slippage limit. The signed sale minimum after its fee
must cover 103% of the principal, purchase fee and failed sale fees. Failed buys reduce
cash separately.

- **With sale** counts starts with one or more whole-position sales. **Trips** counts
  those sales. Fully exited sessions finish without tokens and closed ahead sessions
  also gain spendable XOR. Distinct sale hours count each market and decision hour once.
- **Mean cash** measures spendable XOR change after costs over every start, including
  idle ones. Unsold tokens receive zero cash credit. Mean marked adds a hypothetical
  minimum sale at expiry less one fee, floored at zero. That sale may be impossible.
- Adjacent daily starts share 13 of 14 days. Of the 872 starts, 728 finish by September
  19, 2026 at 01:00 UTC, 52 straddle that boundary and the latest 92 start then or later.
  Non-overlapping rows take one start per market every 14 days, restarting at the split
  for the latest subset.
- Orders use the first eligible recorded quote and fill after the minimum waits. A
  missing observation within the time limit can skip a trade. The replay cannot replace
  a chosen quote after seeing its fill. It assumes each account faces the observed pool
  independently, with no persistent price impact from its own earlier trades.

## One-minute quote and five-minute fill

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 404 → 408 | 522 → 560 | 126 | 64 | +0.20854 → +0.22500 | +0.34815 → +0.36461 |
| Excluding VAL, 654 | 267 → 271 | 343 → 381 | 108 | 34 | +0.24622 → +0.26817 | +0.35982 → +0.38177 |
| Latest, 92 | 62 → 65 | 91 → 128 | 7 | 0 | +1.17160 → +1.32600 | +1.17160 → +1.32600 |
| Latest excluding VAL, 69 | 53 → 56 | 82 → 119 | 0 | 0 | +1.54910 → +1.75496 | +1.54910 → +1.75496 |
| Before split, 728 | 318 | 405 | 117 | 64 | +0.09525 | +0.26248 |
| Non-overlapping, 64 | 30 → 31 | 40 → 43 | 11 | 2 | +0.34134 → +0.35840 | +0.41140 → +0.42846 |
| Non-overlapping excluding VAL, 48 | 18 → 19 | 26 → 29 | 8 | 2 | +0.33817 → +0.36091 | +0.43158 → +0.45433 |
| Latest non-overlapping, 8 | 5 → 6 | 7 → 10 | 1 | 0 | +1.99533 → +2.13180 | +1.99533 → +2.13180 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 391 → 395 | 377 → 381 | 133 | −3.71002 | −2.24125 | 68 → 71 |
| Excluding VAL, 654 | 266 → 270 | 255 → 259 | 93 | −3.71002 | −2.24125 | 47 → 50 |
| Latest, 92 | 62 → 65 | 62 → 65 | 7 | −0.10002 | −0.10002 | 12 → 15 |
| Latest excluding VAL, 69 | 53 → 56 | 53 → 56 | 0 | 0 | 0 | 11 → 14 |

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 140 | 210 → 237 | 50 | 20 | +0.39985 → +0.45253 | +0.63090 → +0.68359 |
| KUSD, 218 | 120 → 121 | 126 → 127 | 58 | 14 | +0.32980 → +0.33047 | +0.43953 → +0.44021 |
| VAL, 218 | 137 | 179 | 18 | 30 | +0.09548 | +0.31314 |
| ETH, 218 | 7 → 10 | 7 → 17 | 0 | 0 | +0.00903 → +0.02150 | +0.00903 → +0.02150 |
| Latest DAI, 23 | 23 | 46 → 73 | 0 | 0 | +2.42787 → +2.92722 | +2.42787 → +2.92722 |
| Latest KUSD, 23 | 23 | 29 | 0 | 0 | +2.13388 | +2.13388 |
| Latest VAL, 23 | 9 | 9 | 7 | 0 | +0.03912 | +0.03912 |
| Latest ETH, 23 | 7 → 10 | 7 → 17 | 0 | 0 | +0.08554 → +0.20379 | +0.08554 → +0.20379 |

Across the 872 matched starts, 27 finished with more cash than v13, 0 with less and
845 with the same balance.

## One-minute quote and one-minute fill

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 647 → 648 | 1294 → 1316 | 12 | 0 | +0.64254 → +0.65267 | +0.64254 → +0.65267 |
| Excluding VAL, 654 | 433 → 434 | 897 → 919 | 12 | 0 | +0.69503 → +0.70852 | +0.69503 → +0.70852 |
| Latest, 92 | 82 | 163 → 184 | 0 | 0 | +1.38609 → +1.47976 | +1.38609 → +1.47976 |
| Latest excluding VAL, 69 | 59 | 123 → 144 | 0 | 0 | +1.41193 → +1.53682 | +1.41193 → +1.53682 |
| Before split, 728 | 530 | 1078 | 12 | 0 | +0.58112 | +0.58112 |
| Non-overlapping, 64 | 48 | 95 → 97 | 0 | 0 | +0.65752 → +0.67030 | +0.65752 → +0.67030 |
| Non-overlapping excluding VAL, 48 | 32 | 67 → 69 | 0 | 0 | +0.72936 → +0.74640 | +0.72936 → +0.74640 |
| Latest non-overlapping, 8 | 7 | 12 → 14 | 0 | 0 | +1.37974 → +1.48198 | +1.37974 → +1.48198 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 647 → 648 | 647 → 648 | 0 | 0 | 0 | 166 → 167 |
| Excluding VAL, 654 | 433 → 434 | 433 → 434 | 0 | 0 | 0 | 121 → 122 |
| Latest, 92 | 82 | 82 | 0 | 0 | 0 | 26 → 27 |
| Latest excluding VAL, 69 | 59 | 59 | 0 | 0 | 0 | 22 → 23 |

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 217 | 495 → 516 | 5 | 0 | +1.27439 → +1.31460 | +1.27439 → +1.31460 |
| KUSD, 218 | 203 → 204 | 381 → 382 | 7 | 0 | +0.78534 → +0.78602 | +0.78534 → +0.78602 |
| VAL, 218 | 214 | 397 | 0 | 0 | +0.48509 | +0.48509 |
| ETH, 218 | 13 | 21 | 0 | 0 | +0.02535 → +0.02495 | +0.02535 → +0.02495 |
| Latest DAI, 23 | 23 | 67 → 88 | 0 | 0 | +1.77193 → +2.15046 | +1.77193 → +2.15046 |
| Latest KUSD, 23 | 23 | 35 | 0 | 0 | +2.22353 | +2.22353 |
| Latest VAL, 23 | 23 | 40 | 0 | 0 | +1.30858 | +1.30858 |
| Latest ETH, 23 | 13 | 21 | 0 | 0 | +0.24032 → +0.23647 | +0.24032 → +0.23647 |

Across the 872 matched starts, 28 finished with more cash than v13, 1 with less and
843 with the same balance.

## Dependence on individual blocks

The 37 extra round trips with five-minute fills in the latest 92 came from four
distinct purchase blocks. The table counts how many overlapping sessions took
each purchase. A gain in coverage means the session had no completed sale in v13.

| Market | Purchase block | Extra trips | Newly active sessions |
| --- | ---: | ---: | ---: |
| ETH | 27,993,473 | 10 | 3 |
| DAI | 27,999,473 | 11 | 0 |
| DAI | 28,012,554 | 10 | 0 |
| DAI | 28,072,922 | 6 | 0 |

With one-minute fills, the first two DAI blocks contributed the same 21 extra
trips. One ETH session bought earlier and earned less. The number of ETH sales
stayed the same.

The [block comparison](smart-pairs-v14-blocks.csv) removes each distinct successful
purchase or sale fill block used by either version in the latest 92, one at a time,
across all markets. It recomputes affected closes and replays affected sessions.
These tests cover fill blocks. Quotes without fills, multiple simultaneous omissions
and unseen prices during gaps are outside this check.

- With 1-minute fills, v14 led on trips and cash in all 51 removals, with or
  without VAL. Its smallest lead was 10 trips and +0.04291 XOR per latest start
  (+0.05722 excluding VAL).
- With 5-minute fills, v14 led on trips and cash in all 32 removals, with or
  without VAL. Its smallest lead was 26 trips and +0.10364 XOR per latest start
  (+0.13819 excluding VAL).

Removing the ETH purchase at 27,993,473 eliminated the three-session slow-fill coverage
gain in the latest 92. Two slow-fill removals increased failures by ten relative to v13,
as did one standard removal. None of these latest omission runs ended with unsold tokens.

The largest payout came from block 27,942,373 on October 7 at 13:26:06 UTC. The next
table sums successful sale gains at that timestamp over overlapping starts and divides
by the total net cash change. The last column subtracts all those gains without assuming
replacement sales.

| Latest sample | v13 share | v14 share | v14 mean without those gains |
| --- | ---: | ---: | ---: |
| Standard | 43.8% | 41.1% | +0.87212 |
| Standard excluding VAL | 57.4% | 52.7% | +0.72663 |
| Slow | 88.3% | 78.0% | +0.29188 |
| Slow excluding VAL | 89.0% | 78.6% | +0.37614 |

Removing that block **before** replay allows different signals and replacement fills.
The following values are mean v14 cash changes in XOR after that removal.

| Quote/fill | All 872 | Excluding VAL, 654 | Latest 92 | Latest excluding VAL, 69 |
| --- | ---: | ---: | ---: | ---: |
| 60/60 s | +0.59859 | +0.63643 | +0.96726 | +0.85348 |
| 60/300 s | +0.13341 | +0.14605 | +0.45793 | +0.59753 |
| 60/310 s | +0.04551 | +0.04337 | +0.45188 | +0.58946 |
| 60/360 s | −0.01581 | −0.03830 | +0.41910 | +0.54991 |

The six-minute fill result across the full history still turns negative without this
block. To check a longer interval, 36 of the latest starts missed October 7 from 12:00
to 18:00 UTC entirely. Those sessions produced the following results.

| Quote/fill | Starts | Trips v13 | Trips v14 | Cash v13 | Cash v14 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 60/60 s | 36 | 52 | 60 | +0.31178 | +0.39894 |
| 60/60 s | 27 excluding VAL | 41 | 49 | +0.33055 | +0.44676 |
| 60/300 s | 36 | 31 | 47 | +0.13873 | +0.30782 |
| 60/300 s | 27 excluding VAL | 27 | 43 | +0.17716 | +0.40261 |

## Execution and start-time sensitivity

Ten seconds for monitored quotes must fit inside the signing deadline and the stated
fill wait. The 310-second case adds ten seconds to a five-minute wait and also enforces
time to sign ordinary timed purchases. The strict-hour case requires signing before
the hour changes even for monitored sales. It still loses cash on average. At six
minutes the penultimate-day KUSD purchase leaves one more position unsold.

| Scenario | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 60/310 s v13 | 324 | 408 | 130 | 81 | +0.12069 | +0.14360 | +1.16599 | +1.54161 |
| 60/310 s v14 | 328 | 446 | 130 | 81 | +0.13710 | +0.16548 | +1.31995 | +1.74689 |
| 60/360 s v13 | 237 | 307 | 134 | 86 | +0.06240 | +0.06597 | +1.13293 | +1.50169 |
| 60/360 s v14 | 241 | 344 | 134 | 87 | +0.07575 | +0.08377 | +1.28689 | +1.70696 |
| 300/300 s v13 | 200 | 227 | 91 | 4 | +0.24073 | +0.29012 | +1.49322 | +1.73987 |
| 300/300 s v14 | 200 | 243 | 91 | 4 | +0.24739 | +0.29899 | +1.56080 | +1.82997 |
| 60/300 s strict hour v13 | 343 | 428 | 129 | 133 | −0.04573 | −0.06998 | +1.17160 | +1.54910 |
| 60/300 s strict hour v14 | 347 | 466 | 129 | 133 | −0.02927 | −0.04803 | +1.32600 | +1.75496 |
| 60/60 s rival v13 | 642 | 1242 | 55 | 4 | +0.55774 | +0.59611 | +1.25509 | +1.25518 |
| 60/60 s rival v14 | 643 | 1254 | 55 | 4 | +0.56320 | +0.60339 | +1.30499 | +1.32171 |
| 60/300 s rival v13 | 383 | 491 | 188 | 66 | +0.16731 | +0.20218 | +1.12742 | +1.49340 |
| 60/300 s rival v14 | 387 | 519 | 188 | 66 | +0.17881 | +0.21750 | +1.23455 | +1.63625 |
| 60/60 s higher fee v13 | 512 | 886 | 33 | 39 | +0.43383 | +0.49851 | +1.17063 | +1.14970 |
| 60/60 s higher fee v14 | 512 | 911 | 20 | 35 | +0.46165 | +0.53560 | +1.43388 | +1.50070 |
| 60/300 s higher fee v13 | 272 | 319 | 110 | 72 | +0.14339 | +0.16671 | +1.23336 | +1.63925 |
| 60/300 s higher fee v14 | 284 | 358 | 99 | 70 | +0.16704 | +0.19826 | +1.45759 | +1.93821 |
| 60/300 s higher fee and rival v13 | 266 | 311 | 125 | 74 | +0.11903 | +0.13450 | +1.11072 | +1.47926 |
| 60/300 s higher fee and rival v14 | 278 | 331 | 125 | 74 | +0.12524 | +0.14279 | +1.16939 | +1.55748 |
| Instant minimum at close v13 | 602 | 1197 | 0 | 75 | +0.21662 | +0.17273 | +0.54096 | +0.40259 |
| Instant minimum at close v14 | 603 | 1199 | 0 | 75 | +0.21678 | +0.17295 | +0.53957 | +0.40073 |

The rival trades 0.25% of the XOR reserve ahead of each fill. The higher fee is
0.12502625 XOR per submission. The instant minimum case uses only hourly closes,
without intrahour signals. Live signing, competing liquidity and execution can
differ from any of these assumptions.

As a separate sensitivity check, moving each start and the split twelve hours later
keeps 872 sessions and 92 latest starts. Their prices overlap the original runs.

| Quote/fill | With sale | Trips | Unsold | Failures | Mean cash | Latest with sale | Latest trips | Latest cash | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 60/300 s v13 | 403 | 523 | 70 | 128 | +0.18121 | 63 | 92 | +1.16026 | +1.53139 |
| 60/300 s v14 | 408 | 562 | 70 | 128 | +0.19808 | 67 | 130 | +1.31851 | +1.74239 |
| 60/60 s v13 | 639 | 1281 | 8 | 13 | +0.60185 | 82 | 160 | +1.21209 | +1.17735 |
| 60/60 s v14 | 640 | 1304 | 8 | 13 | +0.61235 | 82 | 182 | +1.30915 | +1.30676 |

## Reproduction

The [512 comparison rows](smart-pairs-v14.csv) use only the nine files in the
[development manifest](smart-pairs/development.json), with 16,390 distinct blocks.
No supplementary or sealed data was used. Amounts in the CSV are XOR. Commands
return base units. Compare the `pair-v13` and `pair-v14` rows.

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
yarn tsx scripts/bots/pairs-capacity.ts --intrahour
yarn tsx scripts/bots/pairs-capacity.ts --intrahour --slow-fill
```

The first eight commands correspond to `complete`, `fill`, `sign`, `strict`, `long`,
`slow`, `fees` and `fillFees`. The timing sensitivities retain the recorded scenario,
the higher fees retain recorded and rival, and the main waits retain all three.
For each removal use the matching delay and a single `--omit-height` from the block
CSV. Compare `later` and `later-withoutVAL`. To repeat the start-time sensitivity
use `preparePairReplay` with the same rule at indices 180, 204 and so on every
24 hours while a full 336 hours remain. Select starts from index 4860 for the latest.
