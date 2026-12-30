# Will a replacement buy pass every entry check?

SORA v2 · XOR/DAI · December 20, 2026 UTC · Development only

Use the same two locked development panels as [Smart Requote](../smart-requote/protocol.md), ending December 16, 2026 at 06:00 UTC. Keep the holdout untouched. No live orders, changes to the app or tuning after scoring. Repeated study of this calendar limits what improved scores can establish.

## Forecast before deciding

Use the first supported, unsigned, fresh watch in each participating wallet with an unoccupied buy queue, no earlier charge and over 25 hours left. Preserve the original launch decision, size limits, sale cap, unspent fee budget and reconciled purchase history. Use the same historical joint reserve selection as Requote, rounding up the full time to nominal expiry. All paths must end strictly before the current close in the source data. Append relative reserve moves from each origin to the observed prefix, anchored at the current executable pool. Keep the last recorded close as the receipt cutoff.

For each origin, resume the [wallet ledger](../../../scripts/bots/smart-admission-path.ts) at the next hour. Replay its signal, quote, available balance, fees, sizing, price and impact limits, exit support, timing, confirmation, opening screen, option to wait, final recheck and pre-sign reservation. A denied proposal can try again later. Require a real order event for a signature and a separate successful receipt for a fill. Stop each projected wallet after its first purchase attempt or expiry. Never feed an evaluation schedule's seed, later prices or other wallets' realized activity into the projection.

Model synchronized demand by giving all five or ten slots the same watch and information as the deciding wallet. Keep the next confirmation exactly an hour apart and subsequently rotate on the original hourly grid, honoring new watches. Replay the shared book with a buy reservation, replenishment at each projected close, 50 bp settlement haircut and a separate mixed delay clock with seed zero indexed by historical origin hour and slot. This models competing first purchases only. In the actual test both arms keep the full queue, differing histories, sales, retries and the original mixed delays.

## One prospective rule

Estimate the probability of a later signature and of a later fill separately over the origins. Compare the projected first buy against buying now on the same path, pricing immediate settlement with the same independent delay process. Use each receipt's actual projected amount and gross debit. After purchase, apply the [terminal sale model](../../../scripts/bots/smart-horizon-model.ts) from the hour after the receipt bucket with full and half sale reserves and zero and one hour sale delays weighted by the watch's delay estimate. Charge every retry, debit unsold principal and give unsigned expiry zero. Sales in this forecast use exogenous projected reserves.

Only advance a watch if fewer than half of origins sign a replacement and the [paired entry test](../../../scripts/bots/smart-defer-model.ts) passes at both depths. Require positive absolute and paired gains after dropping the best origin for each, a winning majority, no fewer wins, no more failures, mean open debit at most one sale fee and no higher open rate in basis points. Retain the current size and all downstream checks. Otherwise use unchanged hourly confirmation.

## Evaluation

Freeze the design before replay. Run two partitions of the 48 rotating, fully participating primary schedules, pairing active and forecast-only arms. Check every shadow order, denial, wallet and clock against the frozen Requote shadow. Audit both arms and verify deterministic reproduction. On unchanged watches only, score signature and fill frequencies and mean squared probability errors (Brier scores) against Requote's variable-size forecast, always unsigned and the average event rate of completed prior starts in that panel and schedule with one prior success and one prior miss. Report sensitivity to deleting each start. Never count a pending order as an observed failure.

Use the original [Queue criteria](../smart-queue/protocol.md) independently for all 24 scenarios under each reserve assumption. Require all criteria across both books. Measure net spendable XOR, activity, fees, failures, worst drawdown, residual positions and sensitivity to the best date. The 14 disjoint starts include only ten approvals. Wallet and clock repetitions do not add independent dates. No search over alternative rules.
