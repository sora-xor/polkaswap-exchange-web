# Super Smart · Dynamic on SORA v2 XOR/DAI

**15 December 2026, 13:00 UTC.** Starting with 10 XOR, Curve finished the latest 14-day replay with **11.983989 spendable XOR** after fees and slippage. [Guarded](bots-xor-dai-super-smart-guarded.md) finished with 11.954624. Each closed six profitable lots. Maximum drawdown fell from 3.47% to 3.46%. The 13 losses in the ordinary weekly comparison fell to zero. They came from just two distinct purchase hours.

New paper reviews in **Bots → Try a strategy → XOR → DAI → Super Smart · Dynamic** and Strategy Studio use `super-smart-curve`. The shared recipe ID remains `super-smart-flex`. A saved bot continues with its reviewed policy. Smart is still the default and fixed Super Smart is unchanged. This study generated no real trades or network fees.

## The latest fortnight

The 336 hourly closes in the [three size comparisons](bots-xor-dai-super-smart-curve-sizes.csv) start on 1 December at 14:00 UTC and end at the [verified 13:00 close](bots-xor-dai-super-smart-guarded-hour.json) on 15 December, block 28,734,214. Each policy's own review allowed 4% impact with a 2 XOR base and a 3 XOR ceiling. The [one-hour and two-hour execution tests](bots-xor-dai-super-smart-curve-delay.csv) gave the same cash and drawdown at both delays for this endpoint.

| Costs    | Net XOR, Guarded → Curve | Completed trips | Losing trips | Maximum drawdown |
| -------- | -----------------------: | --------------: | -----------: | ---------------: |
| Ordinary |    +1.954624 → +1.983989 |           6 → 6 |        0 → 0 |    3.47% → 3.46% |
| Higher   |    +1.418559 → +1.498526 |           2 → 3 |        0 → 0 |    4.15% → 4.15% |

The ordinary [fill ledger](bots-xor-dai-super-smart-curve-fills.csv) shows identical execution hours. The first purchase increased from 2.30 to 2.35 XOR, contributing 0.022955 of the 0.029365 XOR improvement. The second purchase fell from 2.679669 to 2.667458 XOR. The last four increased, ending at 2.960406 XOR. Curve paid 1.200247 XOR in modeled network fees and 0.219479 XOR in pool fees, already deducted. Both runs ended with zero DAI. The latest **seven days** were unchanged at +0.012264 XOR in one round trip. At higher costs that week stayed idle.

### Why six trips

The [independent test](../../tests/unit/features/bot-trading/quant-drawdown-bound.spec.ts) bounds the best possible net gain for each count of profitable round trips on these specific hourly reserves. It lets an ideal trader see future prices, choose arbitrary amounts up to 3 XOR and ignore the strategy's entry signals, reinvestment rules and impact ceiling. It retains both fees, the time grid, the 12-hour entry cutoff, full-lot sales and the 2 XOR fee budget. It relaxes the drawdown test to the immediate post-purchase mark.

With intermediate rounding removed, a two-swap payout has the form $az/(d+bz)$ for principal $z$. Its net after principal and fees is concave. At each possible entry, the solver bounds size using the largest eligible prior cash balance. It then bounds each possible sale using the optimum at the upper size limit or an upper tangent. Dynamic programming retains the best upper bound at each hour and sale count. No future information from this calculation is passed to the bot.

| Allowed drawdown | Six profitable sales | Seven profitable sales | Eight profitable sales |
| ---------------- | -------------------: | ---------------------: | ---------------------: |
| 3.46%            |        ≤1.991699 XOR |          ≤1.757590 XOR |          ≤1.476648 XOR |
| 3.47%            |        ≤2.000837 XOR |          ≤1.765963 XOR |          ≤1.484554 XOR |

Nine profitable sales were infeasible in this calculation. Ten would exceed the modeled fee budget. At 3.46%, Curve was within **0.007710 XOR** of the relaxed six-sale upper bound. Even under the previous 3.47% limit, a seventh profitable sale would have reduced net XOR. This comparison applies only to the modeled market, timing and trade constraints.

