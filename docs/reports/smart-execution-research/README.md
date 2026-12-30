# Can Smart earn more after fees?

SORA v2 · XOR/DAI · Research review and development diagnostics · 21 December 2026 UTC

**The current evidence does not support a profit claim for users.** The most useful next step is to test whether a _different entry time_ can fund the exit and an extra network charge while preserving the existing cash reserve. Two simpler fixes failed here. Resizing could not achieve that on any of the 44 extra round trips at their recorded execution prices. A new forecast based on relative reserve changes rejected every observed first order.

At the upper bound on a fresh order, the simulated DAI price of XOR must fall by **more than 16.36%** between the two fills just to gain XOR under 50 basis point haircuts, before pool impact. One additional fee raises this to **22.01%**. Preserving the whole wallet’s DAI value can require a later rebound as well.

This is an exploratory audit of the [previous experiment](../smart-dual-margin/README.md). The [numerical results](summary.json), [integer calculations](../../../scripts/bots/smart-execution-research.ts) and [reproduction script](../../../scripts/bots/smart-execution-research-report.ts) are available locally. There was no live change or holdout access.

## What improved for users in the simulation?

The reference allows one early entry per group. Expansion keeps that limit and allows another route to qualify before anyone signs. All figures below use the same 1,800 approved allocations per policy and book. The two books model hourly replenishment and persistence of simulated impact through unchanged observations. Each row uses repeated wallets over the same history. A dual win requires a settled wallet with more spendable XOR and a higher DAI spot value than at launch.

| Metric                                              | Hourly reference → expansion | Persistent reference → expansion |
| --------------------------------------------------- | ---------------------------: | -------------------------------: |
| Completed round trips                               |                    606 → 654 |                        505 → 557 |
| Idle approvals                                      |                1,328 → 1,272 |                    1,434 → 1,378 |
| Paid failures                                       |                       9 → 13 |                            5 → 9 |
| Unfinished wallets                                  |                      27 → 31 |                          19 → 19 |
| Worst individual drawdown                           |                7.91% → 7.91% |                    7.91% → 7.91% |
| Total spendable gain after fees, XOR                |            64.9700 → 63.2167 |                67.1027 → 69.9293 |
| Settled dual gains                                  |                    192 → 224 |                        166 → 198 |
| Of those, where passive XOR gained in DAI           |                    118 → 150 |                         92 → 124 |
| Of those, where passive XOR was flat or down in DAI |                  **74 → 74** |                      **74 → 74** |
| Dual gains after one extra network charge           |                  **61 → 61** |                      **49 → 49** |

All 32 net additional dual wins per book came in the category where holding XOR also appreciated in DAI. The trades did add XOR. The number overcoming flat or falling XOR purchasing power stayed at 74. Across all approvals, median spendable change stayed at zero and the median marked DAI return was about −0.63%. The totals cannot be compounded into a return for one user.

Deleting the June 28 and July 12 starts together erased the 32-win improvement under both assumptions. Four additional failures remained, and the cash difference became +1.7107 and +1.1710 XOR, respectively. Across all 12 adjacent pairs of 14-day starts within panels, the hourly cash difference ranged from −3.6065 to +1.7107 XOR and the persistent difference from +1.0793 to +2.8690. No deletion improved the relative worst drawdown. The deletion removes contributions to the score. It leaves later decisions and carried receipt history unchanged.

## Literature review

The papers motivate the following tests. Their estimates of liquidity, arrival rates, arbitrage profit and trading costs are specific to their settings. We use only local simulation inputs for the numbers above and below.

### When can trading cover its costs?

