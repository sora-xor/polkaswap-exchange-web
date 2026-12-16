# XOR/DAI reserve strategies in paper trading

See the [Momentum range and Momentum swing results](bots-xor-dai-momentum.md) for the new default and the next verified hour. This report records the preceding comparison.

**Reserve range cut losing weeks from nine to two** over the same 35 weekly starts as Session pulse. It completed two more round trips but traded in three fewer weeks. **Reserve swing** kept five idle weeks, reduced losing weeks to four and completed five more round trips. Both finished the latest 14 days with **11.5359 XOR from 10 XOR** after costs, up 0.0123 XOR from Session pulse.

In **Bots → Try a strategy**, select XOR → DAI, 2 XOR and 14 days. Reserve range originally appeared first because it had fewer losses across the weekly and two-week samples. Reserve swing is the more active option. Choose **XOR balance before selling DAI** to compare actual simulated balances. The [rules](../bots-quant-loop.md#reserve-range-and-reserve-swing) also apply to Strategy Studio and paper bots.

**These tests used the same history for development and evaluation.** The searches explored tens of thousands of overlapping configurations, including timing and entry filters. The rules have no independent forward validation. Both can sell at a loss of up to 25% of the order after costs in the final six hours. Unsold inventory can lose more. No live trades were placed.

## What happened in the nine losing weeks

Each row starts with 10 XOR, including a 2 XOR fee reserve. Each order spends 2 XOR. The results show the change in XOR held over each separate seven-day period. All three strategies sold every lot in these base cases.

| Week starting in 2026, UTC | Session pulse | Reserve range | Reserve swing |
| -------------------------- | ------------: | ------------: | ------------: |
| 29 March                   |       −0.3662 |       +0.0241 |       +0.0241 |
| 19 July                    |       −0.3903 |       +0.5283 |       +0.5283 |
| 16 August                  |       −0.3465 |          Idle |       −0.3484 |
| 23 August                  |       −0.3554 |          Idle |          Idle |
| 13 September               |       −0.4150 |       −0.4079 |       −0.4079 |
| 9 November                 |       −0.2592 |       −0.2592 |       −0.2592 |
| 16 November                |       −0.0464 |       +0.2678 |       +0.2678 |
| 23 November                |       −0.4539 |          Idle |          Idle |
| 7 December                 |       −0.4879 |       +0.0123 |       +0.0123 |

Reserve range turned four losses into gains, skipped three weeks and still lost two. Reserve swing turned four into gains and skipped two. It also traded in two weeks when Session pulse was idle, gaining 0.4838 XOR in the week of 21 June and losing 0.3469 in the week of 12 July. July accounts for its fourth losing week. Its two extra weeks together earned about 0.1369 XOR.

## Latest 14 days

The 336 completed hourly observations run from 1 December 2026 at 01:00 UTC through 15 December at 00:00 UTC (09:00 in Tokyo). The next hour lacked closing evidence at the time of the check. No missing hour was filled in. Both reserve strategies made these trades.

| Purchase, UTC | DAI received for 2 XOR | Sale, UTC    | XOR output before network fees | Net XOR after both fees |
| ------------- | ---------------------: | ------------ | -----------------------------: | ----------------------: |
| 1 Dec 06:00   |               8.535340 | 2 Dec 09:00  |                       3.078764 |               +0.878722 |
| 2 Dec 21:00   |               8.820220 | 5 Dec 02:00  |                       2.728207 |               +0.528165 |
| 5 Dec 23:00   |               7.231268 | 8 Dec 20:00  |                       2.316789 |               +0.116748 |
| 12 Dec 12:00  |               8.113014 | 13 Dec 19:00 |                       2.212305 |               +0.012264 |

The first three round trips matched Session pulse. Each reserve strategy declined 325 offers, paid 0.800164900717658608 XOR in total network fees and saw a 3.13% peak-to-trough drop. No sale used the final loss allowance. A fresh seven-day run made only the fourth round trip and ended with 10.0123 XOR. Session pulse ended that shorter test with 7.9000 XOR and unsold DAI worth a combined 9.4211 XOR.

### The fourth trade is sensitive to costs

Each number is the ending balance in XOR with the number of swaps in parentheses. Both strategies finished entirely in XOR in these tests. Pool costs and impact apply in both directions.

| Network fee per swap, XOR | Slippage per swap | Fresh 7 days | Latest 14 days |
| ------------------------- | ----------------: | -----------: | -------------: |
| 0.100020612589707326      |              0.5% |  10.0123 (2) |    11.5359 (8) |
| 0.102020612589707326      |              0.5% |  10.0083 (2) |    11.5116 (6) |
| 0.100020612589707326      |              0.6% |  10.0079 (2) |    11.5153 (8) |
| 0.100020612589707326      |             0.75% |  10.0013 (2) |    11.4833 (6) |
| 0.100020612589707326      |                1% |   9.6927 (2) |    11.3493 (4) |
| 0.125025765737134158      |                1% |  10.0000 (0) |    11.2493 (4) |
| 0.150030918884560989      |                1% |  10.0000 (0) |    10.0000 (0) |

In development we tried a 0.5% gain requirement in the final 36 hours. With 0.6% slippage that rule missed the fourth sale and ended the fortnight with 11.2154 XOR. Accepting break-even after costs yielded 11.5153 XOR at that slippage. We kept the simpler break-even rule even though it lowered the base weekly total for Reserve range from +12.2351 to +11.5874 XOR. Small changes in costs can still change the trade sequence, including whether a fresh week loses money.

At base costs a 1 XOR order produced no recent trades. A 3 XOR order left both strategies with 9.1575 XOR and an open lot, worth a combined 11.4527 XOR. Their maximum weekly drawdowns at that size rose to 21.64%.

## Weekly and two-week results

The test covers 29 weeks ending 20 September at 00:00 UTC and six ending 14 December at 12:00 UTC. The two-week runs align backwards separately from those same cutoffs. These fixed starts preserve the [earlier comparison](bots-xor-dai-round-trips.md). The latest 14 days above overlap these dates and end 12 hours later.

Each session starts afresh. The totals sum changes across 350 XOR of separate weekly allocations or 170 XOR of separate two-week allocations. They do not compound. Two initial weeks supply only warm-up data and count as idle. Wins and losses use total value after estimating a sale of any remaining DAI. The held column counts only XOR actually credited in the simulation.

| Period        | Strategy      | Wins / losses / idle | Closed lots | Losing sales | Open lots | Change in XOR held | Change including DAI, XOR |
| ------------- | ------------- | -------------------: | ----------: | -----------: | --------: | -----------------: | ------------------------: |
| 35 weeks      | Reserve range |           25 / 2 / 8 |          46 |            3 |         0 |           +11.5874 |                  +11.5874 |
| 35 weeks      | Reserve swing |           26 / 4 / 5 |          49 |            5 |         0 |           +11.7191 |                  +11.7191 |
| 35 weeks      | Session pulse |           21 / 9 / 5 |          44 |           10 |         0 |            +8.8487 |                   +8.8487 |
| 35 weeks      | Session swing |           22 / 6 / 7 |          44 |           10 |         0 |            +9.2770 |                   +9.2770 |
| 17 fortnights | Reserve range |           15 / 1 / 1 |          41 |            2 |         0 |           +13.3111 |                  +13.3111 |
| 17 fortnights | Reserve swing |           14 / 3 / 0 |          39 |            3 |         1 |           +10.0832 |                  +11.6327 |
| 17 fortnights | Session pulse |           14 / 3 / 0 |          38 |            4 |         0 |           +12.0751 |                  +12.0751 |
| 17 fortnights | Session swing |           14 / 3 / 0 |          41 |            6 |         2 |            +7.7252 |                  +10.7932 |

Weekly maximum drawdown was 9.29% for both new presets. All losing sales took place in the final six hours. The worst weekly loss was 0.4079 XOR for each. At the higher network fee of 0.125025765737134158 XOR and 1% slippage, Session pulse held more additional XOR across weekly starts (+8.8249) than Reserve range (+8.0441) or Reserve swing (+7.8882). They had four, three and four losing weeks respectively.

A separate continuous six-week run through 15 December at 00:00 UTC kept one fee budget and one deadline. Both reserve presets made 12 swaps and finished with 11.8444 XOR. Session pulse made 10 swaps and finished with 12.0223. Changing the horizon changes the sale targets as well as the starting history.

## When a paper bot enforces price impact limits

The baseline isolates the strategy decisions. In a second test the bot set its price impact limit using a preceding review of the same duration through the first signal and quotes in both directions. Only 33 weekly and 15 two-week starts had sufficient prior data. The bot skipped valid offers above its limit without paying a fee. It kept any DAI and checked the next hour. An estimated sale in the last column could exceed the limit.

| Period        | Strategy      | Idle | Closed lots | Open lots | Change in XOR held | Change including DAI, XOR |
| ------------- | ------------- | ---: | ----------: | --------: | -----------------: | ------------------------: |
| 33 weeks      | Reserve range |    6 |          42 |         1 |            +8.5269 |                   +9.8289 |
| 33 weeks      | Reserve swing |    3 |          45 |         1 |            +8.6586 |                   +9.9606 |
| 33 weeks      | Session pulse |    3 |          41 |         1 |            +5.5880 |                   +6.8900 |
| 15 fortnights | Reserve range |    1 |          35 |         0 |           +10.8480 |                  +10.8480 |
| 15 fortnights | Reserve swing |    0 |          33 |         1 |            +7.6201 |                   +9.1696 |
| 15 fortnights | Session pulse |    0 |          32 |         0 |            +9.5699 |                   +9.5699 |

With these limits, Reserve range had three losing weeks and one losing fortnight. Reserve swing had five losing weeks and three losing fortnights. Both saw maximum drawdowns of 17.57% in the weekly runs and 18.96% in the two-week runs. Neither strategy changed its latest seven-day or 14-day trades. At the higher costs the weekly gains in XOR held fell to +4.6691 and +4.7248 respectively, below Session pulse at +5.3331.

## How the start time changes the outcome

We also moved the starting point one day at a time within each historical panel, using base costs without tighter review limits. The outcomes overlap. The median and worst columns give changes in total value per run, measured in XOR. Each open lot contributes only its estimated sale proceeds after costs.

| Period                 | Strategy      | Wins / losses / idle | Closed lots | Open lots |  Median |   Worst |
| ---------------------- | ------------- | -------------------: | ----------: | --------: | ------: | ------: |
| 233 weekly starts      | Reserve range |        144 / 28 / 61 |         280 |         0 | +0.1898 | −0.4810 |
| 233 weekly starts      | Reserve swing |        146 / 46 / 41 |         289 |         1 | +0.1984 | −0.5449 |
| 233 weekly starts      | Session pulse |        132 / 50 / 51 |         277 |         2 | +0.1227 | −0.5431 |
| 219 fortnightly starts | Reserve range |         198 / 8 / 13 |         524 |         0 | +0.5283 | −0.3680 |
| 219 fortnightly starts | Reserve swing |         191 / 26 / 2 |         513 |         6 | +0.5152 | −0.7623 |
| 219 fortnightly starts | Session pulse |         184 / 32 / 3 |         497 |         2 | +0.5781 | −1.3626 |

Across the 29 overlapping fortnightly starts in the latest six weeks through 15 December at 00:00 UTC, the reserve strategies each lost three times and Session pulse lost six. Reserve range closed 64 lots with a median gain of 0.1708 XOR, Reserve swing closed 67 with a median gain of 0.4518 XOR and Session pulse closed 64 with a median gain of 0.3447 XOR. All positions closed. Moving the latest 14-day window back by one hour at a time for 24 hours kept four round trips for both reserve strategies and three for Session pulse.

Execution timing also matters. With fills at the signal close, Reserve range and Reserve swing gained +8.1816 and +8.7539 XOR held over the 35 weekly runs. With a two-hour delay they gained +8.6381 and +9.0441 XOR held, each with one open lot. Both timing checks preserved the latest 14-day result.

## Method and reproduction

Each signal uses completed hourly SORA v2 pool snapshots. The replay freezes the entry reference at the signal, applies it to the next hour's constant-product quote and checks sale targets at execution. The model includes price impact, a 0.6% pool fee, 0.5% slippage and a network fee of 0.100020612589707326 XOR on each filled swap. That fee comes from the [September fixture](../../tests/fixtures/bot-trading/mainnetFees20260914.json). It is a historical assumption. A simulated trade does not change future pool observations. The replay omits other routes, failed transactions, confirmation delays beyond the timing tests and other traders' responses.

An independent calculation using the local swap SDK checked 5,503 offers per reserve strategy over the 35 weeks. A diagnostic 20% impact ceiling isolated the quote arithmetic. The paper engine and the independent SDK calculation agreed on every fill, including all 92 Reserve range and 98 Reserve swing swaps. Historical replay rounds minimum proceeds down. The SDK gave 53 and 55 more XOR base units respectively over the 35 weeks. One XOR has 10¹⁸ base units.

From the project root, run these offline checks with Node 26 and the pinned Yarn version.

```sh
yarn test:unit --project unit tests/unit/features/bot-trading/{quant-round-trip,quote-target,engine}.spec.ts
```

The [replay regression suite](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) checks the weekly totals, the independent two-week balances and the latest trades. See [data sources and date boundaries](bots-xor-dai-round-trips.md#reproduction) for the hourly archives and extensions. The two panels begin on 1 March and 2 November 2026. No trade crosses the gap between them.
