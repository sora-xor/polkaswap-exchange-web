# Super Smart repeat trades on XOR → DAI

Historical comparison. See the [subsequent study of repeated closes](bots-xor-dai-super-smart-events.md) for the current rules, latest capture and timing tests.

**15 December 2026, 16:00 Tokyo time.** With a fixed order of 2 XOR, the revised paper strategy completed five profitable round trips in the latest 14 days. Starting from 10 virtual XOR it ended with **11.573213157167494534 XOR and no DAI**. The extra round trip added only **0.000704358540905406 XOR** after all modeled costs. Most of the improvement across earlier starts came from avoiding poor repeat purchases.

Choose **Bots → Try a strategy → XOR → DAI → Super Smart** or select the preset in Strategy Studio. Smart remains the default. The revision uses the existing Super Smart policy identifier. It changes the rules for paper bots using that policy. Paper fills do not generate network revenue.

## Matched comparison

“Prior” means [the initial Super Smart implementation](bots-xor-dai-super-smart.md). Both runs used the same observations, cost schedule, order size and execution timing. All comparisons below count a losing sale when the full proceeds after both network fees, pool costs and slippage fall short of the XOR spent. A session can end ahead after a losing sale. An idle session has zero fills.

| 2 XOR per order              | Starts | Round trips, prior → revised | Losing sales | Losing sessions | Idle sessions | Mean change per start in XOR |
| ---------------------------- | -----: | ---------------------------: | -----------: | --------------: | ------------: | ---------------------------: |
| Latest 14 days               |      1 |                        4 → 5 |        0 → 0 |           0 → 0 |         0 → 0 |        +1.572509 → +1.573213 |
| 14 days, daily starts        |    219 |                    676 → 687 |       14 → 3 |           0 → 0 |         0 → 0 |        +0.922582 → +0.964796 |
| 7 days, daily starts         |    233 |                    381 → 375 |       11 → 4 |           0 → 0 |       15 → 15 |        +0.431011 → +0.436283 |
| Latest 14 days, higher costs |      1 |                        3 → 2 |        1 → 0 |           0 → 0 |         0 → 0 |        +1.029769 → +1.249284 |
| 14 days, higher costs        |    219 |                    448 → 449 |        6 → 2 |           1 → 1 |       30 → 30 |        +0.628462 → +0.640832 |
| 7 days, higher costs         |    233 |                    218 → 213 |        8 → 3 |           3 → 3 |       88 → 88 |        +0.262176 → +0.266383 |

Every run in this table finished with zero DAI. The earlier tests start daily in two distinct panels, 1 March 01:00 to 20 September 00:00 and 2 November 13:00 to 14 December 12:00, all UTC in 2026. Each start resets the 10 XOR balance, including a 2 XOR fee reserve, and can use pre-session history inside the same panel. No window crosses the gap. Overlapping starts reuse market events. Adding their gains does not give a single wallet’s return.

- The standard 14-day comparison improved 59 starts, tied 152 and trailed on eight. The median rose from +0.912591 to +0.933798 XOR. Maximum drawdown stayed at 9.78%. Profitable sales increased from 662 to 684.
- Standard weekly starts had one more profitable sale, 371 versus 370, and six fewer total sales. Seven of the 15 idle starts had no profitable 2 XOR round trip even with hindsight under the 12-hour entry cutoff. Five more had none after the 168-close warm-up. The remaining three had opportunities on starts of 14 July, 19 August and 10 November. Entering those trades would have required a different first-purchase rule.
- The three remaining losing 14-day sales occurred on 1 July, 19 September and 8 December UTC. They lost 0.029552, 0.414999 and 0.063865 XOR respectively. The larger loss was on a repeat purchase on 15 September. All three sessions had earlier gains.
- A fresh start for just the latest seven days made one round trip and gained 0.012264 XOR under both versions. It stayed idle under higher costs.

## How much room was there in the last fortnight?

The [newest observation](../../tests/fixtures/bot-trading/xorDaiSuperNext20261215.json) is SORA v2 block 28,731,327. The 336 hourly closes span 1 December at 08:00 UTC through 15 December at 07:00 UTC. The 19 overlapping observations matched the previous capture across seven assets. The previous cutoff one hour earlier gave the same net result. These windows share 335 observations.

