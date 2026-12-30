# Smart Active v6 completed trades and cash after fees

[Smart Active v6](../bots-smart-pairs.md#smart-v6) completed a round trip in **522 of 872 sessions**
(59.9%), up from 493 (56.5%) with [v5](smart-pairs-coverage.md). Of those starts, **506 finished with
more XOR than they started with and no unsold tokens**, up from 453. Open positions fell from 66 to
36. Mean cash after fees rose from +0.2532 to +0.3536 XOR across all starts.

In the **latest 92**, coverage rose from 74 to 77 starts (80.4% to 83.7%). The three extra starts
came from DAI and KUSD. All 77 finished with a gain in XOR and no position. The other 15 were idle.
Excluding VAL, recent mean cash rose from +0.2786 to +0.4112 XOR.

These are development results. We used the same history, including the latest 92 sessions, to compare
many rules and choose the thresholds. Daily sessions overlap by 13 days, and all markets share XOR.
The 125 recent round trips came from **15 distinct combinations of market and sale hour**. On the
64 non-overlapping starts, just one more session completed a trade. No independent test establishes
future profitability.

## Strategy changes

The same rule applies to all four pairs. With time to recover, v6 can buy a return to a recent low,
a sharp break below a stable range or a flat hour following a fall of at least 10% but less than 15%.
It restricts buying again after a sale and skips certain declines that left positions open in the replay.
It can delay selling into a strong rebound, which risks missing the sale if the market reverses.
The last hour remains available for a qualifying sale. See the [entry and exit rules](../bots-smart-pairs.md#entry-timing-in-v6)
for the exact conditions. At the time of this comparison, v6 was named Smart Active. It is now the default
for new Smart reviews. The v2 comparison is labeled Smart Classic. Existing approvals keep their reviewed rules.

## Completed trades and balances

Arrows show v5 → v6. Single values are unchanged at the precision shown. Each 14-day session starts
with 10 XOR, including a 2 XOR network fee reserve. A round trip requires a purchase and a sale of the
whole position. A session can close a trade and then end holding a later purchase. All money figures
are in XOR. Means include every start, including idle sessions and losses.

**Mean cash** is the change in the session's XOR balance after fees, giving no credit for unsold tokens.
**Mean net** adds the hypothetical proceeds of selling any unsold tokens at the final pool minimum,
less a network fee and floored at zero. Such a sale might be impossible. The bot never forces a sale
at expiry.

| Starts | Sessions with a sale | Round trips | Distinct sale hours by pair | Open at end | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 493 → 522 | 1,006 → 1,041 | 104 → 116 | 66 → 36 | +0.2532 → +0.3536 | +0.3876 → +0.4450 |
| Excluding VAL, 654 | 328 → 356 | 714 → 743 | 74 → 82 | 30 → 20 | +0.3279 → +0.4113 | +0.4328 → +0.4940 |
| Latest 92 | 74 → 77 | 113 → 125 | 14 → 15 | 2 → 0 | +0.5282 → +0.6356 | +0.5851 → +0.6356 |
| Latest excluding VAL, 69 | 51 → 54 | 75 → 85 | 10 → 11 | 2 → 0 | +0.2786 → +0.4112 | +0.3544 → +0.4112 |
| Non-overlapping, 64 | 36 → 37 | 76 → 77 | 76 → 77 | 3 → 2 | +0.3410 → +0.4123 | +0.4263 → +0.4740 |
| Non-overlapping excluding VAL, 48 | 23 → 24 | 53 → 54 | 53 → 54 | 2 → 1 | +0.3460 → +0.4444 | +0.4475 → +0.5144 |
| Latest non-overlapping, 8 | 5 → 6 | 7 → 9 | 7 → 9 | 0 | +0.4751 → +0.6245 | +0.4751 → +0.6245 |
| Before the split, 728 | 400 → 426 | 860 → 886 | 90 → 100 | 52 → 31 | +0.2712 → +0.3537 | +0.3919 → +0.4462 |

### Sessions that exited completely

The first column of results counts sessions with a sale and no position left. The next requires a
positive change in XOR as well. Cash losses and the worst cash change include all starts, even those
where the user still holds tokens.

| Starts | Sold and ended in XOR | Sold and ended in XOR with a gain | Cash losses | Worst cash change |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 458 → 507 | 453 → 506 | 76 → 49 | −3.4053 → −3.4117 |
| Excluding VAL, 654 | 311 → 343 | 306 → 342 | 40 → 33 | −3.4053 → −3.4117 |
| Latest 92 | 72 → 77 | 70 → 77 | 4 → 0 | −2.1054 → 0 |
| Latest excluding VAL, 69 | 49 → 54 | 47 → 54 | 4 → 0 | −2.1054 → 0 |
| Non-overlapping, 64 | 35 → 36 | 35 → 36 | 3 | −3.4053 → −3.4117 |
| Non-overlapping excluding VAL, 48 | 22 → 23 | 22 → 23 | 2 | −3.4053 → −3.4117 |
| Latest non-overlapping, 8 | 5 → 6 | 5 → 6 | 0 | 0 |

Of the 36 v6 positions still open, 15 followed an earlier sale and 21 had never completed a round trip.
V5 left 35 and 31 respectively. The worst cash shortfall increased slightly even as fewer sessions lost
cash. Failed purchases consume fees and can erase a completed trade's gain.

## Markets and VAL concentration

Each pair has 218 daily starts, including 23 recent starts. DAI, KUSD and ETH have equal weight in
the rows excluding VAL. The bot trades only the pair the user reviewed.

| Pair with XOR | Sessions with a sale | Round trips | Distinct sale hours by pair | Open at end | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI | 164 → 172 | 382 → 393 | 40 → 43 | 15 | +0.6486 → +0.7770 | +0.8567 → +0.9823 |
| KUSD | 151 → 171 | 313 → 331 | 31 → 36 | 15 → 5 | +0.3145 → +0.4360 | +0.4211 → +0.4788 |
| ETH | 13 | 19 | 3 | 0 | +0.0206 → +0.0209 | +0.0206 → +0.0209 |
| VAL | 165 → 166 | 292 → 298 | 30 → 34 | 36 → 16 | +0.0293 → +0.1805 | +0.2519 → +0.2981 |
| Latest DAI | 17 → 19 | 30 → 39 | 3 → 4 | 1 → 0 | +0.4071 → +0.6643 | +0.5377 → +0.6643 |
| Latest KUSD | 21 → 22 | 26 → 27 | 4 | 1 → 0 | +0.2337 → +0.3709 | +0.3307 → +0.3709 |
| Latest ETH | 13 | 19 | 3 | 0 | +0.1949 → +0.1985 | +0.1949 → +0.1985 |
| Latest VAL | 23 | 38 → 40 | 4 | 0 | +1.2772 → +1.3086 | +1.2772 → +1.3086 |

- DAI and KUSD accounted for **28 of the 29** additional sessions with a sale and 10 of the 12 extra
  recent round trips. One DAI purchase at hour 5170 and sale at hour 5264 appears in 10 recent starts.
- ETH had insufficient XOR reserves for a 1 XOR order within the 12% pool cap at every possible entry
  close in 186 starts. These include all 10 recent idle ETH sessions. The remaining five recent idle
  starts were four DAI sessions and one KUSD session.
- VAL's contribution to recent cash gains fell from **60.4% to 51.5%**. Its share of recent net gains
  fell from 54.6% to 51.5%. VAL still delivered just over half the recent gains. Across the full
  period its cash share rose from 2.9% to 12.8% as 20 fewer VAL sessions ended holding tokens.
  Its share of full-period net gains rose from 16.3% to 16.7%.

## Losses and execution costs

Gains, losses, flat counts, median and worst net include the hypothetical value of open positions.
Network fees are totals across the simulated starts. The largest peak-to-trough decline in net value
stayed at 38.81% overall. Across recent starts it fell from 12.13% to 9.41%.

| Starts | Gains | Losses | Flat | Failed orders | Network fees | Median net | Worst net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 466 → 514 | 67 → 44 | 339 → 314 | 104 → 85 | 218.2458 → 220.3463 | +0.0830 → +0.1471 | −1.2934 |
| Excluding VAL, 654 | 317 → 349 | 33 → 29 | 304 → 276 | 96 → 81 | 155.4326 → 158.7333 | 0 → +0.1270 | −0.8742 → −0.6131 |
| Latest 92 | 72 → 77 | 2 → 0 | 18 → 15 | 20 → 2 | 24.8052 → 25.2053 | +0.2435 → +0.2711 | −0.1765 → 0 |
| Latest excluding VAL, 69 | 49 → 54 | 2 → 0 | 18 → 15 | 20 → 2 | 17.2036 | +0.2201 | −0.1765 → 0 |

The replay uses one position at a time, 1–8 XOR purchases, no purchases in the last 48 hours,
a 0.6% pool fee on the XOR side, 0.5% slippage and a 0.100021 XOR network fee per attempted swap,
including failures. The sale after its fee must return at least 103% of the principal, purchase fee
and any failed sale fees. The projected sale impact stays within 12% and the sale impact limit stays
at 14%. A projected rebound need never occur.

The recorded case uses the first sample at least one minute after the completed hour to quote and
another at least one minute after the quote to fill. A delay over ten minutes at either step skips
the order. Late signals rose from 332 to 548. A skipped signal incurs no fee. The pool returns to
its recorded path after each swap. The simulation omits the collective impact of many users following
this strategy.

## Execution and timing checks

The **competing order** moves the pool in the same direction just before each fill, using 0.25% of
the input reserve.

| Starts | Sessions with a sale | Round trips | Open at end | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 492 → 515 | 957 → 997 | 68 → 34 | +0.1941 → +0.3051 | +0.3334 → +0.3914 |
| Excluding VAL, 654 | 327 → 349 | 667 → 701 | 31 → 17 | +0.2615 → +0.3596 | +0.3705 → +0.4327 |
| Latest 92 | 74 → 77 | 112 → 125 | 3 → 0 | +0.4543 → +0.5904 | +0.5434 → +0.5904 |
| Latest excluding VAL, 69 | 51 → 54 | 74 → 85 | 3 → 0 | +0.1971 → +0.3690 | +0.3160 → +0.3690 |

The **minimum fill** case executes at each accepted minimum at the close. This removes delays and
missed fills, so it does not bound losses. The total number of round trips was unchanged in this
case, with more sessions completing at least one.

| Starts | Sessions with a sale | Round trips | Open at end | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 511 → 535 | 1,079 | 69 → 46 | +0.2071 → +0.2662 | +0.3494 → +0.3700 |
| Excluding VAL, 654 | 337 → 368 | 769 → 783 | 29 → 27 | +0.2756 → +0.3057 | +0.3747 → +0.3970 |
| Latest 92 | 74 → 77 | 116 → 128 | 7 → 0 | +0.2842 → +0.5029 | +0.4599 → +0.5029 |
| Latest excluding VAL, 69 | 51 → 54 | 78 → 88 | 3 → 0 | +0.1073 → +0.2530 | +0.2227 → +0.2530 |

Shifting all daily starts by 6, 12 or 18 hours retained the gains in coverage and mean cash. At
18 hours the last window no longer fits for one start per market. These checks reuse the same data.

| Hours later | All sessions with a sale | Mean cash over all starts | Latest sessions with a sale, excluding VAL | Mean cash in those markets over all latest starts |
| ---: | ---: | ---: | ---: | ---: |
| 6 | 494 → 525 of 872 | +0.2545 → +0.3520 | 51 → 54 of 69 | +0.3138 → +0.4112 |
| 12 | 494 → 525 of 872 | +0.2392 → +0.3364 | 51 → 54 of 69 | +0.1936 → +0.3280 |
| 18 | 489 → 519 of 868 | +0.2482 → +0.3481 | 48 → 52 of 66 | +0.1923 → +0.3407 |

## Reproduction

Run `yarn tsx scripts/bots/pairs-compare.ts` from the repository root. The script reads only the nine
local files in [the development manifest](smart-pairs/development.json), covering March 1 through
October 25, 2026. The [240-row comparison](smart-pairs-retests.csv) expresses the integer amounts
in XOR at 18 decimals. It covers v2 through v6, all three execution scenarios and 16 sets of starts.
Every previously reported value in the 192 v2–v5 rows matched the prior comparison at full precision.
The new fields are `fullyClosed`, `fullyClosedInProfit`, `cashLosses` and `worstCashChange`.

Start at hour index 168, advance 24 hours for daily starts or 336 for non-overlapping starts and keep
only complete 336-hour sessions. The split is September 19 at 01:00 UTC. The 728 earlier sessions end
by the split, the latest 92 start at or after it and the 52 straddlers remain in the overall totals.
The eight latest non-overlapping sessions start at the split and 336 hours later. For shifted starts
add the given hours to index 168, leaving the split fixed.

For individual trades and skips inspect `runSession(series, start, { ...RULE, policy })` in
`scripts/bots/pairs-study.ts`. All 92 recent v6 runs matched the direct replay without precomputed
levels, including trades, amounts, failed orders and ending balances.
