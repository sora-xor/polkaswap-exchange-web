# Super Smart · Dynamic on SORA v2 XOR/DAI

**15 December 2026, 14:00 UTC.** Orbit reduced idle starts from **251 to 200** across 5,212 overlapping weekly replays. It closed 52 additional round trips without a losing sale under ordinary costs. The 51 newly active starts shared just three exit hours. In the latest fortnight, Orbit finished with **11.985293 spendable XOR** from 10 XOR. That was only **0.001304 XOR more** than [Curve](bots-xor-dai-super-smart-curve.md). The six round trips and 3.46% maximum drawdown were unchanged.

New paper reviews in **Bots → Try a strategy → XOR → DAI → Super Smart · Dynamic** and Strategy Studio use `super-smart-orbit`. The shared recipe remains `super-smart-flex`. Existing bots keep their reviewed settings. Smart stays the default and fixed Super Smart is unchanged. This experiment generated no live trades or network fees.

## What could trade in the 251 idle weeks?

Each run starts at a different hour with a fresh account. An idle week has no fills. An open lot at the end counts as unsold and its DAI contributes nothing to spendable XOR. A round trip is a purchase followed by one full sale. All gains below include the modeled costs on both legs.

The [hindsight audit](../../scripts/bots/super-smart-opportunities.ts) considers every pair of purchase and sale hours in each [previously idle week](bots-xor-dai-super-smart-orbit-opportunities.csv). It can choose any principal through 3 XOR and knows future reserves. For fixed purchase and sale hours, dropping intermediate rounding gives an upper bound on net gain of the form $az/(d+bz)-z-F$ for principal $z$ and combined network fees $F$. The algorithm searches where its derivative changes sign, checks both adjacent integer sizes and enforces the impact and inventory limits by inverting the rounded swap equations. The audit runs offline. Its choices never enter a trading signal.

| Hindsight opportunity | Starts with a positive upper bound |
| --- | ---: |
| Any two distinct hours | 75 |
| Require a one-hour execution delay | 71 |
| Also stop buying with 12 hours left | 68 |
| Also enforce the review limits | 68 |

All 68 had an exact profitable 2 XOR round trip with hindsight. The other **183** had no profitable whole-lot round trip under the timing and cost assumptions, even without the strategy's signal filters. Keeping Curve's signal, size, risk checks and first allowed exit while waiving purchase valuation left 31 opportunities. Orbit traded 51 of 68 possible starts, leaving 17 possible and 183 uneconomic starts idle. This limit depends on the hourly grid, market, fee model and size ceiling.

The [51 newly active starts](bots-xor-dai-super-smart-orbit-activated.csv) each closed one profitable lot. Their mean gain was 0.100535 XOR and worst drawdown was 3.37%. They used 46 distinct purchase hours but sold at only three times in UTC.

| Sale hour | Weekly starts |
| --- | ---: |
| 14 July, 14:00 | 10 |
| 19 August, 06:00 | 25 |
| 10 November, 18:00 | 16 |

In the [stress test of those same 51 starts](bots-xor-dai-super-smart-orbit-activated-stress.csv), a two-hour delay left 43 wins and eight idle starts. Mean gain fell to 0.073715 XOR. Higher costs alone or half depth in both directions left all 51 idle. **When sale depth alone fell to 25%, all 51 ended holding DAI.** Spendable XOR fell by 1.879432 on average. This measures the cash tied up including purchase fees. It does not establish what a later sale would recover.

## Latest fortnight

The last 336 hourly closes run from 1 December at 15:00 UTC through the [15 December 14:00 UTC observation](bots-xor-dai-super-smart-orbit-hour.json), block 28,734,709. Both policies reviewed a 2 XOR base, 3 XOR ceiling and 4% impact limit. The [one-hour and two-hour delay tests](bots-xor-dai-super-smart-orbit-delay.csv) had the same results at the 13:00 and 14:00 endpoints. These windows share 335 closes.

