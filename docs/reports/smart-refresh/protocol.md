# Smart reserve updates and adverse execution

SORA v2 · XOR/DAI · December 19, 2026 · Development only

Freeze RefreshEntry, RefreshRisk and Refresh against [Screen](../smart-unwind/README.md). Only Refresh is eligible for promotion. Use the two previously pinned development panels ending by December 16, 2026 at 06:00 UTC. Leave the holdout and its metadata untouched. Keep the thresholds fixed after scoring. These panels have informed earlier studies.

## Two probabilities

Estimate whether either reserve will differ at inclusion. Separately estimate whether the signed order will fail conditional on a different book. A move that reverses between observations cannot be directly identified from the hourly endpoints. Use no future panel data, scenario labels or hidden execution clocks.

Reprice the proposed XOR input at the preceding book. Include pool charges, the 50 basis point haircut and integer floors. Use signed symmetric basis points of the protected DAI receipt, scaled to one hour on partial intervals and clipped at ±20,000. Classify the visible book as a rapid rise or fall above 50 basis points in magnitude, another reserve change, the first unchanged book after an update, or a longer pause. An update that leaves the rounded price unchanged counts.

Use 503 completed books and all 500 transitions with two earlier observations available to classify the origin. Average two update frequencies with equal weight, the last 24 transitions across all states and all transitions after the current state. Scale the result by the estimated lag divided by an hour. On changed books following the same state, transfer both reserve ratios to the signing pool. Reprice the actual order and count receipts below the minimum or above the position cap as adverse. Add one of each outcome to each binary rate. Compute miss probability as update probability times conditional adverse probability. Keep exact fractions for decisions.

## Decisions

Before the first paid attempt, preserve Screen when a fast execution clock is established, a day or less remains, or matching updates occur in fewer than three separate 24-hour blocks. Measure sensitivity by deleting each trailing block of transition outcomes, including the oldest partial block, and recomputing both components. Deleting the latest block replaces the recent rate with the preceding full day. Include the full estimate in both bounds.

RefreshEntry may add a rejected proposal when even the least favorable fill probability exceeds half. Require [Horizon’s terminal inventory test](../smart-horizon/protocol.md) at full and half sale depth with that probability. Include paid buy misses, all attempted sale costs and no proceeds for an unsold lot. After removing the best path's gain require positive expected cash and mean unsold debit conditional on purchase no larger than one sale fee. RefreshRisk may veto an admission only if the most favorable estimate still gives a majority of misses and expected net cash is negative at both depths. Refresh combines them. Keep all original sizing, balance, approval, price impact, signature, retry, sale and expiry protections intact.

## Evaluation

Retain every [previous promotion, risk and activity condition](../smart-rebound/protocol.md) with Screen, Recheck and Wait references. Use 10 XOR for 336 hours, 2 XOR fee allowance, 87.2% protected capital and refusals at zero. Keep 14 disjoint starts primary and 177 overlapping starts diagnostic. Preserve 3,064 paired v22 controls per arm, ten stresses, 91 depths, 20 intrahour schedules, speed changes and the latest complete grant. Run twice. Use 11 chronological folds with 502 hours of history and at least one day embargo, 10,000 paired bootstrap draws within panels per block length one to four and shared sign flips for 67 policies across ten scenarios and four metrics.

After scoring, audit the two component forecasts separately and compare fill errors to the trailing unconditional rate, Window and Surge. Use fixed one-XOR probes at eligible hourly closes, plus the complete recent subset with 15, 30, 45 and 60 minute receipts. Compare signed orders and original idle single-bid alternatives with common support and distinct-hour weighting. Account for changing first signatures, fee-only starts, repeated paid failures, unclosed inventory, prior Surge decisions, quote-hour concentration and separate buy and sale delays. Keep labels isolated from policy decisions. No live or wallet changes.
