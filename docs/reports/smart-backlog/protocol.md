# Can the exit queue clear before expiry?

SORA v2 · XOR/DAI · December 20, 2026 UTC · Frozen development protocol

Compare one additional entry check to [Smart Queue](../smart-queue/README.md). Use only the two pinned development panels through December 16, 2026 at 06:00 UTC. Keep the holdout untouched. No live actions, fitted thresholds or policy selection. Prior replays suggested that open positions matter even when no sale is pending. They informed this hypothesis and are reused here.

## Before each otherwise signable buy

Leave hourly watches, confirmation times, sizes, fees, output reservations and exits unchanged. If a participating buy is already outstanding, keep the existing refusal. Otherwise evaluate the new order at its guaranteed DAI and charge the highest gross debit consistent with its net input, the buy fee and any failed buys since the last cycle. Track each participating peer's confirmed inventory, outstanding cost after partial proceeds and paid fees, and remaining network budget. Retain unresolved sellers until the actual receipt. A failed or partial sale leaves its inventory in the queue. Clear positions on a completed sale. Never include a nonparticipant's positions in a prediction.

Use the whole hours remaining from the actual signing quote to the last observable close, one hour before nominal expiry. Consider every rolling path of that length within the 502 hourly reserve pairs strictly before the current close. Use the observed historical levels, full and half sale depth separately, a 50 bp minimum-output haircut and the same integer pool fees. Assume the buy fills after one hour for this conditional exit test. Simulate the buyer alone and behind the actual inventory of the currently invested peers.

- The candidate can first sign at hour two. Peers can sign at hour one. At each opportunity the earliest eligible seller in purchase receipt order takes the sale slot. A signature occupies the signing and following receipt hours. The next signature must wait until the next fresh hour. The forecast resets liquidity at each historical observation. It never changes the actual settlement process.
- Require a whole sale within the 5% impact cap and strictly positive cash after fees. Check the next hour against the signed floor. Pay the network charge even on failure. A retry requires two fresh nondecreasing profitable quotes after the miss and enough budget for another fee. Charge only the seller. Count outstanding capital as spent at expiry, and cap time at the last observable hour.
- Decline an unsigned buy if neither the solo nor queued replay can exit in any path at either depth. Also decline if at both depths the queue strictly reduces the number of exits and total cash, with queued cash nonpositive. Otherwise retain the existing admission. A refusal has no network charge and the wallet may return at an ordinary later opportunity. Never promote an ineligible proposal.

## Replay and evaluation

Freeze the source and this protocol before scoring. Repeat the full study with different partitions. Apply the check to all 248 participating schedules and 96 one-outsider comparisons, matching every clock, book and delay to its archived control. For the 96 primary full-participation schedules also compute forecasts in shadow mode. Require byte-identical underlying Smart Queue results with blocking disabled. Reconstruct inventory and the timing of each forecast independently from the traces. Separate actual session outcomes from predictions made on unchanged trades.

Use the same [economic criteria](../smart-queue/protocol.md) per primary comparison, with all 24 required on each book per clock. Count more net spendable XOR, completed trades and productive sessions separately from activity that only burns fees. Check open inventory, failed sales, pending receipts, worst individual drawdown and the effect of removing any one start. Include the stress with one nonparticipant separately. The 14 disjoint starts include ten approvals. Overlapping starts, seeds, repeated wallets, projected paths and liquidity assumptions do not supply independent evidence.
