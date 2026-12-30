# Smart v12 development replay

[Smart v12](../bots-smart-pairs.md#smart-v12) completed a round trip in **629 of 872** starts
on the original history, up from 620 for [v11](smart-pairs-v11.md). All nine new starts and
all 23 additional trips came from DAI. Every previously active start kept at least one sale.
The latest 92 improved from 78 to 82 starts with a sale and from 135 to 150 trips. The
mean change in spendable XOR rose from +1.29704 to +1.35972 there.

**Slow fills remain a risk.** With a one-minute quote, a five-minute fill and ten seconds
left for signing, the original sample still loses **0.13618 XOR per start**. Adding 1,414
recorded blocks to cover missing observations makes both policies profitable on average.
The improvement attributable to changing policy on that expanded history was **+0.09438
XOR per start** and **+0.27320** in the latest 92. The switch from a loss to a gain across
datasets cannot be credited to the strategy.

The latest cash improvement survived every single completed fill block removed in turn,
including with VAL excluded. Absolute gains are still concentrated in the October 7 rally.
The same history informed the rules and the sensitivity checks. These are simulations,
with no independent forward sample and no assurance of live profitability.

## What changed

- New reviews can use a fresh dip late in the hour after a tight recovery or a pullback
  in a strengthening market. They can also take a repeat dip or a discounted rebound
  at the close. Smart skips stagnant lows, some steep breaks and rebounds that have
  already risen three times without enough discount left.
- After a late purchase, the close still gets first priority. Additional sale checks
  start at minute ten, skip last-minute spikes and require ten seconds left in the hour.
  The first proposal consumes the hour. Position, slippage, impact and fee limits remain
  in force. Previously approved policies and the separate slow-fill option retain their rules.
- The comparison uses the standard Smart policy on both sides. It applies the same
  ten-second cutoff to watched quotes in v11 even though saved v11 approvals allow five.
  This tests time left before the hour ends. It does not measure real wallet latency.

## How to read the tables

Values show **v11 → v12**. A single value means both versions agree. Each of the four
markets has 218 daily starts. A session lasts 14 days and starts with 10 XOR, including
2 XOR for fees. The model charges 0.100021 XOR for every submitted swap including failures,
a 0.6% pool fee on the XOR side and 0.5% slippage tolerance on each swap. After its fee, a
sale's signed minimum must cover 103% of the principal, buy fee and any failed sale fees.
Failed buys reduce the balance separately. Each simulated account faces the recorded pool
independently. It receives no credit for its own earlier impact.

**With sale** counts starts with one or more whole-position sales. **Trips** counts all
such sales. Fully exited starts also end with no tokens. Closed ahead requires a positive
cash change as well. **Mean cash** is spendable XOR change after fees over all starts,
including idle ones. An open position receives zero cash credit. Mean marked adds the
hypothetical final minimum proceeds less one network fee, floored at zero. That sale may
be impossible. Distinct sale hours count each market and decision hour once.

Daily starts share 13 of 14 days. The 728 earlier starts finish by September 19, 2026 at
01:00 UTC. The 92 latest starts begin then or later. Another 52 span the split. The
non-overlapping rows take one start every 14 days per market, beginning again at the
split for the latest subset.

## Original nine files

### One minute for each step

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 620 → 629 | 1233 → 1256 | 12 | 0 | +0.61700 → +0.63545 | +0.61700 → +0.63545 |
| Excluding VAL, 654 | 424 → 433 | 864 → 887 | 12 | 0 | +0.66746 → +0.69205 | +0.66746 → +0.69205 |
| Latest, 92 | 78 → 82 | 135 → 150 | 0 | 0 | +1.29704 → +1.35972 | +1.29704 → +1.35972 |
| Latest excluding VAL, 69 | 55 → 59 | 95 → 110 | 0 | 0 | +1.29320 → +1.37676 | +1.29320 → +1.37676 |
| Before split, 728 | 512 | 1053 | 12 | 0 | +0.56429 → +0.57595 | +0.56429 → +0.57595 |
| Non-overlapping, 64 | 46 → 47 | 91 → 93 | 0 | 0 | +0.64613 → +0.65415 | +0.64613 → +0.65415 |
| Non-overlapping excluding VAL, 48 | 31 → 32 | 64 → 66 | 0 | 0 | +0.71510 → +0.72580 | +0.71510 → +0.72580 |
| Latest non-overlapping, 8 | 6 → 7 | 9 → 11 | 0 | 0 | +1.29416 → +1.35837 | +1.29416 → +1.35837 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 620 → 629 | 620 → 629 | 0 | 0 | 0 | 155 → 158 |
| Excluding VAL, 654 | 424 → 433 | 424 → 433 | 0 | 0 | 0 | 115 → 118 |
| Latest, 92 | 78 → 82 | 78 → 82 | 0 | 0 | 0 | 22 → 24 |
| Latest excluding VAL, 69 | 55 → 59 | 55 → 59 | 0 | 0 | 0 | 18 → 20 |

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 208 → 217 | 464 → 487 | 5 | 0 | +1.23371 → +1.26795 | +1.23371 → +1.26795 |
| KUSD, 218 | 203 | 381 | 7 | 0 | +0.74581 → +0.78534 | +0.74581 → +0.78534 |
| VAL, 218 | 196 | 369 | 0 | 0 | +0.46564 | +0.46564 |
| ETH, 218 | 13 | 19 | 0 | 0 | +0.02285 | +0.02285 |
| Latest DAI, 23 | 19 → 23 | 41 → 56 | 0 | 0 | +1.43944 → +1.69014 | +1.43944 → +1.69014 |
| Latest KUSD, 23 | 23 | 35 | 0 | 0 | +2.22353 | +2.22353 |
| Latest VAL, 23 | 23 | 40 | 0 | 0 | +1.30858 | +1.30858 |
| Latest ETH, 23 | 13 | 19 | 0 | 0 | +0.21662 | +0.21662 |

The nine new active DAI starts overlap. Their additional trades include dips on September
24 and 26. In the latest slice, 15 extra trips correspond to only two additional distinct
sale hours. ETH remains inactive in 205 of 218 starts. All 629 active starts finished
ahead with no tokens, but the maximum simulated drawdown was still 38.81%.

### One minute for a quote and five minutes to fill

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 313 → 315 | 384 → 391 | 129 | 161 → 157 | −0.17883 → −0.13618 | +0.26671 → +0.29682 |
| Excluding VAL, 654 | 193 → 197 | 233 → 242 | 111 | 117 → 111 | −0.21017 → −0.14818 | +0.26181 → +0.30073 |
| Latest, 92 | 56 → 60 | 71 → 80 | 7 | 0 | +1.13197 → +1.15116 | +1.13197 → +1.15116 |
| Latest excluding VAL, 69 | 47 → 51 | 62 → 71 | 0 | 0 | +1.49625 → +1.52183 | +1.49625 → +1.52183 |
| Before split, 728 | 242 → 235 | 296 → 289 | 122 | 157 → 153 | −0.34731 → −0.30052 | +0.17693 → +0.20871 |
| Non-overlapping, 64 | 24 → 25 | 31 → 32 | 12 | 9 → 8 | −0.00017 → +0.05474 | +0.36462 → +0.37615 |
| Non-overlapping excluding VAL, 48 | 12 → 13 | 17 → 18 | 9 | 9 → 8 | −0.12572 → −0.05479 | +0.36067 → +0.37376 |
| Latest non-overlapping, 8 | 4 → 5 | 5 → 6 | 1 | 0 | +1.95089 → +1.97395 | +1.95089 → +1.97395 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 293 → 295 | 293 → 295 | 212 → 208 | −3.71002 | −2.24125 | 61 |
| Excluding VAL, 654 | 183 → 187 | 183 → 187 | 161 → 155 | −3.71002 | −2.24125 | 40 |
| Latest, 92 | 56 → 60 | 56 → 60 | 7 | −0.10002 | −0.10002 | 10 → 11 |
| Latest excluding VAL, 69 | 47 → 51 | 47 → 51 | 0 | 0 | 0 | 9 → 10 |

Nine starts gained a sale and seven lost their only sale. The latest starts gained four.
The original slow-fill replay skips 4,969 candidate hours with missing or late observations
for v12, counting overlaps. The unsold tokens explain why the cash and marked means differ.
Counting them at a hypothetical exit price would conceal the cash loss.

## Expanded development history

The sample times are sparse, especially around five minutes after a quote. The added
blocks reduced v12's skipped hours in the slow-fill run to 567. They also exposed additional
failed orders. Compare the two versions within each history. The extra observations enter
before building the series, so they can change quotes, closes and subsequent positions as
well as fills.

### One minute for a quote and five minutes to fill

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 599 → 609 | 1060 → 1102 | 229 → 214 | 30 → 12 | +0.33269 → +0.42707 | +0.42337 → +0.46074 |
| Excluding VAL, 654 | 400 → 414 | 712 → 758 | 189 → 174 | 30 → 12 | +0.28622 → +0.41292 | +0.40714 → +0.45782 |
| Latest, 92 | 78 → 81 | 114 → 138 | 21 → 19 | 5 → 0 | +0.46826 → +0.74146 | +0.61894 → +0.74146 |
| Latest excluding VAL, 69 | 55 → 59 | 85 → 110 | 2 → 0 | 5 → 0 | +0.26279 → +0.62850 | +0.46370 → +0.62850 |
| Before split, 728 | 492 → 493 | 905 → 911 | 199 → 193 | 18 → 12 | +0.36280 → +0.40477 | +0.42680 → +0.44510 |
| Non-overlapping, 64 | 45 → 46 | 78 → 82 | 17 → 16 | 2 → 0 | +0.36940 → +0.48107 | +0.45521 → +0.48107 |
| Non-overlapping excluding VAL, 48 | 30 → 31 | 53 → 57 | 13 → 12 | 2 → 0 | +0.34574 → +0.49464 | +0.46016 → +0.49464 |
| Latest non-overlapping, 8 | 6 | 7 → 9 | 2 | 1 → 0 | +0.25163 → +0.67381 | +0.55998 → +0.67381 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 583 → 606 | 557 → 580 | 66 → 49 | −3.43004 → −3.32004 | −0.77425 → −0.73876 | 142 → 144 |
| Excluding VAL, 654 | 384 → 411 | 369 → 396 | 55 → 37 | −3.43004 → −3.32004 | −0.77425 → −0.73876 | 103 → 106 |
| Latest, 92 | 73 → 81 | 67 → 75 | 11 → 7 | −1.53623 → −0.10002 | −0.01728 → −0.10002 | 19 → 20 |
| Latest excluding VAL, 69 | 50 → 59 | 50 → 59 | 5 → 0 | −1.53623 → 0 | 0 | 15 → 17 |

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 190 → 204 | 376 → 422 | 92 → 77 | 27 → 9 | +0.47421 → +0.81253 | +0.81635 → +0.92661 |
| KUSD, 218 | 197 | 317 | 97 | 3 | +0.36348 → +0.40525 | +0.38409 → +0.42586 |
| VAL, 218 | 199 → 195 | 348 → 344 | 40 | 0 | +0.47208 → +0.46950 | +0.47208 → +0.46950 |
| ETH, 218 | 13 | 19 | 0 | 0 | +0.02098 | +0.02098 |
| Latest DAI, 23 | 19 → 23 | 31 → 56 | 2 → 0 | 5 → 0 | +0.05962 → +1.15677 | +0.66236 → +1.15677 |
| Latest KUSD, 23 | 23 | 35 | 0 | 0 | +0.52988 | +0.52988 |
| Latest VAL, 23 | 23 → 22 | 29 → 28 | 19 | 0 | +1.08468 → +1.08032 | +1.08468 → +1.08032 |
| Latest ETH, 23 | 13 | 19 | 0 | 0 | +0.19886 | +0.19886 |

Fourteen DAI starts gained a sale and four VAL starts lost one. The latest 19 failed
orders were all on VAL. All 59 recent non-VAL starts with sales closed ahead. Across all
markets 49 starts lost spendable XOR, with a worst change of −3.32004. A total of 609
starts with sales includes three that bought again and ended with tokens.

### One minute for each step

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 623 → 629 | 1237 → 1257 | 18 → 14 | 0 | +0.59332 → +0.61013 | +0.59332 → +0.61013 |
| Excluding VAL, 654 | 424 → 433 | 864 → 887 | 18 → 14 | 0 | +0.63535 → +0.65822 | +0.63535 → +0.65822 |
| Latest, 92 | 78 → 82 | 136 → 151 | 5 → 1 | 0 | +1.16212 → +1.21599 | +1.16212 → +1.21599 |
| Latest excluding VAL, 69 | 55 → 59 | 95 → 110 | 5 → 1 | 0 | +1.11210 → +1.18393 | +1.11210 → +1.18393 |

## Dependence on individual blocks

For every distinct block used by a successful v12 purchase or sale in the latest 92,
remove that block from all four markets and replay **both** policies. These checks cover
the successful fill blocks, not every signal, close or possible outage. Each row gives
the worst value of each metric across separate tests. The minima need not coincide.
Cash gains compare policies under the same omission. The last three columns use all
92 starts.

| History · fill | Tests | Lowest mean | Lowest ex VAL | Smallest cash gain over v11 | Smallest gain ex VAL | Min Δ sessions with sale | Min Δ trips | Max unsold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original · 60 s | 41 | +0.84722 | +0.69343 | +0.04022 | +0.05363 | 4 | 4 | 0 |
| Original · 300 s | 21 | +0.28309 | +0.36441 | +0.01357 | +0.01809 | 4 | 7 | 1 |
| Expanded · 60 s | 44 | +0.79291 | +0.61983 | +0.04017 | +0.05357 | 4 | 4 | 0 |
| Expanded · 300 s | 37 | +0.46570 | +0.56712 | +0.22038 | +0.29529 | -3 | 13 | 1 |

All 143 comparisons had more trips and higher mean cash with v12, both with and without
VAL. Expanded slow-fill coverage can fall below v11 under an omission. On the original
one-minute replay all 41 omissions preserved 82 starts with sales, 59 outside VAL.
Removing block 27,942,373 on October 7 at 13:26:06 UTC left +0.84722 XOR per recent
start for v12 and +0.78454 for v11. Excluding VAL, the corresponding means were
+0.69343 and +0.60986.

The omissions informed development. In an earlier trial, losing the October 9 purchase
at block 27,970,973 left 11 DAI positions open after buying a later rise. The additional
discount test for a third rise removed those 11 open positions in that run. Another check
removed the September 24 dip signal at 27,756,473. At one minute per step on the original
history, v12 still recorded 82 starts with sales, 144 trips and +1.34602 XOR per start.

### How much of the result came from the rally

Aggregating net gains on trips sold in the same block, the biggest block accounted for
44.7% of recent net cash at standard waits and 89.8% at slow fills on the original data.
On the expanded data the corresponding shares were 41.3% and 48.6%. The original
slow-fill mean after simply subtracting the largest block's gains was +0.11704 XOR.
This accounting check assumes no replacement trades. The omission tests above allow
subsequent decisions to change.

These 36 recent starts have no trading hours overlapping October 7, 12:00–18:00 UTC.
Earlier closes can still inform the next start's 48-hour history.

| History · fill | With sale / 36 | Trips | Mean cash | With sale ex VAL / 27 | Trips ex VAL | Mean cash ex VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original · 60 s | 27 → 31 | 36 → 46 | +0.21007 → +0.27764 | 18 → 22 | 25 → 35 | +0.19494 → +0.28503 |
| Original · 300 s | 20 → 24 | 22 → 27 | +0.09411 → +0.11973 | 16 → 20 | 18 → 23 | +0.11766 → +0.15183 |
| Expanded · 60 s | 27 → 31 | 36 → 46 | +0.21007 → +0.26298 | 18 → 22 | 25 → 35 | +0.19494 → +0.26548 |
| Expanded · 300 s | 27 → 30 | 32 → 43 | +0.14797 → +0.22119 | 18 → 22 | 23 → 35 | +0.18092 → +0.28226 |

An outage during the rally is different. Removing **all** observations in those six
hours also interrupts the 48-hour window. At standard waits on the original data, v12
then had 28 open positions and mean cash of −1.07855 XOR across the 92, worse than
v11's −1.01906. Expanded slow fills left 27 open and averaged −1.07680 XOR for v12.
Single-block resilience does not protect against a sustained interruption.

## Other execution risks

Five minutes at **both** steps produced these results on the original history.

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 203 → 202 | 211 → 222 | 93 | 4 → 5 | +0.24964 → +0.24593 | +0.26372 → +0.26349 |
| Excluding VAL, 654 | 154 → 153 | 162 → 173 | 37 | 4 → 5 | +0.29567 → +0.29072 | +0.31444 → +0.31414 |
| Latest, 92 | 48 → 52 | 48 → 62 | 10 | 1 | +1.44588 → +1.47277 | +1.47121 → +1.49811 |
| Latest excluding VAL, 69 | 38 → 42 | 38 → 52 | 0 | 1 | +1.67674 → +1.71260 | +1.71052 → +1.74638 |

With the supplemental observations the same five-minute waits gave the following results.

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 196 → 202 | 213 → 226 | 97 → 90 | 11 → 4 | +0.11630 → +0.13882 | +0.15323 → +0.15290 |
| Excluding VAL, 654 | 147 → 153 | 164 → 177 | 51 → 44 | 11 → 4 | +0.11710 → +0.14714 | +0.16635 → +0.16590 |
| Latest, 92 | 48 → 52 | 57 → 65 | 0 | 1 | +0.48098 → +0.44216 | +0.50631 → +0.46750 |
| Latest excluding VAL, 69 | 38 → 42 | 47 → 55 | 0 | 1 | +0.38283 → +0.33108 | +0.41661 → +0.36486 |

A rival trades 0.25% of the input reserve in the same direction immediately before each
fill. Higher fees add 25% to each network fee. The minimum scenario uses the hourly
close and instant minimum payouts, without intrahour monitoring. The four cash columns
use 872, 654, 92 and 69 starts. These rows use v12.

| Scenario | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original · minimum | 588 | 1170 | 0 | 77 | +0.19733 | +0.16150 | +0.54096 | +0.40259 |
| Original · rival · 60/60 | 624 | 1205 | 32 | 3 | +0.55595 | +0.59954 | +1.27543 | +1.28230 |
| Original · rival · 60/300 | 289 | 364 | 168 | 153 | −0.15589 | −0.19325 | +1.11281 | +1.47392 |
| Expanded · rival · 60/300 | 584 | 1030 | 283 | 15 | +0.36204 | +0.34747 | +0.66385 | +0.53712 |
| Expanded · higher fees · 60/60 | 506 | 869 | 33 | 36 | +0.41045 | +0.46303 | +1.15576 | +1.12809 |
| Expanded · higher fees · 60/300 | 462 | 706 | 236 | 56 | +0.17276 | +0.18257 | +0.36965 | +0.27229 |
| Expanded · both · 60/300 | 420 | 632 | 276 | 96 | −0.02365 | +0.02821 | +0.17095 | +0.02040 |

Combined competition and higher fees still produce a loss across the expanded slow-fill
sample. The higher fee alone also lowers recent slow-fill cash from +0.37675 for v11 to
+0.36965 for v12. Neither the mean nor a successful close guarantees recovery of principal.

## Reproduction

- [Comparison data](smart-pairs-v12.csv) contains 768 rows with network fees, cash, marked
  results, open positions, failures and drawdown. [Single-block data](smart-pairs-v12-blocks.csv)
  records both policies for each removal and the corresponding subset excluding VAL.
  The tags `orig` and `extra` select the original and expanded histories.
- The [original development manifest](smart-pairs/development.json) still selects nine files
  with 16,390 unique blocks. The separate [supplement](smart-pairs/data/development-signing.ndjson)
  adds 1,414 distinct observations. All 17,804 blocks have matching denomination and are
  strictly ordered by height and time after merging. The sealed sample was not used.
- To select the supplement, group original rows by UTC hour starting at the first full
  hour. From hour 168 use the first observation between minutes one and ten, inclusive.
  If that hour has no observation 300 to 600 seconds after that quote, request the block
  51 heights later, skipping existing heights and heights above 28,191,800. This rule
  uses timestamps and heights only. Of the extra observations, 1,407 fall within that
  time window. Seven took longer. No price is interpolated and the normal ten-minute
  observation limit still applies. Supplement SHA-256 is
  `07909d18582a083831802c222a8c66bd278b98fcef65495aaca6a6b9c0214538`.
- The replay selects the first recorded state at or after each minimum wait. Missing or
  late observations skip that opportunity. A recorded fill below the signed minimum
  charges the fee. The first chosen quote cannot be replaced based on a future fill.
  A monitored order cannot fill after session expiry. The true inclusion and failure
  rates during gaps remain unknown.

Run the comparisons locally from the repository root. JSON amounts use base units.
Use `--five-minutes` in place of `--slow-fill` for 300/300 seconds. Add `--higher-fees`
for the network fee stress. For a block test use a height from the single-block CSV with
the matching history and delay and read the `later` and `later-withoutVAL` rows.

```sh
yarn tsx scripts/bots/pairs-compare.ts --signing-study
yarn tsx scripts/bots/pairs-compare.ts --signing-study --slow-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --fill-gaps
yarn tsx scripts/bots/pairs-compare.ts --signing-study --fill-gaps --slow-fill
yarn tsx scripts/bots/pairs-compare.ts --signing-study --omit-height=27942373
```