| Research                                                                                                                                                         | Finding and application to Smart                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Altarovici, Reppen & Soner, _Optimal Consumption and Investment with Fixed and Proportional Transaction Costs_](https://arxiv.org/pdf/1610.03958#page=10), §2.3 | Compare leaving the position alone with paying to move to the best feasible size. Include zero as an action. The infinite-horizon portfolio solution gives no universal 14-day entry threshold.                                  |
| [Cartea, Drissi & Monga, _Decentralised Finance and Automated Market Making_](https://arxiv.org/pdf/2307.03499#page=8), §§2–3                                    | Constant-product curvature makes trading cost depend on both size and depth. Price the whole round trip at stressed reserves. Their competing-venue signals and terminal liquidation assumptions require separate evidence here. |
| [Milionis, Moallemi & Roughgarden, _Automated Market Making and Arbitrage Profits in the Presence of Fees_](https://arxiv.org/abs/2305.14604)                    | Fees and discrete execution times restrict profitable arbitrage opportunities. Derive an explicit cost boundary. Smart has no guaranteed outside hedge or reference-price convergence.                                           |
| [Adams et al., _Don’t Let MEV Slip_](https://arxiv.org/abs/2309.13648)                                                                                           | In two Uniswap pools, gas was the main cost for small swaps while impact and slippage mattered more for large swaps. Separate fixed charges from size-dependent loss in this pool and check where the risk limits bind.          |
| [Angeris et al., _Optimal Routing for Constant Function Market Makers_](https://arxiv.org/pdf/2204.05238#page=12), §5                                            | A fixed charge for each activated venue changes the optimization problem. For Smart, explicitly compare which orders to activate, including none. Independent wallets each pay their own charge and draw from one changing book. |

### What can survive a delay?

| Research                                                                                                                                                | Finding and application to Smart                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Cartea & Sánchez-Betancourt, _Optimal execution with stochastic delay_](https://link.springer.com/article/10.1007/s00780-022-00491-w)                  | Urgency changes the trade-off between fill probability and price protection. Compare submission with the value of waiting while an order is pending. Charge failed transactions locally. Their foreign exchange latency model cannot supply SORA v2 fill probabilities. |
| [Bergault, Hafsi & Sánchez-Betancourt, _Trading in CEXs and DEXs with Priority Fees and Stochastic Delays_](https://arxiv.org/abs/2602.10798), preprint | Several outstanding transactions may settle asynchronously. Include the queue and outstanding commitments in the state. No assumption that paying more makes execution faster here.                                                                                     |
| [Chemaya et al., _The Power of Default_](https://sites.cs.ucsb.edu/~chris/research/doc/fc24_slippage.pdf)                                               | Tight limits risk failure and looser limits increase exposure to unfavorable execution. Retain the signed floor and compare net proceeds per submission before considering any tolerance change.                                                                        |
| [Gârleanu & Pedersen, _Dynamic Trading with Predictable Returns and Transaction Costs_](https://www.nber.org/papers/w15205)                             | Signal persistence affects the optimal response under costs. Estimate how much advantage remains at each plausible inclusion time. Their smooth cost model does not yield a lot size for this pool.                                                                     |
| [Engle & Russell, _Autoregressive Conditional Duration_](https://ideas.repec.org/a/ecm/emetrp/v66y1998i5p1127-1162.html)                                | Waiting times between events can be informative. Model elapsed time since a reserve change separately from time to expiry. Hourly snapshots only identify observed changes, so transaction arrivals inside an hour remain unknown.                                      |

### How should we test a new idea?

| Research                                                                                                                                                                                                                                                                                                | Implication for evaluation                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Lakkaraju et al., _The Selective Labels Problem_](https://www.cs.cornell.edu/home/kleinber/kdd17-selective.pdf)                                                                                                                                                                                        | Outcomes observed after selection can misrepresent the candidate population. Record eligible unsigned quotes in paper trading, replay both choices, and distinguish simulated alternatives from observed receipts.                                           |
| [Gneiting & Raftery, _Strictly Proper Scoring Rules, Prediction, and Estimation_](https://sites.stat.washington.edu/raftery/Research/PDF/Gneiting2007jasa.pdf) and [Giacomini & White, _Tests of Conditional Predictive Ability_](https://onlinelibrary.wiley.com/doi/10.1111/j.1468-0262.2006.00718.x) | Compare forecasts for the same event with a proper score, then compare the full procedures under a user-relevant economic loss. An accurate probability can still produce poor decisions when losses are asymmetric.                                         |
| [White, _A Reality Check for Data Snooping_](https://www.ssc.wisc.edu/~bhansen/718/White2000.pdf) and [Bailey et al., _The Probability of Backtest Overfitting_](https://doi.org/10.21314/JCF.2016.322)                                                                                                 | Reusing data to select the winner changes the evidence. Keep a history of all proposed variants. Check date concentration and rank reversals. Ten approved starts cannot support a convincing family-wide significance claim.                                |
| [Choe & Ramdas, _Comparing Sequential Forecasters_](https://arxiv.org/abs/2110.00115)                                                                                                                                                                                                                   | For prospectively frozen forecasts of the same events, bounded score differences allow sequential monitoring with confidence sequences. Define the observation unit and update after outcomes mature. This cannot retroactively validate the selected rules. |

## The economics of a protected entry

These are derivations for the [local pool simulator](../../../scripts/bots/smart-cohort-book.ts). Let $P=T/X$ denote DAI per XOR, the inverse of the token price convention in part of the code. A buy here spends XOR to acquire DAI. A sale exchanges that DAI back for XOR. The wallet starts with $C=10$ XOR including the 2 XOR fee allowance. Each included submission costs $f=0.100020612589707326$ XOR, even if it fails. This was the pinned development charge.

### The feasible size range is very narrow

The [v22 opening checks](../../../src/features/bot-trading/frontier-order.ts) limit the two expected charges to 20% of principal and protect 87.2% of peak cash. Before any adverse-move buffer, a fresh purchase therefore requires

$$
10f \le q \le 0.128C-f.
$$

This gives **1.000206125897073260 to 1.179979387410292674 XOR**. The size grid, impact, fee allowance and shock limits can tighten that range. All 950 archived first orders across both book assumptions were inside it. A fee above $1.28/11$ XOR makes the opening interval empty. Requiring three fees to fit into the _same_ 20% would imply $15f \le 1.28-f$, or $f\le0.08$ XOR. That stricter rule would shut off all openings at the studied fee. We charge the additional fee only as a sensitivity.

Let $a=0.994$ be the buy keep rate, $b=1-600000000000000018/10^{20}$ the sale keep rate and $h$ the haircut multiplier on each fill. Before impact, even a perfect trade needs the following drop in DAI per XOR to make a positive XOR gain after $n$ charges.

$$
1-\frac{P_{\rm sale}}{P_{\rm buy}} > 1-\frac{abh^2 q}{q+nf}.
$$

| Gross XOR                    | Two charges, 25 bp | Two charges, 50 bp | Three charges, 50 bp |
| ---------------------------- | -----------------: | -----------------: | -------------------: |
| Fee minimum                  |             18.07% |             18.48% |               24.76% |
| Cash maximum                 |             15.94% |             16.36% |               22.01% |
| 2, outside the opening range |             10.63% |             11.08% |               14.94% |
| 3, outside the opening range |              7.84% |              8.30% |               11.08% |

Boundaries are rounded for display. The percentage drop is relative to the entry spot. The calculation already includes both pool charges and execution haircuts. The signed minimum is a separate fill check. Finite depth makes the required move larger.

### A fast test for whether any size could have worked

For fixed inclusion reserves $(X,T)$ at the buy and $(U,V)$ at the sale, with sale depth already applied, ignore integer rounding for an upper bound. DAI acquired is $D=haqT/(X+aq)$. Proceeds are

$$
R(q)=\frac{hbDU}{V+D}=\frac{Aq}{1+Bq},\qquad
 A=abh^2\frac{TU}{XV},\qquad B=\frac aX\left(1+\frac{hT}{V}\right).
$$

Net before fixed charges is concave. Its derivative is $A/(1+Bq)^2-1$. If $A\le1$, no positive lot works. Otherwise the unconstrained maximum is $(\sqrt A-1)^2/B$ at $q^*=(\sqrt A-1)/B$. Clip that size to the feasible interval and compare with waiting. A maximum computed separately for each _future_ book is only a hindsight bound.

For a required surplus $K$, the integer implementation checks whether the following quadratic can be positive at either endpoint or its interior maximum, clearing denominators with integers.

$$
-Bq^2+(A-1-BK)q-K>0.
$$

We use the exact fee sum plus the floor of the nonnegative currency hurdle for $K$ in base units. Continuous proceeds overstate or match the integer receipts. A failure rules out the entire interval on those books. A pass can disappear after rounding, signing or competition.

### Why the wallet needs a second price move

For a single round trip with gross input $q$, proceeds $R$ and $n$ included submissions, the settled wallet has $W=C+R-q-nf$. To gain in both units it must satisfy $W>C$ and $WP_T>CP_0$. Equivalently,

$$
R-q-nf > H,\qquad H=C\max(0,P_0/P_T-1).
$$

A 10% terminal decline in DAI per XOR requires **more than 1.1111 XOR** profit on a 10 XOR wallet. If the buy is at launch and the sale at expiry, then even frictionless proceeds are at most $qP_0/P_T$. For a decline, the lot can gain only $q(P_0/P_T-1)$ while the whole wallet needs $C(P_0/P_T-1)$. With $q<C$ this is impossible. For a flat or rising price that round trip cannot gain XOR. A richer entry than launch, a lower sale price followed by a rebound, or multiple successful cycles can change the outcome.

One useful diagnostic separates entries that can succeed **without a rebound** from those that depend on one. Fix the sale-side DAI reserve $V$ and define $E=bhDV/(V+D)$, the effective DAI sold after costs, so $R=E/P_{\rm sale}$. If the terminal mark equals the sale spot, both gains require

$$
\frac{CP_0-E}{C-q-nf} < P_{\rm sale} < \frac{E}{q+nf}.
$$

With positive remaining cash, this interval is nonempty exactly when $E>(q+nf)P_0$. Even ignoring impact, at the opening cash maximum and 50 bp haircuts, the buy spot must exceed the launch spot by **more than 19.56%** for two charges or **28.23%** for three (rounded). The percentages are the reciprocal transformation of the price-drop bounds above. This describes a single lot when there is no subsequent change in price. Rejecting every purchase outside that case would exclude successful rebound trades.

A direct diagnostic revalues the final settled XOR at the pre-fill reserve ratio of the last successful sale. **158 of 192** hourly reference winners and **132 of 166** persistent winners would lose their dual-win classification at that ratio. Of the 61 and 49 winners surviving one extra fee, 45 and 33 respectively also needed the higher terminal rate. The final sale book can include simulated peer impact while the terminal mark uses the observed market. This comparison measures sensitivity to the chosen mark. Neither spot is a guaranteed liquidation price.

### Fee relief has limits

For a resolved active wallet, let $\Delta$ be the net XOR change after all fees, $n$ the number of actual included orders and $m=\lfloor H\rfloor+1$ the strict minimum gain in base units. For $r$ additional fee-only attempts the highest affordable uniform fee is

$$
f_{\max}=\left\lfloor\frac{\Delta+nf-m}{n+r}\right\rfloor.
$$

A negative numerator means even zero network charges fail. Only network fees are added back, leaving pool charges and slippage inside the receipts. Idle, unsold and pending wallets are excluded.

| Same settled receipts                 | Hourly reference | Hourly expansion | Persistent reference | Persistent expansion |
| ------------------------------------- | ---------------: | ---------------: | -------------------: | -------------------: |
| Resolved active                       |              445 |              497 |                  347 |                  403 |
| Dual wins at actual charge            |              192 |              224 |                  166 |                  198 |
| Dual wins at half charge              |              247 |              279 |                  237 |                  269 |
| Dual wins at zero charge              |              247 |              279 |                  237 |                  269 |
| Half charge plus one more half charge |              243 |              275 |                  225 |                  257 |

On the 32 additional first lots in previously idle groups, the fee ceiling for retaining both gains after an extra charge ranged from **0.076682 to 0.094258 XOR**. The actual fee exceeded even the most favorable ceiling. No discount is assumed available. Changing actual charges would also change admission, size, retries and later trades. A subsidy would need a separate ledger for the payer.

## Where might additional trades come from?

### Same entry, different size or sale time

We reproduced the original cash of each of the 44 added lots in each book from its four actual quote and inclusion snapshots. All closed with one sale. We then tried three diagnostics without changing any other receipt.

1. **Liquidity alone.** Cap gross size at the nominal 2 XOR base order and require the unhaircut DAI quote to fit the 5% sale limit at half the smaller of launch and quoted DAI depth. This suggests about 1.709 XOR on June 28 and 1.468 on July 12. It would let 20 of the 32 previously idle lots survive an extra charge. **Every proposed increase across all 44 lots violates the cash floor.** Four June 14 sales would also breach the impact ceiling. This apparent improvement is inadmissible.
2. **Every protected size.** At the actual inclusion reserves, haircut and depth, the continuous upper bound fails for all 44 after the extra fee and DAI hurdle. Even an exact optimizer cannot solve this by adjusting only size at those prices.
3. **Every later hourly sale opportunity.** Keep the actual buy, use the scheduled depth and haircut, assume hourly resets without competitors, and search from the next hourly observation through the last signature that could settle one hour later. Require 5% sale impact or less, a profitable signed minimum and delivery at least equal to it. Give perfect foresight and skip all failed attempts free of charge. Six June 14 lots each had one qualifying full-depth alternative after the recorded sale. **None of the 32 added lots from idle groups had any qualifying exit** with one additional fee. This does not exclude faster settlement, partial sales or other market paths.

### Every entry hour, with hindsight

The [opportunity scan](../../../scripts/bots/smart-execution-research.ts) asks a different question. For each of the ten approved starts, how many buy inclusion hours have at least one later profitable whole exit? Each hour counts once. These are alternative uses of the same liquidity. The same wallet cannot necessarily execute even two of them.

- **Optimistic** tests the entire continuous protected interval against every later hourly book, 25 bp on each leg and full sale depth. This ignores signals, quote staleness, impact caps and signing delays. Zero is decisive only for this single-cycle, exogenous hourly-book model.
- **Delayed** uses 1.179921875 XOR on the fine grid, one hour from signature to fill on each leg, 50 bp haircuts, the 5% impact checks and half-depth sales. A purchase at hour $i$ must meet the minimum from $i-1$. A sale can first be signed at $i+1$. Both searches have perfect timing and ignore the full admission policy, competing users and failed attempts. Neither can use the last observed instant to submit an unfillable order.
- **Buffered** means that the settled result would remain ahead after one additional fee. No actual retry is simulated in this column. The last column collapses identical buy inclusion reserves. The paired forecast below uses a separate model with genuine simulated failed attempts.

| Start in 2026 | Idle reference groups out of 24, hourly | Optimistic XOR / dual / buffered hours | Delayed XOR / dual / buffered hours | Distinct buffered delayed buy books |
| ------------- | --------------------------------------: | -------------------------------------: | ----------------------------------: | ----------------------------------: |
| Mar 22        |                                      24 |                        197 / 190 / 155 |                           0 / 0 / 0 |                                   0 |
| May 31        |                                       0 |                        250 / 223 / 216 |                      139 / 137 / 61 |                                  46 |
| Jun 14        |                                       0 |                            276 / 1 / 1 |                         215 / 1 / 1 |                                   1 |
| Jun 28        |                                       8 |                           57 / 57 / 21 |                           4 / 4 / 0 |                                   0 |
| Jul 12        |                                      24 |                            47 / 47 / 7 |                         10 / 10 / 4 |                                   2 |
| Jul 26        |                                       0 |                            103 / 0 / 0 |                          62 / 0 / 0 |                                   0 |
| Aug 9         |                                      24 |                            219 / 4 / 0 |                           0 / 0 / 0 |                                   0 |
| Aug 23        |                                       0 |                            236 / 1 / 1 |                          33 / 1 / 1 |                                   1 |
| Sep 6         |                                       0 |                           69 / 69 / 19 |                         24 / 24 / 2 |                                   2 |
| Dec 2         |                                       0 |                             86 / 0 / 0 |                          57 / 0 / 0 |                                   0 |

Across the four starts with idle reference groups, just **four buy hours on two distinct July 12 books** survived the delayed, buffered test. In contrast, the already active May 31 start contributed 61 of the 69 buffered hours across all approvals. This makes a blanket inactivity target particularly risky. July 26 and December 2 had possible XOR gains but no dual gain even in the optimistic single-cycle test. The contrast between columns changes several assumptions at once and cannot identify the effect of delay alone.

### Would a forecast based on relative price moves help?

The [previous model](../../../scripts/bots/smart-dual-margin-model.ts) applies a change in historical buy quotes, then tests today’s guaranteed lot against historical absolute sale levels. We challenged the implicit return to those levels with a second forecast. Each past path starts at the actual current reserves $(X,T)$ and uses paired observations

$$
X'_k=\left\lfloor X X_{i+k}/X_i\right\rfloor,\qquad
T'_k=\left\lfloor T T_{i+k}/T_i\right\rfloor .
$$

Reprice the one-hour buy against the current signed minimum. On success hold only the guaranteed DAI. Follow the first lawful profitable whole sale, one-hour execution, paid misses, fresh retry confirmation and remaining budget. Value that path at its own terminal ratio. Both forecasts use only the 502 completed pre-quote hours, the same horizon and both depths. The new forecast changes both the buy test and the sale path. It is a joint sensitivity check.

For each expansion wallet’s first signed purchase, score the first actual lot alone through expiry. A miss or unfinished lot fails. A closed lot must leave the 10 XOR wallet ahead in both units at the terminal market spot, ignoring later purchases. The score input is the smaller of the full- and half-depth winning fractions. The pass decision separately requires the existing majority, cash and 24-hour deletion checks. The Brier score is the mean squared difference between that fraction and the binary outcome. Lower is better. A constant 0.5 scores 0.25 by identity.

| Book       | First orders / distinct forecast inputs / starts | Actual dual wins | Old / relative Brier | Old / relative, equal weight per date | Old / relative passes |
| ---------- | -----------------------------------------------: | ---------------: | -------------------: | ------------------------------------: | --------------------: |
| Hourly     |                                     528 / 94 / 8 |              198 |      0.2912 / 0.3314 |                       0.2737 / 0.4123 |               110 / 0 |
| Persistent |                                     422 / 75 / 8 |              172 |      0.3198 / 0.3777 |                       0.2870 / 0.4273 |               118 / 0 |

Both scores were worse than 0.25. The old screen passed 44 actual dual winners per book and **zero** of the 26 and 16 buffered first-lot winners. The relative version passed no first orders. It badly underestimated the July 12 recovery. The original forecast also missed all September 6 first-lot wins. On the 44 extra orders selected by the old forecast, its Brier score looks far better at 0.1108. Those orders were selected precisely because it accepted them. The signed subset is unsuitable for estimating the value of signing previously rejected orders. These overlapping scenario fractions should not be presented as reliable user probabilities.

## What to try next, in order

**1. Separate purchases that need a rebound from those that can work at the sale spot.** The [reserve update study](../smart-refresh/README.md) already tested the chance of an update and direction of a stale quote. The new target is joint recovery after a delayed purchase and sale. At each eligible quote, snapshot the age of the current reserve pair, unsigned quote, protected-size interval, sale depth, queue and time to expiry. Keep every hourly confirmation. Compute the sale-price interval above at the proposed minimum DAI amount and both observed and stressed sale depth. If it is empty, measure the terminal rebound required on each simulated exit from the exact condition $P_T>CP_0/W$. The interval is a feature, never an automatic veto. For each path, jointly label whether a fill is followed by an executable low DAI-per-XOR sale and sufficient terminal recovery. Count distinct reserve changes as well as elapsed hours. Use a simple unconditional baseline and one version conditioned on elapsed time, with no search for favorable windows. If paired forecast scores fail to beat the baseline across new starts, discard this approach.

**2. Decide whether a trade pays for the chance of being stuck.** Let $p$ be positive closure probability, $g$ mean gain on those closures, $L$ mean spendable loss on all other paths, and $w$ expected value of leaving the slot free, including affected peers. A necessary advantage over waiting is

$$
p g-(1-p)L>w,\qquad p>\frac{L+w}{g+L}.
$$

For illustration, take a 0.05 XOR net gain and a 1.28 XOR spendable shortfall on failure to close. Even with $w=0$, this two-outcome example needs over **96.24%** positive closure probability. A failed buy costing only one fee would instead require about 66.67%. A single majority gate cannot distinguish those risks. The 1.28 is tied-up spendable capital including the fee. Unsold DAI retains market value. Measure that value, time held and liquidation risk separately. Never count an assumed sale as spendable cash.

**3. Compare one additional slot only when a distinct book can support it.** Run matched paper branches for submitting now and waiting for the next scheduled quote on the same delay draws. Preserve every existing risk check, count fees per wallet, reserve outstanding orders through actual receipts, and rerun later decisions for peers. Compare the group and the worst affected wallet. The [two-entry study](../smart-second-entry/README.md) already tested a higher limit and the [shared slot experiment](../smart-slot-value/README.md) tested forecasting displacement. The new element would be testing whether enough margin remains for a second user after the first user’s realized impact and a stressed whole exit. Reject a transfer of profits from existing users to newcomers.

### Validation plan

Freeze the current one-entry comparator, one challenger, the outcome definition and the list of attempted ideas before any new observations. Use future, separately authorized paper observations outside the reserved holdout. Record all eligible quotes, including those the policy skipped, with the same forecast cutoff and adjudication horizon. Never use the hindsight scans for admission. Keep simulation branches separate from observed outcomes.

Compare one paired score per non-overlapping calendar start after all labels mature. Keep all wallets, clock seeds and depths within that start together. Preserve the [joint evaluation criteria](../smart-queue/protocol.md) and add two requirements in both books. The number of dual winners surviving one extra charge must improve, and the number beating both benchmarks when passive XOR is flat or down must not fall. Reject a result dependent on any single start or adjacent pair. Include signed attempts, fills, closed cycles, idle and refused sessions, paid failures, unfinished positions, drawdown and after-fee spendable and marked balances. Keep the one-hour stress separate.

The [input protocol](../smart-dual-margin/protocol.md) covers 14 disjoint starts of 336 hourly observations, ten approved, through 16 December 2026 at 06:00 UTC. Each book uses 24 mixed-delay schedules with five or ten wallets, three seeds, two depths, and two execution haircuts. Simulated delays range from 12 seconds to one hour. There is no measured user delay distribution here. The panels have been studied repeatedly. No threshold search or significance claim was made in this review.

## Reproduction

Use Node 26 and pinned Yarn from the repository root. The script verifies all three development archive digests before matching schedules, reproduces the original forecasts on the signed first orders, and checks the launch and expiry prices against the pinned panels.

```sh
out="$(mktemp -d)"
node --import tsx scripts/bots/smart-execution-research-report.ts > "$out/summary.json"
cmp docs/reports/smart-execution-research/summary.json "$out/summary.json"
yarn test:unit tests/unit/scripts/bots/smart-{execution-research*,dual-margin-model,dual-margin-metrics,expiry-model,first-group-scores,cohort-book}.spec.ts
```

A second run reproduced the JSON byte for byte. The seven targeted suites passed all 51 tests. Lint passed. The targeted TypeScript comparison matched the existing 370 diagnostics byte for byte. The project still has those type errors.
