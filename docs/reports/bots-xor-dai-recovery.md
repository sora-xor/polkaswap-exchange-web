# XOR/DAI Recovery paper strategies

**Recovery range** was the initial strategy for this study. It remains available in **Bots → Try a strategy → XOR → DAI → Compare** alongside the new [Smart default](bots-xor-dai-smart.md). The order remains 2 XOR. Both Recovery presets check whether a large apparent discount could be a sudden price drop. They can also take smaller discounts during a sustained recovery. For the first six hours of a position they seek a 25% net gain when earlier gains are under 30% of the order and more than a day remains. **Recovery swing** can buy again with a smaller cushion after large gains. The [exact rules](../bots-quant-loop.md#recovery-range-and-recovery-swing) apply to replay and paper trading. Existing saved policies retain their behavior.

**This is a development backtest.** More than 24,000 parameter combinations were screened in one set of experiments alone, including duplicates and early eliminations. The same histories helped select the rules. Each test restarts at 10 XOR including 2 XOR for network fees. Sums across overlapping starts count some trades repeatedly. They cannot establish an expected return or represent a continuously funded wallet.

## Same 233 overlapping seven-day starts

The table uses the same two panels, daily start times and historical fee input as the [Quiet study](bots-xor-dai-quiet.md). All sessions ended in XOR. Idle means zero fills. A losing week ends below 10 XOR. Losing sales count individual round trips.

| Strategy       | Wins | Losses | Idle | Trips | Losing sales | Sum of net XOR | Highest drawdown |
| -------------- | ---: | -----: | ---: | ----: | -----------: | -------------: | ---------------: |
| Quiet range    |  211 |      3 |   19 |   367 |           14 |       +90.6564 |            8.16% |
| Quiet swing    |  212 |      4 |   17 |   369 |           15 |       +90.6073 |            8.16% |
| Recovery range |  218 |      0 |   15 |   379 |           11 |      +100.0487 |            9.78% |
| Recovery swing |  218 |      0 |   15 |   379 |           11 |      +100.0487 |            9.78% |

The median weekly change rose from +0.2110 to +0.2302 XOR. All 211 previously profitable Quiet range starts stayed profitable. The loss starting 20 May became a 0.0764 XOR gain. The two losing November weeks had shared a purchase on 13 November. Both now sat out. Six previously idle starts became profitable, on 12 June, 18, 21, 22 and 24 August, and 4 November 2026 UTC.

Two of the remaining 15 idle weeks had no warmed-up purchase hour. In ten others no buy followed by a later sale could earn XOR after costs, even with perfect timing. This diagnostic examined every pair of hours after the required 168 closes with more than 12 hours left for a purchase. It ignored all other price, impact and exit restrictions. Three idle starts had profitable trades in hindsight, on 14 July, 19 August and 10 November. The strategy never uses future prices to choose orders.

## Latest 14 days

The 336 completed closes span 1 December 2026 at 06:00 UTC through 15 December at 05:00 UTC, ending at 14:00 in Tokyo. Each test starts from 10 XOR. No DAI remained. Fees are included on both sides.

| Order | Recovery range trips | Ending XOR | Recovery swing trips | Ending XOR | Gain over corresponding Quiet preset |
| ----- | -------------------: | ---------: | -------------------: | ---------: | -----------------------------------: |
| 1 XOR |                    2 |  10.561961 |                    2 |  10.561961 |                            +0.085388 |
| 2 XOR |                    4 |  11.572509 |                    5 |  11.573213 |                                    0 |
| 3 XOR |                    4 |  12.472057 |                    5 |  12.515610 |                                    0 |

The 1 XOR order gained 0.370630 then 0.191330 XOR. The earlier second lot gained 0.105943. At 2 XOR, the four Range trips earned 0.878722, 0.528165, 0.153357 and 0.012264 XOR. Swing's extra trip earned just 0.000704 XOR. Increasing the network fee by 0.001 XOR per swap left **11.564509 XOR for Range versus 11.251082 for Swing**. This sensitivity is the reason for the Range default.

A separate perfect-foresight check allowed one position and one fill per hour, full sales, the same costs and up to nine round trips within the fee reserve. At each possible sale hour and trip count it compared skipping that sale with buying at every earlier eligible hour after the preceding sale. Five trips gave the maximum of +1.573213 XOR at 2 XOR per order. Requiring six cut that to +1.446320. Five also gave the maximum at 3 XOR per order. A 1 XOR order had a two-trip maximum of +0.606371. Forcing three reduced the maximum to +0.559262.

Order size changes the risk. Across the 233 weeks, Recovery range at 3 XOR had seven losses, 21 idle starts, one open position and a 16.92% maximum drawdown. At 1 XOR it had 13 losses, 115 idle starts and one open position versus 12 losses and 114 idle starts for Quiet range. Loss counts here value unsold DAI at a simulated immediate sale.

## Different schedules and fills

All rows below use 2 XOR per order. The fixed periods within a row do not overlap. Each panel aligns backwards from its last hour. All positions closed. Each Recovery preset had one losing sale in the 35 separate weeks and one in the 17 separate fortnights.

| Schedule                   | Strategy               | Wins / losses / idle | Trips | Sum of net XOR |
| -------------------------- | ---------------------- | -------------------: | ----: | -------------: |
| 35 separate weeks          | Quiet range            |           31 / 0 / 4 |    57 |       +14.5520 |
| 35 separate weeks          | Either Recovery preset |           31 / 0 / 4 |    58 |       +15.2692 |
| 17 separate fortnights     | Quiet range            |           17 / 0 / 0 |    51 |       +15.7624 |
| 17 separate fortnights     | Recovery range         |           17 / 0 / 0 |    51 |       +16.2660 |
| 17 separate fortnights     | Recovery swing         |           17 / 0 / 0 |    52 |       +16.2667 |
| 219 overlapping fortnights | Quiet range            |          215 / 4 / 0 |   664 |      +187.2345 |
| 219 overlapping fortnights | Recovery range         |          217 / 2 / 0 |   670 |      +199.6442 |
| 219 overlapping fortnights | Recovery swing         |          217 / 2 / 0 |   676 |      +199.7267 |

The overlapping Recovery fortnights starting 13 July and 20 August lost 0.0119 and 0.0300 XOR. The August start was profitable for Quiet. Shifting the entire six-week recent panel to the latest cutoff also changed the comparison. Across 36 weekly starts Quiet range had four losses and five idle weeks. Recovery range had zero losses but **nine idle weeks**, with 42 trips versus 46, and +10.3182 XOR versus +9.4628.

Moving each start by six hours produced 926 overlapping weeks. Quiet range had 24 losses and 74 idle starts. Recovery had 16 losses and 59 idle starts, completing 1,481 trips versus 1,435. A two-hour execution delay instead of one produced 17 losing Recovery weeks in the original 233 starts and two open positions. The single latest seven-day test earned just 0.012264 XOR. Raising slippage alone to 1% changed it to a 0.307297 XOR loss.

## Reviewed impact limits and higher costs

Historical replay uses the widest review ceilings of 19% on buys and 20% on sales. The paper execution check used 219 weekly starts with an equal-length review through the first signal and contemporaneous two-way quotes. Purchases may use 95% of the approved impact limit and sales the full limit. Skipped quotes cost nothing.

| Costs  | Strategy               | Wins / losses / idle by XOR held | Trips | Open | Change in XOR held | Including estimated sale of DAI |
| ------ | ---------------------- | -------------------------------: | ----: | ---: | -----------------: | ------------------------------: |
| Base   | Quiet range            |                     198 / 3 / 18 |   326 |    0 |           +74.9735 |                        +74.9735 |
| Base   | Either Recovery preset |                     203 / 1 / 15 |   339 |    0 |           +86.1171 |                        +86.1171 |
| Higher | Quiet range            |                    141 / 16 / 62 |   220 |    2 |           +37.8982 |                        +40.1323 |
| Higher | Either Recovery preset |                    142 / 14 / 63 |   215 |    2 |           +42.9367 |                        +45.1707 |

At base costs, the week starting 7 April lost 0.0717 XOR after a sale with 8.22% impact exceeded its 8% ceiling. The worst drawdown increased from 12.45% to 15.09%. Holding the Quiet range ceilings fixed for both Recovery strategies still gave +84.4249 XOR. The estimated sale column assumes the position could be liquidated despite any quote restrictions. Actual XOR held excludes unsold DAI.

Across the original 233 starts at higher costs, Recovery range had 13 losses by value, 70 idle weeks and one open lot. It held +56.9247 XOR versus +51.3897 for Quiet range but completed 243 trips versus 249. The latest 14-day gain fell to 1.249284 XOR on two trips at those costs.

## Inputs and checks

The [original panels](bots-xor-dai-round-trips.md#reproduction) cover 29 weeks through 20 September 2026 at 00:00 UTC and six weeks through 14 December at 12:00 UTC. No window crosses the gap. The [latest hour](../../tests/fixtures/bot-trading/xorDaiRecovery20261215.json) ends at SORA v2 block 28,730,324. All 17 shared closes across the seven assets matched the previous capture. Only the latest and shifted tests include the extension.

Each signal uses completed hourly prices. The next pool snapshot determines the simulated minimum output. Costs include constant-product price impact, 0.6% per swap, 0.5% slippage and a [historical network fee](../../tests/fixtures/bot-trading/mainnetFees20260914.json) of 0.100020612589707326 XOR per fill. Higher costs use 1% slippage and 0.125025765737134158 XOR per fill. Simulated orders do not change later reserves. The model omits alternate routes, failed transactions and market responses. The final six hours can permit a sale losing up to 25% of an order. An open lot can lose more.

Independent checks covered 25,532 frozen signal comparisons, 147,906 entry cases and 5,760 exit cases. The SDK and paper checks compared 177,136 quote decisions, including 2,544 fills across repeated scenarios. The SDK rounds down the slippage deduction while historical replay rounds down retained output. The difference on the 35 fixed weeks was 69 XOR base units per strategy with 10¹⁸ base units in one XOR.

Use Node 26 and the repository's pinned Yarn to run the offline checks.

```sh
yarn test:unit --project unit tests/unit/features/bot-trading
yarn test:translation
```

The [historical tests](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) pin exact balances, fee sensitivity and the original start dates. The [quote tests](../../tests/unit/features/bot-trading/quote-target.spec.ts) check rounding and boundaries. The [engine tests](../../tests/unit/features/bot-trading/engine.spec.ts) check paper execution.
