# Smart for XOR/DAI with depth and delay checks

**Local backtest through 05:00 UTC on 16 December 2026.** Starting with 10 XOR, Smart finished a fresh week at **10.115989 XOR** after six swaps. A separate 14-day session finished at **12.155510 XOR** after 14 swaps. All three weekly round trips and all seven fortnightly round trips closed profitably at the modeled one-hour delay. The weekly count is unchanged. The weekly drawdown increased. A liquidity shock still left unsold DAI in some cases.

The [Bots page](../../src/features/bot-trading/components/SmartLaunch.vue) and Studio offer one Smart choice alongside eleven manual strategies. New local reviews use `smart-v9`. Existing live and paper approvals, including [v8](bots-smart-v8-2026-12-16.md), retain their reviewed policies and limits. No deployment, wallet authorization or trade took place.

## Recent performance and timing

The [newest hour study](bots-smart-v9-forward.csv) applies the same reserves, hourly signals, 4% ordinary impact limit, 5% sale ceiling and 0.5% adverse slippage per swap to both strategies. A swap is one purchase or sale. The results below use the full observed pool depth and have no remaining DAI. Net XOR is the change in spendable balance after all modeled fees. Maximum drawdown uses executable equity, including limited or blocked liquidation.

| Session ending 05:00 UTC   | Swaps v8 → v9 |       Net XOR v8 → v9 | Maximum drawdown v8 → v9 |
| -------------------------- | ------------: | --------------------: | -----------------------: |
| 7 days, 15 or 60 minutes   |         6 → 6 | −0.110477 → +0.115989 |            3.24% → 3.42% |
| 7 days, 30 minutes         |         4 → 4 | +0.021747 → +0.031337 |            3.24% → 3.42% |
| 7 days, 45 minutes         |         2 → 2 | +0.007152 → +0.007152 |            3.05% → 3.05% |
| 7 days, 120 minutes        |         4 → 6 | −0.125072 → +0.115989 |            3.21% → 3.42% |
| 14 days, 15 minutes        |        4 → 14 | +0.959451 → +2.155510 |            3.11% → 3.56% |
| 14 days, 30 minutes        |        8 → 12 | +0.672294 → +1.991110 |            5.57% → 3.56% |
| 14 days, 45 minutes        |       10 → 10 | +1.913836 → +2.160859 |            3.54% → 3.65% |
| 14 days, 60 or 120 minutes |        8 → 14 | +1.744604 → +2.155510 |            4.06% → 3.56% |

The three one-hour weekly cycles earned 0.019073, 0.012264 and 0.084652 XOR. The week paid 0.600124 XOR in network fees and 0.080766 XOR in pool fees. The fortnight paid 1.400289 and 0.261338 XOR respectively. Over the **last seven days of the running fortnight**, activity rose from two swaps to six and net equity gain rose from 0.038692 to 0.268274 XOR. This session carried prior profits forward and started its last week with 11.887236 XOR under v9.

**Same cutoff as the preceding report.** At 04:00 UTC and a one-hour delay, the [matched comparison](bots-smart-v9-timing.csv) shows +0.106400 → +0.115989 XOR from six swaps in the fresh week. The fortnight earned +2.054007 → +2.155510 XOR from 14 swaps, both at 3.56% drawdown. Rolling the endpoint one hour later moved v8 past a settlement boundary. The 05:00 comparison therefore overstates the improvement relative to the earlier baseline.

Across 16 hourly endpoints through 04:00 UTC with five fill delays, v9 traded more in 14 of 80 weekly comparisons and less in four. Net XOR rose in 56 and fell in four, and drawdown rose in 56 and fell in four. In 80 fortnight comparisons the swap count and drawdown stayed the same. Net XOR rose in 33 and was unchanged in 47. These samples overlap. Both endpoints informed development, including the change to the late exit. The extra hour is not an independent validation sample.

## Why six weekly swaps remain

The [opportunity tests](../../tests/unit/features/bot-trading/smart-weekly-bound.spec.ts) use hindsight on 668 quarter-hour observations after the first signal. They allow any profitable principal up to 3 XOR and relax signals and intermediate rounding. For a principal z, composed constant-product proceeds before network fees are bounded above by `a z / (d + b z)`. Profit after total network fees F requires `b z² − (a − d − b F) z + d F < 0`. The tests check the discriminant, positive region and size cap with integer arithmetic. Taking the earliest possible exit leaves the most remaining time for another independent cycle.

At delays of 15, 30, 45, 60 and 120 minutes, the modeled maximum numbers of profitable sequential whole-lot round trips were 3, 2, 1, 3 and 3. Smart reached those counts in the fresh week. Even allowing a mix of sampled quarter-hour fills, a fourth required an equal fee of at most **0.028916350319753508 XOR per swap** at 0.5% slippage, versus **0.100020612589707326 XOR** observed. This is a necessary condition. Prices between observations, overlapping lots and other routes fall outside this calculation. Additional checks of hourly split sales and pooled purchases found no extra pair of independently profitable portions after depletion. The live strategy never uses the hindsight search.

## Changes to sizing and execution

