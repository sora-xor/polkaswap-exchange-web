# Super Smart on XOR → DAI when prices repeat

Historical comparison. The [subsequent study of sustained prices](bots-xor-dai-super-smart-duration.md) uses this policy as its control.

**15 December 2026, 17:00 Tokyo time.** A 1 XOR order went from no activity to two profitable round trips in the latest 14-day replay. With 2 XOR per order the result stayed at five profitable round trips and **+1.573213 XOR**. Over the longer history, most starts were unchanged. Higher costs, delayed fills and even a change of starting hour produced losses.

This is an opt-in **paper** strategy. Choose **Bots → Try a strategy → XOR → DAI → Super Smart** or select the preset in Strategy Studio. Smart remains the default. Existing Super Smart paper bots use the revised policy. The simulated fees below are costs to the simulated user. No network revenue is generated.

## What changed in the latest 14 days

Both versions used the 336 hourly closes from 1 December 09:00 through 15 December 08:00 UTC. “Prior” means the [preceding Super Smart rules](bots-xor-dai-super-smart-next.md). The amounts are changes from 10 virtual XOR after modeled fees, slippage and pool impact. All twelve prior and revised replays finished with zero DAI.

| Fixed order | Costs    | Trips, prior → revised | Revised losing sales | Prior net XOR | Revised net XOR | Revised drawdown |
| ----------- | -------- | ---------------------: | -------------------: | ------------: | --------------: | ---------------: |
| 1 XOR       | Standard |                  0 → 2 |                    0 |             0 |       +0.561961 |            2.40% |
| 2 XOR       | Standard |                  5 → 5 |                    0 |     +1.573213 |       +1.573213 |            3.13% |
| 3 XOR       | Standard |                  5 → 5 |                    0 |     +2.515610 |       +2.515610 |            4.18% |
| 1 XOR       | Higher   |                  0 → 0 |                    0 |             0 |               0 |               0% |
| 2 XOR       | Higher   |                  2 → 2 |                    0 |     +1.249284 |       +1.249284 |            3.82% |
| 3 XOR       | Higher   |                  4 → 4 |                    1 |     +1.884823 |       +1.884823 |            4.96% |

The revised strategy’s 1 XOR purchases filled on 1 December at 10:00 and 2 December at 21:00 UTC. The respective sales on 2 December at 09:00 and 5 December at 02:00 earned 0.370630 and 0.191330 XOR net. Those four swaps cost 0.400082 XOR in network fees alone. Smart already recovered both opportunities. At 2 XOR, Smart earned 1.572509 in four trips. The fifth Super Smart trade added only 0.000704 XOR. A fresh seven-day run at 2 XOR made one trip and +0.012264 XOR. At 3 XOR with higher costs the seven-day run lost 0.458785 XOR.

Moving the cutoff back an hour at a time through the preceding 24 hours gave 25 highly overlapping fortnights. With 1 XOR and standard costs, profitable starts went from 10 to 25 and total sales from 20 to 50. These replays mostly count the same two events. At 2 XOR the standard results tied on all 25 cutoffs. With higher costs the mean at 2 XOR **fell** from +1.310290 to +1.304073. With higher costs the 1 XOR runs all stayed idle.

## How the bid works

In the most recent six weeks, 801 of 1,007 successive closes were identical. The first historical panel had 2,683 repeats in 4,871 transitions. Repetition tells us how long a price lasted. A price seen for ten hours can also dominate a simple quartile. Super Smart now checks both views.

Let $P$ be the completed hourly XOR prices per DAI, ending at the signal. The default lookback is 168 hours. Let $R(P)$ retain the first observation and then only prices different from their immediate predecessor. For example, $[a,a,b,b,a]$ gives $[a,b,a]$. A missing hour invalidates the history. Clocks, settlement deadlines and cooldowns still use elapsed time.

Write $Q_k(Z)$ for sorted element $\lfloor k(|Z|-1)/4\rfloor$ with zero-based indexing. Define $H=Q_3(P)$, $M=Q_2(R(P))$ and $U=Q_3(R(P))$. New checks require at least 24 runs. For a fixed order $O$, both network fees $F$ and previously settled net gains $B$, set $C=O+\max(F,\lceil 0.09O\rceil)$. A DAI bid covers $A$ at price $p$ when it supplies at least $\lceil A/p\rceil$ DAI in consistent base units. Coverage at a historical price is a screen. The actual exit still needs a separate quote.

