# Smart opening inventory under delayed exits

SORA v2 · XOR/DAI · December 18, 2026

One fixed offline development comparison with [v22 and the previous experiment](../smart-speed/README.md). The earlier March loss is already known. No date, grant identity, observed test outcome, hidden delay, sale depth or future quote is an input to the decision. Freeze source and this protocol before the historical run. No tuning afterward. Leave the holdout and its metadata untouched. No live changes.

## Opening rule

Retain v22 as a ceiling on the first purchase. Use the existing opening grid, 87.2% peak cash floor after buying, available budget for a buy and four sales, minimum principal of five times both network fees combined and all checks on the actual quote. Search downward if the largest size cannot support a whole exit under the following stress. Reject the quote if even the smallest economic size fails. The next eligible quote gets a new decision. A fee or competing order change can veto a proposal. No in-flight resize. Retain exactly the previous delayed repeat sizing and immediate submission of every eligible sale, including staged sales.

With XOR and DAI reserves x and t, let K = floor(x/2) × floor(t/2). Use the previously defined delay estimate D and two-hour downside tail T as fractions. Use no simulated latency information. For principal q let c be input after the buy pool fee, rounded down. Set H = floor(c t / ((x + c)(1 − D))). This bounds inventory if the pool price in XOR per DAI falls by D at constant product while the buy is pending. The reserve formula has denominator x(1 − D) + c sqrt(1 − D), at least (x + c)(1 − D). The bound assumes that scenario only.

Require a price interval in which one sale can clear the entire lot after a missed exit. Define G as the least gross XOR covering principal, the buy fee, two sale fees and one base unit after the sale pool charge and signed haircut. With 5% maximum impact, the smallest possible DAI reserve at the first sale is 19 H. Following a reversal with retained price r = 1 − max(T,D), it becomes 19 H / sqrt(r). At half liquidity, the most favorable gross receipt for that retry is K / [H (361/r + 19/sqrt(r))]. Require at least G. This is a necessary capacity test under the assumed path. A real quote may never get there. Neither signatures nor fills receive credit from it.

Check the inequality exactly by testing the sign before squaring. Both H and G are nondecreasing in q. Binary search only the downward-closed conditions and check economic minimum and nonzero signed inventory on the winner. Use integer base units and the existing fee precision. Use no new fitted parameters.

## Evaluation

Keep [all eight checks](../smart-opportunity/protocol.md) and [the previous sampling plan](../smart-speed/protocol.md), including 3,064 unchanged control rows. Use only the two development panels ending by December 16 at 06:00 UTC. Keep four refusals at zero in the 14 disjoint starts. Include the four purged chronological tests, 177 overlapping starts, all 14 alignments, ten scenarios, 91 depth settings, 20 timing combinations, ten switching clocks and every one of the 337 slow-to-fast schedules. Pair on the same launches and verify each recomputed v22 switch baseline against the previous archive. Keep within-panel paired moving-block resampling with seed 20261218 and 10,000 draws per length from one to four.

Require zero discretionary deferrals of eligible sales. Count actual immediate receipts and disclose any shrinkage in opportunities, fills and participation. Compare first submissions, realized spendable and marked XOR, failures and worst drawdown against both v22 and the previous candidate. Report how much any apparent improvement depends on changed participation or a single grant, including the effect of removing the previously identified March start. Reverse sale decisions only in the separate post-score audit. No selection of best schedules or promotion on reused data.
