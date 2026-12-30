# Smart on XOR/DAI with dynamic recovery orders

**Local study through 16 December 2026 at 03:00 UTC.** A fresh seven-day simulation starting with 10 XOR completed three profitable purchases and sales. The prior [Smart v6](bots-smart-v6-2026-12-16.md) completed two. The extra cycle added 0.006651 XOR after costs. The worst drawdown at 15% of normal sale liquidity fell from 23.01% to 21.01% across the historical starts. Smaller purchases also gave up some gains in the broader comparison.

The [Bots page](../../src/features/bot-trading/components/SmartLaunch.vue) offers one Smart choice and 11 manual strategies. New Smart reviews use `smart-v7`. An existing session keeps its original rules and limits. The user still reviews the wallet, fees, risks and authority before signing. This build was tested locally. No real trades were submitted.

## What the recent trades earned

The [execution study](bots-smart-v7-timing.csv) compares matched start times, hourly decisions, subsequent reserves, a 4% ordinary impact limit and a maximum 5% sale impact. Each replay below starts flat and ends with no DAI. A swap counts one purchase or one sale. A completed cycle requires selling the full position.

| Session and fill delay         | Swaps v6 → v7 |       Net XOR v6 → v7 | Drawdown v6 → v7 |
| ------------------------------ | ------------: | --------------------: | ---------------: |
| 7 days, 15 or 120 minutes      |         4 → 4 | +0.096916 → +0.096916 |    3.13% → 3.13% |
| 7 days, 30 or 45 minutes       |         2 → 2 | +0.012264 → +0.012264 |    3.11% → 3.11% |
| 7 days, 60 minutes             |         4 → 6 | +0.096916 → +0.103567 |    3.13% → 3.20% |
| 14 days, 15, 60 or 120 minutes |       14 → 14 | +2.049518 → +2.054007 |    3.56% → 3.56% |
| 14 days, 30 minutes            |       12 → 12 | +1.991110 → +1.991110 |    3.56% → 3.56% |
| 14 days, 45 minutes            |       10 → 10 | +2.160859 → +2.160859 |    3.65% → 3.65% |

In the one-hour weekly test, purchases of 2.1, 2 and 2 XOR earned 0.006651, 0.012264 and 0.084652 XOR. Network fees totaled 0.600124 XOR and pool fees 0.077875 XOR, already deducted. Slightly worse execution can erase the small first gain.

**The product runs for 14 days.** At the one-hour delay both versions made six swaps in the second week of the full session. Net cash gained in that week rose from 0.162282 to 0.166771 XOR. The fresh seven-day test uses a shorter deadline and starts with no banked gains. Only that test added two swaps. Across 15 overlapping end times and five delays at ordinary cost, the seven-day version gained more XOR in 13 of 75 comparisons, with higher drawdown in those same 13. The other 62 were unchanged. The 14-day version earned more in 30 of 75 comparisons without changing swap count or maximum drawdown.

## How many profitable trades were possible

The [independent arithmetic test](../../tests/unit/features/bot-trading/smart-weekly-bound.spec.ts) checks every potential purchase and sale interval needed to count the most non-overlapping profitable cycles with hindsight. It uses 668 sampled quarter-hour pools following the first hourly close. It drops order limits, signing constraints, signal requirements and intermediate rounding to give every possible size an advantage.

For a fixed pair of constant product pools, the two swaps return at most `a z / (d + b z)` XOR for a purchase of `z` XOR. The positive coefficients incorporate both pools, trading fees and slippage. For total network cost `F`, positive profit requires `b z² − (a − d − b F) z + d F < 0`. A positive linear term `a − d − b F` and strictly positive discriminant are necessary. The test verifies a profitable integer fill for each selected interval and greedily takes the earliest possible ending. An earlier finish leaves at least as much time for later cycles.

The upper bound is **three profitable whole-lot cycles** for this sample even allowing every quarter hour and zero slippage. At 0.5% slippage and fixed 15, 30, 45 and 60-minute execution offsets the limits were three, two, one and three. This bound excludes overlapping positions, split exits, unobserved intrahour prices and other markets. It does not predict future opportunities. No hindsight calculations feed the strategy.

## How Smart decides

The [quote rules](../../src/features/bot-trading/quote-target.ts) use integer amounts. [Live execution](../../src/features/bot-trading/engine.ts) and [reserve replay](../../src/features/bot-trading/quant-loop.ts) share those rules. The 10 XOR allocation includes a 2 XOR fee reserve, a 2 XOR base purchase and a 3 XOR ceiling.

