# Smart XOR/DAI entry opportunities and market conditions

SORA v2 · December 19, 2026 · Development protocol

Freeze a single research candidate against [Wait](../smart-wait/README.md) before scoring. Use only the two previous development panels ending December 16 at 06:00 UTC. Keep the holdout and its metadata untouched. No post-score tuning, deployment or live orders. Developer choices have been informed by earlier trials on these dates, including a trace of where Wait stopped on idle approvals. No new outcomes were scored to select the rule. Keep the entry decision separate from the [Expiry](../smart-expiry/README.md) exit experiment. Reuse its exact sale and retry calculation.

## Matching on the underlying market

Measure XOR per DAI from the reserve ratio independently of order size. For each quote compute the symmetric change 20,000 × (end − start) / (end + start) over an hour, a day and a week, rounded toward zero. Scale the latest partial interval to an hour with a ±20,000 cap. Anchor the longer changes to closes 24 and 168 hours back from the latest close. Add the price rank among the 24 preceding observations in basis points, counting ties as half. For a partial hour include the latest close among those 24 observations.

Use a horizon of up to one week, clipped at floor(remaining hours) − 1. For each possible origin require 168 earlier hourly observations, and the complete forward path ending strictly before the most recent close in the 503-book history. Rank by the sum of absolute differences on the four price features, breaking ties by recency. Greedily select the ceiling of the square root of the number of eligible origin hours divided by 24, with division inside the square root. Require 24 hours of separation between origins. This gives three or four neighbours. Their windows can overlap. Use them as stress cases, without treating them as independent observations.

## Cost of entry

Apply each historical path's two reserve ratios separately to today's corresponding reserves, flooring in token base units. Submit today's actual bid and require its signed DAI minimum after a one-hour delay. If it fails, pay the buy fee. If it fills, use the delayed amount after pool fees and the 50 bp haircut. Count excess inventory above the reviewed lot limit as unliquidated. Simulate sales at native and halved depth starting at hour two. The first profitable full sale must respect the 5% signing impact limit and pay all incurred fees including its own. Require the next receipt to reach that signed minimum. A failure spends a fee and requires two new nondecreasing, profitable, legal quotes before retrying within the budget and horizon. Unliquidated positions retain their full cash debit. Record time to failure, sale or cutoff. This is a forecast using simplified sales. The scored ledger retains Wait's actual sale logic.

## Decision

Keep review, principal and protected capital limits, grid, fee budget, quote checks, recovery floor and timing requirements. On ordinary opening sizes within the adjusted cap for which Wait returns no offer, require two quiet readings within the signed tolerance, scaled for the elapsed quote time. Require a strict majority of all neighbours to complete profitable round trips and positive total cash after removing the best positive outcome at both depths. Recheck price timing and confirmation. No revival of an explicit timing veto.

After normal selection and timing, decline the bid when the stale fraction times estimated receipt delay exceeds half an hour and both projected cash sums are nonpositive. Use the existing opening clock based on earlier finalized receipts including failures. A rejected order is not a paid failure.

For a surviving bid outside the prior fixed-fee comparison, reserve one sale fee multiplied by the share of half-depth paths ending with unsold inventory and the estimated lag as a fraction of an hour. Round this reserve up. Try at most one smaller lot, rounded down on the existing grid with its half-base minimum and five times the two initial fees as floors. Reprice and requalify it independently. Require no fewer sales, no more stale bids, total failures or hours and no worse cash or best-deleted cash at either depth. Otherwise retain the existing order.

## Validation

Compare against Wait and Margin separately, retaining Expiry and all 3,064 paired Smart v22 controls. Preserve 14 disjoint starts, 177 overlapping starts, 336 hours per account, 10 XOR including a 2 XOR fee budget, 87.2% protection and the original execution scenarios. Count approved sessions without submissions as idle. Keep refusals in cash. Report buys and sales as fills, paid failures separately, spendable change after fees and conservative marks, drawdown and the latest complete development interval.

Require the full Tempo criteria against both comparisons. Under both sustained delays on both calendars require more fills, less idleness, fewer first-bid and total failures, higher cash and marks, smaller worst drawdown and no increase in stranded or fee-only accounts. Preserve immediate performance, limit post-failure exposure at half depth and do not increase losing exits. No promotion on a partial result.

Preserve ten execution stresses, 91 depths, 20 intrahour schedules, constant and alternating clocks with independent histories, slippage, lifecycle and transition checks. Use 11 chronological folds with 502 hours of history and at least 24 hours of embargo, 10,000 paired within-panel bootstrap draws for block lengths one through four, and family sign flips over 30 policies, ten scenarios and four metrics. Require byte-identical independent runs and repeat the clock check. Audit cash, opening-hour omissions and forecast calibration for submitted first bids under delay. Rejected bids have no realized transaction labels. Diagnostics do not select another policy.
