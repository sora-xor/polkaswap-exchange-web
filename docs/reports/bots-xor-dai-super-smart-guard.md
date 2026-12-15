# Super Smart · Dynamic for XOR/DAI — fewer losing sales near expiry

**15 December 2026, 10:00 UTC (19:00 Tokyo).** The latest 14-day simulation turned 10 XOR into **11.798582 XOR** after fees, up just **0.001692 XOR** from the [previous Dynamic policy](bots-xor-dai-super-smart-risk.md). It used the same six profitable round trips. The larger change was in the historical replay. Losing sales fell from **78 to 9** while completed trips rose from **16,567 to 16,593**. Overlapping starts can count the same market event many times.

Choose **Bots → Try a strategy → XOR → DAI → Super Smart · Dynamic** or use Strategy Studio. A fresh paper review saves `super-smart-shield`. Existing `super-smart-adaptive` and `super-smart-flex` bots retain their original rules. Smart remains the default and fixed Super Smart is unchanged. These are SORA v2 paper simulations. They generated no actual fees, and a gain measured in XOR can coincide with a loss in DAI.

## What changed in the last 14 days

The [336 hourly observations](../../tests/unit/features/bot-trading/quant-hourly-market.ts) run from 1 December 11:00 to [15 December 10:00 UTC](../../tests/fixtures/bot-trading/xorDaiSuperRisk20261215.json). Both policies start with 10 XOR including 2 XOR reserved for network fees. The first order is 2 XOR and the maximum is 3 XOR. Each signal uses completed observations, fixes one input and gets one chance to execute at the next hour. Simulated XYK fills include price impact, a 0.6% pool fee on the XOR side, 0.5% slippage on each output and a [network fee](../../tests/fixtures/bot-trading/mainnetFees20260914.json) of 0.100020612589707326 XOR per swap. These are historical cost assumptions.

| Measure                        |                             Previous |                                                 New |
| ------------------------------ | -----------------------------------: | --------------------------------------------------: |
| Net XOR                        |                +1.796889882423763011 |                               +1.798581551498118661 |
| Purchases in order, XOR        | 2, 2.615106, 2.649335, 2.9, 2.9, 2.9 | 2, 2.612056, 2.660824, 2.890050, 2.906252, 2.908820 |
| Total principal reused, XOR    |                            15.964441 |                                           15.978003 |
| Network fees for 12 swaps, XOR |                             1.200247 |                                            1.200247 |
| Maximum drawdown               |                                3.46% |                                               3.45% |
| Root mean square drawdown      |                            1.553369% |                                           1.553467% |
| Hours below peak               |                                  123 |                                                 123 |

The [fill ledger](bots-xor-dai-super-smart-guard-fills.csv) shows identical entry and exit times. The difference comes entirely from sizing. Both closed all positions. Starting at 1 or 3 XOR gave identical results across versions, +0.615310 and +2.751698 respectively. A fresh seven-day run earned only +0.012264 in one trip for both versions at 2 XOR. Shifting the fortnight cutoff by one hour at a time across the last 25 possible endpoints improved net XOR in 24, but average maximum drawdown rose from 3.5016% to 3.5112%.

### Would a seventh profitable trade help?

An [offline dynamic program](../../tests/unit/features/bot-trading/quant-drawdown-bound.spec.ts) gives an optimistic upper bound. It sees future reserves, ignores signals and impact limits, allows arbitrary repeat sizes through 3 XOR and considers only profitable sales. It keeps the fixed 2 XOR opening, one lot at a time, no fill in the first hour, no same-hour re-entry and no purchase in the last 12 hours. Nine trips exhaust the usable fee budget.

For reserves $(X_i,Y_i)$ at purchase and $(X_j,Y_j)$ at sale, let $r=0.994$, $s=0.995$ and $F$ be both network fees. Dropping intermediate rounding gives a concave upper bound on the profit of a repeat order $z$,

$$
v_{ij}(z)=\frac{(rs)^2 X_j Y_i z}{X_iY_j + (rY_j+rsY_i)z} - z - F.
$$

For each hour and sale count, retain the largest reachable cash bound. Limit $z$ by the immediate resale loss relative to pre-purchase cash, ignoring later troughs and any higher historical peak. Bound the maximum of the curve by its right endpoint when still increasing, otherwise by the tangent there. This deliberately relaxes the trading constraints.

- Even without a drawdown constraint, seven profitable trips could earn at most **1.662517 XOR** on these observations. Eight or nine could do no better.
- For six trips at a drawdown cap of 3.44%, the bound is **1.796053 XOR**, below the previous gain. At 3.45% it is **1.800389 XOR**, within 0.001808 XOR of the new result.

This diagnostic only applies to these reserves and assumptions. The bot has no access to the bound or future prices.

