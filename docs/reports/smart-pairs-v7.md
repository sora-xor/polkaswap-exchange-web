# Smart v7 development replay

Compared with [v6](smart-pairs-retests.md), v7 completed a trade in **29 more sessions** and left
**28 fewer positions unsold**. Mean cash after fees rose by **0.1271 XOR** per 10 XOR session.
The latest 92 starts gained one KUSD round trip. All of the recent cash improvement came from
DAI and KUSD. No order limit, fee assumption or required profit margin changed.

These are simulations on the same data used to select the rules, including the latest 92.
Daily starts share 13 of their 14 days. Repeated tuning, overlapping windows and the small number
of distinct trades limit what the results can tell us about future returns. There is no stop-loss
or forced sale. A real position may remain unsold or lose most of its value.

## What changed

[Smart v7](../bots-smart-pairs.md#smart-v7) allows two additional openings in the first week.
One follows a pullback in a market with repeated swings or a return to a prior low. The other
requires twelve non-declining hours after two large drops. V7 rejects certain weak rebounds and
late repeat entries. It can defer the first downtick in the upper quartile until the next decision,
except in the last two days. The bot uses the same past closes for all four pairs.

A separate run without the final four-day repeat-entry restriction completed 1,127 round trips,
but left 12 positions open and returned about 0.468 XOR in mean cash. Keeping the restriction
preserved all 551 starts with a sale and the latest results, with fewer open positions.

## Cash and completed trades

Tables show **v6 → v7**. A single value means both versions were equal at the displayed precision.
A round trip is one successful purchase and one whole-position sale. A session with a sale may
open another position. **Mean cash** is the change in the XOR balance per start after costs,
including idle starts and giving unsold tokens no credit. **Mean net** adds what an immediate
sale of the open position at the final pool minimum would return after a fee, floored at zero.
That valuation can include sales the rules would decline. Amounts are in XOR.

| Starts | With a sale | Round trips | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 522 → 551 | 1041 → 1112 | 36 → 8 | +0.3536 → +0.4807 | +0.4450 → +0.5019 |
| Excluding VAL, 654 | 356 → 376 | 743 → 792 | 20 → 6 | +0.4113 → +0.5199 | +0.4940 → +0.5424 |
| Latest 92 | 77 → 78 | 125 → 126 | 0 | +0.6356 → +0.6687 | +0.6356 → +0.6687 |
| Latest excluding VAL, 69 | 54 → 55 | 85 → 86 | 0 | +0.4112 → +0.4554 | +0.4112 → +0.4554 |
| Before the split, 728 | 426 → 454 | 886 → 956 | 31 → 8 | +0.3537 → +0.4827 | +0.4462 → +0.5082 |
| Non-overlapping, 64 | 37 → 39 | 77 → 80 | 2 → 0 | +0.4123 → +0.5302 | +0.4740 → +0.5302 |
| Non-overlapping excluding VAL, 48 | 24 → 25 | 54 → 57 | 1 → 0 | +0.4444 → +0.5774 | +0.5144 → +0.5774 |
| Latest non-overlapping, 8 | 6 | 9 | 0 | +0.6245 → +0.6384 | +0.6245 → +0.6384 |

| Starts | Fully closed | Closed ahead | Cash losses | Worst cash | Worst net | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 507 → 544 | 506 → 543 | 49 → 19 | −3.4117 → −2.9820 | −1.2934 → −0.4057 | 116 → 127 |
| Excluding VAL, 654 | 343 → 371 | 342 → 370 | 33 → 15 | −3.4117 → −2.9820 | −0.6131 → −0.4057 | 82 → 92 |
| Latest 92 | 77 → 78 | 77 → 78 | 0 | 0 | 0 | 15 → 16 |
| Latest excluding VAL, 69 | 54 → 55 | 54 → 55 | 0 | 0 | 0 | 11 → 12 |
| Non-overlapping, 64 | 36 → 39 | 36 → 39 | 3 → 1 | −3.4117 → −0.1000 | −0.5528 → −0.1000 | 77 → 80 |

Seven of the eight v7 sessions still holding tokens had already made a sale. Four open positions
were DAI, two KUSD and two VAL. The largest simulated drawdown in marked value remained 38.81%
overall and 9.41% in the latest starts. The 64 non-overlapping starts include one cash loss
even though every purchased position sold. Failed attempts still cost money.

## Market concentration

| Starts | With a sale | Round trips | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 172 → 190 | 393 → 438 | 15 → 4 | +0.7770 → +1.0389 | +0.9823 → +1.0914 |
| KUSD, 218 | 171 → 173 | 331 → 335 | 5 → 2 | +0.4360 → +0.4999 | +0.4788 → +0.5149 |
| VAL, 218 | 166 → 175 | 298 → 320 | 16 → 2 | +0.1805 → +0.3629 | +0.2981 → +0.3806 |
| ETH, 218 | 13 | 19 | 0 | +0.0209 | +0.0209 |
| Latest DAI, 23 | 19 | 39 | 0 | +0.6643 → +0.7611 | +0.6643 → +0.7611 |
| Latest KUSD, 23 | 22 → 23 | 27 → 28 | 0 | +0.3709 → +0.4066 | +0.3709 → +0.4066 |
| Latest VAL, 23 | 23 | 40 | 0 | +1.3086 | +1.3086 |
| Latest ETH, 23 | 13 | 19 | 0 | +0.1985 | +0.1985 |

DAI and KUSD accounted for 20 of the 29 additional starts with a sale and 49 of the 71 additional
round trips. Across all 872 starts VAL's share of cash gains increased from **12.8% to 18.9%**
as its open count fell from 16 to two. Its share of marked gains rose from 16.7% to 19.0%.
In the latest 92 starts, VAL's contribution stayed constant in XOR and its share of gains fell
from **51.5% to 48.9%**. Excluding VAL, mean recent cash increased by 10.7%.

Only 16 distinct combinations of pair and sale hour produced the latest 126 sales. The DAI buy at
hour 5275 sold at hour 5298 instead of 5294 for 11 overlapping starts. One start still sold at
5294. The additional KUSD purchase at hour 5209 sold at 5294. The two-drop entry has very little
independent evidence in these records. The simulations do not model multiple bots trading together.

## How many sessions could trade?

The [offline capacity script](../../scripts/bots/pairs-capacity.ts) counts starts where even one
purchase and sale could fit the recorded pools with perfect timing. It searches the 0.01 XOR
order grid with no entry or exit signal, no projected-rebound or projected-impact test and no
charge for avoided failures. It retains the 48-close history, entry deadline, opening token limits,
purchase share, sale impact, both recorded execution steps, minimum receipts, fees and 3% margin.
These optimistic counts bound recorded coverage under those assumptions. They do not bound
the number of trips, other execution scenarios or future trades. The bot never reads these results.

| Market | V7 with a sale / 218 | Optimistic / 218 | Latest v7 / 23 | Latest optimistic / 23 |
| --- | ---: | ---: | ---: | ---: |
| DAI | 190 | 208 | 19 | 19 |
| KUSD | 173 | 203 | 23 | 23 |
| VAL | 175 | 215 | 23 | 23 |
| ETH | 13 | 13 | 13 | 13 |

In total, 639 of 872 starts could trade under the relaxed assumptions, including 424 of 654
excluding VAL. V7 reaches the recent counts of 78 out of 92 and 55 out of 69 excluding VAL.
The other 14 recent starts comprise ten ETH sessions without sufficient depth for the smallest
order and four DAI sessions without an eligible round trip. The gap across all starts is 88.

## Fees and execution

Each 14-day session starts with 10 XOR including a 2 XOR fee reserve. Each purchase is 1–8 XOR,
at most 12% of the pool's XOR balance. Projected sale impact must be at most 12%, actual sale
impact at most 14%. The replay charges 0.6% on the XOR side of each swap, allows 0.5% slippage
and charges 0.100021 XOR for every submission including failed ones. A sale at the quoted minimum,
after the sale fee, must cover 103% of principal, purchase fee and failed sale fees. Failed
purchase fees reduce cash separately.

| Starts | Failed orders | Late signals | Network fees | Net losses | Median net |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 85 → 110 | 548 → 717 | 220.3463 → 234.2492 | 44 → 14 | 0.1471 → 0.1745 |
| Excluding VAL, 654 | 81 → 94 | 423 → 551 | 158.7333 → 168.4354 | 29 → 11 | 0.1270 → 0.1731 |
| Latest 92 | 2 → 3 | 23 → 54 | 25.2053 → 25.5054 | 0 | 0.2711 → 0.3188 |
| Latest excluding VAL, 69 | 2 → 3 | 23 → 53 | 17.2036 → 17.5037 | 0 | 0.2201 |

A recorded quote uses the first pool sample at least 60 seconds after the hourly close. A fill
uses the first sample at least 60 seconds after that quote. A delay over ten minutes at either
step skips the signal at no cost. The pool resumes its historical path after each swap. The
additional orders increase network costs and failures even with the higher mean cash.

### Competing orders

Move 0.25% of the input reserve in the same direction immediately before each recorded fill.

| Starts | With a sale | Round trips | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 515 → 549 | 997 → 1074 | 34 → 10 | +0.3051 → +0.4151 | +0.3914 → +0.4412 |
| Excluding VAL, 654 | 349 → 374 | 701 → 755 | 17 → 8 | +0.3596 → +0.4433 | +0.4327 → +0.4722 |
| Latest 92 | 77 → 78 | 125 → 126 | 0 | +0.5904 → +0.6230 | +0.5904 → +0.6230 |
| Latest excluding VAL, 69 | 54 → 55 | 85 → 86 | 0 | +0.3690 → +0.4123 | +0.3690 → +0.4123 |

### Minimum fills

Use the minimum accepted receipt at each decision close. Removing delays and missed quotes
makes this a separate scenario. It cannot establish a worst-case loss.

| Starts | With a sale | Round trips | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 535 → 556 | 1079 → 1148 | 46 → 30 | +0.2662 → +0.3436 | +0.3700 → +0.4046 |
| Excluding VAL, 654 | 368 → 384 | 783 → 850 | 27 → 19 | +0.3057 → +0.3824 | +0.3970 → +0.4344 |
| Latest 92 | 77 → 82 | 128 → 138 | 0 | +0.5029 → +0.5315 | +0.5029 → +0.5315 |
| Latest excluding VAL, 69 | 54 → 59 | 88 → 97 | 0 | +0.2530 → +0.2887 | +0.2530 → +0.2887 |

### Timing sensitivity

Shift every start with the split fixed, or change the minimum wait at both execution steps.
The 18-hour shift loses the last start per market and leaves 66 recent starts excluding VAL.

| Start offset | Delay per step | With a sale | Trips | Still holding | Mean cash | Latest mean cash excluding VAL |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 h | 60 s | 522 → 551 of 872 | 1041 → 1112 | 36 → 8 | +0.3536 → +0.4807 | +0.4112 → +0.4554 |
| 6 h | 60 s | 525 → 554 of 872 | 1044 → 1116 | 37 → 8 | +0.3520 → +0.4826 | +0.4112 → +0.4435 |
| 12 h | 60 s | 525 → 554 of 872 | 1039 → 1112 | 41 → 12 | +0.3364 → +0.4647 | +0.3280 → +0.3722 |
| 18 h | 60 s | 519 → 545 of 868 | 1037 → 1106 | 38 → 9 | +0.3481 → +0.4760 | +0.3407 → +0.3900 |
| 0 h | 30 s | 526 → 551 of 872 | 1052 → 1098 | 37 → 17 | +0.3146 → +0.4075 | +0.1716 → +0.2157 |
| 0 h | 90 s | 515 → 534 of 872 | 944 → 989 | 46 → 19 | +0.2646 → +0.3755 | +0.4156 → +0.4598 |
| 0 h | 120 s | 481 → 492 of 872 | 780 → 808 | 67 → 46 | +0.0947 → +0.1706 | +0.3307 → +0.3748 |
| 0 h | 300 s | 220 → 229 of 872 | 255 → 263 | 191 → 194 | −0.4455 → −0.4435 | +0.1942 → +0.2383 |

Five-minute waits at both steps left **194 open positions** in v7 compared with 191 in v6.
Both versions lost spendable XOR on average in that stress case. Even shorter delays materially
changed the result. The historical sample timing also affects which quotes are available.

## Reproduction

Run `yarn tsx scripts/bots/pairs-compare.ts` and `yarn tsx scripts/bots/pairs-capacity.ts` from
the repository root. Both read the nine local files in the [development manifest](smart-pairs/development.json),
covering March 1 through October 25, 2026. The [288-row results](smart-pairs-v7.csv) convert the
integer amounts to XOR at 18 decimals. The 240 v2–v6 rows matched the previous run exactly.

Start at hour index 168. Advance by 24 hours or 336 for non-overlapping starts and retain
complete 336-hour sessions. The split is September 19, 2026 at 01:00 UTC. Of the 872 starts,
728 sessions ended by the split, 52 crossed it and 92 began at or after it.
For timing checks add the offset to 168 or set both `quoteMs` and `fillMs` in `RULE` to
the delay in milliseconds when calling `preparePairReplay(series, policy)(start, rule)`.
Cached replays matched uncached `runSession` results for all 92 recent v7 starts.
All 551 v7 starts with a sale were individually present in the optimistic set. In the latest 92,
the two sets matched start for start.
