# Smart v18 on the original 872 sessions

At a five-minute fill delay, **475 sessions completed a sale**, up from 463.
Eleven of the 12 additions came from markets other than VAL. The latest 92
starts gained six round trips and +0.04744 XOR per start after fees. **One block
still supplied 67.35% of recent net cash**, down from 69.50%. Its payout was
unchanged. The gains elsewhere survived removing any single successful trade
block in that group.

At one-minute fills, coverage **stayed at 652 of 872**. There was one extra
round trip. Even a search allowed to choose trades in hindsight found no
additional start with a viable round trip under the same trading limits.

## What changed

[Standard Smart v18](../bots-smart-pairs.md#smart-v18) waits for a live discount
after a sharp drop from two equal closes, confirms selected first entries,
limits paid retries and can re-enter a narrow decline after a rising close.
It also asks for a higher sale price after a sustained high. Earlier approvals
retain their rules. The separate slow-fill preset is unchanged. All delays
below apply to **standard Smart**.

Every row compares v17 → v18 on the same starts. A trip is a purchase followed
by a whole-position sale. A session can complete a trip and then end holding
another lot. Cash is the mean change in spendable XOR including idle starts,
with **zero credit for unsold tokens**. The 14-day budget is 10 XOR including
2 XOR for network fees. Each submitted order costs 0.100021 XOR, including
failures. The simulation applies the 0.6% pool fee, price impact and 0.5%
slippage. The order range of 1–8 XOR, 12% pool share limit, 14% sale impact
limit, approved token allowance and 3% minimum projected margin are unchanged.

## Five-minute fills

| Group | Sessions with a sale | Trips | Failed orders | Unsold | Cash losses | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 463 → 475 | 660 → 677 | 98 → 90 | 37 → 35 | 82 → 74 | +0.35503 → +0.36884 |
| Without VAL, 654 | 315 → 326 | 470 → 486 | 80 → 72 | 12 → 10 | 53 → 45 | +0.42207 → +0.44017 |
| Latest 92 | 78 → 79 | 169 → 175 | 7 → 7 | 0 → 0 | 1 → 1 | +1.48799 → +1.53543 |
| Latest without VAL, 69 | 58 → 59 | 149 → 155 | 0 → 0 | 0 → 0 | 0 → 0 | +1.92473 → +1.98798 |
| Before the split, 728 | 360 → 371 | 459 → 470 | 89 → 81 | 37 → 35 | 81 → 73 | +0.22720 → +0.23774 |
| Non-overlapping, 64 | 35 → 36 | 50 → 51 | 10 → 9 | 0 → 0 | 5 → 4 | +0.48587 → +0.49175 |
| Latest non-overlapping, 8 | 6 → 6 | 12 → 12 | 1 → 1 | 0 → 0 | 1 → 1 | +2.23347 → +2.23664 |

Fully exited sessions ending ahead rose from 437 to 449. Of the 872
matched starts, 41 ended with more spendable XOR and 831 with the same amount.
Total simulated network fees rose from 145.530555 to 147.931059 XOR.
The worst cash change stayed at −3.130021 XOR and maximum drawdown at 38.81%.

| Market, 218 starts each | With a sale | Trips | Failures | Unsold | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: | ---: |
| DAI | 179 → 179 | 318 → 323 | 40 → 40 | 10 → 10 | +0.79376 → +0.80365 |
| KUSD | 124 → 134 | 133 → 143 | 40 → 32 | 2 → 0 | +0.44847 → +0.49011 |
| ETH | 12 → 13 | 19 → 20 | 0 → 0 | 0 → 0 | +0.02400 → +0.02675 |
| VAL | 148 → 149 | 190 → 191 | 18 → 18 | 25 → 25 | +0.15391 → +0.15484 |

The 12 additional active starts used only four buy blocks. Seven KUSD starts
bought at 25,658,743 and three at 26,464,698. One VAL start bought at
27,350,154 and one ETH start at 27,993,473. The new ETH start and five DAI
re-entries account for all six extra recent trips. Those DAI trades share
a purchase at 27,938,673 and an exit at 27,941,523, before the largest
payout. Later KUSD sales also improved proceeds. The 175 recent sales used
19 distinct fill times, up from 17.

## Dependence on the largest block

Block 27,942,373 supplied 95.13883 XOR of realized gains across overlapping
recent starts in both versions. Its share of recent net cash fell from
69.50% to 67.35%, or 71.64% to 69.36% excluding VAL. The denominator includes
all failed fees and unsold principal. Across all 872, its share fell from
30.73% to 29.58%.

| Latest five-minute starts | All 92, mean XOR | Without VAL, mean XOR |
| --- | ---: | ---: |
| Subtract that block's gains, hold all trades fixed | +0.45387 → +0.50131 | +0.54590 → +0.60916 |
| Remove its entire UTC hour and trade again | +0.61992 → +0.66736 | +0.76730 → +0.83056 |
| Also omit buys at 27,938,673 and 27,993,473 | +0.53011 → +0.55648 | +0.64755 → +0.68272 |

The last two cases remove observations across every market before rebuilding
the series, so replacement trades can occur. With all three exclusions the
latest non-VAL runs still made 130 trips versus 125, with the same 53 starts
completing a sale.

The [block-by-block results](smart-pairs-v18-blocks.csv) omit each distinct
successful purchase or sale fill observed under either version in the latest
92, one at a time. All 41 five-minute comparisons improved by at least one
trip and +0.02400 XOR per start. Excluding VAL, the minimum increase was
+0.03200 XOR. Coverage improved in 40 comparisons and tied when 27,993,473
was removed. All 61 one-minute comparisons improved mean cash, with trips
up in 59 and unchanged in two. This checks individual observations. A whole
market regime can still account for many correlated results.

## One-minute fills and available liquidity

| Group | With a sale | Trips | Failures | Mean cash in XOR |
| --- | ---: | ---: | ---: | ---: |
| All 872 | 652 → 652 | 1,362 → 1,363 | 8 → 6 | +0.67488 → +0.67574 |
| Without VAL, 654 | 434 → 434 | 956 → 957 | 8 → 6 | +0.73573 → +0.73676 |
| Latest 92 | 82 → 82 | 208 → 209 | 0 → 0 | +1.60020 → +1.60482 |
| Latest without VAL, 69 | 59 → 59 | 163 → 164 | 0 → 0 | +1.67940 → +1.68554 |

Both versions ended all standard one-minute sessions flat or ahead in cash
with no unsold positions. The [hindsight search](smart-pairs-v14.md#how-much-coverage-was-possible)
allows any eligible intrahour quote and ignores entry and exit signals.
Of 220 idle starts, 183 were ETH runs without even one timely quote and fill
where the quote could support a 1 XOR buy inside the pool-share limit. The other
37 lacked a qualifying round trip. At five minutes the search found room for
635 starts, including 82 recent and 59 recent outside VAL. Smart reached
475, 79 and 59 respectively. The gap of 160 across all starts is room for
further investigation. The search uses future observations and cannot serve
as a trading rule.

## Execution sensitivity

| Assumption | With a sale, 872 | Trips | Unsold | Mean XOR, 872 | Mean XOR, latest 92 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Five minutes plus ten seconds signing | 384 → 405 | 546 → 572 | 56 → 54 | +0.25672 → +0.27341 | +1.49068 → +1.53813 |
| Six-minute fills | 281 → 302 | 416 → 442 | 72 → 70 | +0.13759 → +0.15376 | +1.44350 → +1.49035 |
| Five minutes for both quote and fill | 212 → 212 | 266 → 271 | 3 → 3 | +0.26353 → +0.26600 | +1.62884 → +1.65228 |
| Five-minute fills with competing order | 443 → 455 | 621 → 638 | 38 → 36 | +0.30934 → +0.32244 | +1.39287 → +1.43647 |
| Five-minute fills and 25% higher fees | 337 → 345 | 450 → 458 | 51 → 49 | +0.27812 → +0.28836 | +1.59231 → +1.61627 |
| Both competition and higher fees | 331 → 339 | 402 → 410 | 55 → 53 | +0.22479 → +0.23466 | +1.22590 → +1.24848 |
| Five-minute fills, starts 12 hours later | 463 → 474 | 660 → 676 | 40 → 38 | +0.33564 → +0.34912 | +1.47314 → +1.51735 |
| Five-minute fills capped at quotes | 455 → 473 | 571 → 601 | 62 → 54 | +0.19924 → +0.23771 | +0.26148 → +0.54496 |

Capping favorable fills keeps the recorded execution time, adverse price
moves and failed fees. Cash remains sensitive to better fills. The latest
capped runs left 16 positions open, down from 22. Across all starts with
six-minute fills capped, mean cash rose from −0.01910 to +0.01726 XOR,
with 93 positions still open. A proposed extra DAI entry was discarded
after capping just its favorable buy left 11 overlapping starts unsold.

## Replay method

The [full comparison](smart-pairs-v18.csv) uses the nine files in the
[development manifest](smart-pairs/development.json), 16,390 observations and
218 daily starts per market. Starts advance 24 hours from index 168 with
336 hours per run. The latest 23 per market start on or after September 19,
2026 at 01:00 UTC. The earlier subset ends before or at the split, excluding
52 straddling sessions. The non-overlapping subsets advance 336 hours and
restart at the split for the recent group. Shifted starts also shift the split.
Depth rows separately select the eligible market with the largest opening
XOR reserve per date. No fixed-market comparison switches markets.

The first eligible recorded quote and fill at or after each wait must be
available within ten minutes of the preceding step. Unless specified, request
a quote after one minute. Allow ten seconds to sign monitored orders inside
the wait. The 310-second case also applies that lead time to timed purchases.
The competitor takes 0.25% of the pool's XOR ahead of the order. For nearby
delays pass 270, 285, 315 or 330 seconds in milliseconds to `preparePairReplay`
as `fillMs`. Compute each subset separately with `pairResults`.

```sh
yarn tsx scripts/bots/pairs-compare.ts --signing-study
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --cap-improvement
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-hour-of=27942373
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill --omit-height=27993473
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill-plus-signing
yarn tsx scripts/bots/pairs-compare.ts --signing-study --six-minute-fill
yarn tsx scripts/bots/pairs-capacity.ts --intrahour
yarn tsx scripts/bots/pairs-capacity.ts --intrahour --slow-fill
```

These rules were developed on this archive, including the recent slice.
Adjacent daily starts share 13 days of prices. Replays use recorded liquidity
independently and assume the bot's trades do not permanently change the pool.
The figures cannot establish live profitability or how many simultaneous
bots the pools could support.
