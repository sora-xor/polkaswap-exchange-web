# Super Smart on XOR/DAI · How long did a price hold?

**15 December 2026, through 08:00 UTC (17:00 Tokyo).** Super Smart now checks whether a price persisted for two adjacent hourly closes. At 2 XOR per order its largest recent gain was already close to the limit of the recorded price path. The new checks made **no difference to the most recent 14 days**. On earlier data they helped most when larger orders risked being left in DAI.

Super Smart is an opt-in paper strategy under **Bots → Try a strategy → XOR → DAI** and **Strategy Studio**. The existing policy ID picks up the revised checks. Smart remains the default. This is a retrospective study. Each simulated user starts with 10 XOR, including 2 XOR reserved for network charges. Paper fills generate no actual fees.

## Results users would have seen

The [previous Super Smart](bots-xor-dai-super-smart-events.md) and this revision used the same fills and kept the same order size throughout each of the latest sessions. The latest fortnight covers 336 observations from 1 December 09:00 to 15 December 08:00 UTC. No DAI remained in these latest sessions.

| Order | Standard net XOR | Standard trips | Higher-cost net XOR | Higher-cost trips | Higher-cost losing sales |
| ----- | ---------------: | -------------: | ------------------: | ----------------: | -----------------------: |
| 1 XOR |        +0.561961 |              2 |                   0 |                 0 |                        0 |
| 2 XOR |        +1.573213 |              5 |           +1.249284 |                 2 |                        0 |
| 3 XOR |        +2.515610 |              5 |           +1.884823 |                 4 |                        1 |

