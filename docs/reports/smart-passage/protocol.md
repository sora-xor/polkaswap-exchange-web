# Smart time and cost to a profitable receipt

SORA v2 · XOR/DAI · December 19, 2026 · Offline development only

Freeze Passage and the two comparisons below before any scoring. Keep the holdout and its metadata untouched. Use the two pinned development panels through December 16, 2026 at 06:00 UTC. Never choose new parameters or substitute a comparison after observing results.

## Decision

Start from [Screen](../smart-unwind/README.md) and the eligible sale checks of [Survival](../smart-survival/protocol.md). Entries, protection, budget, original sale conditions and settlement are unchanged. Require a previously settled delayed receipt, ordinary full sale, more than six hours remaining, normal fee, provision for two sale fees, and a signed minimum exceeding basis including accrued failures plus the next fee. Limit the policy to one unsigned hourly skip per held lot. A later attempt must independently qualify. Never delay a protective or partial sale.

Project the two actions through the remaining authorized time, excluding the exact expiry. Use all 503 visible hourly books including the current one for features. Scale historical reserves to today's visible pool and match one-hour and 24-hour executable credit changes by summed absolute distance in basis points. Among origins with a complete follow-up ending strictly before the decision, keep the square root of their count rounded up, latest first on ties, excluding origins within two hours of any selected origin. Follow-up periods can overlap. Do not treat them as independent evidence.

At each origin apply subsequent reserve ratios to today's pool. Use integer XYK, the pool rate and the original 50 bp signed haircut. Compare signing now with waiting at least one hour for the next eligible quote. Each path uses immediate and one-hour execution separately, weighted by the existing settled lag forecast divided by one hour for the delayed case. Do not read future speed, reserves, errors or the simulator's actual slippage. Keep the current target as a proxy for future targets and raise it and the cost basis by every new paid failure. Require the 5% impact limit at signing and strict profit after all paid fees. A receipt must meet its own signed minimum. Debit each included attempt and retry only after its receipt, subject to available fee budget. Count unsold time through expiry, with no proceeds from unsold DAI. Record cash from this point forward and integrate spendable cash over the remaining milliseconds, crediting proceeds and debiting fees only when they settle.

- PassageTime waits for shorter mean time to a profitable receipt, capped at expiry, without reducing estimated sale probability.
- PassageCost waits for higher expected terminal cash and lower expected failed sale fees.
- Passage requires the cost criteria, no lower sale probability, and a positive gain in time-integrated cash even excluding the single most favorable paired origin. Ties on strict tests and missing evidence submit.

## Evaluation

Keep 10 XOR per 336-hour account, 2 XOR for fees and 87.2% protected capital. Count refusals as zero. Use the 14 disjoint starts as primary and the 177 overlapping daily starts as diagnostics. Verify 3,064 v22 controls per policy, ten execution stresses, 91 depths, 20 intrahour schedules, changing speeds and the latest complete grant. Run twice independently. Use 11 chronological folds with 502 hours of prior data and at least one day of embargo, shared sign flips for 49 policies across ten scenarios and four metrics, and 10,000 paired within-panel bootstrap draws for block lengths one through four against Screen and Wait.

Retain the [full Survival requirements](../smart-survival/protocol.md) unchanged against Wait, Recheck and Screen. Report a separate risk diagnostic against Screen. On each of four delayed calendar and depth pairs require no decrease in spendable cash, marked value or completed rounds and no increase in inactivity, losing rounds, paid failures, paid sale failures, fee-only accounts, open positions, post-failure hours, drawdown, holding hours or total fees. Require a strict disjoint cash gain and a strict disjoint reduction in failed sales, possibly at different depths. Preserve immediate cash, losing rounds, fills, completed rounds, inactivity and drawdown on both calendars. This diagnostic alone cannot promote a candidate.

After scoring, measure both actions at matched Screen decisions using one isolated reversal at a time. Audit profitable receipts, unresolved inventory, waiting time, fees, distinct quote hours and downstream activity. Keep these retrospective labels out of the decisions. No wallet or production changes.
