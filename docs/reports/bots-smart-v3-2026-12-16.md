# Smart on XOR/DAI, 16 December 2026

**Local candidate for new Smart reviews.** The 14 days ending at 01:00 UTC on 16 December finished with 12.049518 spendable XOR from 10 XOR, seven completed purchases and sales, and 3.56% maximum drawdown in an hourly simulation. Existing Smart sessions keep their approved rules. No live funds were traded and this report does not record a production deployment.

## What changed for a user

[Start auto trading](../bots-quant-loop.md#start-auto-trading) still opens one Smart review. Manual choices remain available. The review shows the normal price impact limit and the 5% sale limit. The 10 XOR allocation includes a separate 2 XOR fee reserve. The live base order is 2 XOR and the maximum is 3 XOR. A review covers 14 days. Expiry can leave DAI in the wallet.

The new policy identifier is `smart-v3`. Existing `smart-v2` and `super-smart-orbit` records keep their original sizing and exit limits, including after a restart. Fresh reviews are required to change versions. The 5% ceiling applies to admission of quoted trades. The wallet still signs a minimum output with the existing 0.5% slippage setting. An accepted quote cannot guarantee inclusion, a particular realized impact or the final network fee. The bot checks a direct XYK quote. The existing default liquidity source selection can route differently on chain.

## Comparable windows

Each row uses 336 consecutive hourly pool observations, all required warmup history, a one-hour delay between the signal and execution, and the same directional fees for both policies. Amounts include pool fees, network fees and 0.5% adverse slippage on each leg. Each swap counts once. A round trip requires all the purchased DAI to be sold. All ordinary cases here finished flat with no losing cycles.

| Last close UTC | Earlier Smart swaps | New swaps | Earlier net XOR | New net XOR | Earlier drawdown | New drawdown |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dec 15, 14:00 | 12 | 12 | +1.986145 | +1.991110 | 3.46% | 3.56% |
| Dec 15, 15:00 | 12 | 12 | +1.986145 | +1.991110 | 3.46% | 3.56% |
| Dec 16, 00:00 | 10 | 14 | +1.922159 | +2.049518 | 3.95% | 3.56% |
| Dec 16, 01:00 | 10 | 14 | +1.922159 | +2.049518 | 3.95% | 3.56% |

The original window gained only 0.004965 XOR more. Its swap count stayed at 12 and drawdown rose 0.10 percentage points. The later window included the recovery that closed a seventh purchase. The latest gain exceeded the matched control by 0.127359 XOR. Network fees totaled 1.400289 XOR and modeled pool fees totaled 0.245612 XOR. Those amounts have already been deducted. The two-hour delay gave the same full-depth results in these windows.

The strategy was developed on the earlier data through midnight. At 00:59 UTC the replay rules were fixed. The 01:00 UTC rollover adds just one new observation, sharing 335 hours with the midnight test. The last trade had already closed. This is a regression check with very little new evidence. Thresholds have been tested repeatedly on this market. Future losses remain possible.

## How the order sizes work

All amounts and comparisons use integer token units. The sizing inputs come from completed observations and settled XOR. A smaller hypothetical exit pool is applied only after purchase. The bot cannot see the stress scenario when choosing an order.

- **Opening.** Let $I$ be estimated impact for the maximum $M$ and $z$ the proposed purchase. The XYK estimate for the smaller purchase is $i=zI/(M(1-I)+zI)$, rounded up to a basis point. Half the prospective DAI at quarter depth has impact odds of approximately $2i$. Allowing another 25% increase in the odds gives a check of $2.5i \\le 0.05/0.95$. An enlarged opening that fails this check steps down to at most 115% of base. This heuristic does not guarantee that even a half will sell. A maximum-order impact above 5% combined with a two-hour downside tail above 10% limits the opening to seven eighths of base before the ordinary risk checks.
- **Repeats.** With settled gains $G$ of at least half the base $B$, maximum-order impact at most 3% and the lower-fee schedule, the candidate can use $\\min(M,B+\\lfloor3G/4\\rfloor)$. The original reversal-cost, price-support, expiry and peak-equity screens still apply. A smaller repeat of $\\lfloor7B/8\\rfloor$ can replace an eligible increase only when gains pay for the whole smaller purchase and both fees. It requires a rising trend, downside tail at most 5%, estimated delay loss at most 1%, support sustained through the day, and no falling event or crash signal.
- **Exits.** When four to five days remain, a fresh enlarged repeat with settled gains covering 60% to under two thirds of principal can accept a net 1% gain in its first six hours. Break-even and settlement rules keep priority. The usual 8% peak-equity check is a purchase screen. It cannot bound realized drawdown.

At midnight the purchases in XOR were 2.300000, 2.764627, 2.805759, 3.000000, 3.000000, 3.000000 and 1.750000. The last purchase was funded entirely by settled gains including both network fees. It earned 0.058408 XOR net. The extra trades in the ordinary replay were separate cycles. No purchase was divided to inflate the count.

For a check on whether to force more turnover, the [hindsight bound](../../tests/unit/features/bot-trading/smart-frequency-bound.spec.ts) allows any order through 3 XOR and relaxes entry and impact constraints. At 3.56% maximum drawdown the midnight window admits at most 1.999192 XOR of net gains from eight profitable whole-position hourly cycles under this model. At that drawdown the earlier window's seven-cycle bound is 1.834792 XOR. These bounds apply to the specified hourly reserves, costs and fill model. They do not cover intrahour prices, improved fills or alternate venues.

## What happened when exit liquidity fell

For these scenarios only the exit and liquidation reserves are reduced. The normal reviewed limit was 4%. New Smart permits sales up to 5% and stops purchases for the session after a sale above the normal limit or a partial sale. The [position accounting](../bots-guarded-liquidation.md) requires a verified over-limit full quote before a new quote for half the first purchase. It prices the rest at a later close. The first sale's effect on the pool is carried forward on the second quote. Both sales pay a fee, use separately rounded minimums and retain the original opening time. The rest stays exposed until it sells.

| Exit reserves, Dec 16 at 01:00 UTC | Swaps | Completed cycles | Spendable XOR | Drawdown | DAI at expiry |
| --- | ---: | ---: | ---: | ---: | --- |
| 100% | 14 | 7 | 12.049518 | 3.56% | None |
| 50% | 2 | 1 | 10.931933 | 3.84% | None |
| 25% | 3 | 1 | 10.669225 | 14.42% | None |
| 20% | 2 | 0 | 8.566565 | 24.01% | Half remained |

The older policy could not sell at half or quarter depth. Its 24.51% drawdown reflected 7.549979 XOR cash and a blocked DAI position with zero liquidation credit. At quarter depth new Smart could initially quote half, contributing 0.958467 XOR to marked equity, with no credit for the other half. At recovery it sold each part on separate closes. A two-hour delay reduced net gains to 0.461049 XOR and separated the sales by 65 hours in the midnight window. At 20% depth the midnight run never sold, while the next window sold only half. Cash excludes the value of unsold DAI. Neither a blocked mark nor an incomplete sale establishes the eventual realized loss.

## Broader results and tradeoffs

The [full comparison](bots-smart-v3-2026-12-16.csv) uses disjoint historical panels from March 1 through September 20 and November 4 through December 16 UTC, with no interpolation across the gap. Starts overlap hourly within each panel. Each start resets the 10 XOR account. Counts and sums across starts are correlated and cannot be compounded as investment returns.

The earlier policy originally derived a limit of 2% through 20% from past observations and quotes. `matched5` caps the shared normal limit at 5% for both versions. The new version can still use up to 5% on exits when the normal limit is lower. `reviewed` keeps the prior policy's original limit, showing the actual cost of the new ceiling.

| Days | Policy and normal limit | Starts | Idle | Completed cycles | Losing cycles | Mean cash change in XOR | Mean drawdown |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 7 | Earlier, original | 5,212 | 193 | 8,595 | 0 | +0.460654 | 4.14% |
| 7 | Earlier, capped | 5,212 | 927 | 6,758 | 73 | +0.312316 | 3.32% |
| 7 | New, capped | 5,212 | 889 | 6,945 | 24 | +0.329191 | 3.34% |
| 14 | Earlier, original | 4,540 | 0 | 15,345 | 0 | +1.074043 | 4.70% |
| 14 | Earlier, capped | 4,540 | 323 | 12,418 | 6 | +0.781026 | 4.04% |
| 14 | New, capped | 4,540 | 323 | 12,750 | 0 | +0.786405 | 4.01% |

The 5% ceiling excluded many older, thinner markets. Compared with the original policy the new version traded less and averaged lower gains over the broad history. At comparable ceilings it completed 332 more 14-day cycles. Cash improved in 561 of those starts, declined in 360 and was unchanged in the rest. The 24 losing weekly cycles came from a single shared entry hour. The latest single week still completed just one cycle for +0.012264 XOR.

- At quarter exit depth, **3,503 of 4,540** new 14-day sessions ended with unsold DAI. Worst drawdown reached 24.51%. Average spendable XOR fell by 1.372022. At two-hour delay and ordinary depth, 64 cycles lost money and 24 sessions ended with unsold DAI.
- In an independent ledger check at midnight, keeping the approval and marks at 0.5% slippage while simulating better actual fills changed later orders. With no adverse slippage the bot gained 2.183010 XOR in 12 swaps. Charging 0.25% per leg produced 2.164734 XOR in 14 swaps. The trade count can decrease when earlier profits change a later exit target.
- With 25% higher network fees and 1% adverse slippage, both versions completed only three cycles in the midnight fortnight, earning 1.589269 XOR with 4.15% drawdown. Across the longer 14-day panel the new policy had 16 losing cycles versus 10 for the earlier policy at comparable ceilings.
- The 17 nonoverlapping 14-day tests using the broadest permitted review per version produced 46 new cycles against 54 earlier cycles, and average gains of 0.674337 versus 1.082044 XOR. Different fee assumptions, limits and fill quality can change which trades qualify.

## Reproduction and evidence

Run `node --import tsx scripts/bots/super-smart-compare.ts --smart-next` from the repository root with Node 26. The [individual windows](bots-smart-v3-windows.csv) include both lags and four depth settings. [Smart v3 tests](../../tests/unit/features/bot-trading/smart-v3.spec.ts) pin the main comparisons. The [launch test](../../tests/unit/features/bot-trading/smart-launch.spec.ts) exercises the unsigned review with [the next verified close and fees](../../tests/fixtures/bot-trading/xorDaiSmartForward20261216.json).

The [midnight Pi page](bots-smart-2026-12-16-hourly.json) contributes nine completed hourly observations. The other 999 matched the prior 1,008-hour archive. The subsequent archive matched all 1,007 overlapping hours. Each additional close was checked against finalized SORA v2 MOF2 state, including block time boundaries, pool reserves, metadata and denomination. The 01:00 UTC close was block 28,739,860. Mainnet read-only fee estimates at blocks 28,739,445 and 28,739,894 used 0.100020612589707326 XOR in each direction. The buy pool rate was 0.6%. The sell rates were 0.600000000000000026% and 0.600000000000000019% respectively. These snapshots do not reconstruct historical fees at each trade. Earlier December windows in the comparison use the midnight fees. Actual inclusion, price movement, fees on failed attempts and interrupted sessions can change outcomes.

## Local verification

The production build passed the static route check across 831 reachable modules, 45 route fragments and five required page bindings. All 194 bot unit suites passed across the final shard runs. Two timeouts during the concurrent build passed individually and again in their original groups with the original time limits. The two comparison and forward suites passed 25 tests. Translation checks passed 13 tests across the synchronized catalogs. Localization checks do not assess the quality of every translation.

The TypeScript check still reports 599 diagnostics at the same file locations as the earlier local check, with none in the changed strategy or execution files. Wallet, approval, cancellation, receipt and reload tests used mocks. Public history and fee checks were read-only. This evidence does not certify live execution or the public deployment.
