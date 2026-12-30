# Replacement odds by market regime

SORA v2 · XOR/DAI · December 20, 2026 UTC · Development experiment

Freeze before replay. Use only the [two pinned panels](../smart-admission/protocol.md) through December 16, 2026 at 06:00 UTC. Leave the holdout untouched. Run the original [48 rotating primary scenarios](../../../scripts/bots/smart-requote-immediate.ts) with full reservation participation. Keep the previous launch approval, fees, hourly confirmations, mixed delays, checks, buy sizes, sale policy and two replenishment assumptions. No application changes, live orders, parameter search or post-score tuning.

## Replacement events and odds

Use the same first fresh watch as Smart Admission. The wallet has paid nothing, the buy queue is free, the decision is unsigned and the grant has more than 25 hours left. The three outcomes are the first subsequent signature by expiry, a fill of that order, and a profitable completed sale of that purchase after fees. A paid miss counts only for signing. Unsigned waits count as zero for all three. Never label a pending purchase as a miss or an unsold position as a win.

Use the current observable XOR per DAI and the close 24 hours before the signal hour. Compute the signed symmetric change in whole basis points. Call it rising or falling only if the absolute change exceeds both 50 basis points (the standing quote haircut) and the root mean square of the seven preceding non-overlapping daily moves. Otherwise call it range-bound. Use integer cross-products and keep the current day out of the volatility estimate.

For every schedule, simulate an unchanged reference on the 177 rolling starts. Keep delay histories separate by panel, wallet and calendar phase. The original disjoint starts must reproduce the unchanged primary ledger exactly. Use labels only after a complete 336-hour grant has elapsed **before or at the current grant start**. Keep panels, wallet counts, timing simulations, sale depths, books and settlement haircuts separate. The decision never receives future delays, receipts or prices. Active policies use the same earlier wait-only reference for the decision to keep waiting.

- Within a date, divide one vote equally among watched wallets. Weight each rolling date by 1/14 to account for overlapping 14-day grants. Dates without watches have no replacement labels.
- Pool earlier eligible dates with one prior success and one prior miss for each outcome. Estimate the regime rate from matching votes and two grant-equivalents at the pooled rate. An unseen regime uses the pooled rate.
- Compare with the same pooled rate, the [original disjoint history benchmark](../../../scripts/bots/smart-admission-scores.ts), the [full-check projection](../smart-admission/README.md) and a constant zero. Measure Brier loss on unchanged primary decisions, breakdown by regime and sensitivity to removing a whole start from scoring while preserving prior predictions. Require lower signed and filled error than both historical baselines on both books even after deleting any one start to claim a robust improvement.

## A bounded trading experiment

Test one early signature per group at most. Require at least 14 earlier eligible rolling dates, no prior explicit Next veto and the existing [half-depth exit support](../../../scripts/bots/smart-resilience-rule.ts) at the guaranteed lot size. Require two executable historical sale observations at least a day apart covering both fees and at least one in the last week covering another sale fee after a one-hour delay. This historical test cannot guarantee a future exit.

The pooled comparison advances the first such watch with pooled replacement signing odds below one half. The regime rule requires a previous match and regime signing odds below both one half and the pooled estimate. This tests whether relative scarcity justifies taking the present opportunity. Keep the same watch amount, final recheck and pre-sign queue reservation. Neither rule changes an existing signed order or forces a later purchase.

Run the complete comparison twice in different partitions. Reconcile every shadow record to Smart Admission. Audit proposals, actual orders, reservations, and payouts. Test the regime rule and describe the pooled comparison against the original queue independently with [all economic criteria](../smart-queue/protocol.md). Require every one of 24 comparisons under each book to pass. Count filled orders, complete cycles, idle approvals, paid failures, drawdown, unsold positions and spendable XOR after fees. Only 14 disjoint development starts, ten approvals and eight watch dates underlie the primary comparison. Daily windows, wallet repetitions and clocks supply no independent validation.