| Decision                            | Additional rule                                                                                                                                                                                           |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opening                             | With more than 120 hours left, a daily high strictly below 112% of the low, zero extra cushion and $0.09O<F<0.25O$, another way to qualify is coverage of $C$ at $U$ and $C-\lfloor 0.05O\rfloor$ at $H$. |
| Repeat with more than 48 hours left | If $B\ge 0.60O$, $F\le 0.12O$ and the cushion is below 25%, another Recovery bid can cover $C$ at $H$ and $C+\lceil 0.10O\rceil$ at $M$. The other checks on repeats still apply.                         |
| Repeat in the final 48 hours        | When the close is below the close exactly 48 hours earlier, also require $C+\lceil 0.05O\rceil$ at $U$. The existing daily high, hourly quartile, market veto and final 12-hour cutoff remain in force.   |

The code uses integer comparisons and rounds required outputs up. Only completed observations enter the frozen signal. The fill uses a later pool and checks costs again. One order size, one open lot and one network fee budget apply across all bids. The strategy never increases an order to recoup losses.

## How many profitable trips were possible?

An offline dynamic program gives the best result achievable with knowledge of the entire price path. For a buy at hour $i$ and sale at $j$, let $g(i,j)$ be the exact positive gain after both legs. Exclude zero and negative gains. Define $V(k,j)$ as the most XOR earned through hour $j$ by exactly $k$ completed round trips. Use $V(0,j)=0$ and negative infinity for infeasible states. The first hour is reserved for a signal.

$$
V(k,j)=\max\left(V(k,j-1),\ \max_{1\le i<j,\ g(i,j)>0}\{V(k-1,i-1)+g(i,j)\}\right)
$$

One full lot can be open. The bound relaxes the entry, expiry and impact filters and respects the fee budget. At standard costs, 2 XOR orders gave the following upper bounds.

| Profitable trips |        1 |        2 |        3 |        4 |            5 |        6 | 7 or more  |
| ---------------- | -------: | -------: | -------: | -------: | -----------: | -------: | ---------- |
| Best gain in XOR | 0.878722 | 1.493499 | 1.560245 | 1.572509 | **1.573213** | 1.427923 | Infeasible |

A sixth profitable trip would have cost about 0.145291 XOR in forgone gains. The 1 XOR two-trip bound was +0.606371 versus +0.561961 realized in replay. At 2 XOR with higher costs the best two-trip result was +1.335041 versus +1.249284. The independent bound lives in a unit test. It has no path into trading decisions.

## Historical results at 2 XOR per order

The two fixed panels cover 1 March 01:00 through 20 September 00:00 and 2 November 13:00 through 14 December 12:00 UTC in 2026. No session crosses the missing interval. Each daily start receives fresh capital. History before the start can be used inside the same panel. Means include idle and losing sessions. A losing sale counts a completed round trip that failed to recover its full costs. An idle session has no fills. All rows here ended flat in DAI.

| Duration and costs | Starts | Trips, prior → revised | Losing sales | Losing sessions | Idle sessions | Mean net XOR per start |
| ------------------ | -----: | ---------------------: | -----------: | --------------: | ------------: | ---------------------: |
| 7 days, standard   |    233 |              375 → 372 |        4 → 2 |           0 → 0 |       15 → 15 |  +0.436283 → +0.437844 |
| 14 days, standard  |    219 |              687 → 688 |        3 → 2 |           0 → 0 |         0 → 0 |  +0.964796 → +0.966587 |
| 7 days, higher     |    233 |              213 → 213 |        3 → 3 |           3 → 3 |       88 → 88 |  +0.266383 → +0.266383 |
| 14 days, higher    |    219 |              449 → 448 |        2 → 1 |           1 → 1 |       30 → 30 |  +0.640832 → +0.641294 |

**Where the gain came from.** Five of 219 standard fortnights improved. The remaining 214 tied. Starts on 2 and 3 April each added a sale worth +0.070130 XOR. The 13 and 14 June starts each gained 0.111196 XOR with the same trade count. The 18 June start avoided a loss of 0.029552 XOR. All five fall inside the early development period. The later panel provided no incremental gain for these 2 XOR fortnights. The median stayed +0.933798, the worst start +0.001964 and the largest drawdown 9.78%. The worst individual sale lost about 0.415 XOR.

