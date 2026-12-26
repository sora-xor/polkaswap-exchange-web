# Super Smart · Dynamic for XOR/DAI — weekly losses and repeat orders

**15 December 2026, 12:00 UTC (21:00 Tokyo).** At the 2 XOR base and standard costs, the revised strategy reduced losing sales from **82 to 13** in 5,546 overlapping weekly simulations. It closed 116 more round trips, with 12 more idle weeks. The latest 14 days ended at **11.942729 XOR** from 10 XOR. The extra 0.006086 XOR came from sizing. The bot made the same six round trips.

Start a fresh review in **Bots → Try a strategy → XOR → DAI → Super Smart · Dynamic** or in Strategy Studio. The link ID stays `super-smart-flex` and new paper reviews store `super-smart-pulse`. Saved sessions keep their original rules, including [the previous version](bots-xor-dai-super-smart-edge.md), `super-smart-edge`. Smart is still the default and fixed Super Smart is unchanged. These paper trades paid no real network fees. Gains in XOR can coincide with losses in DAI.

## Where the 82 losses went

The [trade reconciliation](bots-xor-dai-super-smart-pulse-losses.csv) matches each previous loss to the same purchase hour in the same session. Repeated starts often produce the same purchase. The original 82 losses arose from eight market hours. The remaining 13 came from two. No revised loss came from a new purchase and neither version left any DAI open in this comparison.

| Original purchase, UTC | Became profitable | Purchase skipped | Still lost |
| ---------------------- | ----------------: | ---------------: | ---------: |
| 19 March, 11:00        |                 4 |                0 |          0 |
| 8 May, 08:00           |                21 |                0 |          0 |
| 22 May, 08:00          |                 4 |                0 |         11 |
| 11 June, 04:00         |                 3 |                0 |          0 |
| 6 July, 13:00          |                 0 |                5 |          0 |
| 28 July, 07:00         |                 0 |                6 |          0 |
| 22 August, 02:00       |                 0 |               22 |          0 |
| 13 November, 13:00     |                 4 |                0 |          2 |
| **Total**              |            **36** |           **33** |     **13** |

The May 8 repeats had already earned 0.78633 XOR before committing another 2 XOR. The revised sell target accepted a profitable quote after 29 hours. On August 22 the price-change quartile suggested a recovery that the hourly prices did not support. Skipping that entry also cost two profitable sales.

The [activity ledger](bots-xor-dai-super-smart-pulse-activity.csv) shows 197 new weekly purchases and 81 removed. One opportunity on 31 May accounts for 119 additions. The [March–September panel](bots-xor-dai-super-smart-pulse-panels.csv) contributed all 116 net additional weekly trips. The November–December panel had unchanged frequency and four fewer losses.

### How much inactivity was avoidable?

We compared each idle session and each remaining losing week against [an optimistic one-trip calculation](bots-xor-dai-super-smart-pulse-opportunity.csv). We tried every permitted purchase hour and every later sale, ignoring the signal and impact gates. We priced the two possible opening sizes exactly. We also allowed any size up to 3 XOR using the continuous constant-product upper bound below.

- 24 previously active weeks became idle. In 17 of those weeks, even the optimistic calculation could not find a profitable round trip. Seven had a profitable opportunity with hindsight.
- 12 previously idle weeks became active. The net change was 336 to 348 idle starts.
- Of the 348 idle starts, 182 had no profitable opportunity under that upper bound. Of the 13 still losing, 12 had an earlier or later profitable opportunity. Knowing those times required future data.

## Results after costs

The [session table](bots-xor-dai-super-smart-pulse-sessions.csv) resets 10 XOR for each start, including 2 reserved for network fees. The 2 XOR base has a 3 XOR ceiling. Each signal uses completed hourly closes and fixes a single input for the next pool. A trip counts once after both swaps. Each fill includes constant-product price impact, 0.6% swap fee on the XOR side, 0.5% slippage on each output and a [historical network fee](../../tests/fixtures/bot-trading/mainnetFees20260914.json) of 0.100020612589707326 XOR. The broad control permits up to 20% price impact with buys limited to 85% of that ceiling. An enlarged opening also has a 2.5% absolute limit.

