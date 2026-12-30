# Smart on XOR/DAI with smaller orders under stress

**Local candidate, 16 December 2026 through 03:00 UTC.** A fresh seven-day replay of 10 XOR closed two profitable purchases, up from one with [Smart v5](bots-smart-v5-2026-12-16.md). Net gain rose from 0.012264 to 0.096916 XOR. The largest weekly drawdown with a two-hour execution delay fell from 24.04% to 9.73%. These are different measurements. Drawdown in the latest seven days rose slightly, and a separate liquidity shock still produced 23.01% drawdown.

## What changed for users

The [Bots page](../../src/features/bot-trading/pages/BotsPage.vue) still offers one Smart option and 11 manual strategies. New Smart reviews use `smart-v6`. Existing approvals keep their rules and limits. The user reviews the account, 14-day expiry, costs and order limits before authorizing a live session. The 10 XOR allocation includes 2 XOR reserved for network fees. The default base is 2 XOR and the maximum is 3 XOR. The ordinary impact ceiling cannot exceed 5%. Sales remain limited to 5%. All changes are local. No wallet signed a transaction during this study.

## Recent results

The [execution study](bots-smart-v6-timing.csv) uses hourly signals, observed subsequent pool reserves, both network fees, both direction-specific pool fees and 0.5% adverse slippage per swap. Each row below starts flat, uses normal liquidity, and ends with no DAI. The ordinary impact cap for these matched starts was 4%.

| Period and fill delay                | Swaps v5 → v6 |       Net XOR v5 → v6 | Maximum drawdown v5 → v6 |
| ------------------------------------ | ------------: | --------------------: | -----------------------: |
| Seven days, 15 minutes               |         2 → 4 | +0.012264 → +0.096916 |            3.11% → 3.13% |
| Seven days, 30 or 45 minutes         |         2 → 2 | +0.012264 → +0.012264 |            3.11% → 3.11% |
| Seven days, 60 or 120 minutes        |         2 → 4 | +0.012264 → +0.096916 |            3.11% → 3.13% |
| Fourteen days, 15, 60 or 120 minutes |       14 → 14 | +2.049518 → +2.049518 |            3.56% → 3.56% |
| Fourteen days, 30 minutes            |       12 → 12 | +1.991110 → +1.991110 |            3.56% → 3.56% |
| Fourteen days, 45 minutes            |       10 → 10 | +2.160859 → +2.160859 |            3.65% → 3.65% |

The seven-day test gives the bot a seven-day deadline. The product runs a 14-day session. In the second week of the 14-day replay, both versions made six swaps and realized another 0.162282 XOR at a one-hour delay. They had already accumulated gains in week one, which changed sizing. Starting flat for seven days yielded different orders. The short replay's improvement did not carry over to the full fortnight.

The two weekly cycles earned 0.012264 and 0.084652 XOR after costs. The four swaps paid 0.400082 XOR in network fees and 0.051281 XOR in pool fees. These are already included in the result. A six-swap prototype gained more at ordinary depth but raised the weekly drawdown from 21.01% to 25.01% when only a quarter of sale liquidity remained. The selected version rejects that extra opening. No partial sale counts as a completed cycle.

## Decisions before and after an order

The [order and quote rules](../../src/features/bot-trading/quote-target.ts) use fixed-point integers. The [replay](../../src/features/bot-trading/quant-loop.ts) and [live engine](../../src/features/bot-trading/engine.ts) size the purchase before seeing the fill. The existing peak-equity check, fee reserve, DAI inventory limit, slippage bounds and fresh execution checks remain in force.

1. **Opening size.** Let `i` be estimated buy impact in basis points for the proposed opening. In a constant product pool this estimates the fraction of the DAI reserve removed. At 15% of signal depth, a 5% impact sale can use at most 1/19 of that reduced reserve. Two such portions would cover at most 3,000/19 basis points of the original reserve at unchanged price. If `19 × i > 3,000`, a falling market can cut an enlarged opening to 110% of base. The 24-hour decline must reach twice the round-trip pool and slippage allowance, and delay risk must reach a third of that allowance. This is a sizing estimate. Each real sale still needs an independent executable quote.
2. **Tail risk.** Smart estimates downside from the five largest two-hour drops over 48 hours, counting positive returns as zero. On a base repeat with a 25% buffer, at least 4% estimated maximum-order impact, at least 15% downside and a daily decline of at least 10%, it uses 97.5% of the base if downside plus impact reaches 25%. On May 30 the smaller lot kept a sale inside the 5% ceiling. Drawdown in the previously worst week fell to 6.55%. A separate opening check rejects severe jumps when the sustained daily high cannot cover principal and fees within the measured downside allowance. This avoided a stranded March position at the cost of one extra idle start in each delayed cohort.
3. **Repeat bids.** A settled gain above zero and below 10% of base can qualify a 10% to under 15% dip for a comparison with the immediately preceding complete window. Both windows must pass the volatility checks. The previous window must have recovered against both prior days and have non-falling price runs. Smart retains current cash, liquidity and costs and the worse delay and downside estimates. It cannot search older windows. For a base repeat with more than 24 and at most 48 hours left, the recovery estimate uses the lowest of the sustained daily high, the second sustained daily high, the hourly upper quartile and the upper quartile of distinct price runs. Consecutive identical prices count once in the last measure. The estimate is discounted by round-trip costs, twice the signal's maximum-order impact and delay risk. The minimum purchase output must cover costs at both the discounted estimate and the signal close. The existing hard minimum still applies.
4. **Selling a repeat.** On the faster schedule a base repeat opened with more than 72 and at most 96 hours left and positive prior gains below 10% can take a 0.5% net gain after 24 hours. The profit amount rounds up. Earlier lower settlement targets keep priority. A verified purchase block supplies the age. A failed sale increases the cash required on retry without moving the position into a different profit tier. An incomplete live receipt remains pending.

