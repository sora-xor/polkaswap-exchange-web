# Smart on SORA v2 XOR/DAI, 15 December 2026

**New Smart reviews use `smart-v2` in this build.** The revised strategy finished the latest 14-day replay with 11.986145 spendable XOR from 10 XOR. It recovered a sixth round trip that the original rules missed as the lookback rolled forward one hour. It did **not** exceed the earlier 12-swap result. The extra return on that earlier window was 0.000852 XOR. No wallet was used and no transactions were submitted.

| Last close (UTC) | Policy | Swaps | Profitable round trips | Net XOR | Peak drawdown |
| --- | --- | ---: | ---: | ---: | ---: |
| 15 Dec 14:00 | Original Smart | 12 | 6 | +1.985293 | 3.46% |
| 15 Dec 14:00 | Revised Smart | 12 | 6 | +1.986145 | 3.46% |
| 15 Dec 15:00 | Original Smart | 10 | 5 | +1.837847 | 3.92% |
| 15 Dec 15:00 | Revised Smart | 12 | 6 | +1.986145 | 3.46% |

The two windows share 335 hourly closes. Both use the same fee snapshot, a four percent reviewed impact ceiling and one hour between a signal and execution. Changing the delay to two hours gave the same outcomes in these two windows. The revised 15:00 replay paid 1.200247 XOR of network fees and 0.219792 XOR of pool fees. These costs are already included. The unspent fee reserve remains part of the 10 XOR account.

## Why the order sizes changed

The opening decision uses 168 completed hourly closes. In the latest window, the hourly upper quartile fell from 118.27% to 112.90% of the close as old observations rolled off. The upper quartile across consecutive runs of distinct prices still stood at 123.27% of the close. Two separate days each had adjacent closes at least 26% above it.

- Smart retains the 15% hourly discount test. It also accepts at least 10% when the upper quartile across price runs is at least 20% above the close. Both routes still require the median across runs to cover the close and the second sustained daily high to be at least 20% higher. Quiet-market, fee, impact and loss checks still apply.
- The revised opening was 2.35 XOR, compared with the original 2 XOR at 15:00. The resulting larger realized gain allowed a larger repeat. At that size, the earlier quote failed the purchase minimum. The next hour's quote cleared it. This freed the portfolio to capture a separate recovery.
- Each repeat can use only settled XOR gains. Let $B$ be the base, $G$ positive gains, and $R=\lfloor\max(2G-B,0)/64\rfloor$. The fast schedule proposes an increase of

$$
\min\left(
  \max\left(\frac{3G}{5},G+R-\left\lceil\frac{3B}{16}\right\rceil\right),
  \frac{2G}{3},
  \frac{3B+8G}{20},
  \frac{9B}{20}+\min\left(\frac{G}{28},\frac{\max(B,G)}{32}\right)
\right).
$$

Each division rounds down in base units unless marked otherwise. The last bound levels off from $7B/8$ through $B$, then follows the original curve. Removing this plateau lost a sale in 65 overlapping weekly starts under a two-hour delay. Gains must cover at least a quarter of the entire enlarged order. The 3 XOR maximum, separate 2 XOR fee reserve, 8% risk screen for new purchases and original sale rules still apply. The risk screen cannot guarantee a maximum realized loss.

| Buy, UTC in December | XOR spent on DAI | Sell, UTC | Net XOR after both legs |
| --- | ---: | --- | ---: |
| 1, 17:00 | 2.350000 | 2, 09:00 | +1.042458 |
| 2, 21:00 | 2.668784 | 3, 09:00 | +0.051131 |
| 4, 17:00 | 2.721513 | 5, 02:00 | +0.525718 |
| 6, 15:00 | 2.947723 | 8, 20:00 | +0.265054 |
| 11, 15:00 | 2.962500 | 11, 16:00 | +0.042602 |
| 12, 12:00 | 2.962500 | 13, 19:00 | +0.059183 |

## Why the strategy stops at six round trips

The [frequency test](../../tests/unit/features/bot-trading/smart-frequency-bound.spec.ts) gives a hypothetical trader future knowledge of every reserve pair, any position through 3 XOR, exact choice of entry and exit times, and relaxed execution restrictions. It maximizes after-fee cash for a fixed count of profitable, fully closed trades. For each buy and sell pair, dropping intermediate rounding gives a concave upper bound $az/(d+bz)-z-F$ on profit for size $z$ and combined fees $F$. The test checks immediate and subsequent liquidation values against pre-buy capital, which is more forgiving than drawing down from the highest mark. Dynamic programming keeps the largest possible cash balance after each sale count.

At **3.46% drawdown** the following upper bounds apply to both endpoints. Figures round up. The 15-minute series is an offline sensitivity check. Smart still trades hourly.

| Number of swaps | Hourly upper bound in XOR | 15-minute upper bound in XOR |
| ---: | ---: | ---: |
| 12 | 1.991699 | 2.195718 |
| 14 | 1.757590 | 1.961223 |
| 16 | 1.476648 | 1.678307 |

The [quarter-hour observations](../../tests/fixtures/bot-trading/xorDaiQuarterHourly20261215.json) cover 1,349 consecutive boundaries. All 338 hourly boundaries match, including 22 hours with multiple reserve changes. These bounds apply only to these observation grids, a single whole lot at a time, profitable sales, the specified fee model and the full 0.5% haircut on each leg. Better execution, different liquidity, larger risk budgets, partial fills or different order types can give different results. No future observations enter the strategy.

## Broader results and limitations