| Costs | Net XOR, Curve → Orbit | Round trips | Losing trips | Maximum drawdown |
| --- | ---: | ---: | ---: | ---: |
| Ordinary | +1.983989 → +1.985293 | 6 → 6 | 0 → 0 | 3.46% → 3.46% |
| Higher | +1.498526 → +1.589269 | 3 → 3 | 0 → 0 | 4.15% → 4.15% |

Both ended with no DAI. Ordinary Orbit costs included 1.200247 XOR in network fees and 0.219660 XOR in pool fees, already deducted. The last **seven days** were unchanged at +0.012264 XOR in one trip. Both versions stayed idle that week at higher costs.

In the ordinary [13:00 fill ledger](bots-xor-dai-super-smart-orbit-fills.csv), the first three orders were unchanged. The last three changed from 2.934887, 2.956868 and 2.960406 to 2.947459, 2.958865 and 2.960193 XOR. Across [168 nearby fortnight endpoints per size](bots-xor-dai-super-smart-orbit-paired.csv) ending through 13:00, the 2 XOR base earned more at 122 and less at 46. The mean improvement was 0.009677 XOR. Drawdown fell at 118 and tied at 50. Fill times were identical and only 11 distinct cash differences occurred. The [1 and 3 XOR bases](bots-xor-dai-super-smart-orbit-sizes.csv) were unchanged throughout. See [paired differences](bots-xor-dai-super-smart-orbit-deltas.csv).

The [fee sensitivity check](bots-xor-dai-super-smart-orbit-sensitivity.csv) varies each network fee by −5%, −1%, 0%, +1% and +5%, rounded up to whole token atoms. For each fee, it varies slippage by −10, 0 and +10 basis points per leg and recalculates the prior approval. At 14:00 Orbit gained 0.000358 to 0.001495 XOR more in all 15 ordinary cases. It improved five higher-cost cases and tied ten. Increasing the higher fee by just 1% with 1% slippage left both at +1.490522 XOR. The higher-cost result is especially sensitive to the price of execution.

### Would a seventh profitable trip help?

An [independent dynamic program](../../tests/unit/features/bot-trading/quant-drawdown-bound.spec.ts) bounds net XOR for each count of strictly profitable full sales. It allows future information and any size through 3 XOR, removes the signal and impact constraints, and tests drawdown only immediately after purchase. At each hour and sale count it retains an upper bound on available cash. Greater available cash can only relax that purchase's drawdown constraint. It uses the concave payout above, bounded by a tangent if the size cap is beyond the maximizer. The same grid, timing, fees, no overlapping lots and 2 XOR fee budget apply.

At both endpoints, six sales at 3.45% drawdown could earn at most 1.982366 XOR, less than Curve earned. At 3.46% the six-sale upper bound was 1.991699 XOR. Orbit was within 0.006405 XOR of it. **Seven profitable trips could earn at most 1.757590 XOR** at the same drawdown. The upper bound for eight was smaller still. Nine were infeasible and ten exceed the fee budget. These are limits for this specific, simplified replay. They say nothing about future prices.

## Historical comparison

The [full replay table](bots-xor-dai-super-smart-orbit.csv) uses separate historical panels from 1 March through 20 September and 2 November through 14 December 2026 UTC. No replay crosses the gap. Each run resets to 10 XOR including a 2 XOR fee reserve. The [ordinary network fee](../../tests/fixtures/bot-trading/mainnetFees20260914.json) is 0.100020612589707326 XOR per swap, the pool fee is 0.6% on the XOR side and each output receives a 0.5% haircut. Higher costs use 0.125025765737134158 XOR per swap and a 1% haircut. Each order uses completed prices and executes at the following hourly observation unless the test specifies otherwise.

Each reviewed run uses its own prior interval and maximum-size quotes for approval. Fixed blocks use a 20% impact ceiling and count back from the end of each panel. Average drawdown is the mean of each run's maximum peak-to-trough percentage decline. The comparisons below show **Curve → Orbit**.