Four weekly starts improved, one fell behind by 0.095922 XOR on 3 May and 228 tied. Seven idle weeks had no profitable pair of fills even in hindsight under the last 12-hour entry cutoff. Five more had no such pair after the 168-close warm-up. The other three began on 14 July, 19 August and 10 November.

The [paired changes](bots-xor-dai-super-smart-events.csv) include all 15 daily starts whose measured outcomes changed across both cost schedules and all three sizes. The XOR columns show changes from starting capital. The 1 XOR gain in December affected one weekly start and no daily-start fortnight. At standard costs 1 XOR still had 76 idle fortnights, four losses after marking DAI and one open position. With 3 XOR the corresponding counts were zero, three and two. Larger orders also risk more capital.

## Sensitivity to timing

- **Non-overlapping periods.** Aligning to each panel end produced 17 separate fortnights. Both policies closed 56 lots with one losing sale. Mean gain rose from 1.028317 to 1.034858 XOR. Across 35 separate weeks, sales fell from 56 to 55. Four stayed idle and the mean rose from 0.442475 to 0.442912. Across all 196 pairs of daily calendar offsets for separate fortnights, 70 schedules improved and 126 tied. Of 49 weekly schedules, 21 improved and 28 tied. These reuse the same two price histories.
- **Every possible starting hour.** At standard costs, 5,210 overlapping fortnights gave 16,244 → 16,277 sales, 157 → 140 losing sales and mean gain of 0.948809 → 0.951116 XOR. Only 132 starts improved and two worsened. Ten ended in loss under each policy. The worst revised outcome was −0.385740 XOR. Across 5,546 weeks, 8,850 → 8,778 sales included 224 → 185 losing sales. Both policies had 86 losing and 338 idle weeks. At higher costs 17 hourly fortnight starts improved and 19 worsened, with three ending in DAI under both policies.
- **Execution lag.** Immediate quotes at the signal hour, a diagnostic only, produced nine losing fortnights and 19 losing weeks on the daily schedules. At two hours, 10 of 219 fortnights ended with open DAI, nine had less XOR in cash and five still lost after valuing the DAI. Doubling the lag also produced 15 losing weeks after valuation.
- **Variable delays.** In 128 paired simulations, each quote took one hour with 90% probability and two with 10%. One pending request blocked the next. Both versions shared draws by start, signal hour and seed. Orders arriving after the window were skipped. The revised version earned more across the 219 starts in 120 simulations and less in eight. The mean difference per start was +0.003105 XOR. Average losing sales fell from 5.07 to 4.38 per 219 starts. Both averaged 1.99 cash losses, 1.34 losses after valuation and 1.49 open positions. The delay distribution is an assumed stress scenario.
- **Impact limits.** Applying each earlier review’s impact limit to both policies left 191 comparable fortnights. With one-hour fills, mean improvement was +0.001319 XOR. With variable delays it was +0.002904. The [paired timing results](bots-xor-dai-super-smart-timing.csv) give totals across independent resets for each seed. The control uses the 20% comparison limit. Capped rows use prior reviews. Seed zero checks fixed one-hour fills and is excluded from all simulated averages. Cash excludes unsold DAI. Net includes its estimated liquidation value. The `prior_bad` and `final_bad` columns count losing sales.

## Research and model selection

This targeted review extends the [original literature discussion](bots-xor-dai-super-smart.md). Several sources are working papers. The assumptions and the experiments they motivated matter more here than performance figures from other assets.