- **Thin or falling markets.** If the estimated impact of an enlarged opening is `i` basis points, two sales at 15% of ordinary depth and 5% impact can absorb at most `3000/19` basis points of the original DAI reserve. With `19 i > 3000`, a decline of at least twice estimated trading costs and delay risk at least a third of costs, v7 drops to the base instead of v6’s 110%. A blanket reduction to 90% of base in an exploratory run caused 273 losing weekly starts under ordinary costs. Smaller purchases spread the fixed fee over less principal.
- **Short recoveries.** For a quiet decline with an estimated downside tail above 5%, an otherwise enlarged opening falls to 105% of base if upper quartiles across hourly observations and distinct consecutive price runs agree within 1%. With over 96 and at most 120 hours remaining it can qualify for the joint test below. At ages one through six hours a qualifying full sale can take a 0.25% gain rounded up after both fees.
- **Joint test.** Let `P` be principal, `F` the two network fees and `G` the 0.25% opening profit target, rounded up. Use `G = 0` on a repeat. For this opening bid, increase `F` by 1% rounded up to allow for a higher fee. The cost threshold `C` is the larger of `P + F` and 109% of `P`, plus `G`. The quoted DAI valued at the lower upper quartile must cover `C` plus the estimated trading costs, impact at maximum size and adverse delay on `P + G`. At the second sustained daily high it must cover `C + 10% (P + G)`, and at the lookback peak `C + 20% (P + G)`. At the sustained daily high it must cover `C − 5% (P + G)` for an opening or `C + 2% P` for a repeat. Each required token amount rounds up. The largest binds this bid. The test excludes a crash, maximum-order impact over 3%, cost estimates over 2.5%, delay over 3%, downside above 12% and fees above 12% of principal.
- **Lightly funded repeats.** With over 72 and at most 96 hours remaining and a positive gain below 10% of base, a base repeat can use this joint test in place of both the old peak and close-or-day screens. It requires a buffer at most 5%, a decline smaller than 5% and sustained daily support at least equal to the close. The replacement lets the second weekly purchase through. The later risk checks, quote, budget and impact tests still apply.
- **Orders funded by gains.** In the existing rising-market branch, when settled gain less both fees is at least 87.5% but below 100% of base, v7 uses that amount rounded to token units. At or above 100% the existing 87.5% step remains. The last 14-day purchase was 1.791068782814017036 XOR after reserving 0.200041225179414652 XOR from 1.991110007993431688 XOR of gains.
- **Partial exits.** For a 105% opening aged one through six hours that cannot be sold whole within 5% impact, the first partial sale can realize a loss of up to the smaller of one sale fee and 12.5% of the portion’s principal. Each subsequent sale must satisfy the cumulative target and its own floor. The actual paid proceeds, remaining DAI and failed fees are carried forward. See [liquidation accounting](../bots-guarded-liquidation.md). No new purchases follow a partial sale.
- **Restoration.** Before renewing a live v7 session or reserving a sale, the [ledger](../../src/features/bot-trading/storage.ts) compares the open principal, purchase fee, original DAI and block time with the confirmed purchase. After partial sales it also reconciles amounts and fees. The check detects inconsistent local records. It does not independently re-fetch the chain or detect coordinated edits to both records.

