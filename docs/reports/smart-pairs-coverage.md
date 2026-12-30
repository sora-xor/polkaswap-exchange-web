# Smart Active v5 session coverage and returns after fees

[Smart Active v5](../bots-smart-pairs.md#smart-active) completed at least one round trip in **493 of 872**
daily sessions (56.5%), up from 454 (52.1%) under [v4](smart-pairs-pullback.md). The latest 92 improved
from **61 to 74** (66.3% to 80.4%). Excluding VAL, 51 of 69 recent sessions closed a trade, up from 40.
Their mean change in cash went from **−0.0275 to +0.2786 XOR** after fees.

The full-period increase in mean cash was only **0.0042 XOR** per 10 XOR session. The 728 sessions ending
before the September split lost ground on both cash and net value. More sessions ended with unsold
tokens overall. This comparison used the same development data, including the latest 92 sessions, to try
many entry filters, order sizes and exit rules. There is no independent test of v5. These results can
overstate future performance.

## What changed

New Active reviews can consider a deeper dip near a recent high when the pool previously traded near
the new low and there are more than six days to recover. On those signals v5 can project a recovery up
to 30% above the 48-hour mean. A projection does not guarantee a buyer. A weaker rebound in a steep
decline gets a smaller order cap. A jump of at least 15% from below the mean to a new 48-hour high can
delay the sale for one decision. The same rules apply to all four assets. Existing approvals keep their
reviewed terms. The default Smart rule remains v2.

## Completed trades and balances

Arrows run from v4 to v5. Single values are unchanged. Each start has 10 XOR, including 2 XOR for
network fees, and runs for 14 days. A completed trade requires a purchase followed by the sale of the
whole position. A session with a sale can end holding a later purchase. **Mean cash** is the change
in the XOR balance with no credit for unsold tokens. **Mean net** adds their estimated value using
the final pool's minimum output less a network fee, floored at zero. That sale might be impossible.
All monetary figures are in XOR. Means include every start, including idle and losing sessions.

| Starts | Sessions with a sale | Round trips | Distinct sale hours by pair | Open at end | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 454 → 493 | 957 → 1,006 | 96 → 104 | 52 → 66 | +0.2491 → +0.2532 | +0.3758 → +0.3876 |
| Excluding VAL, 654 | 309 → 328 | 691 → 714 | 69 → 74 | 25 → 30 | +0.3212 → +0.3279 | +0.4163 → +0.4328 |
| Latest 92 | 61 → 74 | 94 → 113 | 10 → 14 | 5 → 2 | +0.2758 → +0.5282 | +0.4164 → +0.5851 |
| Latest excluding VAL, 69 | 40 → 51 | 63 → 75 | 7 → 10 | 5 → 2 | −0.0275 → +0.2786 | +0.1600 → +0.3544 |
| Non-overlapping, 64 | 35 → 36 | 73 → 76 | 73 → 76 | 3 | +0.2870 → +0.3410 | +0.4046 → +0.4263 |
| Non-overlapping excluding VAL, 48 | 23 | 52 → 53 | 52 → 53 | 2 | +0.3146 → +0.3460 | +0.4231 → +0.4475 |
| Latest non-overlapping, 8 | 5 | 7 | 7 | 1 → 0 | +0.1258 → +0.4751 | +0.3817 → +0.4751 |
| Before the split, 728 | 374 → 400 | 830 → 860 | 86 → 90 | 33 → 52 | +0.3041 → +0.2712 | +0.4003 → +0.3919 |

Daily windows overlap by 13 days. The 113 recent sales came from only **14 distinct market and hour
combinations**. Removing overlap leaves just one more session with a sale across 64 starts, and no
increase in the 48 starts outside VAL. All four markets share XOR.

## Where the additional sales came from

Each market had 218 daily starts, including 23 recent starts. The rows excluding VAL use all DAI,
KUSD and ETH sessions with equal weight, including the ones where nothing happened.

| Pair with XOR | Sessions with a sale | Round trips | Distinct sale hours by pair | Open at end | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI | 164 | 382 | 40 | 15 | +0.5961 → +0.6486 | +0.8030 → +0.8567 |
| KUSD | 132 → 151 | 291 → 313 | 27 → 31 | 9 → 15 | +0.3635 → +0.3145 | +0.4275 → +0.4211 |
| ETH | 13 | 18 → 19 | 2 → 3 | 1 → 0 | +0.0040 → +0.0206 | +0.0183 → +0.0206 |
| VAL | 145 → 165 | 266 → 292 | 27 → 30 | 27 → 36 | +0.0326 → +0.0293 | +0.2545 → +0.2519 |
| Latest DAI | 17 | 30 | 3 | 1 | +0.0409 → +0.4071 | +0.2099 → +0.5377 |
| Latest KUSD | 10 → 21 | 15 → 26 | 2 → 4 | 3 → 1 | −0.1617 → +0.2337 | +0.0964 → +0.3307 |
| Latest ETH | 13 | 18 → 19 | 2 → 3 | 1 → 0 | +0.0383 → +0.1949 | +0.1736 → +0.1949 |
| Latest VAL | 21 → 23 | 31 → 38 | 3 → 4 | 0 | +1.1857 → +1.2772 | +1.1857 → +1.2772 |

- **KUSD** accounted for 11 of the 13 extra recent sessions with a sale. Two additional purchase and
  sale sequences appear four and seven times respectively. Across the full history, KUSD ended with
  six more open positions and lower mean cash and net value.
- **DAI** completed the same number of recent sales. One rebound appears in 12 of the 23 starts.
  V4 sold at hour 5291. V5 waited, encountered a late quote or fill and a failed sale, then sold
  at hour 5294. This one move accounts for much of the recent gain and shows the timing risk.
- **ETH** had 205 flat starts. In 186 of the 218 starts, no eligible entry hour had enough XOR on
  the pool side for a 1 XOR order within the 12% pool limit. V5 still closed trades in just 13 starts.
- **VAL** contributed 60.4% of total recent cash gains, down from 107.5% when the other three markets
  together lost cash. Its share of recent net gains fell from 71.2% to 54.6%. VAL still contributed
  most of the latest gains. Across the full period, its mean cash and net value fell slightly.

## Losses and execution costs

Gains, losses, flat counts and the worst result use net value. Network fees are total expenses
across the simulated sessions, including repeated attempts on the same market move.

| Starts | Gains | Losses | Flat | Failed orders | Network fees | Median net | Worst net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 430 → 466 | 51 → 67 | 391 → 339 | 96 → 104 | 206.2433 → 218.2458 | 0 → +0.0830 | −1.2934 |
| Excluding VAL, 654 | 294 → 317 | 27 → 33 | 333 → 304 | 88 → 96 | 149.5314 → 155.4326 | 0 | −0.6067 → −0.8742 |
| Latest 92 | 58 → 72 | 3 → 2 | 31 → 18 | 5 → 20 | 19.8042 → 24.8052 | +0.2136 → +0.2435 | −0.0765 → −0.1765 |
| Latest excluding VAL, 69 | 37 → 49 | 3 → 2 | 29 → 18 | 5 → 20 | 13.6029 → 17.2036 | +0.1442 → +0.2201 | −0.0765 → −0.1765 |

Maximum drawdown over all starts stayed at 38.81%. The recent maximum rose from 11.13% to 12.13%.
Recent failures rose from 5 to 20, including the same failed DAI sale in 12 overlapping sessions.
The worst net result outside VAL worsened from −0.6067 to −0.8742 XOR over the full period.

The direct pool charges 0.6% on the XOR side. Slippage is limited to 0.5%. Each attempted swap costs
0.100021 XOR in network fees, even when it fails. The 3% sale requirement includes principal, the
purchase fee and failed sale fees after deducting the sale fee. Failed purchases still cost cash and
count in session results. There is no forced sale or stop-loss.

Each completed hour can trigger a quote at least one minute later, with a fill at least another minute
later. Either wait exceeding ten minutes skips the order. The replay skipped 332 late signals under v5
and 287 under v4. It assumes the pool returns to its recorded path after each swap. It cannot model many
users trading the strategy together.

## Sensitivity to execution

With a competing swap of 0.25% of the input reserve in the same direction before each fill, recent
cash outside VAL remained positive under v5.

| Starts | Sessions with a sale | Round trips | Open at end | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 449 → 492 | 902 → 957 | 65 → 68 | +0.1485 → +0.1941 | +0.3134 → +0.3334 |
| Excluding VAL, 654 | 304 → 327 | 637 → 667 | 38 → 31 | +0.1970 → +0.2615 | +0.3434 → +0.3705 |
| Latest 92 | 61 → 74 | 93 → 112 | 6 → 3 | +0.1976 → +0.4543 | +0.3798 → +0.5434 |
| Latest excluding VAL, 69 | 40 → 51 | 62 → 74 | 6 → 3 | −0.1161 → +0.1971 | +0.1269 → +0.3160 |

Filling every order at the lowest accepted output at the hourly close also changes which orders execute.
This scenario removes quote delays and missed fills. It was used during development to check the
effect of limiting orders in falling markets. The recent cash improvement persisted, while mean net
over all starts was slightly lower than v4.

| Starts | Sessions with a sale | Round trips | Open at end | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 470 → 511 | 1,035 → 1,079 | 59 → 69 | +0.1837 → +0.2071 | +0.3495 → +0.3494 |
| Excluding VAL, 654 | 316 → 337 | 747 → 769 | 34 → 29 | +0.2248 → +0.2756 | +0.3750 → +0.3747 |
| Latest 92 | 59 → 74 | 84 → 116 | 20 → 7 | −0.3780 → +0.2842 | +0.2864 → +0.4599 |
| Latest excluding VAL, 69 | 38 → 51 | 53 → 78 | 16 → 3 | −0.7594 → +0.1073 | +0.0177 → +0.2227 |

Moving daily starts by 6, 12 and 18 hours retained the improvement in recent cash outside VAL. The
last shift loses one complete start per market. These checks all reuse the development history.

| Hours later | All sessions with a sale | Mean cash over all starts | Latest sessions with a sale, excluding VAL | Mean cash in those markets over all latest starts |
| ---: | ---: | ---: | ---: | ---: |
| 6 | 454 → 494 of 872 | +0.2462 → +0.2545 | 40 → 51 of 69 | +0.0048 → +0.3138 |
| 12 | 455 → 494 of 872 | +0.2347 → +0.2392 | 40 → 51 of 69 | −0.1258 → +0.1936 |
| 18 | 451 → 489 of 868 | +0.2335 → +0.2482 | 38 → 48 of 66 | −0.1827 → +0.1923 |

## Reproduction

Run `yarn tsx scripts/bots/pairs-compare.ts` from the repository root. It reads the nine local files in
[the development manifest](smart-pairs/development.json) covering March 1 through October 25, 2026.
The [192-row comparison](smart-pairs-coverage.csv) converts integer amounts to XOR at 18 decimals.
It includes Smart v2, Active v3, v4 and v5 with recorded, competing and minimum fills. The
`withoutVAL`, `later-withoutVAL` and `separate-withoutVAL` rows recompute the metrics after removing VAL.

Start at hour index 168 and advance 24 hours for daily sessions or 336 hours for non-overlapping
sessions. Keep complete windows only. The split is September 19 at 01:00 UTC. The 52 sessions spanning
the split count only in the full sample. The eight recent non-overlapping sessions start at the split
and 336 hours later. For the time shifts, add the indicated hours to index 168 and keep the split fixed.
For individual trades, inspect `runSession(series, start, { ...RULE, policy }).trades` and `.late` in
`scripts/bots/pairs-study.ts`. All 92 recent v5 sessions also matched a direct replay without cached levels.
All 117 previously reported v2–v4 rows matched the prior comparison at full precision.
