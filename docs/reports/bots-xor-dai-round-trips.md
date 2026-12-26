# XOR/DAI paper strategy results before the reserve strategies

See the [reserve comparison](bots-xor-dai-reserves.md) for all nine losing Session pulse weeks and the [momentum comparison](bots-xor-dai-momentum.md) for the current default. The figures below describe the earlier strategies on the same data.

**Session pulse** and **Session swing** each finished the latest 14 days with **11.5236 XOR from 10 XOR** after modeled fees, slippage and price impact. Both made six swaps and sold every DAI lot. Swing premium finished with 11.3373 XOR after four swaps. To reproduce the defaults in **Bots → Try a strategy → XOR → DAI**, choose **2 XOR** and **14 days**. Sort by **XOR balance before selling DAI** to compare actual simulated balances. Expand the trade log for each sale’s gain or loss.

Session pulse was the first choice because it traded in **30 of 35** separate weeks and closed all its lots across 17 separate two-week starts. Session swing traded in 28 weeks and earned more XOR across those weekly resets. Both completed 44 weekly round trips, up from 34 for Swing premium. Two of the five idle weeks for Session pulse only supplied warm-up data.

**More activity came with more losses.** Across the [previously idle weeks](#did-the-extra-trades-pay-for-themselves), Session swing added 0.1690 XOR and Session pulse lost 1.5719 XOR. Session pulse lost nine weeks and Session swing lost six, compared with two for Swing premium. Both new strategies allow a sale at a loss in the final six hours. They ended the weekly runs with more XOR on hand than Swing premium, but Swing premium had a higher estimated total value including its unsold DAI. Starting Session pulse fresh for just the last week left DAI open and a combined value of **9.4211 XOR**.

**These results are in sample.** The main searches for [the session strategies](../bots-quant-loop.md#session-pulse-and-session-swing) alone explored over 48,000 settings, including overlapping variants. We used these same dates to choose the rules, including the timing of sales. No independent forward sample has tested them. The [reviewed paper limits](#impact-limits-in-paper-sessions) can block purchases and sales. No real trades were placed.

## Latest 14 days

The 336 hourly observations run from 1 December 2026 at 01:00 UTC through 15 December at 00:00 UTC (09:00 in Tokyo). Each strategy starts with 10 XOR and spends 2 XOR per purchase. The base case uses a fixed historical network fee of about 0.10 XOR per swap and 0.5% slippage. The higher-cost case uses about 0.125 XOR and 1% slippage. Both include a 0.6% pool fee. The model applies price impact and costs on both legs. **XOR balance** counts only XOR held. **Value** includes estimated proceeds after all costs of selling any outstanding DAI at the final pool. That sale may fail the strategy's own target.

| Strategy       | Swaps | XOR balance | DAI left | Value in XOR | Value at higher cost | Value from a fresh 7-day start |
| -------------- | ----: | ----------: | -------: | -----------: | -------------------: | -----------------------------: |
| Session pulse  |     6 |     11.5236 |        0 |      11.5236 |              11.2493 |                         9.4211 |
| Session swing  |     6 |     11.5236 |        0 |      11.5236 |              11.2493 |                             10 |
| Swing premium  |     4 |     11.3373 |        0 |      11.3373 |              11.1803 |                             10 |
| Swing return   |     4 |     11.1638 |        0 |      11.1638 |              11.0815 |                             10 |
| Active range   |     4 |     11.1638 |        0 |      11.1638 |              11.0815 |                         9.6274 |
| Range switch   |     3 |      8.2641 |   8.7147 |      10.2150 |              10.0691 |                         9.8509 |
| Two-way dip    |     0 |          10 |        0 |           10 |                   10 |                             10 |
| Rebound target |     0 |          10 |        0 |           10 |                   10 |                             10 |
| Daily recovery |     2 |     10.8787 |        0 |      10.8787 |              10.7982 |                             10 |
| Hold XOR       |     0 |          10 |        0 |           10 |                   10 |                             10 |

### What happened to the XOR

| Strategy                | Buy (UTC)   | DAI received for 2 XOR | Sale (UTC)  | XOR returned before network fees | Net gain in XOR after both fees |
| ----------------------- | ----------- | ---------------------: | ----------- | -------------------------------: | ------------------------------: |
| Both session strategies | 1 Dec 06:00 |               8.535340 | 2 Dec 09:00 |                         3.078764 |                       +0.878722 |
| Both session strategies | 2 Dec 21:00 |               8.820220 | 5 Dec 02:00 |                         2.728207 |                       +0.528165 |
| Both session strategies | 5 Dec 23:00 |               7.231268 | 8 Dec 20:00 |                         2.316789 |                       +0.116748 |
| Both swing strategies   | 1 Dec 06:00 |               8.535340 | 2 Dec 09:00 |                         3.078764 |                       +0.878722 |
| Swing premium           | 2 Dec 20:00 |               8.590322 | 5 Dec 02:00 |                         2.658577 |                       +0.458536 |
| Swing return            | 2 Dec 18:00 |               8.018715 | 5 Dec 02:00 |                         2.485117 |                       +0.285075 |
| Active range            | 1 Dec 02:00 |               8.535340 | 2 Dec 09:00 |                         3.078764 |                       +0.878722 |
| Active range            | 2 Dec 18:00 |               8.018715 | 5 Dec 02:00 |                         2.485117 |                       +0.285075 |

Each session strategy paid 0.600123675538243956 XOR in network fees and declined 327 offers. The largest decline from a prior peak was 3.13%. The second purchase came one hour later than Swing premium's and added about 0.0696 XOR to the gain. The third sale came after 69 hours and met the reduced 5% target. None of these sales used the final six-hour allowance for a loss.

Swing premium waited two more hours for its second purchase, acquiring 0.571607 more DAI at the same XOR cost. Both sold at the same hour, accounting for the 0.173460 XOR difference. Each paid 0.400082450358829304 XOR in network fees and declined 329 offers. The biggest drop from a prior peak was 3.33% for Swing premium and 4.44% for Swing return.

Active range paid 0.400082450358829304 XOR in network fees and declined 91 offers. Its largest drop from a prior peak was 4.44%. Both sales were complete by 5 December. At that point the 10% balance target prevented further purchases. The higher-cost run also ended entirely in XOR. A 1 XOR order left DAI open and finished at 9.9996 XOR in value.

Range switch closed one lot on 5 December, declined 330 offers and bought again on 14 December at 18:00. Its maximum drawdown was 3.14%. Active range and Range switch each made one purchase and no sale in the separate seven-day runs. Open positions can lose more if DAI continues to fall in XOR terms.

### What changed with a fresh seven-day start

Session pulse spent 2 XOR plus a network fee and finished with 7.899979 XOR and 6.861443 DAI. Even the lower minimum sale output in the final six hours was out of reach. Session swing made no purchase. Neither made a trade at the higher costs. The sale on 8 December in the two-week run required DAI bought on 5 December, before this shorter test began.

From 8 December at 01:00 UTC through 15 December at 00:00 UTC Swing premium and Swing return each declined 167 offers and spent no fees. To measure the opportunity available, we ignored all entry signals and impact ceilings and tried every purchase followed by a later full sale. We kept actual pool impact, fees, slippage and the one-hour execution delay. The first close supplies the first signal, leaving 166 possible entry hours and 13,861 buy and sale combinations. This hindsight check is confined to the tests.

Only **37 of 13,861** combinations at 2 XOR gained anything, across 15 entry hours. Even the best earned **0.012264 XOR** after costs, below Swing return's 0.04 XOR and Swing premium's 0.16 XOR targets. At higher costs even the best lost 0.059721 XOR. At base costs a 1 XOR order always lost money, while a 3 XOR order could reach the 2% target from just two entry hours. Neither strategy requires trading to meet a quota.

### When fees change the outcome

Increasing network fees and slippage changes which offers clear the minimum. At 1.5 times the base network fee with 1% slippage, both session strategies stayed idle while Swing premium and Swing return closed one lot each. Active range and Range switch both lost value and held DAI. Figures below show the ending portfolio value after modeled costs with the number of swaps in parentheses. A zero means there were no swaps.

| Network fee per swap, XOR | Slippage each way | Each session strategy | Swing premium | Swing return | Active range | Range switch |
| ------------------------- | ----------------: | --------------------: | ------------: | -----------: | -----------: | -----------: |
| 0.100020612589707326      |              0.5% |           11.5236 (6) |   11.3373 (4) |  11.1638 (4) |  11.1638 (4) |  10.2150 (3) |
| 0.100020612589707326      |                1% |           11.3493 (4) |   11.2804 (4) |  11.1086 (4) |  11.1086 (4) |  10.1691 (3) |
| 0.125025765737134158      |                1% |           11.2493 (4) |   11.1803 (4) |  11.0815 (4) |  11.0815 (4) |  10.0691 (3) |
| 0.150030918884560989      |                1% |           10.0000 (0) |   10.4011 (2) |  10.3321 (2) |   9.9121 (3) |   9.7305 (1) |
| 0.200041225179414652      |                1% |           10.0000 (0) |   10.0000 (0) |  10.3011 (2) |   9.9315 (3) |  10.0000 (0) |
| 0.250051531474268315      |                1% |           10.0000 (0) |   10.0000 (0) |  10.0000 (0) |  10.0000 (0) |  10.0000 (0) |

### How development affected these numbers

A more aggressive trial reduced idle weeks to three but added two losing sales and finished with about 8.30 extra XOR across the weekly starts. We kept Session pulse at five idle weeks and 8.85 extra XOR. A fixed session deadline changes the minimum proceeds even when the price path is identical. Extending the run or restarting the bot can change its trades.

The tests explored different lookbacks, average and percentile references, direction filters, entry cushions and sale targets. A 25% daily range threshold for Active range lost roughly 0.39 XOR in aggregate over 99 overlapping June–September starts. Active range and Range switch use 15%. The swing strategies use 12%. In exploratory replays, moving Swing premium’s threshold to 10% reduced the latest two-week gain from 1.3373 to 0.4585 XOR. With a 15% threshold it ended with unsold DAI. This sensitivity is one reason to treat the December result cautiously.

We added the 10% settled balance target after inspecting the December extension. Without it, Active range bought again on 10 December and ended the latest test with 9.0638 XOR and 7.7494 DAI worth a combined 10.7912 XOR. The stop reduced the number of open lots from six to five across the 17 two-week sessions below, but also reduced their combined gain from 6.7925 to 5.9003 XOR. It can leave a long-running bot idle after an early gain.

Moving the 14-day window in hourly steps from the previous cutoff on 14 December at noon to the latest cutoff gives 13 heavily overlapping runs. Swing premium finished all 13 entirely in XOR, up 1.3373 to 1.4913 XOR. Swing return gained 1.1638 to 1.3178 XOR and also sold every lot. Active range ended all 13 entirely in XOR, up 1.0327 to 1.1638 XOR. Range switch gained 0.0510 to 1.3968 XOR in value, with seven runs still holding DAI. One higher-cost Range switch run lost 0.0932 XOR. These runs share almost all of their observations.

## One continuous six-week run

Carrying the original 10 XOR and the same fee budget through the 1,008 hours ending 15 December at 00:00 UTC gives a different picture from resetting weekly. The first week supplies the 168-hour lookback. Each entry below counts swaps, including a buy still open at the end.

| Strategy      | Swaps by week, oldest first | Completed round trips | Ending XOR balance | Ending value in XOR | Value at higher cost |
| ------------- | --------------------------- | --------------------: | -----------------: | ------------------: | -------------------: |
| Session pulse | 0, 1, 2, 2, 4, 1            |                     5 |            12.0223 |             12.0223 |              11.1139 |
| Session swing | 0, 1, 4, 0, 4, 1            |                     5 |            11.6491 |             11.6491 |              11.2298 |
| Swing premium | 0, 1, 3, 1, 3, 0            |                     4 |            11.8522 |             11.8522 |              11.9190 |
| Swing return  | 0, 1, 3, 1, 3, 0            |                     4 |            11.5847 |             11.5847 |              11.4477 |
| Active range  | 0, 1, 3, 3, 1, 0            |                     4 |            11.2192 |             11.2192 |              11.2492 |
| Range switch  | 0, 1, 3, 1, 3, 1            |                     4 |             9.9566 |             11.9075 |              11.6059 |
| Two-way dip   | 0, 0, 2, 0, 0, 0            |                     1 |            10.1648 |             10.1648 |              10.1339 |

This is a continuous research replay. The app limits these paper sessions to 14 days. Both session strategies last sold on 8 December. Swing premium and Swing return last sold on 5 December. In a separate 29-week continuous archive replay each used 18 swaps, leaving too little of the original fee reserve to open another lot. Swing premium ended at 12.9982 XOR and Swing return at 12.0067 XOR.

Active range last sold on 2 December in this run. Range switch held DAI from 14 December. Changing costs can change which trades qualify. In a separate uninterrupted 29-week archive run Active range reached its target on 8 April. Range switch spent most of the protected 2 XOR fee reserve on 18 swaps by 11 May, leaving too little for another round trip. Neither continued trading for the whole archive.

## Weekly results

The original 35 non-overlapping weeks retain their previous cutoffs of 20 September at 00:00 UTC and 14 December at 12:00 UTC for comparison. Each begins with 10 XOR, including the two weeks when the new strategies have only enough data to warm up. The totals sum changes across **350 XOR of separate starting allocations**. They do not compound. A win or loss uses the final portfolio value including unsold DAI after estimated exit costs. Idle means zero fills.

| Strategy          | Winning weeks | Losing weeks | Idle weeks |  Net XOR | Net XOR at higher cost |
| ----------------- | ------------: | -----------: | ---------: | -------: | ---------------------: |
| Session pulse     |            21 |            9 |          5 |  +8.8487 |                +8.8249 |
| Session swing     |            22 |            6 |          7 |  +9.2770 |                +7.3135 |
| Swing premium     |            20 |            2 |         13 | +11.0202 |                +6.0047 |
| Swing return      |            20 |            2 |         13 |  +7.9904 |                +5.3091 |
| Active range      |            19 |            8 |          8 |  +6.8689 |                +4.1680 |
| Range switch      |            18 |            4 |         13 | +10.2909 |                +6.5329 |
| Two-way dip       |            13 |            0 |         22 |  +3.8658 |                +1.9974 |
| Rebound target    |            12 |            1 |         22 |  +3.6784 |                +2.7169 |
| Daily recovery    |             4 |            3 |         28 |  +1.2518 |                +0.4199 |
| Patient dip       |             9 |            6 |         20 |  +1.0917 |                −2.1379 |
| Rare drop         |             8 |            7 |         20 |  +0.5502 |                −1.3390 |
| Hold XOR          |             0 |            0 |         35 |        0 |                      0 |
| Deep pullback     |             5 |            6 |         24 |  −0.4643 |                −0.0796 |
| Oversold discount |             3 |            8 |         24 |  −0.9939 |                −1.4484 |
| Confirmed turn    |             3 |            9 |         23 |  −3.2929 |                      0 |

### Did the extra trades pay for themselves?

Both session strategies traded in all 22 weeks when Swing premium traded. Their outcomes in the other 13 weeks tell a different story. The values below measure changes in XOR on hand at base costs. The two session strategies sold every lot in this comparison. Swing premium ended three weeks holding DAI.

| Strategy      | XOR change in the 22 common weeks | Additional weeks traded | Additional round trips in those weeks | Winning / losing additional weeks | XOR change in the 13 previously idle weeks |
| ------------- | --------------------------------: | ----------------------: | ------------------------------------: | --------------------------------: | -----------------------------------------: |
| Session pulse |                          +10.4206 |                       8 |                                     8 |                             2 / 6 |                                    −1.5719 |
| Session swing |                           +9.1080 |                       6 |                                     8 |                             3 / 3 |                                    +0.1690 |
| Swing premium |                           +5.1457 |                       0 |                                     0 |                             0 / 0 |                                          0 |

Session swing had the stronger weekly result for the extra activity. Session pulse retained more XOR across the [two-week starts](#seventeen-two-week-sessions). The weekly gain for Session pulse came from how it traded in the common weeks. Adding a rule that restricted its smaller first-purchase cushion to highs seen in the last 12 hours increased the change in the previously idle weeks to +0.2640 XOR, but left nine weeks idle. At higher costs, Swing premium was idle for 18 weeks. In that different subset Session pulse gained 1.1802 XOR across six additional active weeks and Session swing gained 0.9960 XOR across ten.

### Cash and open inventory

| Strategy      | Swaps | Closed lots | Weeks ending with DAI | Weeks with more XOR in cash | Change in XOR balance | Estimated net sale of remaining DAI, XOR | Declined quotes | Largest weekly drawdown |
| ------------- | ----: | ----------: | --------------------: | --------------------------: | --------------------: | ---------------------------------------: | --------------: | ----------------------: |
| Session pulse |    88 |          44 |                     0 |                          21 |               +8.8487 |                                        0 |           5,415 |                   9.78% |
| Session swing |    88 |          44 |                     0 |                          22 |               +9.2770 |                                        0 |           5,415 |                  14.00% |
| Swing premium |    71 |          34 |                     3 |                          19 |               +5.1457 |                                   5.8745 |           5,432 |                   7.95% |
| Swing return  |    78 |          38 |                     2 |                          20 |               +4.2890 |                                   3.7014 |           5,425 |                   7.93% |
| Active range  |    87 |          39 |                     9 |                          18 |               −9.4777 |                                  16.3466 |           5,334 |                   9.29% |
| Range switch  |    62 |          28 |                     6 |                          16 |               −1.6859 |                                  11.9768 |           5,441 |                   9.29% |
| Two-way dip   |    42 |          21 |                     0 |                          13 |               +3.8658 |                                        0 |             402 |                   8.01% |

Each new strategy paid 8.8018 XOR in total network fees. Of 44 sales, 12 took place in the final six hours and 10 of those lost money. A week can contain both a losing and a winning sale. At higher costs Session pulse had 12 idle weeks and Session swing had eight. Both again sold all their lots.

At higher costs both swing strategies were idle in 18 weeks. Swing premium finished five weeks holding DAI, with a total change of −3.7360 XOR in cash. Swing return had two open lots and +1.6962 XOR in cash. The main tables use the historical comparison's pool quotes. A paper bot can reject more offers under [its reviewed impact ceiling](#impact-limits-in-paper-sessions).

The completed round trips alone gained 9.4225 XOR for Active range and 10.9142 XOR for Range switch after fees. This excludes the cost of the remaining purchases. Each open lot tied up 2 XOR plus its purchase fee. For example, Active range had spent 18.9002 XOR on nine open purchases, leaving its combined XOR balance 9.4777 XOR below the starting total.

Active range and Range switch ended more weeks with additional XOR in cash than Two-way dip. Summing cash balances alone across all 35 starts, both held fewer XOR because some weeks ended with an open purchase. The two swing strategies ended with more XOR on hand than Two-way dip in aggregate at base costs. Rebound target closed 17 lots, left two open and had a 14.70% maximum weekly drawdown. At higher costs Active range was idle in 14 weeks and Range switch in 20.

### Seventeen two-week sessions

These are 14 archive and three recent sessions, aligned backwards separately from the same two cutoffs. The unmatched first archive week supplies prior closes. Each session has a fresh 10 XOR and fee reserve.

| Strategy      | Wins / losses / idle | Closed lots | Sessions ending with DAI | Change in XOR balance | Net value change, XOR | Higher-cost value change, XOR |
| ------------- | -------------------: | ----------: | -----------------------: | --------------------: | --------------------: | ----------------------------: |
| Session pulse |           14 / 3 / 0 |          38 |                        0 |              +12.0751 |              +12.0751 |                       +9.2548 |
| Session swing |           14 / 3 / 0 |          41 |                        2 |               +7.7252 |              +10.7932 |                       +8.4130 |
| Swing premium |           14 / 1 / 2 |          35 |                        1 |               +9.6588 |              +11.4996 |                       +6.5969 |
| Swing return  |           14 / 1 / 2 |          38 |                        1 |               +6.4059 |               +8.2468 |                       +5.6409 |
| Active range  |           12 / 3 / 2 |          31 |                        5 |               −2.8906 |               +5.9003 |                       +5.6586 |
| Range switch  |           13 / 1 / 3 |          29 |                        3 |               +4.7116 |              +10.5592 |                       +7.1111 |
| Two-way dip   |           11 / 0 / 6 |          20 |                        0 |               +3.7337 |               +3.7337 |                       +2.1835 |

Across these 170 XOR of separate starting allocations, the higher-cost changes in XOR on hand were +7.6512 for Session pulse, +5.4133 for Session swing, +0.7245 for Swing premium and +3.8443 for Swing return. Shifting the archive pairing to start from its first week instead of ending on its last left three of the Swing premium positions and two of the Swing return positions open at base costs.

### Moving the two-week start by one day

Across all 219 possible daily starts in the original two segments, adjacent windows overlap by 13 days. These describe how much the outcome depends on the start. They cannot establish a future win rate.

| Strategy      | Cost   | Median change in value, XOR | Worst change, XOR | Starts ending with more XOR in cash | Starts with unsold DAI | Idle starts |
| ------------- | ------ | --------------------------: | ----------------: | ----------------------------------: | ---------------------: | ----------: |
| Session pulse | Base   |                     +0.5781 |           −1.3626 |                                 184 |                      2 |           3 |
| Session swing | Base   |                     +0.7111 |           −0.7749 |                                 175 |                      8 |           2 |
| Swing premium | Base   |                     +0.5058 |           −0.3680 |                                 165 |                     34 |          21 |
| Swing return  | Base   |                     +0.2878 |           −0.3680 |                                 176 |                     23 |          21 |
| Active range  | Base   |                     +0.2688 |           −0.7592 |                                 140 |                     58 |          21 |
| Range switch  | Base   |                     +0.5178 |           −0.3680 |                                 157 |                     38 |          24 |
| Session pulse | Higher |                     +0.4348 |           −0.5036 |                                 169 |                      3 |          21 |
| Session swing | Higher |                     +0.4348 |           −0.9188 |                                 160 |                     13 |           2 |
| Swing premium | Higher |                     +0.3154 |           −0.6164 |                                 144 |                     38 |          37 |
| Swing return  | Higher |                     +0.2075 |           −0.5175 |                                 166 |                     17 |          36 |
| Active range  | Higher |                     +0.2985 |           −0.4827 |                                 137 |                     55 |          27 |
| Range switch  | Higher |                     +0.3038 |           −0.6164 |                                 126 |                     48 |          45 |

## What the quote checks change

The [eight quote strategies](../bots-quant-loop.md#checking-the-minimum-output) compare the offered minimum output with a threshold determined from the completed signal, the purchase amount and network fees. A skipped quote pays no fee. A purchase can still lose value. The model checks a conditional quote before booking any swap. It never removes a completed trade.

For both session strategies, a new purchase requires more than 12 hours left. The minimum sale starts at about 2.440041 XOR. It falls to 2.300041 after 60 hours holding that lot. In the final six hours it drops to 1.700041, allowing a loss of up to 0.5 XOR on a 2 XOR order after fees. This limits the loss on an accepted sale only. DAI left open can lose more. Each test has a fixed exclusive end one hour beyond its final observation. The time check uses the fill time.

All eight check for a sale every completed hour with an open lot except Rebound target, which waits for an average recovery or a jump. For the six earlier strategies with the modeled fees and 2 XOR order, the sale minimum is about 2.240041 XOR for Swing return, 2.360041 for Swing premium, 2.400041 for Range switch and 2.300041 for the other three. The actual check uses full precision.

The 24-hour movement filter in Two-way dip was added after observing a one-way November price drop. Omitting it would have allowed a lot that ended one weekly run down 0.2592 XOR. That observation influenced the choice of strategy. A 24-hour time stop and a trailing exit were also tested on the older presets and reduced their aggregate returns.

### Impact limits in paper sessions

For each eligible start, the SDK replay set the ceiling from a preceding review of the same length through the initial completed close, including quotes in both directions. This requires prior history, leaving 33 weekly and 15 two-week sessions. The app skips valid quotes above the limit and retries on the next completed hour, retaining any DAI. It never books a skipped swap or its fee. Marks value open inventory even when the impact limit would block an actual sale.

| Review and session | Strategy      | Cost   | Idle | Swaps | Closed lots | Open lots | Change in XOR balance | Change including estimated sales, XOR |
| ------------------ | ------------- | ------ | ---: | ----: | ----------: | --------: | --------------------: | ------------------------------------: |
| 33 weekly          | Session pulse | Base   |    3 |    83 |          41 |         1 |               +5.5880 |                               +6.8900 |
| 33 weekly          | Session swing | Base   |    5 |    83 |          41 |         1 |               +6.0163 |                               +7.3182 |
| 33 weekly          | Swing premium | Base   |   11 |    66 |          31 |         4 |               +2.0194 |                               +9.1959 |
| 33 weekly          | Swing return  | Base   |   11 |    69 |          33 |         3 |               +1.5380 |                               +6.5414 |
| 33 weekly          | Active range  | Base   |    6 |    80 |          35 |        10 |              −12.2470 |                               +5.4016 |
| 33 weekly          | Range switch  | Base   |   11 |    57 |          25 |         7 |               −4.8122 |                               +8.4665 |
| 33 weekly          | Two-way dip   | Base   |   21 |    35 |          17 |         1 |               +0.8273 |                               +2.1251 |
| 33 weekly          | Session pulse | Higher |   10 |    61 |          30 |         1 |               +5.3331 |                               +6.5964 |
| 33 weekly          | Session swing | Higher |    6 |    73 |          36 |         1 |               +3.7805 |                               +5.0438 |
| 33 weekly          | Swing premium | Higher |   16 |    39 |          16 |         7 |               −9.6624 |                               +5.0917 |
| 33 weekly          | Swing return  | Higher |   16 |    52 |          24 |         4 |               −3.5962 |                               +5.0300 |
| 33 weekly          | Active range  | Higher |   12 |    54 |          21 |        12 |              −20.2485 |                               +3.3881 |
| 33 weekly          | Range switch  | Higher |   18 |    35 |          14 |         7 |               −9.6049 |                               +5.2922 |
| 33 weekly          | Two-way dip   | Higher |   25 |    17 |           7 |         3 |               −5.1165 |                               +0.3205 |
| 15 two-week        | Session pulse | Base   |    0 |    64 |          32 |         0 |               +9.5699 |                               +9.5699 |
| 15 two-week        | Session swing | Base   |    0 |    70 |          34 |         2 |               +5.4112 |                               +8.4791 |
| 15 two-week        | Swing premium | Base   |    2 |    59 |          29 |         1 |               +7.7476 |                               +9.3783 |
| 15 two-week        | Swing return  | Base   |    2 |    61 |          30 |         1 |               +4.9669 |                               +6.5975 |
| 15 two-week        | Active range  | Base   |    2 |    53 |          24 |         5 |               −4.3479 |                               +4.2328 |
| 15 two-week        | Range switch  | Base   |    3 |    49 |          23 |         3 |               +2.6148 |                               +8.2522 |
| 15 two-week        | Two-way dip   | Base   |    4 |    33 |          16 |         1 |               +0.6968 |                               +2.3223 |
| 15 two-week        | Session pulse | Higher |    2 |    50 |          24 |         2 |               +3.2813 |                               +6.4736 |
| 15 two-week        | Session swing | Higher |    0 |    61 |          29 |         3 |               +1.0434 |                               +5.6318 |
| 15 two-week        | Swing premium | Higher |    3 |    33 |          15 |         3 |               −1.0988 |                               +4.5658 |
| 15 two-week        | Swing return  | Higher |    3 |    45 |          22 |         1 |               +2.8807 |                               +4.4694 |
| 15 two-week        | Active range  | Higher |    2 |    47 |          21 |         5 |               −4.9053 |                               +3.9862 |
| 15 two-week        | Range switch  | Higher |    4 |    33 |          15 |         3 |               −0.7918 |                               +4.7064 |
| 15 two-week        | Two-way dip   | Higher |    8 |    17 |           8 |         1 |               −0.7093 |                               +0.8744 |

With these limits, Session swing added the most XOR on hand in the weekly base case and Session pulse in the two-week base case. Both experienced a maximum drawdown of 17.57% across eligible weeks and 18.96% across two-week runs. The impact limit did not change either strategy's latest 14-day result at either cost. The smaller number of eligible starts excludes the two warm-up weeks.

In the week starting 5 April, a 6.13% impact on a sale quote exceeded the 6% limit. Each swing strategy skipped 42 high-impact offers that week and ended with an open position. In the latest 14-day run the base ceilings were 4% for Swing premium and 3% for Swing return. Both were 4% at higher costs. Neither ceiling blocked a fill. The SDK balances matched the latest comparison to four decimal places.

### Offline SDK cross-check

For Session pulse and Session swing an independent implementation checked the entry references, deadlines and minimum proceeds against the paper engine. A diagnostic 20% impact ceiling isolated the arithmetic. The local SORA v2 swap SDK checked 5,503 offers per strategy over 35 base weeks. Each set of 88 fills matched in direction and timing. SDK balances were 49 XOR base units higher than the conservative historical replay for each strategy. The final two-week gain agreed to four decimals under both costs.

A separate integer ledger reproduced all fills, skipped quote counts and ending values for each swing strategy over 466 distinct next-hour windows per cost setting. A second check used the local SORA v2 swap SDK with a diagnostic 20% impact ceiling. In the 35 base weeks each strategy evaluated 5,503 offers. Every fill matched in time and direction. SDK values exceeded the conservative replay by 45 XOR base units for Swing premium and 47 for Swing return.

An independent ledger using the local SORA v2 swap SDK checked 5,421 Active range offers and 5,503 Range switch offers. All 87 and 62 fills respectively matched the historical replay in direction and timing. Exact SDK results exceeded the conservative replay by 60 and 37 XOR base units. An independent implementation of the ledger also reproduced the product replay at 464 different starts per strategy and cost setting.

The SDK test isolated the constant-product pool with a diagnostic 20% impact ceiling. Peak impacts were 8.20% and 8.61% respectively. Applying a ceiling derived from the preceding week and the initial two-way quote triggered the earlier software’s pause in one of 33 eligible weeks for each strategy. The current paper policy skips the offer instead. On 6 April at 03:00 UTC a 6.13% sale impact exceeded a 6% ceiling with the DAI position open. Both cleared a 3% ceiling in the latest 14-day run when the prior review covered seven days.

The paper bot verifies the swap SDK’s minimum output. When replaying Two-way dip and Rebound target, the old checker rejected 77 of 78 successful fills because its rounding differed from the SDK by one token base unit. Subtracting the truncated slippage deduction matched all 78. The check still requires exact equality in both directions.

A separate ledger then quoted every eligible attempt against the local SORA v2 SDK, sized each sale from the amount actually credited, and passed the resulting minimums through the paper checks. Of 766 offers, 688 missed the strategy targets and 78 produced virtual swaps. Both sets of week outcomes matched the table. Two-way dip ended with 3.865800698526014019 additional XOR in cash. Rebound target ended with **0.3355 fewer XOR in cash** plus two open lots of DAI with 4.0139 XOR in modeled net sale proceeds. Its reported gain depends on those marks.

This check used the constant-product pool alone and a 20% impact ceiling to isolate quote arithmetic. Peak quoted impacts were 8.31% and 8.72% respectively. A bot created from a quiet window can have a tighter limit. The SDK totals exceeded the conservative pool replay by only 26 and 22 XOR base units, respectively.

### Earlier exit checks

Daily recovery and Patient dip wait for a recovery or a jump, then check whether the current sale estimate covers this purchase and both fees. An earlier win cannot justify selling a later lot at a loss. Under the same base assumptions, removing just this check changed Daily recovery from +1.2518 to −1.2679 XOR and Patient dip from +1.0917 to +0.7776 XOR. The check reduced the number of fills from 22 to 13 and from 33 to 25 respectively.

The trade-off is longer exposure to DAI. Daily recovery ended three weeks with DAI still open, and Patient dip ended seven weeks that way. End-of-session values include the cost of selling all remaining DAI into the final pool. A hypothetical liquidation adds no trade to the log. A signal that passes the check can also lose money at the actual next-hour fill.

## Assumptions and data

Unless specified otherwise, each run starts with 10 XOR, including 2 XOR reserved for fees, and spends 2 XOR per buy. The model charges 0.100020612589707326 XOR per swap, a 0.6% pool fee and 0.5% slippage on each leg. The higher-cost scenario uses 0.125025765737134158 XOR per swap and 1% slippage. The base network fee comes from a [September observation](../../tests/fixtures/bot-trading/mainnetFees20260914.json). The higher cost is an illustrative stress test. Neither is a current network fee quote. The simulation prices the order at the next hourly constant-product reserves after the decision. At the 14 December noon cutoff a same-price round trip would cost about 0.3086 XOR.

| Sample (UTC, inclusive hourly closes)    | Weeks | Daily recovery, XOR | Patient dip, XOR |
| ---------------------------------------- | ----: | ------------------: | ---------------: |
| 1 March 01:00 to 7 June 00:00            |    14 |             +0.4475 |          +1.2939 |
| 7 June 01:00 to 13 September 00:00       |    14 |             +0.0901 |          −0.5038 |
| 13 September 01:00 to 20 September 00:00 |     1 |             −0.3462 |          −0.3462 |
| 2 November 13:00 to 14 December 12:00    |     6 |             +1.0605 |          +0.6478 |

All dates are in 2026. Each continuous data segment starts without earlier indicator history. Rules wait until the required closes are available, so the first week in each segment offers little or no trading time for the long averages. Later sessions use only preceding observations for warm-up. The September–November gap is never interpolated.

For the earlier presets, the early and recent samples informed a search over entry rules, holding periods and exits. The June–September sample had already been examined for the first three strategies and informed the choice between the new candidates. A six-hour rebound variant lost in every active week of that sample and was dropped. Only the extra September week was withheld when selecting Daily recovery and Patient dip. Both lost 0.3462 XOR in that week. Its dates precede the recent development sample. Evidence of consistent gains on future data is still missing.

### Quote strategy sensitivity

| Period or order size                   | Session pulse, net value in XOR | Session swing, net value in XOR |
| -------------------------------------- | ------------------------------: | ------------------------------: |
| First 14 archive weeks, 2 XOR          |                         +6.6659 |                         +6.3543 |
| Following 15 archive weeks, 2 XOR      |                         +2.1050 |                         +1.6539 |
| Six recent weeks, 2 XOR                |                         +0.0778 |                         +1.2688 |
| Six recent weeks, 2 XOR at higher cost |                         +1.1035 |                         +1.2782 |
| All 35 weeks, 1 XOR                    |                         +2.8140 |                         +2.5856 |
| All 35 weeks, 3 XOR                    |                         +8.8400 |                         +7.9940 |

The six recent weekly resets included one winning, four losing and one idle week for Session pulse. Its stronger result over a continuous six weeks illustrates how much the deadlines and resets matter. For the latest 14 days, both strategies were idle with a 1 XOR order. With 3 XOR orders each finished with 9.1575 XOR and an open lot, worth a combined 11.4527 XOR.

Using the signal hour's reserves instead of the next hour gave +6.7540 and +7.3286 XOR of total weekly value for Session pulse and Session swing. A two-hour delay gave +8.2638 and +8.3971 XOR. The latest 14-day balances were unchanged in both timing checks.

| Period or order size                   | Swing premium, net value in XOR | Swing return, net value in XOR |
| -------------------------------------- | ------------------------------: | -----------------------------: |
| First 14 archive weeks, 2 XOR          |                         +5.4336 |                        +4.9226 |
| Following 15 archive weeks, 2 XOR      |                         +3.9267 |                        +1.8708 |
| Six recent weeks, 2 XOR                |                         +1.6599 |                        +1.1969 |
| Six recent weeks, 2 XOR at higher cost |                         +1.1198 |                        +1.1854 |
| All 35 weeks, 1 XOR                    |                         +2.1116 |                        +1.9938 |
| All 35 weeks, 3 XOR                    |                        +14.3017 |                       +10.0143 |

At 3 XOR, Swing premium finished the latest 14 days with 11.8957 XOR and Swing return with 11.7887. Across the 35 weekly starts these orders left seven and five DAI positions open, respectively, with **−5.9343 and −4.0665 XOR** changes in cash. The maximum weekly drawdowns increased to 11.92% and 11.97%. At 1 XOR the total changes in cash were −1.6577 and −0.8366 XOR. The 2 XOR default balances the effect of fixed network fees and the cost of carrying inventory.

Using the signal close as the execution pool yielded +9.2694 and +6.3005 XOR of total weekly value for Swing premium and Swing return. A two-hour delay yielded +11.2409 and +8.7888. The latest two-week balances were unchanged at either delay.

| Period or order size                   | Active range, net XOR | Range switch, net XOR |
| -------------------------------------- | --------------------: | --------------------: |
| First 14 archive weeks, 2 XOR          |               +5.1536 |               +5.8906 |
| Following 15 archive weeks, 2 XOR      |               +0.9454 |               +3.1722 |
| Six recent weeks, 2 XOR                |               +0.7699 |               +1.2282 |
| Six recent weeks, 2 XOR at higher cost |               +0.1015 |               +1.2460 |
| All 35 weeks, 1 XOR                    |               +1.8130 |               +1.6742 |
| All 35 weeks, 3 XOR                    |               +4.8374 |               +9.0864 |

At 3 XOR the maximum weekly drawdown reached 18.22% for both. Using the signal close instead of the next hour produced weekly totals of +6.0452 XOR for Active range and +8.0921 for Range switch. A two-hour delay produced +6.8270 and +10.6291 respectively. The latest 14-day Active range result was unchanged at both alternative delays.

| Period or order size                   | Two-way dip, net XOR | Rebound target, net XOR |
| -------------------------------------- | -------------------: | ----------------------: |
| First 14 archive weeks, 2 XOR          |              +2.6696 |                 +2.9736 |
| Following 15 archive weeks, 2 XOR      |              +1.0314 |                 +0.7992 |
| Six recent weeks, 2 XOR                |              +0.1648 |                 −0.0944 |
| Six recent weeks, 2 XOR at higher cost |              −0.0732 |                 −0.4016 |
| All 35 weeks, 1 XOR                    |              +0.7116 |                 +0.8167 |
| All 35 weeks, 3 XOR                    |              +5.6202 |                 +4.4391 |

Changing order size changes exposure and price impact. At 3 XOR the largest weekly drawdowns rose to 12.04% and 20.50%, respectively. The six recent weeks produced just one completed round trip for each strategy at 2 XOR and base costs. At higher costs neither closed a lot in those weeks. Two-way dip held one open position at a weekly boundary, Rebound target held two. Nearly all of the total improvement came from older observations.

The paper bot checks an unsigned quote after the completed close arrives. The next hourly pool is a proxy. A separate timing check using the signal hour's pool instead produced one losing week for Two-way dip and two for Rebound target. With offers delayed by two hours, totals fell to about +3.24 and +2.62 XOR. Historical pools reset at every observation, so a simulated purchase never changes a future reserve snapshot. Real price impact limits, changing fees, quote timing, route selection and market response can all change the result.

## Recent windows ending 14 December at 12:00 UTC

These windows overlap and were used during development. Daily recovery's entire 14-day gain came from one purchase and sale. Patient dip completed two round trips under the base assumptions. Its higher-cost 14-day result includes unsold DAI.

| Ending XOR from 10 |  7 days | 14 days | 14 days at higher cost |
| ------------------ | ------: | ------: | ---------------------: |
| Session pulse      |  9.5121 | 11.6777 |                11.4018 |
| Session swing      | 10.0000 | 11.6777 |                11.4018 |
| Swing premium      | 10.0000 | 11.4913 |                11.3329 |
| Swing return       | 10.0000 | 11.3178 |                11.2340 |
| Active range       |  9.7299 | 11.1292 |                11.0473 |
| Range switch       | 10.0000 | 11.3968 |                11.2393 |
| Hold XOR           | 10.0000 | 10.0000 |                10.0000 |
| Two-way dip        | 10.0000 | 10.0000 |                10.0000 |
| Rebound target     | 10.0000 | 10.0000 |                10.0000 |
| Daily recovery     | 10.0000 | 10.8787 |                10.7982 |
| Patient dip        | 10.0123 | 10.7340 |                10.3916 |
| Oversold discount  | 10.0078 | 10.0078 |                 9.9359 |
| Confirmed turn     | 10.0123 | 10.8910 |                10.0000 |
| Deep pullback      | 10.0000 | 10.7218 |                10.6428 |

The 14-day Two-way dip test declined one quote and Rebound target declined 17 at base costs. The unchanged balance in both cases reflects zero fills.

## Sensitivity to the starting day

Moving a seven-day window forward one day gives 29 recent starts after one week of warm-up and 92 starts in the June–September sample. Adjacent windows share six days. For the quote strategies the older sample also includes the September extension, giving 99 daily starts. These counts cannot be treated as independent trials.

| Strategy          | Recent gains / losses / idle | June–September gains / losses / idle |
| ----------------- | ---------------------------: | -----------------------------------: |
| Session pulse     |                  18 / 11 / 0 |                         44 / 29 / 26 |
| Session swing     |                   17 / 8 / 4 |                         49 / 33 / 17 |
| Swing premium     |                   17 / 5 / 7 |                          55 / 5 / 39 |
| Swing return      |                   17 / 5 / 7 |                          55 / 5 / 39 |
| Active range      |                  16 / 12 / 1 |                         43 / 28 / 28 |
| Range switch      |                   17 / 6 / 6 |                         43 / 12 / 44 |
| Two-way dip       |                   6 / 2 / 21 |                          34 / 2 / 63 |
| Rebound target    |                   8 / 5 / 16 |                          29 / 2 / 68 |
| Daily recovery    |                  12 / 4 / 13 |                           7 / 8 / 77 |
| Patient dip       |                  13 / 6 / 10 |                         24 / 23 / 45 |
| Oversold discount |                   6 / 4 / 19 |                          7 / 26 / 59 |
| Confirmed turn    |                   17 / 6 / 6 |                          0 / 41 / 51 |
| Deep pullback     |                  12 / 4 / 13 |                          7 / 15 / 70 |

## Reproduction

Run `yarn test:unit --project unit tests/unit/features/bot-trading/quant-round-trip.spec.ts` offline. The [regression suite](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) uses the [bundled SORA v2 archive](../../public/bot-history/sora-mainnet-hourly-2026-03-01.json), [21 additional hourly reserve pairs](../../tests/fixtures/bot-trading/xorDaiExtension20260920.json) and [1,008 recent observations](../../tests/fixtures/bot-trading/xorDaiHourly20261214.json). The latest tests append [12 verified closes](../../tests/fixtures/bot-trading/xorDaiExtension20261215.json) and drop the oldest 12 to retain six weeks. The first repeated hour from the [public Pi indexer](https://pi.soramitsu.io/graphql) matched the earlier closing block. All seven study assets were checked for consistent block, chain and denomination evidence. On 15 December the 01:00 UTC observation lacked closing evidence and the 02:00 and 03:00 closes were unavailable. All three hours were excluded.

The September extension was extracted from the retained 192-hour archive capture after checking its receipt hash, finalized block boundaries, denomination, asset identity and all 165 overlapping pairs against the bundled archive. The recent indexer responses were checked for consistent block evidence and chain identity before grouping identical consecutive reserves. The fixtures retain exact balances, source hashes and boundary block references. They are used only for offline tests.
