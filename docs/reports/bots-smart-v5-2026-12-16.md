# Smart on XOR/DAI under different execution delays

**Local candidate, 16 December 2026.** Smart v5 finished the 14-day replay through 02:00 UTC with **12.049518 XOR** from a 10 XOR starting balance, after 14 swaps. [Smart v4](bots-smart-v4-2026-12-16.md) finished the same replay with 11.786096 XOR after eight swaps. Maximum drawdown fell from 4.04% to 3.56%. Both sold all DAI and closed every round trip at a gain. At the previous 01:00 UTC endpoint the two versions tied at 14 swaps and +2.049518 XOR. The latest seven days alone still gave just two swaps and +0.012264 XOR.

The largest gains came from faster fills. At a 15-minute delay the new rules raised drawdown from 3.13% to 3.56%. With only 14% of normal exit liquidity, v5 stranded DAI that v4 managed to sell. The backtest does not establish profitability, a limit on drawdown or an advantage on new data.

## What a user reviews

The [Bots page](../../src/features/bot-trading/pages/BotsPage.vue) offers one Smart strategy and 11 manual choices. Start auto trading opens wallet connection or prepares a review. Users confirm the account, order limits, fees and expiry before live trading. A fresh Smart review uses `smart-v5`. Earlier approvals retain their version and limits. The 14-day session allocates 10 XOR including a 2 XOR fee reserve, with a 2 XOR base order and a 3 XOR ceiling. The latest matched review uses a 4% ordinary price impact limit. Sales can use up to 5%. The maximum stays at 5% even if the previous simulation observed larger impacts.

## Recent execution study

The [880 scenario rows](bots-smart-v5-timing.csv) use the same hourly signals and a subsequent sampled pool. Orders are sized before seeing the fill. Quarter-hour observations supply actual reserves at 15, 30 and 45 minutes. An hourly fill uses the next close. The two-hour case adds a further close of delay. Smart still evaluates once per completed hour. These experiments measure timing sensitivity without granting more frequent signing or counting an unfilled bid.

The table shows the last 14 days through 02:00 UTC at normal depth. Both versions pay the same direction-specific pool fees, 0.100020612589707326 XOR per swap and a 0.5% adverse move on each execution.

| Delay | Swaps v4 → v5 | Net XOR v4 → v5 | Maximum drawdown v4 → v5 |
| --- | ---: | ---: | ---: |
| 15 minutes | 4 → 14 | +0.995471 → +2.049518 | 3.13% → 3.56% |
| 30 minutes | 6 → 12 | +1.040477 → +1.991110 | 3.37% → 3.56% |
| 45 minutes | 8 → 10 | +1.221907 → +2.160859 | 3.57% → 3.65% |
| 60 minutes | 8 → 14 | +1.786096 → +2.049518 | 4.04% → 3.56% |
| 120 minutes | 8 → 14 | +1.786096 → +2.049518 | 4.04% → 3.56% |

The 60-minute v5 run paid 1.400289 XOR in network fees and 0.245612 XOR in pool fees. Its largest modeled impact was 2.78%. Seven purchases and seven sales made seven complete round trips. All quantities and fee totals reconcile in integer token units. With zero realized slippage and the same admission rules, both versions completed seven trips and netted +2.070027 and +2.280639 XOR respectively.

The 1,393 consecutive quarter-hour observations cover 1 December at 14:00 UTC through 16 December at 02:00 UTC. They support 14 adjacent hourly starts for 336-observation windows. Across those starts and five delays, v5 traded more and earned more in 44 of 70 matched comparisons. The remaining 26 tied. The equal-weight average rose from 8.74 to 12.37 swaps and from +1.577130 to +2.047590 XOR. At 60 minutes only the last start improved. These windows almost entirely overlap.

## Decision rules