## Why fewer sales lost XOR

All 78 historical losses came from repeat purchases sold in the final six hours. None had a break-even sale available between purchase and sale. Looking forward to expiry, 41 would later have received at least one break-even quote. That hindsight check motivated delaying some loss-taking and rejecting weak late entries. The [loss ledger](bots-xor-dai-super-smart-guard-losses.csv) shows ten distinct losing purchase hours before the change and three after. The nine remaining cases are two on 12 April, one on 9 September and six on 13 November. All used the starting size. Previously 24 losses involved enlarged orders.

### Sizing and price checks

The [quote policy](../../src/features/bot-trading/quote-target.ts) uses integer base units. Let $B$ be starting principal, $M=\lfloor3B/2\rfloor$ the ceiling and $G$ positive net XOR from closed trades. For $M$ at most 3 XOR and reviewed fees $F\le0.12B$, use

$$
u(G)=\begin{cases}
\lfloor 2G/3\rfloor & 5G\le2B,\\
G-\lceil 2B/15\rceil & 5G>2B,
\end{cases}
\qquad z=B+\min\left(u(G),\lfloor2B/5\rfloor+\lfloor G/16\rfloor,M-B\right).
$$

The increase first retains one third of gains, then preserves a fixed cushion, then grows slowly as profits rise. Outside that size and fee range the existing 75% schedule applies. Expansion requires $4G\ge z$ and the existing volatility checks. The fee reserve and unsold DAI never finance an increase. A buy can use at most 85% of the reviewed impact limit.

- With $M$ at most 3 XOR and $F\le0.15B$, two new ways to qualify for a Recovery bid require no 48-hour crash and a lookback high below twice the close. A quiet base order with over 72 hours left and $F\le0.12B$ needs estimated coverage of 110% of full cost on adjacent closes in each of two separate days and 140% at the lookback high. A repeat with the close no higher than the sustained daily price needs full cost plus 4% of principal at the close and plus 10% at both the sustained price and upper quartile.
- Every repeat in the final 24 hours needs cost plus 12% of principal at the upper quartile. From 24 to 72 hours, a 25% buffer signal must at least cover cost there. During the final 72 hours, an enlarged repeat with gains below 45% of principal also needs 1.5% net at the close or 30% at the high. These prices only screen quotes. Other minimums and vetoes still apply.
- Within the 3 XOR and 15% fee limits, a repeat held at least 24 hours with gains under a quarter of its principal can take 3% net. Earlier break-even rules still apply. During the last six hours, a lot under 36 hours old must break even until two hours remain. Otherwise the existing settlement allowance can accept a loss of up to 25% of principal. An unavailable exit can cause a larger loss.

## Replay coverage and risk

The broad comparison uses the same 20% impact ceiling as the previous study. The two separate panels cover 1 March 01:00 through 20 September 00:00 UTC and 2 November 13:00 through 14 December 12:00 UTC in 2026. Each start resets the account and deadline. No window bridges the gap. A loss on one sale can occur in a profitable session. An idle session has no purchase. All rows below ended with zero unsold DAI.

| Starts at 2 XOR                         | Mean net XOR per session |           Trips | Losing sales | Losing sessions |      Idle | Worst drawdown |
| --------------------------------------- | -----------------------: | --------------: | -----------: | --------------: | --------: | -------------: |
| 5,210 hourly fortnights                 |      1.000376 → 1.009975 | 16,567 → 16,593 |       78 → 9 |          10 → 6 |     0 → 0 |  9.53% → 9.53% |
| 5,546 hourly weeks                      |      0.441324 → 0.450550 |   8,844 → 8,954 |     144 → 85 |         74 → 55 | 338 → 336 |  9.53% → 9.53% |
| 219 daily fortnights                    |      1.013466 → 1.023735 |       703 → 706 |        1 → 0 |           0 → 0 |     0 → 0 |  8.84% → 8.84% |
| 233 daily weeks                         |      0.452613 → 0.460143 |       374 → 383 |        1 → 1 |           0 → 0 |   15 → 15 |  8.00% → 8.00% |
| 17 disjoint fortnights                  |      1.065804 → 1.083347 |         57 → 56 |        1 → 0 |           0 → 0 |     0 → 0 |  6.86% → 6.86% |
| 35 disjoint weeks                       |      0.455186 → 0.455575 |         56 → 56 |        0 → 0 |           0 → 0 |     4 → 4 |  6.64% → 6.64% |
| 5,210 hourly fortnights at higher costs |      0.682360 → 0.709223 | 10,804 → 11,173 |      55 → 27 |         20 → 10 | 700 → 700 |  8.88% → 8.88% |