The simulator takes a signal on a completed close and prices the fill against the next recorded constant-product pool. Standard costs use a 0.6% pool fee and 0.5% slippage per leg, plus a [modeled network fee](../../tests/fixtures/bot-trading/mainnetFees20260914.json) of 0.100020612589707326 XOR per swap. Higher costs use 1% slippage and 0.125025765737134158 XOR per swap. The historical impact ceiling is 20% with stricter bid limits. Paper review can impose a lower ceiling.

| Buy UTC      | Sell UTC     | Net XOR after both legs |
| ------------ | ------------ | ----------------------: |
| 1 Dec 09:00  | 2 Dec 09:00  |   +0.878722475534524337 |
| 2 Dec 21:00  | 5 Dec 02:00  |   +0.528165333160964361 |
| 6 Dec 15:00  | 8 Dec 20:00  |   +0.153356971279482899 |
| 11 Dec 15:00 | 11 Dec 16:00 |   +0.000704358540905406 |
| 12 Dec 12:00 | 13 Dec 19:00 |   +0.012264018651617531 |

The added 11 December order bought 8.057456111590017059 DAI and received 2.200745583720320058 XOR on sale before the two network fees. The ten simulated swaps together paid 1.000206125897073260 XOR in network fees, already included above. The prior eight paid 0.800164900717658608 XOR. Maximum drawdown stayed at 3.13%.

**Cost sensitivity.** Holding the two pool snapshots fixed, the extra trade loses XOR at 0.517% slippage. At 0.52% the new filter skips it and the replay gains 1.568382 XOR across four trades. With 0.5% slippage and symmetric network fees, the added quiet bid permits at most 0.100025 XOR per leg on a 2 XOR order. The measured fee is close to that boundary. At 1% higher network fees the replay returns to four trades and gains 1.564507 XOR.

**Adverse test.** Halving every XOR reserve after the 11 December purchase leaves all seven fills through that purchase identical. The next sale then fails to clear its floor, and the bot ends with 9.460224 XOR plus unsold DAI. This synthetic test checks that future prices cannot influence the buy. It also illustrates why counting only completed trades can hide exposure.

**Hindsight bound.** As a diagnostic, let _P(i,j)_ be the exact after-cost gain from buying at hour _i_ and selling at hour _j_. For each hour _j_ and count _k_, keep the better of the best result through _j − 1_ and the best result through _i − 1_ with _k − 1_ trades plus _P(i,j)_, over all earlier buys with positive gain. The first observation is reserved for the signal. The calculation permits one full lot at a time, at most nine round trips within the standard fee reserve, and relaxes the signal, impact and expiry restrictions. It uses future prices only in this offline diagnostic.

The best totals for four, five and six profitable trips were +1.572509, +1.573213 and +1.427923 XOR. Seven were infeasible. The revised rule reached the five-trip bound for this particular history. No extension to other sizes, fills or future prices follows from this calculation. At higher costs the best two-trip hindsight result was +1.335041 XOR, above the actual +1.249284 XOR.

## Decision rules

