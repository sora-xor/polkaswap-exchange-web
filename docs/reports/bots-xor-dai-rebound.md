# XOR/DAI Rebound paper strategies

In **Bots → Try a strategy**, choose **XOR → DAI**. **Rebound range** was the initial selection in this study. [Quiet range](bots-xor-dai-quiet.md) is now selected first. It recorded six losing weeks across the same 233 overlapping starts where [Momentum swing](bots-xor-dai-momentum.md) recorded 19. **Rebound swing** recorded eight losses and traded most often. The [entry and sale rules](../bots-quant-loop.md#rebound-range-and-rebound-swing) apply only to paper strategies. Saved Momentum strategies keep their existing rules.

**These are development results.** We tested thousands of variants on these histories. Overlapping runs share prices, often including the same swaps. Each starts from 10 XOR, including a 2 XOR fee reserve. Totals add the changes from separate resets. They are neither independent observations nor the return of one continuously funded account.

## Weekly starts

Each session used 2 XOR orders and the same next-hour pool model. The first start in each panel used the same cutoff as the previous comparison. Subsequent starts advanced 24 hours. All 233 sessions per strategy ended in XOR. Losses count sessions ending below the starting balance. Idle means zero fills. A profitable week can include a losing sale.

| Strategy       | Wins | Losses | Idle | Round trips | Losing sales | Total net XOR | Median net XOR | Largest drawdown |
| -------------- | ---: | -----: | ---: | ----------: | -----------: | ------------: | -------------: | ---------------: |
| Momentum range |  175 |     20 |   38 |         307 |           32 |      +69.4531 |        +0.1285 |           13.64% |
| Momentum swing |  175 |     19 |   39 |         316 |           31 |      +72.9285 |        +0.1240 |           13.45% |
| Rebound range  |  197 |      6 |   30 |         339 |           17 |      +83.5902 |        +0.1781 |            8.16% |
| Rebound swing  |  200 |      8 |   25 |         344 |           19 |      +83.8870 |        +0.1781 |            8.16% |

Rebound range kept all 175 previously profitable Momentum swing starts positive. Of the 19 losing starts, 11 became profitable, two became idle and six still lost. It traded profitably in 11 of the 39 previously idle starts. Rebound swing gained on 14 previously idle starts and lost on one of them.

The six remaining Range losses started on 7 May, 20 May, 12 June, 10 November, 11 November and 6 December 2026 in UTC. Swing also lost on 17 March and 23 June. The worst loss for both was 0.3680 XOR. Shifting the entire six-week recent panel to the 15 December 04 UTC cutoff gave **six losses out of 36** for all three of Momentum swing, Rebound range and Rebound swing. The Rebound pair had four idle starts and 44 round trips there, versus five and 42 for Momentum swing.

## Latest 14 days

The 336 completed observations ran from 1 December 2026 at 05:00 UTC through 15 December at 04:00 UTC, ending at 13:00 in Tokyo. All lots closed. Balances below include both network fees and both swap costs per round trip.

| Strategy       | 2 XOR order, trips | Ending XOR | 3 XOR order, trips | Ending XOR |
| -------------- | -----------------: | ---------: | -----------------: | ---------: |
| Momentum swing |                  5 |  11.573213 |                  4 |  11.753836 |
| Rebound range  |                  4 |  11.572509 |                  4 |  12.472057 |
| Rebound swing  |                  5 |  11.573213 |                  5 |  12.515610 |

The 2 XOR results matched the corresponding Momentum strategies. For a timing check we allowed perfect foresight, one fill per hour, one open lot, all-in sales and the same costs. For each sale hour and trade count we compared skipping the sale with every earlier buy paired with the best closed result through the hour before that buy. Even granting this advantage, five round trips earned at most 1.573213 XOR. A sixth cut the best result to 1.446320. No foresight enters the trading rules.

The extra 11 December trade earned just 0.000704 XOR on a 2 XOR order. Raising the network fee by 0.001 XOR per swap dropped the Swing balance to **11.2511** while Range retained **11.5645**. This sensitivity and the lower rolling loss count motivated the Range default. A fresh seven-day test yielded 10.012264 XOR for both at base costs. At 1% slippage with the same network fee that seven-day result fell to 9.692703 XOR.

At the existing optional 3 XOR size, the entry allowance prevented an early repeat purchase that had lost XOR. Swing gained 0.761774 XOR over Momentum swing at the same size. Larger orders put more capital at risk. In the 233-start test, Rebound swing with 3 XOR orders had 12 losses, 33 idle starts, one open position and 16.92% maximum drawdown. The default stays at 2 XOR.

## Different schedules

| Schedule                   | Strategy       | Wins / losses / idle | Trips | Open at end | Change in XOR held |
| -------------------------- | -------------- | -------------------: | ----: | ----------: | -----------------: |
| 35 separate weeks          | Momentum swing |           31 / 0 / 4 |    52 |           0 |           +13.2997 |
| 35 separate weeks          | Either Rebound |           31 / 0 / 4 |    53 |           0 |           +13.2775 |
| 17 separate fortnights     | Momentum swing |           16 / 1 / 0 |    47 |           0 |           +13.5346 |
| 17 separate fortnights     | Rebound range  |           17 / 0 / 0 |    48 |           0 |           +14.6088 |
| 17 separate fortnights     | Rebound swing  |           17 / 0 / 0 |    49 |           0 |           +14.6095 |
| 219 overlapping fortnights | Momentum swing |         205 / 11 / 3 |   587 |           2 |          +162.3609 |
| 219 overlapping fortnights | Rebound range  |          213 / 4 / 2 |   632 |           0 |          +178.6112 |
| 219 overlapping fortnights | Rebound swing  |          214 / 4 / 1 |   639 |           0 |          +178.8248 |

The fixed weeks earned slightly less with Rebound. Both Rebound strategies incurred one losing sale in those weeks. The 17 separate fortnights also contained one losing sale apiece. The overlapping fortnight counts classify any open DAI at simulated liquidation value. Momentum swing's total with that valuation was +165.2611 XOR.

Moving the weekly starts every six hours produced 926 overlapping samples. Losses were 85 for Momentum swing, 33 for Rebound range and 41 for Rebound swing. Timing still matters. Executing against the signal close as a diagnostic gave 25 losses and 68 idle weeks per Rebound preset across 233 starts. A two-hour execution delay resulted in 24 and 26 losses respectively with one open position each. The normal replay uses the next close. Strategy Studio splits each half into separate periods with fresh deadlines. Use **Try a strategy** for one continuous 14-day replay.

## Paper execution with prior review limits

A separate check applied the impact limit from a preceding review of equal length through the first signal and two-way quote estimates at the initial snapshot. This left 219 eligible weekly starts. Orders that fail the check consume no fees. Rebound buys can use 95% of the approved limit. A sale still has the full limit. Reserving this room prevented eight open weekly positions per Rebound strategy in the base comparison. No approved limits were raised.

| Costs  | Strategy       | Wins / losses / idle by XOR held | Trips | Open | Change in XOR held | Including DAI at liquidation |
| ------ | -------------- | -------------------------------: | ----: | ---: | -----------------: | ---------------------------: |
| Base   | Momentum swing |                    163 / 27 / 29 |   290 |    5 |           +50.9194 |                     +62.9638 |
| Base   | Rebound range  |                     186 / 6 / 27 |   305 |    0 |           +69.7224 |                     +69.7224 |
| Base   | Rebound swing  |                     187 / 8 / 24 |   308 |    0 |           +69.5252 |                     +69.5252 |
| Higher | Momentum swing |                    116 / 35 / 68 |   198 |   13 |            +7.1135 |                     +44.5924 |
| Higher | Rebound range  |                    133 / 16 / 70 |   208 |    1 |           +37.4633 |                     +38.7385 |
| Higher | Rebound swing  |                    134 / 16 / 69 |   209 |    1 |           +37.5028 |                     +38.7781 |

At higher costs, Rebound held more XOR but the combined estimated value including unsold DAI was lower. The liquidation estimate assumes an immediate full sale despite any impact restriction. Actual cash can differ substantially. At base costs, using Momentum swing's exact ceilings for every strategy preserved both Rebound loss counts and yielded +69.9650 and +69.7678 XOR held respectively.

## Method and reproduction

The [original panels](bots-xor-dai-round-trips.md#reproduction) cover 29 weeks ending 20 September 2026 at 00 UTC and six ending 14 December at 12 UTC. No session spans their gap. Fixed fortnights align backwards from each panel's end. Before appending [three more hours](../../tests/fixtures/bot-trading/xorDaiRebound20261215.json) for the latest test, the 14 shared closes across seven assets matched the previous capture. The final block was 28,729,831.

The fee model uses 0.6% per pool swap, price impact from SORA v2 constant-product reserves, 0.5% slippage and [0.100020612589707326 XOR per fill](../../tests/fixtures/bot-trading/mainnetFees20260914.json). The network fee is a historical input. The higher-cost run uses 1% slippage and 0.125025765737134158 XOR per fill. Simulated orders do not alter later pool snapshots. The model excludes alternate routes, failed transactions and market responses. In the last six hours the bot may realize losses up to 25% of one order. Unsold positions may lose more.

Independent checks covered 25,532 frozen references, 88,776 paper quote decisions and 32 aggregate comparisons. The SDK rounds down the slippage deduction while the historical projection rounds down the retained output. The resulting difference for the 35 fixed weeks was 65 XOR base units per preset, with 10¹⁸ units per XOR.

Run the offline regression checks with Node 26 and the repository's pinned Yarn version.

```sh
yarn test:unit --project unit tests/unit/features/bot-trading
yarn test:translation
```

The [round-trip suite](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) checks precise weekly and fortnightly totals, the latest balances, fee sensitivity and shallow pools. The [signal tests](../../tests/unit/features/bot-trading/quote-target.spec.ts) and [paper quote tests](../../tests/unit/features/bot-trading/policy.spec.ts) cover boundary decisions.