The [comparison CSV](bots-smart-v2-2026-12-15.csv) combines two separate panels of 29 and six weeks. The latter ends at 15:00 UTC. Each test starts with a new account. The ordinary `own` rows use each policy's own impact review on preceding data. Stress rows share the original review's ceiling. Each row compares cash with holding 10 XOR. Unsold DAI contributes zero spendable XOR. The fixed cohorts use non-overlapping starts at the broad impact ceiling. The latest row separately repeats the terminal case.

| Ordinary tests | Starts | Completed trips, original → revised | Mean net XOR | Mean drawdown |
| --- | ---: | ---: | ---: | ---: |
| Overlapping weeks | 5,212 | 8,577 → 8,588 | 0.460353 → 0.460661 | 4.13384% → 4.13287% |
| Overlapping fortnights | 4,540 | 15,309 → 15,310 | 1.070395 → 1.070461 | 4.71063% → 4.71066% |
| Fixed weeks | 35 | 56 → 57 | 0.441969 → 0.446071 | 3.71886% → 3.70571% |
| Fixed fortnights | 17 | 55 → 56 | 1.075781 → 1.084509 | 4.61529% → 4.58824% |

Cash improved in 105 overlapping weeks and 464 overlapping fortnights. It tied in the remainder. Both versions had 200 idle weeks, no idle fortnights and no losing sales or unsold DAI in the ordinary reviewed cases. The new version increased displayed drawdown in 61 fortnights and decreased it in one. Mean drawdowns average each run's displayed, upward-rounded percentage. The worst ordinary reviewed drawdown stayed at 9.31%.

- In a separate [full-quote sensitivity check](bots-smart-v2-execution.json), approval and conservative marks still used the 0.5% deduction. Each qualifying fill settled at the quoted output after swap fees and price impact. The latest fortnight had 12 swaps under both policies. Net XOR increased from 1.978119 to 2.195644 while drawdown rose from 3.35% to 3.37%. Both versions had one losing sale across all 4,540 starts. This illustrates how even better execution on one trade changes the later path.
- Two-hour execution produced 260 losing sales and 36 open positions across weekly starts, and 44 losing sales and 33 open positions across fortnightly starts under either policy. Overlapping replays repeatedly count the same market events.
- With 25% higher network fees rounded up and 1% slippage per swap, both policies produced six swaps, +1.589269 XOR and 4.15% drawdown in the latest fortnight. Both had 10 losing sales across the higher-cost reviewed fortnights.
- At one-quarter exit liquidity the latest purchase could not be sold. Spendable cash decreased by 2.450021 XOR with the new version versus 2.100021 XOR originally. With the exit blocked, the full DAI position receives a zero mark. Drawdown increased from 21.01% to 24.51%. This is a stressed valuation of unsold inventory.

These results informed parameter selection. They provide no independent estimate of future performance. A single fee quote cannot establish future fees. A modeled minimum payout does not simulate all failed submissions, quote changes or intervening trades. No part of the study assumes orders will always settle.

## Reproduce the checks

The [hourly extension](../../tests/fixtures/bot-trading/xorDaiSmart20261215.json) continues the previously inspected 14:00 close. A read-only SORA v2 fee estimate for 3 XOR at finalized block 28,735,361 gave 0.100020612589707326 XOR per leg, a 0.6% buy fee and a 0.600000000000000009% sell fee. Each replay uses integer pool math, charges impact and deducts 0.5% of output on both swaps. Approval and storage retain the precise strategy version. Existing sessions cannot exchange their saved settings for a new version during execution.

Run from the repository root with Node 26 and installed Yarn dependencies.

```sh
study=$(mktemp -d)
node --import tsx scripts/bots/super-smart-compare.ts --smart > "$study/paired.csv"
cmp "$study/paired.csv" docs/reports/bots-smart-v2-2026-12-15.csv
node .yarn/releases/yarn-4.18.1.cjs test:unit tests/unit/features/bot-trading/smart-v2.spec.ts tests/unit/features/bot-trading/smart-frequency-bound.spec.ts tests/unit/scripts/bots/super-smart-compare.spec.ts tests/unit/scripts/bots/super-smart-forward.spec.ts
```

## Future test

The [manifest](bots-smart-v2-forward.json) was frozen at 15:45:47 UTC on 15 December 2026. It pins both policy versions, trading costs, the [last inspected hour](bots-smart-v2-hour.json) and source hashes. SHA-256 is `4d5d881ae31a9ff17028b41aff1d1fa34200e76c0c7c06bd1e0042433e3a3cd5`. The [initial receipt](bots-smart-v2-warmup.json) verified 166 of 167 warmup hours and three earlier anchors. No scored hours were available.

The first scored close is 15 December 2026 at 17:00 UTC. The last is 12 January 2027 at 16:00 UTC. The [forward study guide](../bots-super-smart-forward.md) describes how to retain pages and score the four disjoint weeks and two disjoint fortnights once all 672 scored hours are available. A local copy of the frozen inputs was verified with the initial page hashes. To resume it from this checkout, run the following commands.

```sh
cd output/smart-next/frozen
manifest=4d5d881ae31a9ff17028b41aff1d1fa34200e76c0c7c06bd1e0042433e3a3cd5
stamp=$(date -u +%Y%m%dT%H%M%SZ)
node --import tsx scripts/bots/super-smart-capture.ts manifest.json "$manifest" ../forward-pages > "../capture-$stamp.json"
node --import tsx scripts/bots/super-smart-forward.ts check manifest.json "$manifest" ../forward-pages/*.json > "../check-$stamp.json"
```
