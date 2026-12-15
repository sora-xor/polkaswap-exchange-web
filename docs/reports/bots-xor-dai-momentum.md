# XOR/DAI momentum strategies in paper trading

The [Rebound comparison](bots-xor-dai-rebound.md) updates the default and the latest sample.

**Momentum range** was the default in **Bots → Try a strategy** for XOR → DAI. From 10 XOR with 2 XOR orders it finished the latest 14 days with **11.5725 XOR** after costs. **Momentum swing** traded more often and finished with **11.5732 XOR**. Both sold every lot. The extra trade earned only 0.0007 XOR. A small fee increase turned that trade into a loss, which is why the default retains the stricter late entry rule.

**All the history here was used in development.** We tried hundreds of thousands of combinations, including many similar or equivalent choices. The apparently perfect weekly record is particularly sensitive to start dates and pricing assumptions. One individual sale lost money, even on the fixed weekly schedule. In the last six hours either preset can sell at a loss of up to 25% of the order after costs. Unsold positions can lose more. These are simulations. No real orders were placed.

## Latest 14 days

The 336 hourly observations cover 1 December 2026 at 02:00 UTC through 15 December at 01:00 UTC (10:00 Tokyo time). The prior [Reserve range and Reserve swing](bots-xor-dai-reserves.md) presets both ended this same interval with 11.5359 XOR after four round trips. The momentum presets bought their third lot 16 hours later at a better price. This added 0.0366 XOR. Only Momentum swing made the 11 December purchase.

| Purchase in December, UTC | DAI for 2 XOR | Sale in December, UTC | XOR output before network fees | Net XOR after both fees | Preset     |
| ------------------------- | ------------: | --------------------- | -----------------------------: | ----------------------: | ---------- |
| 1 Dec 06:00               |      8.535340 | 2 Dec 09:00           |                       3.078764 |               +0.878722 | Both       |
| 2 Dec 21:00               |      8.820220 | 5 Dec 02:00           |                       2.728207 |               +0.528165 | Both       |
| 6 Dec 15:00               |      7.347645 | 8 Dec 20:00           |                       2.353398 |               +0.153357 | Both       |
| 11 Dec 15:00              |      8.057456 | 11 Dec 16:00          |                       2.200746 |               +0.000704 | Swing only |
| 12 Dec 12:00              |      8.113014 | 13 Dec 19:00          |                       2.212305 |               +0.012264 | Both       |

The two strategies spent 0.800164900717658608 and 1.000206125897073260 XOR respectively on network fees. Both had a maximum drawdown of 3.13%. Starting afresh for only the last seven days captured just the final trade. Moving the 14-day start back by up to 24 hours in hourly increments preserved four and five completed trades respectively. These windows overlap almost entirely.

As a diagnostic, we calculated the best closed balance with perfect hindsight at each trade count. At each hourly sale, we tested all earlier purchase hours with the best prior closed balance through the hour before the purchase. Each purchase spends 2 XOR, each sale liquidates the entire lot, and only one swap can occur per hour. Four and five round trips matched their hindsight ceilings in this sample. Even with perfect timing, six round trips would have earned at most 1.4463 XOR. This exceptional fit increases the need for forward testing. The bot uses only historical closes available by the signal hour and the execution quote.

### Cost sensitivity

The table shows final balances from 10 XOR. Parentheses give the number of filled swaps. All the balances here are settled in XOR.

| Network fee per swap, XOR | Slippage | Momentum range, 14 days | Momentum swing, 14 days | Either, fresh 7 days |
| ------------------------- | -------: | ----------------------: | ----------------------: | -------------------: |
| 0.100020612589707326      |     0.5% |             11.5725 (8) |            11.5732 (10) |          10.0123 (2) |
| 0.101020612589707326      |     0.5% |             11.5645 (8) |             11.2511 (8) |          10.0103 (2) |
| 0.100020612589707326      |     0.6% |             11.5519 (8) |             11.2391 (8) |          10.0079 (2) |
| 0.100020612589707326      |    0.75% |             11.5197 (6) |             11.2091 (8) |          10.0013 (2) |
| 0.100020612589707326      |       1% |             11.4793 (6) |             11.1592 (8) |           9.6927 (2) |
| 0.125025765737134158      |       1% |             11.2493 (4) |             11.2493 (4) |          10.0000 (0) |
| 0.150030918884560989      |       1% |             10.0000 (0) |             10.0000 (0) |          10.0000 (0) |

