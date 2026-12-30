# Smart v13 on the original development history

With one minute for a quote and one minute to fill, **647 of 872 sessions** completed
at least one trade, up from 629. All 18 new sessions were VAL. Outside VAL, v13 added
ten round trips and mean spendable XOR rose by 0.00298 per start. In the latest 92
sessions, coverage stayed at 82. DAI added 11 trips and ETH added two, from two new
purchase observations shared across overlapping starts.

With **one minute for a quote and five minutes to fill**, mean spendable XOR moved
from **−0.13618 to +0.20854**. The gain also held without VAL and without the largest
payout block together. V13 still ended 64 sessions with a position and 133 with less
cash. The latest 92 gained two active sessions and 11 trips. Removing one DAI purchase
block erased this latest slow-fill improvement. Both versions still showed a gain there.

These are development simulations of standard Smart. The same data informed the
[strategy changes](../bots-smart-pairs.md#smart-v13). There is no independent forward
test or guarantee of live returns. Existing approvals and the separate slow-fill
strategy retain their rules.

## What the results measure

**V12 → v13** compares the same starts. A single number means the values match.
Each 14-day session starts with 10 XOR, including a 2 XOR fee reserve. Each submission
costs 0.100021 XOR, including failures. The model uses a 0.6% pool fee on the XOR side
and a 0.5% slippage limit each way. A sale must cover 103% of principal, purchase fee
and failed sale fees after the sale fee. A failed purchase reduces cash separately.

- **With sale** counts sessions with at least one whole-position sale. **Trips** counts
  every successful sale. **Fully exited** also requires no remaining position and
  **closed ahead** requires a positive cash change. Distinct sale hours count a market
  and decision hour only once.
- **Mean cash** is the average change in spendable XOR after fees across all starts,
  including idle ones. Unsold tokens receive zero cash credit. **Mean marked** adds
  the hypothetical minimum proceeds at the end less one sale fee, floored at zero.
  An actual sale might be impossible.
- Each market has 218 daily starts. Adjacent starts share 13 days. The early 728
  finish by September 19, 2026 at 01:00 UTC, 52 span that boundary and the latest 92
  start then or later. Non-overlapping rows use one start every 14 days per market.
  The latest non-overlapping rows restart at the split.
- The replay selects the first recorded quote and fill at or after the requested
  waits. Missing or stale observations can skip trades. A failed fill pays its fee.
  No later observation can replace a chosen quote based on its fill. Sessions face
  the recorded pool independently, with no persistent impact from their own trades
  and no simulated competition between sessions.

## One-minute quote and one-minute fill

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 629 → 647 | 1256 → 1294 | 12 | 0 | +0.63545 → +0.64254 | +0.63545 → +0.64254 |
| Excluding VAL, 654 | 433 | 887 → 897 | 12 | 0 | +0.69205 → +0.69503 | +0.69205 → +0.69503 |
| Latest, 92 | 82 | 150 → 163 | 0 | 0 | +1.35972 → +1.38609 | +1.35972 → +1.38609 |
| Latest excluding VAL, 69 | 59 | 110 → 123 | 0 | 0 | +1.37676 → +1.41193 | +1.37676 → +1.41193 |
| Before split, 728 | 512 → 530 | 1053 → 1078 | 12 | 0 | +0.57595 → +0.58112 | +0.57595 → +0.58112 |
| Non-overlapping, 64 | 47 → 48 | 93 → 95 | 0 | 0 | +0.65415 → +0.65752 | +0.65415 → +0.65752 |
| Non-overlapping excluding VAL, 48 | 32 | 66 → 67 | 0 | 0 | +0.72580 → +0.72936 | +0.72580 → +0.72936 |
| Latest non-overlapping, 8 | 7 | 11 → 12 | 0 | 0 | +1.35837 → +1.37974 | +1.35837 → +1.37974 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 629 → 647 | 629 → 647 | 0 | 0 | 0 | 158 → 166 |
| Excluding VAL, 654 | 433 | 433 | 0 | 0 | 0 | 118 → 121 |
| Latest, 92 | 82 | 82 | 0 | 0 | 0 | 24 → 26 |
| Latest excluding VAL, 69 | 59 | 59 | 0 | 0 | 0 | 20 → 22 |

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 217 | 487 → 495 | 5 | 0 | +1.26795 → +1.27439 | +1.26795 → +1.27439 |
| KUSD, 218 | 203 | 381 | 7 | 0 | +0.78534 | +0.78534 |
| VAL, 218 | 196 → 214 | 369 → 397 | 0 | 0 | +0.46564 → +0.48509 | +0.46564 → +0.48509 |
| ETH, 218 | 13 | 19 → 21 | 0 | 0 | +0.02285 → +0.02535 | +0.02285 → +0.02535 |
| Latest DAI, 23 | 23 | 56 → 67 | 0 | 0 | +1.69014 → +1.77193 | +1.69014 → +1.77193 |
| Latest KUSD, 23 | 23 | 35 | 0 | 0 | +2.22353 | +2.22353 |
| Latest VAL, 23 | 23 | 40 | 0 | 0 | +1.30858 | +1.30858 |
| Latest ETH, 23 | 13 | 19 → 21 | 0 | 0 | +0.21662 → +0.24032 | +0.21662 → +0.24032 |

The 221 starts without a sale outside VAL comprise 205 ETH, 15 KUSD and one DAI.
All ten idle starts in the latest 92 were ETH. An exploratory search using hindsight
found no additional qualifying round trip in those 221 starts. It checked available
quotes with ten seconds left in the hour, fills after at least one minute, 48 consecutive
closes, the two-day entry cutoff, the opening token limit, 1 to 8 XOR orders in 0.01
steps, 12% pool share, 14% sale impact and the fee and margin requirements. This
diagnostic cannot rule out trades in missing observations or with different timings.
It does not supply signals to the strategy.

## One-minute quote and five-minute fill

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 315 → 404 | 391 → 522 | 129 → 126 | 157 → 64 | −0.13618 → +0.20854 | +0.29682 → +0.34815 |
| Excluding VAL, 654 | 197 → 267 | 242 → 343 | 111 → 108 | 111 → 34 | −0.14818 → +0.24622 | +0.30073 → +0.35982 |
| Latest, 92 | 60 → 62 | 80 → 91 | 7 | 0 | +1.15116 → +1.17160 | +1.15116 → +1.17160 |
| Latest excluding VAL, 69 | 51 → 53 | 71 → 82 | 0 | 0 | +1.52183 → +1.54910 | +1.52183 → +1.54910 |
| Before split, 728 | 235 → 318 | 289 → 405 | 122 → 117 | 153 → 64 | −0.30052 → +0.09525 | +0.20871 → +0.26248 |
| Non-overlapping, 64 | 25 → 30 | 32 → 40 | 12 → 11 | 8 → 2 | +0.05474 → +0.34134 | +0.37615 → +0.41140 |
| Non-overlapping excluding VAL, 48 | 13 → 18 | 18 → 26 | 9 → 8 | 8 → 2 | −0.05479 → +0.33817 | +0.37376 → +0.43158 |
| Latest non-overlapping, 8 | 5 | 6 → 7 | 1 | 0 | +1.97395 → +1.99533 | +1.97395 → +1.99533 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 295 → 391 | 295 → 377 | 208 → 133 | −3.71002 | −2.24125 | 61 → 68 |
| Excluding VAL, 654 | 187 → 266 | 187 → 255 | 155 → 93 | −3.71002 | −2.24125 | 40 → 47 |
| Latest, 92 | 60 → 62 | 60 → 62 | 7 | −0.10002 | −0.10002 | 11 → 12 |
| Latest excluding VAL, 69 | 51 → 53 | 51 → 53 | 0 | 0 | 0 | 10 → 11 |

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 98 → 140 | 137 → 210 | 65 → 50 | 69 → 20 | −0.40113 → +0.39985 | +0.47758 → +0.63090 |
| KUSD, 218 | 92 → 120 | 98 → 126 | 46 → 58 | 42 → 14 | −0.05242 → +0.32980 | +0.41559 → +0.43953 |
| VAL, 218 | 118 → 137 | 149 → 179 | 18 | 46 → 30 | −0.10020 → +0.09548 | +0.28510 → +0.31314 |
| ETH, 218 | 7 | 7 | 0 | 0 | +0.00903 | +0.00903 |
| Latest DAI, 23 | 21 → 23 | 35 → 46 | 0 | 0 | +2.34608 → +2.42787 | +2.34608 → +2.42787 |
| Latest KUSD, 23 | 23 | 29 | 0 | 0 | +2.13388 | +2.13388 |
| Latest VAL, 23 | 9 | 9 | 7 | 0 | +0.03912 | +0.03912 |
| Latest ETH, 23 | 7 | 7 | 0 | 0 | +0.08554 | +0.08554 |

DAI and KUSD account for 70 of the 89 newly active slow-fill sessions. KUSD failures
rose from 46 to 58 while DAI failures fell from 65 to 50. Across all 872 starts, 124
had more spendable XOR than v12, 83 had less and 665 matched. The worst single cash
change remained −3.71002 XOR.

## Signing and execution risks

V13 checks the same completed hour again before authorizing a monitored sale after
a delayed purchase. It allows up to 30 seconds to finish signing that sale, bounded
by session expiry. It also raises the last-minute price jump limit from 10% to 30%.
These changes can permit a late sale that would otherwise expire, and can expose a
sale to a reversal or a failed order. The signed amount, minimum output, impact
limit and fee checks still apply. The live executor must finish rechecking the signal
before the hour turns. The replay cannot verify network speed or wallet availability.

The main comparisons require ten seconds inside the deadline for monitored quotes.
That time falls within the wait to fill. The 310-second case adds ten seconds to the
five-minute fill and also enforces signing time on ordinary timed purchases. The
strict-hour case forces the old signing boundary on v13 monitored sales. **With that
boundary v13 still loses cash on average.** When both quote and fill take five minutes,
v13 covers two fewer sessions and earns slightly less on average than v12.

| Scenario | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 60/300 s v12 | 315 | 391 | 129 | 157 | −0.13618 | −0.14818 | +1.15116 | +1.52183 |
| 60/300 s v13 | 404 | 522 | 126 | 64 | +0.20854 | +0.24622 | +1.17160 | +1.54910 |
| 60/310 s v12 | 273 | 331 | 114 | 134 | −0.10463 | −0.11160 | +1.14554 | +1.51435 |
| 60/310 s v13 | 324 | 408 | 130 | 81 | +0.12069 | +0.14360 | +1.16599 | +1.54161 |
| 60/360 s v12 | 210 | 267 | 126 | 108 | −0.03761 | −0.03594 | +1.11248 | +1.47443 |
| 60/360 s v13 | 237 | 307 | 134 | 86 | +0.06240 | +0.06597 | +1.13293 | +1.50169 |
| 300/300 s v12 | 202 | 222 | 93 | 5 | +0.24593 | +0.29072 | +1.47277 | +1.71260 |
| 300/300 s v13 | 200 | 227 | 91 | 4 | +0.24073 | +0.29012 | +1.49322 | +1.73987 |
| 60/300 s strict hour | 343 | 428 | 129 | 133 | −0.04573 | −0.06998 | +1.17160 | +1.54910 |
| 60/60 s rival | 642 | 1242 | 55 | 4 | +0.55774 | +0.59611 | +1.25509 | +1.25518 |
| 60/300 s rival | 383 | 491 | 188 | 66 | +0.16731 | +0.20218 | +1.12742 | +1.49340 |
| 60/60 s higher fee | 512 | 886 | 33 | 39 | +0.43383 | +0.49851 | +1.17063 | +1.14970 |
| 60/300 s higher fee | 272 | 319 | 110 | 72 | +0.14339 | +0.16671 | +1.23336 | +1.63925 |
| 60/300 s higher fee and rival | 266 | 311 | 125 | 74 | +0.11903 | +0.13450 | +1.11072 | +1.47926 |
| Instant minimum at close | 602 | 1197 | 0 | 75 | +0.21662 | +0.17273 | +0.54096 | +0.40259 |

The remaining stress rows use v13. The rival trades 0.25% of the XOR reserve ahead
of each fill. The higher network fee is 0.12502625 XOR. The minimum case uses instant
minimum outputs at the hourly close, without intrahour signals or delays.

## Dependence on individual blocks

The largest combined sale gain was at block 27,942,373 on October 7 at 13:26:06 UTC.
Counting repeated sales across overlapping sessions, this block contributed **43.8%**
of latest standard net cash and **88.3%** of latest slow-fill net cash. With VAL excluded
those shares were 57.4% and 89.0%. Subtracting every gain at this timestamp with no
replacement sales leaves +0.60174 and +0.17027 XOR per latest non-VAL start respectively.

Removing the block from the entire history before replay allows decisions and fills to
change. These are v13 mean cash changes in XOR after that removal.

| Quote/fill | All 872 | Excluding VAL, 654 | Latest 92 | Latest excluding VAL, 69 |
| --- | ---: | ---: | ---: | ---: |
| 60/60 s | +0.58847 | +0.62293 | +0.87359 | +0.72859 |
| 60/300 s | +0.11695 | +0.12411 | +0.30353 | +0.39167 |
| 60/310 s | +0.02910 | +0.02149 | +0.29792 | +0.38418 |
| 60/360 s | −0.02916 | −0.05611 | +0.26514 | +0.34464 |

At six-minute fills the full-history gain disappears without this block. Even the
310-second case leaves a narrow margin. In the 36 latest starts whose sessions miss
October 7 from 12:00 to 18:00 UTC entirely, standard trips rose from 46 to 52 and
mean cash from +0.27764 to +0.31178. Slow-fill trips rose from 27 to 31 and mean cash
from +0.11973 to +0.13873.

For the latest starts, the [block comparisons](smart-pairs-v13-blocks.csv) remove
every distinct successful purchase or sale fill block used by either policy, one at
a time, across all markets. Each comparison rebuilds any affected closes and replays
affected sessions. It tests 46 blocks for standard fills and 23 for slow fills.
It does not test every possible quote, missing block or group of blocks.

- Standard v13 beat v12 on cash and trips in all 46 removals, both with and without
  VAL. The smallest advantage was two trips and +0.00593 XOR per latest start
  (+0.00790 excluding VAL). Coverage was unchanged.
- Slow-fill v13 beat v12 on both measures in 22 of 23 removals, with or without VAL.
  Removing the DAI purchase at 28,003,273 on October 11 returned both versions to
  60 active starts, 80 trips and +1.15116 XOR. The incremental latest slow-fill
  result depends on this observation. The lowest absolute mean was +0.30353
  (+0.39167 excluding VAL), when the October 7 payout block was removed.

## Reproduce the comparison

The [512 comparison rows](smart-pairs-v13.csv) use only the nine files listed in the
[original development manifest](smart-pairs/development.json), totaling 16,390 unique
blocks. No supplementary or sealed observations were used. CSV amounts are in XOR.
Command output uses base units. Read the `pair-v12` and `pair-v13` rows. The command
also returns v11 for comparison.

```sh
yarn tsx scripts/bots/pairs-compare.ts --signing-study
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill-plus-signing
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --strict-hour
yarn tsx scripts/bots/pairs-compare.ts --signing-study --six-minute-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --five-minutes
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --higher-fees
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-height=27942373
```

The corresponding cases are `complete`, `fill`, `sign`, `strict`, `long`, `slow` and
`fillFees`. Use `--higher-fees` alone with `--signing-study` for `fees`. For the block
checks, use the matching delay with one `--omit-height` argument from the block CSV
and compare `later` and `later-withoutVAL`. The CSV retains the recorded scenario for
timing sensitivities, recorded and rival for higher fees, and all three scenarios for
the three main waits.
