# Smart profitable exits after a skipped sale retry

SORA v2 · XOR/DAI · December 20, 2026 UTC · Development only

[Relapse](../smart-relapse/README.md) occasionally skipped a successful sale and stranded the principal. Test whether the chance and net value of a replacement sale before expiry justify that risk. Keep [Screen](../smart-unwind/README.md) as the reference. Prior studies motivated both this question and use of the more active [Next](../smart-next/README.md) entry policy. Freeze the rules and comparison before scoring. No parameter search, policy selection from diagnostics, holdout access, live orders or deployment. Use only the two pinned development panels ending by December 16 at 06:00 UTC.

## At the quote

Preserve Relapse's retry eligibility, delay estimate and cost test. Require a confirmed failed sale on the same lot, a profitable whole-lot signature with more than six hours remaining, budget for two fees and observed execution lag. Leave the original safeguards for protected exits, partial sales and impact intact. Permit one unsigned wait per lot. Resume ordinary checks the next hour.

Match the trailing hour and day of whole-lot credit in the last 502 hours. Rank by summed absolute differences in basis points, newest first on ties. Keep origins at least 24 hours apart with complete follow-up through the remaining horizon strictly before this lot's first failed signature. Later observations of different origins can overlap. Rebase both reserve series to the visible pool. Reprice with the pool fee, 50 bp haircut and 5% impact limit at signing. No future books, hidden delay, scenario or actual future sale time may enter the decision.

On each path use [Passage](../smart-passage/README.md)'s first profitable receipt simulator to compare signing now with starting next hour. Evaluate persistent prompt and one-hour settlement, weighted by the delay estimate from settled receipts. Require the signed minimum at inclusion strictly before expiry. Keep the current sale target, raise it by each new paid miss, check strict profit after all fees and require a fresh decision after settlement. Give unsold DAI zero spendable XOR. Cap gross proceeds at today's signed minimum in the economic comparison to limit dependence on price spikes. Keep uncapped estimates, probability of losing or regaining a profitable exit, and time to profit or expiry as diagnostics. Actual accounts keep their full exit logic, including protection, changing targets, partial sales and loss realization.

- **revisitOdds** uses Next entries and allows a Relapse wait only when a profitable replacement is more likely than not.
- **revisitScreen** uses Screen entries and requires that majority, at least as much probability of a profitable sale as signing now, fewer expected failed fees and positive paired capped cash improvement after removing the largest positive origin contribution. Both speeds of one origin are removed together.
- **revisit** uses Next entries and the same economic checks as revisitScreen. Only this combination is eligible for promotion. Missing support or a tie on a strict check keeps the original submission.

## Evaluation

Repeat all variants twice. Keep the [existing promotion criteria](../smart-calibrate/protocol.md) versus Screen, Wait and Recheck. Compare separately with Next and Relapse. Use 10 XOR, 336 hours, a 2 XOR fee budget and 87.2% capital protection. Primary inference uses 14 disjoint starts. Treat 177 overlapping starts as diagnostics and retain refusals at zero. Keep 3,064 paired controls per variant, ten stresses, 91 depths, 20 intrahour schedules, changing speeds and the latest complete start. Keep 11 chronological folds with at least a day of embargo, 10,000 paired within-panel draws per block length one to four and shared sign flips over 88 policies, ten scenarios and four metrics.

After scoring, force a single skip at each eligible original Next retry on the full and half depth one-hour calendars, even where the candidate would submit. Compare with submitting all retries on the same grant with the same history. Check identical pre-decision paths and track the lot until final sale or expiry. Score actual profitable closure after fees, losing sales, unsold positions, time, failed fees and cash. Give each quote hour equal weight in addition to reporting order counts. Compare a forecast of certain recovery and the chance of eventual profit with immediate submission. Separate Relapse proposals, vetoes and retained waits. Check sensitivity to deleting individual market hours. Keep these alternative paths out of the strategy and the promotion tests.

Report trade activity, idle approvals, failures, drawdown, fees, unsold inventory, marked and spendable XOR. Check one-hour receipt delays at 25%, 33%, 50%, 75% and 100% sale depth on all daily starts. Repeated use of these panels and shared hours limits what these comparisons establish.
