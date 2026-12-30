# Smart sizing protocol

SORA v2 · XOR/DAI · December 19, 2026 · Offline development only

Use [Screen](../smart-unwind/README.md) as the starting policy. The previous studies found that reducing a purchase can raise the hurdle for recovering fixed fees and that voluntary partial sales added fees without additional completed rounds. Keep whole sales whenever the inherited rule would do so. Test one combined candidate, Sized, and two component comparisons, DepthCap and Reliable. Freeze the three rules before scoring. Do not retune or promote a component on these results. Keep the holdout and its metadata untouched.

## What may change

Only resize a supported ordinary first purchase or its unsigned watch. Never change capital protection, the reviewed principal ceiling, price floor, inventory cap, impact limits, fee budget, confirmation tolerance or expiry. Preserve fast observed execution, protected margin choices, competing prequotes, changed fees, replacements, repeats and sale decisions. Each policy sees only its own prior finalized purchase observations. Unknown timing carries the prior one-hour delay. No future depth, settlement clock, pending receipt or scenario name enters sizing.

Use 502 prior hourly books, excluding the current close from historical outcomes. At the original signed minimum, estimate delayed whole-sale recovery with Screen's first-passage model under native and half depth. Keep the lower sold fraction in basis points rounded down. Separately transfer every completed two-hour sequence of reserve changes onto the present purchase book. Compute the DAI received before slippage at the delayed purchase book, using the pool fee. At half the smaller DAI reserve on receipt and one hour later, compute the share of the 5% impact allowance used by that inventory. The share is 19 times the inventory divided by that reserve. Round up to basis points and keep the maximum capped at 100%.

- DepthCap retains discretionary principal in proportion to unused liquidity capacity.
- Reliable retains it in proportion to the historical sale fraction.
- Sized retains it in proportion to the product of the two fractions. This is a sizing heuristic, not an estimate of independent probabilities.

Apply the reduction only to principal above five combined purchase and sale network fees. Weight it by the receipt delay estimate divided by one hour. Round the reduction up to a base unit and the amount down to the approved grid, subject to the smallest valid step at or above both the fee floor and half the base. Never exceed the original input. Try no more than one alternative. Reprice every term through the same review, original watch and current pool.

A smaller replacement for an admitted bid must qualify on its own. At both depths, with and without a forced early sale failure, require no fewer profitable exits, no additional failures, no lower cash after omitting the best recovery spell and no lost recent recovery. Require improvement in at least one count or in trimmed cash with an actual historical recovery. Preserve the original bid on ties or failed checks.

For a declined bid, the reduced lot needs a recent recovery and at least two separate profitable sale spells at each depth, plus two historical profitable half-depth sale pairs a day apart. It may replace an unsigned watch only when both proposals are watches. It can release a rejected bid only after passing the original one-hour confirmation test at the new amount. This specific exception to the discretionary Screen veto aims to recover tradable approvals. A failed confirmation cannot sign. Distinguish activations from changes to the amount at the same hour.

## Evaluation

Use the two pinned development panels ending by December 16, 2026 at 06:00 UTC. Keep 10 XOR and 336 hours per start, 2 XOR reserved for network fees, 87.2% protected capital and a 50 bp signed haircut. Keep refused starts at zero and value unsold DAI separately from cash. Count completed round trips separately from fills. Primary evidence uses 14 disjoint starts. The 177 daily starts overlap. Check the most recent full start, sustained immediate and one-hour settlement, half sale depth, alternating execution speeds, all ten stress scenarios, 91 sale depths and 20 intrahour schedules. Verify all 3,064 paired v22 controls per mode and repeat independently.

Preserve the original scorecards against Wait, Recheck and Screen. For the sizing decision alone, correct the inherited impossible requirement for strictly fewer failed first purchases when a reference has zero. Then require zero in that group and strictly fewer when the reference is positive. All other Tempo requirements stand, including strictly fewer total delayed failures, more fills, fewer idle approvals, lower worst drawdown, higher cash and marks, inventory and immediate protections. In addition, against both Screen and Recheck require more completed rounds at both delayed depths on both calendars. Across all three main scenarios and both calendars require no increase in losing completed rounds or time exposed after paid sale failures against those two policies.

Use 11 chronological folds with 502 hours of earlier history and at least a day of embargo. Include all 40 research policies in shared sign flips across ten scenarios and four metrics against v22. Use 10,000 paired bootstrap draws within panels for blocks of one through four against Screen and Wait. Check sensitivity to shared quote and failure hours, account for failed fees and distinguish fewer outstanding debits from realized gains. No live trading or deployment.
