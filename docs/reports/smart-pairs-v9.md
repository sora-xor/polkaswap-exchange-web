# Smart v9 development replay

[Smart v9](../bots-smart-pairs.md#smart-v9) completed a round trip in **601 of 872 sessions** at
standard speed. [V8](smart-pairs-v8.md) completed one in 583. Mean spendable XOR gained after fees
rose 2.4%, from 0.5121 to 0.5245. All 583 previous starts with a sale still traded. Of the 18
additional starts, six came from DAI, four from KUSD and eight from VAL.

**With five minutes at each step**, mean cash went from −0.4923 to +0.1263 XOR. The bot passed
over more purchases, leaving seven positions open instead of 208. Coverage fell from 253 to
203 starts. A one-minute quote followed by a five-minute fill still lost **0.4720 XOR per start**.
A purchase deadline can catch an old quote. It cannot predict the delay after submission.

These are simulations on the same data used to choose the rules. The latest 92 also informed
the design. Adjacent sessions overlap by 13 of 14 days. The results give no independent estimate
of future profits. There is no stop-loss or forced sale.

## Standard execution

Tables compare **v8 → v9**. A single value means both agree at the precision shown. Each start
has 10 XOR. A round trip ends in a whole-position sale. A bot that sells can buy again.
A fully exited session had a sale and finished without tokens. Closed ahead means it also
ended with more than 10 XOR.

**Mean cash** is the change in spendable XOR after all fees, averaged across every start,
including idle sessions. Unsold tokens get no cash credit. **Mean net** adds a hypothetical
sale at the final pool's minimum output less one network fee, floored at zero. The marked
value may be unavailable in a real sale. Distinct sale hours count each pair and hour once.

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 583 → 601 | 1156 → 1181 | 14 → 12 | 6 → 5 | +0.5121 → +0.5245 | +0.5272 → +0.5379 |
| Excluding VAL, 654 | 408 → 418 | 831 → 848 | 14 → 12 | 4 → 3 | +0.5571 → +0.5717 | +0.5715 → +0.5837 |
| Latest 92 | 78 | 128 → 134 | 0 | 0 | +0.7039 → +0.7316 | +0.7039 → +0.7316 |
| Latest excluding VAL, 69 | 55 | 88 → 94 | 0 | 0 | +0.5023 → +0.5392 | +0.5023 → +0.5392 |
| Before the split, 728 | 482 → 500 | 994 → 1013 | 14 → 12 | 6 → 5 | +0.5151 → +0.5265 | +0.5333 → +0.5425 |
| Non-overlapping, 64 | 43 → 46 | 84 → 87 | 1 → 0 | 0 | +0.5528 → +0.5672 | +0.5528 → +0.5672 |
| Non-overlapping excluding VAL, 48 | 29 → 31 | 61 → 63 | 1 → 0 | 0 | +0.6055 → +0.6224 | +0.6055 → +0.6224 |
| Latest non-overlapping, 8 | 6 | 9 | 0 | 0 | +0.6672 → +0.6723 | +0.6672 → +0.6723 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 577 → 596 | 577 → 596 | 9 → 6 | −2.9820 | −0.1000 | 138 → 149 |
| Excluding VAL, 654 | 404 → 415 | 404 → 415 | 7 → 4 | −2.9820 | −0.1000 | 102 → 110 |
| Latest 92 | 78 | 78 | 0 | 0 | 0 | 18 → 20 |
| Latest excluding VAL, 69 | 55 | 55 | 0 | 0 | 0 | 14 → 16 |

Cash improved in 60 starts, held steady in 803 and fell in nine. Six starts ended with less
spendable XOR. Maximum drawdown in marked value remained 38.81% overall and 9.41% in the latest
92. Across the simulated accounts, network fees rose from 233.2490 to 237.9500 XOR
as more orders completed.

### Latest 92 and reliance on VAL

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 201 → 207 | 455 → 461 | 5 | 2 | +1.1309 → +1.1458 | +1.1590 → +1.1738 |
| KUSD, 218 | 194 → 198 | 357 → 368 | 9 → 7 | 2 → 1 | +0.5195 → +0.5464 | +0.5345 → +0.5543 |
| VAL, 218 | 175 → 183 | 325 → 333 | 0 | 2 | +0.3769 → +0.3830 | +0.3945 → +0.4006 |
| ETH, 218 | 13 | 19 | 0 | 0 | +0.0210 → +0.0229 | +0.0210 → +0.0229 |
| Latest DAI, 23 | 19 | 40 | 0 | 0 | +0.8890 | +0.8890 |
| Latest KUSD, 23 | 23 | 29 → 35 | 0 | 0 | +0.4190 → +0.5121 | +0.4190 → +0.5121 |
| Latest VAL, 23 | 23 | 40 | 0 | 0 | +1.3086 | +1.3086 |
| Latest ETH, 23 | 13 | 19 | 0 | 0 | +0.1989 → +0.2166 | +0.1989 → +0.2166 |

The same 78 recent starts traded. Cash increased in ten KUSD and ten ETH starts and stayed
unchanged in the other 72. All six additional recent round trips came from **one KUSD price move**.
Four purchases at hour 5280 sold at 5294 and two at 5281 sold at 5293. Ten ETH exits moved
from 5421 to 5432. These are hours from the start of the archive. Waiting can also miss a sale.

Average cash gained in the latest 92 rose 3.9%. Excluding VAL it rose 7.4%, with 94 trips in
69 starts. VAL contributed the same amount as before. Its share of the latest cash gain fell
from 46.5% to 44.7%, and its share overall fell from 18.4% to 18.3%. No rule tests a token name.

### How much more coverage is possible

The separate [capacity check](../../scripts/bots/pairs-capacity.ts) searches with perfect
timing. It can skip every failure and ignores signals, projected prices and projected impact.
It retains the order grid, pool limits, actual impact, purchase and sale allowances, history,
fees, minimum receipts and entry cutoff. Its decisions never reach the bot.

| Pair | V9 with a sale / 218 | Possible / 218 | Latest v9 / 23 | Latest possible / 23 |
| --- | ---: | ---: | ---: | ---: |
| DAI | 207 | 208 | 19 | 19 |
| KUSD | 198 | 203 | 23 | 23 |
| VAL | 183 | 215 | 23 | 23 |
| ETH | 13 | 13 | 13 | 13 |
| Total | 601 | 639 | 78 | 78 |

Of 38 additional starts possible under these assumptions, 32 involve VAL. Excluding VAL, v9
reached 418 of the 424 possible starts. The recent starts match the diagnostic individually.
Ten ETH starts lack depth for the minimum order and four DAI starts have no qualifying round
trip. Different costs, timing or recordings can change these bounds.

## Five minutes to quote and five more to fill

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 253 → 203 | 288 → 211 | 145 → 102 | 208 → 7 | −0.4923 → +0.1263 | +0.1530 → +0.1499 |
| Excluding VAL, 654 | 186 → 154 | 214 → 162 | 71 → 56 | 132 → 7 | −0.3858 → +0.1297 | +0.1646 → +0.1611 |
| Latest 92 | 51 → 47 | 51 → 47 | 0 | 5 → 2 | +0.3980 → +0.4500 | +0.5366 → +0.5065 |
| Latest excluding VAL, 69 | 39 → 37 | 39 → 37 | 0 | 5 → 2 | +0.2119 → +0.3344 | +0.3967 → +0.4098 |
| Before the split, 728 | 191 → 154 | 224 → 162 | 145 → 102 | 199 → 5 | −0.6299 → +0.0940 | +0.1160 → +0.1151 |
| Non-overlapping, 64 | 18 → 15 | 21 → 15 | 10 → 9 | 15 → 1 | −0.5680 → +0.0528 | +0.1311 → +0.1072 |
| Non-overlapping excluding VAL, 48 | 12 → 10 | 15 → 10 | 5 | 11 → 1 | −0.5405 → +0.0149 | +0.0997 → +0.0875 |
| Latest non-overlapping, 8 | 3 | 3 | 0 | 0 | +0.4818 | +0.4818 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 220 → 202 | 213 → 202 | 254 → 57 | −5.6600 → −3.6300 | −1.6798 → −0.3707 | 42 → 25 |
| Excluding VAL, 654 | 164 → 153 | 164 → 153 | 156 → 27 | −5.6600 → −3.6300 | −1.6798 → −0.3707 | 32 → 20 |
| Latest 92 | 51 → 47 | 51 → 47 | 5 → 2 | −3.5400 → −3.2400 | −0.5075 → −0.3707 | 6 |
| Latest excluding VAL, 69 | 39 → 37 | 39 → 37 | 5 → 2 | −3.5400 → −3.2400 | −0.5075 → −0.3707 | 5 |

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 103 → 101 | 130 → 109 | 38 | 74 → 6 | −0.6921 → +0.3066 | +0.3053 → +0.3903 |
| KUSD, 218 | 76 → 48 | 77 → 48 | 33 → 18 | 58 → 1 | −0.4744 → +0.0760 | +0.1795 → +0.0866 |
| VAL, 218 | 67 → 49 | 74 → 49 | 74 → 46 | 76 → 0 | −0.8118 → +0.1161 | +0.1180 → +0.1161 |
| ETH, 218 | 7 → 5 | 7 → 5 | 0 | 0 | +0.0090 → +0.0064 | +0.0090 → +0.0064 |
| Latest DAI, 23 | 14 | 14 | 0 | 2 → 1 | +0.3902 → +0.5441 | +0.6468 → +0.6688 |
| Latest KUSD, 23 | 18 | 18 | 0 | 3 → 1 | +0.1600 → +0.3980 | +0.4578 → +0.4994 |
| Latest VAL, 23 | 12 → 10 | 12 → 10 | 0 | 0 | +0.9561 → +0.7968 | +0.9561 → +0.7968 |
| Latest ETH, 23 | 7 → 5 | 7 → 5 | 0 | 0 | +0.0855 → +0.0611 | +0.0855 → +0.0611 |

V9 gained 19 starts with a sale and lost 69 compared with v8. The latest four lost starts were
two ETH and two VAL. Two recent positions remained open, one DAI and one KUSD. Mean cash improved
despite the loss of trades, while the overall mean including estimated liquidation value fell
slightly. The latest share of cash gain from VAL fell from 60.1% to 44.3%.

Only 25 distinct pair and sale hours generated the 211 trips. Ten overlapping purchases of
DAI at hour 2169 produced 40.16 XOR of round-trip gains against 110.13 XOR in total cash gains
across all 872 simulated accounts. This concentration makes the estimate particularly uncertain.
Running the optimistic capacity calculation with both waits set to five minutes yields 439
possible starts, including 67 recent starts. There is room to improve delayed coverage.

### When just the fill is slow

A fast initial quote can still lead to an order that takes five minutes to fill. A rule
that used the eventual delay to reject the order would be looking ahead.

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 247 → 259 | 300 → 313 | 125 → 129 | 212 → 211 | −0.4778 → −0.4720 | +0.1811 → +0.1824 |
| Excluding VAL, 654 | 168 → 171 | 190 → 194 | 107 → 111 | 145 → 144 | −0.5233 → −0.5141 | +0.1450 → +0.1465 |
| Latest 92 | 54 | 59 → 60 | 7 | 1 → 0 | +0.1623 → +0.2126 | +0.1953 → +0.2126 |
| Latest excluding VAL, 69 | 45 | 50 → 51 | 0 | 1 → 0 | +0.2034 → +0.2704 | +0.2473 → +0.2704 |

## Sensitivity to timing

These are minimum waits. The model uses the first recorded quote at or after the wait, then
the first recorded fill at or after the second wait. As in v8, if either wait exceeds ten
minutes, the replay skips the order. A fill below the minimum costs a fee. Sparse observations
make a missed recording indistinguishable from a missed trade. From hour 168 onward, only
1,792 of 22,232 pair-hours had both records in the allowed windows at five minutes, compared
with 5,920 at one minute. This limits what the test says about a continuously observed market.

| Start shift | Quote / fill in seconds | With a sale | Trips | Failed orders | Still holding | Mean cash | Latest mean cash excluding VAL |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 h | 30 / 30 | 581 → 597 of 872 | 1130 → 1154 | 49 → 50 | 12 → 11 | +0.4562 → +0.4676 | +0.2626 → +0.2996 |
| 0 h | 60 / 60 | 583 → 601 of 872 | 1156 → 1181 | 14 → 12 | 6 → 5 | +0.5121 → +0.5245 | +0.5023 → +0.5392 |
| 0 h | 90 / 90 | 566 → 572 of 872 | 1032 → 1045 | 70 → 71 | 18 → 17 | +0.4034 → +0.4146 | +0.5067 → +0.5436 |
| 0 h | 120 / 120 | 525 → 497 of 872 | 862 → 793 | 140 → 86 | 40 → 31 | +0.1989 → +0.2138 | +0.4335 → +0.4645 |
| 0 h | 180 / 180 | 306 → 209 of 872 | 375 → 228 | 179 → 95 | 207 → 20 | −0.4811 → +0.0710 | +0.1838 → +0.2698 |
| 0 h | 240 / 240 | 297 → 209 of 872 | 366 → 228 | 173 → 95 | 216 → 20 | −0.5050 → +0.0723 | +0.1424 → +0.2862 |
| 0 h | 270 / 270 | 299 → 219 of 872 | 374 → 241 | 126 → 85 | 215 → 20 | −0.4588 → +0.1015 | +0.3746 → +0.3755 |
| 0 h | 300 / 300 | 253 → 203 of 872 | 288 → 211 | 145 → 102 | 208 → 7 | −0.4923 → +0.1263 | +0.2119 → +0.3344 |
| 0 h | 330 / 330 | 219 → 148 of 872 | 240 → 150 | 128 → 68 | 178 → 12 | −0.4216 → +0.0738 | −0.0951 → +0.1893 |
| 0 h | 360 / 360 | 138 → 116 of 872 | 146 → 117 | 108 → 58 | 164 → 24 | −0.4906 → +0.0263 | −0.0290 → +0.1451 |
| 0 h | 60 / 300 | 247 → 259 of 872 | 300 → 313 | 125 → 129 | 212 → 211 | −0.4778 → −0.4720 | +0.2034 → +0.2704 |
| 0 h | 300 / 60 | 253 → 199 of 872 | 288 → 207 | 159 → 109 | 209 → 15 | −0.5056 → +0.0881 | +0.2323 → +0.3344 |
| 6 h | 60 / 60 | 586 → 599 of 872 | 1159 → 1180 | 12 → 11 | 7 → 5 | +0.5088 → +0.5244 | +0.4761 → +0.5166 |
| 12 h | 60 / 60 | 586 → 601 of 872 | 1154 → 1177 | 14 → 13 | 10 → 8 | +0.4955 → +0.5110 | +0.4049 → +0.4448 |
| 18 h | 60 / 60 | 579 → 595 of 868 | 1147 → 1170 | 14 → 12 | 7 | +0.5062 → +0.5145 | +0.4211 → +0.4645 |
| 6 h | 300 / 300 | 250 → 202 of 872 | 284 → 210 | 146 → 102 | 209 → 5 | −0.4967 → +0.1303 | +0.1856 → +0.3081 |
| 12 h | 300 / 300 | 254 → 203 of 872 | 288 → 209 | 151 → 103 | 208 → 6 | −0.4985 → +0.1257 | +0.1357 → +0.2582 |
| 18 h | 300 / 300 | 252 → 202 of 868 | 289 → 209 | 150 → 104 | 205 → 5 | −0.4816 → +0.1318 | +0.2709 → +0.3453 |

The split stays fixed as the start hour moves. The 18-hour shift drops one start per pair
and leaves 66 latest starts excluding VAL. Different offsets still reuse the same history.

## Costs and other scenarios

Each 14-day account reserves 2 XOR for network fees. Orders use 1–8 XOR in 0.01 XOR steps
with a 12% pool share limit. Projected sale impact is capped at 12% and actual sale impact
at 14%. Each swap pays a 0.6% pool fee on the XOR side. Slippage is 0.5% per leg. Each
submitted swap including a failure costs 0.100021 XOR. The minimum sale receipt less its
fee must cover 103% of the principal, purchase fee and failed sale fees. Failed buys
reduce cash separately. Each simulation returns the pool to its recorded path after fills.

### Network fees 25% higher

Each submission costs 0.12502625 XOR. With one minute per step the results were as follows.

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 483 → 494 | 803 → 815 | 30 | 32 → 31 | +0.3249 → +0.3340 | +0.4250 → +0.4322 |
| Excluding VAL, 654 | 334 → 345 | 576 → 588 | 30 | 25 → 24 | +0.3552 → +0.3666 | +0.4651 → +0.4742 |
| Latest 92 | 65 → 72 | 85 → 92 | 10 | 1 | +0.5965 → +0.6202 | +0.6309 → +0.6546 |
| Latest excluding VAL, 69 | 42 → 49 | 45 → 52 | 10 | 1 | +0.3842 → +0.4158 | +0.4301 → +0.4617 |

With the higher fees and five minutes per step, mean cash remained positive in v9.

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 188 → 141 | 201 → 146 | 106 → 78 | 164 → 19 | −0.4361 → +0.0585 | +0.1517 → +0.1325 |
| Excluding VAL, 654 | 146 → 111 | 159 → 116 | 48 | 107 → 19 | −0.3447 → +0.0515 | +0.1767 → +0.1502 |
| Latest 92 | 37 → 38 | 37 → 38 | 0 | 5 → 1 | +0.3044 → +0.4582 | +0.4877 → +0.4927 |
| Latest excluding VAL, 69 | 25 → 28 | 25 → 28 | 0 | 5 → 1 | +0.0958 → +0.3526 | +0.3403 → +0.3985 |

### Competing swap at standard speed

Trade 0.25% of the input reserve in the same direction just before each fill.

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 581 → 599 | 1117 → 1142 | 23 → 21 | 8 → 7 | +0.4438 → +0.4555 | +0.4638 → +0.4737 |
| Excluding VAL, 654 | 406 → 416 | 793 → 810 | 22 → 20 | 6 → 5 | +0.4783 → +0.4921 | +0.4991 → +0.5105 |
| Latest 92 | 78 | 127 → 133 | 0 | 0 | +0.6549 → +0.6806 | +0.6549 → +0.6806 |
| Latest excluding VAL, 69 | 55 | 87 → 93 | 0 | 0 | +0.4549 → +0.4892 | +0.4549 → +0.4892 |

### Immediately receiving the minimum

Fill both legs at their minimum outputs at the respective closes. This removes timing risk.
V9 left one more position open and earned slightly less cash overall in this scenario.

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 590 → 603 | 1221 → 1244 | 0 | 24 → 25 | +0.3814 → +0.3788 | +0.4329 → +0.4345 |
| Excluding VAL, 654 | 414 → 417 | 881 → 894 | 0 | 19 → 20 | +0.3937 → +0.3886 | +0.4484 → +0.4488 |
| Latest 92 | 82 | 139 → 145 | 0 | 0 | +0.5358 → +0.5618 | +0.5358 → +0.5618 |
| Latest excluding VAL, 69 | 59 | 98 → 104 | 0 | 0 | +0.2945 → +0.3290 | +0.2945 → +0.3290 |

## Reproduction

Use the nine local [development files](smart-pairs/development.json) covering March 1 through
October 25, 2026. Start at hour 168 and advance by 24 hours, keeping complete 336-hour sessions.
For non-overlapping runs advance by 336 hours. At September 19, 2026 at 01:00 UTC, 728 sessions
had ended, 52 crossed the split and 92 began at or after it.

- Run `yarn tsx scripts/bots/pairs-compare.ts` for the [standard comparison](smart-pairs-v9.csv).
- Add `--five-minutes` for the [five-minute comparison](smart-pairs-v9-five-minutes.csv) or
  `--slow-fill` for a one-minute quote and a five-minute fill. Add `--higher-fees` to any run
  to raise the network fees. The minimum scenario always uses immediate receipts.
- For other timings pass `quoteMs` and `fillMs` to the function returned by `preparePairReplay`
  and add the start shift to 168. Run `yarn tsx scripts/bots/pairs-capacity.ts` for the standard
  capacity check. The same two timing flags also work on the capacity check.

Both CSV files contain 384 rows with XOR amounts to 18 decimal places. The standard comparison
reproduced all 336 earlier policy rows exactly. For each of the 872 starts at both standard
and five-minute execution, the cached v9 replay matched a direct `runSession` result including
trades, missed quotes, fees and balances. The app does not consume these files.
