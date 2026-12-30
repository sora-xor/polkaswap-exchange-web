# Smart on XOR/DAI with limited exit liquidity

**Local build, 16 December 2026.** The latest 14-day replay ended at 01:00 UTC on 16 December. Starting with 10 XOR, Smart v4 finished with **12.049518 spendable XOR** after costs. It completed seven round trips with 14 swaps, zero losses and 3.56% maximum drawdown. [Smart v3](bots-smart-v3-2026-12-16.md) matched those numbers. The clearest improvement came when selling into a smaller pool. The worst cases still left unsold DAI.

The Bots page offers one Smart option and 11 manual strategies. New Smart reviews use `smart-v4`. The launch card shows the 5% maximum price impact. The unsigned review shows the normal limit and the separate 5% sale limit. Existing sessions keep their original version, expiry and permissions. This work did not publish a site, sign a transaction or trade user funds.

## Latest 14 days

Each row resets a 10 XOR wallet with 2 XOR reserved for fees. The base order is 2 XOR and the maximum is 3 XOR. The preceding review yields a 4% ordinary limit for this period. The default test charges 0.5% adverse slippage on every swap, plus the directional pool and network fees. The next eligible execution is one hourly close after a signal. Depth shocks scale both reserves for sales only. Smart cannot see the hypothetical shock when buying.

| Scenario | Swaps v3 → v4 | Spendable XOR v3 → v4 | Drawdown v3 → v4 | DAI left by v4 |
| --- | ---: | ---: | ---: | ---: |
| Normal depth | 14 → 14 | 12.049518 → 12.049518 | 3.56% → 3.56% | 0 |
| Normal depth, no realized slippage | 12 → 14 | 12.183010 → 12.280639 | 3.96% → 3.46% | 0 |
| 50% sale depth | 2 → 2 | 10.931933 → 10.931933 | 3.84% → 3.84% | 0 |
| 25% sale depth | 3 → 3 | 10.669225 → 10.669225 | 14.42% → 11.55% | 0 |
| 20% sale depth | 2 → 4 | 8.566565 → 10.417132 | 24.01% → 14.23% | 0 |
| 20% sale depth, two-hour delay | 2 → 4 | 8.566565 → 10.288916 | 24.01% → 14.23% | 0 |
| 18% sale depth | 1 → 4 | 7.599979 → 10.373743 | 24.01% → 15.32% | 0 |
| 16% sale depth | 1 → 4 | 7.599979 → 10.001219 | 24.01% → 24.01% | 0 |
| 15% sale depth | 1 → 3 | 7.599979 → 9.235199 | 24.01% → 24.01% | 3.252469 |

Cash excludes open DAI. At 20% depth v3 still held 4.894662 DAI. Comparing cash balances in that row overstates the improvement in total wealth. Smart v4 bought 9.789324 DAI for 2.30 XOR and sold 3.934061, 2.927632 and 2.927632 DAI on three separate closes. Those four swaps form **one** completed round trip. Its 0.417132 XOR gain includes 0.400082 XOR in network fees. A stressed sale ends purchases for that session.

The ordinary 14-swap result includes 1.400289 XOR in network fees and 0.245612 XOR in pool fees. A two-hour delay gave the same result at normal depth. The latest single week completed just one round trip for +0.012264 XOR. The 14-day windows ending at 14:00 and 15:00 UTC on 15 December each still recorded 12 swaps for +1.991110 XOR. Both policies reached 14 once the window included the later recovery. See [all 288 window results](bots-smart-v4-windows.csv) for delays, remaining inventory, fees and settlement sensitivities.

## What changes the decisions

