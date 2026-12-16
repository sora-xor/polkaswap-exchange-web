# Super Smart for XOR → DAI paper trading

> This report preserves the initial version and the 06:00 UTC results. See the [revised repeat entries, exits and matched comparisons](bots-xor-dai-super-smart-next.md) for the current implementation. The replay tests now check that revision.

**Decision on 15 December 2026.** Keep [Smart](bots-xor-dai-smart.md) as the default. Offer Super Smart as an optional cost filter for the same four strategies. With 2 XOR orders it reduced the number of losing 14-day sessions on the development histories. It tied Smart on the latest fortnight and the fixed, non-overlapping standard-cost tests. Changing the start time, order size or execution delay still produced losses.

Choose **Bots → Try a strategy → XOR → DAI → Super Smart** or select the preset in **Strategy Studio**. It uses one balance and at most one open position. No key, server or external model is involved in choosing the strategy. A saved paper bot starts idle. Simulated trades generate no network revenue.

## What the last 14 days showed

The 336 completed hourly closes run from 1 December at 07:00 UTC through 15 December at 06:00 UTC, or 15:00 Tokyo time at the end. The [last observation](../../tests/fixtures/bot-trading/xorDaiSuper20261215.json) is from SORA v2 block 28,730,835. All 18 overlapping observations for the seven captured assets agreed with the preceding capture.

Every test starts with 10 virtual XOR including 2 XOR reserved for network fees. The replay uses recorded pool reserves at the next hourly close, constant-product price impact, a 0.6% swap fee per leg, 0.5% slippage and a [modeled network fee](../../tests/fixtures/bot-trading/mainnetFees20260914.json) of 0.100020612589707326 XOR per swap. Higher costs mean 1% slippage and 0.125025765737134158 XOR per swap. Actual routing and fees can vary.

| Order and costs | Smart ending XOR | Super Smart ending XOR | Super Smart round trips | Losing sales | Maximum drawdown |
| --------------- | ---------------: | ---------------------: | ----------------------: | -----------: | ---------------: |
| 1 XOR           |        10.561961 |              10.000000 |                       0 |            0 |            0.00% |
| 2 XOR           |        11.572509 |              11.572509 |                       4 |            0 |            3.13% |
| 3 XOR           |        12.515610 |              12.515610 |                       5 |            0 |            4.18% |
| 1 XOR, higher   |        10.000000 |              10.000000 |                       0 |            0 |            0.00% |
| 2 XOR, higher   |        11.029769 |              11.029769 |                       3 |            1 |            3.82% |
| 3 XOR, higher   |        11.884823 |              11.884823 |                       4 |            1 |            4.96% |

All six Super Smart runs ended with zero DAI. The default run paid a modeled **0.800164900717658608 XOR** across eight swaps. This expense is already included in the net change. Its four purchases all came from Recovery range. Starting afresh for only the final seven days yielded just **+0.012264 XOR** in one round trip. A four-trade fortnight does not establish a stable trading rate.

## How the bid works