Historical panels run from 1 March 01:00 to 20 September 00:00 and 2 November 13:00 to 14 December 12:00 UTC in 2026. No run crosses the gap. The table compares previous → revised. Maximum drawdown uses marked equity including modeled liquidation costs.

| Starts                    |    Closed trips | Losing sales | Losing sessions |      Idle |        Mean net XOR | Mean maximum drawdown |
| ------------------------- | --------------: | -----------: | --------------: | --------: | ------------------: | --------------------: |
| 5,546 weekly, hourly      |   9,021 → 9,137 |      82 → 13 |         55 → 13 | 336 → 348 | 0.455500 → 0.464994 |     4.0927% → 4.0877% |
| 233 weekly, daily         |       386 → 391 |        1 → 0 |           0 → 0 |   15 → 16 | 0.465382 → 0.472419 |     4.0258% → 4.0152% |
| 35 disjoint weeks         |         57 → 57 |        0 → 0 |           0 → 0 |     4 → 4 | 0.462794 → 0.462845 |     3.7040% → 3.7046% |
| 5,210 fortnightly, hourly | 16,838 → 17,149 |        0 → 0 |           0 → 0 |     0 → 0 | 1.029957 → 1.041042 |     4.8693% → 4.8773% |
| 219 fortnightly, daily    |       716 → 729 |        0 → 0 |           0 → 0 |     0 → 0 | 1.043257 → 1.054229 |     4.8507% → 4.8593% |
| 17 disjoint fortnights    |         57 → 57 |        0 → 0 |           0 → 0 |     0 → 0 | 1.106617 → 1.106687 |     4.6282% → 4.6282% |

The worst week improved from −0.380991 to −0.373816 XOR. Worst drawdown remained 9.53%. The average net result in the worst 5% of weeks improved from −0.043489 to −0.015581 XOR. In [paired comparisons](bots-xor-dai-super-smart-pulse-pairs.csv), 331 weeks improved, 5,209 tied and six did worse. In the fortnights 607 improved and 4,603 tied. Drawdown was larger for 320 fortnights and smaller for 32.

The [daily differences](bots-xor-dai-super-smart-pulse-changes.csv) were resampled in circular blocks within each panel with 10,000 paired draws and seed 20261215. The central 95% range for mean weekly improvement included zero at both seven-day and 14-day block lengths. For fortnights it was +0.000059 to +0.031676 XOR with 14-day blocks and +0.000083 to +0.032666 with 28-day blocks. The disjoint samples show much smaller gains. These ranges omit selection bias. Many alternatives were tested on this same history. There is no independent forward validation.

## Latest 14 days

The 336 observations run from 1 December 13:00 to [15 December 12:00 UTC](../../tests/fixtures/bot-trading/xorDaiSuperPulse20261215.json), ending at SORA v2 block 28,733,717. All 24 overlapping hours across seven assets matched the retained capture, as did the 1,007 overlapping XOR/DAI closes.

| Measure                    |              Previous |               Revised |
| -------------------------- | --------------------: | --------------------: |
| Net gain in spendable XOR  | +1.936642738867453501 | +1.942729055051163562 |
| Round trips / losing sales |                 6 / 0 |                 6 / 0 |
| Principal reused, XOR      |             16.283527 |             16.320098 |
| Network fees, XOR          |              1.200247 |              1.200247 |
| Maximum drawdown           |             3.416416% |             3.415000% |
| Root mean square drawdown  |             1.556668% |             1.556894% |
| Hours below peak           |                   121 |                   121 |

The [fill ledger](bots-xor-dai-super-smart-pulse-fills.csv) shows the same six entry and sale times. Both opened at 2.3 XOR. Subsequent revised purchases were 2.619503, 2.668589, 2.898969, 2.915227 and 2.917811 XOR. The extra gain was **0.31% of the previous gain**. Both drawdowns display as 3.42%. At 1 and 3 XOR the net gains stayed at +0.615310 and +2.751698 respectively. A fresh week at 2 XOR gained only 0.012264 in one trip under either policy. Across [168 nearby hourly cutoffs](bots-xor-dai-super-smart-pulse-recent.csv) with individual review limits, 64 fortnights improved and 104 tied.