The design draws on [Cartea, Drissi and Monga’s work on automated market maker liquidity](https://arxiv.org/abs/2307.03499) and [Busseti, Ryu and Boyd’s work on risk-constrained sizing](https://web.stanford.edu/~boyd/papers/kelly.html). The thresholds are engineering choices tested on this history. The papers do not validate them or guarantee a loss limit.

## Broader evidence

The [160-row historical comparison](bots-smart-v7-2026-12-16.csv) includes all starts, matched starts, fixed windows and stress scenarios. The matched `quote5` cohorts require both sides of the starting maximum-size quote to fit 5%. The ordinary rows use 0.5% adverse slippage per leg. Each start resets to 10 XOR. Overlapping windows share prices and trades, so the counts are dependent and summing gains would be misleading.

| Ordinary cost             |  Mean net XOR v6 → v7 | Maximum drawdown v6 → v7 | Completed cycles v6 → v7 | Losing cycles v6 → v7 | Idle starts v6 → v7 |
| ------------------------- | --------------------: | -----------------------: | -----------------------: | --------------------: | ------------------: |
| 3,541 weeks, 1 hour       | +0.413787 → +0.410684 |            9.31% → 9.31% |            5,789 → 5,802 |                 0 → 0 |           193 → 193 |
| 3,541 weeks, 2 hours      | +0.384597 → +0.383040 |            9.73% → 9.73% |            5,659 → 5,657 |               79 → 79 |           207 → 207 |
| 3,036 fortnights, 1 hour  | +1.026555 → +1.021276 |            9.31% → 9.31% |          10,501 → 10,500 |                 0 → 0 |               1 → 1 |
| 3,036 fortnights, 2 hours | +0.972018 → +0.968235 |            9.31% → 9.31% |            9,945 → 9,929 |               18 → 18 |               2 → 2 |

At one hour, 20 weekly starts gained more and 111 gained less. Mean weekly drawdown fell from 3.912% to 3.909%. In 35 fixed, non-overlapping weeks with the wider starting screen, completed cycles rose from 47 to 48, with nine idle weeks and no losing cycles for either version. In 17 fixed fortnights both completed 46 cycles with two idle sessions and no losing cycles. The wider hourly weekly tests without the initial 5% screen include 24 losing cycles in each version, all arising from the same purchase hour.

### Reduced sale liquidity

In the historical matched cohorts, the largest drawdown at 15% and 20% of sale liquidity fell from 23.01% to 21.01% for both horizons. At 15% depth, 3,057 of 3,541 weekly starts and 2,639 of 3,036 fortnight starts ended holding DAI for both versions. There were 74 losing completed cycles in weekly tests and 78 in fortnight tests. At 25% depth, one additional weekly cycle closed at a loss and one fewer start was left holding DAI. Maximum drawdown stayed at 21.01%.

The following scenarios all use the latest **seven-day** replay with one-hour fills. A cash shortfall excludes the value of any DAI still in the wallet. Peak-to-trough drawdown credits only the executable amount of inventory under the guard rules and may give a blocked sale zero credit. A partial sale can improve that measure while leaving more DAI at risk.

| Sale depth | Cash change in XOR v6 → v7 |  Unsold DAI v6 → v7 | Drawdown v6 → v7 |
| ---------- | -------------------------: | ------------------: | ---------------: |
| 50%        |      −0.292706 → −0.315616 |               0 → 0 |    4.70% → 5.00% |
| 25%        |      −0.942755 → −0.810067 | 2.704338 → 2.817656 |  21.01% → 10.18% |
| 20%        |      −1.079891 → −1.102212 | 3.268401 → 3.921428 |  21.01% → 11.92% |
| 15%        |      −1.360262 → −1.402081 | 4.481072 → 5.055952 |  21.01% → 14.69% |
| 14%        |      −1.416445 → −1.461549 | 4.724101 → 5.280844 |  21.01% → 22.01% |

In the latest fortnight at 14% sale depth both versions reached **24.01% drawdown** and retained 6.813850 DAI. At 15% depth the new version finished with no DAI and a net gain of only 0.012620 XOR. The modeled risk allowance cannot cap losses when liquidity disappears.

### Network fee sensitivity

The [fee test](../../tests/unit/features/bot-trading/smart-v7.spec.ts) replays the latest week and fortnight with ordinary depth, 0.5% slippage and each of five execution delays. It moves both network fees together from 90% to 110% of the observation in 0.1 percentage point steps, rounding up per swap. This gives 1,005 cases per horizon. Each case uses the same underlying prices. Counts across this grid cannot estimate the probability of a loss.

| Horizon | More net XOR | Same | Less net XOR | Losing cases v6 → v7 |
| ------- | -----------: | ---: | -----------: | -------------------: |
| 7 days  |          142 |  863 |            0 |            455 → 455 |
| 14 days |          271 |  608 |          126 |                0 → 0 |

With one-hour fills and 2% higher fees an earlier prototype bought and missed its 0.25% target. It lost 0.283833 XOR. The final check includes the profit target and fee reserve in the bid, skips that purchase and earns 0.008263 XOR in this scenario. That tighter bid also forgoes the extra trade at 15 and 30 minutes with ordinary fees. Both versions lose 0.279676 XOR in the weekly replay with 10% higher fees. Even lower fees can produce a loss by admitting a different purchase.

With a network fee of 0.125025765737134158 XOR and 1% slippage per swap, both versions skipped the latest week. In the higher-cost historical weekly cohort at one hour each had 1,238 idle starts and 66 losing cycles across six distinct purchase hours. These samples informed design and selection. Future results may be materially worse.

## Reproduction

The [finalized hourly observation and fee quote](../../tests/fixtures/bot-trading/xorDaiSmartSix20261216.json) and [captured history](bots-smart-six-hour.json) are the same as for v6. The latest close used finalized SORA v2 block 28,740,828. The study applies the fee quote at block 28,740,860 to all ordinary fills. Each swap pays 0.100020612589707326 XOR, with a 0.6% pool charge on purchases and 0.600000000000000018% on sales. Actual fees and routes can change.

Use Node 26 and the pinned Yarn release. These commands read local fixtures.

```sh
yarn tsx scripts/bots/super-smart-compare.ts --smart-seven > comparison.csv
yarn tsx scripts/bots/smart-timing.ts --smart-seven > timing.csv
yarn vitest run --project unit tests/unit/features/bot-trading/smart-{v7,weekly-bound}.spec.ts
```

## Local verification

All four bot test groups passed with 5,528 tests across 200 suites. The final 17-test v7 suite passed again after adding five fee sensitivity tests. The 35 script tests, 13 translation checks, focused ESLint, formatting and whitespace checks passed. The scoped TypeScript check still reports 599 pre-existing diagnostics with no new diagnostic locations or codes. The two new review strings are present in all 31 locales. Specialist review of ancient-script translations remains outstanding.

The static production build passed the feature parity check with 830 reachable modules, 45 route fragments and five required page bindings. In an isolated Chromium session, the built Bots page selected Smart at 1,440 pixels, accepted Buy the dip, switched back to Smart and opened wallet connection at 390 pixels. The page fit both viewport widths. The browser logged zero warnings and zero errors. No wallet was connected and no public release was made.
