# Fee recovery and displaced trading in Smart

SORA v2 · XOR/DAI · December 21, 2026 UTC · Development simulation

Freeze before scoring these rules. Use only the two [development panels](../smart-admission/protocol.md) through December 16, 2026 at 06:00 UTC. Keep the holdout untouched. No threshold search, changes to the rules after scoring, promotion, live orders or app changes. Earlier research on these dates informs this design and limits what can be inferred.

## Paired policies

Keep the existing [one-entry control](../smart-second-entry/README.md). Compare the archived [one-hour mechanical policy](../smart-idle-timing/README.md), a fee recovery screen and the same screen including displacement. The latter is the proposed policy. This comparison isolates the effect of pricing the trades an entry might displace. Each policy starts its own wallet and receipt history. The earlier model that could wait repeatedly is excluded from selection.

Use the previous mechanical opportunity stream. The group has never submitted a purchase. Skip its first fresh eligible proposal and consider one fresh proposal in the very next signal hour. Any ordinary submission, including a failure or unresolved buy, ends eligibility. A missed second opportunity ends the extra option. A rotating wallet can replace the first wallet. Keep the prior validity, final size and price, reservation, depth, confirmation, fee budget, one early slot and regular trading rules. An eligible proposal does not guarantee a signature or fill. The decision never sees whether the reference ultimately stays idle.

## Fee recovery

Use only one-entry reference grants that expired by the current grant start, in the same panel, phase, schedule and liquidity simulation. Use observable completed history only. Do not supply clock seeds, subsequent prices or realized current fills to the decision. Use the first buying attempt per previously signing wallet, including misses, unclosed lots and failed sales. Split one unit of weight equally among signing wallets within each prior grant. Approved groups with no orders are ineligible to supply recovery paths.

Transfer historical XOR proceeds after pool costs in proportion to the proposed guaranteed DAI valued in XOR at signing, relative to the historical guaranteed DAI at its own signing spot. For both inputs use observed reserves. Retain historical partial sale fractions, price effects, failures and repeated fee charges. Use the longer of each observed inclusion lag and the present wallet's delay estimate. Preserve time between a receipt and the next signature. Credit transactions only through the last observed close at hour 335 of the 336-hour grant. Unresolved receipts have no fee or proceeds. Unsold amounts remain debited, even when the original trade later closed. A paid buy miss costs one fee. Assume equal network fees for both sides as in the reference.

The fee-only policy requires two previously signed grants, a strict majority of weight on completed lots with positive after-fee cash, and positive mean net cash including unpaid inventory. Compare exact base units before rounding. This estimates transfer of outcomes under a different horizon and delays. It does not predict future sale quotes or rerun the trading policy in a simulated future.

## Displaced opportunities

Use the same completed reference history to identify approved groups still unsigned immediately before the current elapsed time. Include groups that never signed, with zero opportunity value. For each projected occupancy duration, charge the positive part of the reference wallet's whole-session net XOR if its first purchase would occur during the pending buy reservation. From that receipt to final sale, charge one divided by the number of wallets for openings during this interval. A receipt releases a reservation before same-time quotes. A failed purchase releases the buyer at the receipt. Open positions occupy the buyer to the cutoff.

Average over projected durations and eligible earlier groups. No evidence of an unsigned group at the same age means no extra bid under this policy. Otherwise also require mean lot cash strictly above expected displacement. This approximation treats the occupied wallet as exchangeable. It can miss changes in subsequent prices, sale contention and receipt history, or overstate the cost of trades that would simply move later.

## Evaluation

Run all 64 schedules twice in seven and eight partitions. Require identical records. Audit eligibility, quotes, history maturity, actual orders, fees and reservations. Compare the same 48 primary mixed-delay schedules separately by book, keeping 12 fixed-clock and four overlapping daily checks apart. Score fee recovery and displacement forecasts on the archived one-hour opportunities, including rejected proposals. Compare signed lot cash with the change in other trading, separating later trades by the same wallet, peers, and groups with no direct intervention. Distinguish a reduction in other completed cycles from an exact identification of which trades were lost.

Report wallet fills, completed round trips, idle approvals, paid failures, drawdown, inventory, pending orders, spendable XOR and fee costs across all allocations. Classify groups by eventual reference inactivity only after simulation. Check the effect of removing the strongest whole date. Require a profitable completed addition with positive group change in a previously idle group, and the [unchanged criteria](../smart-queue/protocol.md) across both books. These require more fills, fewer idle wallets and failures, lower worst drawdown, no increase in open positions, no marked decline, higher positive spendable cash and a positive increment without any single start. Some controls already have zero failures. The 14 disjoint dates include ten approvals. Repeated schedules and overlapping windows are dependent.
