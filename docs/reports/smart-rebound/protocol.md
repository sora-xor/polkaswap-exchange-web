# Smart profitable recovery after a failed sale

SORA v2 · XOR/DAI · December 19, 2026 · Development only

Freeze three policies against [Screen](../smart-unwind/README.md) before scoring. Only Rebound can be promoted. Use the two pinned development panels through December 16, 2026 at 06:00 UTC. Leave the holdout and its metadata untouched. Do not fit thresholds after replay. Each decision excludes future books, speed, failures, eventual inactivity and other accounts' outcomes.

## Entry

ReboundEntry preserves every Screen admission. Consider only unsigned ordinary openings before any paid attempt with more than a day left. Require a quiet or paused quote and a signed DAI minimum at least as high as the preceding quote for the same size. Keep all size, reserve, balance, impact, budget and signature checks. Require historical access matches and estimated purchase probability above one half, using Window's lag-weighted bid estimate with an extra delayed miss.

Stress the guaranteed lot using the 502 earlier hourly books at full and half sale depth. Use every complete horizon ending one day apart working backward, capped at seven days or the remaining approval rounded down to hours. These paths overlap. Start signing sales two hours after the origin and allow one hour to inclusion. Require 5% or lower impact, profit after principal and every network fee, and a receipt at least as good as the signed minimum. Apply pool fees and a 50 basis point haircut. After a failed sale charge the fee, raise the next hurdle and sign again only after the receipt. Respect the remaining budget and expiry. Leave all unclosed inventory debited.

Keep two simulations per origin. In the ordinary simulation settle against the following book. In the stress simulation force the first executable sale to fail, even if it would have settled. Every subsequent attempt settles normally. Report natural failures and profitable recoveries separately. At each depth require positive ordinary expected spendable cash including missed purchase fees, profitable forced recovery on more than half of all horizons and at least two distinct recovery days counted backward from the latest historical book. No projected receipt counts as cash in the real replay.

## Retry

ReboundRetry only considers a profitable whole-lot retry after a paid failed sale. Require a settled delayed receipt, a normal fee, funding for at least two sale attempts, more than six hours remaining, and all original checks. Never delay a protected, partial or stressed sale. A failed buy alone cannot enable the rule.

Use [Passage's matched reserve paths](../smart-passage/protocol.md) through expiry, weighted by the known settlement lag estimate. Include all paid attempts in the current basis. Compare submitting now against skipping this quote and looking for the next profitable eligible one. The simulation keeps the current target and raises it and the break-even requirement by every extra fee. Price later successful recovery on the same path even when today's retry would fail. Give no credit to unsold DAI. Record the chance of another failure, subsequent profitable recovery, time with unresolved positions counted to expiry, fees and expected net cash.

Skip at most one quote per lot. Require a majority probability of another failed sale, lower expected failed fees from waiting, at least the same probability of profitable recovery and a net cash advantage that persists after removing the most favorable matched origin. Otherwise submit. Rebound combines both changes.

## Evaluation

Keep 10 XOR per 336-hour grant, 2 XOR fee allowance and 87.2% protected capital. Retain refusals as zero and all [Joint promotion, activity and risk requirements](../smart-joint/protocol.md) unchanged. Use 14 disjoint starts as primary, 177 overlapping daily starts as diagnostics, 3,064 paired v22 controls per variant, ten execution stresses, 91 depth settings, 20 intrahour schedules, changing speeds and the latest complete grant. Repeat independently. Use 11 chronological folds with 502 hours of history and at least one day of embargo. Apply shared sign flips to 58 policies across ten scenarios and four metrics and 10,000 within-panel paired block bootstrap draws at lengths one through four against Screen and Wait.

After scoring, reconcile first orders, paid failures, subsequent retries, profitable recoveries, losses and unclosed lots. Count distinct failure and sale hours as well as starts. Audit projected recovery on original delayed Screen positions and unsigned idle quotes using the existing single-bid forks. Compare the actual sale after a failure to a decision-time estimate, with post-score labels isolated from policy code. No wallet or production changes.
