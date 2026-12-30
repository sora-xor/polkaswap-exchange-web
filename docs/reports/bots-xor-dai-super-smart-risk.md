# Sizing and drawdown for Super Smart · Dynamic on XOR/DAI

**15 December 2026, 10:00 UTC (19:00 Tokyo).** In the last 336 hourly observations, the new version completed six profitable round trips and ended with **11.796890 XOR** from 10 XOR. The previous Dynamic version completed five and ended with **11.766921 XOR**. The additional **0.029969 XOR** came with 49.8% more purchase volume. Maximum drawdown fell by 0.04 percentage points. Average squared drawdown rose. The extra return is small relative to the change in exposure and the uncertainty across cost assumptions.

This is an experimental paper strategy for SORA v2. To try it, choose **Bots → Try a strategy → XOR → DAI → Super Smart · Dynamic**, or choose the same strategy in Strategy Studio and review the ceiling. The new review saves `super-smart-adaptive`. Existing `super-smart-flex` paper bots keep [the previous rules](bots-xor-dai-super-smart-sizing.md). Smart remains the default. Fixed Super Smart is unchanged. These simulations generated no real fees. XOR gains do not assure gains in DAI or fiat.

## Where the extra XOR came from

The latest replay covers 1 December 11:00 through 15 December 10:00 UTC. Every session starts with 10 XOR, including a 2 XOR network fee reserve. The following comparisons all start at 2 XOR per purchase. The two Dynamic versions have a 3 XOR approval ceiling.

| Strategy          |   Net XOR | Round trips | Losing sales | Largest order | Network fees | Maximum drawdown | RMS drawdown | Hours below peak |
| ----------------- | --------: | ----------: | -----------: | ------------: | -----------: | ---------------: | -----------: | ---------------: |
| Fixed Super Smart | +1.573213 |           5 |            0 |      2.000000 |     1.000206 |            3.13% |       1.371% |              147 |
| Previous Dynamic  | +1.766921 |           5 |            0 |      2.659042 |     1.000206 |            3.50% |       1.413% |              147 |
| Updated Dynamic   | +1.796890 |           6 |            0 |      2.900000 |     1.200247 |            3.46% |       1.553% |              123 |

All three sold all DAI. Fills use the next hourly pool after the decision, 0.6% pool fee on the XOR side, price impact, 0.5% slippage on each output and 0.100020612589707326 XOR per network fee. These are fixed historical assumptions. Each figure below is after both legs.

| Buy → sell, UTC in December | Purchase XOR |   Net XOR | Reason for the difference                         |
| --------------------------- | -----------: | --------: | ------------------------------------------------- |
| 1 at 12:00 → 2 at 09:00     |     2.000000 | +0.878722 | Same initial purchase                             |
| 2 at 21:00 → 3 at 09:00     |     2.615106 | +0.048899 | Smaller increase and earlier exit                 |
| 4 at 17:00 → 5 at 02:00     |     2.649335 | +0.510948 | A new Recovery swing purchase after a pullback    |
| 6 at 15:00 → 8 at 20:00     |     2.900000 | +0.260245 | More settled gains available for sizing           |
| 11 at 15:00 → 11 at 16:00   |     2.900000 | +0.040906 | Same times as the previous order, larger position |
| 12 at 12:00 → 13 at 19:00   |     2.900000 | +0.057170 | Same times as the previous order, larger position |

The second and third sales together earned **0.162026 XOR less** than holding the previous second lot to 5 December. The last three earned **0.191995 XOR more**. The [fill ledger](bots-xor-dai-super-smart-risk-fills.csv) preserves base-unit precision. Gross purchase volume rose from 10.659042 to 15.964441 XOR as the same capital was reused. Time holding DAI fell from 159 to 127 hours. Summing principal times hours held gives 352.93 → 343.73 XOR-hours. This measure omits price moves and exit liquidity.

Two hindsight checks isolate the effect of size. At the six new fill times, recalculating all swaps at a constant 2 XOR yields +1.427923 XOR. Scaling the six amounts proportionally down to the previous total purchase volume, assigning any rounding remainder to the last lot, yields +1.006021 XOR with two losing sales. These calculations fix future times and ignore whether the changed amounts would qualify. They show how much the result depends on sizing.

At 1 and 3 XOR the new and previous versions tied at +0.615310 and +2.751698 respectively. The higher-cost test uses 0.125025765737134158 XOR per leg and 1% slippage. There the 2 XOR versions both gained +1.418559 in two trips. A separate fresh seven-day run gained only +0.012264 in one trip at standard costs and stayed idle at higher costs. At 3 XOR with higher costs, a new opening check skipped a late purchase that previously lost 0.458785 XOR in that week.

