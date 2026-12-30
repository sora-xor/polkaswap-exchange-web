# Smart exit quote survival protocol

SORA v2 · XOR/DAI · December 19, 2026 · Offline development only

Test whether avoiding a fragile sale quote saves fees without trapping inventory or losing a profitable exit. Start from [Screen](../smart-unwind/README.md), with its original entry amounts, timing and exit floors. Change only the decision to submit a currently eligible whole sale. Keep the holdout and its metadata untouched. Freeze one candidate named Survival and two comparisons named SurvivalRate and SurvivalCost before replay. No tuning or component substitution after scoring.

## Quote test

Use the existing lag forecast from previously settled orders in the current account. Only consider a whole sale after a delayed receipt, with over six hours left, the original network fee, at least two sale fees available, and a signed credit strictly above principal, purchase fee, already paid sale failures and the new fee. Preserve protective sales, partial sales, fast receipts, all impact limits, budget and expiry. A wait is unsigned and incurs no fee. At the next hourly decision require a fresh quote and the original checks. If that quote is eligible, never defer it a second consecutive hour. Keep all holdings until a real sale receipt.

At each eligible quote, reprice the actual DAI lot on the last 502 hourly books scaled to the visible reserves. Measure one-hour and one-day changes of the executable XOR credit in basis points. From 476 two-hour historical examples completed strictly before the decision close, select the closest 22 by summed absolute difference in those changes, most recent first on ties. The count is the square root of the example count rounded up. Exclude overlapping three-book price paths. Their features may overlap. Reapply both observed reserve ratios to today's pool. All sale outputs use integer XYK, the pool rate and the signed 50 bp haircut. No realized inclusion time, future depth, actual fill haircut, hidden failure or simulator label enters the decision.

Use forecast lag divided by an hour as the delayed share and the rest as immediate. A delayed sale survives when the one-hour credit reaches the current signed minimum. For a wait, compare a fresh sale one hour later only if it clears the present target, fee-adjusted basis and 5% impact cap. A delayed fresh sale must meet that new quote at hour two. Charge every failed attempt its network fee. For this comparison give unsubmitted inventory zero realized profit and cap the value of a wait at the earlier realized gain or zero if the earlier sale would fail. No credit for a speculative price rise. The scored ledger independently measures all remaining debits, drawdown and later retries.

- SurvivalRate waits when more than half the lag-weighted attempts fail.
- SurvivalCost waits when the estimated fee savings exceed the expected forgone profit and later failure costs.
- Survival requires both, with a positive saving even after removing the most favorable path. Ties and missing evidence submit the original quote.

## Evaluation

Use the two frozen development panels through December 16, 2026 at 06:00 UTC. Keep 10 XOR per 336-hour account, 2 XOR for fees and 87.2% protected capital. Refused starts count as zero. The 14 disjoint starts are primary. Treat the 177 daily starts as overlapping evidence. Verify 3,064 v22 controls per policy, ten execution stresses, 91 depths, 20 intrahour schedules, changing speeds and the latest complete grant. Run twice independently. Use 11 chronological folds with 502 hours of earlier data and at least one day of embargo, shared sign flips for 46 policies across ten scenarios and four metrics, and 10,000 within-panel paired bootstrap draws for blocks of one through four against Screen and Wait.

Retain the [full prior requirements](../smart-qualified/protocol.md) against Wait, Recheck and Screen, including strict improvement in delayed fills, inactivity, failures, drawdown, cash and marks, and the existing zero floor on failed first purchases. Preserve all completed-round, loss, exposure, inventory and immediate-execution protections. Also report the prior separate Screen risk diagnostic. Add no more paid sale failures on any delayed row and a strict reduction on at least one disjoint delayed row. The required strict disjoint cash gain can occur at the other depth. This diagnostic alone cannot promote the rule.

Audit forecasts against matched signing and inclusion books, including the same delayed opportunities that were skipped. Report shared quote hours, missed successful sales, avoided paid failures, open exposure, completed gains, outcome concentration and the change in entry activity. Never use these retrospective labels for the live decision. No production or wallet changes.
