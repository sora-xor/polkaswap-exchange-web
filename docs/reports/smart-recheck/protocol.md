# Smart Recheck development protocol

SORA v2 · December 19, 2026 · XOR/DAI

Test whether a fresh quote one hour after an opportunity is worth the delay. Freeze three policies together. Recheck is the only candidate. Now and Hour measure the timing alternatives. No selection of a winner or adjustments after scoring. Earlier [Bid](../smart-bid/README.md) development results, including pauses after sharp moves, informed the hypothesis. Reuse only the two existing development panels through December 16 at 06:00 UTC. Never access the holdout or its metadata. No wallet, live orders or deployment.

## Common opportunity

Use the reviewed Smart v22 private ledger with Wait's size search, launch limits, risk reserve, margin comparison, recovery floor, exit-only phase, fee checks, impact limits and signed minimum. Retain Bid's first hard-qualified ordinary probe if the search finds no offer. Compare one opening per hour. Do not use a competing prequote or a changed fee as an ordinary opening. Leave replacements after a failed order, repeat purchases and all sale decisions alone.

Accept the existing Wait timing decision or require two historical profitable sales of the guaranteed lot at half depth at least a day apart. Each must clear its own signed minimum one hour later after both pool charges, 50 bp haircuts, both network fees and a 5% sale impact limit. This second route tests extending ordinary support to discretionary bids that passed the hard floor. It does not reserve an exit or assume the prior market will return.

## Entry timing

Classify moves by guaranteed DAI received for the same principal on the two preceding books and the current quote. A change over the 50 bp signing band is material, with partial intervals scaled to one hour. A material rise is a shock, or continuation after a material rise. A material drop is a reversal. Otherwise a previous material rise makes the current reading a pause, and all other cases are quiet. Fast means at least one finalized buy observation, no failures and a weighted measured lag of at most five minutes using Latency's 336-hour expiry and decay. Unknown counts as slow. No future receipt, sale depth or stress label is an input.

- **Now** signs the first eligible opening.
- **Hour** requests a fresh confirmation for every new opening.
- **Recheck** signs immediately with fast evidence or for an existing Wait admission during quiet trading or continuation. Otherwise request confirmation.

A watch is unsigned and confers no approval, receipt, fee or retry. Preserve the original approval, launch, inventory cap, fee budget and deadline. At exactly the next quote hour require a new signal and re-run all opening checks including independent sizing. To confirm, require an unchanged buy fee, no larger principal and guaranteed DAI per total XOR cost including both network fees within the symmetric signing band of the watched rate. Sign the new quote with its own minimum. A changed but eligible quote outside these bounds may start a new watch. A missing or ineligible quote expires the comparison. Apply the independent execution delay only after signing.

## Evaluation before release

Keep 10 XOR per 336-hour start including the 2 XOR fee reserve and 87.2% protection. The primary calendar has 14 disjoint starts. The sensitivity calendar has 177 overlapping daily starts. Include refusals at zero, count idle approvals and fee-only accounts separately, and reconcile fills, failed buys and sales, open positions, after-fee cash, marks and worst drawdown. Report the latest complete start. Use the existing full Tempo gate against Wait and Margin, with Bid and Smart v22 for context. Require gains at both delayed sale depths on both calendars, including more fills, lower inactivity, first and total failures, drawdown, better cash and marks, no extra stranded or fee-only accounts, and preservation of immediate performance and exit risk checks. Partial improvements cannot qualify.

Verify 3,064 v22 controls per policy, ten clock and execution stresses, 91 sale depths, 20 partial-hour schedules, lifecycle, slippage and transitions. Compare Recheck with Wait on switching clocks with independent receipt histories. Check causal prefixes and reproduce replays byte for byte. Keep 11 chronological folds, 502-hour history and at least 24 hours of embargo. Use 10,000 paired within-panel bootstrap draws per block length one to four and simultaneous sign flips across 34 policies, ten scenarios and four metrics.

After scoring, isolate the first eligible choice by forking Recheck with its same pre-grant observations, grant length and principal limits. Override only that decision to Now or Hour. Use Recheck thereafter, including the fresh confirmation requirement if a watch was started. Pair terminal outcomes by initial state and speed. Report distinct quote hours, completed profits and sensitivity to removing common events. These diagnostics cannot change decisions. All evidence is exploratory because of reuse and overlapping exposures.