These choices follow the risk versus growth trade-off studied by [Busseti, Ryu and Boyd](https://web.stanford.edu/~boyd/papers/kelly.html) and the treatment of execution costs in constant product pools by [Cartea, Drissi and Monga](https://arxiv.org/abs/2307.03499). The thresholds are empirical. Neither paper establishes a performance or drawdown guarantee for this strategy.

## Historical comparisons

The [160-row comparison](bots-smart-v6-2026-12-16.csv) includes all starts, fixed windows and matched hourly starts. The table uses the `quote5` cohorts, where both sides of the initial maximum-size quote fit 5%. Each session starts with 10 XOR. Mean cash gain excludes unsold DAI. Drawdown uses the existing [liquidation marks](../bots-guarded-liquidation.md). A blocked quote can give a lot zero credit.

| Matched starts at ordinary cost  |  Mean net XOR v5 → v6 | Worst drawdown v5 → v6 | Completed cycles v5 → v6 | Losing cycles v5 → v6 | Idle starts v5 → v6 |
| -------------------------------- | --------------------: | ---------------------: | -----------------------: | --------------------: | ------------------: |
| 3,541 weeks, one-hour delay      | +0.415985 → +0.413787 |          9.31% → 9.31% |            5,779 → 5,789 |                 0 → 0 |           193 → 193 |
| 3,541 weeks, two-hour delay      | +0.383673 → +0.384597 |         24.04% → 9.73% |            5,649 → 5,659 |               79 → 79 |           206 → 207 |
| 3,036 fortnights, one-hour delay | +1.029195 → +1.026555 |          9.31% → 9.31% |          10,501 → 10,501 |                 0 → 0 |               1 → 1 |
| 3,036 fortnights, two-hour delay | +0.970827 → +0.972017 |         24.04% → 9.31% |            9,944 → 9,945 |               18 → 18 |               1 → 2 |

In the ordinary weekly comparison, 10 starts gained more XOR and 118 gained less. Smaller initial purchases reduced gains in a November rebound. Mean weekly drawdown fell from 3.914% to 3.912% at one hour and from 4.838% to 4.104% at two hours. In the 35 fixed non-overlapping weeks there was one additional profitable cycle, nine idle weeks in each version and no losing cycles. The 17 fixed fortnights were unchanged. The fixed rows use the wider initial screening convention.

**Liquidity and fees still matter.** At only 15% sale depth the maximum across both ordinary cohorts fell from 24.51% to 23.01%. The new strategy still ended 3,057 of 3,541 weeks and 2,639 of 3,036 fortnights holding DAI. Weekly losing cycles fell from 142 to 74 and fortnight losses from 116 to 78. Much of this difference stems from the same November decline. At 50% sale depth the latest weekly replay lost 0.292706 XOR. At 25% it ended with 2.704338 DAI and a cash shortfall of 0.942755 XOR. No claim of loss-free trading is justified.

With 0.125025765737134158 XOR per network transaction and 1% slippage, both versions skipped the latest seven days. Both had 66 losing cycles and 1,238 idle starts in the higher-cost one-hour weekly cohort. Historical windows overlap and informed development. They cannot establish independent forward performance or predict live fills.

## Reproduction and evidence

Use Node 26 with the repository's pinned Yarn. Both commands read local data. The timing run includes 15 rolling fortnight endpoints and full depth grids at the final three weekly and fortnight endpoints.

```sh
yarn tsx scripts/bots/super-smart-compare.ts --smart-six > comparison.csv
yarn tsx scripts/bots/smart-timing.ts --smart-six > timing.csv
```

The additional [Pi page](bots-smart-six-hour.json) and [fixture](../../tests/fixtures/bot-trading/xorDaiSmartSix20261216.json) are pinned by SHA-256. The last close used finalized SORA v2 block 28,740,828. The seven-asset archive matched the previous 1,007 hourly observations. A read-only fee query at block 28,740,860 returned 0.100020612589707326 XOR per swap, a 0.6% purchase fee and a 0.600000000000000018% sale fee. The study applies this quote throughout. Actual past and future fees can differ.

## Local verification

The production build and static feature parity checks passed with 830 reachable modules, 45 route fragments and five required page bindings. In an isolated Chromium session the built Bots page showed Smart by default at 1,440 pixels, offered Buy the dip as a manual choice and opened wallet connection from Start auto trading at 390 pixels. The mobile page fit the viewport. The browser reported no console warnings or errors. The wallet was left disconnected.

All 5,478 bot tests across 198 suites, 32 script tests and 13 translation checks passed. Focused ESLint and whitespace checks passed. The scoped TypeScript comparison still produced 599 existing diagnostics, with no new error locations or codes against the previous baseline. This was a local build check. No production origin changed.
