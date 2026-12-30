# Smart Bid development protocol

SORA v2 · December 19, 2026 · XOR/DAI

Test one offline candidate against [Wait](../smart-wait/README.md) and [Margin](../smart-margin/README.md). Include [Regime](../smart-regime/README.md) and Smart v22 as additional references. Use only the two existing development panels ending by December 16 at 06:00 UTC. Do not inspect the holdout or its metadata. No selection from multiple new runs, tuning after scoring, live orders or deployment. The design reflects earlier experiments and an inspection of Wait's admission stages and quote movements, including idle approvals. These panels are reused development evidence.

## Decision at the quote

Use Wait's reviewed size selection. If no offer survives even to its timing test, retain the first ordinary size passing the original order checks and the hard recovery floor as an unsigned probe. Reconsider one bid per hour. Preserve the admission review, economic grid, capital protection, lot and impact limits, capacity, approved fees, exit-only period, 50 bp haircut, fresh minimum and final order checks. No changes to actual sale decisions, repeat bids or retries.

Estimate access to the current guaranteed DAI lot separately from the chance of converting it back to XOR. Use only prior finalized bid history for the existing lag estimate. Absent history carries the full hour of delay. Apply that fraction to one-hour inclusion and the complement to immediate inclusion. Both sale forecasts retain a full hour of delay.

### Short-term price regime and delay

Measure symmetric changes in the reserve ratio DAI per XOR, in basis points rounded toward zero. Scale the current unfinished interval to one hour with a cap of ±20,000 bp. Use a 50 bp band. A rise outside it is a shock, or continuation after another rise outside it. A drop outside it is a rebound. Within the band classify a pause after such a rise and quiet trading otherwise.

From 503 hourly books take historical origins in the same state. Match on the latest two changes and the change over the day preceding those two. Rank by total absolute distance, then recency. Select greedily at least 24 hours apart with both successor books strictly before the latest close. Fewer than three matches or an unrepresentable projected pool leave the decision unchanged.

Apply each pair of following reserve ratios to today's pool. Compare buying now to a new quote in one hour for the same principal and at least the same guaranteed output. The recheck must respect the opening deadline, maximum lot and signing impact. Charge every stale bid its fee and leave excess inventory fully debited. A better replacement gets no extra credit. The comparison measures access to this lot. It does not simulate a new strategy signal, a weaker bid, excess upside or a shorter liquidation horizon on replacement.

### Cash and risk

Use the [Expiry](../../../scripts/bots/smart-expiry-model.ts) first profitable whole-lot sale forecast with the guaranteed minimum, actual remaining time, fees, 5% sale impact limit, one-hour settlement and freshly confirmed retries. Use absolute historical books, ending before the latest close. Run native and half sale depth separately. Retain the full debit for unsold inventory and all failed fees. Group profitable sales by continuous stretches of legal, above-cost quotes at signing. Zero all positive net gains from the most valuable stretch, including repeated use by overlapping windows. Keep the same denominator. The forecast combines entry and recovery as separate marginal estimates. It does not establish independence or calibrated profit probabilities.

Open an additional bid only if the weighted fill share remains above half after removing a fill, both depths have at least two separate recovery episodes, and both cash estimates after removing the largest episode are positive. With those reduced values, signing now must at least tie the recheck after removing its best timing contribution at each depth.

Defer a Wait opening only when at both depths untrimmed expected cash is nonpositive and signing has no advantage even after omitting the worst timing contribution. Additionally require either no profitable recovery on any path at either depth or a majority of stale bids after removing one stale match and weighting by lag.

For a surviving existing opening with negative cash conditional on a fill at half depth, allow [Expiry's size comparison](../../../scripts/bots/smart-expiry-rule.ts) outside prior margin comparisons. Requalify a single smaller grid order, retaining its own admission, timing and signed minimum and both ordinary and failed-sale risk checks. Never cascade to a new entry on that comparison.

## Evaluation fixed before replay

Keep 10 XOR per 336-hour start including a 2 XOR fee budget and 87.2% capital protection. Use 14 disjoint starts as primary and 177 overlapping daily starts for sensitivity. Keep refusals at zero, distinguish approved starts without a submission from fee-only starts, and count purchases, sales, paid failures, unclosed positions, after-fee spendable and marked change and worst drawdown. Report the latest complete development start separately.

Require the existing full Tempo criteria against both Wait and Margin. For each delayed depth on both calendars require more fills, fewer idle approvals and fewer failed first and total orders, lower worst drawdown and better cash and marks without adding stranded or fee-only accounts. Keep immediate performance and the losing-exit and post-failure exposure checks. No promotion based on a subset.

Verify all 3,064 Smart v22 controls, ten execution stresses, 91 sale depths, 20 intrahour schedules, separate histories on alternating clocks, lifecycle, transitions and slippage. Run 11 chronological folds with 502 hours of lookback and at least 24 hours of embargo, paired within-panel resampling with 10,000 draws per block length one through four, and shared sign flips for 31 policies, ten scenarios and four metrics. Require independent replays and clocks to reproduce byte for byte. Check causal prefixes. After scoring, reconcile outcomes by opening, purchase and exit, report event omissions and distinguish estimated access from realized results. No diagnostic feeds the decision.
