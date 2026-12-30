# Smart Active pullback replay

[Smart Active v4](../bots-smart-pairs.md#smart-active) completed **957 round trips in 872 starts**, up from
675 under [v3](smart-pairs-active.md). Across the latest 92 starts, completed round trips rose from **42 to
94**. Mean cash change after fees improved from **−0.9390 to +0.2758 XOR** in those 92 sessions. Five of
them ended with unsold tokens, down from 40.

These are development simulations. We used the same history, including the latest 92 starts, to compare
many entry filters, rebound estimates, sizes and exits. The results can overstate future performance.
There is no independent test of this rule. The original one-time test applies only to v1.

## Results per 14-day session

Every run started with 10 XOR, including 2 XOR reserved for network fees. A round trip requires a filled
purchase and sale of the whole position. **Cash** measures the actual change in simulated XOR, deducting
the full cost of unsold tokens. **Net** also values those tokens at the last pool's minimum sale proceeds
less a network fee, floored at zero. That sale might not be possible. All means include idle and losing runs.

| Starts | Version | Round trips | Sessions with a sale | Distinct sale hours by pair | Still holding | Mean cash XOR | Mean net XOR | Median net XOR |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Daily, 872 | v3 | 675 | 397 | 73 | 74 | +0.1130 | +0.3126 | 0 |
| Daily, 872 | v4 | 957 | 454 | 96 | 52 | +0.2491 | +0.3758 | 0 |
| Latest daily, 92 | v3 | 42 | 36 | 10 | 40 | −0.9390 | +0.1303 | 0 |
| Latest daily, 92 | v4 | 94 | 61 | 10 | 5 | +0.2758 | +0.4164 | +0.2136 |
| Non-overlapping, 64 | v3 | 53 | 30 | 53 | 5 | +0.1111 | +0.3368 | 0 |
| Non-overlapping, 64 | v4 | 73 | 35 | 73 | 3 | +0.2870 | +0.4046 | +0.0164 |
| Latest non-overlapping, 8 | v3 | 4 | 3 | 4 | 3 | −0.7910 | +0.0510 | 0 |
| Latest non-overlapping, 8 | v4 | 7 | 5 | 7 | 1 | +0.1258 | +0.3817 | +0.1789 |

The daily windows overlap by 13 days. Multiple hypothetical users can sell on the same rebound. Counting
each market and sale hour once gives only **10** recent sale hours for both rules. More v4 sessions caught
those moves. There were still 418 starts without a completed trade overall, including 31 of the latest 92.
The non-overlapping windows remove repeated dates within each market. All four markets share XOR.

Across daily starts, v4 gained in 430 sessions, lost in 51 and finished flat in 391. The latest 92 had
58 gains, 3 losses and 31 flat results. The largest loss rose from 1.1693 to 1.2934 XOR, both on VAL.
Maximum drawdown fell from 39.88% to 38.81%. The worst recent result improved from −1.0058 to
−0.0765 XOR. More orders consumed more fees. Failed orders rose from 58 to 96, and total network fees
across the repeated simulations rose from 148.2311 to 206.2433 XOR.

## Which markets improved

Each market had 218 daily starts, including 23 recent ones. The arrows show v3 followed by v4.

| Pair against XOR | All round trips | All mean net XOR | All mean cash XOR | Recent round trips | Recent mean net XOR | Recent mean cash XOR | Recent unsold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI | 307 → 382 | +0.7242 → +0.8030 | +0.4916 → +0.5961 | 3 → 30 | −0.3607 → +0.2099 | −1.6092 → +0.0409 | 12 → 1 |
| KUSD | 155 → 291 | +0.2561 → +0.4275 | +0.1510 → +0.3635 | 10 → 15 | −0.1450 → +0.0964 | −0.9795 → −0.1617 | 11 → 3 |
| VAL | 212 → 266 | +0.2903 → +0.2545 | +0.0167 → +0.0326 | 28 → 31 | +1.2205 → +1.1857 | +0.7978 → +1.1857 | 5 → 0 |
| ETH | 1 → 18 | −0.0204 → +0.0183 | −0.2073 → +0.0040 | 1 → 18 | −0.1936 → +0.1736 | −1.9652 → +0.0383 | 12 → 1 |

Recent cash gains depended on VAL. Excluding VAL, the other three markets averaged **−0.0275 XOR** in
cash per recent v4 start. VAL's own mean net result declined in both periods. ETH had 205 flat sessions
out of 218 and only two distinct sale hours under v4. KUSD still ended with less cash on average recently.

## Execution and timing checks

Each swap uses the direct pool, its price impact, a 0.6% XOR-side pool fee, a 0.5% slippage limit and
a 0.100021 XOR network fee even if the order fails. There is one decision per completed hour. The
recorded simulation waits at least one minute for a quote, then at least another minute for a fill.
It skips an order when either wait exceeds ten minutes. The archive has uneven coverage. The replay
recorded 287 late signals under v4 and 71 under v3 across the daily starts. The model assumes the
pool returns to its recorded path after each swap. It does not simulate multiple users trading together.

| Fill assumption | Starts | Round trips v3 → v4 | Mean cash XOR v3 → v4 | Mean net XOR v3 → v4 |
| --- | --- | ---: | ---: | ---: |
| Competing trade first | All 872 | 653 → 902 | +0.0605 → +0.1485 | +0.2635 → +0.3134 |
| Competing trade first | Latest 92 | 41 → 93 | −1.0021 → +0.1976 | +0.1037 → +0.3798 |
| Minimum output at close | All 872 | 691 → 1,035 | +0.0990 → +0.1837 | +0.3061 → +0.3495 |
| Minimum output at close | Latest 92 | 44 → 84 | −0.9936 → −0.3780 | +0.1130 → +0.2864 |

The competitor trades 0.25% of the input reserve in the same direction before each fill. The minimum
scenario fills at the lowest accepted output at the hourly close and removes quote delays and missed
orders. In that scenario v4 left 20 positions open in the latest 92 and lost cash on average. Neither
scenario bounds losses in live trading.

As a timing check, moving all daily starts later by 6, 12 and 18 hours respectively yielded 956, 953
and 947 v4 round trips, versus 670, 667 and 664 with v3. Recent v4 mean cash changes were +0.3000,
+0.2021 and +0.1701 XOR. The 18-hour shift left 868 full sessions and 88 recent ones. These shifts
reuse the development data.

## Reproduction

Run `yarn tsx scripts/bots/pairs-compare.ts` from the repository root. It reads the nine local files in
[the development manifest](smart-pairs/development.json), covering March 1 through October 25, 2026.
It returns integer XOR base units. The [comparison CSV](smart-pairs-pullback.csv) converts those amounts
to XOR with 18 decimals. It includes standard Smart v2, Active v3 and Active v4. The `later-<symbol>`
rows isolate each market in the latest slice.

The first start is hour index 168. Advance 24 hours for daily starts and 336 hours for non-overlapping
starts, keeping complete windows only. The recent slice starts September 19 at 01:00 UTC. The 728 early
sessions end by the split. The remaining 52 sessions cross it and count only in the full period.
The eight recent non-overlapping sessions start at the split and 336 hours later. For the timing check,
add the indicated hours to index 168 while keeping the split and final observation fixed.
