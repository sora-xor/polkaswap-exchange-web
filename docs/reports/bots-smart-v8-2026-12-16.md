# Smart on XOR/DAI with fee-aware recovery orders

**Local simulation through 16 December 2026 at 04:00 UTC.** Smart earned 0.106400 XOR in a fresh seven-day replay with six swaps. It earned 2.054007 XOR in the 14-day replay with 14 swaps. Both started with 10 XOR, paid modeled trading costs and ended flat. At one hour of execution delay the fresh week still had only three completed cycles and slightly higher drawdown. The largest gains came from the newest 14-day start. Neither the trading frequency nor the drawdown figures are guarantees.

New reviews on the [Bots page](../../src/features/bot-trading/components/SmartLaunch.vue) and in Studio use `smart-v8` under the single Smart choice. Users can still choose from 11 manual strategies. Existing live and paper bots retain the rules and limits they approved, including [Smart v7](bots-smart-v7-2026-12-16.md). Starting a live session still requires wallet connection, review and authorization. No production update or real trade was made.

## Recent results

The [execution study](bots-smart-v8-timing.csv) compares both versions on identical reserves, at hourly decision times, with adverse slippage of 0.5% on each swap. The latest ordinary review allows 4% impact, with sales capped at 5%. One swap means one purchase or sale. A round trip ends when the position is fully sold. Amounts are changes in spendable XOR after fees. The rows below have no unsold DAI.

| Session and fill delay     | Swaps v7 → v8 |       Net XOR v7 → v8 | Maximum drawdown v7 → v8 |
| -------------------------- | ------------: | --------------------: | -----------------------: |
| 7 days, 15 minutes         |         4 → 6 | +0.096916 → +0.106400 |            3.13% → 3.24% |
| 7 days, 30 minutes         |         2 → 4 | +0.012264 → +0.021747 |            3.11% → 3.24% |
| 7 days, 45 minutes         |         2 → 2 | +0.012264 → +0.007152 |            3.11% → 3.05% |
| 7 days, 60 minutes         |         6 → 6 | +0.103567 → +0.106400 |            3.20% → 3.24% |
| 7 days, 120 minutes        |         4 → 4 | +0.096916 → +0.091804 |            3.13% → 3.13% |
| 14 days, 15 minutes        |        4 → 14 | +0.995471 → +2.054007 |            3.13% → 3.56% |
| 14 days, 30 minutes        |        8 → 12 | +0.706749 → +1.991110 |            5.61% → 3.56% |
| 14 days, 45 minutes        |       10 → 10 | +1.968876 → +2.160859 |            3.57% → 3.65% |
| 14 days, 60 or 120 minutes |        8 → 14 | +1.786096 → +2.054007 |            4.04% → 3.56% |

In the fresh week at a one-hour delay, the three cycles earned 0.009483, 0.012264 and 0.084652 XOR. They paid 0.600124 XOR in network fees and 0.078495 XOR in pool fees. The fortnight paid 1.400289 XOR and 0.246135 XOR respectively. All these costs are already deducted.

**The last week of a running 14-day session** carried forward the first week's gains, fee budget and holdings. At the one-hour delay this week went from two to six swaps and from +0.038692 to +0.166771 XOR. A fresh seven-day session has a different deadline and starts flat.

**Sensitivity to timing.** Across 16 consecutive hourly end times and five delays, v8 traded more in 28 of 80 fresh weeks and less in none. It earned more in 42 and less in 38, with higher maximum drawdown in 42 and lower drawdown in 27. For the 14-day sessions, only the five delays ending at 04:00 UTC earned more, four with more swaps. The other 75 results were unchanged. At 03:00 UTC both versions earned +2.054007 XOR from 14 swaps on the one-hour delay. These are overlapping, in-sample tests. A shift of one hour materially changed the comparison.

## What limited weekly activity

The [independent opportunity test](../../tests/unit/features/bot-trading/smart-weekly-bound.spec.ts) checks 668 quarter-hour pool observations after the first hourly signal. It lets a hypothetical trader choose any positive size, ignores intermediate rounding, drops review and approval constraints, and uses hindsight. It permits a single open lot, one purchase and one full sale per cycle. Split sales, overlapping lots, other routes and prices between observations are outside the bound.

With purchase size `z`, the two constant-product swaps yield at most `a z / (d + b z)` XOR. The positive coefficients include both observed pools, pool charges and slippage. For combined network fees `F`, a profit requires `b z² − (a − d − b F) z + d F < 0`. The test checks the sign and discriminant in integers and repeatedly takes the earliest feasible sale. Ending earlier leaves at least as many future opportunities. A binary search over per-leg fees bounds the cost at which a fourth cycle could exist.