| Ordinary costs | Starts | Mean net XOR | Round trips | Idle | Average drawdown | Worst drawdown |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Reviewed weeks | 5,212 | +0.460340 → +0.460749 | 8,525 → 8,577 | 251 → 200 | 4.1098% → 4.1331% | 9.53% → 9.31% |
| Reviewed fortnights | 4,540 | +1.055621 → +1.059386 | 15,173 → 15,203 | 0 → 0 | 4.7406% → 4.7304% | 9.53% → 9.31% |
| Disjoint weeks | 35 | +0.453985 → +0.453683 | 56 → 56 | 4 → 4 | 3.7137% → 3.7123% | 6.64% → 6.64% |
| Disjoint fortnights | 17 | +1.103296 → +1.101921 | 56 → 56 | 0 → 0 | 4.6024% → 4.6006% | 6.86% → 6.86% |

All four groups ended with no losing sales, cash-losing runs or unsold DAI. The weekly idle share fell from 4.82% to 3.84%. In the broader weekly test with a common 20% impact ceiling, idle starts fell from 347 to 296 out of 5,546.

The [matched starts](bots-xor-dai-super-smart-orbit-transitions.csv) show where the average improved. In the 4,961 weeks already active under both policies, the mean gain **fell** from 0.483631 to 0.483027 XOR. Adding the 51 new trades offset that decline and raised mean drawdown. Across all reviewed weeks, 99 improved, 4,819 tied and 294 earned less. Among reviewed fortnights, 248 improved, 3,712 tied and 580 earned less. See the [breakdown by activity](bots-xor-dai-super-smart-orbit-breakdown.csv). Overlapping results measure sensitivity to start time. Summing their gains or fees would count the same opportunities many times.

### Failure cases

| Scenario | Days | Mean net cash in XOR | Round trips | Losing trips | Unsold positions |
| --- | ---: | ---: | ---: | ---: | ---: |
| Higher costs | 7 | +0.280530 → +0.282603 | 4,711 → 4,777 | 72 → 72 | 0 → 0 |
| Higher costs | 14 | +0.649242 → +0.649681 | 8,994 → 8,995 | 10 → 10 | 0 → 0 |
| Two-hour delay | 7 | +0.387834 → +0.390594 | 8,068 → 8,177 | 260 → 260 | 36 → 36 |
| Two-hour delay | 14 | +1.005370 → +1.003940 | 14,365 → 14,380 | 50 → 50 | 54 → 54 |
| Half depth both ways | 7 | +0.038146 → +0.038136 | 1,581 → 1,581 | 159 → 159 | 5 → 5 |
| Quarter depth on exit | 7 | −2.000248 → −2.015367 | 21 → 21 | 21 → 21 | 4,940 → 4,991 |
| Quarter depth on exit | 14 | −2.098169 → −2.093268 | 24 → 24 | 24 → 24 | 4,516 → 4,516 |

Higher costs alone use each policy's approval. Under higher costs 1,741 weeks and 653 fortnights remained idle and worst drawdown was 22.72% for both versions. At a 3 XOR base both versions still had 11 losing trips across the 168 nearby fortnight endpoints, all linked to one buy hour.

Execution shocks hold Curve's approval fixed for both versions. Under two-hour delay the worst fortnight drawdown fell from 31.45% to 16.79%. [Thirty-one overlapping starts](bots-xor-dai-super-smart-orbit-drawdown.csv) shared one Curve purchase on 30 May at 17:00 UTC and a temporarily blocked liquidation mark two hours later. Orbit bought 2.843992 XOR instead of 2.906653 and stayed within the 7% review at that mark. Both policies eventually closed those positions. In delayed weekly replays the worst drawdown rose from 24.00% to 24.04%. With quarter-depth exits, the worst drawdown rose from 24.51% to 25.01%. All 4,540 fortnights in that shock ended with less spendable XOR than they started with.

