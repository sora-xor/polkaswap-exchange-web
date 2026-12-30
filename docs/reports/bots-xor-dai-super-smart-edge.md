# Super Smart · Dynamic for XOR/DAI — sizing the first purchase

**15 December 2026 at 11:00 UTC (20:00 Tokyo).** The latest 14-day paper run ended with **11.936643 XOR** from 10 XOR after modeled costs. That is 0.138061 XOR more than the [previous version](bots-xor-dai-super-smart-guard.md). The increase came from risking 15% more on the opening purchase. The six round trips happened at the same times. In 5,210 overlapping historical fortnights, losing sales fell from nine to zero at the 2 XOR base and standard costs. Weekly losses remain.

Choose **Bots → Try a strategy → XOR → DAI → Super Smart · Dynamic**, or use Strategy Studio. A new paper review uses `super-smart-edge`. The link ID stays `super-smart-flex`. Existing `super-smart-shield`, `super-smart-adaptive` and `super-smart-flex` bots keep their reviewed policies. Smart remains the default. Fixed Super Smart is unchanged. These simulations generated no real network fees. Accumulating XOR can still lose value in DAI.

## What changed in the latest fortnight

The [SORA v2 series](../../tests/unit/features/bot-trading/quant-hourly-market.ts) covers 336 hourly closes from 1 December 12:00 through [15 December 11:00 UTC](../../tests/fixtures/bot-trading/xorDaiSuperEdge20261215.json), ending at block 28,733,228. The 23 overlapping hours matched across all seven assets. Each account had 10 XOR including a 2 XOR network fee reserve. Signals use completed observations. The next hour's pool determines whether the frozen order fills. We modeled constant-product price impact, a 0.6% swap fee on the XOR side, 0.5% slippage per output and a [historical network fee](../../tests/fixtures/bot-trading/mainnetFees20260914.json) of 0.100020612589707326 XOR per swap.

| Measure at 2 XOR base, 3 XOR cap |              Previous |               Revised |
| -------------------------------- | --------------------: | --------------------: |
| Net XOR after all costs          | +1.798581551498118661 | +1.936642738867453501 |
| First purchase, XOR              |                     2 |                   2.3 |
| Total purchase principal, XOR    |             15.978003 |             16.283527 |
| Network fees for 12 swaps, XOR   |              1.200247 |              1.200247 |
| Losing sales / unsold positions  |                 0 / 0 |                 0 / 0 |
| Maximum drawdown                 |                 3.45% |                 3.42% |
| Root mean square drawdown        |              1.54409% |              1.56772% |
| Hours below peak                 |                   122 |                   122 |

The [fill ledger](bots-xor-dai-super-smart-edge-fills.csv) attributes +0.140780 XOR to the trade from 1 December 13:00 to 2 December 09:00. Later trades together earned 0.002719 XOR less. The revised inputs were 2.3, 2.611702, 2.640954, 2.898592, 2.914848 and 2.917431 XOR. Across 25 hourly cutoffs ending with this one, gains improved in all 25. Maximum drawdown fell in 24, but the worst rose from 4.10% to 4.51%.

A fresh seven-day session earned +0.012264 XOR in one trip under either version. The 1 and 3 XOR base fortnights were unchanged at +0.615310 and +2.751698. At 0.125025765737134158 XOR per swap and 1% slippage, both 2 XOR versions earned +1.418559 in two trips and both were idle in the latest week.

### How much would another round trip cost?

An [offline dynamic program](../../tests/unit/features/bot-trading/quant-drawdown-bound.spec.ts) uses future reserves to bound what any qualifying all-profitable schedule could have earned. It never supplies a trading signal. With reserves $(X_i,Y_i)$ at purchase and $(X_j,Y_j)$ at sale, principal $z$, combined network fees $F$, swap retention $r=0.994$ and output retention $s=0.995$, the relaxed net payoff is

$$
v_{ij}(z)=\frac{(rs)^2 X_j Y_i z}{X_i Y_j+(rY_j+rsY_i)z}-z-F.
$$

This concave curve bounds the rounded payouts from above. At each hour and sale count the program keeps the largest possible gain so far. It permits any size through 3 XOR, drops signal and impact restrictions and checks only the immediate liquidation drawdown relative to pre-purchase cash. It keeps one open lot, no first-hour fill, no same-hour re-entry and no buys in the last 12 hours. Nine trips exhaust the fee budget.

At 3.42% maximum drawdown the six-trip ceiling was **+1.953983 XOR**. Seven through nine profitable trips could earn at most **+1.722798**. Even allowing the previous 3.45% drawdown raised that bound only to **+1.749157**. These limits depend on the observed hourly path and execution model.

