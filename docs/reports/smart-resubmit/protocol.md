# Smart Resubmit after a failed remainder sale

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

[Balance](../smart-balance/README.md) found a concentration of repeated misses at the same hour. Treat that discovery as exploratory. Freeze this plan, the three arms and 23 new inputs before replay. Reuse only the two pinned development panels ending by December 16 at 06:00 UTC. No holdout access, live actions or tuning after scoring.

## Choices

Use [Replacement](../smart-replacement/README.md) as the immediate control. Preserve native entry sizing, staged sales, whole-lot decisions and protection checks. Consider only the first approved full retry of a final, mandatory balance after one paid failure since the previous partial receipt. Require no previous wait on this purchase, positive settled delay, native sale fee, funds for two attempts, no further split allowed and more than six hours to expiry. No discretionary changes on later hours. A skip omits the present signature and fee. Recheck from the next scheduled hour under the original rules, including the possibility of no further order.

- **resubmitWait** uses Next entries and always skips that retry.
- **resubmitScreen** keeps Screen entries and skips selectively.
- **resubmit** keeps Next entries and skips selectively. Only this candidate is considered for promotion.

## Paired paths

Take the current and 502 preceding hourly books. Use the observed elapsed hours from the failed signing, rounded up with a two-hour minimum. Search historical quotes with the same gap, a legal initial sale, a lower credit one hour later and a legal retry. Leave at least 24 hours before each origin. Require a full follow-up through the remaining lifetime ending before the purchase, with a buffer. Rank by absolute basis point differences in the change from failed quote to retry, last hourly credit move and current DAI reserve depth. Prefer the most recent on ties. Greedily separate origins by at least a day and the gap plus two hours. Keep every retained origin at equal weight. Long paths may overlap and supply no independent confirmation.

Transport both reserves from each origin to the observed sale book. Apply cumulative sold DAI once at signing and inclusion. Recompute the timed staged minimum, 5% impact test, allocated stress floor and fee budget. Preserve unscaled signal prices and the entire signed credit at execution. Weight prompt and one-hour inclusion using the settled delay estimate. Each paid miss costs one fee, raises the next target once and blocks another order through its settlement hour. An inclusion at or after expiry contributes no receipt or fee. Record time to closure or expiry and the probability of a new signature exactly one hour later, any new signature, first-order fill, closure and profitable closure.

Use spendable XOR from the purchase through expiry, including the initial cost, prior net proceeds and paid failure fees. Give unsold DAI zero cash credit. Cap the final receipt at today's approved credit in a separate check. Select waiting only with at least two origins, positive profitable closure probability, no reduction in closure or profitable closure, strictly lower failed fees, higher cash and a positive capped gain after dropping the strongest favorable origin at both speeds together. Compare exact weighted integers before rounding.

## Evaluation

Repeat [Balance's schedule](../smart-balance/protocol.md) twice. Verify 3,064 paired controls per arm. Keep the 10 XOR account, 336 hours, 2 XOR network budget, 87.2% protection, pool fees and 50 bp haircut. Include refusal zeros. Use 14 disjoint starts for inference and 177 overlapping starts for diagnostics. Retain ten stresses, 11 embargoed folds, 10,000 within-panel paired draws at four block lengths, shared sign flips for 103 policies by ten scenarios and four metrics, 91 depths, 20 intrahour schedules, speed changes and the latest complete start. Keep the existing tests versus Screen, Wait and Recheck. Report activity, idle approvals, closures, cash, inventory, failures and drawdown. Require added value over immediate retry for attributing an improvement to the wait.

At 25%, 33%, 50%, 75% and 100% depth with one-hour inclusion, count eligible decisions and actual deferrals. At 25% and 33%, pair the Next arms with the immediate control through expiry. Separately force one missed receipt on the first settled attempt after the initial partial fill, including if it would already fail. Keep natural and forced evidence separate. Verify identical prefixes, unpaid waits, time to next signature, failures and net proceeds. Grade forecasts by order and by distinct decision hour. Show the effect of deleting each hour. Do not fit to these outcomes.
