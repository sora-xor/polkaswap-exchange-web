# Smart liquidity and fee study on SORA v2 XOR/DAI

Recorded December 18, 2026 before scoring. This is one fixed offline comparison with Smart v22. The development archive, previous failed experiments and capacity diagnostics are known. No parameter search, fitting, ablation selection, post-score revisions or production change. Exclude the entire forward holdout, including its metadata.

## What the policy knows

Keep v22's review, proposal, exact quote gates, fee budget, signed minima, 5% sale limit, split logic and liquidation accounting. Use only the current buy quote, 168 completed hourly observations including the signal, the lowest actually seen sale reserve product in this grant, confirmed quote-to-receipt times, fees and balances. Never expose a future inclusion pool, stress label, synthetic sale multiplier or future failure to the policy. Recheck after any visible quote change, with no second resize against a book already affected by the proposed order.

## One sizing and execution rule

- At the current entry book, plan for a halving of each reserve. Cap the stressed product K further at the lowest sale product seen so far. After a delayed receipt, allow a second halving in proportion to the worst observed lag up to one hour. This is a stress assumption. The loss of actual future liquidity is unknown.
- Apply the [liquidity ceiling](../smart-execution/README.md) with room for one failed sale. Tighten using the full DAI quote and the number of sales still funded and possible. Openings allow up to three pieces, repeats one. Never increase the original size.
- Also price a severe shock of three successive halvings of each reserve. Reserve a fraction of one extra sale fee equal to the positive fractional shortfall of this product against the minimum required product. Keep at least the observed lag fraction of that fee. Keep the v22 87.2% peak cash floor after this provision. Search only monotone bounds, round down on the original regime grid, retain the five-times-both-fees floor and recheck v22 admission.
- Veto the chosen size unless the signed minimum inventory could earn at least one XOR base unit after both pool charges, signed slippage and fixed fees at the stressed K and a price at most the trailing weekly high. Require the **same** funded leg count to pass both tests. After an observed lag, charge a retry fee and discount the price high by the elapsed fraction of v22's adverse delay estimate. The price test is a veto. Smaller lots may also lose their edge to fees. Do not binary search a nonmonotone payoff.
- After a delayed receipt and a paid failed sale, release only the discretionary premium on a subsequent whole-lot exit down to one base unit of profit after every paid fee on the position. Preserve any lower existing v22 threshold, all hard floors and the full signed quote. Charge every failure in cash. No change to staged sales or marks.

## Assessment

Repeat the [execution study](../smart-execution/protocol.md) through December 16 at 06:00 UTC, including the same 14 disjoint opportunities, 4 chronological outer dates with 862-hour training separation, 177 overlapping starts and 14 alignments. Compare all nine named scenarios, 91 retained depths and 20 timing combinations against the pinned v22 controls. Preserve refusals as cash. Report actual fills, paid failures, unsold inventory, peak drawdown, cash and marks. Repeat the paired within-panel block resampling at lengths one through four and leave-one-out checks. Overlapping windows, resamples and the four already seen outer dates cannot establish independent validation.

Require every prior criterion plus improved primary mean cash **and** marks under simultaneous one-hour delay and half depth. The other conditions are no lower direct mean cash on either primary or outer dates, no more direct cash or marked losses, losing trips or open positions, strictly lower maximum drawdown across depths, and higher mean cash and marks separately under delay and 14% depth. Record any deterioration even if the aggregate criteria pass. Stop after this candidate. No promotion from this archive.