### Nearby endpoints

Across [168 consecutive hourly end times per size](bots-xor-dai-super-smart-curve-paired.csv) with a 2 XOR base, Curve earned more in 167 and tied in one. Mean gain improved by 0.026627 XOR. There were only 11 distinct differences, with identical fill hours in 159 cases. **Drawdown increased in 118, tied in 31 and decreased in 19**. The mean increase was 0.00631 percentage points. The latest small drawdown reduction did not generalize across nearby starts.

The 1 and 3 XOR bases were unchanged across all 168 comparisons each. The latest gains were +0.615310 and +2.515610 XOR respectively. At 3 XOR there were still 11 losing trips across nearby starts, all linked to one purchase hour. See the [paired differences](bots-xor-dai-super-smart-curve-deltas.csv). These runs share most of their prices.

## What happened to the 13 losses

The [loss ledger](bots-xor-dai-super-smart-curve-losses.csv) matches each previously losing 7-day start to the replacement orders and remaining inventory, under each policy's own impact approval.

- **Eleven May starts.** Guarded bought 2 XOR on 22 May at 16:00 UTC and lost 0.348811 XOR per replay. Curve was already holding a 2 XOR purchase from 21 May at 01:00 UTC. It closed on 23 May at 11:00 UTC for +0.051908 XOR in each replay.
- **Two November starts.** Guarded bought on 13 November at 13:00 UTC and lost 0.138132 XOR in each replay. Curve skipped both purchases and was idle for those windows.
- Across all 5,212 ordinary reviewed weeks there were no new losing sales, cash-losing sessions or unsold positions. Other entries offset the two skips. The net change was one additional round trip and one fewer idle session. The wider 5,546-start comparison also went from 13 losing trips to zero, 9,020 to 9,021 trips and 348 to 347 idle starts.

## Longer history and failure cases

Each run starts afresh with 10 XOR, including a 2 XOR fee reserve. Ordinary costs use [0.100020612589707326 XOR per swap](../../tests/fixtures/bot-trading/mainnetFees20260914.json), a 0.6% pool fee on the XOR side and a 0.5% reduction on each output. Higher costs use 0.125025765737134158 XOR per swap and 1% slippage. These are fixed scenarios. Actual fees, reserves and execution times can differ.

The panels run from 1 March to 20 September and 2 November to 14 December 2026 UTC. No session crosses the gap. Each purchase uses completed signals with execution at the following hour unless otherwise indicated. A reviewed start requires a full prior interval to calculate its approval. Fixed blocks use the wide 20% ceiling and count backwards from each panel's end. A trip includes one purchase and its full sale. The [complete comparison](bots-xor-dai-super-smart-curve.csv) reports net cash, idle starts, open inventory, costs and maximum drawdowns. The tables compare **Guarded → Curve**. Average drawdown means the mean of the maximum decline in each session.

| Ordinary costs                | Starts |          Mean net XOR |           Trips | Losing trips |      Idle |  Average drawdown |
| ----------------------------- | -----: | --------------------: | --------------: | -----------: | --------: | ----------------: |
| Each policy's review, 7 days  |  5,212 | +0.458608 → +0.460340 |   8,524 → 8,525 |       13 → 0 | 252 → 251 | 4.1112% → 4.1098% |
| Each policy's review, 14 days |  4,540 | +1.041813 → +1.055621 | 15,017 → 15,173 |        0 → 0 |     0 → 0 | 4.7358% → 4.7406% |
| Disjoint weeks                |     35 | +0.454805 → +0.453985 |         56 → 56 |        0 → 0 |     4 → 4 | 3.7134% → 3.7137% |
| Disjoint fortnights           |     17 | +1.102289 → +1.103296 |         56 → 56 |        0 → 0 |     0 → 0 | 4.6076% → 4.6024% |