The [strategy math](../../src/features/bot-trading/quote-target.ts) uses integer ratios. The [common Smart rules](../bots-quant-loop.md#smart) still govern sizing, the fee reserve, price impact, the peak-equity stress check and expiry. The tradeoff between liquidity costs and price risk is discussed by [Cartea, Drissi and Monga](https://arxiv.org/abs/2307.03499). The following rules are specific to this implementation.

1. **Opening size.** When an observation rolls off, repeated prices can move the hourly upper quartile even with no change in spot. In the newest replay, recovery room dropped from 12.22% to 9.67% across the old 10% threshold. The new fallback uses the smallest existing increase, 115% of base. For proposed order A, current price P, hourly upper quartile Q and both network fees F, it requires `(Q − P) × A ≥ P × F`. The quiet-market, fee and median checks still apply. Distinct price runs and sustained highs on two days must each show 20% recovery room. Spot must have recovered against both 24 and 48 hours ago. The downside tail, estimated delay loss and maximum-order impact are limited to 5%, 1% and 3%. The actual increased buy must fit 2.5% and all other entry checks. This changed the latest opening from 2 to 2.30 XOR. The extra exposure matters if liquidity vanishes.
2. **Repeat purchases.** A large dip can lower the recovery benchmark as a purchase becomes affordable. A repeat can use the immediately preceding 168-hour reference if realized gains cover half the base, estimated maximum-order impact is at most 3% and the decline covers both pool rates and slippage allowances but stays below 15%. Both windows must have valid, unblocked signals, no crash and a downside tail below 15%. Smart uses the current budget, the larger estimated delay loss and a fresh execution quote. It never scans older windows for a better price. Only a repeat after selling out needs 169 consecutive closes. An opening and an outstanding position need 168.
3. **Taking a recovery.** A base repeat backed by less than 30% of its principal in gains can take 9% net after 12 hours. A repeat backed by less than 10% and opened with more than four and at most seven days remaining can take 2.5% from hour 18 until hour 24. Both fees count, fractional units round up and lower existing targets retain priority. Earlier approvals retain their targets.
4. **Partial sales.** For a blocked first position with H DAI and full impact rounded up to i basis points, the sale capacity is `floor(H × (10000 − i) / (19 × i))`. Smart can initially sell up to two thirds. When this is smaller than half, it can divide the remainder once more. A second partial sale q cannot exceed half the remaining H. It must satisfy `19 × i × (H − q) ≤ (10000 − i) × H + i × q`. This checks whether the last portion would fit the estimated post-sale pool, including integer rounding. Each actual sale still needs a fresh quote, its own fee, a separate hour and the original cumulative and per-sale floors. Critical warnings still block execution. A stressed sale ends purchases for that session. See [liquidation and valuation](../bots-guarded-liquidation.md).

The controller refreshes history when a full sale changes the required count. A partial sale waits for the next eligible close without incorrectly pausing the session. Paper orders expire with their signal hour. Paper and replay purchases check the full quoted DAI amount before slippage against the sale cap. For a live v5 purchase, its verified inclusion block supplies the age used for exit targets, including after delayed recovery. Missing time evidence keeps the receipt pending. Local cooldown and the original expiry remain separate.

## Thin liquidity

These tests scale both pool reserves for sales only. The entry signal has no knowledge of the shock. The immediate comparison is the latest 14-day window with a one-hour delay. Net XOR excludes the value of any remaining DAI.

| Sale depth | Net cash XOR v4 → v5 | Drawdown v4 → v5 | DAI left by v5 |
| --- | ---: | ---: | ---: |
| 50% | +0.811504 → +0.931933 | 3.45% → 3.84% | 0 |
| 25% | +0.585482 → +0.669225 | 9.78% → 11.55% | 0 |
| 20% | +0.364281 → +0.417132 | 11.24% → 14.23% | 0 |
| 15% | +0.263118 → +0.012620 | 21.01% → 16.93% | 0 |
| 14% | +0.010462 → −0.965289 | 21.01% → 24.01% | 3.406925 |

At each integer depth from 15% through 25%, v5 closed profitably at all five delays. The 15% case left little margin after four network fees. At 14% all five v5 runs ended with DAI remaining. Cash shortfall alone cannot measure total wealth. For comparison, at the preceding 01:00 endpoint with 15% depth, v4 still held 3.252469 DAI and its modeled drawdown reached 24.01%. Splitting a sale never increases the count of completed round trips.

A historical replay puts previously sold DAI ahead of the remaining balance on the pool curve. A paper order does not change the real pool. Its next unmodified SDK quote can still breach 5%, including in the 15% scenario. In a live session prices, fees and competing orders can change before settlement. A stopped or expired session can leave the user holding DAI. The 8% entry stress budget cannot guarantee an exit or cap losses.

## Longer history

The [160 cohort rows](bots-smart-v5-2026-12-16.csv) retain the v4 comparison endpoint at 01:00 UTC. The March–September and November–December panels have 4,872 and 1,008 hours respectively. No interpolation bridges the gap. Each run resets the wallet. The table uses the `quote5` screen, which requires both initial maximum-size quotes to fit 5%. Reported losses count completed round trips. Idle means no fills.

| Window and delay | Starts | Trips v4 → v5 | Losing trips | Unsold sessions | Idle sessions | Mean net cash XOR | Worst drawdown |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 7 days, 1 hour | 3,541 | 5,775 → 5,777 | 0 → 0 | 0 → 0 | 195 → 195 | 0.415854 → 0.415978 | 9.31% → 9.31% |
| 7 days, 2 hours | 3,541 | 5,641 → 5,647 | 92 → 79 | 6 → 1 | 208 → 208 | 0.378293 → 0.383666 | 24.04% → 24.04% |
| 14 days, 1 hour | 3,036 | 10,491 → 10,491 | 0 → 0 | 0 → 0 | 1 → 1 | 1.027212 → 1.027966 | 9.31% → 9.31% |
| 14 days, 2 hours | 3,036 | 9,907 → 9,936 | 64 → 18 | 10 → 1 | 1 → 1 | 0.950226 → 0.969634 | 24.04% → 24.04% |

At the usual one-hour delay, 48 of 3,036 fortnight starts gained cash and the others tied. With two-hour execution, 207 improved and 12 worsened. The 18 losing round trips trace to only two distinct purchase hours. The 35 non-overlapping weeks still contained nine idle weeks and 46 trips. The 17 disjoint fortnights still contained two idle fortnights. The fixed panels include starts outside the launch quote screen.

Higher costs of 0.125025765737134158 XOR per swap and 1% slippage still produced ten losing round trips and 568 idle starts in 3,036 one-hour-delay fortnights. At 20% exit depth and ordinary fees, unsold fortnights fell from 2,040 to 1,914 but closed losing trips rose from 250 to 282 and mean cash change stayed negative at −0.889104 XOR. There is no evidence of reliable gains under sustained shallow liquidity.

The same prices informed development and evaluation. The adjacent starts repeatedly count the same events. [Bailey and colleagues](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf) explain the risk of selecting rules on historical results. Independent assessment needs newly observed data under frozen rules.

## Reproduce locally

Use Node 26 and the repository's pinned Yarn. Both commands read local fixtures without contacting a wallet or network.

```sh
yarn tsx scripts/bots/super-smart-compare.ts --smart-delay > comparison.csv
yarn tsx scripts/bots/smart-timing.ts > timing.csv
```

The [additional Pi page](bots-smart-timing-hour.json) is pinned by SHA-256. Its XOR/DAI reserves, previous block, chain and close match the [timing fixture](../../tests/fixtures/bot-trading/xorDaiSmartTiming20261216.json). The last SORA v2 close used block 28,740,352, bracketed by successive block timestamps. The preceding 1,007 hourly observations agreed with the overlapping archive. The unsigned fee estimate at finalized block 28,740,385 gave pool rates of 0.6% on purchase and 0.600000000000000019% on sale. Those rates are held constant across the model. The [quarter-hour loader](../../scripts/bots/smart-intrahour.ts) verifies segment continuity and expanded pair hashes. The replay checks all overlapping hourly reserves and rejects missing intermediate observations.

## Local checks

The production build passed static feature checks for 830 reachable modules, 45 route fragments and five required page bindings. In an isolated Chrome session, the built Bots page showed Smart and the 5% ceiling at 1440 and 390 pixels. Selecting Buy the dip changed the strategy. Returning to Smart and pressing Start auto trading opened wallet selection. External connections were deliberately blocked, so node and market errors were expected. The browser check ended before wallet connection. Approval and settlement tests used mocks.

All 197 bot suites passed across four shards, covering 5,438 tests. A focused run including an additional one-unit DAI cap regression passed all 83 tests. All 28 script tests and 13 translation checks passed. The new terms are present in 31 catalogs without independent native-speaker review. The scoped TypeScript check still reports 599 diagnostics at the same baseline locations. The modified files passed targeted lint checks and the working tree passed the whitespace check. No public deployment, wallet signature or live trade was performed.
