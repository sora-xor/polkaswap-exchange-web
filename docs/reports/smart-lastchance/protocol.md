# Smart Last Chance for delayed sale retries

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

[Resubmit](../smart-resubmit/README.md) found that a single market hour accounted for every improvement from deferring a final balance. Test whether paying a retry fee now can preserve the last profitable exit and whether another quote would actually settle. Freeze the rule and 22 new input hashes before scoring. Use only the two pinned development panels ending by December 16 at 06:00 UTC. Keep the holdout untouched. No live trading or post-score fitting.

## One decision per purchase

Consider the first approved, on-the-hour retry of the full amount after at least one paid sale failure on the current inventory. It must be an ordinary unprotected whole sale or the mandatory final balance on a position that cannot split further. Require positive estimated lag from confirmed receipts, the ordinary fee, funds for two attempts, more than six hours left, no earlier wait and strictly positive round-trip XOR at the current signed credit after all costs. Protect every other order. A wait skips one signature and resumes normal checks from the next hour. No fee is charged for a skip. Keep original buys, sizes, partial sales, expiry and protections.

## Three paired outcomes

Each forecast uses only the current book and the preceding 502 hours. Use [Replacement](../smart-replacement/README.md) historical matching on whole lots and [Resubmit](../smart-resubmit/README.md) matching on balances. Require complete lifetime follow-up ending before purchase. Keep origins at least a day apart. Long continuations can overlap. Rebase both reserves to the observed depth, preserve unscaled trend signals and deplete each book once by cumulative prior sales. Forecast prompt or one-hour settlement from the observed lag. Use the same clock and paths for all branches.

1. Sign now. A last profitable opportunity requires this order itself to fill profitably. A later recovery after a missed order cannot qualify.
2. Skip once, then follow fresh sale checks through expiry. Recompute time, trend, price, impact, fees and budget. A paid miss increases the next target and blocks another attempt until after inclusion. Pending orders at expiry earn nothing and pay nothing. Measure closure, profit, failed fees, cash and cash with the final receipt capped at the current credit. A policy loss occurs if an immediate profitable fill becomes an open or unprofitable position.
3. Leave the position open without paying another fee. Look for a later legal full-size signature whose entire signed credit survives the delay and whose receipt closes the purchase profitably. A last opportunity is an immediate profitable fill with no such later sale. This is a full-size comparison under the original checks, excluding hypothetical new splits. The independent ledger still allows staged exits in the first two branches.

## Actions

- **lastchanceValue** uses Next entries. Wait with at least two matched paths, lower expected failed fees, higher expected after-fee cash, positive profitable closure probability and no loss of profitable closure probability.
- **lastchance** adds protection for the last exit. Require no decline in closures and higher capped cash. Remove the largest single origin's positive contribution to saved failure fees across both speeds. The remaining savings must exceed the expected positive cash shortfall on paths where a profitable immediate sale was the last opportunity or was lost by waiting. Charge a path only once. Use exact integer weights throughout.
- **lastchanceScreen** applies the same protection with Screen entries. Only lastchance is a promotion candidate. Compare against the unchanged immediate behavior of Replacement as well as Screen, Wait and Recheck.

## Scoring and robustness

Repeat the [development schedule](../smart-resubmit/protocol.md) twice. Verify 3,064 matched controls per arm. Preserve 10 XOR, 336 hours, the 2 XOR fee budget, 87.2% protection, pool fees and 50 bp haircut. Include refusals at zero. Use 14 disjoint starts for inference and 177 overlapping starts for diagnosis. Keep ten stresses, 11 embargoed folds, 10,000 paired draws for each of four block lengths, common sign flips across 106 policies by ten scenarios and four metrics, 91 standard depths, 20 intrahour settings, changing speeds and the latest complete start. Use the established promotion criteria. Report filled orders, idle approvals, failures, cash, marked value, open positions and drawdown.

Compare 25%, 33%, 50%, 75% and 100% depth with one-hour execution. On the combined policy's observed history, branch at each decision into the three outcomes. Reconcile identical prefixes, fees and later availability independently in the ledger. At 25% and 33% also force the first settled attempt following an initial partial fill to miss once, retaining naturally failed cases once in the separate stress. Grade last opportunities, policy losses and immediate fills by decision and by distinct hour. Omit each hour in turn. Report whole sales separately from balances. Count repeated starts and depths as dependent evidence. No label from later books may enter a decision.