### Checking whether a seventh trip could help

For a purchase at hour $i$ and sale at $j$, let $X,Y$ denote XOR and DAI reserves, $r=0.994$ and $s=0.995$. Drop intermediate rounding in both swaps. The payoff after network fees $F$ for principal $z$ is bounded above by

$$
v(z)=\frac{az}{d+bz}-z-F,\quad
a=(rs)^2X_jY_i,\quad d=X_iY_j,\quad b=rY_j+rsY_i.
$$

For the idle check, if $a\le d$ the best net payoff is negative. Otherwise maximize at $z=(\sqrt{ad}-d)/b$ clipped to the cap. At the interior maximum, profit requires $a+d-bF>0$ and $(a+d-bF)^2>4ad$. Integer comparisons suffice.

The [offline dynamic program](../../tests/unit/features/bot-trading/quant-drawdown-bound.spec.ts) bounds each possible sale count. It sees future pools, ignores signal and impact limits and only checks drawdown on immediate liquidation relative to pre-buy cash. It keeps one lot, no first-hour fill, no same-hour re-entry and no buys in the last 12 hours. At 3.42% drawdown with a 2.3 XOR opening, six positive trips could gain at most 1.946824 XOR. At 3.41% the ceiling was 1.942480. Even allowing arbitrary inputs through 3 XOR, seven positive trips at 3.42% could gain at most 1.722798. Eight and nine also fell short of the revised result. The fee budget precludes ten. These bounds concern only the captured path and never feed a signal.

## Decision rules

