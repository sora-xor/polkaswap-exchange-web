# Smart signing and conditional fill risk

SORA v2 · XOR/DAI · December 19, 2026 UTC · Development only

[Next](../smart-next/README.md) overestimated replacement opportunities when Screen declined a quote and predicted long waits after skipped approvals. Separate the probability of another buy signature from the probability of a fill given that signature. Determine whether this improves the decision to pay the first network fee now. No future order is reserved.

Freeze before replay. Use the same two development panels through December 16 at 06:00 UTC. Leave the holdout and its metadata untouched. No live orders or deployment. Prior forecasts and labels are for scoring only. No parameter fitting or tuning on the results.

## Two stages

1. **Another signature.** Keep Next's paired historical paths, lag weights and current principal. Transport both reserve ratios. Use the first eligible decision with over 24 hours left. Enforce lot, floor and impact bounds including the enlarged order limit. After an admitted bid, allow a single stable legal replacement at the next hour. A fresh signal needs the ordinary target and two half-depth sale quotes a day apart that would each have covered principal, both network fees and a failed sale fee, with a receipt no worse than quoted one hour later. Keep Next's recency and confirmation rules. Only an actual watch can seed confirmation for a fresh signal.
2. **Receipt given a signature.** Classify the move into the sign by direction and whether it exceeds the hourly 50 bp band. Unchanged quotes form a separate class. For each class take the first observation per 24-hour block from the original 502-hour history with a one-hour receipt strictly before the current close. Exclude the block containing the analogue's transition from signing to inclusion. Rebase the other reserve transitions to the signed book. Add one miss and one fill for smoothing. Below-minimum receipts spend one fee. Excess DAI counts as a fill with capital stranded. Use the lag inferred from past receipts to mix immediate fills and delayed outcomes. Aggregate signed probability, the probability of a fill conditional on signing, paid misses, joint fill probability and time to fill or expiry. A missing signature has no conditional forecast.

## Policy

Value a normal conditional fill at the guaranteed DAI. Compare it with an independent calculation using each analogue's own ensuing receipt. Carry the same subsequent reserve path through Horizon exits, including each failed sale fee and expiry. Compare acting now with waiting at full and half sale depth.

- **splitEntry** may add a first bid if both calculations at both depths favor acting now after removing the best absolute and relative gain separately, with majority profitable outcomes and at least as many projected wins as waiting. Require a shorter expected wait to a fill or expiry. Because a session with no signature has no failure exposure, replace the relative failure count for additions with a one-sale-fee ceiling on expected failed fees plus open principal and buy fee, counting each charge once. Keep the stress majority, three historical days of support, fast receipt and final day guards.
- **splitRisk** may defer a first bid only if both valuations at both depths pass the prior robust waiting test, including improvement in failures or unsold positions. Waiting must have a majority joint fill probability at least as high as signing now.
- **splitBoth** combines the two and is the only candidate for promotion. Preserve Screen sizing, live quote guards, subsequent decisions and actual settlement in the offline ledger.

## Evaluation

Keep the [previous criteria](../smart-next/protocol.md) against Screen, Wait and Recheck. Repeat all variants twice with 10 XOR for 336 hours, a 2 XOR fee budget and 87.2% capital protection. Use 14 disjoint starts as primary, 177 overlapping starts for diagnostics, refusals at zero. Preserve 3,064 paired controls per variant, ten stresses, 91 depths, 20 intrahour schedules, changes in speed and the latest complete start. Use 11 chronological folds with at least one day of embargo, 10,000 paired draws within panels for block lengths one to four and shared sign flips for 79 policies, ten scenarios and four metrics.

On the identical delayed Screen proposals from Next, score another signature, conditional fill on actual signatures, joint fill and paid miss with Brier scores. Report shared conditional support, a neutral 50% fallback for missing predictions, hybrid forecasts, time to fill or expiry and calibration. Weight quote hours equally alongside proposal counts and first proposals. Distinguish skipped admissions and rejected proposals. Check changes in cash and inventory, first buys, sale retries, separate buy and sale delays, and dependence on individual quote hours. Neither the repeated starts nor the multiple development studies supply independent confirmation.
