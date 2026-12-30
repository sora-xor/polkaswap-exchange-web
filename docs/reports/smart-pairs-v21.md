# Smart v21 on the original 872 sessions

With five-minute fills, **494 sessions completed a sale**, up from 484.
All ten added sessions closed in profit. They came from two KUSD opportunities
outside the latest 92. In the latest 92, mean cash after fees rose from
+1.67018 to **+1.70536 XOR**, with the same 79 sessions and 178 round trips.
The increase came from seven overlapping ETH sessions. VAL and DAI were
unchanged on the original five-minute history.

**The largest block still accounts for 60.64% of recent earnings**, down
from 61.92%. Removing the surrounding 13 hours before replay changed the
result from −0.20341 to **+0.68774 XOR** per recent start. One-minute
coverage stayed at 652 of 872. These overlapping sessions were also used to
develop the rules. They cannot establish future earnings.

## What changed

[Standard Smart v21](../bots-smart-pairs.md#smart-v21) confirms a sharp
break from a flat range, checks for a small rebound after a new low,
requires a discount before some repeat purchases and adjusts sale timing.
A position held across a history interruption can use a separate sale check
after two new consecutive closes. New purchases still require 48 consecutive
closes. The other presets and existing approvals keep their original rules.

Tables compare v20 → v21. Every start uses one fixed market, 10 XOR and
14 days. The budget includes a 2 XOR network fee reserve. Mean cash is the
change in spendable XOR across all starts, including idle starts and **zero
credit for unsold tokens**. The base case charges 0.100021 XOR per successful
or failed order, includes a 0.6% pool fee and allows 0.5% slippage. It retains
the 1–8 XOR order range, 12% pool share cap, 14% sale impact limit, opening
token allowance and 3% minimum projected margin. Each session independently
faces the recorded pool, so simultaneous users competing for the same quote
may receive different results.

## Five-minute fills

| Starts | With a sale | Round trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 484 → 494 | 696 → 706 | 79 → 79 | 35 → 35 | 58 → 58 | +0.39394 → +0.39892 |
| Without VAL, 654 | 335 → 345 | 505 → 515 | 61 → 61 | 10 → 10 | 29 → 29 | +0.47363 → +0.48028 |
| Latest 92 | 79 → 79 | 178 → 178 | 7 → 7 | 0 → 0 | 1 → 1 | +1.67018 → +1.70536 |
| Latest without VAL, 69 | 59 → 59 | 158 → 158 | 0 → 0 | 0 → 0 | 0 → 0 | +2.16764 → +2.21456 |
| Earlier 728 | 380 → 390 | 486 → 496 | 70 → 70 | 35 → 35 | 57 → 57 | +0.25062 → +0.25214 |
| Non-overlapping 64 | 37 → 39 | 53 → 55 | 8 → 8 | 0 → 0 | 2 → 2 | +0.50733 → +0.51078 |
| Recent non-overlapping 8 | 6 → 6 | 13 → 13 | 1 → 1 | 0 → 0 | 1 → 1 | +2.30079 → +2.30079 |

A round trip ends in a whole-position sale. Ten starts in each version
bought again and finished with an open position. Sessions with a sale and
no unsold position rose from 474 to 484. Those also finishing in profit
rose from **465 to 475**. Fees on orders rose from 150.631626 to
152.632046 XOR across the full replay. Worst cash change remained
−3.130021 XOR and maximum drawdown remained 38.81%.

| Market, 218 starts each | With a sale | Round trips | Failed orders | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 180 → 180 | 327 → 327 | 36 → 36 | 10 → 10 | +0.88489 → +0.88489 |
| KUSD | 142 → 152 | 158 → 168 | 25 → 25 | 0 → 0 | +0.50879 → +0.51387 |
| ETH | 13 → 13 | 20 → 20 | 0 → 0 | 0 → 0 | +0.02723 → +0.04208 |
| VAL | 149 → 149 | 191 → 191 | 18 → 18 | 25 → 25 | +0.15484 → +0.15484 |

The three KUSD starts buying at hour 1,679 sold at 1,722. Seven buying
at 3,001 sold at 3,175. Together they added 1.10835 XOR. The seven ETH
starts shared a lower entry price at hour 5,514. Two exited at hour
5,558, four at 5,585 and one at 5,587. They added 3.23734 XOR.
In total, 17 starts gained cash versus v20 and none lost ground.
The recent median stayed at +0.33892 XOR, maximum drawdown at 9.83%
and the eight non-overlapping recent starts saw no improvement.

## Dependence on individual blocks

Block 27,942,373 still supplied 95.13883 XOR. Recent net cash rose from
153.65611 to 156.89344 XOR. The number of distinct recent sale blocks
rose from 22 to 23. Without VAL the largest block's share fell from
63.61% to 62.26%.

| Five-minute check | Mean cash in XOR, latest 92 | Mean cash in XOR, latest 69 without VAL |
| --- | ---: | ---: |
| Subtract peak block gains, keep trades fixed | +0.63606 → +0.67125 | +0.78882 → +0.83574 |
| Replay without the peak UTC hour | +0.78946 → +0.82465 | +0.99336 → +1.04027 |
| Replay without 13 hours around the peak | −0.20341 → +0.68774 | −0.33047 → +0.85774 |

The [single-block checks](smart-pairs-v21-blocks.csv) remove each successful
buy or sale block used by either version in the latest starts, one at a time.
Each check rebuilds the closes, quotes and fills for all four markets.
With five-minute fills, v21 gained cash over v20 in 45 of 47 checks,
tied when 27,993,473 was absent and trailed by 0.00217 XOR per recent
start when 28,095,973 was absent. All 47 checks stayed positive with
and without VAL. Each version left one position open when 27,818,373
or 28,095,973 was missing. The other 45 checks had no open position.
Removing the largest block gave the same result as removing its full UTC hour.

The execution checks do not capture every quote that triggers a trade.
In a separate test, removing **quote block 28,072,873** reduced v21 from
178 to 164 recent trips and v20 from 178 to 171. Mean cash was +1.59234
versus +1.61485 XOR for v20. The ETH gain depends on that quote.

## Missing market history

The [interruption checks](smart-pairs-v21-interruptions.csv) compare each
version on identical eligible starts. The column `omittedHours` gives the
number of consecutive UTC hours centered on the indicated block. A zero
removes only that block. Every run rebuilds the series from the remaining
observations. Sessions without an opening pool cannot start.

Between 07:00 and 19:59 UTC on October 7, realized gains were unchanged at
103.98324 XOR. Their share of net cash fell from 67.67% to 66.28%. Keeping
the trades fixed but subtracting those gains leaves +0.53992 versus +0.57511
XOR per recent start.

Removing those 13 hours before replay is more demanding. It also interrupts
the 48-hour history and removes exit opportunities. V20 ended with 15 open
positions. V21 closed all of them after observations resumed. It kept 79
starts with a sale and completed 161 trips. The sale still needs an executable quote.

Removing three, seven or nineteen hours around the peak left v21 with zero
recent positions open and mean cash of +0.76018, +0.81181 and +0.65433 XOR
respectively. Longer outages also remove opening observations. Excluding the
same unavailable starts from both versions, a 25-hour outage left 88 starts
and zero open positions in v21. A 49-hour outage left 84 starts and six
positions open in both versions. These are separate sensitivity checks.
The original 872 and latest 92 comparisons exclude no starts.

## One-minute fills

| Starts | With a sale | Round trips | Failed orders | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,371 → 1,371 | 3 → 3 | +0.68142 → +0.68281 |
| Without VAL, 654 | 434 → 434 | 965 → 965 | 3 → 3 | +0.74433 → +0.74619 |
| Latest 92 | 82 → 82 | 211 → 211 | 0 → 0 | +1.64528 → +1.65859 |
| Latest without VAL, 69 | 59 → 59 | 166 → 166 | 0 → 0 | +1.73950 → +1.75724 |

All sessions with sales closed in profit in both versions. Five ETH starts
gained 1.22402 XOR in total and five KUSD starts lost 0.00944 XOR relative
to v20. V21 improved mean recent cash in all 62 individual execution-block
omissions, with and without VAL.

The [historical capacity search](smart-pairs-v14.md#how-much-coverage-was-possible)
found at most 652 starts with one-minute fills under these market, order and
execution limits. The other 220 starts comprise 205 ETH, 14 KUSD and one DAI.
The separate five-minute bound is 635 overall and 425 outside VAL. That
leaves up to 141 more possible starts, including 80 outside VAL. In the
latest 92, v21 reached all 59 feasible non-VAL starts. The three remaining
feasible starts were VAL. This search uses future observations and cannot
serve as an entry signal.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 417 → 427 | 593 → 603 | 54 → 54 | +0.29727 → +0.30244 | +1.67287 → +1.70806 |
| Six-minute fills | 321 → 331 | 469 → 480 | 70 → 69 | +0.19047 → +0.19710 | +1.60344 → +1.65171 |
| Five minutes each for quote and fill | 219 → 219 | 284 → 284 | 3 → 3 | +0.28056 → +0.28056 | +1.78732 → +1.78732 |
| Five-minute fill with competition | 464 → 474 | 656 → 666 | 36 → 36 | +0.34619 → +0.35079 | +1.56518 → +1.59931 |
| Five-minute fill with 25% higher fees | 345 → 345 | 464 → 465 | 49 → 49 | +0.29734 → +0.30131 | +1.68420 → +1.72190 |
| Competition and higher fees | 339 → 339 | 416 → 417 | 53 → 53 | +0.24062 → +0.24444 | +1.28914 → +1.32533 |
| Five-minute fill, starts 12 hours later | 481 → 491 | 693 → 704 | 38 → 38 | +0.37571 → +0.38019 | +1.65211 → +1.68135 |
| Five-minute fill capped at quote | 482 → 492 | 620 → 630 | 54 → 54 | +0.25785 → +0.26283 | +0.63275 → +0.66794 |

At 270, 285, 315 and 330 seconds to fill, both coverage and mean cash
improved across 872 starts. At six minutes one additional recent ETH
position closed, leaving none open in the latest 92. Capping favorable
fills at quoted output still left 16 recent positions open at five minutes.
With that cap and six-minute fills the full mean rose from +0.05051 to
+0.05696 XOR and open positions fell from 93 to 92.

Higher fees matter. At five minutes with fees up 25%, the ten additional
starts disappeared. At one minute with fees up 25%, starts with a sale
fell from 509 to 503 and trips from 948 to 943. Mean cash still rose
from +0.47022 to +0.47169 XOR. Both versions left 38 positions open.

## Reproduction

The [comparison CSV](smart-pairs-v21.csv) uses all 16,390 observations from
the nine files in the [development manifest](smart-pairs/development.json).
Each pair starts at hour 168 and advances 24 hours per 336-hour session.
Adjacent starts share 13 days. The latest 23 starts per market begin on or
after September 19, 2026 at 01:00 UTC. The earlier subset excludes the 52
sessions straddling that split. Non-overlapping samples advance 336 hours
and restart at the split for the recent group. Shifted samples also shift
the split. Depth rows select one eligible market per date by opening XOR
reserve and are separate from fixed-pair results.

Use the first observation after each configured wait, within ten minutes
of the preceding step. The normal quote wait is one minute. Monitored orders
allow ten seconds to sign. The 310-second case includes the lead time on
timed purchases too. Competition takes 0.25% of the pool's XOR first.
For nearby waits set `fillMs` in `preparePairReplay` to 270000, 285000,
315000 or 330000. For `omit13h`, exclude rows within six UTC hour indices
of block 27,942,373 inclusive before calling `buildSeries`. Aggregate each
sample with `pairResults`. Values shown here round to five decimal places.

```sh
yarn tsx scripts/bots/pairs-compare.ts --signing-study
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-height=27942373
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-height=28072873
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-hour-of=27942373
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --cap-improvement
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill-plus-signing
yarn tsx scripts/bots/pairs-compare.ts --signing-study --six-minute-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --five-minutes
yarn tsx scripts/bots/pairs-capacity.ts --intrahour
yarn tsx scripts/bots/pairs-capacity.ts --intrahour --slow-fill
```