At 2 XOR, the fifth trip contributed only +0.000704 XOR. The [offline optimization](bots-xor-dai-super-smart-events.md#how-many-profitable-trips-were-possible) gives +1.573213 as the best achievable result among schedules consisting entirely of profitable 2 XOR trips at the standard modeled costs. The latest seven days alone gained 0.012264 XOR at standard costs. At higher costs a 3 XOR order **lost 0.458785 XOR** over that week. Both versions tied across the 25 most recent hourly cutoffs at each size and cost schedule.

## Matched history

For each start we replayed the preceding version and the revised version. The first fixed panel has 4,872 hourly closes from 1 March 01:00 through 20 September 00:00. The second has 1,008 from 2 November 13:00 through 14 December 12:00 UTC. No start spans the gap. An earlier close within the same panel can contribute to the 168-hour lookback.

**Standard costs, 219 overlapping fortnightly sessions started one day apart**

| Order | Completed trips | Idle starts | Losing sales | Losing starts after marking DAI | Open DAI positions | Mean net cash per start in XOR |  Worst drawdown |
| ----- | --------------: | ----------: | -----------: | ------------------------------: | -----------------: | -----------------------------: | --------------: |
| 1 XOR |       260 → 269 |     76 → 67 |        3 → 3 |                           4 → 4 |              1 → 1 |          +0.210037 → +0.211658 |   4.70% → 4.70% |
| 2 XOR |       688 → 689 |       0 → 0 |        2 → 2 |                           0 → 0 |              0 → 0 |          +0.966587 → +0.967693 |   9.78% → 9.78% |
| 3 XOR |       619 → 628 |       0 → 0 |        4 → 4 |                           3 → 1 |              2 → 0 |          +1.194082 → +1.241489 | 24.18% → 13.58% |

Gross sales count activity. A losing sale measures the shortfall on that round trip after both legs. Cash gain is final XOR held minus 10. Marked gain includes the estimated proceeds from swapping any remaining DAI back to XOR after modeled costs. A marked gain can be unavailable for execution under the reviewed impact limit. An idle start has zero fills. Sums across overlapping starts cannot describe one wallet’s return.

**What drove the results**

- For 2 XOR, four starts improved, 214 tied and one did worse. The 13 April start gave up 0.534852 XOR, ending ahead by 0.683393. Improvements came on 14 April, 15 April, 24 July and 22 November. Across 233 weekly starts, completed trips stayed at 372, with 15 idle weeks and two losing sales. Mean weekly cash gain rose from +0.437844 to +0.438773. Neither the 35 separate weeks nor the 17 separate fortnights aligned to panel ends improved at this size.
- For 3 XOR the entire daily-start fortnight improvement came from 30 March, 31 March and 7 April. Starting on 30 March the prior model bought into an isolated high and finished with 6.899979 XOR and 13.885296 DAI, worth about 7.605468 XOR altogether. The revised model first entered on 6 April, closed four lots and finished with 11.981495 XOR. At higher costs that same revised start left 7.737048 XOR and 23.340537 DAI, worth 8.928842 XOR. That is still a loss.
- For 1 XOR at higher costs, the change from 12 losing fortnights to three and 11 open positions to two mostly traces to one April decline. A 5 April start waited four extra hours for a repeat purchase. The revised run ended with +0.807346 XOR and no DAI. At standard costs, more activity raised average hours below the previous high from 46.12 to 48.22 per fortnight.
- The [daily paired changes](bots-xor-dai-super-smart-duration-changes.csv) contain the 64 changed records across both costs, both durations and all sizes. The [session results](bots-xor-dai-super-smart-duration-sessions.csv) include unchanged starts in the totals.

**Starting every hour** exposes outcomes missed by the daily grid. At 2 XOR the 5,210 overlapping fortnights gained 14 more trips, 16,277 → 16,291. Losing sales stayed at 140 and losing sessions at ten. The mean cash gain increased by 0.000816 XOR. There were 114 improvements and 30 declines. At 1 XOR, idle starts fell from 1,821 to 1,606. At 3 XOR, marked losses fell from 49 to ten and open lots from 42 to three. Cash losses fell from 51 to 12. Losing sales **rose from 131 to 141**. None of these counts represent independent observations.

## A price supported across two closes

Let $p_t$ be the completed close in XOR per DAI. Define the sustained price on a consecutive block of hours $I$ by

$$
S(I)=\max_{i,i+1\in I}\min(p_i,p_{i+1}).
$$

A single high print cannot raise this level by itself. Define $S_{12}$ and $S_{24}$ on the last 12 and 24 closes. Split the lookback backwards from the signal into complete 24-close blocks. Let $D_2$ be the second-largest $S$ across them. Ties from distinct days count independently. A pair straddling a boundary never counts as two days. Custom 96–192 hour lookbacks discard the oldest incomplete block for this statistic only.

Let $O$ be the order in base units, $F$ the combined network quotes, $C=O+\max(F,\lceil 9O/100\rceil)$ and $H$ the existing full-lookback upper quartile. For a proposed DAI output $q$, coverage at $p$ means $qp$ reaches the specified XOR amount after converting both tokens’ decimals. Each required DAI minimum rounds up. These are historical price tests. They predict neither an executable future quote nor the chance of a gain.

1. **Opening after a recovery.** When the current close is at least as high as both 24 and 48 hours earlier, the new alternative requires $qH\ge C$ and $qD_2\ge C+\lceil 0.15O\rceil$. It applies only with more than five days left, at least 24 contiguous price runs, combined fees strictly between 9% and 25% of the order and no 25% cushion. The [existing Super Smart screen](bots-xor-dai-super-smart-events.md#how-the-bid-works) and market vetoes still apply.
2. **Opening in a wide daily range.** If the daily high is at least 112% of the low and $F<0.09O$, the bid must also cover $C-\lfloor 0.05O\rfloor$ at $S_{24}$. Low fees relative to order size can coincide with substantial impact.
3. **After a steep fall.** If $10p_t\le7p_{t-48}$, every repeat and either of the two specially screened opening types must cover $C+\lceil 0.10O\rceil$ at $S_{12}$. The opening types are the wide-range case above and orders with fees strictly above 12%. This floor applies even if the other strategies agree.

Only completed closes enter the signal. The later fill rechecks output, time, both fees and impact. The implementation adds one linear scan over adjacent prices, retains the exact integers, and leaves exits, inventory, approval limits, settlement and fee reserves intact.

## Costs, execution and risk

The base replay uses the recorded SORA v2 XYK pools. The pool fee on XOR is 0.6%. Each standard leg costs 0.100020612589707326 XOR in network fees and takes 0.5% slippage on output. The higher scenario uses 0.125025765737134158 XOR and 1%. These fixed scenarios are not forecasts of current charges.

- **Liquidity sensitivity.** The [27 combinations](bots-xor-dai-super-smart-duration-costs.csv) scale both sides of the pool to 75%, 100% or 125% for fills while preserving the signal history. Network fees are 80%, 100% or 120% of standard rounded to base units. Slippage is 0.25%, 0.5% or 1%. Across 219 daily fortnight starts at 2 XOR, mean cash improved in 20 combinations and declined in seven. The worst difference was −0.008080 XOR per start. No combination increased the count of losing sessions after valuation, but the revised count ranged from zero to 27. The latest fortnight tied the control in every combination.
- **Review limits.** The projection uses a 20% ceiling. A separate SDK replay tests the tighter limits derived from prior reviews. The first prototype applied the steep-fall check to every opening. At a 6% impact limit it skipped an April trade and turned a later start into a loss. Narrowing the check to the existing risk cases restored it. Across 191 comparable 2 XOR fortnights all finished positive under standard costs, with 576 → 577 sales. Higher-cost 3 XOR weekly starts still had 25 cash losses in 219 starts and six open lots under reviewed limits.
- **Execution delay.** Both policies saw identical simulated waits, one hour 90% of the time and two hours otherwise. Only one request could be outstanding. Of 128 seeded schedules at 2 XOR, revised cash improved in 85 and declined in 43 over 219 fortnightly starts. The mean advantage was about 0.000826 XOR per start. Both averaged 1.34 marked losses and 1.49 open lots per schedule. With two-hour waits throughout, the revised aggregate was **0.40922 XOR lower** than before. Nine sessions lost cash, five remained down after valuation and ten retained DAI. Timing uncertainty outweighed the measured improvement.
- **Tail loss and time.** The session CSV averages the lowest 5% of marked outcomes with fractional weight on the cutoff observation. At 3 XOR the mean of this lower tail rose from −0.402546 to +0.009430 XOR for standard daily fortnights. The worst outcome was still −0.163479. We count consecutive hourly marks strictly below the running high including starting capital. A return to that high ends the drawdown. Unrecovered spells stop at expiry. For 3 XOR the mean longest spell fell from 63.26 to 60.64 hours. The 95th percentile stayed at 137 hours. Timings in the CSV are for daily starts only.

## Literature and model selection

This targeted review extends the [earlier work on event time and stopping](bots-xor-dai-super-smart-events.md#research-and-model-selection). Several recent sources are preprints. The price rule and thresholds are new hypotheses for this replay. None of these papers validates returns on XOR/DAI.

| Research question                             | Evidence and consequence for the experiment                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How much weight should a stale price receive? | Engle and Russell’s [conditional duration model](https://ideas.repec.org/a/ecm/emetrp/v66y1998i5p1127-1162.html) studies irregular arrivals. [The Econometrics of Financial Duration Modeling](https://arxiv.org/abs/2208.02098) shows sensitivity to the tails of duration distributions. We tested both elapsed-time and event-based measures. The two-close statistic avoids fitting a duration distribution to sparse hourly snapshots. Two closes can still reflect one stale quote. |
| Can a price bounce be monetized?              | [Optimal Trading of Microstructure Mean Reversion](https://arxiv.org/abs/2608.00885) models a limit order book at much shorter timescales. [Trading regret under transaction costs](https://arxiv.org/abs/2612.17402) compares the finite-horizon profits of traders with different information. We required actual after-fee sale proceeds, retaining the perfect-information bound only as a diagnostic.                                                                                |
| How should risk include time?                 | [The Temporal Dimension of Risk](https://arxiv.org/abs/1501.01573) treats duration as a risk dimension. [Drawdown Risk Beyond Brownian Motion](https://arxiv.org/abs/2608.00127) and [When is the deepest drawdown also the longest?](https://arxiv.org/abs/2610.41990) study how return structure affects depth and recovery time. We report both on recorded paths. We do not assume independent increments.                                                                            |
| What could the replay miss?                   | [A dynamic equilibrium model for AMMs](https://arxiv.org/abs/2603.08603) explicitly models arbitrageurs and liquidity providers. [Automated Liquidity](https://arxiv.org/abs/2601.11375) studies price impact and cycles. [Latency and execution policy](https://arxiv.org/abs/2504.00846) motivates separate delay tests, though its setting is a limit order book. Scaling reserves and delaying quotes cannot reconstruct how other traders would respond to a real swap.              |
| How much confidence does the search warrant?  | [Romano and Wolf](https://users.ssc.wisc.edu/~behansen/718/RomanoWolf2005.pdf) describe controlling false selections across related tests. Our exploratory ranges are conditional on the chosen policy and carry no adjustment for searching many specifications. They provide no basis for a claim of statistical significance.                                                                                                                                                          |

**Screening and negative results.** The first 140 days supplied the initial comparisons of duration, trend and coverage. One search alone compared 288 first-purchase rules and 288 repeat rules, varying the price statistic, trend check, remaining time and two required margins. Only four first-purchase variants and no repeat variants added completed trades without reducing cash or increasing open lots, losing sales or losing sessions in any of the four screening scenarios. Closely related rules can select exactly the same purchases. At 2 XOR the four additional openings affected 13 April, 15 April, 24 July and 23 November. Later-period checks informed the restriction of the new opening to the existing fee band. A broader opening hurt 3 XOR in the later data. Requiring a sale to improve on a rising prior quote helped some 2 XOR starts but left more DAI unsold at other sizes. Refusing repeat entries with 24 hours left would have avoided a recent losing 3 XOR sale. It removed nine successful 2 XOR sales across the early standard fortnights, costing about 2.07 XOR in aggregate. The current exit and 12-hour entry cutoff remain unchanged.

**Dependence.** Within each fixed panel we took revised minus prior cash for the same start. For each of 10,000 replicates, we drew uniform block starts with replacement, wrapped each block inside its own panel and truncated the final block to reproduce the exact sample length. Blocks lasted one session or twice that duration, with seed 20261215. For standard 2 XOR fortnights the observed mean improvement per start was 0.001106 XOR. The central 95% resampled ranges were [−0.001741, +0.004225] for 14-day blocks and [−0.001336, +0.003588] for 28-day blocks. Both include zero. Repeated use of these panels for earlier revisions and the later fee-band and cap corrections rule out treating the evaluation as a blind forward test.

## Verification

The [SORA v2 Pi indexer](https://pi.soramitsu.io/graphql) was checked again through the [15 December 08:00 UTC close](../../tests/fixtures/bot-trading/xorDaiSuperEvents20261215.json). The response digest matched across 21 hourly observations for each of seven assets. The local gap search found no independent continuous series long enough for a new full session with the default warm-up. In particular the longest additional isolated segment between the two fixed panels was only 163 hours.

A separate SDK ledger reproduced 132,526 paper quote decisions including 1,633 fills across sizes, costs and impact limits. A separate calculation matched 3,726 projected sessions and 60 aggregates. We also checked 482,592 boundary cases for entry, 8,664 for exit and 1,940 for custom lookbacks. SDK and conservative projection outcomes can differ in the last base units.

Run the offline regressions from the project root with Node 26 and the pinned Yarn release.

```sh
yarn vitest run --config vitest.config.mjs --project unit tests/unit/features/bot-trading/{quote-target,quant-round-trip}.spec.ts
```

The tests cover block alignment, repeated peaks, strict fee thresholds, the exact 48-hour comparison, malformed evidence, adverse future observations, real archived purchases and settlement. The CSVs retain the broader experiments. A future forward check should freeze both rules before new observations arrive, score consecutive separate weeks and fortnights with their reviewed limits, and retain failed quotes and unsold DAI.
