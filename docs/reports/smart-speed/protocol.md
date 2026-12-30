# Smart sale timing and delayed repeat sizing on SORA v2

December 18, 2026. One fixed development candidate after the [continuation study](../smart-continuation/README.md). Its failures, including the missed March and June sales, are known. Freeze decisions and scoring before the first historical replay. Leave the holdout and metadata entirely untouched. Use the same historical panels ending December 16 at 06:00 UTC. No wallet, deployment or live order changes. Do not adjust this rule after scoring.

## Sale decisions

Submit every v22-eligible sale at the first eligible quote for the actual inventory. There is no reliable observation of a sudden speedup before a receipt. Missing a whole exit can leave the entire lot unconverted. The candidate gives execution priority when the quote already clears the v22 target, fee, exposure, impact and signed minimum checks. Preserve all existing splits, protections and failed fee accounting. A slow or unfavorable inclusion can still fail.

Only a separate post-score replay may reverse one sale decision at a time. Record the previous rule's recommendation for attribution without letting it control a submission. Compare actual cash, executable marks, fees, failures and drawdowns through the end of that session. The alternatives are not additive.

## Repeat size

Keep v22 on the first buy and after an immediate receipt. For a delayed repeat use the same lag estimate d in [0,1] as the previous study. Use settled receipts including failures, the five-minute dead band and the one-hour cap. Shrink the latest lag toward the smoothed session mean as the observation ages. Use the observed lag to match preceding changes for the retry provisions and the forecast for their weights. No access to future books, clocks, price paths or fee changes.

Let G be the positive settled XOR gain since launch. For a proposed repeat q, apply the current buy pool fee on input to get the full DAI quote H. Apply signed slippage to H to obtain the minimum inventory h. Model half depth at the current quote and reduce its XOR reserve by T, the existing average of the five worst two-hour drops among 48 observations. Round both reserves down, then round the adverse reserve down again. This is a joint adverse price and liquidity scenario. If full inventory would exceed 5% sale impact at that depth, credit zero. Otherwise price h through the reduced pool, include the sale pool fee and apply the full signed haircut. Denote those net proceeds before network fees by R(q).

Require d × [q + buy fee + 2 × sale fee − R(q)] ≤ G, accounting for one failed sale. This exposure-weighted scenario is a sizing constraint, not a guaranteed loss limit. Separately preserve the original proposal ceiling and grid, the uncredited 87.2% peak cash floor after the buy and fee, minimum principal of five times the two fees, hard network fee budget including a retry, the [one-sale liquidity bound](../smart-capacity/README.md) at half depth on full inventory, and all v22 rechecks. Take the largest qualifying size. Integer rounding can make the loss condition nonmonotone. Use exact integer bounds to skip only infeasible steps.

## Evaluation

Retain the [eight tests and prior calendars](../smart-continuation/protocol.md) without relaxing either strict drawdown check. Verify all 3,064 v22 controls and pair the previous results by session. Include 14 disjoint opportunities with four refused launches at zero, four chronological outer dates, 177 overlapping starts, all 14 alignments, 91 ordinary sale depths, 20 recent clock combinations, and the ten switching schedules. Keep the paired within-panel moving-block resampling with seed 20261218, 10,000 replications and lengths one to four. Report adverse cases and inactivity as well as gains.

In addition, run every single transition from one-hour inclusion to immediate inclusion on the 336-hour primary sessions. Include both constant endpoints, for 337 schedules. An order already submitted retains its original lag. Track eligible profitable ordinary whole sales following a delayed receipt at the exact switch, and separately at or after it. Use the same score eligibility as the previous branch audit. Require a receipt at the quote time for an immediate submission. Record discretionary waits as missed immediate opportunities. Require zero such waits in the new arm. Verify all direct, one-hour and midpoint controls. This is a causality and sensitivity test on repeated observations. No clock selection or live promotion.
