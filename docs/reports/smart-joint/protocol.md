# Smart joint purchase and profitable sale study

SORA v2 · XOR/DAI · December 19, 2026 · Development only

Freeze the three policies before replay. Use only the two pinned development panels ending by December 16, 2026 at 06:00 UTC. Leave the holdout and its metadata untouched. No refitting or selecting the best variant after scoring. Only Joint can be considered for promotion.

## Decision

Start from [Screen](../smart-unwind/README.md) at the last ordinary opening check. Before any paid attempt, examine both signed candidates and unsigned proposals, even on day one, with more than 24 hours left. Preserve the original quote, floor, amount, approval, impact, balance and fee checks and reprice before signing. Preserve actual sale decisions, protective sales, retries and expiry. Use neither eventual inactivity nor future delay, sale depth or outcomes.

Price the same XOR input throughout the trailing 503 books. Rank historical origins by the sum of absolute symmetric basis point differences in executable DAI level, latest move scaled to an hour, previous hourly move and preceding 24-hour move. Break ties newest first. Take matches greedily, at least 24 hours apart. Require every origin to have its full lookback and the remaining grant length rounded down to whole hours, counting the origin, ending strictly before the current close. Paths may overlap.

Transfer each historical pair of reserve ratios to the visible pool. Use the settled purchase history estimate divided by one hour as the weight of the delayed path and the remainder for immediate execution. A missing history gives full delayed weight. Keep the same clock on both legs and every retry within a path. Use full purchase depth and independently stress full and half sale depth. Charge pool fees and a 50 basis point haircut for each leg. If the buy misses its own minimum, lose the fee. Carry the actual received DAI on that same path. An oversized fill stays debited.

From the hour after purchase receipt sign the first whole sale within 5% impact whose minimum strictly covers principal and all network fees including this sale. Require its receipt before expiry and at least its signed minimum. After failure pay the fee and start again strictly after receipt, within budget. Give no spendable credit to unsold positions. This forecasts a simple profitable sale opportunity. Account scoring still uses Screen's full sale policy.

Compute probabilities and expected spendable change over all paths, including stale bids. Compare before rounding in integer base units. Joint success requires both a filled purchase and a profitable sale. Report conditional sale success separately.

- JointCash only adds an unsigned bid if joint success exceeds one half and expected net cash remains positive after removing the largest contributing 24-hour block of receipt gains, counting backward from the last historical hour. Require both tests separately at both depths.
- JointRisk only vetoes a Screen admission without a reliable fast clock if fewer than half of paths fill and expected net cash remains negative after forgiving the largest single origin's losses. Require both depths.
- Joint applies both changes. A veto leaves the existing unsigned watch state as determined by Recheck. Neither change affects a paid order.

## Evaluation

Keep 10 XOR per approved 336-hour session, 2 XOR fee allowance, 87.2% protected capital and refusals at zero. Use the same [full promotion, risk and activity requirements](../smart-window/protocol.md). Keep 14 disjoint starts primary and 177 overlapping daily starts diagnostic. Repeat independently. Reconcile 3,064 v22 controls per arm, ten execution stresses, 91 depths, 20 intrahour schedules, changing execution speeds and the latest complete grant. Use 11 chronological folds with 502 hours of history and at least one day of embargo. Use shared sign flips over 55 policies, ten scenarios and four metrics and 10,000 within-panel paired block bootstrap draws at lengths one through four against Wait and Screen.

After scoring, reconcile interventions with actual first bids, paid failures, fees, completions, unsold balances and displaced trades. Count repeated quote hours separately. Grade the joint forecast against the product of Window access and separate sale frequencies on common delayed Screen proposals. Use actual first rounds for signed bids and retrospective first-profitable whole-sale paths for unsigned bids, reporting these separately. Compare probability errors per quote and with equal weight per distinct market hour. The retrospective labels cannot enter any decision. No changes to wallets, live trading or app defaults.