## How the decisions work

[Cartea, Drissi and Monga](https://arxiv.org/abs/2307.03499) study nonlinear execution costs in automated markets. [Leung and Li](https://arxiv.org/abs/1411.5062) analyze separate entry and exit decisions under costs. Here we changed entry and sizing while keeping the exit rules fixed. [Hsieh and Yu](https://arxiv.org/abs/2410.23536) motivate checking uncertain returns alongside costs. [Busseti, Ryu and Boyd](https://arxiv.org/abs/1603.06183) treat growth and drawdown as separate objectives. [Hsieh's drawdown analysis](https://arxiv.org/abs/2609.23272) relies on assumptions about possible returns. We have no such bound on future liquidity. The following thresholds are empirical choices.

- **Opening.** Let $B$ be the base and $M=\lfloor3B/2\rfloor$ the reviewed maximum, in base units. For $M\le3$ XOR and $F\le0.12B$, an opening can use $\lfloor1.15B\rfloor$. The daily high must be below 112% of the low. A 30% drop over 48 hours or a lookback high at least twice the close blocks enlargement. Collapse consecutive equal closes into runs. At least 24 runs must have a median at or above the close. The hourly upper quartile must exceed or equal 115% of the close. Two distinct 24-hour blocks must each have two adjacent closes at or above 120%. The quote must fit both 2.5% impact and 85% of the reviewed impact limit. Rejection consumes the signal.
- **Repeats.** With the same fee and size limits, positive settled net gain $G$ allows $z=B+\min(\lfloor3G/5\rfloor,\lfloor2B/5\rfloor+\lfloor G/16\rfloor,M-B)$. Enlargement also needs $4G\ge z$ and the [existing volatility checks](../bots-quant-loop.md). Otherwise the base applies. Outside this fee and size range the earlier 75% schedule remains.
- **Extra entry.** With over 48 hours left, $M\le3$ XOR, $F\le0.15B$ and no crash or extreme peak, a repeat can qualify when the close is up to 6% above the highest level sustained for two adjacent hours that day. The quoted DAI must cover $z+F$ plus 5% of principal at the close, 10% at both upper quartiles and 30% at the lookback high. Other entry floors and vetoes remain.
- **Near expiry.** When $4G<z$, start the five-day Recovery veto six hours earlier to reserve settlement time. In the final 96 hours, a quiet enlarged repeat with fee and slippage burden $F/z+1-(1-\text{slippage})^2>9\%$ needs break-even at today's sustained price or a 20% margin on two days. In the final 26 hours, a cushion of at least 10% requires a 15% margin on two days. At a 25% cushion reject a peak twice the day's sustained price or higher. Larger repeats also require a 15% quartile margin. See the [exact entry and exit conditions](../../src/features/bot-trading/quote-target.ts).

## Historical comparison

The two panels cover 1 March 01:00 to 20 September 00:00 and 2 November 13:00 to 14 December 12:00 UTC in 2026. Each start resets its own balance and deadline. No interval crosses the gap. The following [sessions](bots-xor-dai-super-smart-edge-sessions.csv) use the same broad 20% impact ceiling as the earlier study. Each cell shows previous → revised at the 2 XOR base with standard costs. A trip is a purchase followed by a sale. A losing sale includes both network fees.

| Schedule                      |           Trips | Losing sales | Losing sessions |      Idle |        Mean net XOR | Mean maximum drawdown |
| ----------------------------- | --------------: | -----------: | --------------: | --------: | ------------------: | --------------------: |
| 5,210 hourly fortnight starts | 16,593 → 16,838 |        9 → 0 |           6 → 0 |     0 → 0 | 1.009975 → 1.029957 |       4.906% → 4.869% |
| 219 daily fortnight starts    |       706 → 716 |        0 → 0 |           0 → 0 |     0 → 0 | 1.023735 → 1.043257 |       4.882% → 4.851% |
| 17 disjoint fortnights        |         56 → 57 |        0 → 0 |           0 → 0 |     0 → 0 | 1.083347 → 1.106617 |       4.642% → 4.628% |
| 5,546 hourly week starts      |   8,954 → 9,021 |      85 → 82 |         55 → 55 | 336 → 336 | 0.450550 → 0.455500 |       4.119% → 4.093% |
| 35 disjoint weeks             |         56 → 57 |        0 → 0 |           0 → 0 |     4 → 4 | 0.455575 → 0.462794 |       3.754% → 3.704% |

- **Losses.** The [nine prior losses](bots-xor-dai-super-smart-edge-losses.csv) came from three purchase hours. The new rules skipped each of these entries. April and September had 25–26 hours left. November had 121–126 hours left. Neither strategy left DAI in the table above. The worst hourly fortnight went from −0.034185 to +0.003125 XOR. Worst drawdown stayed at 9.53%.
- **Frequency.** Matching buys by start and timestamp found [344 added and 99 removed](bots-xor-dai-super-smart-edge-activity.csv) across the hourly fortnights. Of the additions, 267 were the same 14 April 19:00 opportunity. The other 77 were on 6 July, offset by 77 fewer buys on 5 July. The [earlier panel](bots-xor-dai-super-smart-edge-panels.csv) gained 253 trips and the November–December panel lost eight. Overlapping results are highly dependent.
- **Distribution.** Among [paired hourly fortnights](bots-xor-dai-super-smart-edge-pairs.csv), 722 gained more, 3,235 tied and 1,253 gained less. The largest shortfall was 0.291714 XOR. Maximum drawdown fell in 820 and rose in 35. Resampling paired daily starts in circular blocks within each panel (10,000 draws, seed 20261215) gave central 95% ranges for mean improvement of +0.001379 to +0.048453 XOR with 14-day blocks and +0.002786 to +0.047755 with 28-day blocks. Both weekly ranges included zero. See [changed daily starts](bots-xor-dai-super-smart-edge-changes.csv). These intervals omit selection bias. We tested multiple rules on this history and have no independent forward sample.

## Where the improvement breaks down

- **Fees and depth.** On the latest fortnight, [77 fee and slippage combinations](bots-xor-dai-super-smart-edge-costs.csv) produced 55 higher, 22 equal and zero lower net balances at recorded depth. Losing sales fell from 16 to zero and trips fell from 263 to 243. The worst drawdown fell from 5.99% to 4.36%. At [21 depths from 80% to 120%](bots-xor-dai-super-smart-edge-depth.csv), scaling both reserves while retaining the same signals, losing sales fell from 358 to 104. Of 1,617 scenarios, 1,106 gained more, 468 tied and 43 gained less. At 80% depth with standard costs the gain fell from 1.726229 to 1.707784 XOR.
- **Other bases and costs.** At 1 XOR, 78 losing sales and 12 open lots remained across the 5,210 standard fortnights. At 3 XOR there were 113 losing sales and three open lots. Worst drawdown was 16.45%. Higher costs at 2 XOR reduced aggregate trips from 11,173 to 11,155, losing sales from 27 to 25 and mean gain from 0.709223 to 0.708847.
- **Review limits.** The [hourly execution study](bots-xor-dai-super-smart-edge-hourly-execution.csv) uses an earlier interval to determine each policy's own impact cap and the local XYK SDK to price execution. In 4,540 eligible standard fortnights trips rose from 14,227 to 14,356, losing sales fell from one to zero and mean net rose from 0.994503 to 1.009972. One was idle in each version. All 112 [enlarged openings](bots-xor-dai-super-smart-edge-openings.csv) in the revised sample sold at a profit. At higher costs both versions lost on ten sales and mean net fell slightly.
- **Execution.** With a two-hour delay, reviewed losing sales fell from 134 to 87, but both versions left 87 positions open. Negative sessions including marked inventory rose from 88 to 93. Worst drawdown reached 16.79%. At [75% depth](bots-xor-dai-super-smart-edge-execution.csv) the standard daily fortnight mean cash gain fell from 0.698523 to 0.677545 XOR. Cutting only sale depth to 25% left 190 of 191 sessions holding DAI in both versions. Five revised openings above base were stranded. Marked equity assumes a hypothetical liquidation even when the impact limit blocks a sale. Cash excludes unsold inventory. Losses can exceed the settlement allowance.

## Reproduction

Run `yarn vitest run --config vitest.config.mjs --project unit tests/unit/features/bot-trading`. The [replay tests](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) use `capturedMarket('edge')` for the latest cutoff and keep the historical panels separate. Compare `practiceComparison` for `super-smart-flex` with the same candidate and `quotePolicy` set to `super-smart-shield`. Advance hourly, daily or by a full session aligned to each panel's end for disjoint runs. In the execution files `own` uses each policy's review, `old` and `new` share one review across both and `wide` uses 20%. The cost grid includes fixed Super Smart as a separate control.

Checks covered 135,744 practice sessions across all samples and settings. We reconciled all 40 recent sales against principal, output and network fees. A separate offline check matched 22,590 fills across 7,452 replays and tested 719,710 paper decisions across 3,084 sessions, including declined quotes, wrong inputs and restoration with missing principal. These checks establish implementation consistency. Future prices, liquidity and execution remain uncertain.