Even this favorable model allowed **at most three profitable cycles** in this week at the observed 0.100020612589707326 XOR fee per swap. A fourth would require no more than 0.028916350319753508 XOR per swap with 0.5% slippage, or 0.038946285780942124 XOR with zero slippage. This is a necessary condition under the sampled reserves. It does not establish that a live bot could capture those trades. The strategy never consults this hindsight calculation.

## Order sizing and exits

The [pricing rules](../../src/features/bot-trading/quote-target.ts) use integer base units. The normal 10 XOR allocation includes a 2 XOR fee reserve, a 2 XOR base and a 3 XOR purchase ceiling. The existing impact, loss budget, network fee and sale checks still apply.

- **Smaller opening.** On the faster schedule, trim an ordinary opening to at most 77/80 of base, or 1.925 XOR. Existing smaller choices remain available. For maximum size `M` and estimated maximum impact `i` in basis points, use `R = M (10000 − i)`. Translate a base bid at size `B` to size `P` by multiplying by `P (R + B i) / [B (R + P i)]` and rounding the required output up. This follows the constant-product output curve. Compute binding cost floors separately at the actual size with both network fees in full. Late falling-market bids also have to cover costs after a haircut of half the estimated round-trip trading cost plus 1.25 times estimated entry impact, rounded up separately.
- **Recovery after a dip.** Use the previous 24 completed hourly observations. Require the first 16 to span at most 5%, then a dip at least 5% below their low in the final eight. The last close must return to the old band, or be within 0.5% below it with the preceding two closes inside. Only a whole first sale of the 77/80 opening from age six hours until just before age twelve hours can use this extra break-even rule. The minimum covers both network fees. Sale failures are charged separately.
- **Stronger recovery.** On a quiet, recovered market with a nonnegative trend and no extra buffer, the proposed 115% step needs a downside tail at most 5%, delay risk at most 1% and maximum-size impact at most 3%. Require a second sustained daily price at least 20% above the close and a median across distinct price runs no lower than the close. The hourly upper quartile must cover both fees at that size. The upper quartile across distinct runs must cover twice that amount. A crash or a peak at least twice the close invalidates the increase.
- **Short recovery.** A separate quiet decline can qualify for 107.5% of base, or 2.15 XOR. Its recovery bid stresses both network fees by the greater of 1% and estimated proportional round-trip costs. A sale from age one through six hours can take 0.25% net. When the full sale breaches the impact limit, the first partial sale in that interval can lose up to one sale fee, capped at 12.5% of that portion’s principal. The [separate settlement rules](../bots-guarded-liquidation.md) can still allow a loss of 25% of principal. A blocked holding can lose more.

