# Smart Unwind protocol

SORA v2 · XOR/DAI · December 19, 2026 · Offline development only

Test one combined candidate and two fixed comparisons against [Recheck](../smart-recheck/README.md). Screen adds only an entry check. Split adds only a voluntary partial liquidation option. Unwind adds both. Keep Wait and Margin as mandatory research benchmarks and Smart v22 as the app control. Earlier Recheck results, including the timing and gross margins of delayed first sales, informed this design. Freeze before scoring. No tuning or substitution after scoring. Use only the two verified development panels ending by December 16 at 06:00 UTC. Leave the holdout and its metadata untouched. No production change or live order.

## Exit reliability at entry

Keep the same approval, ordinary quote search and hard limits, including the price floor, approved lot, capital protection, price impact, fee budget and 50 bp haircut. Only ordinary openings considered by Recheck can change. Preserve failed-order replacement and repeat purchases. Preserve the unsigned one-hour recheck and its full repricing requirements, except for the explicit early admission below.

Use the guaranteed DAI lot. At both native and half sale depth reprice the previous 502 hourly books, excluding the latest close. For each possible historical origin with room for the remaining grant, replay [Expiry's](../../../scripts/bots/smart-expiry-model.ts) first profitable whole sale. Allow one hour for purchase inclusion, a later quote and another hour for sale settlement. Enforce 5% impact at signing. After a stale sale deduct a network fee and require two fresh nondecreasing profitable readings before retrying. Apply every fee and leave all unsold inventory fully debited. Also evaluate a forced first sale failure. This measures liquidity conditional on receiving the minimum lot. It cannot anticipate purchase failure or any larger credited amount.

For each case compute aggregate net cash and remove positive gains associated with the single most profitable uninterrupted spell of above-cost legal sale quotes. Keep the lost fees and outstanding debits. Check the final week separately, shortened to the remaining approval time if necessary. Both depths must pass independently. Historical levels can become obsolete, overlapping origins magnify events and the sale model omits discretionary exit timing. Treat these figures as stress estimates.

- Veto a proposed opening when both depths show nonpositive untrimmed cash and no recent recovery. For an opening outside Wait with slow or unknown execution require positive trimmed cash and a recent recovery at both depths.
- Advance an initial quiet watch only when both recent and trimmed cash tests pass at both depths, including after a forced failed sale. The last two changes in guaranteed DAI must be nonnegative. Never advance a failed confirmation.
- Otherwise preserve Recheck. The receipt history, sale forecast and current proposal contain no future fill result, depth stress label or replay delay setting.

## Partial sales under execution delay

In the private ledger only, test the existing 55% first fraction on an executable whole first sale after a purchase observed to take more than five minutes. Live v22 permits staging only when the whole lot exceeds its impact ceiling. Keep the existing response to impact-blocked sales unchanged. Keep full sales on fast receipts, a competing prequote, a changed sale fee, prior failed fees, the last six hours or inadequate budget. Do not delay a whole sale to wait for a split.

Price both pieces against the current curve, depleting reserves by the first piece before quoting the second. Require positive total spendable cash after two sale fees and all pool charges. Preserve per-piece floors and require the first slice to cover its share of cost and its fee. Only sign the first quote. Charge failures once. On success stop opening positions, wait for a fresh decision and reprice the entire remainder with the actual first proceeds and depleted curve. Keep the original expiry, staged protections and fees. Require positive cumulative net cash to release the voluntary remainder. There is no guaranteed second sale. Keep unresolved DAI separate from spendable XOR.

## Fixed evaluation

Use the same 10 XOR per 336-hour start with 2 XOR reserved for fees and 87.2% capital protection. Retain refusals at zero. Use 14 disjoint starts as primary and 177 overlapping daily starts for sensitivity. Compare immediate and one-hour execution, the latter at full and half sale depth, and the latest complete start. Distinguish fills from fully closed rounds, idle grants from fee-only starts, and spendable cash from marked inventory. Reconcile every paid attempt. Report new residual balances, post-failure exposure, entry decisions, sale failures and shared price events. Audit actual partial attempts and the same-book whole-sale alternative independently after scoring.

Require all prior Tempo gates against Wait, Margin and Recheck including immediate safeguards, delayed gains in after-fee cash and marks, more fills and lower inactivity, failures and worst drawdown with no increase in stranded or fee-only accounts, losing exits or post-failure exposure. Also require more completed rounds under delay on both calendars and depths against Recheck. No promotion for an apparent fill gain driven by partial sales.

Check 3,064 unchanged controls per run, ten execution stresses, 91 sale depths, 20 partial-hour schedules, lifecycle and transition stresses, alternating clocks with independent receipt histories and causal prefixes. Use the existing 11 chronological folds with 502 hours of history and at least 24 hours of embargo. Keep 10,000 paired within-panel bootstrap draws for block lengths one through four and shared sign flips over 37 policies, ten scenarios and four metrics. Reproduce all evidence independently. All results remain exploratory.
