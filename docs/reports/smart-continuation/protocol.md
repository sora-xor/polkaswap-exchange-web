# Smart continuation study on SORA v2 XOR/DAI

December 18, 2026. One candidate, fixed before historical scoring. Previous [opportunity costs](../smart-opportunity/README.md) and [timing results](../smart-cadence/README.md) are known. Use only those development panels ending on December 16 at 06:00 UTC. Exclude the entire holdout and metadata. No live or wallet changes. No later selection or tuning from the scores.

## Delay forecast

Use every receipt in the current grant, including paid failures. No observation comes from a pending, skipped or deferred order. Retain the five-minute dead band and one-hour cap. With no observations or an immediate latest receipt, use v22. Otherwise let d be the most recent lag in hours, a its age in hours and n the count. Use a fractional Jeffreys estimate μ = (0.5 + sum of lags)/(1 + n). Forecast p = (24d + aμ)/(24 + a) as the one-hour weight, rounded up in milliseconds, with weight 1 − p for immediate settlement. The day is a fixed time scale. Delay is a proxy for exposure, with no access to the simulator schedule or hidden future outcomes.

## Value of a later exit

Keep all v22 sale targets and fee accounting. Price the same profitable ordinary whole sales as in the previous study. Never delay a staged or stressed sale, a sale in the last six hours, or an order without room for a retry. Allow no consecutive hourly deferrals. At later independent quotes the wait option renews. A deferral discards the order and signs nothing.

Compare submission now and waiting one close, then following the same fixed recovery policy. Use the previous 168 completed closes. Take all historical windows whose preceding change is in the same category as the current move, using the signed ±50 bp band. Each window gives 24 hours of subsequent prices, shortened near expiry to the last full step before the final close. Reprice the current book at constant product using the same integer square roots, 5% impact ceiling, fees and 50 bp haircut as the previous study.

For each path the recovery policy takes the first permitted quote meeting today's target plus newly paid failures. At each such offer, split surviving probability by its current forecast. The immediate branch fills at its signed minimum. The delayed branch settles at the next hour's output if that meets the minimum. A delayed failure pays the network fee, updates the forecast with a synthetic one-hour receipt and resumes strictly after receipt. Keep trying until the horizon or fee exhaustion. Mark unsold inventory through the final executable whole-sale minimum less fee, capped at current basis including prior failures. Credit zero for a blocked or unfunded mark. Subtract each additional paid fee once. Probability uses 10^18 units with the delayed portion rounded up.

As before measure positive shortfall from the current net sale minimum. Wait only if expected failures, mean shortfall and mean squared shortfall strictly fall. The two shortfall advantages must also survive omission of every group of windows sharing any one historical close, including its conditioning move. These windows overlap. The choice never uses a pathwise maximum. Recompute on each fresh decision. The forecast approximates recovery with a fixed target and book invariant. Actual receipts, signals, remaining time, depth and liquidation marks still use the full simulator.

## Repeat sizing

After a slow receipt use the existing prior-move counts at the observed lag and estimate the two retry provisions at forecast p. Let G be positive realized XOR above opening cash and T the existing adverse two-hour tail fraction. Let R equal cash above the original 87.2% peak floor after the buy fee. Require q + max(0, retry provisions + ceil(q p T) − floor(G (1 − p))) ≤ R. Gains offset only the modeled provision. Keep the v22 grid and proposal ceiling, 5× fee minimum, half-depth one-sale liquidity bound on the full quote with one retry, and independent hard fee budget. Use the largest feasible size, then all original checks before signing.

## Assessment

Keep the [prior eight checks](../smart-opportunity/protocol.md) unchanged against v22. Match all 3,064 archived controls. Report the 14 disjoint opportunities including four refusals, four purged outer dates, 177 overlapping starts, 14 alignments, 91 depth settings and 20 recent clock combinations. Keep seed 20261218 and 10,000 paired moving-block resamples per length one through four. Compare against the previous candidate too. Audit one reversed action at a time on every eligible labeled primary and timing sale after scoring.

Separately stress both phases of 6, 12, 24 and 48 hour periodic delays, anchored to UTC epoch, and both directions of a single change halfway through each 14-day session. Delays are immediate or one hour. Verify that the original mixed schedule matches exactly. Report all ten comparisons including fees, lost fills, failures, drawdown and unsold positions, without selecting a schedule. These repeated development observations cannot qualify a policy for deployment.
