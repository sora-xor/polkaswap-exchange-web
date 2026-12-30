# Reserving shared liquidity until a receipt

SORA v2 · XOR/DAI · December 20, 2026 UTC · Frozen development protocol

Can participating wallets avoid paid failures from overlapping swaps, earn more spendable XOR and complete more trades under delay? Compare one rule to its exact [evenly spaced timing controls](../smart-rotate/spacing.md). Use only the pinned development panels through December 16 at 06:00 UTC. Keep the holdout untouched. No network, signing or deployment.

## One rule before signing

For a given grant, book and direction, allow at most one participating wallet to have an unresolved swap. A buy reserves the DAI output, a sale reserves XOR. Opposite directions can proceed. Admit the first eligible proposal after all native Smart checks, in the order quotes reach the existing event queue. Tied proposals use the queue's insertion order, independently of the seeded receipt priority. A receipt from an older order at the same instant releases its reservation before requests. Simultaneous new requests finish before their zero-delay receipts.

Release on an actual receipt, including a paid failure. Do not expire a reservation by elapsed time. A still-pending order holds through the observed cutoff. Never consult the unobserved inclusion time or future price for admission. An unsigned refusal spends no fee, produces no receipt and submits nothing later on the old quote. The wallet can reconsider at its next scheduled opportunity under the existing hourly watch and sale rules. Keep refusals, approval events, signatures and receipts separate.

Assume atomic and immediate visibility of participating wallets' reservations within one simulated group. No public pending transaction feed, coordination service or global execution guarantees are assumed available to the app. The incomplete participation stress excludes wallet zero on every start, regardless of its assigned slot. It neither reserves nor checks, and still trades against the common pool.

## Evidence and decision

Run twice with different partitions. Keep the original [costs, delays, depths, clocks and book reset assumptions](../smart-cohort/protocol.md), [persistent impact stress](../smart-cohort/carry.md) and [hourly confirmation reservations](../smart-rotate/protocol.md). No sizing, fee or threshold search. Each session starts with 10 XOR, a 2 XOR network budget and no inventory.

1. Compare full participation against each corresponding original control for all 248 spacing schedules, both fixed and rotating. Analyze 24 mixed-delay primary comparisons per clock and book. The remaining schedules test the overlapping calendar, quarter-hour observations and fixed delay profiles.
2. Repeat the 96 primary comparisons with one outsider and again with the guard disabled. Require byte-identical disabled replay objects against the archived control. Reject any same-output overlap among participants. Verify every signed order, fee, refusal and reservation interval separately.
3. Use the inherited economic criteria in each primary comparison. Require positive and higher spendable XOR after fees, more fills, fewer idle approvals and failures, lower worst individual drawdown, no additional unsold positions, no worse mean marked change and a positive cash improvement after omitting each start in turn. Require all 24 comparisons on both books for each timing policy. Keep the outsider stress separate. Count post-refusal fills, completed cycles, session gains and losses, concentration and changes in priority effects.

The 14 disjoint starts include ten approvals. Wallets, seeds, book assumptions and overlapping starts are dependent. This is development evidence only.
