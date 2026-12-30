# Smart entry now versus waiting with sale retry fees

SORA v2 · XOR/DAI · December 19, 2026 UTC · Development only

Freeze DeferEntry, DeferRisk and Defer before replay. Only Defer can be promoted. Compare with [Screen](../smart-unwind/README.md) using the same two pinned development panels through December 16, 2026 at 06:00 UTC. Do not read the holdout or its metadata. Earlier studies informed the hypothesis. Keep parameters, signal definitions, branches and promotion thresholds fixed after scoring.

## Common reserve paths

Compare the proposed purchase with waiting for the first later confirmed quote, using the same input, fee allowance and exclusive expiry. Use [Joint’s](../smart-joint/protocol.md) closest historical origins at least a day apart, ranked by executable quote level, two most recent moves and previous day change. Reserve enough history for the complete remaining horizon, rounding its book count up. Stop before the latest completed close. Rebase both reserve series to the signing pool. Weight immediate and one-hour inclusion by the estimated lag from previously observed receipts. Use the same delay for both alternatives and both legs within a path.

The waiting forecast uses a proxy for the next opportunity. Starting one hour later, require two consecutive valid minimums within the existing 50 bp confirmation band, allowing the original bid to serve as the first. Preserve today's minimum eligibility floor, lot cap, fee rates and reviewed impact limit. Reset confirmation after an invalid book. Do not start a bid in the final day. If no opportunity qualifies, waiting pays nothing and earns zero. Never choose the most profitable future quote.

Each branch models one bid and its first position. A stale or over-cap buy pays its fee and ends the branch. A fill carries its received DAI to the first review after inclusion. Apply [Horizon’s terminal sale rule](../smart-horizon/protocol.md) at full and half sale depth. Charge every sale attempt, raise the next threshold by fees already paid, block retries until after receipt and honor the final settlement window. Give unsold inventory no proceeds. Use exact integer cash. The actual replay retains ordinary order checks, sizing, retries, sales and expiry. Deferral permits a fresh decision and never promises a future signature.

## Decisions

Only reconsider the unsigned first bid with more than one day left, no established fast clock and matching reserve updates in at least three blocks under [Shock](../smart-shock/protocol.md). Require agreement at both sale depths. Combine both clock weights within each origin before removing the best contribution. The preferred alternative must remain positive after deleting its best gain, and beat the other after deleting its largest paired advantage. Require at least as many profitable outcomes, no more failed attempts including sale retries, and mean unsold debit at most one sale fee. Retain ties and unsupported decisions.

DeferEntry can add a rejected bid only with majority profitable outcomes at each depth and majority fill under Shock’s stressed estimate. DeferRisk can decline an admission only when waiting also has no greater stranded debit and strictly reduces failed attempts or unsold frequency at each depth. Defer combines both choices. No realized clock, future receipt, later Screen decision or hidden depth enters a forecast.

## Evaluation

Retain every [previous promotion, risk and activity condition](../smart-rebound/protocol.md) with Screen, Recheck and Wait references. Use 10 XOR for 336 hours, 2 XOR fee allowance, 87.2% protected capital and refusals at zero. Keep 14 disjoint starts primary and 177 overlapping starts diagnostic. Preserve 3,064 paired v22 controls per arm, ten stresses, 91 depths, 20 intrahour schedules, speed changes and the latest complete grant. Run twice. Use 11 chronological folds with 502 hours of history and at least one day embargo, 10,000 paired bootstrap draws within panels per block length one to four and shared sign flips for 73 policies across ten scenarios and four metrics.

After scoring, reconcile observed outcomes, first-order changes, idle alternatives and paid sale failures. Compare the forecast with delayed continuations, including distinct quote-hour weighting, and isolate the direct cash cost of failed sales holding the decisions fixed. Audit buy and sale lags separately. Do not feed these diagnostics back into the rule. No live orders, wallet or deployment changes.
