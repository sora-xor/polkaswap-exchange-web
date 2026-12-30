# Smart v8 development replay

[Smart v8](../bots-smart-pairs.md#smart-v8) completed a round trip in **583 of 872 sessions**,
up from 551 in [v7](smart-pairs-v7.md). DAI gained 11 sessions and KUSD gained 21. Failed orders
fell from **110 to 14**. Mean spendable XOR gained per session rose 6.5% after fees. Six positions
remained open, down from eight. The worst cash change was still −2.9820 XOR.

In the latest 92 sessions, the same 78 sessions traded. DAI and KUSD each gained one round trip.
Mean cash gains increased by 5.3% overall and 10.3% excluding VAL. VAL produced the same amount
of cash in this slice and its share fell from 48.9% to 46.5%. Across all 872 starts its share
fell from 18.9% to 18.4%.

**These are development simulations.** The same records, including the latest 92, informed the
rules. Adjacent starts share 13 of 14 days. The recent 128 sales occurred at only 18 distinct
combinations of market and hour. A five-minute wait at each execution step produced a mean
cash loss for both versions, with v8 performing worse. There is no stop-loss or forced sale.

## Completed sessions and cash

Tables compare **v7 → v8**. A single value means the results agree at the displayed precision.
Each session starts with 10 XOR. A round trip is one purchase followed by one whole-position
sale. Sessions with a sale can buy again. Fully exited sessions have a sale and no tokens left.
Closed ahead means fully exited with more than 10 XOR after all fees.

**Mean cash** is the average change in spendable XOR across every start, including idle ones.
Unsold tokens get no credit. **Mean net** adds the amount a sale at the last observed pool
minimum would return after its fee, floored at zero. The bot may be unable to make that sale.
Cash and marked changes are in XOR per session.

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 551 → 583 | 1112 → 1156 | 110 → 14 | 8 → 6 | +0.4807 → +0.5121 | +0.5019 → +0.5272 |
| Excluding VAL, 654 | 376 → 408 | 792 → 831 | 94 → 14 | 6 → 4 | +0.5199 → +0.5571 | +0.5424 → +0.5715 |
| Latest 92 | 78 | 126 → 128 | 3 → 0 | 0 | +0.6687 → +0.7039 | +0.6687 → +0.7039 |
| Latest excluding VAL, 69 | 55 | 86 → 88 | 3 → 0 | 0 | +0.4554 → +0.5023 | +0.4554 → +0.5023 |
| Before the split, 728 | 454 → 482 | 956 → 994 | 107 → 14 | 8 → 6 | +0.4827 → +0.5151 | +0.5082 → +0.5333 |
| Non-overlapping, 64 | 39 → 43 | 80 → 84 | 7 → 1 | 0 | +0.5302 → +0.5528 | +0.5302 → +0.5528 |
| Non-overlapping excluding VAL, 48 | 25 → 29 | 57 → 61 | 6 → 1 | 0 | +0.5774 → +0.6055 | +0.5774 → +0.6055 |
| Latest non-overlapping, 8 | 6 | 9 | 1 → 0 | 0 | +0.6384 → +0.6672 | +0.6384 → +0.6672 |

| Starts | Fully exited | Closed ahead | Cash losses | Worst cash | Worst marked | Distinct sale hours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 544 → 577 | 543 → 577 | 19 → 9 | −2.9820 | −0.4057 → −0.1000 | 127 → 138 |
| Excluding VAL, 654 | 371 → 404 | 370 → 404 | 15 → 7 | −2.9820 | −0.4057 → −0.1000 | 92 → 102 |
| Latest 92 | 78 | 78 | 0 | 0 | 0 | 16 → 18 |
| Latest excluding VAL, 69 | 55 | 55 | 0 | 0 | 0 | 12 → 14 |

V8 kept every v7 start that completed a sale. Comparing the same market and start hour, 189
sessions finished with more spendable XOR, 671 were unchanged and 12 DAI sessions finished
with less. In the latest 92, 27 improved and 65 were unchanged. Failed orders fell in 85
sessions and increased in none.

All six sessions still holding had made at least one sale. DAI, KUSD and VAL each had two
unsold positions. The largest simulated drawdown in marked value was 38.81% overall and
9.41% in the latest starts in both versions. Even in the 64 non-overlapping sessions,
one v8 start lost money to an unsuccessful order.

## Where the gains came from

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DAI, 218 | 190 → 201 | 438 → 455 | 85 → 5 | 4 → 2 | +1.0389 → +1.1309 | +1.0914 → +1.1590 |
| KUSD, 218 | 173 → 194 | 335 → 357 | 9 | 2 | +0.4999 → +0.5195 | +0.5149 → +0.5345 |
| VAL, 218 | 175 | 320 → 325 | 16 → 0 | 2 | +0.3629 → +0.3769 | +0.3806 → +0.3945 |
| ETH, 218 | 13 | 19 | 0 | 0 | +0.0209 → +0.0210 | +0.0209 → +0.0210 |
| Latest DAI, 23 | 19 | 39 → 40 | 3 → 0 | 0 | +0.7611 → +0.8890 | +0.7611 → +0.8890 |
| Latest KUSD, 23 | 23 | 28 → 29 | 0 | 0 | +0.4066 → +0.4190 | +0.4066 → +0.4190 |
| Latest VAL, 23 | 23 | 40 | 0 | 0 | +1.3086 | +1.3086 |
| Latest ETH, 23 | 13 | 19 | 0 | 0 | +0.1985 → +0.1989 | +0.1985 → +0.1989 |

Excluding VAL accounts for 39 of the 44 additional trips. In the latest slice, an extra DAI
purchase at hour 5280 sold at 5298, a sale hour already shared by 11 earlier starts.
The extra KUSD purchase at 5052 sold at 5067. In ten overlapping ETH starts the sale moved
from 5420 to 5421. The simulations reset the market to its historical path after each fill.
They do not model many users sending the same order together.

The [capacity calculation](../../scripts/bots/pairs-capacity.ts) separately searches the order
grid with perfect timing. It skips failures and ignores signals, recovery estimates and projected
impact. It retains the entry deadline, history, recorded quotes and fills, purchase and sale
limits, actual impact, minimum outputs, fees and margin. The app never sees this calculation.

| Pair | V8 with a sale / 218 | Possible / 218 | Latest v8 / 23 | Latest possible / 23 |
| --- | ---: | ---: | ---: | ---: |
| DAI | 201 | 208 | 19 | 19 |
| KUSD | 194 | 203 | 23 | 23 |
| VAL | 175 | 215 | 23 | 23 |
| ETH | 13 | 13 | 13 | 13 |

The optimistic count is 639 of 872 and 424 of 654 excluding VAL. Of the 56 remaining possible
sessions, 40 are VAL. The latest possible sessions match v8 start for start. Ten ETH sessions
lack depth for a minimum order and four DAI sessions have no qualifying round trip. This bound
applies only to coverage under the recorded execution assumptions. Changing timing or fees
changes the opportunities.

## Orders and costs

Each 14-day session reserves 2 XOR for fees. Purchases are 1–8 XOR in 0.01 XOR steps with a
12% pool share limit. Projected sale impact is capped at 12% and actual sale impact at 14%.
The model applies a 0.6% pool fee on the XOR side, 0.5% slippage per leg and 0.100021 XOR per
submitted swap, including failures. A sale at minimum output must cover 103% of the principal,
purchase fee and failed sale fees after paying its own fee. Failed purchases reduce cash
separately. Total network fees below sum independent simulated sessions.

| Starts | Failed orders | Late signals | Network fees | Median net | Marked losses |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 872 | 110 → 14 | 717 → 769 | +234.2492 → +233.2490 | +0.1745 → +0.2136 | 14 → 4 |
| Excluding VAL, 654 | 94 → 14 | 551 → 608 | +168.4354 → +168.0353 | +0.1731 → +0.2173 | 11 → 3 |
| Latest 92 | 3 → 0 | 54 → 58 | +25.5054 → +25.6054 | +0.3188 → +0.3229 | 0 |
| Latest excluding VAL, 69 | 3 → 0 | 53 → 57 | +17.5037 → +17.6037 | +0.2201 → +0.2343 | 0 |

The quote uses the first recorded pool state at least 60 seconds after the close and the fill
uses the first state at least 60 seconds after the quote. A wait over ten minutes at either
step skips the signal without submitting an order. A submitted swap below its minimum fails
and still pays a fee. Three checks isolate the effects of the new rules.

- **Quote movement.** Removing just the price drift check increased failures from 14 to 72
  with the same 1,156 round trips. It brought back three failures in the latest 92.
- **Order size.** Keeping the older 110% fee-based size allowance on supported dips preserved
  the same completed sessions and trips. It reduced mean cash to +0.5087 overall and +0.6849
  recently. The new 125% allowance therefore accounts for about 54% of the recent cash improvement.
  It can increase the amount at risk even though the order and impact ceilings stay fixed.
- **Fee burden.** For additional projections v8 limits 103% of the purchase fee plus the sale fee
  to 10% of the purchase amount. Removing that check gave 592 completed sessions and +0.5130
  mean cash, with all nine extra sessions in VAL. At 25% higher fees the unchecked version left
  47 positions open and returned +0.2827 in mean cash. Keeping the check reduced this to
  32 open positions and raised mean cash to +0.3249.

## Execution sensitivity

### Network fees 25% higher

Increase each network fee to 0.12502625 XOR for sizing, available reserves and settlement,
keeping the 60-second waits. The higher fees reduce cash and leave more open positions in
both versions.

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 469 → 483 | 787 → 803 | 130 → 30 | 33 → 32 | +0.3019 → +0.3249 | +0.4013 → +0.4250 |
| Excluding VAL, 654 | 320 → 334 | 560 → 576 | 110 → 30 | 26 → 25 | +0.3269 → +0.3552 | +0.4360 → +0.4651 |
| Latest 92 | 64 → 65 | 83 → 85 | 23 → 10 | 1 | +0.5574 → +0.5965 | +0.5918 → +0.6309 |
| Latest excluding VAL, 69 | 41 → 42 | 43 → 45 | 23 → 10 | 1 | +0.3320 → +0.3842 | +0.3779 → +0.4301 |

### A competing swap

Trade 0.25% of the input reserve in the same direction immediately before each recorded fill.

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 549 → 581 | 1074 → 1117 | 119 → 23 | 10 → 8 | +0.4151 → +0.4438 | +0.4412 → +0.4638 |
| Excluding VAL, 654 | 374 → 406 | 755 → 793 | 102 → 22 | 8 → 6 | +0.4433 → +0.4783 | +0.4722 → +0.4991 |
| Latest 92 | 78 | 126 → 127 | 3 → 0 | 0 | +0.6230 → +0.6549 | +0.6230 → +0.6549 |
| Latest excluding VAL, 69 | 55 | 86 → 87 | 3 → 0 | 0 | +0.4123 → +0.4549 | +0.4123 → +0.4549 |

### Minimum receipts at the close

Fill each swap at its minimum immediately at the close. This removes missed quotes and delays,
so this scenario cannot establish a worst-case loss.

| Starts | With a sale | Round trips | Failed orders | Still holding | Mean cash | Mean net |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All 872 | 556 → 590 | 1148 → 1221 | 0 | 30 → 24 | +0.3436 → +0.3814 | +0.4046 → +0.4329 |
| Excluding VAL, 654 | 384 → 414 | 850 → 881 | 0 | 19 | +0.3824 → +0.3937 | +0.4344 → +0.4484 |
| Latest 92 | 82 | 138 → 139 | 0 | 0 | +0.5315 → +0.5358 | +0.5315 → +0.5358 |
| Latest excluding VAL, 69 | 59 | 97 → 98 | 0 | 0 | +0.2887 → +0.2945 | +0.2887 → +0.2945 |

### Start times and delays

Keep the split fixed and shift each start, or change both minimum waits. The 18-hour shift
loses the last start in each market, leaving 868 starts and 66 recent starts excluding VAL.

| Start offset | Delay per step | With a sale | Trips | Failed orders | Still holding | Mean cash | Latest mean cash excluding VAL |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 h | 60 s | 551 → 583 of 872 | 1112 → 1156 | 110 → 14 | 8 → 6 | +0.4807 → +0.5121 | +0.4554 → +0.5023 |
| 6 h | 60 s | 554 → 586 of 872 | 1116 → 1159 | 108 → 12 | 8 → 7 | +0.4826 → +0.5088 | +0.4435 → +0.4761 |
| 12 h | 60 s | 554 → 586 of 872 | 1112 → 1154 | 110 → 14 | 12 → 10 | +0.4647 → +0.4955 | +0.3722 → +0.4049 |
| 18 h | 60 s | 545 → 579 of 868 | 1106 → 1147 | 109 → 14 | 9 → 7 | +0.4760 → +0.5062 | +0.3900 → +0.4211 |
| 0 h | 30 s | 551 → 581 of 872 | 1098 → 1130 | 98 → 49 | 17 → 12 | +0.4075 → +0.4562 | +0.2157 → +0.2626 |
| 0 h | 90 s | 534 → 566 of 872 | 989 → 1032 | 142 → 70 | 19 → 18 | +0.3755 → +0.4034 | +0.4598 → +0.5067 |
| 0 h | 120 s | 492 → 525 of 872 | 808 → 862 | 186 → 140 | 46 → 40 | +0.1706 → +0.1989 | +0.3748 → +0.4335 |
| 0 h | 300 s | 229 → 253 of 872 | 263 → 288 | 164 → 145 | 194 → 208 | −0.4435 → −0.4923 | +0.2383 → +0.2119 |

At five minutes per step, v8 left 208 positions open and lost 0.4923 spendable XOR per start
on average. At two minutes the mean gain was only 0.1989 XOR with 40 positions still open.
The sampling interval and missed execution opportunities matter even with the same prices.

## Reproduction

Run `yarn tsx scripts/bots/pairs-compare.ts` and `yarn tsx scripts/bots/pairs-capacity.ts` from
the repository root with the nine local [development files](smart-pairs/development.json)
covering March 1 through October 25, 2026. The [336-row comparison](smart-pairs-v8.csv) reports
XOR to 18 decimal places. The 288 earlier policy rows matched the previous run exactly.

Start at hour 168 and advance 24 hours per start, or 336 hours for non-overlapping sessions.
Keep complete 336-hour sessions. Of the 872 starts, 728 ended by September 19, 2026 at 01:00 UTC,
52 crossed that split and 92 started at or after it. All 872 cached v8 recorded runs matched
uncached `runSession` results individually. Caching separates first and repeat entries as well
as time boundaries, including 48 hours for purchases and 96 hours for volatile sales.

For the timing checks add the offset to 168 or set both `quoteMs` and `fillMs` in the rule
passed to `preparePairReplay(series, policy)(start, rule, costs)`. For the higher fee check
run `yarn tsx scripts/bots/pairs-compare.ts --higher-fees`. This sets both network fees to
`125026250000000000n` base units and charges that amount for every failed order too.
The CSV contains the standard recorded, competing-swap and minimum scenarios.
