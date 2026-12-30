# Smart XOR/DAI exit retries and recovery time

SORA v2 · December 19, 2026 · Development protocol

Freeze one candidate before scoring, using only the same two development panels through December 16 at 06:00 UTC. Keep the holdout and its metadata untouched. Earlier results motivated the design and cannot independently confirm it. No parameter search, tuning after scoring, production change, publication or wallet activity.

## Costs and clocks

Use the same 336-hour accounts, 10 XOR including 2 XOR for network fees, 87.2% cash reserve protection, 50 bp signed slippage and baseline settlement haircut, 5% sale impact limit, dynamic order sizes, buy recovery floor and approval rules as [Wait](../smart-wait/protocol.md). Reprice both reserves, pool fees, fixed fees and signed minima with integer floors. Distinguish cash from marked unsold DAI. Include refusals at zero change. Idle means an approved start with no submission. Count purchases and sales separately. No credit from unexecuted offers or projected sales.

In a projected path, an order fixes the full current minimum. A stale receipt costs one fee and leaves the lot intact. A retry needs its own available fee, fresh legal impact and two consecutive profitable observations strictly after the failure receipt. Require the second to be at least as high. Each must exceed cost including every paid fee and the proposed fee. An intervening blocked or uneconomic reading resets the pair. A failed retry resets the pair again. Recheck the impact limit at signing. A pending order can settle on a later book if it clears the signed minimum. Time exposed starts at the first failed sale receipt, ending at recovery or the projection deadline. A position already in retry starts the projection exposed. An eligible immediate order can sign at hour zero. A deferred retry can use hour zero as evidence. No credit for retained tokens in cash.

## Openings

Preserve Wait's observation clock, price tests, fixed-fee comparison and ordinary size caps. Add one possible source of support for an otherwise unsupported stable bid between the recovery floor and ordinary target. Require two consecutive stable moves including the quote, scaling the last allowance to elapsed time. Test its guaranteed lot on seven distinct 24-close histories ending before the quote, at half sale reserves. Begin each with a hypothetical paid sale failure and require the above one-hour retry process. Require recovery on the most recent day and at least four of seven days, with zero further paid failures on any day. A price veto still vetoes. Recheck every proposed size and the final confirmation.

On eligible ordinary sharp bids use Wait's same disjoint historical analogues, same principal now and an hour later, 24-hour common deadline, and immediate and delayed mixtures at each sale depth. Extend every path through paid sale retries with the remaining fee budget. Count each receipt from its hour through hour 24 inclusive in the cash sum. Keep all prior waiting criteria and require no higher weighted time exposed after failure. Retain the current default when evidence is sparse.

## Open positions

Use the latest settled lag, including a failed sale. Ignore future receipts, stress labels and future liquidity. Preserve original checks and bypass the new timing decision on fast receipts, nonpositive margins, blocked, partial, staged or stressed sales, targets at or below all-in cost, and the final six hours.

For eligible whole sales, compare submitting now with reconsidering in one hour. Rebase historical changes of each reserve separately to the visible sale book. Use disjoint paths from oldest first, matching the direction of the last comparable hourly offer when available. Require all outcomes strictly behind the current quote. Use up to 24 hours, capped one hour inside the remaining term. Weight immediate and one-hour results with the existing smoothed receipt forecast. Both projections apply the same retry process. Actual subsequent orders always require a new signal and current quote.

Compare terminal cash plus the mean of hourly cash balances from zero through the deadline, weighting days equally. Delete the best contribution for the proposed action. Advance a discretionary sale only with a positive remaining advantage, no lower total terminal cash or completions and no higher failures or post-failure exposure. Early retries require a comparable, profitable nondecreasing pair since the last receipt. Defer an eligible sale only with a positive remaining advantage, strictly better total terminal cash and fewer failures, no fewer completions or more exposed hours and two fees available. Never defer on consecutive hourly quotes. Preserve the incumbent hurdle otherwise and never reduce the signed output.

## Evaluation

Use [Wait](../smart-wait/README.md) and [Margin](../smart-margin/README.md) as paired references and retain Confirm and 3,064 Smart v22 controls. Require the full Tempo scorecard against each reference. Under each sustained delay on each of 14 disjoint and 177 overlapping starts require more fills, higher spendable and marked XOR, fewer idle approvals, failed first bids and paid failures, strictly lower worst drawdown and no extra fee-only or unsold starts. Require no worse immediate activity, cash or paid failures. Also require no higher post-failure exposure or loss exits at half depth. Report the most recent complete development interval. No promotion on partial results.

Retain ten stresses, 91 depths, 20 intrahour schedules, switches, lifecycle, slippage and transition checks. Keep separate receipt histories on each path. Recompute 11 chronological folds with 502 hours of lookback and at least 24 hours of embargo, 10,000 within-panel paired block resamples at lengths one through four, and joint sign flips over 28 recorded policies, ten stresses and four metrics. Diagnostics trace paid failures through first resubmission and eventual exit, separating recovery, loss and censoring at grant expiry. Remove all starts sharing each first failed sale receipt hour in either arm to assess concentration. Duplicate complete runs must match. No diagnostic selects a policy.