## Entry and sizing

[Orbit](../../src/features/bot-trading/quote-target.ts) uses completed closes only. It preserves the [whole-lot liquidation rules](../bots-guarded-liquidation.md) and [Guarded entry budget](../../src/features/bot-trading/guarded-order.ts). The 8% budget tests a new purchase against the remaining room below peak equity. It includes costs, adverse price movement, and twice the estimated entry impact on sale. Gaps or a rejected sale can cause larger losses. Blocked exits get zero credit in the equity calculation. Only completed sales can fund an increase.

Use $B$ for base principal, $G$ for positive settled net XOR, and $M$ for the reviewed ceiling of $1.5B$. The faster schedule requires $M$ at most 3 XOR and both network fees together at most 12% of $B$. Tail risk averages the five worst two-hour declines in the last 48 observations. The delay estimate takes the larger of the mean downside across all 48 and a reversal of the last hour's rise.

- **Discounted opening.** Keep Curve's distinct-price median, hourly quartile and two-day support tests. If the sustained daily high is below 105% of the close, use 117.5% of base. Otherwise use 115% when estimated delay loss exceeds 1%, and 120% when it does not. Any enlarged opening needs impact at most 2.5%. All purchases must fit 85% of the reviewed impact limit.
- **Quiet pullback.** Use 87.5% of base only with a lower price than the prior distinct observation, a daily range under 12%, tail at most 10% and a 48-hour high from 6% to under 24% above the close. Require either sparse changes with the weekly upper quartile at least 2% higher and peak less than 12% higher, or a deeper reversal. Sparse means fewer than 24 price runs in the lookback or at most two changes among the last 24 closes. A deeper reversal requires a weekly upper quartile at least 6% higher, the second sustained daily high at least 10% higher, the close in the lower quartile and the 48-hour high equal to the lookback high.
- **Early bid.** With over 144 hours left, this smaller opening may accept a recovery bid whose estimated value falls short of cost by at most 15% of principal at the close and 9% at the 48-hour high. Independent purchase floors remain. This can require a rise beyond the recent high. During hours 1 through 17 after a qualifying early purchase, the sale target can fall to 2% net. At 18 hours the usual first-lot break-even rule applies. A separate quiet base bid with tail at most 1% needs over 138 hours remaining, down from 144.
- **Choppy decline.** When the market is outside the quiet range, the entry cushion is 2%, the daily trend is negative, tail is at most 10% and the peak is under 1.5 times the close, reduce the first order to 97.5% of base. The usual crash and extreme-high exclusions remain.

For a faster repeat, the proposed increase is

$$
\Delta = \min\left(
\max\left(\frac{3G}{5},G-\left\lceil\frac{3B}{16}\right\rceil\right),
\frac{2G}{3},
\frac{3B+8G}{20},
\frac{9B}{20}+\frac{G}{32}
\right).
$$

The first term preserves a cushion as settled gains grow. The last two slow reinvestment at larger gains. With a 2 XOR base and 1.2 XOR in gains the proposed repeat is 2.78 XOR, down from 2.80. On the slower schedule with $M$ up to 3 XOR and combined fees above 12% through 15% of base, the increase is bounded by

$$
\Delta = \min\left(\frac{3G}{4},\frac{3B}{20}+\frac{3G}{8}\right).
$$

In that fee range, a quiet repeat with prior gains covering half the order can use a second sustained daily high at least 15% above the close if the normal daily test fails. It also requires a cushion below 25%, estimated delay at most 2%, tail at most 10%, reviewed impact at most 3% and estimated immediate reversal cost at most 4.5% of cash. With over five days left and sufficient historical support, an enlarged repeat can ease the recovery minimum by up to 3% and take 3% net after 48 hours.

