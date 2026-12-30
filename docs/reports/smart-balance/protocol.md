# Smart balance sales after a missed receipt

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

[Remainder](../smart-remainder/README.md) improved first-day cash on larger initial fills but missed a later profitable exit. Test whether reserving one retry fee and forecasting the entire time left protects profitable closures. Freeze this protocol, control comparisons and 19 new digests before scoring. Use only the two pinned development panels ending by December 16 at 06:00 UTC. No holdout, live orders or post-score tuning.

## One sizing decision

Keep [Replacement](../smart-replacement/README.md) and its native staged sale as control. Consider only the first approved forced partial signature on the first purchase with settled positive delay, the ordinary sale fee, no preceding competitor on the quote and more than six hours left. Keep signing now. A miss returns sizing to the original rule. Keep ordinary exits, expiry and all funding, price and impact checks.

Compare the native split to one larger slice. Keep 5% impact and enough DAI on the depleted book for the balance's allocated stress floor and two fees, using the maximum legal initial depletion and three codec units of rounding allowance. Recheck exact first and final credits, fund the planned signatures and one failure and never add a planned leg. Fall back to the native split whenever these conditions fail. Independently requote the chosen amount in the ledger.

## Forecast and stress

Start from 502 prior hours plus the current book. Exclude the purchase receipt and preceding hour from historical follow-up. Partition backwards from that boundary into complete disjoint paths as long as the time remaining, including a signing book, with at least 24 hours of preceding history. Use every complete path equally. Rebase both reserves to the observed sale depth and keep unscaled signal prices. Weight prompt and one-hour inclusion by settled delay history only.

For each split, reprice at every later signing and inclusion using cumulative sold DAI once per book. Recompute the timed target, potential third leg, remaining budget, fees, prior paid misses, stressed floor and 5% impact. A whole sale after an initial miss uses the scheduled ordinary quote rules without projecting an optional retry wait. Require the full signed credit at inclusion. One fee per settled attempt. No fee or proceeds when inclusion reaches expiry. Count each miss once against cash and raise the next minimum until a successful receipt. Never use a later fill to erase an earlier failure.

Run a separate paired stress in which the first settled attempt after a successful partial sale always misses. Keep the normal inclusion time and fee, including if that attempt would already miss. Follow actual subsequent attempts through expiry. Only a closed lot with positive net XOR after principal and all fees is profitable. Measure spendable cash with no inventory credit. Cap gross receipts at the initial unsplit credit in a separate windfall check.

- **balanceFees** uses Next entries and the structural fee reserve alone.
- **balanceScreen** uses Screen entries. Require two or more complete paths. Under both ordinary and forced settlement require no decrease in first fills, closures or profitable closures, and no increase in held DAI, paid failure fees or failures on the balance. Require higher expected cash in ordinary execution and no decrease under stress. Require the same inequalities on capped cash after dropping the strongest favorable path with both speeds and sizes together. Require positive probability of an initial fill followed by a forced balance miss and profitable recovery, at least as high as the original split.
- **balance** uses the same checks with Next entries. Only this arm is eligible for promotion. Keep Screen as reference.

## Validation

Repeat [Remainder's schedule](../smart-remainder/protocol.md) twice, requiring 3,064 paired controls per arm. Keep 10 XOR, 336 hours, 2 XOR fee budget, 87.2% protection, pool fees and 50 bp haircut. Use 14 disjoint starts for inference and 177 overlapping starts for diagnostics. Refusals count at zero. Retain all ten stresses, 11 embargoed folds, 10,000 paired within-panel draws at each of four block lengths, shared sign flips for 100 policies, ten scenarios and four metrics, 91 depths, 20 intrahour schedules, speed changes and the latest complete start. Apply the original tests versus Screen, Wait and Recheck. Compare fills, idle approvals, failure fees, profitable closures, open positions, cash, marked value and drawdown.

At 25%, 33%, 50%, 75% and 100% depth with one-hour inclusion, separate staged lots with and without failed balance receipts. At 25% and 33%, pair the first eligible decision per approval against Replacement on the same receipt history. Check prefixes and paid attempts, independently force the first balance miss in the ledger and track recovery through expiry. Grade the forecast by order and by signing hour. Include omissions of one hour and report how many distinct decisions support any gain. Compare the previous Remainder outcomes. No calibration labels enter the sizing decision.