[Smart](../bots-quant-loop.md#smart) combines Recovery range, Recovery swing, Quiet range and Momentum range. It computes minimum DAI amounts using only completed prices, time remaining, the order and the fees. Both shorter-window rules have to agree to admit a bid rejected by Recovery, and this path is available only with more than five days left. The full-window veto still applies.

Super Smart only raises the minimum DAI required for a particular Smart bid. Rejecting an entry can leave funds available for a later, better trade. It can also miss a winner. No reward for swap count or fee revenue enters the decision.

### A cost test using an empirical order statistic

The notation here describes this implementation. The thresholds are engineering choices, with no claim of optimality.

Let $O$ denote the order in XOR base units, $F$ the sum of the network fees for the two directions, $B$ signed realized session gains, and $C=O+F$. The first purchase has no $B$. A repeat with zero gains has $B=0$. Screen the first purchase if $100F>12O$. Screen a repeat if $4B<O$. The latter threshold corresponds to the possible loss on an executed sale in the last six hours.

Use the existing 9% minimum fee allowance and add one percentage point for uncertainty. The hurdle is

```math
K=\max(F,\lceil9O/100\rceil)+\lceil O/100\rceil .
```

Only the actual modeled costs enter the ledger. At the standard 2 XOR size the hurdle is about 0.220041 XOR. At those fees the first purchase falls below the screening threshold.

Let $p_i$ be completed hourly XOR prices of one DAI, scaled by $10^{36}$. For $w$ closes, define the support count

```math
\mathcal{U}_{24}(K)=\sum_{i=24}^{w-1}
\mathbf{1}\{O p_i\ge (O+K)p_{i-24}\}.
```

Require at least $\lceil(w-24)/10\rceil$ supporting moves. With 168 hourly closes, this means 15 of 144 comparisons. These moves overlap and can reflect a single event. Their count is not a probability of profit. The code freezes the 15th-largest ratio by comparing integer cross products. If it clears the hurdle then every larger ratio does too. This lets the engine use the actual fee quote without reading future prices or rounding a return to a whole basis point.

### Convert scenarios to one minimum output

Write $[x]_p=\lceil x\,10^{36+d-18}/p\rceil$ for the DAI base units needed to cover $x$ XOR base units at mark $p$, where $d$ is the verified DAI precision. Let $H$ be the full lookback high, $D$ and $L$ the high and low of the last 24 closes, $P$ the last close, and $Q$ the ascending close at zero-based index $\lfloor3(w-1)/4\rfloor$.

```math
\begin{aligned}
A &= \begin{cases}
0 & \mathcal{U}_{24}(K)\ge \lceil(w-24)/10\rceil \\
{[C+3K]_H} & \text{otherwise}
\end{cases} \\
R &= \begin{cases}
0 & \text{first buy}\\
\min([C-B]_P,[C+K]_D) & \text{repeat}
\end{cases} \\
J &= \begin{cases}
[C]_Q & 100D < 112L\\
+\infty & \text{otherwise}
\end{cases} \\
M_{\mathrm{super}} &= \max\bigl(M_{\mathrm{smart}},\,\min(J,\max(A,R))\bigr).
\end{aligned}
```

For orders outside the screen, $M_{\mathrm{super}}=M_{\mathrm{smart}}$. A weak recovery history requires a deeper discount to the peak. A repeat must also either cover the session at the close or clear a further hurdle at the daily high. In a narrow range, upper-quartile cost coverage provides an alternative to both extra conditions. The upper quartile is less sensitive to a single anomalous high. Prices are hypothetical marks. None is a promise of future liquidity or sale proceeds.

The [implementation](../../src/features/bot-trading/quote-target.ts) compares the offered DAI after swap costs and slippage with this minimum. All Smart caps, reserve checks and settlement rules still apply. The bot stops buying 12 hours before expiry. During the final six hours an executed sale can lose up to 25% of the order. An unsold lot can lose more. A later rise in XOR relative to DAI can make buying back the original XOR impossible before expiry.

## Comparisons with Smart

The two original panels span 1 March at 01:00 through 20 September at 00:00 and 2 November at 13:00 through 14 December at 12:00, all UTC in 2026. Each daily start resets capital and the settlement deadline. No test crosses the gap. Pre-session observations within each panel can warm the signal. The latest window above is reported separately.

The tables use a 2 XOR order and the historical simulator’s 20% impact ceiling, subject to Smart’s tighter entry limits. Means include idle starts. A win or loss compares terminal value with holding 10 XOR. Outstanding DAI is marked at estimated liquidation proceeds after costs. The open count identifies cases where those proceeds remained unrealized. The same trade can recur across many starts.

| Window                | Preset      | Ahead / behind / idle | Open | Round trips | Losing sales | Mean net XOR per start | Worst net XOR | Largest drawdown |
| --------------------- | ----------- | --------------------: | ---: | ----------: | -----------: | ---------------------: | ------------: | ---------------: |
| 7 days                | Smart       |          218 / 0 / 15 |    0 |         379 |           11 |              +0.429735 |             0 |            9.78% |
| 7 days                | Super Smart |          218 / 0 / 15 |    0 |         381 |           11 |              +0.431011 |             0 |            9.78% |
| 14 days               | Smart       |           217 / 2 / 0 |    0 |         670 |           21 |              +0.913252 |     −0.030020 |            9.91% |
| 14 days               | Super Smart |           219 / 0 / 0 |    0 |         676 |           14 |              +0.922582 |     +0.001964 |            9.78% |
| 7 days, higher costs  | Smart       |         150 / 13 / 70 |    1 |         243 |           19 |              +0.250124 |     −0.849736 |           12.21% |
| 7 days, higher costs  | Super Smart |          142 / 3 / 88 |    0 |         218 |            8 |              +0.262176 |     −0.287187 |            8.79% |
| 14 days, higher costs | Smart       |         191 / 11 / 17 |    2 |         466 |           13 |              +0.600656 |     −1.702960 |           17.19% |
| 14 days, higher costs | Super Smart |          188 / 1 / 30 |    0 |         448 |            6 |              +0.628462 |     −0.171756 |            8.88% |

- **Activity.** Standard-cost 14-day tests added 12 simulated swaps in total, equivalent to an additional 1.200247 XOR in modeled network fees across overlapping starts. The same tests at higher costs made 36 fewer swaps. The strategy has no minimum volume quota.
- **Paired differences.** Super Smart improved 3 of 233 weekly starts, tied 228 and trailed 2. It improved 14 of 219 fortnightly starts, tied 192 and trailed 13. The worst relative fortnight trailed Smart by 1.442091 XOR. A positive ending balance relative to holding does not mean the user earned as much as under Smart.
- **Downside.** Average terminal change among the worst 5% of higher-cost fortnights, rounding the sample count up to 11, improved from −0.358679 to −0.015614 XOR. The corresponding 12 worst weeks improved from −0.274782 to −0.046279 XOR. Several bad starts can describe one adverse move.
- **Other sizes.** At 1 XOR the 219 ordinary fortnights produced 261 round trips versus 324 for Smart and 76 idle periods versus 46. Total change in XOR held fell from +52.543748 to +45.768620 across those resets. At 3 XOR, Super Smart completed 622 versus 606 trips but lost in four sessions versus three. Two sessions for each preset still held DAI. The largest drawdown was 24.18%.

### Sensitivity to starting dates and execution

For fixed, non-overlapping periods, align to the end of each panel and discard the incomplete prefix. The rows below report sums across separate capital resets. A single wallet could not realize those sums just by running continuously.

| Costs    |       Windows | Smart net XOR | Super Smart net XOR | Smart / Super Smart trips |
| -------- | ------------: | ------------: | ------------------: | ------------------------: |
| Standard |      35 weeks |    +15.269210 |          +15.269210 |                   58 / 58 |
| Standard | 17 fortnights |    +16.265991 |          +16.265991 |                   51 / 51 |
| Higher   |      35 weeks |     +8.477305 |           +8.619139 |                   34 / 30 |
| Higher   | 17 fortnights |    +10.933686 |          +10.245462 |                   34 / 32 |

To test calendar sensitivity, let $\delta_{j,t}$ be Super Smart minus Smart terminal value on panel $j$, starting on day $t$. For a window of $h$ days, retain only $t\equiv r_j\pmod h$ within each panel. Take the mean of the retained paired differences over both panels. Enumerate all $h^2$ combinations of start offsets. Each individual schedule avoids overlap. Different schedules reuse data, so these are descriptive ranges.

| Standard cost | Better / tied / worse schedules | Range of mean differences in XOR per start |
| ------------- | ------------------------------: | -----------------------------------------: |
| Weeks         |                    19 / 18 / 12 |                     −0.034771 to +0.029496 |
| Fortnights    |                   126 / 14 / 56 |                     −0.036482 to +0.066130 |

Additional checks show how a zero-loss result breaks down.

| 2 XOR at standard cost                |        Windows | Smart losses | Super Smart losses | Super Smart open lots |
| ------------------------------------- | -------------: | -----------: | -----------------: | --------------------: |
| Start every six hours, next-hour fill |      926 weeks |           16 |                 13 |                     0 |
| Start every six hours, next-hour fill | 870 fortnights |           17 |                  2 |                     0 |
| Start daily, two-hour fill delay      |      233 weeks |           17 |                 16 |                     2 |
| Start daily, two-hour fill delay      | 219 fortnights |           20 |                  9 |                    10 |

**Two concrete counterexamples.** The higher-cost week starting 25 November at 13:00 UTC lost 0.287187 XOR on one round trip. A 3 XOR order in the standard-cost fortnight beginning 30 March at 01:00 UTC ended with 6.899979 XOR and 13.885296 DAI. Its estimated total value was 7.605468 XOR. Both outcomes are regression tests.

### Validation limits

The initial screen was selected on the March–September panel and frozen before the last new hourly observation. It traded too little in a quiet market. Across 219 ordinary fortnights it earned +195.990398 XOR in total versus Smart’s +200.002166, with 664 versus 670 trips. The final revision added the quiet-market alternative after those results were seen. Its total was +202.045414 XOR. A tighter exit was also rejected because it left more positions in DAI under shifted starts. The histories have been used repeatedly, including in earlier strategy selection. **There is no untouched holdout for the final revision.** Only forward paper results on subsequently observed data could give that evidence.

A separate ledger counted qualifying ratios directly. The local SORA v2 SDK check covered 132,526 paper quote decisions and 1,553 fills in fixed schedules and 6,000 further decisions and 76 fills for Super Smart at the new cutoff. It checked the entry and exit decisions, inventories and fee accounting. Some SDK outputs differ from the integer simulator by token base units due to rounding. The tables use simulator values. An additional comparison used ceilings from the preceding period, requiring more history. With those limits, 191 ordinary fortnightly starts yielded 565 completed trips and 13 losing sales for Super Smart versus 559 trips and 20 losing sales for Smart. There were zero and two losing sessions respectively.

## Research behind the tests

This is a targeted review of public papers and preprints available by 15 December 2026, including foundational studies. It cannot cover every recent paper. The cited studies address different markets, objectives and data. None validates the XOR/DAI thresholds or predicts a risk-free return.

| Question                                           | Relevant work and application                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which price can an order obtain?                   | [Automated market making and execution](https://arxiv.org/abs/2307.03499) analyzes how execution costs depend on liquidity. [DEX arbitrage](https://arxiv.org/abs/2507.08302) studies gas, ordering and inventory risk. We used reserve-dependent fills and tested multiple sizes. A historical spot mark cannot substitute for a sell quote.                                                                                                                   |
| Can one rely on a reversal before expiry?          | [Trading with sequential deadlines](https://arxiv.org/abs/1707.03498), [entry and exit with transaction costs and stop losses](https://arxiv.org/abs/1411.5062) and [multiple trading times](https://arxiv.org/abs/1504.04682) motivate separating opening, repeat and exit decisions. We kept the finite deadline and tested stranded lots. We did not assume DAI priced in XOR follows a particular mean-reverting diffusion.                                 |
| Does the path contain useful evidence?             | [Path-dependent execution signals](https://arxiv.org/abs/2606.31387) and [optimal entry and exit with signatures](https://arxiv.org/abs/2309.16008) study richer representations of price paths. We chose a small, auditable statistic that can be frozen locally. It does not fit a signature model.                                                                                                                                                           |
| Does timing change profitability?                  | [Stochastic execution delays](https://arxiv.org/abs/2602.10798) motivates separate fill-lag scenarios. [Predictive extrema and unprofitable policies](https://arxiv.org/abs/2607.19453) illustrates why a promising candle prediction can still fail after costs. We measured actual modeled round trips, including the option to do nothing.                                                                                                                   |
| Whose fees count?                                  | [Optimal fees for liquidity provision](https://arxiv.org/abs/2508.08152) and [dynamic fees for automated market makers](https://arxiv.org/abs/2606.21769) study liquidity-provider objectives. Here the objective is the user's XOR after expenses. We report simulated network fees separately from pool costs and never assume the trader receives them back.                                                                                                 |
| How much confidence does a backtest warrant?       | [The probability of backtest overfitting](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf) and [Hard to Fool](https://arxiv.org/abs/2611.06607) address adaptive research and selection bias. [GT-Score](https://arxiv.org/abs/2602.00080) discusses robust performance evaluation. We retained adverse cases, compared matched restarts and varied starting dates. Repeat tuning prevents interpreting the observed win rate as a future probability. |
| How can an implementation error look like an edge? | [Implementation risk in portfolio backtesting](https://arxiv.org/abs/2603.20319) examines variation across engines. [Structured strategy backtests and live performance](https://arxiv.org/abs/2604.18821) examines the relationship between historical and realized outcomes. We compared an independent ledger with the paper engine and kept the feature paper-only.                                                                                         |

## Reproducing the core checks

Use Node 26 and the repository's pinned Yarn release from the project root. These tests use bundled archives, local fixtures and mocked providers.

```sh
yarn vitest run --config vitest.config.mjs --project unit tests/unit/features/bot-trading/{quote-target,quant-round-trip,engine,research,controller,QuantPractice,QuantStudio,useQuantStudio}.spec.ts
```

The [historical regression suite](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) reconstructs both original panels and the latest extension. It verifies standard daily and fixed totals, the last fortnight, a losing week, an open lot and unchanged early decisions after intervening on future prices. The [quote tests](../../tests/unit/features/bot-trading/quote-target.spec.ts) cover exact equality, fractional base units and missing support. Studio uses fresh directional fees for the selected pair before saving an automatic strategy. When they differ from the provisional rates, review the recalculated numbers before creating the paper bot.
