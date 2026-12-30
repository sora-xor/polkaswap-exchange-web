# Smart XOR/DAI first-bid timing

SORA v2 · December 19, 2026 · Development protocol

Freeze a single candidate, arrival, against [resilience](../smart-resilience/README.md). Keep [patience](../smart-patience/README.md) as the second reference because it had fewer idle sessions. Also compare with the earlier forecast using the immediate liquidity limit (anchorNow) and production Smart v22. Use only the two exposed development panels ending December 16 at 06:00 UTC. Exclude the holdout and its metadata. No deployment, new data, clock selection, parameter sweep or score-driven changes to this candidate.

Earlier scores, first-bid outcomes and preceding quote changes were inspected. In the previous experiment, 60 fee-only starts represented 11 distinct submission hours. Several failures followed abrupt gains in quoted DAI. Ten of the 11 potential later profitable pairs lacked room to retry after paying for the first failure. These observations motivate the test and make the scores exploratory. The distinction between submission timing and realized slippage also appears in [Trading in CEXs and DEXs with Priority Fees and Stochastic Delays](https://arxiv.org/abs/2602.10798) and [The Costs of Swapping on the Uniswap Protocol](https://arxiv.org/abs/2309.13648). Neither paper supplies a parameter or validates this rule for SORA v2.

## Decision at the first opening

Use only the fresh book, prior completed books and existing review terms. Reprice the same candidate principal q on the last two strictly earlier hourly books. Call those signed minimum DAI receipts A then B, and the fresh minimum C. Let d be the time since B as a fraction of one hour. For a quote at the hourly close d is one. For an intrahour quote, use the most recent completed close and its predecessor. Define

```text
reference = B × (1 + d × max(B − A, 0) / A)
excess    = ceil(q × max(C / reference − 1, 0))
```

Carry these expressions as exact integer ratios. The excess values the unanticipated rise in the DAI quote using the extrapolated reference. It is a heuristic for reversal exposure. If it exceeds one buy fee, try a smaller eligible principal. If every economic size fails, submit nothing and recompute at the next fresh quote. No fee, receipt, synthetic delay estimate, automatic retry or locked-in price follows from waiting. Trace one final timing decision per quote, including the largest deferred size if none passed.

For the original Smart price signal retain the two profitable, half-depth historical quote and inclusion pairs at least a day apart. If B and C differ by more than 50 bp of the smaller amount, require at least one of the last 168 completed pairs also to cover a failed sale fee. Retain the earlier upper-quartile alternative where eligible, with its separate recovery floor.

**Independent steady bid.** For a normal initial quote below the combined Smart price signal, require C ≥ B and an increase of at most 50 bp for this new route. Look at the last 168 completed hourly transitions. At half of both reserves reprice a whole sale of C with the 5% impact limit, pool charge and signed haircut. Require the next book to clear that signed minimum, then reduce the minimum by the existing regime delay estimate in basis points. This stressed amount must strictly exceed q plus one purchase fee and two sale fees. Require two such sale quote hours at least 24 hours apart. This route can replace the v22 price model's stressed recovery floor with observed sale coverage. Record the old floor and signal separately. This is a research change to the entry strategy. The signed minimum is always C. There is no permission to reduce an approved slippage or impact protection.

Keep the launch review, affordability, momentum, separate recovery vetoes, fee reserve, 87.2% cash floor, 5% maximum sale impact, actual size grid, current and projected half-depth capacity checks, single pending order, existing retry rules and all exit logic. Recheck each size. No alternative price route on paid retries, fee changes or competing prequotes. No order can observe inclusion speed, future depth, simulated haircut, or another start's result.

## Evaluation

Include cash refusals on 14 disjoint fortnight starts and 177 overlapping starts, with all 14 calendar alignments. Reconcile the 3,064 archived v22 controls. Against resilience, require strictly more fills, fewer paid failures, greater spendable and marked XOR, no more fee-only or unsold sessions, and no greater worst drawdown under both sustained one-hour delays on both calendars. Also require fewer idle approvals and fewer failed first bids under both delays and report strict drawdown changes. Preserve immediate cash and fills with no extra idle starts. No promotion on partial success.

Retain the 91 sale depths, 20 intrahour schedules, ten changing clocks, 337 slow-to-fast switches and receipt lifecycle checks. Repeat every integral settlement haircut from zero to 50 basis points at each delayed depth with the same signed minimum. Compare actual first-submission transitions separately from later purchases. Report the frequency and results of the new entry route. Inspect missed and avoided first submissions after scoring without reusing their outcomes as inputs.

Use 10,000 paired block draws by panel at lengths one through four, single-start omissions and 11 chronological folds with a 502-hour lookback and at least 24 hours of embargo. Include this trial in the joint sign-flip diagnostic for 22 recorded policies × ten stresses × four measures. The new timing and participation checks are descriptive. Do not count overlapping starts as independent experiments.