With just 0.001 XOR more per swap, Momentum swing could no longer exit at break-even on 11 December. It missed the next purchase and sold on 14 December at a 0.3032 XOR loss. Raising costs further can eliminate the purchase itself, so net returns can change in either direction.

Changing the order size also changes risk. At base costs both presets were idle with 1 XOR orders. With 3 XOR orders both ended at 11.7538 XOR after eight swaps, including a sale losing 0.5036 XOR.

## Repeating the original weekly and two-week comparisons

These are separate sessions. Each starts with a fresh 10 XOR, including 2 XOR reserved for fees. The changes sum across 350 XOR of weekly allocations or 170 XOR of two-week allocations, without compounding. Wins and losses use total value including any hypothetical sale of DAI. The held column counts only XOR actually credited. Each round trip takes two swaps.

| Period        | Strategy       | Wins / losses / idle | Round trips | Losing sales | Open lots | Change in XOR held | Change including DAI, XOR |
| ------------- | -------------- | -------------------: | ----------: | -----------: | --------: | -----------------: | ------------------------: |
| 35 weeks      | Momentum range |           31 / 0 / 4 |          51 |            1 |         0 |           +13.5805 |                  +13.5805 |
| 35 weeks      | Momentum swing |           31 / 0 / 4 |          52 |            1 |         0 |           +13.2997 |                  +13.2997 |
| 35 weeks      | Reserve range  |           25 / 2 / 8 |          46 |            3 |         0 |           +11.5874 |                  +11.5874 |
| 35 weeks      | Reserve swing  |           26 / 4 / 5 |          49 |            5 |         0 |           +11.7191 |                  +11.7191 |
| 17 fortnights | Momentum range |           16 / 1 / 0 |          44 |            2 |         0 |           +13.2725 |                  +13.2725 |
| 17 fortnights | Momentum swing |           16 / 1 / 0 |          47 |            2 |         0 |           +13.5346 |                  +13.5346 |
| 17 fortnights | Reserve range  |           15 / 1 / 1 |          41 |            2 |         0 |           +13.3111 |                  +13.3111 |
| 17 fortnights | Reserve swing  |           14 / 3 / 0 |          39 |            3 |         1 |           +10.0832 |                  +11.6327 |

Both new strategies traded every week in which Reserve range traded. In the four extra weeks starting 21 June, 12 July, 16 August and 23 November, they earned an additional 0.7033 and 0.3903 XOR respectively. The two losing Reserve range weeks starting 13 September and 9 November became gains of 0.0419 and 0.1039 XOR. The week of 30 November included a losing sale but ended up 1.3252 XOR.

Two of the four idle weeks were the first week of each panel. The 168-hour lookback left no time for a fill. In the other two weeks, starting 9 and 23 August, even the best possible purchase and later sale at these reserves would have lost 0.1530 and 0.0650 XOR respectively. The largest weekly drawdown for either preset was 7.95%. Both lost 0.3110 XOR in the fortnight starting 12 July, when Reserve range gained 0.5283 XOR.

At 1% slippage and a 0.125025765737134158 XOR network fee, weekly gains fell to 8.0162 XOR for Momentum range and 7.3161 for Momentum swing, below the previous 8.0441 and 7.8882. Both closed 35 lots. Range lost two weeks and skipped ten. Swing lost three and skipped eleven.

## What happens with price impact limits

The test above includes actual simulated price impact. A second check also enforced the impact ceiling from a prior review of equal length through the first signal and two-way quotes at the initial snapshot. Sufficient prior history existed for 33 weeks and 15 fortnights. A rejected offer costs nothing and leaves inventory unchanged.

