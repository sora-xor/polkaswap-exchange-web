# Smart XOR/DAI execution timing with failed purchases

SORA v2 · December 19, 2026 · Development protocol

Freeze one rule before scoring. Use the two previously examined development panels through December 16 at 06:00 UTC only. Do not access the holdout or its metadata. Arrival is the primary comparator because it preserved more cash during delays in the preceding experiment. Include Tempo (the previous neutral half-hour estimate), Resilience and Smart v22. No score-driven changes, live orders, policy updates or publication.

## Time and state

In the application use the canonical block at the chain height recorded before signing and the canonical block containing the exact signed purchase. This elapsed time includes signing, checks and network execution. It excludes time from inclusion until a later observation. The two chain timestamps do not identify the exact broadcast instant or the time of quote creation. A paid failure can be observed just like a fill. Pending, canceled, ambiguous and unverified records supply no timing. Unavailable data never defaults to instant execution.

The market panels do not contain live order delays. In the simulation the pre-sign observation is the quote time, inclusion follows the execution scenario and reporting takes one further hour. Charge actual simulated fees, including failures. Pass only purchase timing and outcome between successive nonoverlapping allocations in one market, phase and stress path, resetting financial state. Require observation strictly before each decision. Never share with another phase or scenario. Refused launches remain cash. Timing history expires after one 336-hour grant. Incoming positions and exit rules remain unchanged. The forced first-sale stress finds the first eligible sale on its own grant history.

## One opening decision

Let H equal one hour, W equal 336 hours, measured in milliseconds. For each pre-sign hour keep the most adverse receipt, prioritizing failures, then larger capped delays, then fresher inclusions. Use w = W − age since inclusion. A successful bid contributes its recorded lag capped at H. A failed bid contributes H to the risk calculation while retaining the original timing. This is a risk penalty. The measured delay itself is unchanged.

With R the sum of weight times contribution, and L = W + sum of weights, use effective exposure d = ceil((WH + R)/L). This regularizes sparse history toward a one-hour stress. For maximum executable opening principal Q and fees F and G, reduce optional principal above 5(F + G) by at most ceil(FR/(LH)), never raising the prior cap. Reprice the remaining sizes with the existing grid, recovery floor, 87.2% reserve, liquidity, fee, impact and order checks. For price surprise S and capped price credit K from [Tempo](../smart-tempo/protocol.md), require dS ≤ HF + (H − d)K. No evidence means the full-hour fee cutoff. Never book price credit in the wallet.

## Evaluation

Keep the 3,064 paired v22 controls, all 14 disjoint and 177 overlapping launches, 10 XOR and 2 XOR fee budget, 50 bp signed slippage and principal haircut, and 5% sale impact cap. Report cash and conservative marks separately. Keep the previous ten stresses, 91 sale depths, 20 intrahour cases and the cold-start clock, lifecycle and transition checks. Compare against Arrival and Tempo on both calendars. Require more fills, fewer idle approvals, fewer paid failures and failed first bids, lower worst drawdown, more cash and marked XOR and no additional fee-only or unsold starts under both one-hour delays. Require no worse immediate cash, fills, idle and paid failures. No production promotion on partial results.

Recompute 11 forward folds with 502 hours of market history and at least 24 hours of embargo. A grant of receipt history fits within this lookback. Its generating policy can have earlier state. Use 10,000 paired panel-specific block resamples at lengths one through four and joint sign flips over 24 recorded policies, ten scenarios and four outcomes. Treat these as sensitivity checks because of overlap, serial dependence, sparse data and prior development use.

Compare all receipts against retaining only successes on separate rolling histories with identical fee accounting, at constant immediate, delayed, delayed half depth, and alternating 0/60-minute execution by grant in both orders. These diagnostics do not select a policy.
