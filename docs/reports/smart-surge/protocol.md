# Smart purchase risk during rapid moves

SORA v2 · XOR/DAI · December 19, 2026 · Development only

Freeze SurgeEntry, SurgeRisk and Surge against [Screen](../smart-unwind/README.md). Only Surge is eligible for promotion. Use the two pinned development panels ending by December 16, 2026 at 06:00 UTC. Leave the holdout and its metadata untouched. No tuning after scoring. Earlier studies have used the same development data.

## Fill forecast

At the final unsigned size compare the executable DAI minimum with the previous completed quote for that same input. Include pool costs and a 50 basis point haircut with integer floors. Use signed symmetric basis points scaled to one hour for a partial interval, clipped at ±20,000. Call a move rapid above 50 basis points in absolute value. For a rapid move require prior moves in the same direction at least as large. Otherwise match within the quiet band. Rank by total absolute differences in current move, prior hourly move, preceding separate day and reserve product move. Break ties newest first. Use only the trailing 502-hour history, with a full day of follow-up completed strictly before the final book. Select origins a day apart before examining their outcomes.

Transfer each next hour's reserve ratios to the signing pool. Count a receipt below the signed minimum or above the cap as a miss. Mix unchanged execution and exposure to that move in proportion to the existing estimated lag divided by one hour. Add one adverse example. Stress the unchanged next books by charging a miss if the first different book within a day fails or there is no update. This bounds reliance on stale quotes and does not imply the order waits a day. For a veto instead forgive one ordinary miss without adding the adverse example.

## Decisions

Respect all original protections, sizes, limits, budgets, signed orders, subsequent bids and exits. Before the first paid attempt require more than a day left, no established fast clock and at least three matched days to change a decision. Otherwise retain Screen. SurgeEntry adds only if stressed fill exceeds half and [Horizon’s](../smart-horizon/protocol.md) terminal cash test succeeds at full and half sale depth with that access estimate. Charge failed buys, remove the best conditional gain and limit average unsold debit to one sale fee. SurgeRisk vetoes a rapid admission only if misses still exceed half under the forgiving estimate and expected net cash is negative at both depths. Surge combines them.

## Evaluation

Retain every [previous promotion, risk and activity condition](../smart-rebound/protocol.md) with Screen, Recheck and Wait references. Use 10 XOR for 336 hours, 2 XOR fee allowance, 87.2% protected capital and refusals at zero. Keep 14 disjoint starts primary and 177 overlapping starts diagnostic. Preserve 3,064 paired v22 controls per arm, ten stresses, 91 depths, 20 intrahour schedules, speed changes and the latest complete grant. Run twice. Use 11 chronological folds with 502 hours of history and at least one day embargo, 10,000 paired bootstrap draws within panels per block length one to four and shared sign flips for 64 policies across ten scenarios and four metrics.

After scoring, check purchase forecasts on actual first orders, the original idle single-bid alternatives and the prior Horizon additions. Compare with Window access on common support, including equal-hour errors, rapid moves and unsupported cases. Separately assess fixed one-XOR probes across development hours at a full hour of delay where feasible, by direction and panel. Check changes by start and quote hour, fee-only starts, replacement attempts, crossed execution clocks and unsold lots. Retrospective labels cannot feed back into the decisions. No live or wallet changes.