- **Repeated observations.** Bandi and colleagues’ [Zeros](https://pubsonline.informs.org/doi/10.1287/mnsc.2019.3527) links stale prices to liquidity and distinguishes a zero return from no trading. [The Theory of Intrinsic Time](https://arxiv.org/abs/2406.07354) studies event-based clocks. These motivated keeping both hourly and price-change samples. A run boundary here is a change in a recorded reserve ratio. It makes no claim about volume or independent information.
- **Cost-aware decisions.** [Walk-forward bitcoin forecasting after transaction costs](https://arxiv.org/abs/2606.00060) tests converting forecasts into trades after costs. [Don’t Let MEV Slip](https://arxiv.org/abs/2309.13648) separates swap costs on two Uniswap pools. We priced actual order sizes, fixed network charges and both legs separately. Neither study calibrates SORA v2.
- **Order execution.** [Transient price impact](https://arxiv.org/abs/2601.03799) models impact that can persist after a trade. [An empirical study of AMM routing](https://arxiv.org/abs/2607.20762) compares executed routes against optimized alternatives on Ethereum. Here a recorded XYK pool determines each simulated fill. The simulation cannot recover intrahour routes, reactions to our own hypothetical trades or competition for liquidity. The delay tests expose part of this uncertainty.
- **Selling decisions.** [Data-based optimal stopping](https://arxiv.org/abs/1307.5976) requires assumptions about the time series. [Robust optimal stopping with regime switching](https://arxiv.org/abs/2411.06522) studies model uncertainty. We screened ten sale variants on the first 14 weeks. The two that looked most promising held rising first lots for a 3% gain. Across 135 later weekly starts, aggregate settled XOR fell by 2.14 and 8.78, leaving one and three open lots respectively. We kept the sale rules unchanged.
- **Uncertainty.** [Split conformal regression for time series](https://arxiv.org/abs/2609.33866) studies conditions for valid calibration. We have no evidence that these reserve series meet those conditions. A quartile describes past observations and supplies no probability of making a profit. [A review of 91 trading studies](https://arxiv.org/abs/2611.18934) highlights short evaluation periods, hidden costs and the importance of cutoffs. The two panels and the new hour are reported separately.

The entry search screened over 1,000 related settings, including move frequency, event quantiles, daily high persistence, recovery time, cost cushions and trend windows. Many yielded the same fills. An early rule allowing repeats after a 25% gain with more than 96 hours left and a 10% margin at the event upper quartile left nine lots open on the first 140 days. Total cash gain across those fortnightly starts fell from 153.866 to 117.585 XOR. We kept the higher settled-gain requirement and checked both distributions.

**How uncertain is the gain?** We followed the [stationary bootstrap](https://users.ssc.wisc.edu/~bhansen/718/Politis%20Romano.pdf) to resample paired daily differences separately inside each panel. For 20,000 replicates with seed 20261215, start at a random index, continue circularly and restart with probability one over the session length in days. The central 95% ranges for mean extra XOR were [0, 0.004092] per fortnight and [0, 0.003850] per week. Both include zero. These are descriptive ranges conditional on the chosen rules. [Data snooping in trading-rule evaluation](https://onlinelibrary.wiley.com/doi/10.1111/0022-1082.00163) explains why searching many alternatives can favor chance winners. The ranges have no selection adjustment. Previous revisions also used these markets. There is no untouched forward sample establishing an advantage.

## Accounting and reproduction

- Each start has 10 virtual XOR including a 2 XOR network budget. Standard costs are 0.100020612589707326 XOR per leg, 0.6% pool fee on XOR and 0.5% slippage on output. Higher costs use 0.125025765737134158 XOR per leg and 1% slippage. The pool fee stays fixed. These are scenarios. The historical quotes do not establish current fees.
- SORA v2 reserve snapshots came from the [Pi indexer](https://pi.soramitsu.io/graphql). The rules were frozen before the 08:00 UTC extension. All 20 overlapping closes across seven assets matched the previous capture. The [new fixture](../../tests/fixtures/bot-trading/xorDaiSuperEvents20261215.json) records the response digest and block 28,731,825. The new hour shifted the start but supplied no new sale. It cannot independently validate the model.
- An independent ledger at the preceding 07:00 UTC cutoff matched 3,726 session records and 60 summaries. A separate simulation of the paper engine checked 132,526 decisions on SDK quotes including 1,615 fills. SDK and conservative integer replay can differ by base units. The timing simulations use SDK quotes.
- **Open-lot valuation.** For a verified direct XOR → DAI XYK quote, the SDK’s no-impact amount already deducts the input fee. Using gross XOR overstated the mark. Running Super Smart paper bots now use the matching net input when all route and fee metadata agree. With the same reviewed sell impact, the 11 December 16:00 UTC example on an isolated 10 XOR balance changed from 10.013988537114669914 to 10.000704358540905407. The direct SDK reverse quote gave 10.000704358540905408. The check covered 4,032 archived quotes. The displayed mark still depends on reviewed sell costs. Unverified routes retain the previous behavior. This correction changes no settled proceeds.
- Run the offline regression suite below. It checks bid boundaries, chronology, exact fixed-size replays, adverse future paths, the hindsight bound, daily totals, separate periods and paper marks. The two CSV files record additional research comparisons. Overlapping results cannot be compounded into a single wallet return.

```sh
yarn vitest run --config vitest.config.mjs --project unit tests/unit/features/bot-trading/{quote-target,quant-round-trip,market}.spec.ts
```
