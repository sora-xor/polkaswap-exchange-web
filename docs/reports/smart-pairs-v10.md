# Smart v10 development replay

[Smart v10](../bots-smart-pairs.md#smart-v10) completed a round trip in **611 of 872** starts
at one minute per step, up from [601 in v9](smart-pairs-v9.md). Mean spendable XOR after fees
rose 2.4%. In the latest 92 starts, both completed a sale in **78**, the estimated maximum
under these assumptions. V10 added one trip. Mean cash rose 7.2% overall in those 92 and
13.1% across the 69 recent starts excluding VAL.

**A fast quote followed by a slow fill still loses cash with standard Smart.** With a one-minute
quote and a five-minute fill, v10 lost 0.37704 XOR per start. The new **Smart · slow fills**
option gained 0.08505 XOR per start while completing sales in 152 starts. The setting must be
chosen before review. It does not detect delays or switch after seeing a fill.

All results use the same development data that informed the rules, including the latest 92.
Adjacent sessions share 13 of 14 days. These results cannot establish future profitability.
The wallet review simulates immediate minimum outputs. No setting forces a sale at expiry.

## What the tables measure

Each start has 10 XOR for 14 days, including 2 XOR reserved for fees. A trip ends with a
whole-position sale. A session can sell and buy again. Fully exited means it sold and ended
without tokens. Closed ahead also requires more than 10 XOR at the end.

**Mean cash** is the average change in spendable XOR across all starts, including idle starts,
with no credit for unsold tokens. **Mean marked** adds the final pool's hypothetical minimum
sale proceeds after one more fee, floored at zero. That sale may be impossible. Cash losses
count starts below 10 spendable XOR. Distinct sale hours count a pair and an hour once.

## One minute to quote and one more to fill

Paired values show **v9 → v10**. A single value means both agree at the precision shown.

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 601 → 611 | 1181 → 1194 | 12 | 5 → 2 | +0.52449 → +0.53708 | +0.53789 → +0.54410 |
| Excluding VAL, 654 | 418 → 422 | 848 → 852 | 12 | 3 → 2 | +0.57166 → +0.57922 | +0.58365 → +0.58857 |
| Latest, 92 | 78 | 134 → 135 | 0 | 0 | +0.73158 → +0.78454 | +0.73158 → +0.78454 |
| Latest excluding VAL, 69 | 55 | 94 → 95 | 0 | 0 | +0.53924 → +0.60986 | +0.53924 → +0.60986 |
| Before split, 728 | 500 → 503 | 1013 → 1014 | 12 | 5 → 2 | +0.52646 → +0.53333 | +0.54252 → +0.54173 |
| Non-overlapping, 64 | 46 | 87 → 88 | 0 | 0 | +0.56723 → +0.58297 | +0.56723 → +0.58297 |
| Non-overlapping excluding VAL, 48 | 31 | 63 | 0 | 0 | +0.62242 → +0.63249 | +0.62242 → +0.63249 |
| Latest non-overlapping, 8 | 6 | 9 | 0 | 0 | +0.67231 → +0.74873 | +0.67231 → +0.74873 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 596 → 609 | 596 → 609 | 6 → 2 | −2.98202 | −0.10002 → 0 | 149 → 155 |
| Excluding VAL, 654 | 415 → 420 | 415 → 420 | 4 → 2 | −2.98202 | −0.10002 → 0 | 110 → 115 |
| Latest, 92 | 78 | 78 | 0 | 0 | 0 | 20 → 21 |
| Latest excluding VAL, 69 | 55 | 55 | 0 | 0 | 0 | 16 → 17 |

V10 kept all 601 prior starts with sales. Cash rose in 45 starts, fell in 16 and was unchanged
in 811. In the latest 92 it rose in 16, fell in four and was unchanged in 72. The largest
drawdown in marked value was 38.81% in both versions overall. It rose from 9.41% to 9.86%
in the latest 92. The two unsold positions followed previous completed sales.

### Where the gains came from

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 207 → 208 | 461 → 463 | 5 | 2 | +1.14577 → +1.15726 | +1.17383 → +1.18532 |
| KUSD, 218 | 198 → 201 | 368 → 370 | 7 | 1 → 0 | +0.54635 → +0.55755 | +0.55427 → +0.55755 |
| VAL, 218 | 183 → 189 | 333 → 342 | 0 | 2 → 0 | +0.38296 → +0.41067 | +0.40061 → +0.41067 |
| ETH, 218 | 13 | 19 | 0 | 0 | +0.02285 | +0.02285 |
| Latest DAI, 23 | 19 | 40 → 41 | 0 | 0 | +0.88901 → +1.08387 | +0.88901 → +1.08387 |
| Latest KUSD, 23 | 23 | 35 | 0 | 0 | +0.51210 → +0.52909 | +0.51210 → +0.52909 |
| Latest VAL, 23 | 23 | 40 | 0 | 0 | +1.30858 | +1.30858 |
| Latest ETH, 23 | 13 | 19 | 0 | 0 | +0.21662 | +0.21662 |

Six additional starts with sales came from VAL, three from KUSD and one from DAI.
VAL's share of cash gains rose from 18.3% to 19.1% overall. In the latest 92, VAL's
cash contribution stayed unchanged and its share fell from 44.7% to 41.7%. DAI and KUSD
accounted for the full recent improvement. All pairs use the same rules.

Most of the recent increase came from larger orders. At DAI hour 5275, 12 overlapping
sessions previously bought 3.67 XOR each. Eight now bought 5.87 XOR and four bought
3.62 XOR. Together that change added 3.812 XOR of the 4.873 XOR improvement across the
92 simulated accounts. The single additional trip bought DAI at hour 5340 and sold at
5367, adding 0.142 XOR. Hours are counted from the beginning of the archive. A larger
order increases exposure if the price falls or a sale cannot execute.

### How many sessions could have traded

The [capacity check](../../scripts/bots/pairs-capacity.ts) tries every eligible hour with
perfect foresight. It keeps the available history, order grid, allowances, entry cutoff,
network and pool fees, minimum outputs, pool share and actual sale impact limits. It ignores
signals and projected impact and can skip failed trades. The strategy never reads these
results. This is an optimistic bound specific to the model and recordings.

| Pair | With sale / 218 | Possible / 218 | Latest with sale / 23 | Latest possible / 23 |
| --- | ---: | ---: | ---: | ---: |
| DAI | 208 | 208 | 19 | 19 |
| KUSD | 201 | 203 | 23 | 23 |
| VAL | 189 | 215 | 23 | 23 |
| ETH | 13 | 13 | 13 | 13 |
| Total | 611 | 639 | 78 | 78 |

Excluding VAL, Smart reached 422 of 424 possible starts. Of 28 further starts, 26 would
involve VAL. Every latest start matched the capacity check individually. Ten ETH starts
lacked depth for the minimum order. Four DAI starts had no qualifying round trip.

## One minute to quote and five minutes to fill

The four cash columns are means per start. The first covers all 872, followed by the
654 excluding VAL, the latest 92 and the latest 69 excluding VAL.

| Scenario | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| v9 | 259 | 313 | 129 | 211 | −0.47202 | −0.51409 | +0.21258 | +0.27040 |
| v10 | 281 | 348 | 129 | 187 | −0.37704 | −0.42128 | +0.26441 | +0.33950 |
| Slow option | 152 | 163 | 57 | 14 | +0.08505 | +0.09340 | +0.28911 | +0.37245 |

### Standard Smart, v9 → v10

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 259 → 281 | 313 → 348 | 129 | 211 → 187 | −0.47202 → −0.37704 | +0.18242 → +0.17263 |
| Excluding VAL, 654 | 171 → 182 | 194 → 218 | 111 | 144 → 131 | −0.51409 → −0.42128 | +0.14646 → +0.14294 |
| Latest, 92 | 54 → 56 | 60 → 71 | 7 | 0 | +0.21258 → +0.26441 | +0.21258 → +0.26441 |
| Latest excluding VAL, 69 | 45 → 47 | 51 → 62 | 0 | 0 | +0.27040 → +0.33950 | +0.27040 → +0.33950 |
| Before split, 728 | 190 → 210 | 236 → 260 | 122 | 207 → 183 | −0.58291 → −0.47568 | +0.19155 → +0.17327 |
| Non-overlapping, 64 | 19 → 20 | 24 → 26 | 12 | 15 → 14 | −0.53271 → −0.48423 | +0.16777 → +0.17495 |
| Non-overlapping excluding VAL, 48 | 11 | 14 → 15 | 9 | 11 | −0.64007 → −0.62496 | +0.09794 → +0.11345 |
| Latest non-overlapping, 8 | 4 | 4 → 5 | 1 | 0 | +0.28054 → +0.38320 | +0.28054 → +0.38320 |

The normal setting added 22 starts with sales and lost none. It reduced the cash loss
while the mean including estimated liquidation value declined. Of the 187 unsold
positions, 168 were the first purchase in that session. Learning how long a trade took
after it filled could not have prevented those purchases. The capacity check at these
waits finds 440 possible starts, including 81 recent ones.

### Smart · slow fills, selected before review

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 152 | 163 | 57 | 14 | +0.08505 | +0.12357 |
| Excluding VAL, 654 | 99 | 104 | 50 | 2 | +0.09340 | +0.10357 |
| Latest, 92 | 37 | 37 | 7 | 1 | +0.28911 | +0.31445 |
| Latest excluding VAL, 69 | 28 | 28 | 0 | 1 | +0.37245 | +0.40623 |
| Before split, 728 | 115 | 126 | 50 | 13 | +0.06534 | +0.10828 |
| Non-overlapping, 64 | 13 | 14 | 6 | 1 | +0.13101 | +0.17702 |
| Non-overlapping excluding VAL, 48 | 8 | 9 | 5 | 0 | +0.14442 | +0.14442 |
| Latest non-overlapping, 8 | 3 | 3 | 1 | 0 | +0.34423 | +0.34423 |
| DAI, 218 | 63 | 68 | 10 | 1 | +0.19049 | +0.21033 |
| KUSD, 218 | 36 | 36 | 40 | 1 | +0.08969 | +0.10039 |
| VAL, 218 | 53 | 59 | 7 | 12 | +0.06002 | +0.18358 |
| ETH, 218 | 0 | 0 | 0 | 0 | 0 | 0 |
| Latest DAI, 23 | 10 | 10 | 0 | 0 | +0.70908 | +0.70908 |
| Latest KUSD, 23 | 18 | 18 | 0 | 1 | +0.40826 | +0.50960 |
| Latest VAL, 23 | 9 | 9 | 7 | 0 | +0.03912 | +0.03912 |
| Latest ETH, 23 | 0 | 0 | 0 | 0 | 0 | 0 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 151 | 151 | 42 | −2.86961 | −0.77100 | 20 |
| Excluding VAL, 654 | 98 | 98 | 23 | −2.86961 | −0.30006 | 13 |
| Latest, 92 | 37 | 37 | 8 | −2.37002 | −0.10002 | 5 |
| Latest excluding VAL, 69 | 28 | 28 | 1 | −2.37002 | −0.03912 | 4 |

The stricter entry rules kept more cash available and missed many sales. Ten overlapping
DAI purchases at hour 5280 contributed 16.31 XOR of the 74.17 XOR total cash gain across
the simulated accounts. ETH had no completed trades. The setting also trades less at
standard speed.

| Scenario | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| v9 | 601 | 1181 | 12 | 5 | +0.52449 | +0.57166 | +0.73158 | +0.53924 |
| v10 | 611 | 1194 | 12 | 2 | +0.53708 | +0.57922 | +0.78454 | +0.60986 |
| Slow option | 278 | 316 | 11 | 4 | +0.16788 | +0.14347 | +0.53778 | +0.37243 |

## Five minutes to quote and five more to fill

| Scenario | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| v9 | 203 | 211 | 102 | 7 | +0.12630 | +0.12968 | +0.44999 | +0.33440 |
| v10 | 202 | 210 | 102 | 7 | +0.13497 | +0.14125 | +0.48166 | +0.37662 |
| Slow option | 137 | 138 | 57 | 1 | +0.08475 | +0.07174 | +0.47891 | +0.37295 |

With both steps slow, standard v10 lost one DAI start with a sale compared with v9.
It earned more cash than the slow option at these waits. Ten overlapping DAI purchases
at hour 2169 accounted for 40.16 XOR of the 117.69 XOR standard v10 cash gain.

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 203 → 202 | 211 → 210 | 102 | 7 | +0.12630 → +0.13497 | +0.14989 → +0.15856 |
| Excluding VAL, 654 | 154 → 153 | 162 → 161 | 56 | 7 | +0.12968 → +0.14125 | +0.16114 → +0.17270 |
| Latest, 92 | 47 | 47 | 0 | 2 | +0.44999 → +0.48166 | +0.50652 → +0.53818 |
| Latest excluding VAL, 69 | 37 | 37 | 0 | 2 | +0.33440 → +0.37662 | +0.40977 → +0.45199 |
| Non-overlapping, 64 | 15 | 15 | 9 | 1 | +0.05285 → +0.06192 | +0.10724 → +0.11632 |

## Sensitivity to timing

Waits are minimums in seconds. Use the first recorded quote after the first wait and the
first recorded fill after the second, including equality. As in v9 the model skips an order
if either observation takes over ten minutes. A fill below the minimum fails and costs a fee.
Of 22,232 pair-hours from hour 168 onward, the archive supplies both observations in time
for 5,920 at 60 / 60, 2,220 at 60 / 300 and 1,792 at 300 / 300. Missing observations can
hide possible purchases, failed orders and exits. None of these simulations captures the
full live execution path.

All amounts below are mean changes in spendable XOR per start. Shifts move the start
hour and retain full-length sessions. The number of latest starts can change as well.

| Start shift | Quote / fill (s) | Starts | V9 cash | V10 cash | Slow option cash | V10 latest ex VAL | Slow latest ex VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 h | 30 / 30 | 872 | +0.46755 | +0.48206 | +0.16457 | +0.37017 | +0.37243 |
| 0 h | 60 / 60 | 872 | +0.52449 | +0.53708 | +0.16788 | +0.60986 | +0.37243 |
| 0 h | 90 / 90 | 872 | +0.41461 | +0.42655 | +0.16949 | +0.61426 | +0.37243 |
| 0 h | 120 / 120 | 872 | +0.21385 | +0.22952 | +0.13990 | +0.53306 | +0.37243 |
| 0 h | 180 / 180 | 872 | +0.07098 | +0.07964 | +0.07796 | +0.31182 | +0.37245 |
| 0 h | 240 / 240 | 872 | +0.07228 | +0.08095 | +0.07800 | +0.32829 | +0.37295 |
| 0 h | 270 / 270 | 872 | +0.10151 | +0.11216 | +0.10096 | +0.44273 | +0.37295 |
| 0 h | 300 / 300 | 872 | +0.12630 | +0.13497 | +0.08475 | +0.37662 | +0.37295 |
| 0 h | 330 / 330 | 872 | +0.07379 | +0.07168 | +0.00605 | +0.18710 | +0.08562 |
| 0 h | 360 / 360 | 872 | +0.02627 | +0.02601 | +0.01514 | +0.13714 | +0.03566 |
| 0 h | 300 / 60 | 872 | +0.08811 | +0.09678 | +0.08475 | +0.37662 | +0.37295 |
| 0 h | 60 / 120 | 872 | +0.38384 | +0.39988 | +0.16965 | +0.61426 | +0.37243 |
| 0 h | 60 / 180 | 872 | +0.14824 | +0.16035 | +0.12818 | +0.55604 | +0.37243 |
| 0 h | 60 / 240 | 872 | −0.19896 | −0.16732 | +0.10431 | +0.35109 | +0.37243 |
| 0 h | 60 / 270 | 872 | −0.39174 | −0.32349 | +0.10323 | +0.33950 | +0.37245 |
| 0 h | 60 / 300 | 872 | −0.47202 | −0.37704 | +0.08505 | +0.33950 | +0.37245 |
| 0 h | 60 / 330 | 872 | −0.27905 | −0.20561 | +0.03885 | +0.34002 | +0.37297 |
| 0 h | 60 / 360 | 872 | −0.20997 | −0.13617 | +0.05909 | +0.29893 | +0.37359 |
| 6 h | 60 / 60 | 872 | +0.52438 | +0.53316 | +0.17050 | +0.58015 | +0.36223 |
| 6 h | 60 / 300 | 872 | −0.46395 | −0.37118 | +0.07766 | +0.31146 | +0.36225 |
| 6 h | 300 / 300 | 872 | +0.13032 | +0.13931 | +0.08194 | +0.34275 | +0.36272 |
| 12 h | 60 / 60 | 872 | +0.51104 | +0.51591 | +0.16963 | +0.50829 | +0.35896 |
| 12 h | 60 / 300 | 872 | −0.47850 | −0.39398 | +0.08729 | +0.33183 | +0.35898 |
| 12 h | 300 / 300 | 872 | +0.12569 | +0.13514 | +0.08193 | +0.29864 | +0.35945 |
| 18 h | 60 / 60 | 868 | +0.51452 | +0.52853 | +0.16788 | +0.53093 | +0.38935 |
| 18 h | 60 / 300 | 868 | −0.47857 | −0.39351 | +0.08798 | +0.34287 | +0.38937 |
| 18 h | 300 / 300 | 868 | +0.13183 | +0.14146 | +0.08367 | +0.38948 | +0.38991 |

## Execution costs

Orders use 1 to 8 XOR in 0.01 increments, at most 12% of pool XOR. Projected sale impact
is capped at 12% and actual sale impact at 14%. Each swap pays a 0.6% pool fee on the
XOR side. Slippage is 0.5% per leg. Each submission, including a failure, costs 0.100021
XOR. Minimum proceeds less the sale fee must cover 103% of principal, purchase fee and
failed sale fees. Failed purchases reduce cash separately. After each fill the pool returns
to the recorded path. Each account runs independently.

Higher fees use 0.12502625 XOR per submission. The rival swaps 0.25% of the input
reserve in the same direction immediately before each fill. Instant minimum uses the
lowest permitted output on both legs at the respective closes. The last four columns
again give mean cash across all starts, excluding VAL, recent starts and recent starts
excluding VAL.

| Scenario | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Higher fees, 60 / 60 · v9 | 494 | 815 | 30 | 31 | +0.33398 | +0.36660 | +0.62017 | +0.41576 |
| Higher fees, 60 / 60 · v10 | 494 | 825 | 20 | 31 | +0.33720 | +0.37011 | +0.68110 | +0.49700 |
| Higher fees, 60 / 60 · Slow option | 237 | 256 | 11 | 3 | +0.15833 | +0.13472 | +0.54585 | +0.40077 |
| Higher fees, 60 / 300 · v9 | 185 | 205 | 95 | 163 | −0.37578 | −0.42690 | +0.27058 | +0.35553 |
| Higher fees, 60 / 300 · v10 | 201 | 234 | 95 | 147 | −0.30041 | −0.35365 | +0.31867 | +0.41965 |
| Higher fees, 60 / 300 · Slow option | 131 | 131 | 47 | 21 | +0.03627 | +0.03067 | +0.30451 | +0.40077 |
| Higher fees, 300 / 300 · v9 | 141 | 146 | 78 | 19 | +0.05850 | +0.05150 | +0.45824 | +0.35264 |
| Higher fees, 300 / 300 · v10 | 141 | 146 | 78 | 19 | +0.06179 | +0.05589 | +0.48677 | +0.39069 |
| Higher fees, 300 / 300 · Slow option | 94 | 94 | 48 | 8 | +0.04213 | +0.02968 | +0.49477 | +0.40135 |
| Rival, 60 / 60 · v9 | 599 | 1142 | 21 | 7 | +0.45547 | +0.49210 | +0.68061 | +0.48921 |
| Rival, 60 / 60 · v10 | 608 | 1154 | 21 | 5 | +0.46358 | +0.49400 | +0.73075 | +0.55606 |
| Rival, 60 / 60 · Slow option | 272 | 307 | 20 | 4 | +0.14435 | +0.11639 | +0.51477 | +0.35449 |
| Rival, 60 / 300 · v9 | 243 | 296 | 157 | 199 | −0.46507 | −0.54813 | +0.19277 | +0.24720 |
| Rival, 60 / 300 · v10 | 262 | 328 | 157 | 178 | −0.37720 | −0.45713 | +0.23813 | +0.30768 |
| Rival, 60 / 300 · Slow option | 140 | 151 | 66 | 17 | +0.05584 | +0.05720 | +0.27325 | +0.35451 |
| Instant minimum · v9 | 603 | 1244 | 0 | 25 | +0.37885 | +0.38859 | +0.56176 | +0.32902 |
| Instant minimum · v10 | 588 | 1143 | 0 | 66 | +0.18649 | +0.14429 | +0.55772 | +0.42494 |
| Instant minimum · Slow option | 355 | 412 | 0 | 25 | +0.09956 | +0.06122 | +0.51270 | +0.35222 |

## Reproduction and checks

Use the nine local [development files](smart-pairs/development.json) covering March 1
through October 25, 2026. Start at hour 168, advance 24 hours at a time and keep complete
336-hour sessions. For non-overlapping runs advance by 336 hours. At September 19, 2026
at 01:00 UTC, 728 starts had finished, 52 crossed the split and 92 began at or after it.

- Run `yarn tsx scripts/bots/pairs-compare.ts` for the [standard results](smart-pairs-v10.csv).
  Add `--slow-fill` for [60 / 300](smart-pairs-v10-slow-fill.csv) or `--five-minutes` for
  [300 / 300](smart-pairs-v10-five-minutes.csv). Add `--higher-fees` to any of the three.
- Run `yarn tsx scripts/bots/pairs-capacity.ts` for the capacity check with the same
  timing flags. For other timings pass `quoteMs` and `fillMs` to the replay returned by
  `preparePairReplay` and add any start shift to hour 168.

Each CSV has 480 rows with XOR amounts to 18 decimals. All 384 earlier policy rows
matched the previous comparison at each timing. The cached and direct `runSession`
results matched for both v10 settings across all 872 starts at all three main timings,
including orders, fees, missed observations and balances. The app does not consume these files.