All four groups ended flat. Overlapping starts measure sensitivity to timing and repeat the same opportunities many times. They cannot be added up as earnings from one account. The wider 5,210-fortnight comparison improved from +1.026730 to +1.041078 XOR on average, with 16,948 → 17,167 trips and average drawdown of 4.8701% → 4.8626%. The disjoint weeks earned slightly less, and the worst ordinary reviewed drawdown remained **9.53%**. Parameters were explored on this history, including the latest fortnight. The small number of distinct market events limits confidence in repeatability.

| Execution stress      | Days | Mean net cash change in XOR |           Trips | Losing trips | Sessions with unsold DAI |
| --------------------- | ---: | --------------------------: | --------------: | -----------: | -----------------------: |
| Higher costs          |    7 |       +0.280450 → +0.280530 |   4,713 → 4,711 |      74 → 72 |                    0 → 0 |
| Higher costs          |   14 |       +0.645424 → +0.649242 |   8,877 → 8,994 |      10 → 10 |                    0 → 0 |
| Two-hour delay        |    7 |       +0.388735 → +0.387834 |   8,135 → 8,068 |    277 → 260 |                  36 → 36 |
| Two-hour delay        |   14 |       +0.979026 → +1.005987 | 14,096 → 14,365 |      50 → 50 |                  72 → 54 |
| Half depth both ways  |    7 |       +0.032836 → +0.038146 |   1,661 → 1,581 |    239 → 159 |                    5 → 5 |
| Half depth both ways  |   14 |       +0.126172 → +0.126179 |   3,907 → 3,910 |    226 → 226 |                  88 → 88 |
| Quarter depth on exit |   14 |       −2.097266 → −2.098500 |         24 → 24 |      24 → 24 |            4,516 → 4,516 |

Higher costs alone use each policy's prior approval. Execution shocks share Guarded's prior approval. Cash excludes unsold DAI. In the quarter-depth exit shock all 4,540 fortnights ended with less spendable XOR. **Maximum drawdown worsened from 24.01% to 24.51%.** A blocked sale receives zero credit in equity while the ledger retains the tokens. Higher costs combined with half depth produced no trades. Hourly reserves cannot establish intrahour prices, executable quotes or how trading would affect subsequent reserves.

## Sizing and entry rules