The [bid and sale code](../../src/features/bot-trading/quote-target.ts) operates on integer token units. Let _O_ be the order, _F_ the two network fees, _B_ settled XOR above the initial balance and _C = O + max(F, ⌈0.09 O⌉)_. “Covers” means the offered DAI valued at the specified historical price reaches the threshold. Each positive cushion and the required DAI round up. These prices are scenarios, not future sale quotes. The [initial opening and low-gain checks](bots-xor-dai-super-smart.md#how-the-bid-works) still apply.

With more than 48 hours left, _4B ≥ O_ and _F ≤ 0.12 O_, an additional Recovery bid may qualify through any of these checks.

| When                                   | Required coverage                                                                                                                                                                  |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Throughout that interval               | Both the latest close and the lower quartile of the full lookback cover _C + 5% of O_.                                                                                             |
| More than 96 hours left                | The lower median of the last 24 closes covers _C + 15% of O_.                                                                                                                      |
| More than 48 and at most 96 hours left | At least 60% of the order is already earned. The daily range is below 12%, the regular cushion is 15% and the upper quartile covers _C + 6% of O_. The cost check below must pass. |

For the third case, with per-leg slippage fraction _s_, require _(C − O) + O × s × (2 − s) ≤ 0.11 O_. The second term represents two compounded slippage deductions on principal. This screening allowance does not change the ledger. Missing slippage disables this extra path. The ordinary Recovery bid and the two-strategy confirmation still compete for just one order. The log credits the chosen Recovery variant for the revised Recovery bid. The full-window veto, fee reserve and impact checks still apply.

At 48 hours or less, all three alternatives turn off. Repeat bids must cover _C_ at the upper quartile and _C + 10% of O_ at the daily high. In the last 24 hours a daily range of at least 50% blocks a repeat. Buying stops in the last 12 hours.

The [paper engine](../../src/features/bot-trading/engine.ts) and [pool simulator](../../src/features/bot-trading/quant-loop.ts) freeze a sale signal before seeing the next quote. The signal requires a rise of at least 5% from 24 hours earlier and a high at most 1.5 times the low over the latest 24 closes. For repeat lots aged at least 12 hours, with _0 ≤ B < 0.30 O_, this lowers the net target to at most 5%. Any lower target remains in force. Sales below cost remain confined to the last six hours with a 25% loss limit on the order. Unsold DAI can lose more.

## Robustness and limits

- **Non-overlapping periods.** Aligning to the end of each panel, 17 separate fortnights went from 51 to 56 round trips and from +16.265991 to +17.481392 XOR summed over resets. Six improved and 11 tied. Each version had one losing sale. In 35 separate weeks the sum went from +15.269210 to +15.486643 XOR and sales went from 58 to 56. The revised version had zero losing sales against one previously.
- **Calendar sensitivity.** Across the [independent choices of start offset per panel](bots-xor-dai-super-smart.md#comparisons-with-smart), 159 of 196 fortnight schedules improved and 37 worsened. For weekly schedules, 29 improved and 20 worsened. Among 25 hourly starts ending within a day of the latest observation, 20 improved and five worsened. The mean change relative to the prior version there was **−0.001748 XOR** per start.
- **Execution sensitivity.** Starting every six hours produced two losing fortnights out of 870 and 13 losing weeks out of 926. With two-hour fills, 10 of 219 fortnights ended with open DAI. Nine ended with less XOR in cash and five were down after valuing the remaining DAI. [Research on stochastic execution delays](https://arxiv.org/abs/2602.10798) motivated checking the lag separately.
- **Order size.** In the latest 14 days a 1 XOR order stayed idle. A 3 XOR order gained 2.515610 XOR in five trips at standard cost, or 1.884823 XOR in four with one losing sale at higher cost. Across all standard daily 3 XOR fortnights, three sessions lost and two ended holding DAI. One ended with just 6.899979 XOR in cash and estimated total value of 7.605468 XOR.
- **Validation.** An independent ledger matched 3,726 projected sessions at the previous cutoff. The paper checks covered 132,526 quote decisions and 1,611 fills, including lower impact ceilings based on prior reviews. The SDK and reserve simulator can differ by individual base units due to rounding. The figures in the main table use the app simulator.
- **Selection risk.** Multiple alternatives were compared on these same histories, including the latest fortnight. The extra completed hour and shifted windows do not supply an independent forward test. [Backtest overfitting](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf) is a material concern. The result supports continued paper evaluation. It cannot promise a profit or preservation of capital.

Reproduce the core regression checks offline with Node 26 and the repository’s pinned Yarn release.

```sh
yarn vitest run --config vitest.config.mjs --project unit tests/unit/features/bot-trading/{quote-target,engine,quant-round-trip}.spec.ts
```

The [historical tests](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) cover both cutoffs, matched activity, exact balances, higher costs and open positions. The [quote tests](../../tests/unit/features/bot-trading/quote-target.spec.ts) and [execution tests](../../tests/unit/features/bot-trading/engine.spec.ts) exercise single-unit fee boundaries, the 48-hour cutoff, sale timing and changes to later observations.