All token arithmetic uses integer base units. The [launch and sizing guide](../bots-quant-loop.md#smart) describes the common entry screens. Three rules change for fresh reviews.

1. **Thin openings.** When estimated maximum-order impact has risen above 5% and the two-hour downside tail exceeds 10%, Smart can try 90% of base after the 87.5% step passes. Both fees together must cost at most 12.5% of base. The larger amount must independently pass fee, price impact and peak-loss checks. This rule can apply when the pool thins after review. A new live session still needs an acceptable two-way maximum-size quote.
2. **Earlier profit on a maximum-size repeat.** With over four and at most five days left, an enlarged repeat in its first six hours can accept 1% after costs if previously settled gains cover 60% to under two thirds of principal. Only at maximum exposure does the upper threshold rise to just under 75%. Extending that band to every enlarged repeat lowered cash in 24 overlapping ordinary starts. The narrower rule was chosen after inspecting those outcomes.
3. **Staged first sale.** Always try the whole position. Only a verified noncritical quote above 5% on the opening position can justify a partial sale. For held DAI $H$ and full-sale impact $i$ expressed as a fraction, a constant-product pool implies DAI reserve $T=H(1-i)/i$. A sale of $q$ moves the price by $q/(T+q)$ under the replay model. Thus $q$ must be at most $T/19$ to fit 5%. Round impact up to basis points, capacity down to base units and cap the first sale at two thirds. Skip it if less than one third fits. Requote that exact amount. If the first portion was smaller than half rounded down and the remaining whole quote still exceeds 5%, Smart can try half the remainder once. A full sale always takes priority. See the [constant-product pricing background](https://developers.uniswap.org/docs/protocols/v2/concepts/pricing) and the [actual SORA v2 implementation](../../src/features/bot-trading/quote-target.ts).

### Settlement and valuation

Every sale needs an independent price, valid route, remaining fee budget and distinct close before expiry. For original DAI $D$, cumulative quantity sold including this order $S$, whole net target $W$ and previous net proceeds $P$, the remaining target is $\max(0,\lceil WS/D\rceil-P)$. The bot adds this sale's fee and any failed attempts since the previous fill. Each stressed sale must also cover its own share of 75% of the original principal and the opening fee, plus applicable sale fees. Pausing, restoring or retrying cannot reset the purchase age or erase earlier fees.

A mark credits only the executable portion, even if more sales appear possible. Replay reduces each later pool's XOR reserve and increases its DAI reserve for the amount already sold. Paper trades do not move the real pool. For prior virtual sales $A$, the paper controller discounts a fresh minimum by $T(T+q)/((T+A)(T+A+q))$, rounding down. Real quotes already reflect prior on-chain transactions. See [guarded valuation](../bots-guarded-liquidation.md).

## How much more activity is feasible

The [offline bound](../../tests/unit/features/bot-trading/smart-frequency-bound.spec.ts) allows perfect timing on the observed hourly pools. It keeps the 2.40 XOR maximum opening, 3 XOR repeat limit, fee budget and one position at a time, and relaxes the drawdown, impact and signal rules. It also slightly understates the sell fee. Removing intermediate floors gives an upper bound $az/(d+bz)-z-f$ for the profit on an input $z$, including both network fees $f$. The test maximizes this concave function on each pair of closes and uses dynamic programming over settlement time and profitable trip count.

With 0.5% adverse slippage, the resulting upper bounds for seven, eight and nine strictly profitable whole-position trips are 2.246795, 2.013462 and 1.715045 XOR. Even eight winners fall short of the observed seven-trip gain. This comparison applies only to the stated hourly prices, sizes, costs and full-sale model. It does not bound strategies using different fills, partial sales or prices between closes.

## Historical comparisons

The [complete paired results](bots-smart-v4-2026-12-16.csv) use two separate panels of 4,872 and 1,008 hours. The first runs from March 1 to September 20 and the second from November 4 to December 16. No prices fill the gap. Each start resets the account. Starts overlap hourly, so counts heavily repeat market events. The same data informed strategy design and evaluation. See [Bailey and colleagues on backtest overfitting](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf). These are historical sensitivities with no independent forward validation.

The prior comparison's `reviewed` group simulated starts even if a maximum-size quote would have blocked the launch. The additional `quote5` group requires both the initial 3 XOR purchase and the reverse quote to fit the 5% ceiling. This screens price impact alone. It cannot verify actual historical wallet, route, fee or network availability. The seven-day variant is a diagnostic. Live Smart uses 14 days.

| Test with 5% quote screen | Starts | Completed trips v3 → v4 | Losses v3 → v4 | Unsold v3 → v4 | Mean cash change in XOR v3 → v4 | Mean drawdown v3 → v4 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 7 days | 3,541 | 5,768 → 5,775 | 0 → 0 | 0 → 0 | +0.414733 → +0.415854 | 3.905% → 3.912% |
| 14 days | 3,036 | 10,491 → 10,491 | 0 → 0 | 0 → 0 | +1.027099 → +1.027212 | 4.574% → 4.575% |
| 14 days, two-hour delay | 3,036 | 9,907 → 9,907 | 64 → 64 | 10 → 10 | +0.949940 → +0.950226 | 6.266% → 6.266% |
| 14 days, 25% exit depth | 3,036 | 576 → 1,761 | 194 → 416 | 2,459 → 1,274 | −1.434842 → −0.481875 | 20.747% → 17.117% |
| 14 days, 20% exit depth | 3,036 | 254 → 995 | 68 → 250 | 2,781 → 2,040 | −1.862655 → −0.968068 | 20.863% → 20.135% |
| 14 days, higher costs | 3,036 | 6,129 → 6,129 | 10 → 10 | 0 → 0 | +0.656778 → +0.656778 | 3.907% → 3.907% |

- Ordinary weekly idle starts fell from 202 to 195. One 14-day start remained idle under both policies. Across the ordinary 14-day starts, cash increased in 29 and matched in 3,007. Drawdown rose in nine. Worst ordinary drawdown stayed at 9.31%. Results were identical using each version's own review limit.
- Without the initial 5% screen, 5,212 weekly starts included 24 losing cycles under both policies, all from one shared purchase hour. Among 4,540 broader 14-day starts, mean cash gain rose from 0.786816 to 0.816020 XOR. Only 3,036 starts passed the opening quote screen, where the mean gain improved by just 0.000112 XOR.
- More thin-market sales can realize losses. Even with the 5% screen and 20% exit depth, 2,290 starts ended with less spendable XOR than at launch. The worst drawdown with a two-hour delay at that depth remained 24.51%. An 8% entry budget cannot cap realized losses. Selling may fail, and unsold DAI may lose value.

## Reproduction and limits

Run from the repository root with Node 26 and the pinned Yarn release. The command reads only local fixtures. The optional `--quick` flag samples daily starts and will give different totals.

```sh
yarn tsx scripts/bots/super-smart-compare.ts --smart-depth > comparison.csv
```

The [source hour](bots-smart-depth-hour.json) is pinned by SHA-256 to the [finalized close and fee fixture](../../tests/fixtures/bot-trading/xorDaiSmartForward20261216.json). The parser checks all seven market aliases, chain identity, the previous close and the projected XOR/DAI reserves. The last close was SORA v2 block 28,739,860. The 3 XOR quote at block 28,739,894 gave a 0.100020612589707326 XOR network fee each way, a 0.6% buy pool rate and a 0.600000000000000019% sell rate. The higher-cost scenario charges 0.125025765737134158 XOR per swap and 1% slippage.

`betterFill` keeps quote admission, profit checks and marks at the reviewed slippage, then settles at the observed pool output with zero extra slippage. The [strategy tests](../../tests/unit/features/bot-trading/smart-v4.spec.ts) also cover rejected inputs, rounding, time and fee limits, delayed execution and incomplete inventory. The model uses fee snapshots across all historical hours. Actual routing, signing delays, failure fees and price changes between observations can alter the result. The impact limit applies to quotes. Losses can exceed it.

The local production build passed static checks for 831 reachable modules, 45 route fragments and five required page bindings. The bot unit runs passed all 195 suites. After the last sizing and display refinements, the focused rerun passed 611 tests across 14 suites. All 26 script tests and 13 translation checks passed. Translation keys were synchronized across 31 locales without independent native-speaker review. The scoped TypeScript check still reports the same 599 diagnostics at the earlier file locations.

Chrome opened the built Bots page at 1440 and 390 pixels wide. The launch card displayed the 5% limit at both sizes. With external requests deliberately blocked, node and price requests failed as expected. The browser check covered rendering and switching strategies. Wallet consent, receipt accounting, pauses, retries and restored sessions were exercised with mocked dependencies. No public WebKit release check was performed.
