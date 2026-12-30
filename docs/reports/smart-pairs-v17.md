# Smart v17 on the original 872 sessions

With a one-minute quote and a five-minute fill, **463 sessions completed a sale**, up
from 454. All nine additional starts bought DAI on the same block. Round trips rose
from 637 to 660 and mean spendable XOR after fees rose from +0.30585 to +0.35503.
Fully exited sessions that finished ahead rose from 415 to 437. Failed orders fell
from 100 to 98 and unsold positions from 50 to 37.

**The two main limits remain.** One-minute coverage stayed at 652 of 872. In the
latest 92 five-minute sessions, coverage stayed at 78 and the largest payout block
still supplied 69.5% of net cash, down from 70.4%. All six additional recent trips
were DAI. They survived removal of the largest payout hour, but depended on an
earlier sale opportunity. A competing order erased the recent advantage.

## What changed

[Standard Smart v17](../bots-smart-pairs.md#smart-v17) waits for another quote on
some sharp moves, checks late sales after a purchase crossed the hour and can skip a
repeat buy in a falling market following a delayed sale. The separate slow-fill preset
and existing approvals keep their rules. The new choice to compare price impact
before approval is measured separately below. No fixed-market replay switches pairs.

The tables compare **v16 → v17**. A single number indicates no change. A trip is a
whole-position sale following a purchase. A session can complete a sale and later end
with an unsold position. Mean cash is the change in spendable XOR per start, including
idle sessions, with no credit for remaining tokens. Every submitted order, including
failures, costs 0.100021 XOR. The pool fee is 0.6% on the XOR side. Each independent
14-day start has 10 XOR including 2 XOR for fees. Both versions use 1 to 8 XOR orders,
a 12% pool share cap, a 14% sale impact cap, the reviewed token limit, 0.5% slippage
and the existing 3% minimum projected margin.

The [development archive](smart-pairs/development.json) has 16,390 blocks across
nine files. There are 218 daily starts per market. The latest 23 per market begin on
or after September 19, 2026 at 01:00 UTC. Another 728 finish by the split and 52
straddle it. Adjacent starts share 13 days of prices. Each replay uses the same
recorded liquidity independently. These data informed the rules and are unsuitable
for estimating future returns or the capacity of many simultaneous bots.

## Five-minute fills

| Starts | With sale | Trips | Failed orders | Unsold | Cash losses | Mean cash |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 454 → 463 | 637 → 660 | 100 → 98 | 50 → 37 | 96 → 82 | +0.30585 → +0.35503 |
| Excluding VAL, 654 | 306 → 315 | 447 → 470 | 82 → 80 | 20 → 12 | 62 → 53 | +0.37109 → +0.42207 |
| Latest 92 | 78 | 163 → 169 | 7 | 0 | 1 | +1.46815 → +1.48799 |
| Latest excluding VAL, 69 | 58 | 143 → 149 | 0 | 0 | 0 | +1.89828 → +1.92473 |
| Before split, 728 | 351 → 360 | 445 → 459 | 91 → 89 | 50 → 37 | 95 → 81 | +0.17211 → +0.22720 |
| Non-overlapping, 64 | 35 | 48 → 50 | 10 | 1 → 0 | 6 → 5 | +0.43016 → +0.48587 |
| Non-overlapping excluding VAL, 48 | 22 | 33 → 35 | 7 | 1 → 0 | 5 → 4 | +0.45055 → +0.52483 |
| Latest non-overlapping, 8 | 6 | 11 → 12 | 1 | 0 | 1 | +2.19546 → +2.23347 |

Of 872 matched starts, 38 ended with more cash and 834 with the same cash. All nine
newly active starts closed ahead, including one that paid a failed order fee.
The number of distinct market and sale-hour combinations rose from 75 to 78 overall
and from 18 to 20 in the latest group. Across markets the latest 169 sales used
only 17 distinct fill times, up from 15. The worst cash change across all 872
remained −3.130021 XOR and the maximum drawdown stayed at 38.81%. Total network
fees across the independent starts rose from 142.429904 to 145.530555 XOR.

| Market | With sale | Trips | Failed orders | Unsold | Mean cash |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 170 → 179 | 295 → 318 | 42 → 40 | 18 → 10 | +0.64081 → +0.79376 |
| KUSD | 124 | 133 | 40 | 2 | +0.44847 |
| ETH | 12 | 19 | 0 | 0 | +0.02400 |
| VAL | 148 | 190 | 18 | 30 → 25 | +0.11011 → +0.15391 |
| Latest DAI | 23 | 92 → 98 | 0 | 0 | +3.28210 → +3.36143 |

## One-minute fills

| Starts | With sale | Trips | Failed orders | Unsold | Mean cash |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 652 | 1,362 | 8 | 0 | +0.67310 → +0.67488 |
| Excluding VAL, 654 | 434 | 956 | 8 | 0 | +0.73335 → +0.73573 |
| Latest 92 | 82 | 208 | 0 | 0 | +1.58325 → +1.60020 |
| Latest excluding VAL, 69 | 59 | 163 | 0 | 0 | +1.65679 → +1.67940 |

Seven DAI starts ended with more cash. The other 865 were unchanged. The earlier
[hindsight search](smart-pairs-v14.md#how-much-coverage-was-possible) found at most
652 one-minute starts with a feasible sale under its fixed-market, quote, size and
margin assumptions. Of 220 inactive starts, 205 were ETH, 14 KUSD and one DAI.
At five minutes the same search found 635 feasible starts. Smart still misses 172
of those potential opportunities by count. Hindsight cannot select a trade in advance.

## How much depends on one observation?

Block 27,942,373 on October 7 at 13:26:06 UTC generated 95.13883 XOR of realized
gains across overlapping recent five-minute starts in both versions. The comparison
script groups gains by fill timestamp across markets. The share divides the largest
group by total net cash. Subtracting that group leaves every other trade, unsold
position and failed purchase fee in place.

| Latest starts | Largest block share | Mean cash excluding its gains |
| --- | ---: | ---: |
| Five minutes | 70.4% → 69.5% | +0.43404 → +0.45387 |
| Five minutes excluding VAL | 72.6% → 71.6% | +0.51946 → +0.54590 |
| One minute | 38.4% → 38.0% | +0.97561 → +0.99256 |
| One minute excluding VAL | 48.9% → 48.2% | +0.84660 → +0.86921 |

A second test removes observations across all markets before rebuilding prices.
Replacement trades are possible. The payout hour includes all seven observations
from 13:00 to 14:00 UTC. The previously shared October 11 purchase was 27,993,473.

| Five-minute rerun | With sale | Trips | Mean cash |
| --- | ---: | ---: | ---: |
| All without the payout hour | 454 → 463 | 637 → 660 | +0.21426 → +0.26345 |
| Latest without the payout hour | 78 | 163 → 169 | +0.60008 → +0.61992 |
| Same, excluding VAL | 58 | 143 → 149 | +0.74085 → +0.76730 |
| Latest without that hour and 27,993,473 | 73 | 139 → 145 | +0.51027 → +0.53011 |
| Same, excluding VAL | 53 | 119 → 125 | +0.62111 → +0.64755 |
| All without 26,704,678 | 454 | 637 → 651 | +0.30585 → +0.35000 |
| All without the payout hour, 26,704,678 and 27,786,520 | 454 | 634 → 639 | +0.21327 → +0.25455 |
| Same, excluding VAL | 306 | 444 → 449 | +0.24765 → +0.28809 |
| Latest excluding VAL with the same removals | 58 | 140 | +0.72830 → +0.73052 |

The 23 additional completed purchases came from three DAI blocks. Five were from
25,643,566, nine from 26,704,678 and nine from 27,786,520. The middle group accounts
for the entire gain in active sessions. Six of the last group were recent starts.

The [individual block tests](smart-pairs-v17-blocks.csv) remove each successful
buy or sale block used by either version in the latest 92, one at a time.

- At five minutes, v17 improved net cash in 36 of 38 omissions and tied in two.
  Removing purchase 27,756,562 or sale 27,781,956 erased the improvement.
  Removing either of those or purchase 27,786,520 erased the six extra trips.
- At one minute, v17 improved cash in 60 of 61 omissions, tying on 28,014,473.
  Trips matched throughout. At both delays, the comparisons excluding VAL gave
  the same counts of wins and ties. Coverage, failures, unsold positions and cash
  loss counts matched between versions for each individual omission.

## Sensitivity to execution

| Scenario across 872 starts | With sale | Trips | Failed orders | Unsold | Mean cash | Latest mean cash excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 270 s fill | 504 | 775 → 776 | 132 | 48 → 40 | +0.29216 → +0.32155 | +1.89828 → +1.92473 |
| 285 s fill | 466 → 475 | 679 → 693 | 112 → 110 | 54 → 42 | +0.27250 → +0.31741 | +1.89828 → +1.92473 |
| 310 s including signing | 375 → 384 | 523 → 546 | 115 | 69 → 56 | +0.20744 → +0.25672 | +1.89918 → +1.92832 |
| 315 s fill | 344 → 354 | 498 → 517 | 116 | 79 → 74 | +0.16609 → +0.18615 | +1.89918 → +1.92832 |
| 330 s fill | 285 → 299 | 417 → 439 | 128 → 126 | 81 → 78 | +0.09577 → +0.11373 | +1.89425 → +1.91016 |
| 360 s fill | 267 → 281 | 394 → 416 | 128 → 126 | 75 → 72 | +0.11964 → +0.13759 | +1.85366 → +1.86957 |
| 300 s quote and fill | 212 | 265 → 266 | 91 | 4 → 3 | +0.25767 → +0.26353 | +1.86060 → +1.87447 |
| 300 s fill, strict hour | 379 → 388 | 528 → 546 | 115 | 123 → 118 | +0.01144 → +0.03062 | +1.89828 → +1.92473 |
| 300 s fill, competing order | 434 → 443 | 607 → 621 | 139 → 137 | 51 → 38 | +0.26389 → +0.30934 | +1.80563 |
| 300 s fill, fee up 25% | 328 → 337 | 427 → 450 | 88 → 86 | 59 → 51 | +0.24033 → +0.27812 | +2.05453 → +2.07773 |
| 300 s fill, both stresses | 322 → 331 | 388 → 402 | 114 → 112 | 63 → 55 | +0.19039 → +0.22479 | +1.59766 |
| 300 s fill, starts 12 hours later | 453 → 463 | 637 → 660 | 102 → 100 | 54 → 40 | +0.28417 → +0.33564 | +1.88032 → +1.90235 |

The quote wait is 60 seconds unless indicated. The replay uses the first eligible
recorded fill after the stated wait, with a ten-minute limit. Monitored orders need
ten seconds to sign inside the wait. The 310-second case also charges ten seconds
against timed buy deadlines. Strict hour requires signing before the next hour even
for monitored sales. A competing order takes 0.25% of pool XOR before every fill.
At six minutes, removing both the payout hour and 27,993,473 leaves mean cash outside
VAL at +0.02634 XOR, up from +0.00270. The instant minimum-output simulation at the
hourly close misses intrahour trades. Both versions give 604 active starts, 1,203
sales, 77 unsold positions and +0.21215 XOR mean cash there.

Using local booking time for the reentry check would change the results. In a
sensitivity run with two extra minutes until the sale receipt was recorded, the
one-minute trip count fell from 1,362 to 1,339. Live v17 therefore uses the sale's
verified block timestamp for this check. The normal cooldown still runs from local
settlement. Missing or inconsistent timing evidence prevents reentry.

## Optional market comparison

The price-impact comparison lets a user choose another pair before approval.
The following illustration takes one start per date. It selects the eligible
market with the largest opening XOR reserve, a proxy for the lowest buy impact at
the same 1 XOR size and pool fee. The available records assume a quote for each
market. A live comparison may omit a stale, unsupported or unavailable quote.
The user still has to select and review a pair. Applying the same choice to v16
shows what a user could already have selected manually.

| Distinct starts | With sale | Trips | Failed orders | Unsold | Mean cash |
| --- | ---: | ---: | ---: | ---: | ---: |
| One minute, 218 | 217 | 557 | 5 | 0 | +1.36336 → +1.37052 |
| Five minutes, 218 | 172 → 181 | 302 → 325 | 44 → 42 | 16 → 8 | +0.71412 → +0.86707 |
| Five minutes excluding VAL, 218 | 170 → 179 | 295 → 318 | 42 → 40 | 18 → 10 | +0.64081 → +0.79376 |
| Latest five minutes, 23 | 23 | 92 → 98 | 0 | 0 | +3.28210 → +3.36143 |

The proxy picked DAI on 207 dates and VAL on 11. With VAL excluded it chose DAI
on all 218. All 23 latest choices were DAI, with 63.4% of v17 cash from the same
payout block. This comparison concentrates exposure in one market. Its results
are separate from the 872 fixed-market starts.

## Reproduction

The [comparison CSV](smart-pairs-v17.csv) contains 556 rows in XOR. Use Node 26
and the original development manifest. The following commands emit base units.
Compare `pair-v16` and `pair-v17` within the same scenario and start group.

```sh
yarn tsx scripts/bots/pairs-compare.ts --signing-study
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill-plus-signing
yarn tsx scripts/bots/pairs-compare.ts --signing-study --six-minute-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --five-minutes
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --strict-hour
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --higher-fees
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-hour-of=27942373
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-height=26704678
```

Substitute each height and delay from the block CSV for single omissions.
For joint omissions, filter the indicated heights and UTC hour before calling
`buildSeries`. Use `preparePairReplay` from index 168 every 24 hours with 336
hours remaining and split at 4848. Shift both indices by 12 for later starts.
Non-overlapping starts advance 336 hours, restarting at the split for the recent
group. For nearby delays override `fillMs` with the specified number of seconds
times 1,000. For the optional depth comparison group by opening index, exclude
markets where 1 XOR exceeds 12% of opening pool XOR, then take the largest
opening XOR balance. Filter out VAL before selection for the restricted group.
Compute each subset independently with `pairResults`. No live orders were sent.