## The decision rule

Only prior completed prices, available time and reviewed costs can affect the proposed order. The signal fixes one input. A later quote must satisfy the actual fees, minimum output, time left, remaining capital, inventory and price impact limits. A rejection consumes the signal. The model holds at most one DAI lot and cannot authorize a live swap.

Let $B$ be the starting principal, $M=\lfloor3B/2\rfloor$ the approved maximum, $G$ the XOR already earned above initial capital after closed trades and $F$ the sum of the two directional network fees, all in base units. The first order is $B$. On repeats with $G>0$, compute

$$
z=\begin{cases}
\min(B+\lfloor 7G/10\rfloor,\lfloor145B/100\rfloor)
& M\leq 3\cdot10^{18},\quad 100F\leq12B,\\
\min(B+\lfloor3G/4\rfloor,M)&\text{otherwise.}
\end{cases}
$$

- Require $4G\ge z$ to expand. Otherwise use $B$. This covers the permitted final settlement loss on an enlarged order from already realized gains when the sale clears. Unsold DAI can lose more. Increasing the order cannot improve eligibility through a smaller fee fraction because the fee comparison uses $B$.
- Write $p$ for the last XOR per DAI close, $H$ for the highest close over the configured lookback, and $S_k$ for the maximum of adjacent-pair minima over the last $k$ closes. A 48-hour decline of 30% or more or $H\ge2p$ blocks expansion. Under the first schedule, a day spanning at least 12% of its low requires $S_{24}\ge1.15p$ or $G\ge0.45z$. The second schedule retains the previous price and cushion checks.
- In the first schedule, an enlarged purchase with minimum output $q$ must satisfy $qp\ge0.98z$ and $qH\ge1.20z+F$, after consistent token scaling. With more than 48 hours left, fees at most 8% of $z$ and a quiet day, a fall of at least 6% from the higher of the 24- and 48-hour comparisons can also admit a Recovery swing bid at $qH\ge1.20(z+F)$. Existing Recovery vetoes apply. These prices screen the order and cannot guarantee the future proceeds.
- Every new-policy bid after a 30% decline in 48 hours needs $qS_{12}\ge1.20(z+F)$. A first purchase above 2.5 XOR with at most 72 hours left and fees above 8% of principal needs $qS_{24}\ge1.15(z+F)$. Here $z$ means the actual proposed order, including a base order. Required outputs round upward. Bids use at most 85% of the approved impact limit. A fee change that crosses the sizing boundary invalidates an enlarged bid.
- A qualifying enlarged lot aged 12 through 24 hours can take 1.5% net in the first schedule, compared with 2% otherwise. At 48 hours the faster schedule allows a 5% target if prior gains cover 40% of principal. In the final 96 hours it allows break-even with 50% coverage. Lower targets and existing settlement rules take priority. No purchases in the last 12 hours. In the final six hours the strategy may realize a loss of up to 25% of principal. There is no guaranteed drawdown cap.

## Drawdown and losing sessions

Let $V_t$ be XOR cash plus the whole DAI lot's hypothetical net sale value at hour $t$, $P_t$ the running peak including the initial 10 XOR and $d_t=1-V_t/P_t$. A session's maximum drawdown is $D=\max_t d_t$. The root mean square (RMS) uses all hours, including hours at the peak. To estimate conditional expected drawdown, sort session maxima from largest to smallest. For $N=20k+r$, the mean of the worst 5% is

$$
\frac{20\sum_{i=1}^k D_{(i)} + rD_{(k+1)}}{N}.
$$

This weights the fractional boundary observation. Maximum drawdowns round upward to 0.01 percentage point. RMS calculations truncate each drawdown fraction to millionths before squaring. Use actual cash separately whenever DAI remains unsold. The mark can exceed what a bot can realize under its impact limit.

The two historical panels span 1 March 01:00 to 20 September 00:00 UTC (4,872 closes) and 2 November 13:00 to 14 December 12:00 UTC (1,008 closes). No window crosses the gap. Earlier closes can warm up a signal. Every start resets capital, fees and inventory. Hourly and daily schedules step forward from each panel's first close. Separate blocks work backwards from each panel's end. The following [practice comparisons](bots-xor-dai-super-smart-risk-sessions.csv) use 2 XOR and standard costs, at the broad 20% impact ceiling. Arrows compare previous to updated Dynamic.

