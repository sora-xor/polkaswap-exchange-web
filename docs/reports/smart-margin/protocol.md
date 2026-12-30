# Smart XOR/DAI opening size and fixed fees

SORA v2 · December 19, 2026 · Development protocol

Freeze one change before scoring. Use only the two existing development panels through December 16 at 06:00 UTC. Leave the holdout and its metadata untouched. The [previous exit audit](../smart-latency/README.md) identified a lost exit after a reduction in principal. Results on these reused panels, especially those July observations, are exploratory. No search over parameters, adjustment after scoring, production change, live trading or publication.

## Sizing

Retain the [Latency](../smart-latency/protocol.md) clock, including failed purchase receipts, known strictly before the decision on the same independent path. Preserve the current checks for approval, price, liquidity, fees, impact, inventory, purchase floor and time. Preserve the sale, retry and repeat rules. Only compare ordinary opening offers without a competing prequote, changed fee or recovery option.

At a binding delay reduction, independently reprice the first admissible offer above the preference on the prior uncut grid and the first admissible offer under the preference on the reduced grid. Never exceed the original cap. Use each signed minimum DAI amount. For each of the last 502 completed hourly pairs test full reserves and both reserves halved with floors. At the quote require sale impact within the existing cap. Apply integer floors separately for pool output, sale fee and signed slippage. An exit qualifies if its minimum pays back principal plus both network fees with at least one unit left and the next hour still covers that minimum under the same slippage.

Let C be principal plus the purchase and sale network fees in XOR base units, h the signed DAI minimum, and T the DAI reserve. With u and v the retained fractions after slippage and pool sale charge, compute the minimum XOR reserve as

    A = ceil((C + 1) / u)
    B = ceil(A / v)
    X = ceil(B (T + h) / h)

Keep the reduction only if it preserves each qualifying hour and never raises X at those DAI depths. An additional profitable hour cannot offset a lost one. If no reduced bid qualifies, restore the separately qualified uncut bid only when two qualifying exits at least 24 hours apart at each depth also cover an additional paid sale failure. Otherwise keep the previous decision. These are price and liquidity tests on prior books. A later sale can still be blocked by execution, timing or the sale policy.

## Evaluation

Primary comparator Latency, second comparator Arrival. Retain Tempo and all 3,064 paired Smart v22 controls. Use 10 XOR per scheduled start, 2 XOR fee budget, 87.2% reserve protection, 50 bp signed slippage and fill stress, and at most 5% sale impact. Keep refusals as cash. Separate spendable XOR from conservatively valued inventory. Require the unchanged Tempo scorecard against both comparators. For both one-hour delays, at full and half sale depth, require more fills, fewer idle approvals, fewer paid failures and failed first bids, lower worst drawdown, more cash and marked XOR and no additional fee-only or unsold starts, separately for 14 disjoint and 177 overlapping starts. Require no worse immediate cash, fills, idle and paid failures. No promotion on partial results.

Keep ten stresses, 91 sale depths, 20 intrahour cases and cold-start clock, transition and lifecycle checks. Compare each policy using its own receipts for the three constant paths and alternating immediate and delayed grants in both orders. Report the last complete development grant separately. Include all 11 forward folds with 502 hours of market lookback and at least 24 hours of embargo. Rolling receipt histories can carry earlier policy decisions. Retain 10,000 paired panel-specific block resamples at lengths one through four and joint sign flips for 25 recorded policies, ten scenarios and four outcomes. These checks cannot remove dependence, prior development reuse or unrecorded selection.