The [integer pricing rules](../../src/features/bot-trading/quote-target.ts) keep the fee reserve of 2 XOR inside the 10 XOR allocation. With a 2 XOR base and a maximum purchase of 3 XOR, the first purchase can shrink or grow. Each quote still has to meet the impact, fee, loss and expiry checks. Estimated fees remain separate from the proportional curve adjustment.

- **Smaller ordinary entry.** On the faster schedule the usual cap is 8/9 of base, rounded down to 1.777777777777777777 XOR. Earlier risk reductions remain binding. A qualifying dip with a nonnegative daily trend, falling distinct prices and a downside tail of at least 10% can retain 77/80 of base. Only that size can use the six-to-twelve-hour dip recovery rule. A spike followed by weak sustained prices can veto a bid even when the historical high looks favorable.
- **Larger recovery entry.** A short recovery can use 7/6 of base, rounded down to 2.333333333333333333 XOR. The hourly and distinct-run upper quartiles must agree within 1%. When the delay estimate exceeds 1%, a moderate delay can still qualify if it costs at most half the estimated proportional round-trip cost. This choice happens before liquidity reductions. A separate plateau can support 115% of base when the sustained prices, trend and two quartiles pass the cost tests.
- **Depth calculation.** If the maximum M has estimated impact i in basis points, estimate impact at principal P as `j = ceil(10000 P i / (M (10000 − i) + P i))`. For the 7/6 entry a half sale at quarter depth must fit with an extra 25% increase in impact odds. On the additional falling-market path, both upper quartiles must be at least 15% above the close C. With the lower of the two estimates A and delay d in basis points, require `19 j A × 10000 ≤ 4500 C (10000 − d)`. The right side allows for up to three sales at 15% depth. Each live sale still needs its own executable quote at no more than 5% impact.
- **Exits.** An eligible short recovery opened with more than 96 and at most 120 hours left can take 0.25% net at age one through six hours. If impact blocks a whole sale, the first partial sale on this size in that age range or on the 77/80 size at age 24 through 36 hours can lose up to the smaller of one sale fee and 12.5% of the portion's principal. Final settlement may lose 25% of principal. Unsold inventory can lose more. See the [liquidation rules](../bots-guarded-liquidation.md).
- **Repeat purchases.** Only settled net gains fund increases. A full-size repeat can retain the increase when separate hourly, distinct-run and sustained prices cover the cost hurdle. A qualifying base repeat after 24 hours credits earlier net gains toward a 0.5% session target while requiring the current sale to cover principal and both fees. A lightly funded base repeat opened with at most 48 hours left can take 2.5% net after 18 hours when at most 24 hours remain. Existing lower settlement targets take priority.