| Starts                  |        Mean net XOR |     Round trips | Losing sales | Losing sessions |      Idle | Worst drawdown | Mean worst 5% drawdown |
| ----------------------- | ------------------: | --------------: | -----------: | --------------: | --------: | -------------: | ---------------------: |
| 5,210 hourly fortnights | 0.981263 → 1.000376 | 16,421 → 16,567 |     139 → 78 |         10 → 10 |     0 → 0 |  9.79% → 9.53% |          8.48% → 7.98% |
| 5,546 hourly weeks      | 0.431333 → 0.441324 |   8,770 → 8,844 |    185 → 144 |         86 → 74 | 338 → 338 |  9.79% → 9.53% |          8.14% → 7.45% |
| 219 daily fortnights    | 0.996466 → 1.013466 |       695 → 703 |        2 → 1 |           0 → 0 |     0 → 0 |  9.78% → 8.84% |          8.28% → 7.88% |
| 233 daily weeks         | 0.444602 → 0.452613 |       372 → 374 |        2 → 1 |           0 → 0 |   15 → 15 |  9.78% → 8.00% |          7.92% → 7.23% |
| 17 separate fortnights  | 1.034487 → 1.065804 |         56 → 57 |        1 → 1 |           0 → 0 |     0 → 0 |  7.95% → 6.86% |          7.95% → 6.86% |
| 35 separate weeks       | 0.451848 → 0.455186 |         55 → 56 |        0 → 0 |           0 → 0 |     4 → 4 |  7.95% → 6.64% |          7.95% → 6.64% |

In these rows all sessions finished in XOR. The worst weekly result was −0.405273 XOR and the worst fortnight was −0.385740, unchanged. The one loss in the separate fortnights grew from 0.4150 to 0.4220 XOR. Losing sales can occur within an overall profitable session. These overlapping sessions reuse the same movements. Their sums would overstate the number of independent opportunities.

**How stable is the improvement?** Across the [paired starts](bots-xor-dai-super-smart-risk-pairs.csv), 64 daily fortnights improved, 128 tied and 27 worsened. The largest disadvantage was 0.500205 XOR. Drawdown improved in 41 and worsened in 20. For 25 consecutive hourly cutoffs through 09:00 UTC the updated 14-day gain was higher in every case, but maximum drawdown increased in nine. The [changed daily sessions](bots-xor-dai-super-smart-risk-changes.csv) include both gains and regressions.

We resampled the paired daily differences separately within each panel using circular blocks, preserving both lengths. With 10,000 draws and seed 20261215, the mean fortnight improvement of +0.017000 XOR had a central 95% resampled range of **−0.013557 to +0.047903** for 14-day blocks and −0.006973 to +0.041430 for 28-day blocks. Both include zero. The rules were developed with repeated access to these histories. This calculation allows local dependence but cannot undo model selection. An additional completed hour leaves 335 of 336 observations unchanged. Confidence needs future paper results across more regimes.

## Execution and cost sensitivity

The [independent execution checks](bots-xor-dai-super-smart-risk-execution.csv) use the local SORA v2 XYK SDK minimum and model review before each start. The review needs an earlier window of the same length ending at the opening observation. It takes the maximum impact from that study and opening quotes for both legs. Buys use 85% of that limit and sells can use the full limit. The following use each version's own review, 2 XOR, hourly decisions and one hour to execute unless specified.

| Daily starts                       |    Mean cash gain XOR | Completed trips | Losing sales | Unsold |  Worst drawdown |
| ---------------------------------- | --------------------: | --------------: | -----------: | -----: | --------------: |
| 191 fortnights                     |   1.001216 → 1.006852 |       605 → 608 |        2 → 1 |  0 → 0 |   9.78% → 8.84% |
| 219 weeks                          |   0.449814 → 0.454089 |       354 → 355 |        2 → 1 |  0 → 0 |   9.78% → 8.00% |
| 191 fortnights, higher costs       |   0.679885 → 0.672680 |       397 → 390 |        0 → 0 |  0 → 0 |  12.40% → 8.88% |
| 191 fortnights, two-hour execution |   0.865965 → 0.962936 |       580 → 592 |        4 → 3 | 10 → 5 | 16.79% → 16.79% |
| 219 weeks, half reserve depth      | −0.019446 → −0.022322 |         33 → 32 |      14 → 14 |  2 → 2 |   7.75% → 7.75% |

