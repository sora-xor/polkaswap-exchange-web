# Smart partial sale remainders

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

[Replacement](../smart-replacement/README.md) found repeated misses on the balance left after a partial sale in thin pools. Test whether moving more DAI into the first approved sale raises spendable XOR after fees without increasing settlement or inventory risk. Freeze this protocol, policy, controls and 19 new input digests before scoring. Use only the two pinned development panels ending by December 16 at 06:00 UTC. No holdout, live orders or post-score tuning.

## Decision

Keep the Smart v22 ledger and Replacement rules for ordinary sales. Consider only a forced, approved initial partial sale on the first trade with observed positive settlement delay, normal sale fee, no prior competing execution on this quote and more than six hours left. Never skip an approved sale. Try one larger amount bounded by 5% impact and by the amount that must remain to cover the balance's allocated stress floor and one fee after first-sale depletion. Allow three codec units for downward rounding. Require the initial target, floor, accrued fees and available fee budget, no increase in planned leg count, and legal impact and floor coverage for the balance at the depleted quote. Requote and rerun the native safeguards on the selected amount.

Use the original partial amount to match reserve and credit moves as in Replacement. Use 502 trailing hours plus the current book. Exclude the purchase receipt and the preceding hour from all follow-up. Separate selected origins by more than 25 hours. Rebase both reserves to the visible book and keep unscaled signal closes. Compare the original and proposed amounts on the same histories. Weight immediate and one-hour inclusion using only previously settled delay. Follow signatures through hour 24, with a final receipt at hour 25, always strictly before expiry. A failed initial signature ends that forecast. The real ledger continues after any miss.

After each fill deplete subsequent books by cumulative DAI sold once. Recompute the timed cumulative target, allocated stressed floor, possible third leg, remaining fee budget, pool fees, 50 bp haircut and 5% impact test. Require the full signed credit at settlement. Charge each paid miss once and include it in the next hurdle. Record first fill, complete and profitable liquidation, unpaid DAI, failed fees, time to close or limit and spendable cash net of basis and fees. Give inventory zero cash credit. Separately cap total proceeds at the visible unsplit credit before impact screening as a windfall limit only.

- **remainderSize** uses Next entries and takes every structurally admissible increase.
- **remainderScreen** uses Screen entries. Require at least two origins, no decrease in first fills, closures or profitable closures, no increase in expected held DAI or paid failure fees and higher expected cash. Also require higher capped cash after removing the strongest positive paired contribution, dropping both speeds together.
- **remainder** combines the same forecast checks with Next entries for activity. Only this arm is eligible for promotion. Keep Screen as reference.

## Validation

Run twice using [Replacement's schedule](../smart-replacement/protocol.md), 10 XOR over 336 hours with a 2 XOR fee budget and 87.2% protection. Keep the original gates versus Screen, Wait and Recheck and 3,064 paired controls per arm. Use 14 disjoint starts for inference and 177 overlapping daily starts for diagnostics, with refusals at zero. Retain 11 embargoed chronological folds, 10,000 paired within-panel draws per block length across four lengths, shared sign flips for 97 policies, ten stresses and four metrics, 91 sale depths, 20 intrahour schedules, receipt speed changes and the latest complete start. Compare trades, idle approvals, fees, failures, open positions, cash, marked value and drawdown. Report partials and remainders under one-hour delay at 25%, 33%, 50%, 75% and 100% sale depth.

On 25% and 33% delayed depth, pair the first eligible decision per approval against unchanged Replacement. Check identical prefixes, first fills, subsequent sales, paid misses, unsold DAI, completion and after-fee cash through the first day and through expiry. Grade the original and resized forecasts by order and with each decision hour weighted equally, including sensitivity to removing one hour. Keep actual settlement labels separate from the decision. No new threshold selection.
