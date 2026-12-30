# Smart Fee Cover for delayed sale retries

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

[Last Chance](../smart-lastchance/README.md) asked whether the current retry could be the last profitable sale. Now test whether the same purchase would still close profitably if the next sale failed and incurred a fee. Freeze 22 new hashes before scoring. Use only the two pinned development panels ending by December 16 at 06:00 UTC. Keep the holdout untouched. No live trades or post-score fitting.

## One decision per purchase

Keep the Last Chance eligibility checks. Consider the first approved, profitable, on-the-hour full retry after a paid sale failure on the current inventory. It must be an ordinary unprotected whole sale or the final balance of a position that cannot split further. Require positive estimated lag from settled receipts, the ordinary fee, funds for two attempts, more than six hours left, no earlier wait and positive round-trip XOR at the current signed credit after costs. Keep buys, sizes, partial sales, expiry and protections. A wait skips the current signature for free and resumes normal checks from the next hour.

Use Last Chance historical matching on the preceding 502 hours with complete lifetime follow-up ending before purchase. Space origins by at least a day. Long continuations can overlap. Transport reserves to the observed depth, preserve unscaled trend signals and apply prior depletion once. Pair both choices on each origin with prompt and one-hour settlement weighted by the observed lag, keeping each speed fixed within a path.

## Test each choice at its own first sale

1. Sign now or skip once and submit the first subsequent eligible sale. Follow each choice through expiry with ordinary settlement.
2. Make the first settled sale of that choice fail once, including a natural miss just once. Charge its fee and block resubmission through its receipt hour. Keep the inventory. Rebuild targets, timing, trend, impact, prior fees and remaining budget on each new book. Charge each additional settled attempt. An order pending at expiry earns and costs nothing. Record profitable recovery, closure, failed fees, cash and elapsed time capped at expiry. Survival requires positive profit after all costs on the same purchase both ordinarily and under the forced miss. Measure it jointly and conditional on ordinary profit. No sale or an unclosed position cannot earn a profit.
3. Independently scan approved full-size offers after that miss without spending another fee or consuming inventory. Ask whether any one could clear its signed credit after delay and close profitably including its own fee. This measures availability. Operational recovery can differ. Forecast only full sales. Permit native staging in the operating ledger.

## Frozen actions

- **feecoverValue** uses Next entries. Require the ordinary Last Chance value test with two or more origins, positive and nondecreasing profit probability, lower failed fees and higher cash from waiting. Also require positive and nondecreasing profitable recovery probability and no loss of stressed cash.
- **feecover** additionally requires no decline in ordinary or stressed closures, no increase in stressed failed fees, positive joint survival and no decline in survival conditional on ordinary profit. Compare unrounded integer cross products. Remove the largest positive contribution to cash gain by historical origin, grouping both speeds, separately for ordinary and stressed cash. Remaining ordinary gain must be positive and remaining stressed gain nonnegative.
- **feecoverScreen** applies the same protection with Screen entries. Only feecover is eligible for promotion. Compare with immediate Replacement, Last Chance and unchanged Screen, Wait and Recheck.

## Scoring and robustness

Repeat the [development schedule](../smart-lastchance/protocol.md) twice. Verify 3,064 paired controls per arm. Preserve 10 XOR, 336 hours, the 2 XOR fee budget, 87.2% protection, pool fees, the 50 bp haircut and the ordinary 0.100020612589707326 XOR fee. Count refusals at zero. Use 14 disjoint starts for inference and 177 overlapping starts for diagnosis. Keep ten stresses, 11 embargoed folds, 10,000 paired draws for each of four block lengths, common sign flips across 109 policies by ten scenarios and four metrics, 91 standard depths, 20 intrahour settings, changing speeds and the latest complete start. Keep the established promotion criteria. Report fills, idle approvals, failures, cash, marked value, open positions and drawdown.

At 25%, 33%, 50%, 75% and 100% depth with one-hour settlement, fork the combined policy's observed decisions for both choices and both outcomes plus the post-miss observer. Check common prefixes, fee accounting and inclusion prices. Separate natural misses from removed fills. At 25% and 33% also repeat on histories with the first settled sale after an initial partial fill forced to miss once, retaining natural failures once. This separate stress can duplicate ordinary histories. Never pool the counts. Grade by decision and distinct market hour. Report whole sales and balances separately and omit each hour in turn. Repeated starts and depths are dependent. No future label may enter a decision.
