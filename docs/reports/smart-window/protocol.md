# Smart entry opportunities after a day without a bid

SORA v2 · XOR/DAI · December 19, 2026 · Development only

Freeze Window, WindowEntry and WindowExit before replay. Keep the holdout and its metadata untouched. Use only the two pinned development panels ending by December 16, 2026 at 06:00 UTC. No selection by eventual inactivity, future performance, calendar date, hidden depth, realized delay or future book. No refitting after scoring.

## Eligibility

Start from [Screen](../smart-unwind/README.md). Preserve every current admission and the original first-bid checks on quote floor, size, balance, impact, expiry, normal fees and available budget. Only reconsider the existing ordinary unsigned proposal when no receipt or paid attempt has occurred, at least one day of the grant has elapsed and more than one day remains. Apply this to passes, watches and vetoes, including sessions Screen could later activate. Reprice through the original checks before signing. Keep all real exit terms, protective sales, retries, fee limits and approval rules. No voluntary sale delays.

## Two costs of entering

Estimate access using [Bid](../smart-bid/README.md) matches for the latest two moves and preceding daily trend, one origin per 24 hours or farther apart, completed strictly before this close. Transfer the next reserve ratios to the current bid. Charge one extra miss to the delayed sample. Use the settled-history delay estimate divided by one hour as delayed weight and the remainder as immediate access. A missed purchase costs its fee. Require some matches and greater than 50% estimated access.

Value the exact guaranteed DAI at full and half historical sale depth. Use the 502 earlier hourly reserve books, the pool fees and a 50 bp signed haircut. Test complete remaining horizons rounded down to hours, with the newest ending before this close and successive ends spaced a day apart. These paths overlap. Charge the principal and opening fee, allow at least two hours before signing a sale, require 5% or lower impact and a strict profit after all included attempts. Model one hour to settlement even when access is fast. If the receipt misses its own signed floor, charge a fee, increase the next hurdle and retry strictly after receipt. Stop on success, fee exhaustion or expiry. No cash credit for unsold DAI.

For every historical path compare the first profitable sale with requiring one more sale fee of margin throughout. Reserve the positive difference when the higher hurdle would have yielded more final spendable XOR, including saved failures. Give no bonus for avoiding a worse alternative. This is an opportunity cost estimate at entry. It never debits a real fee or changes a real sale. Compute all money in integer base units and compare before rounding.

- WindowEntry adds the bid only when expected net cash is positive at both depths, including the probability and cost of a missed bid.
- WindowExit also deducts the expected early exit cost at each depth.
- Window additionally removes the strongest uninterrupted run of profitable sale quotes at each depth. Remove only positive adjusted contributions grouped by the actual modeled signing hour's episode. Leave all losses in place. Both resulting estimates must still be positive.

## Evaluation

Keep 10 XOR for each 336-hour approval, a 2 XOR fee allowance and 87.2% protected capital. Retain refusals as zero. The 14 disjoint starts are primary. The 177 daily starts overlap. Verify 3,064 v22 controls per arm, ten execution stresses, 91 depths, 20 intrahour schedules, changing speeds and the latest complete grant. Run twice independently. Use 11 chronological folds with 502 hours of history and at least a day of embargo. Use shared sign flips for 52 policies across ten scenarios and four metrics and 10,000 within-panel paired bootstrap draws at block lengths one to four against Screen and Wait.

Retain the [Passage full requirements and diagnostic risk gate](../smart-passage/protocol.md) unchanged. Add a separate activity diagnostic against Screen. Require no worse spendable XOR, marked value, completions, losing rounds, idle, paid failures, paid first failures, fee-only, open or worst drawdown on each delayed calendar and depth. Require more completed rounds, higher spendable XOR and fewer idle approvals together on at least one disjoint delayed row. Keep the immediate protections from the risk diagnostic. No diagnostic alone can promote a rule.

After scoring, separate genuine activations from displaced first bids, inspect repeated hours and reconcile outcomes to paid purchases, failures, fees and unsold inventory. Grade entry and early sale estimates on previously unsigned opportunities in the original Screen histories. Use those retrospective labels only for evaluation. No production or wallet changes.