The use of depth in execution costs follows the general approach studied by [Cartea, Drissi and Monga](https://arxiv.org/abs/2307.03499). [Busseti, Ryu and Boyd](https://web.stanford.edu/~boyd/papers/kelly.html) discuss controlling drawdown when sizing exposure. The thresholds above are empirical and carry no mathematical guarantee of profit or drawdown protection.

## Liquidity risk

At 05:00 UTC with a one-hour delay, reducing only exit reserves produced these results. Negative cash changes with unsold DAI represent cash tied up as well as any realized loss. The model never credits an unavailable sale.

| Window and remaining exit depth | Drawdown v8 → v9 |  Net cash XOR v8 → v9 | DAI held by v9 |
| ------------------------------- | ---------------: | --------------------: | -------------: |
| 7 days, 50%                     |    5.10% → 5.45% | −0.318819 → −0.339101 |              0 |
| 7 days, 15%                     |  15.19% → 17.02% | −1.452197 → −1.635357 |       5.975912 |
| 14 days, 25%                    |   9.46% → 11.55% | +0.562739 → +0.669225 |              0 |
| 14 days, 15%                    |  20.26% → 16.93% | +0.031563 → +0.012620 |              0 |
| 14 days, 14%                    |  20.26% → 24.01% | +0.001101 → −1.606602 |       6.813850 |

Dropping one more percentage point of depth prevented completion in the fortnight test. In an exploratory replay, a smaller 2.15 XOR strong recovery cleared the 14% case with 22.51% drawdown. At ordinary depth it gave 12 swaps, +1.975 XOR and 4.03% drawdown. The 2.30 XOR size gave more ordinary swaps and proceeds with lower ordinary drawdown. A very narrow range of intermediate sizes also cleared this specific shock, but selecting a precise cutoff from the same observation would risk overfitting.

**Fee sensitivity.** The [weekly fee tests](../../tests/unit/features/bot-trading/smart-v9.spec.ts) vary each direction from 90% to 110% of the observed network fee in increments of 0.1%, with 0.5% slippage at full depth. At each endpoint v9 finished below 10 XOR in zero of 1,005 weekly runs and sat idle in 238. V8 sat idle in 264 at each endpoint and finished below 10 XOR in zero at 04:00 and 324 at 05:00. Correlated fee scenarios on one market path cannot estimate future loss probabilities.

## Historical comparisons

The [historical panel](bots-smart-v9-2026-12-16.csv) ends at the previous 04:00 UTC cutoff. The matched `quote5` rows use both directions of the initial maximum-size quote to screen for 5% impact and hold the review limit in common. The table includes the separate fixed starts. Each start resets to 10 XOR. Overlapping windows often use the same trades and are not independent observations.

| Scenario                         |          Mean net XOR | Worst drawdown | Completed trips | Losing trips | Idle sessions |
| -------------------------------- | --------------------: | -------------: | --------------: | -----------: | ------------: |
| 35 weeks, fixed                  | +0.324787 → +0.275274 |  5.22% → 5.38% |         48 → 45 |        0 → 0 |        9 → 10 |
| 17 fortnights, fixed             | +0.712785 → +0.667333 |  6.85% → 6.86% |         46 → 46 |        0 → 0 |         2 → 2 |
| 3,541 weeks, matched             | +0.400630 → +0.351061 |  9.21% → 8.62% |   5,796 → 5,289 |        0 → 0 |     197 → 310 |
| 3,036 fortnights, matched        | +1.007099 → +0.960530 |  9.21% → 8.94% | 10,495 → 10,261 |        0 → 0 |        1 → 27 |
| 3,541 weeks, two-hour delay      | +0.366729 → +0.344007 |  9.41% → 8.62% |   5,661 → 5,310 |       79 → 3 |     211 → 345 |
| 3,036 fortnights, two-hour delay | +0.955792 → +0.913342 |  9.21% → 8.94% |   9,993 → 9,832 |      18 → 21 |        2 → 28 |
| 3,541 weeks, higher costs        | +0.258920 → +0.254728 |  7.56% → 7.56% |   3,241 → 3,170 |      66 → 66 | 1,238 → 1,238 |
| 3,036 fortnights, higher costs   | +0.659961 → +0.655494 |  8.88% → 8.88% |   6,129 → 6,043 |      10 → 10 |     568 → 568 |

Higher costs use 0.125025765737134158 XOR per network fee and 1% slippage. The next table uses ordinary fees and restricts only the exit side to 15% of observed depth. These cash changes exclude the value of unsold DAI.

| Matched sessions | Mean cash change in XOR |  Worst drawdown | Unsold at expiry | Losing trips |
| ---------------- | ----------------------: | --------------: | ---------------: | -----------: |
| 3,541 weeks      |   −1.552911 → −1.260781 | 20.26% → 18.78% |    3,012 → 2,904 |      84 → 80 |
| 3,036 fortnights |   −1.661596 → −1.403566 | 20.26% → 18.78% |    2,723 → 2,692 |      50 → 55 |

At 25% exit depth, weekly unsold positions fell from 1,699 to 1,336, but more trips settled at a loss (472 → 734). At 15% exit depth with higher costs, both versions reached 21.26% drawdown. Counting only completed trades hides the risk of a position that cannot be liquidated.

**Release assessment.** Keep this iteration local. The historical tests show a lower ordinary worst drawdown and fewer weekly losses in the two-hour delay scenario. They also show more idle weeks, lower average earnings, and an increase in losses for some liquidity shocks. The recent full-depth results alone do not support deploying this version. A comparison on unseen data should keep the fee, liquidity and timing assumptions fixed and score unclosed positions separately.

## Reproduction

The [05:00 UTC fixture](../../tests/fixtures/bot-trading/xorDaiSmartNine20261216.json) extends the earlier panel with the last finalized SORA v2 block before the cutoff, 28,741,753 at 04:59:54.005 UTC. Its successor was at 05:00:00.009 UTC. The [saved indexer response](bots-smart-nine-hour.json) is checked against its SHA-256 digest. The observed network fee at block 28,741,784 matches the preceding fee sample. Pool fees were 0.6% for purchases and 0.600000000000000018% for sales. Applying a single fee schedule across the panel is an assumption.

Run from the repository root with Node 26 and the pinned Yarn release. The replay and tests use local fixtures.

```sh
yarn tsx scripts/bots/super-smart-compare.ts --smart-nine > comparison.csv
yarn tsx scripts/bots/smart-timing.ts --smart-nine > timing.csv
yarn tsx scripts/bots/smart-timing.ts --smart-nine-forward > next-hour.csv
yarn vitest run --project unit tests/unit/features/bot-trading/smart-{v9,weekly-bound}.spec.ts
```

## Local verification

All 5,680 bot tests across 202 files passed after rerunning two suites that exceeded their time limits under concurrent load. The reruns used the same time limits. All 44 comparison script tests and 13 translation checks passed. Focused lint, formatting and whitespace checks passed. The scoped TypeScript check still reported 599 diagnostics, with no new locations compared with the preceding checkout. The two new review messages are populated in all 31 locales. The ancient-script translations have not had specialist review.

The production-mode static build passed feature parity with 830 reachable modules, 45 route fragments and five required page bindings. In isolated Chromium, the built Bots page defaulted to Smart, switched to Buy the dip and back, and opened the connection dialog on Start auto trading. The page fit 1,440 and 390 pixel viewports. The browser reported zero warnings and errors. No signing or live execution was tested.