The design uses the relationship between pool depth and price impact discussed by [Cartea, Drissi and Monga](https://arxiv.org/abs/2307.03499) and draws on the idea of constraining downside when sizing positions in [Busseti, Ryu and Boyd](https://web.stanford.edu/~boyd/papers/kelly.html). The thresholds here were selected using these data. They have no theoretical drawdown guarantee.

## Historical and adverse outcomes

The [historical comparison](bots-smart-v8-2026-12-16.csv) covers ordinary and higher costs. Each start resets to 10 XOR. The matched `quote5` rows require both directions of the opening maximum-size quote to fit 5% impact. Many sessions share the same signals. Counts are repeated outcomes across the sample, not independent bets. Do not sum the gains as a portfolio return.

| Ordinary cost                    |  Mean net XOR v7 → v8 | Worst drawdown v7 → v8 | Completed cycles v7 → v8 | Losing cycles v7 → v8 | Idle sessions v7 → v8 |
| -------------------------------- | --------------------: | ---------------------: | -----------------------: | --------------------: | --------------------: |
| 3,541 weeks, one-hour delay      | +0.410713 → +0.400630 |          9.31% → 9.21% |            5,805 → 5,796 |                 0 → 0 |             192 → 197 |
| 3,541 weeks, two-hour delay      | +0.383068 → +0.366729 |          9.73% → 9.41% |            5,659 → 5,661 |               79 → 79 |             206 → 211 |
| 3,036 fortnights, one-hour delay | +1.021804 → +1.007099 |          9.31% → 9.21% |          10,502 → 10,495 |                 0 → 0 |                 1 → 1 |
| 3,036 fortnights, two-hour delay | +0.968744 → +0.955792 |          9.31% → 9.21% |            9,930 → 9,993 |               18 → 18 |                 2 → 2 |
| 35 fixed weeks                   | +0.325558 → +0.324787 |          5.37% → 5.22% |                  47 → 48 |                 0 → 0 |                 9 → 9 |
| 17 fixed fortnights              | +0.702476 → +0.712785 |          6.84% → 6.85% |                  43 → 46 |                 0 → 0 |                 2 → 2 |

The more conservative sizing reduced ordinary average earnings in both matched cohorts. The wider hourly sample of 5,546 weeks still had 24 losing cycles in each version. At 25% higher network fees and 1% slippage the matched weekly tests were unchanged with 1,238 idle sessions and 66 losing cycles.

**Sale liquidity.** The 21.01% comparison comes from the stressed historical sample. At 15% of normal sale depth, worst drawdown fell to 20.26% for both durations. Unquoted balances receive zero credit, so cash shortfalls may include stranded DAI. The bot can lose more than this in other conditions.

| One-hour delay at 15% sale depth | Mean cash change in XOR v7 → v8 | Sessions holding DAI v7 → v8 | Losing completed cycles v7 → v8 |
| -------------------------------- | ------------------------------: | ---------------------------: | ------------------------------: |
| 3,541 weeks                      |           −1.637056 → −1.552911 |                3,058 → 3,012 |                         74 → 84 |
| 3,036 fortnights                 |           −1.732730 → −1.661596 |                2,638 → 2,723 |                         78 → 50 |

On the newest 14-day replay at 15% depth, drawdown fell from 21.01% to 16.93% and the account ended flat with +0.012620 XOR. At 14% depth the result reversed. V7 finished flat with +0.044277 XOR. V8 reached **24.01% drawdown** and ended with 8.393398 XOR and 6.813850 DAI. The 5% impact ceiling can prevent completion. On the newest fresh week at 50% depth v8 sold at a loss of 0.318819 XOR. At 15% depth weekly drawdown rose from 14.69% to 15.19%.

An exploratory 2.15 XOR strong-recovery order instead of 2.30 XOR cleared the 14% case with 22.51% drawdown. Under ordinary conditions it produced 10 swaps, +1.811112 XOR and 4.03% drawdown. The selected 2.30 XOR size gave more ordinary swaps, higher ordinary proceeds and lower ordinary drawdown at the cost of worse exposure to this liquidity shock. The critical quote threshold and 5% impact constraint remain intact.

**Sensitivity to fees.** The [fee sweep](../../tests/unit/features/bot-trading/smart-v8.spec.ts) changes the network quote for both directions in steps of 0.1% from 90% through 110% of the observed fee, retaining 0.5% slippage and five delays. In 1,005 fresh-week scenarios v7 ended below 10 XOR in 455 and v8 in zero. V8 skipped 264 scenarios entirely. It earned more in 697 and less in 308. In the 14-day grid both versions avoided a final cash loss and v8 earned more in 772 scenarios and less in 233. The fee grid reuses the same two price histories. It cannot estimate a live loss probability.

## Reproduction

The [finalized observation and fees](../../tests/fixtures/bot-trading/xorDaiSmartEight20261216.json) extend the previous data by one hour. The [captured history](bots-smart-eight-hour.json) is checked against the fixture digest. The final close uses SORA v2 block 28,741,293 at 03:59:30 UTC. The next block was at 04:00:06 UTC. Fee observations from block 28,741,415 are applied to the full comparison. Ordinary swaps pay 0.100020612589707326 XOR per leg, a 0.6% pool fee on purchases and 0.600000000000000018% on sales. Live execution may differ.

Use Node 26 with the pinned Yarn release. These commands use the saved fixtures.

```sh
yarn tsx scripts/bots/super-smart-compare.ts --smart-eight > comparison.csv
yarn tsx scripts/bots/smart-timing.ts --smart-eight > timing.csv
yarn vitest run --project unit tests/unit/features/bot-trading/smart-{v8,weekly-bound}.spec.ts
```

## Local checks

All 5,594 bot tests in 201 suites, 39 comparison script tests and 13 translation checks passed. The fee sweep and opportunity tests passed again after the idle-session assertions were added. Focused ESLint, formatting and whitespace checks passed. The scoped TypeScript check still reports 599 existing diagnostics. Comparing against the preceding version found no additional diagnostic locations. The two new disclosure keys are present in all 31 locales. Ancient-script translations have not had specialist review.

The production-mode build passed static feature parity with 830 reachable modules, 45 route fragments and five required page bindings. In an isolated Chromium session the built Bots page opened with Smart selected, switched to Buy the dip and back, and showed the wallet connection dialog on Start auto trading. The page fit the 1,440 and 390 pixel viewports. The browser recorded zero warnings and zero errors. No wallet was connected or transaction signed.