At standard costs, the worst fortnight improved from −0.385740 to −0.034185 XOR. Mean time in DAI fell from 82.23 to 81.17 hours. Mean maximum drawdown edged up from 4.905332% to 4.905720%. The mean of the worst 5% stayed at 7.982860%. Of the 5,210 starts, 1,140 earned more, 3,119 tied and 951 earned less. The largest shortfall was 0.278474 XOR. The [paired results](bots-xor-dai-super-smart-guard-pairs.csv), [individual changes](bots-xor-dai-super-smart-guard-changes.csv) and [session totals](bots-xor-dai-super-smart-guard-sessions.csv) also cover 1 and 3 XOR.

A paired circular block bootstrap of daily starts resampled each panel separately to its original length, with 10,000 draws and seed 20261215. Central 95% ranges for the mean fortnight improvement were +0.001464 to +0.021327 XOR with 14-day blocks and +0.001386 to +0.021782 with 28-day blocks. These describe variation within reused history. Many rules were tried on these observations. The ranges omit selection bias and the small disjoint sample gives limited evidence about future trades. See [Bailey and colleagues on backtest overfitting](https://www.davidhbailey.com/dhbpapers/overfit-tools-at.pdf).

## Where the result breaks down

- **Costs.** The [77 combinations](bots-xor-dai-super-smart-guard-costs.csv) span seven fees through 0.125025765737134158 XOR and eleven slippage rates from 0.5% through 1.5%. Compared with the previous version the latest fortnight gained more in 4, tied in 22 and gained less in 51. The largest disadvantage was 0.046455 XOR at the standard fee and 0.7% slippage. These cases include both sides of the exact fee boundary and have no probability weights. At the highest fee with 1% slippage, both versions earned +1.418559 in two trips. Both were idle in the fresh week.
- **Reviewed impact limits.** The [hourly execution check](bots-xor-dai-super-smart-guard-hourly-execution.csv) required an earlier full interval to estimate each bot's reviewed impact limit. In the 4,540 eligible standard fortnights, trips increased from 14,199 to 14,227, losing sales fell from 60 to 1 and negative sessions fell from two to zero. One was idle and none held DAI at expiry in either version. Mean net XOR rose from 0.985052 to 0.994503. These starts are a subset of the broad replay.
- **Delay.** With quotes delayed two hours, reviewed losing fortnight sales **rose from 123 to 134**, while sessions ending with DAI fell from 103 to 87. Worst drawdown reached 16.79%. Among 5,212 weekly starts, unsold lots rose from 36 to 42 and mean spendable XOR gain fell from 0.393311 to 0.387364. The change cleared 11 previous holds but added 17, all from two April purchases. Removing the extra repeat bid prevented those 17. Removing the extra settlement wait prevented none.
- **Depth.** The [liquidity and execution checks](bots-xor-dai-super-smart-guard-execution.csv) scale reserves after review. At 75% depth and higher costs, the maximum drawdown across daily fortnight starts rose from 9.19% to 14.14%. At half depth, both versions lost 0.022322 XOR of spendable cash per week on average at standard costs. Cutting only sale depth to 25% left inventory in 190 of 191 fortnights. Marked value includes a hypothetical liquidation that might exceed the impact limit. Cash excludes it.

## Research and verification

[Cartea, Drissi and Monga](https://arxiv.org/abs/2307.03499) motivate modeling variable order sizes through the nonlinear pool equation. [Busseti, Ryu and Boyd](https://arxiv.org/abs/1603.06183) distinguish growth from drawdown risk. [Hsieh and Yu](https://arxiv.org/abs/2410.23536) motivate testing cost uncertainty and [Hsieh's drawdown analysis](https://arxiv.org/abs/2609.23272) highlights the importance of assumptions on possible returns. The sizing rule and thresholds here are experimental. They provide no guaranteed loss limit or probability of profit.

Run `yarn vitest run --config vitest.config.mjs --project unit tests/unit/features/bot-trading` with installed dependencies. The [replay tests](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) and hindsight test use `capturedMarket('risk')`. For comparison, use `practiceComparison` with `super-smart-flex` and replay the same candidate with `quotePolicy` set to `super-smart-adaptive`. In the CSVs `adaptive` is the previous version and `shield` is the new one. The `old` and `new` review modes hold the corresponding ceiling fixed for both versions, `own` uses each version's ceiling and `wide` uses 20%. Hourly and daily starts run forward from each panel start. Disjoint sessions run backward from each end.

The local SORA v2 SDK audit passed 719,710 simulated offers in 3,084 sessions through paper proposal generation, quote checks and admission. It accepted 9,256 swaps including 502 enlarged buys. All 4,632 purchases survived save and reload. Removing the principal invalidated every position. A separate comparison matched 22,508 fills in 7,452 sessions to the practice projection. SDK rounding added nine XOR base units to the latest new result. These checks supply historical signals and quotes directly and do not exercise live scheduling.
