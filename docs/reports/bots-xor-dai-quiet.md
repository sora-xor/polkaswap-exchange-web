# XOR/DAI Quiet range and Quiet swing

**Quiet range** was the initial choice in this study. [Recovery range](bots-xor-dai-recovery.md) is now selected first under **Bots → Try a strategy → XOR → DAI**. The order stays at 2 XOR. Both new paper strategies look for discounts during quiet periods and require extra room to recover costs when little has been earned. **Quiet swing** can open the first position later. It traded more often and lost one additional week. The [entry and exit rules](../bots-quant-loop.md#quiet-range-and-quiet-swing) also apply to paper bots created from Strategy Studio. Existing saved strategies keep their own rules.

**These are development backtests.** Thousands of variants were screened using the same histories. Every start resets to 10 XOR including a 2 XOR network fee reserve. The totals sum separate runs. Overlapping windows can count the same trade multiple times. These figures cannot establish future performance or the return of a continuously funded wallet.

## Same 233 overlapping weeks

Each run advanced the start by one day within its panel. All ended with zero DAI. A losing week finished below 10 XOR. An idle week had zero fills. Losing sales count individual round trips even in profitable weeks.

| Strategy                                 | Wins | Losses | Idle | Round trips | Losing sales | Total net XOR | Median net XOR | Worst drawdown |
| ---------------------------------------- | ---: | -----: | ---: | ----------: | -----------: | ------------: | -------------: | -------------: |
| [Rebound range](bots-xor-dai-rebound.md) |  197 |      6 |   30 |         339 |           17 |      +83.5902 |        +0.1781 |          8.16% |
| Rebound swing                            |  200 |      8 |   25 |         344 |           19 |      +83.8870 |        +0.1781 |          8.16% |
| Quiet range                              |  211 |      3 |   19 |         367 |           14 |      +90.6564 |        +0.2110 |          8.16% |
| Quiet swing                              |  212 |      4 |   17 |         369 |           15 |      +90.6073 |        +0.2110 |          8.16% |

Both Quiet presets made money in 13 of the 30 previously idle Rebound range starts and two of the six losing starts. Quiet range sat out one former winner and one former loss. Quiet swing kept all 197 former winners positive. The remaining Quiet range losses began on 20 May, 10 November and 11 November 2026 UTC. The November starts shared a purchase. The worst week lost 0.3680 XOR. Quiet swing also lost 0.0849 XOR in the week starting 12 June.

Of Quiet range's 19 idle runs, two lacked a full 168-hour warm-up before any eligible purchase. In nine others, **no profitable pair of hours** was available after warm-up even when permitting a first purchase until 12 hours remained, ignoring entry, impact and sale restrictions. This diagnostic checks every possible buy followed by a later sale with the same costs. Eight runs had a profitable pair in hindsight, including one that required starting in the final day. No trading rule reads future prices.

## Latest 14 days

The 336 completed hourly observations ran from 1 December 2026 at 05:00 UTC through 15 December at 04:00 UTC, ending at 13:00 in Tokyo. Each row starts at 10 XOR. Both network fees, swap fees, slippage and pool price impact are included. No DAI remained.

| Order | Quiet range trips | Ending XOR | Quiet swing trips | Ending XOR | Change vs corresponding Rebound |
| ----- | ----------------: | ---------: | ----------------: | ---------: | ------------------------------: |
| 1 XOR |                 2 |  10.476573 |                 2 |  10.476573 |                       +0.476573 |
| 2 XOR |                 4 |  11.572509 |                 5 |  11.573213 |                               0 |
| 3 XOR |                 4 |  12.472057 |                 5 |  12.515610 |                               0 |

At 1 XOR, both Rebound presets sat out. The two new round trips gained 0.370630 and 0.105943 XOR after costs. At 2 XOR, Quiet range gained 0.878722, 0.528165, 0.153357 and 0.012264 XOR. Quiet swing's additional 11 December trade earned just 0.000704 XOR. Adding 0.001 XOR to each network fee reduced Swing's ending balance to **11.251082**, while Range retained **11.564509**. This sensitivity and the lower weekly loss count informed the Range default.

For the 2 XOR order, a separate perfect-foresight diagnostic maximized the closed balance at every possible sale hour and trip count. It compared skipping each sale with pairing it to every earlier eligible purchase and the best result before that purchase. It allowed one position and one fill per hour, full sales and at most nine round trips within the same fee reserve. The maximum gain was 1.573213 XOR with five trips. Requiring six reduced that to 1.446320. Allowing either 1 or 2 XOR on each purchase gave the same maximum. At 3 XOR the five-trip maximum was 2.515610. Larger orders increase exposure. Across 233 weekly starts the 3 XOR Quiet range had eight losses, 28 idle starts, one open position and 16.92% maximum drawdown.

Both new strategies gained just 0.012264 XOR from a fresh seven-day start at 2 XOR per order. Increasing slippage alone to 1% changed that to a loss of 0.307297 XOR. Moving the six-week recent panel to end at 04:00 UTC on 15 December gave 36 overlapping weekly starts. Rebound range had six losses and four idle starts. Quiet range had four losses and **five** idle starts, while Quiet swing had five losses and four idle starts.

## Different schedules

All rows use 2 XOR orders. Fixed periods do not overlap within a row and align backwards from each panel's end. Each strategy had one losing sale in the 35 fixed weeks and one in the 17 fixed fortnights. All positions closed.

| Schedule                   | Strategy            | Wins / losses / idle | Trips | Total net XOR |
| -------------------------- | ------------------- | -------------------: | ----: | ------------: |
| 35 separate weeks          | Rebound range       |           31 / 0 / 4 |    53 |      +13.2775 |
| 35 separate weeks          | Either Quiet preset |           31 / 0 / 4 |    57 |      +14.5520 |
| 17 separate fortnights     | Rebound range       |           17 / 0 / 0 |    48 |      +14.6088 |
| 17 separate fortnights     | Quiet range         |           17 / 0 / 0 |    51 |      +15.7624 |
| 17 separate fortnights     | Quiet swing         |           17 / 0 / 0 |    52 |      +15.7631 |
| 219 overlapping fortnights | Rebound range       |          213 / 4 / 2 |   632 |     +178.6112 |
| 219 overlapping fortnights | Quiet range         |          215 / 4 / 0 |   664 |     +187.2345 |
| 219 overlapping fortnights | Quiet swing         |          215 / 4 / 0 |   670 |     +187.3169 |

Moving weekly starts every six hours produced 926 overlapping runs. Rebound range had 33 losses and 116 idle starts. Quiet range had 24 and 74. Quiet swing had 27 and 64. A delay of two hours between signal and fill instead of one raised Quiet range losses to 19 in the original 233 starts with two open positions, valued at the estimated proceeds of selling the DAI. At higher costs the six-hour comparison also reversed the loss advantage, with 59, 61 and 69 losses respectively.

## Costs and reviewed limits

The standard historical comparison uses the widest permitted impact limits of 19% on buys and 20% on sales. A separate paper execution check used 219 weekly starts with enough prior history for an equal-length review through the first signal. Each strategy's review and contemporaneous two-way quotes set its ceiling. Purchases use up to 95% of the approved limit. Sales may use the full limit. Failed checks consume no fees.

| Costs  | Strategy      | Wins / losses / idle by XOR held | Trips | Open | Change in XOR held | Including estimated sale of DAI |
| ------ | ------------- | -------------------------------: | ----: | ---: | -----------------: | ------------------------------: |
| Base   | Rebound range |                     186 / 6 / 27 |   305 |    0 |           +69.7224 |                        +69.7224 |
| Base   | Quiet range   |                     198 / 3 / 18 |   326 |    0 |           +74.9735 |                        +74.9735 |
| Base   | Quiet swing   |                     199 / 4 / 16 |   328 |    0 |           +74.9244 |                        +74.9244 |
| Higher | Rebound range |                    133 / 16 / 70 |   208 |    1 |           +37.4633 |                        +38.7385 |
| Higher | Quiet range   |                    141 / 16 / 62 |   220 |    2 |           +37.8982 |                        +40.1323 |
| Higher | Quiet swing   |                    143 / 18 / 58 |   224 |    2 |           +37.8333 |                        +40.0674 |

Valuation assumes a full immediate sale even if the bot cannot obtain an acceptable quote. With higher costs, the week starting 6 April left an extra Quiet position open when the sale impact exceeded the 7% ceiling. Holding every strategy to Rebound range's exact prior limits yielded +73.7960 and +73.7469 XOR held for the Quiet presets at base costs. Under higher costs both trailed Rebound range at +35.9295 and +35.8646. In 15 separate fortnights with prior reviews at base costs, both Quiet strategies lost once where Rebound range was idle.

At higher costs across the original 233 starts, Quiet range had 16 losses by estimated value, 68 idle runs and one open position. Quiet swing had 19 losses, 63 idle runs and one open position. In the 35 separate weeks, Quiet range held +7.2736 XOR versus Rebound range's +7.6589. Both incurred two losing weeks and 11 idle weeks. The new rules do not improve every sample.

## Reproduction

The [same two historical panels](bots-xor-dai-round-trips.md#reproduction) contain 29 weeks through 20 September 2026 at 00:00 UTC and six weeks through 14 December at 12:00 UTC. No window crosses the gap. The [latest extension](../../tests/fixtures/bot-trading/xorDaiRebound20261215.json) ends at block 28,729,831. Only the latest and shifted tests use the extension. Practice uses a continuous session, while Studio splits its evaluation into periods with separate deadlines.

The model uses next-hour SORA v2 constant-product reserves, a 0.6% pool fee per swap, 0.5% slippage and a [historical network fee](../../tests/fixtures/bot-trading/mainnetFees20260914.json) of 0.100020612589707326 XOR per fill. Higher costs use 1% slippage and 0.125025765737134158 XOR per fill. The model excludes failed transactions, alternate routes and the effect of simulated orders on later prices. In the final six hours a sale can lose up to 25% of the order. Unsold inventory may lose more.

Independent checks compared 25,532 price references and 177,136 decisions including 2,528 fills against the vendored swap SDK and paper engine across repeated scenarios. The historical projection rounds down retained output. The SDK rounds down the slippage deduction. This changed the fixed weekly total by 70 XOR base units per preset at 2 XOR per order, with 10¹⁸ base units in one XOR.

Run with Node 26 and the pinned Yarn version.

```sh
yarn test:unit --project unit tests/unit/features/bot-trading
yarn test:translation
```

The [round-trip tests](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) pin the balances and aggregate counts. [Quote tests](../../tests/unit/features/bot-trading/quote-target.spec.ts) cover reference prices, deadlines and rounding. [Paper tests](../../tests/unit/features/bot-trading/engine.spec.ts) cover fee and execution checks.
