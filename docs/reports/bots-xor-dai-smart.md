# Smart for XOR → DAI paper trading

Open **Bots → Try a strategy** with XOR as input and DAI as output. Smart starts with a 2 XOR order and a 14-day window when enough verified history is available. **Compare** opens all 36 choices, including [Super Smart](bots-xor-dai-super-smart.md). Switching back to Smart preserves the order and period. The overview attributes each historical purchase to one rule and the trade log shows individual fills. **Paper trade** obtains a new quote review. Saving creates an idle paper bot.

Smart uses [four existing strategies](../bots-quant-loop.md#smart) with a single balance, fee reserve and position. Recovery range handles the first bid. Recovery swing can take over repeat bids when the two network fees total at most 8% of the order. With more than five days left, agreement between Quiet range and Momentum range can admit another bid. All entries face the Recovery veto, position limits, fee checks and deadline. Each rule sees only completed prices through the signal. There is no search for the historical winner at execution time.

## Latest 14 days in the test archive

The 336 observations in the [hourly fixture](../../tests/fixtures/bot-trading/xorDaiRecovery20261215.json) and its preceding captures run from 1 December 2026 at 06:00 UTC to 15 December at 05:00 UTC (14:00 in Tokyo). Each replay starts with 10 XOR including a 2 XOR network fee reserve. It executes at the next hourly pool state with price impact, a 0.6% pool fee, 0.5% slippage and [0.100020612589707326 XOR network fee](../../tests/fixtures/bot-trading/mainnetFees20260914.json) per swap. The higher-cost run uses 1% slippage and 0.125025765737134158 XOR per swap. All these sessions ended with zero DAI.

| Order | Completed round trips | Smart ending XOR | Recovery range ending XOR | Smart ending XOR at higher costs |
| ----- | --------------------: | ---------------: | ------------------------: | -------------------------------: |
| 1 XOR |                     2 |        10.561961 |                 10.561961 |                        10.000000 |
| 2 XOR |                     4 |        11.572509 |                 11.572509 |                        11.249284 |
| 3 XOR |                     5 |        12.515610 |                 12.472057 |                        12.143115 |

The default run used Recovery range on all four purchases. Eight swaps cost 0.800164900717658608 XOR in network fees. The four net results were +0.878722, +0.528165, +0.153357 and +0.012264 XOR. At 3 XOR, Smart used Recovery swing on repeats and completed an extra trade. At higher costs the 1 XOR configuration made no trades, the 2 XOR configuration completed two round trips and the 3 XOR configuration completed three.

## Other starting dates

These are **development backtests**. Many rules and combinations were tried on these histories. The two hourly panels cover March to September and November to December 2026. Tests never cross the gap. Each start resets to 10 XOR. Overlapping windows reuse trades, so summed changes are comparisons across simulations and cannot be earned by a single continuous account.

The table uses the 2 XOR order and the same fixed panels as the [Recovery study](bots-xor-dai-recovery.md). Each rolling start moves forward by one day. The fixed periods within a row do not overlap. All these sessions closed in XOR. An idle period has zero swaps.

| Schedule               | Wins | Losses | Idle | Completed trips | Losing sales | Smart sum of XOR changes | Recovery range sum |
| ---------------------- | ---: | -----: | ---: | --------------: | -----------: | -----------------------: | -----------------: |
| 233 rolling weeks      |  218 |      0 |   15 |             379 |           11 |                +100.1282 |          +100.0487 |
| 219 rolling fortnights |  217 |      2 |    0 |             670 |           21 |                +200.0022 |          +199.6442 |
| 35 fixed weeks         |   31 |      0 |    4 |              58 |            1 |                 +15.2692 |           +15.2692 |
| 17 fixed fortnights    |   17 |      0 |    0 |              51 |            1 |                 +16.2660 |           +16.2660 |

Smart and Recovery range had identical trade counts, losing periods and idle periods in the table. The joint Quiet and Momentum bid changed the timing of two weekly and nine fortnightly purchases. **All came from one distinct quote** on 30 November at 05:00 UTC. This provides little evidence of a repeatable advantage.

Starting a new test every six hours across the same panels produced 926 overlapping weeks with 16 losses and 59 idle weeks. With higher costs at the original 233 starts there were 13 losses, 70 idle weeks and one open lot, valuing unsold DAI at its modeled exit. Using a 3 XOR order at standard costs produced seven losses, 21 idle weeks and one open lot. The worst simulated drawdown rose from 9.78% at 2 XOR to 16.92% at 3 XOR.

## Paper limits and execution checks

A separate check limited price impact using a prior period of the same duration and quotes available at its end. This needs more history. It left 219 rolling weeks and 191 rolling fortnights. The numbers below count changes in actual simulated XOR holdings. Every standard-cost session in this comparison ended with zero DAI.

| Weekly result              | Recovery range |        Smart |
| -------------------------- | -------------: | -----------: |
| Profitable / losing / idle |   203 / 1 / 15 | 204 / 0 / 15 |
| Round trips                |            339 |          338 |
| Total change across starts |   +86.1171 XOR | +86.3396 XOR |
| Worst drawdown             |         15.09% |       15.09% |

The extra impact margin skipped one losing round trip. Fifteen weeks still had no trades. Over 191 fortnights Smart finished 189 ahead and two behind with 559 closed trips versus 560 for Recovery range. With higher costs, one Smart weekly session and two fortnightly sessions ended with DAI. The 25% settlement loss limit applies only to sales in the final six hours. Open positions can lose more.

The independent local SORA v2 SDK check covered 132,738 quote decisions and 1,687 simulated fills across all three sizes and both costs. It checked the paper engine against an independent ledger and the Studio replay against integer pool calculations. The SDK and historical simulator round some outputs differently at token base-unit precision. Actual liquidity, timing, routing and fees can differ from the simulation.

## Reproduction

With Node 26 and the pinned Yarn version, run the following from the repository root. The tests use local fixtures and the bundled archive.

```sh
yarn test:unit --project unit tests/unit/features/bot-trading/{quote-target,engine,controller,quant-round-trip,QuantPractice,QuantStudio,useQuantStudio}.spec.ts
```

The quote tests cover agreement, fee thresholds, the five-day boundary and the impact margin. The round-trip tests check the historical balances, counts, bid attribution and unchanged early fills when the end of the price series is altered. The controller exercises a fresh impact quote at the exact repeat limit. The component tests cover the default view, manual selection, link restoration and paper review.
