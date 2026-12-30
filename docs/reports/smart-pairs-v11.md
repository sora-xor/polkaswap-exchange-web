# Smart v11 development replay

[Standard Smart v11](../bots-smart-pairs.md#smart-v11) completed at least one round trip in
**620 of 872** starts, up from [611 in v10](smart-pairs-v10.md). Total round trips rose from
1,194 to 1,233. At the standard one-minute waits, all 620 exited fully ahead after fees.
The other 252 stayed flat. Mean spendable XOR per start rose 14.9%. Two additional starts
traded KUSD and seven traded VAL. No previously active start lost its only sale.

**The latest 92 starts saw better prices on existing trips.** Coverage stayed at 78 starts
and 135 trips. The entire improvement came from one DAI and ten KUSD sessions selling at
the same recorded block. Removing that single pool observation erased the recent improvement.
The full-period results still improved with it removed.

**Five-minute fills remain timing-sensitive.** With a one-minute quote, v11 gained 0.17075
XOR per start on average, including 67 unsold positions receiving no cash credit. Requiring
ten seconds to sign instead of five changed that to a **loss of 0.17883 XOR**. The one-minute
quote and fill result was unchanged with a 30-second signing allowance.

These are simulations of the data used to develop the rule, including the latest 92 starts.
Adjacent sessions share 13 of 14 days. Market moves repeat across accounts and the separate
simulations do not compete for the same liquidity. No forward profitability follows from this replay.

## How to read the results

Each session starts with 10 XOR for 14 days, including 2 XOR reserved for fees. The model
charges 0.100021 XOR per submitted swap including failures, takes the 0.6% pool fee on the
XOR side and applies a 0.5% minimum-output tolerance on each leg. The signed sale minimum
after the sale fee must cover 103% of principal, purchase fee and any failed sale fees.
A failed buy costs cash even though it never opens a position.

A trip ends with a whole-position sale. A start can have several trips and end holding
another position. **Mean cash** is the average change in spendable XOR over every start,
including idle ones. **Mean marked** adds a hypothetical sale of remaining tokens at the
final pool minimum less one network fee, floored at zero. That sale might be impossible.
A fully exited start sold and finished without tokens. Closed ahead also requires more than
10 XOR. Distinct sale hours count each market and decision hour once.

Paired values show **v10 → v11**. A single value means the two agree at the displayed precision.
All comparisons use standard Smart unless a different approval is identified.

## One minute to quote and one more to fill

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 611 → 620 | 1194 → 1233 | 12 | 2 → 0 | +0.53708 → +0.61700 | +0.54410 → +0.61700 |
| Excluding VAL, 654 | 422 → 424 | 852 → 864 | 12 | 2 → 0 | +0.57922 → +0.66746 | +0.58857 → +0.66746 |
| Latest, 92 | 78 | 135 | 0 | 0 | +0.78454 → +1.29704 | +0.78454 → +1.29704 |
| Latest excluding VAL, 69 | 55 | 95 | 0 | 0 | +0.60986 → +1.29320 | +0.60986 → +1.29320 |
| Before split, 728 | 503 → 512 | 1014 → 1053 | 12 | 2 → 0 | +0.53333 → +0.56429 | +0.54173 → +0.56429 |
| Non-overlapping, 64 | 46 | 88 → 91 | 0 | 0 | +0.58297 → +0.64613 | +0.58297 → +0.64613 |
| Non-overlapping excluding VAL, 48 | 31 | 63 → 64 | 0 | 0 | +0.63249 → +0.71510 | +0.63249 → +0.71510 |
| Latest non-overlapping, 8 | 6 | 9 | 0 | 0 | +0.74873 → +1.29416 | +0.74873 → +1.29416 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 609 → 620 | 609 → 620 | 2 → 0 | −2.98202 → 0 | 0 | 155 → 156 |
| Excluding VAL, 654 | 420 → 424 | 420 → 424 | 2 → 0 | −2.98202 → 0 | 0 | 115 → 116 |
| Latest, 92 | 78 | 78 | 0 | 0 | 0 | 21 → 22 |
| Latest excluding VAL, 69 | 55 | 55 | 0 | 0 | 0 | 17 → 18 |

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 208 | 463 → 464 | 5 | 2 → 0 | +1.15726 → +1.23371 | +1.18532 → +1.23371 |
| KUSD, 218 | 201 → 203 | 370 → 381 | 7 | 0 | +0.55755 → +0.74581 | +0.55755 → +0.74581 |
| VAL, 218 | 189 → 196 | 342 → 369 | 0 | 0 | +0.41067 → +0.46564 | +0.41067 → +0.46564 |
| ETH, 218 | 13 | 19 | 0 | 0 | +0.02285 | +0.02285 |
| Latest DAI, 23 | 19 | 41 | 0 | 0 | +1.08387 → +1.43944 | +1.08387 → +1.43944 |
| Latest KUSD, 23 | 23 | 35 | 0 | 0 | +0.52909 → +2.22353 | +0.52909 → +2.22353 |
| Latest VAL, 23 | 23 | 40 | 0 | 0 | +1.30858 | +1.30858 |
| Latest ETH, 23 | 13 | 19 | 0 | 0 | +0.21662 | +0.21662 |

VAL contributed 19.1% → 18.9% of total net cash gains across all starts and 41.7% → 25.2%
in the latest 92. Its recent earnings were unchanged. Of the 39 extra trips, 27 involved VAL,
11 KUSD and one DAI. ETH accounted for 205 of the 252 inactive starts. The older
[hourly capacity check](smart-pairs-v10.md#how-many-sessions-could-have-traded) found only
13 eligible ETH starts under hourly execution. Its bound does not cover v11's additional
intra-hour sale checks.

## One minute to quote and five minutes to fill

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 281 → 398 | 348 → 496 | 129 → 126 | 187 → 67 | −0.37704 → +0.17075 | +0.17263 → +0.31923 |
| Excluding VAL, 654 | 182 → 266 | 218 → 328 | 111 → 108 | 131 → 35 | −0.42128 → +0.20406 | +0.14294 → +0.32360 |
| Latest, 92 | 56 | 71 | 7 | 0 | +0.26441 → +1.13197 | +0.26441 → +1.13197 |
| Latest excluding VAL, 69 | 47 | 62 | 0 | 0 | +0.33950 → +1.49625 | +0.33950 → +1.49625 |
| Before split, 728 | 210 → 323 | 260 → 404 | 122 → 117 | 183 → 67 | −0.47568 → +0.05626 | +0.17327 → +0.23411 |
| Non-overlapping, 64 | 20 → 29 | 26 → 38 | 12 → 11 | 14 → 3 | −0.48423 → +0.28026 | +0.17495 → +0.40472 |
| Non-overlapping excluding VAL, 48 | 11 → 17 | 15 → 24 | 9 → 8 | 11 → 3 | −0.62496 → +0.25673 | +0.11345 → +0.42267 |
| Latest non-overlapping, 8 | 4 | 5 | 1 | 0 | +0.38320 → +1.95089 | +0.38320 → +1.95089 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 262 → 387 | 262 → 373 | 238 → 136 | −6.10096 → −3.71002 | −2.24125 | 54 → 66 |
| Excluding VAL, 654 | 168 → 265 | 168 → 254 | 175 → 94 | −6.10096 → −3.71002 | −2.24125 | 36 → 47 |
| Latest, 92 | 56 | 56 | 7 | −0.10002 | −0.10002 | 9 → 10 |
| Latest excluding VAL, 69 | 47 | 47 | 0 | 0 | 0 | 8 → 9 |

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 88 → 139 | 118 → 195 | 65 → 50 | 85 → 21 | −0.85544 → +0.36977 | +0.29457 → +0.61865 |
| KUSD, 218 | 87 → 120 | 93 → 126 | 46 → 58 | 46 → 14 | −0.41743 → +0.23338 | +0.12523 → +0.34312 |
| VAL, 218 | 99 → 132 | 130 → 168 | 18 | 56 → 32 | −0.24430 → +0.07083 | +0.26168 → +0.30611 |
| ETH, 218 | 7 | 7 | 0 | 0 | +0.00903 | +0.00903 |
| Latest DAI, 23 | 17 | 26 | 0 | 0 | +0.49352 → +2.26934 | +0.49352 → +2.26934 |
| Latest KUSD, 23 | 23 | 29 | 0 | 0 | +0.43944 → +2.13388 | +0.43944 → +2.13388 |
| Latest VAL, 23 | 9 | 9 | 7 | 0 | +0.03912 | +0.03912 |
| Latest ETH, 23 | 7 | 7 | 0 | 0 | +0.08554 | +0.08554 |

Of 117 extra starts with sales, 84 traded DAI or KUSD. Cash losses fell from 238 to 136.
KUSD failures rose from 46 to 58. The seven recent failures were all on VAL. The separate
`pair-v10-slow` approval remains available. Under these same waits it had 152 starts with
a sale, 163 trips, 57 failures, 14 unsold positions and mean cash of +0.08505 XOR.

## Five minutes at both steps

| Starts | With sale | Trips | Failures | Unsold | Mean cash | Mean marked |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 202 → 203 | 210 → 211 | 102 → 91 | 7 → 4 | +0.13497 → +0.23945 | +0.15856 → +0.25352 |
| Excluding VAL, 654 | 153 → 154 | 161 → 162 | 56 → 44 | 7 → 4 | +0.14125 → +0.28841 | +0.17270 → +0.30718 |
| Latest, 92 | 47 → 48 | 47 → 48 | 0 → 10 | 2 → 1 | +0.48166 → +1.44588 | +0.53818 → +1.47121 |
| Latest excluding VAL, 69 | 37 → 38 | 37 → 38 | 0 | 2 → 1 | +0.37662 → +1.67674 | +0.45199 → +1.71052 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, 872 | 201 → 202 | 201 → 202 | 58 → 55 | −3.63004 | −0.37072 → −0.14871 | 25 → 24 |
| Excluding VAL, 654 | 152 → 153 | 152 → 153 | 28 → 25 | −3.63004 | −0.37072 → −0.14871 | 20 → 19 |
| Latest, 92 | 47 → 48 | 47 → 48 | 2 → 1 | −3.24002 → −2.37002 | −0.37072 → −0.03912 | 6 |
| Latest excluding VAL, 69 | 37 → 38 | 37 → 38 | 2 → 1 | −3.24002 → −2.37002 | −0.37072 → −0.03912 | 5 |

The latest sample gained one DAI sale. Ten VAL orders failed where v10 had none.
All ten failures disappeared when omitting the October 7 observation below.

## Dependence on a single observation

At the standard waits, ten KUSD starts and one DAI start sold against the sample at
**2026-10-07 13:26:06 UTC**, block 27,942,373. The preceding quote was at 13:16:06.001.
The archive here samples about once per ten minutes, so even the one-minute model used
almost ten minutes between quote and fill. The ten KUSD starts contributed 38.97211 XOR
and the one DAI start 8.17807 XOR of the combined change across the 92 simulated accounts.

The following v11 runs omit just that block from all four pools before building the series.
The first qualifying quote still counts as the only proposal for that hour. The usual
ten-minute observation limit still applies. These cash columns show means over 872, 654,
92 and 69 starts respectively.

| Quote / fill (s) | Time left (s) | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 60 / 60 | 5 | 620 | 1233 | 12 | 0 | +0.56293 | +0.59536 | +0.78454 | +0.60986 |
| 60 / 300 | 5 | 398 | 496 | 126 | 67 | +0.07917 | +0.08194 | +0.26390 | +0.33883 |
| 300 / 300 | 5 | 203 | 211 | 81 | 4 | +0.13128 | +0.14265 | +0.42060 | +0.29521 |

## Execution timing

The wait in seconds is a minimum for each step. The replay selects the first recorded
state at or after the requested time and skips unobserved execution beyond ten minutes.
A missing fill is an unscored opportunity. A recorded fill below the signed minimum
is a charged failure. The archive cannot establish the true failure rate.

When the confirmed purchase time is five or more minutes into its hour, v11 can check
current quotes in later hours even after a hold. This is a proxy for delay. It cannot
tell how long signing or inclusion took. The replay uses the regular hourly check first,
then minute checks from minute five, with the quote wait measured from each check.
It picks the first qualifying quote before reading the fill. Failed or missing fills
cannot trigger a second proposal that hour. It skips the next decision if the previous
fill is still pending at the new hour and rejects watched fills outside the session.
The live wallet still checks the current hour before signing and broadcast.

The five-second cutoff admits samples around six seconds before the hour. Such samples
dominate the extra exits in the slow-fill simulation. The table varies the required time
left after a monitored quote, along with the quote and fill waits. Network, wallet and
browser delays may prevent submission. The latest sample is less sensitive to this cutoff
but remains highly dependent on the October 7 observation.

| Quote / fill (s) | Time left (s) | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 60 / 60 | 30 | 620 | 1233 | 12 | 0 | +0.61700 | +0.66746 | +1.29704 | +1.29320 |
| 60 / 120 | 5 | 615 | 1138 | 52 | 0 | +0.52575 | +0.55991 | +1.26312 | +1.29760 |
| 60 / 180 | 5 | 568 | 955 | 97 | 56 | +0.28957 | +0.22555 | +1.21946 | +1.23938 |
| 60 / 240 | 5 | 502 | 790 | 162 | 38 | +0.27276 | +0.32687 | +1.47873 | +1.61992 |
| 60 / 300 | 10 | 313 | 384 | 129 | 161 | −0.17883 | −0.21017 | +1.13197 | +1.49625 |
| 60 / 300 | 30 | 282 | 349 | 140 | 191 | −0.29318 | −0.30370 | +1.13197 | +1.49625 |
| 60 / 300 | 60 | 282 | 349 | 140 | 191 | −0.29318 | −0.30370 | +1.13197 | +1.49625 |
| 60 / 330 | 5 | 240 | 302 | 134 | 92 | +0.00486 | −0.00637 | +1.13208 | +1.49640 |
| 60 / 360 | 5 | 219 | 277 | 134 | 92 | +0.00482 | +0.00472 | +1.09814 | +1.45531 |
| 90 / 90 | 5 | 579 | 1097 | 67 | 0 | +0.54466 | +0.59297 | +1.23812 | +1.29760 |
| 120 / 120 | 5 | 511 | 864 | 93 | 1 | +0.40236 | +0.44755 | +1.24823 | +1.32848 |

## Higher fees, competing trades and immediate execution

Higher fees raise both network fees 25%. A rival trades 0.25% of the input reserve in
the same direction ahead of each fill. Instant minimum uses the minimum receipt at the
hourly close without delayed monitoring. This is closest to the review model, which uses
current liquidity and fees. At that minimum, unsold positions increased from 66 to 75.
Combining a rival with higher fees gave a small loss excluding VAL at 60 / 300 seconds.

| Scenario | With sale | Trips | Failures | Unsold | Mean cash | Excluding VAL | Latest | Latest excluding VAL |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Rival · 60 / 60 · v10 | 608 | 1154 | 21 | 5 | +0.46358 | +0.49400 | +0.73075 | +0.55606 |
| Rival · 60 / 60 · v11 | 617 | 1193 | 21 | 3 | +0.54213 | +0.58111 | +1.23868 | +1.23330 |
| Higher fees · 60 / 60 · v10 | 494 | 825 | 20 | 31 | +0.33720 | +0.37011 | +0.68110 | +0.49700 |
| Higher fees · 60 / 60 · v11 | 496 | 844 | 33 | 37 | +0.41063 | +0.46345 | +1.17434 | +1.15466 |
| Both · 60 / 60 · v10 | 463 | 761 | 28 | 74 | +0.12072 | +0.21582 | +0.58918 | +0.39305 |
| Both · 60 / 60 · v11 | 465 | 780 | 41 | 80 | +0.19406 | +0.30945 | +1.08162 | +1.04965 |
| Rival · 60 / 300 · v10 | 262 | 328 | 157 | 178 | −0.37720 | −0.45713 | +0.23813 | +0.30768 |
| Rival · 60 / 300 · v11 | 361 | 455 | 169 | 79 | +0.08732 | +0.09709 | +1.09847 | +1.45480 |
| Higher fees · 60 / 300 · v10 | 201 | 234 | 95 | 147 | −0.30041 | −0.35365 | +0.31867 | +0.41965 |
| Higher fees · 60 / 300 · v11 | 265 | 309 | 110 | 78 | +0.08989 | +0.09575 | +1.26159 | +1.67688 |
| Both · 60 / 300 · v10 | 197 | 230 | 99 | 147 | −0.31692 | −0.37155 | +0.29755 | +0.39504 |
| Both · 60 / 300 · v11 | 249 | 291 | 126 | 92 | +0.01282 | −0.00678 | +1.14513 | +1.52513 |
| Rival · 300 / 300 · v10 | 199 | 207 | 102 | 10 | +0.11541 | +0.11715 | +0.46079 | +0.35511 |
| Rival · 300 / 300 · v11 | 203 | 211 | 95 | 4 | +0.23149 | +0.27971 | +1.41633 | +1.64366 |
| Higher fees · 300 / 300 · v10 | 141 | 146 | 78 | 19 | +0.06179 | +0.05589 | +0.48677 | +0.39069 |
| Higher fees · 300 / 300 · v11 | 140 | 145 | 66 | 10 | +0.20053 | +0.24279 | +1.46509 | +1.71323 |
| Both · 300 / 300 · v10 | 140 | 145 | 78 | 20 | +0.06399 | +0.04797 | +0.46844 | +0.37256 |
| Both · 300 / 300 · v11 | 140 | 145 | 66 | 10 | +0.20250 | +0.23363 | +1.43802 | +1.68345 |
| Instant minimum · v10 | 588 | 1143 | 0 | 66 | +0.18649 | +0.14429 | +0.55772 | +0.42494 |
| Instant minimum · v11 | 589 | 1171 | 0 | 75 | +0.19201 | +0.15441 | +0.55772 | +0.42494 |

## Reproduction

Use the nine [development files](smart-pairs/development.json) for March 1 through October 25,
2026. In each market start at hour 168, advance by 24 hours and keep complete 336-hour sessions.
For non-overlapping sessions advance by 336 hours. At September 19 at 01:00 UTC, 728 sessions
had finished, 52 crossed the split and 92 started at or after the split. The eight latest
non-overlapping sessions start at the split and 14 days later.

- Run `yarn tsx scripts/bots/pairs-compare.ts` for [standard waits](smart-pairs-v11.csv).
  Add `--slow-fill` for [60 / 300](smart-pairs-v11-slow-fill.csv) or `--five-minutes` for
  [300 / 300](smart-pairs-v11-five-minutes.csv). Add `--higher-fees` to any of these.
- For other waits, call `preparePairReplay(series, 'pair-v11')` in
  [pairs-study.ts](../../scripts/bots/pairs-study.ts) and supply `quoteMs`, `fillMs`
  and `watchLeadMs` in the replay rule. For the omission check filter out height 27942373
  from the parsed rows before calling `buildSeries`.

Each CSV contains all 480 previous rows unchanged plus 48 new rows with XOR values to
18 decimal places. The v10 standard-policy rows were independently recomputed at all
three timings. Older policy rows were carried forward. Direct and prepared v11 replays
matched on 176 starts at each timing, including every recent start, every non-overlapping
start and selected earlier starts. The app never reads these results.
