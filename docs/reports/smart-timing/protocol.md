# Smart XOR/DAI entry timing and exit capacity

SORA v2 · December 18, 2026 · Development protocol

Test one fixed research candidate, labeled timing. The [anchor results](../smart-anchor/README.md) are known, including the March loss of sale capacity and all 19 delayed failures. The first approved and vetoed quotes and their trailing reserve and price summaries informed this design. Use the same two development panels through December 16 at 06:00 UTC. Do not inspect holdout observations or metadata, add dates, tune parameters on outcomes or choose among variants. Hash this plan and the decision and scoring sources before the historical run. No change to production.

## A hard upper bound on input

Keep the original Smart v22 signals, approved budget, opening and repeat constraints, 5% exit impact ceiling and every quote check. A whole sale of H DAI against a DAI reserve Y requires 19 H ≤ Y. Let X and T denote the current buy reserves and k the fraction of input after the pool charge in units of R = 10²⁰. For any sale stress reserve Y, the pre-haircut DAI quote is H = floor(T n / (X+n)) where n = floor(q k / R) and q is the XOR input. Define L = floor(Y/19) + 1. If T ≤ L all amounts meet this capacity test. Otherwise use the two strict inequalities

```text
n (T − L) < X L
q k < (floor((X L − 1)/(T − L)) + 1) R .
```

Invert both in integer units and take the minimum upper bound over all stresses. For each of the 502 fully observed adjacent moves in the lookback, multiply current X and T by the respective observed reserve ratios, flooring to obtain X₁ and T₁. Where available use the next reserve relative to the same origin to obtain T₂. Test today's buy at half of both T and T₁. Test buying at the delayed X₁ and T₁ at half the lower of T₁ and T₂, or half T₁ for the final pair. Include all delayed purchases even when the signed order could fail. Reject zero reserve inputs or a simulated zero book. This is a bound for the modeled moves. It cannot protect against a larger shock, longer wait, failed sale or a loss of all liquidity.

Add the last permitted principal on the existing grid below or equal to this bound to the [four prior alternatives](../smart-anchor/protocol.md). Preserve the original economic minimum, fee reserve and ceiling. Recheck the quote for each amount. Never resize a competing prequote or an order in flight. A lot above the new bound cannot be submitted, even if its expected profit is higher.

## Selecting historical paths

Use the same 503 closed hourly books and the executable quote. Keep the [anchor slope and reciprocal reserve adjustment](../smart-anchor/protocol.md). Match the timing of the purchase within each day instead of always starting at the same hour. Let r be the fixed-point square root of X/T. At each possible origin use a midrank equal to (count below r + half the count tied with r)/24 in the trailing 24 closes including that origin. Pair this with the signed change (r − r_previous)/(r + r_previous). Group eligible origins backwards into blocks of 24 ending at the latest origin that admits the full forecast through expiry. Require 23 preceding closes and retain any short oldest block. Within each block choose the minimum squared Euclidean distance to the latest closed state, keeping the newest on ties. The algorithm never scores origins by subsequent returns. Historical windows overlap.

To keep changes in the local price level separate from short-lived movements, use the ratio of the two trailing 24-close mean root prices. With s the historical origin, c the current quote and D the sum of the last 24 root prices, scale the XOR reserve by g and the DAI reserve by 1/g after rebasing the historical returns. Use the earlier clipped least-squares persistence ρ.

```text
w(h) = ρ ^ max(0,h−1)                 w(0) = w(1) = 1
g(h) = w(h) + (1−w(h)) (r[s]/r[c]) (D[latest close]/D[s])
```

The first inclusion move is a direct historical return. Afterward the level correction preserves the relative product of the reserves before integer floors. Evaluate a single purchase and its sales through expiry using the same full and half sale depth, immediate and one-hour inclusion, staged sales, receipt locks, fee accounting and conservative residual credit as before.

## Submit now or reassess

For each exact size, consider the matched origins where the delayed purchase would miss its signed minimum. Waiting saves the failed buy fee on those origins but could miss an immediate trade. Let F be the buy fee and p = (sum of observed inclusion hours + ½) / (settled attempts + 1), including paid failures. Let N₁ and N₂ be immediate after-fee outcomes at full and half depth, capping any open position's positive net at zero. When there are stale origins, require a strictly positive sum over them of

```text
(1 − p) (N₁ + N₂) − 2 p F .
```

A failure of this test means hold cash and reassess at the next eligible quote. This compares only the cost of the vulnerable attempts with the missed immediate outcomes, valuing a future re-entry at zero. It cannot predict live settlement times. An empty stale subset is neutral.

Keep the exact-size economic check. With no lag observed require a fully realized profitable sale and positive projected net after excluding the worst origin in the same immediate branch. With any observed lag require the prior paired immediate and delayed test at the same depth as a qualifying branch. Always retain p in timing and utility, even after apparently fast receipts. Rank the remaining sizes by the [prior paired utility](../smart-recovery/protocol.md). Preserve every eligible exit. Only the separate audit may reverse a sale. Record rejected alternatives and causes in the first veto and submitted forecasts.

The separation of delay and price impact is motivated by research on [stochastic execution delays](https://arxiv.org/abs/2602.10798) and [empirical swap costs](https://arxiv.org/abs/2309.13648). No empirical costs or timing estimates are imported from other venues.

## Acceptance and overfitting checks

Compare the fixed candidate against anchor. Require all ten [paired checks](../../../scripts/bots/smart-timing-comparison.ts) on both calendars. Require strictly lower worst combined-stress drawdown, fewer paid failures with and without the liquidity shock under sustained delay, no more fee-only sessions under either delay, more immediate fills, higher immediate cash and no more immediate idle starts. Across the three scenarios require no increase in worst drawdown or open inventory and no decline in mean cash or marked XOR. Retain the previous six checks against opening and eight economic checks against v22. Include all cash refusals.

Use 14 disjoint 336-hour starts, 177 overlapping starts, 14 alignments, ten named scenarios, 91 depths, 20 intrahour schedules, ten alternating clocks, 337 speed changes, nine lifecycle interventions on each side, and 10,000 paired block resamples for lengths one to four. Reproduce anchor and opening terminal ledgers. Retain 11 chronological selection folds with a 502-hour lookback and 24-hour embargo, the last four-start diagnostic and joint sign reversals over ten known trials × ten scenarios × four metrics. Report blocks of one to four disjoint starts and whole panels. These checks cannot erase earlier searches, make overlapping examples independent or qualify an investment strategy on reused history.