Positive fractions round down separately in token atoms except the explicitly retained amount rounded up. Each repeat is limited to $M$ and enlargement requires $4G$ at least as large as the proposed order. Support, fee, risk and reversal tests can still reduce or reject the order. The [paper engine](../../src/features/bot-trading/engine.ts) checks the frozen amount against the fee quote and rejects any fee change that would select another size. No wallet or signing authority is involved.

[Angeris and colleagues](https://arxiv.org/abs/1911.03380) analyze constant-product markets. [Leung and Li](https://arxiv.org/abs/1411.5062) study entry and liquidation with transaction costs. [Nystrup and colleagues](https://web.stanford.edu/~boyd/papers/multiperiod_portfolio_drawdown.html) adjust risk as drawdown changes. [Li, Dahmani and Cai](https://arxiv.org/abs/2605.06060) examine automated market maker price tracking under trading frictions. The rules and thresholds here are experimental choices tuned on historical XOR/DAI data, including the recent fortnight. These studies provide no validation of those choices. Hourly reserves cannot establish executable quotes, intrahour prices or the effect of each trade on subsequent reserves.

## Reproduction and future evaluation

Run the [offline comparison](../../scripts/bots/super-smart-compare.ts) and opportunity audit from the repository root with Node 26. The CSV comparison preserves the development endpoint of 13:00 UTC. The [regression tests](../../tests/unit/features/bot-trading/orbit-order.spec.ts) extend it by one hour using the retained 14:00 observation in the frozen manifest. The extra hour is too short to establish predictive performance.

```sh
study=$(mktemp -d)
node --import tsx scripts/bots/super-smart-compare.ts --orbit > "$study/comparison.csv"
node --import tsx scripts/bots/super-smart-opportunities.ts > "$study/opportunities.csv"
cmp "$study/comparison.csv" docs/reports/bots-xor-dai-super-smart-orbit.csv
cmp "$study/opportunities.csv" docs/reports/bots-xor-dai-super-smart-orbit-opportunities.csv
node .yarn/releases/yarn-4.18.1.cjs test:unit tests/unit/features/bot-trading/orbit-order.spec.ts tests/unit/features/bot-trading/quant-drawdown-bound.spec.ts
```

The [Orbit manifest](bots-xor-dai-super-smart-orbit-forward.json) was frozen on 15 December 2026 at 14:13:33 UTC. Its SHA-256 is `6cabb6b288e5eb702e099b5bcb9eeb7c2f421fa02bd4821549215648d01c9966`. The [initial verification](bots-xor-dai-super-smart-orbit-receipt.json) covers four pages with two excluded leading closes, 166 of 167 warmup hours and **zero scored hours**. The 15:00 close completes warmup. The 672 scored closes span 15 December 2026 at 16:00 UTC through 12 January 2027 at 15:00 UTC. This is a local snapshot. It cannot independently prove when data were seen.

The [study guide](../bots-super-smart-forward.md) describes acquisition and scoring. Use the separate local source snapshot for this study. Preserve the earlier Guarded and Curve trials, their manifests and pages. Collection and scoring require explicit runs. No background collector was installed.

```sh
cd output/xor-study/orbit/forward/frozen
manifest=6cabb6b288e5eb702e099b5bcb9eeb7c2f421fa02bd4821549215648d01c9966
stamp=$(date -u +%Y%m%dT%H%M%SZ)
node --import tsx scripts/bots/super-smart-capture.ts manifest.json "$manifest" ../pages > "../capture-$stamp.json"
node --import tsx scripts/bots/super-smart-forward.ts check manifest.json "$manifest" ../pages/*.json > "../check-$stamp.json"
```

After the full panel has been collected, verify the ordered page digests and set `evidence` to the final reviewed `evidenceSha256`. Score once. Report the four non-overlapping weeks and two non-overlapping fortnights separately under both cost schedules, a two-hour delay and half depth on sales. These windows reuse the same 28 days.

```sh
node --import tsx scripts/bots/super-smart-forward.ts score manifest.json "$manifest" "$evidence" ../pages/*.json > ../score.json
```