Curve retains [Guarded's peak-equity check](bots-xor-dai-super-smart-guarded.md#entry-budget) and [whole-lot accounting](../bots-guarded-liquidation.md). A proposed trade must fit the remaining room for an 8% decline from peak equity in the entry stress model. It can still lose more. Each signal freezes a principal, which the paper engine checks again against the fresh offer. Open DAI and the unspent network fee reserve cannot fund increases.

The faster schedule requires a reviewed ceiling of at most 3 XOR and combined fixed fees of at most 12% of base $B$. Under the [existing price and impact conditions](../bots-quant-loop.md#super-smart--dynamic), the first purchase can reach $47B/40$ before any gains. It must fit 2.5% impact and 85% of the reviewed limit. This exposes more starting capital.

For settled positive gain $G$, the faster schedule proposes the following increase, subject to the reviewed maximum and enough gains to cover 25% of the enlarged principal.

$$
\Delta=\min\left(\frac{2G}{3},\ \max\left(\frac{3G}{5},G-\left\lceil\frac{3B}{16}\right\rceil\right),\ \frac{2B}{5}+\frac{G}{12}\right)
$$

Each positive fractional allowance rounds down separately in base units. The retained amount rounds up. This removes the jump at $G=B/2$. With a 2 XOR base and 1 XOR gain, the desired repeat is 2.625 XOR, down from 2.666667.

The extra test for a faster repeat estimates the cost of reversing the proposed size $q$ at unchanged reserves. Write $M$ for the reviewed maximum, $i_M$ for its observed impact, $c$ for the combined pool and slippage rates, $F$ for both network fees and $C$ for cash.

$$
i_q=\frac{q i_M}{M(1-i_M)+q i_M},\qquad
q+F-\left\lfloor q(1-c)\frac{1-i_q}{1+i_q}\right\rfloor \le 0.045C
$$

Impact rounds up to basis points. If this screen fails the bot tries at most the base. The guarded ladder can still reduce or reject the result. We tried applying this additional hurdle to the slower schedule too. It cut the higher-cost 14-day mean to 0.616379 XOR and the number of trips to 8,734. The final slower schedule retains the earlier support checks and peak budget.

- With 122 hours or less to go, the first purchase must pass the late recovery check. With up to 126 hours left, a positive 24-hour move while still below the 48-hour close also requires both fees and principal covered at the second-highest sustained daily price. A sustained price needs two consecutive closes.
- With more than 126 hours, a recovered, unexpanded opening on the faster schedule can use a bid covering full costs at both sustained levels and 140% of cost at the peak. It allows a shortfall at the latest close of at most 6% of principal. The 25% buffer case is excluded.
- With more than six days, a quiet base opening on the faster schedule can use a different bid when the five worst two-hour declines average at most 1%. At the close, both sustained levels and the peak, projected shortfalls after costs may reach 12%, 10% and 6% of principal respectively. **This bid can require a recovery beyond the observed high.** Other price floors and risk checks still apply.
- For a ceiling up to 3 XOR and fees above 12% through 15% of base, a quiet base repeat with over five days left and realized gains covering half the base can reduce the recovery minimum by up to 2%. It needs 3% net support on two days and 20% at the high. A base repeat meeting the time and gain conditions can take 3% net after 48 hours. Earlier break-even and settlement requirements take precedence.

The methods draw on [Angeris and colleagues on constant-product markets](https://arxiv.org/abs/1911.03380), [Nystrup and colleagues on sizing in response to drawdown](https://web.stanford.edu/~boyd/papers/multiperiod_portfolio_drawdown.html) and [Li, Dahmani and Cai on fees and delays in automated markets](https://arxiv.org/abs/2605.06060). The thresholds, bid rules and sizing function are experimental choices for this simulation. Those studies provide no performance guarantee for this pair.

## Reproduction and future evaluation

Run the [historical comparison](../../scripts/bots/super-smart-compare.ts) from the repository root with Node 26. The [study guide](../bots-super-smart-forward.md) describes the two separate trials and sampling options.

```sh
node .yarn/releases/yarn-4.18.1.cjs tsx scripts/bots/super-smart-compare.ts --curve > /tmp/xor-curve.csv
cmp /tmp/xor-curve.csv docs/reports/bots-xor-dai-super-smart-curve.csv
```

The [new local manifest](bots-xor-dai-super-smart-curve-forward.json) was frozen on 15 December 2026 at 13:48:20 UTC. Its SHA-256 is `c6e011b94c3a4d70b7915e87afdbb63bb25b05e2597fa07baa534843f43d03e1`. The [initial receipt](bots-xor-dai-super-smart-curve-receipt.json) covers three existing raw pages with one excluded leading close, 166 of 167 warmup hours and **zero scored hours**. The 14:00 UTC close finishes warmup. The 672 scoring hours run from 15 December 2026 at 15:00 UTC through 12 January 2027 at 14:00 UTC. Guarded and Curve use identical observations under two cost assumptions and three execution conditions. This local freeze cannot independently prove the time of acquisition.

The earlier Pulse versus Guarded trial has its own source snapshot and manifest. Keep them separate. To resume the new study from this machine's retained snapshot, run the read-only capture and offline check below. Preserve every receipt and verify the ordered page digests before scoring.

```sh
cd output/xor-study/curve/forward/frozen
manifest=c6e011b94c3a4d70b7915e87afdbb63bb25b05e2597fa07baa534843f43d03e1
stamp=$(date -u +%Y%m%dT%H%M%SZ)
node --import tsx scripts/bots/super-smart-capture.ts manifest.json "$manifest" ../pages > "../capture-$stamp.json"
node --import tsx scripts/bots/super-smart-forward.ts check manifest.json "$manifest" ../pages/*.json > "../check-$stamp.json"
```

After all observations have been verified, set `evidence` to the reviewed final receipt's `evidenceSha256`. The scorer rejects incomplete or altered panels.

```sh
node --import tsx scripts/bots/super-smart-forward.ts score manifest.json "$manifest" "$evidence" ../pages/*.json > ../score.json
```