[Kitapbayev and Leung](https://arxiv.org/abs/1707.03498) study how separate entry and exit deadlines change trading decisions. [Zang, Wang and Zhang](https://arxiv.org/abs/2603.08603) investigate direction-dependent price impact in automated markets. We price each direction separately and check recovery before committing capital. [Hsieh and Yu](https://arxiv.org/abs/2410.23536) model cost-sensitive allocation under uncertain returns. The following thresholds are empirical choices. No drawdown guarantee follows from them. [Hsieh's analysis](https://arxiv.org/abs/2609.23272) requires bounds on possible returns that we do not have here.

The [policy implementation](../../src/features/bot-trading/quote-target.ts) uses integer base units. Let $B$ be the selected base, $M=\lfloor3B/2\rfloor$ the reviewed limit, $G$ settled net gains and $F$ the two reviewed network fees. These changes require $M\le3$ XOR and $F\le0.12B$. The [existing size, impact and fee checks](../bots-quant-loop.md) remain. Rejected signals cannot try a smaller order against the same quote.

**Repeat size.** For positive gains the available increase is

$$
A=\max\left(\lfloor3G/5\rfloor,\min\left(G-\lceil B/5\rceil,\lfloor3B/10\rfloor+\lfloor G/10\rfloor\right)\right).
$$

The proposed order is $z=B+\min(A,\lfloor2B/5\rfloor+\lfloor G/16\rfloor,M-B)$. Expansion requires $4G\ge z$. Between 50% and 60% of the base in gains the bot can use a little more than 60% of gains, retaining at least a fifth of the base in profits. If this increment needs a price above what two adjacent closes sustained during the last day, the order reverts to base. Outstanding DAI and the fee reserve cannot fund an increase.

**Entry.** An additional bid requires the same quoted DAI to cover $z+F$ plus the following margins as percentages of principal. Sustained prices use the lower of adjacent closes, maximized within each daily block. The price-change series collapses consecutive equal observations. The other vetoes and floors still apply.

| Historical price                      | Quiet opening in last day | Repeat with over a day left and $4G\ge z$ |
| ------------------------------------- | ------------------------: | ----------------------------------------: |
| Signal close                          |                        0% |                                       −2% |
| Daily median and sustained daily high |                   5% each |                                   5% each |
| Full hourly upper quartile            |                        5% |                                       10% |
| Price-change upper quartile           |                       10% |                             No extra test |
| Second-highest sustained daily price  |                       15% |                                       15% |
| Lookback high                         |                       25% |                                       25% |

For a quiet opening with six days or less left, a close back at or above both prior daily closes and a price-change quartile more than 3% above the hourly quartile trigger another check. Require break-even at the sustained daily price or hourly quartile, or a 5% margin at the price-change quartile. This applies outside crashes and extreme peaks.

In the last 72 hours, quiet repeats with less than a quarter of the order banked need break-even on the sustained daily price or a 10% margin on two days. If the price has recovered and at most 54 hours remain, require a 5% daily margin. Enlarged repeats with gains under 45% of the order now need either 1.5% at the close or 40% at the peak.

**Sale.** A base repeat entered with at most 96 hours left and prior gains of 35% to under 50% of principal can take 3% net after 24 hours on a rising signal. The signal requires a daily rise of at least 5% and a range no greater than 50%. Earlier break-even exits retain priority.

An opening held at least 96 hours can continue to seek break-even in the last six hours if the last completed day's range is at least 1% and either at most 10% or rising with its close in the upper half. The final two hours retain the 25% settlement allowance. With higher fees we rejected this extension after it stranded two more positions at half depth. Failed exit quotes can still leave DAI and losses can exceed that allowance.

## Execution risks and verification

- **Reviewed limits.** The [hourly execution checks](bots-xor-dai-super-smart-pulse-hourly-execution.csv) used the local XYK SDK with a separate prior review interval. Among 5,212 eligible weekly starts, losing sales fell from 82 to 13, trips rose from 8,584 to 8,621 and idle starts rose from 241 to 253. Mean net rose from 0.459610 to 0.462998. Across 4,540 fortnights mean net rose from 1.009972 to 1.022682 and both versions had zero losses. The latest SDK gain differed from practice by seven XOR base units due to rounding.
- **Delays and depth.** With two hours to execution, reviewed weekly losing sales fell from 339 to 301 with 40 unsold both times. Fortnight losses fell from 87 to 57 with 87 unsold. At half depth the revised weekly mean cash change was **−0.0281 XOR**. Cutting only sale liquidity to 25% left 4,515 of 4,540 fortnights unsold, two more than before. Marked value assumes a hypothetical sale even when the impact limit blocks it. Cash excludes outstanding DAI.
- **Fees.** At 0.125025765737134158 XOR per swap and 1% slippage the two policies tied, including 78 losing sales across the broad weekly sample. The latest 2 XOR fortnight earned +1.418559 on two trips and the latest week was idle. At a 3 XOR base the higher-cost week **lost 0.458785 XOR** in one trip. See [other sizes and costs](bots-xor-dai-super-smart-pulse-execution.csv).
- **Sensitivity.** At recorded depth, [77 fee and slippage combinations](bots-xor-dai-super-smart-pulse-costs.csv) yielded nine improvements and 68 ties in the latest fortnight. Both completed 243 trips with zero losing sales across these overlapping scenarios. [Scaling both pool reserves](bots-xor-dai-super-smart-pulse-depth.csv) by 80–120% in two-point increments gave 250 higher balances, 1,364 ties and three lower balances. Both recorded 104 losing sales. The largest shortfall was 0.064483 XOR.

Run `yarn vitest run --config vitest.config.mjs --project unit tests/unit/features/bot-trading`. The [practice regressions](../../tests/unit/features/bot-trading/quant-round-trip.spec.ts) use `capturedMarket('pulse')` for the latest observation and the original pair of archives for the historical controls. Compare the `super-smart-flex` recipe with the same candidate using `quotePolicy: 'super-smart-edge'`. Advance hourly, daily or by whole sessions aligned to each panel's end. In the files, `previous` is Edge, `candidate` is Pulse, `wide` uses 20% and `own` uses each policy's individual review.

We checked 135,744 practice sessions and reconciled 42 recent round trips. An independent implementation reproduced the same projected decisions, including 22,674 fills across 7,452 projections. The offline paper engine accepted 9,302 and rejected 710,234 of 719,536 offers in 3,084 sessions. All 4,655 reopened lots required a recorded principal. This validates implementation consistency under the test assumptions. It cannot establish future returns.
