# Smart XOR/DAI opening bids under uncertain settlement

SORA v2 · December 19, 2026 · Development protocol

Freeze one candidate, Tempo, against [Arrival](../smart-arrival/README.md). The 50 accepted but idle daily starts, and the opening failure and fee results from prior studies, informed this question. The two development panels through December 16 at 06:00 UTC are already exposed. Do not access the holdout or its metadata. No search over parameters, reranking or score-dependent change. Retain Resilience, Patience and Smart v22 as secondary comparators. This is an offline experiment.

[Trading in CEXs and DEXs with Priority Fees and Stochastic Delays](https://arxiv.org/abs/2602.10798) motivates treating the time to execution as uncertain. The rule and its constants are experimental. No market calibration transfers from that paper.

## One decision before signing

Keep Arrival's price history, sale coverage at half depth, size grid, capital limit, 87.2% reserve, fees, 5% sale impact cap, launch checks and settlement rules. Require the Smart recovery floor even for the alternative steady opening. Apply the following test to each remaining eligible opening size in descending order. Always sign the actual guaranteed DAI minimum. A veto waits for a smaller feasible size or a fresh quote and spends no fee. Leave paid retries, subsequent purchases and exits unchanged.

Let H be one hour in milliseconds and D one day. At each quote, accept same-route buy receipts with quote ≤ inclusion ≤ report time strictly before this decision. Include paid failures. Cap observed quote-to-inclusion time at H. Keep the slowest per UTC quote hour, preferring fresher receipts on ties. Expire at age 14D measured from inclusion. Each age a has weight floor(D² / (D + a)), half at one day. This choice accounts for the existing pause on new purchases before grant expiry. An observation cutoff of one day would discard earlier grants by construction. Add weight D at H/2. Round the resulting mean delay d up to a millisecond. This is a bounded timing estimate, not a probability inferred from a known future schedule.

For XOR input q, let C be guaranteed DAI, M the combined price target and F the buy fee. Use Arrival's extrapolation from two prior same-size quotes and its upward-rounded surprise S in XOR. Compute K = min(S, floor(q max(C − M, 0) / C)). Admit when

    d S ≤ H F + (H − d) K

The left side models reversal exposure during a wait. The right side includes the value of favorable terms that could disappear while waiting. Price credit never enters balances or relaxes a signed limit. At a full hour the test reduces to Arrival's fee test. Use integer units throughout.

## What the bot could know

1. Primary replay starts with no independent receipts. Use H/2 regardless of simulated settlement. Never infer an execution delay from the book's age, future haircut, hidden fills or other sessions. Only this comparison is scored against the primary criteria.
2. In the renewal replay, carry only timing from earlier simulated buys, including paid failures, in consecutive nonoverlapping grants. Require reports one hour after inclusion. Separate each panel, phase and scenario. Reset balances and launch approvals. Compare to the same cold starts, record actual coverage and disclose that these receipts are simulated.
3. Cross a hypothetical day of completed external buys, one per hour from 26 to 3 hours before launch with one hour reporting delay, at each of 0, 15, 30, 45 and 60 minutes, plus no observations, with all three realized scenarios. Require identical first submitted terms across realized scenarios for each given history. Include mismatched speeds. No outside fees or gains go to the paper wallet. These are diagnostics only. Never select a history based on its outcome.

## Checks fixed before replay

Include 14 disjoint 336-hour allocations and 177 overlapping daily starts across all 14 alignments. Preserve refused starts as cash, with separate denominators for idle approvals. Reconcile all 3,064 Smart v22 controls. Use 10 XOR capital, the frozen 2 XOR fee budget, historical pool and network costs, 50 bp signed slippage, conservative marks and a 50 bp settlement haircut for the principal comparisons. Show cash and marked results separately, along with unsold positions and fees. Check absolute losses even if paired improvements look attractive.

For both sustained one-hour delays (full and half exit liquidity), on both calendars require strictly more fills, fewer idle approvals, fewer failed first bids, fewer total paid failures, higher mean spendable and marked XOR, strictly lower worst drawdown, and no more fee-only or unsold sessions. Keep immediate fills and cash at least as high, without more idle approvals or paid failures. No promotion on partial success.

Retain the 91 sale depths, 20 intrahour schedules, ten varying clocks, 337 slow-to-fast switches, receipt lifecycle checks and separate delayed haircut sensitivity from 0 through 50 bp at both depths. Audit actual opening submissions separately from all fills. Use 10,000 panel-preserving paired block draws at lengths one through four, single-start omissions, 11 chronological folds with 502 hours of history and at least 24 hours embargo, and the joint sign-flip diagnostic over 23 policies × ten stresses × four measures. Overlapping daily starts share prices and are not independent evidence.