- **Limits.** Both versions also ran under the previous ceiling (`old`), the updated ceiling (`new`) or 20% (`wide`). The two common reviewed ceilings give the same standard fortnight totals as separate reviews (`own`). One enlarged sale lost XOR. The standard reviewed fortnight's 99th percentile drawdown increased from 8.62% to 8.84% even though the maximum declined.
- **Costs.** The [77 fee and slippage combinations](bots-xor-dai-super-smart-risk-costs.csv) rerun the 10:00 UTC fortnight at 2 XOR. The updated result improved in 30, tied in 22 and worsened in 25. This grid includes both sides of the exact fee boundary and gives no probability weights. With the standard network fee but 1.5% slippage per leg, the gain fell from 1.564195 to 1.005049. Different costs can change the trades, so performance need not vary smoothly.
- **Depth.** Stress tests scaled executable reserves after review, leaving the historical signals unchanged. At half depth the new weekly mean including marked DAI was −0.008319 XOR. Cutting only sale depth to 25% (`exit25`) left DAI in 190 of 191 fortnights, with 142 negative marked results and 18.49% worst drawdown. No theoretical exit should count as spendable XOR.
- **Size.** At 3 XOR and higher costs, the updated version had fewer losing reviewed weeks (21 → 13) but more idle weeks (19 → 32). Maximum drawdown was still 17.89%. Increasing the starting order can increase risk considerably.

## Research behind the checks

- [Hsieh on robust drawdown control (2026)](https://arxiv.org/abs/2609.23272) identifies conditions under which admissible actions can preserve a drawdown bound over supported returns. A jump or unavailable exit here can violate the assumptions. The quarter-order condition therefore bounds the loss accepted at settlement only. [Hsieh on restarting after drawdown](https://arxiv.org/abs/2303.02613) motivated tracking idle periods alongside losses.
- [Goldberg and Mahmoud on conditional expected drawdown](https://arxiv.org/abs/1404.7493) motivated measuring the worst 5% of path maxima. [Lamptey and colleagues on portfolio tail risk (2026)](https://arxiv.org/abs/2607.03082) provide an additional application of tail measures. We calculated the comparisons on XOR/DAI data.
- [Cartea, Drissi and Monga on automated market making](https://arxiv.org/abs/2307.03499) analyze the trade-off between execution costs and price risk. Each size here goes through the nonlinear pool equation. [Leung and Li on double stopping with transaction costs](https://arxiv.org/abs/1411.5062) motivated separating purchase and sale conditions and evaluating them together. We did not assume a fitted mean-reverting process. The specific thresholds are experimental design choices.

## Verification and reproduction

The latest [hourly fixture](../../tests/fixtures/bot-trading/xorDaiSuperRisk20261215.json) extends the [09:00 UTC fixture](../../tests/fixtures/bot-trading/xorDaiSuperSize20261215.json). The first Pi response lacked closing evidence and was discarded. At 10:01:21 UTC all seven pools matched on 22 overlapping closes and the new hour was verified at block 28,732,782. The rule was frozen before this update. The 10:00 cutoff moved the first eligible purchase one hour later at the same reserves. Totals for both policies were unchanged at both execution lags, all three starting sizes, both cost levels and both session lengths.

- Run `yarn vitest run --config vitest.config.mjs --project unit tests/unit/features/bot-trading/quant-round-trip.spec.ts tests/unit/features/bot-trading/quote-target.spec.ts tests/unit/features/bot-trading/engine.spec.ts` offline with dependencies installed. The [regression tests](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) include exact principal, timestamps, fee totals, sale outcomes and drawdown. The [decision functions](../../src/features/bot-trading/quote-target.ts) use scaled integers.
- For the practice comparison use `practiceComparison` with `super-smart-flex` and the costs above. Replay the identical candidate with its quote policy set to `super-smart-flex` for the previous version. Use `super-smart` for the fixed order. In the CSV files `latest` is the original 09:00 cutoff, `shift` covers the 25 adjacent cutoffs up to that hour, and `next` is the additional 10:00 check. Hourly aggregate rows omit RMS and time underwater. All 60 previous-policy groups matched the corresponding [earlier results](bots-xor-dai-super-smart-sizing-sessions.csv) on shared metrics.
- Independently replaying the reviewed offers through the paper engine checked 719,710 decisions across 3,084 simulations. There were 9,202 accepted swaps, including 513 larger buys, and 710,508 rejections. All 4,605 purchases survived a save and reload. Removing the principal invalidated all 4,605 positions. Signals and simulated offers were supplied directly, so this check does not exercise network scheduling. SDK rounding gave +1.796889882423763021 XOR in the latest session, ten base units above the conservative practice calculation.
