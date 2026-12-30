# Smart XOR/DAI execution after slow receipts

SORA v2 · December 18, 2026 · Development protocol

Evaluate one new rule, patience, against the [immediate liquidity cap on the opening policy](../smart-timing/components.md), labeled nativeNow. Freeze this plan and all scoring code before calculating returns. Use the two already exposed market panels ending December 16 at 06:00 UTC and their original fees. Exclude the holdout and its metadata entirely. No live changes, new thresholds chosen from the scores, new dates or policy selection for production.

Earlier nativeNow results and opening trades are known. The earlier records show missed positive quotes before several failed sales, three fee-only opening attempts under each sustained delay and little room to pay for another failure. Inspection included when positive liquidation quotes were available on the previously held lots. This is development on reused data. The separation between quote, pending transaction and inclusion follows the problem studied in [Trading in CEXs and DEXs with Priority Fees and Stochastic Delays](https://arxiv.org/abs/2602.10798). No model parameters or priority-fee assumptions are transferred.

## Decisions

Keep nativeNow's original first bid and dynamic sizes. Use the [integer capacity bound](../smart-timing/protocol.md) for an immediate purchase at half current sale liquidity and half of every one-step reserve projection. Preserve Smart's approval, grant clock, 87.2% cash floor after entry, opening and repeat risk limits, economic minimum of five times the two fresh fees, 5% maximum sale impact, per-order quote checks and fee budget. Never change an order after signing. No decision sees the timing schedule, stress labels, future book, other sessions or settlement haircut.

**Early profitable sale.** Keep every previously authorized exit, including all staged, stressed and final-six-hour decisions. On an ordinary whole sale following a confirmed slow purchase, look for two successive hourly sale quotes on the same lot with identical fee and cumulative cost, no intervening receipt, and unchanged risk protections. Include only checks that pass the impact, fee and allocation gates. Let B cover actual principal, buy fee, paid failure charges and current sale fee. Let P be the usual target including those failures. For purchase lag d in hours, cap the discretionary premium at

```text
B + max(1 base unit, ceil((P − B) (1 − d))).
```

Require both sale minima to cover this new hurdle. For two quoted amounts A and C require d × |C − A| ≤ min(A,C) × signed slippage, in integer units. This asks if estimated movement over the observed inclusion interval fits the existing tolerance. Only the decision to submit changes. Sign the full current quoted minimum. An immediate purchase leaves the original target intact.

**Repeat purchase.** After a slow latest receipt, compare the fresh minimum with the same order priced at the preceding closed book, using the buy pool charge and signed haircut at both. Apply the same stability test. An unstable price discards the bid until a fresh evaluation. No delayed forced submission. Retain the existing [repeat size constraint](../../../scripts/bots/smart-speed-size.ts).

**One failed opening.** Test a narrow research exception to stopping after a paid failure. Only the first slippage failure of a delayed initial buy can qualify. Never retry a pending, forced-failed or unresolved order. Require a fresh eligible signal and quote after the receipt, a steady price as above, no competing prequote and a remaining budget for all original checks. If the original principal, fee and signed output were q, f and D, demand q′ + f′ ≤ q and D′ ≥ D. Thus f + q′ + f′ ≤ f + q. Size on the original grid at or below the resulting cap. A second failure stops entry. A filled replacement carries the old paid fee into its sale hurdle and round-trip result. Cash already paid is never charged twice. This dominance condition compares promises. The replacement can still fail or lose money. Report the number of opportunities and uses.

Elapsed time comes only from settled receipts. As before, five minutes or less counts as immediate. Cap a longer interval at an hour. Any missing or intervening eligible quote breaks the confirmation pair. In this simulator the quote proxies order creation. Live support would require additional confirmed timestamps and reserve history.

## Checks

Compare paired rows with nativeNow, anchorNow, timing and v22. Against nativeNow require immediate fills and spendable XOR at least as high and no more idle sessions. Under each sustained one-hour delay, with full or half sale liquidity, require more fills, higher spendable and marked XOR, fewer paid failures, no more fee-only sessions or open positions and no increase in worst drawdown. Assess both disjoint and overlapping starts. Report strict drawdown reductions separately. An increase in activity alone cannot pass.

Preserve the earlier full ledger calendar including 14 disjoint 336-hour starts, 177 daily starts, 14 phase alignments, ten named stresses, 91 sale depths and 20 intrahour quote/lag pairs. Rerun nativeNow and reproduce all 629 archived pairs and the complete v22 control. Compare the two on ten alternating schedules, 337 switches from slow to fast and nine lifecycle cases per side. Keep cash refusals. Audit early sales and retries, terminal holdings, exposure after failure, per-attempt risk and shared participation. Retain leave-one-start-out checks, 10,000 paired within-panel moving block draws for lengths one through four, and the [chronological selector](../../../scripts/bots/smart-patience-validation.ts) with a 502-hour lookback and 24-hour embargo. Widen the diagnostic to 20 known trials × 10 stresses × 4 metrics. Reused panels and earlier design searches cannot provide independent validation.