| Period        | Strategy       | Wins / losses / idle | Closed | Open | Change in XOR held | Change including DAI, XOR |
| ------------- | -------------- | -------------------: | -----: | ---: | -----------------: | ------------------------: |
| 33 weeks      | Momentum range |           30 / 1 / 2 |     48 |    1 |           +10.3197 |                  +11.6217 |
| 33 weeks      | Momentum swing |           30 / 1 / 2 |     49 |    1 |           +10.0389 |                  +11.3409 |
| 15 fortnights | Momentum range |           13 / 2 / 0 |     37 |    0 |           +10.0142 |                  +10.0142 |
| 15 fortnights | Momentum swing |           13 / 2 / 0 |     40 |    0 |           +10.2762 |                  +10.2762 |

These wins and losses use settled XOR. Maximum drawdowns reached 17.57% for weekly runs and 18.96% over two weeks. Neither latest 14-day result changed. The earlier Reserve range held 8.5269 extra XOR in these weeks and 10.8480 in the fortnights. It outperformed both new presets over the longer review interval.

## Different start dates and fill timing

Each starting point advances by a day. These sessions overlap, so the counts do not represent independent trials. Median and worst changes include the estimated proceeds of any unsold DAI after costs.

| Period                 | Strategy       | Wins / losses / idle | Round trips | Open lots | Median XOR | Worst XOR |
| ---------------------- | -------------- | -------------------: | ----------: | --------: | ---------: | --------: |
| 233 weekly starts      | Momentum range |        175 / 20 / 38 |         307 |         0 |    +0.1285 |   −0.4162 |
| 233 weekly starts      | Momentum swing |        175 / 19 / 39 |         316 |         0 |    +0.1240 |   −0.3680 |
| 233 weekly starts      | Reserve range  |        144 / 28 / 61 |         280 |         0 |    +0.1898 |   −0.4810 |
| 233 weekly starts      | Reserve swing  |        146 / 46 / 41 |         289 |         1 |    +0.1984 |   −0.5449 |
| 219 fortnightly starts | Momentum range |         206 / 10 / 3 |         570 |         0 |    +0.6018 |   −0.4714 |
| 219 fortnightly starts | Momentum swing |         205 / 11 / 3 |         587 |         2 |    +0.6018 |   −0.7110 |
| 219 fortnightly starts | Reserve range  |         198 / 8 / 13 |         524 |         0 |    +0.5283 |   −0.3680 |
| 219 fortnightly starts | Reserve swing  |         191 / 26 / 2 |         513 |         6 |    +0.5152 |   −0.7623 |

Both new strategies reduced weekly losses and idleness, with smaller median weekly gains. They lost more fortnightly runs than Reserve range. A separate continuous six-week run ending at the latest close finished at 11.8810 and 11.8817 XOR respectively. Using the signal hour's pool for fills produced four losing weeks for each strategy. A two-hour delay produced two for Range and one for Swing.

## Data and verification

The [strategy rules](../bots-quant-loop.md#momentum-range-and-momentum-swing) use only completed hourly signals. The next hour's SORA v2 constant-product reserves approximate execution. The model includes a 0.6% pool fee per leg, slippage, pool impact and the [September network fee observation](../../tests/fixtures/bot-trading/mainnetFees20260914.json). That fee is a historical assumption. Simulated trades do not change the next reserve snapshot. Other routes, failed transactions and market reactions are outside the model.

The [original data panels](bots-xor-dai-round-trips.md#reproduction) contain 29 weeks ending 20 September 2026 at 00:00 UTC and six ending 14 December at 12:00 UTC. Both sets of fixed starts use these same cutoffs. Two-week starts align backwards within each panel. For the latest sample, 13 overlapping hourly closes across seven assets matched the previous capture, and we appended the [verified 01:00 UTC close](../../tests/fixtures/bot-trading/xorDaiNextHour20261215.json). The 02:00 close lacked proof and 03:00 was unavailable at capture. We filled no gaps.

An independent local swap SDK implementation checked 90,172 paper offers at both cost settings across fixed and review-limited runs, including overlapping latest samples. A diagnostic 20% ceiling isolated the base strategy checks. The SDK and paper engine agreed on every fill. The historical replay rounds minimum outputs down. In the 35 base weeks SDK gains were higher by 63 and 64 XOR base units respectively, with 10¹⁸ base units per XOR.

Run the [regression tests](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) offline from the project root with Node 26 and the pinned Yarn release.

```sh
yarn test:unit --project unit tests/unit/features/bot-trading/{quant-round-trip,quote-target,engine}.spec.ts
```
