# Wallet earnings and profitable settlement before expiry

SORA v2 · XOR/DAI · December 21, 2026 UTC · Development simulation

The [slot study](../smart-slot-value/README.md) increased activity while spendable XOR fell. A retrospective look at the two archived ledgers found that most negative cash changes involved unsold DAI. That observation motivates one test. Freeze it before generating new results. No parameter search, no live changes and no holdout access. The two previously studied development panels end by December 16, 2026 at 06:00 UTC.

## Rule

Start with the [one-entry reference](../smart-second-entry/README.md). Leave purchases, ordinary sale targets, wallet rotation, fees, sizing, hourly confirmation, slippage and shared reservations intact. Use the existing protected final six hours. On an otherwise allowed full sale below the ordinary profit target, allow one extra signature per wallet if the minimum proceeds after fees would leave more than the entire starting 10 XOR in spendable cash. The 2 XOR network fee budget is included in the 10 XOR. An individual lot may lose money when previous realized gains more than cover that loss. Do not change the signed minimum, split the lot, cross the impact limit, add an attempt on a remainder or assume settlement at the quote. Require at least a full hour before the last observed close at hour 335. A denied reservation spends no allowance. After the extra signature, stop new purchases. A failed signature costs a fee and ordinary sale rules continue.

## Evaluation

Compare the reference, archived slot experiment and new exit policy on the same wallet allocations. A session starts fresh, lasts 336 hours and does not compound. Define active as any submission, including a fee-only miss or unresolved order. Report earnings after all paid fees across all approved sessions and separately for active wallets. Separate open or pending sessions from realized losses. Count how many wins would disappear under one further network charge on a fixed ledger. Reprice starting and ending wealth in DAI at historical pool spot for context. This descriptive mark is neither a sale nor a fiat return. Use only the starting 10 XOR and the recorded after-fee mark. Never pass the ending rate to the decision.

Report the sign and magnitude of paired changes, along with total cash, marked wealth, completed cycles, idle sessions, failures, inventory and drawdown. Report net results after removing the strongest one and two calendar starts. Do not retrain when removing dates. Previous experiments have used the same history. Wallets, clock seeds and overlapping schedules are dependent. The 48 mixed-delay cases cover 14 disjoint dates and only ten approvals. Separate the 12 fixed-delay and four overlapping checks. Reproduce all 64 schedules in independent partitions.

No promotion. For further consideration require both liquidity assumptions to see more resolved winners, fewer unfinished sessions, better spendable and marked XOR, positive incremental spendable XOR without any single start, and no decline in active median or increase in losses, paid failures or worst drawdown. Check the original [joint criteria](../smart-queue/protocol.md) separately. A higher cash balance achieved simply by realizing an existing mark is not evidence of improved wealth.
