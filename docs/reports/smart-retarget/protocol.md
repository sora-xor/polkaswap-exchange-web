# Smart sale targets and delayed executable prices

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

[Revisit](../smart-revisit/README.md) held the target constant apart from paid failures. The full ledger sometimes raised the target and passed over a profitable replacement. Test whether jointly projecting the changing sale target and executable price improves signing, fill and profitable closure estimates. These development results motivated the experiment. Freeze this protocol, inputs, implementation and comparisons before scoring. Use only the same two development panels ending by December 16 at 06:00 UTC. No holdout access, live orders, deployment or retuning after scoring.

## Forecast

Keep [Relapse](../smart-relapse/protocol.md)'s whole-lot retry eligibility and fee-versus-surplus requirement. Require a prior paid sale failure on this lot, measured delay, a profitable ordinary whole-lot quote, two fees left and more than six hours remaining. Keep all protected and partial signatures unchanged. Allow one unsigned wait per lot. Preserve the existing size, entry, capital, settlement and impact controls in the ledger.

Keep Revisit's matching and delay model. Rank candidates by changes in credited value over one hour and one day. Require 24 hours between origins, each with full follow-up ending strictly before this lot's first failed signature, inside 502 observed hours. Follow-up windows can overlap. Rebase both historical reserve changes to the visible sale pool for whole-lot output and to the unscaled close for market signals. Use the pool fee, 50 bp haircut and 5% signing impact limit. Pair prompt and one-hour execution, weighted by settled delay history. No realized inclusion schedule or future observations may enter either decision.

On each path recompute the v22 target at each future quote using remaining time, age, lot size, observed purchase fee, previous fees, settled gain, trend, dip and range signals and repeat impact cap. Apply the prior-offer check with the evolving receipt clock. Require the minimum in force at signature. A sale signs for the entire credited quote and fails if the delayed credit is lower. Charge every paid miss once, update the delay history and wait until strictly after the receipt to try again. Track profitable and losing closures separately, including the settlement allowance. Give unsold DAI zero spendable proceeds. This projection covers whole lots and treats excessive impact as unavailable. The ledger retains the original partial and protective sale logic.

## Rules

- **retargetOdds** uses Next entries and permits a Relapse wait only with a majority chance of eventual profitable closure after waiting.
- **retargetScreen** uses Screen entries and additionally requires no decrease in either profitable closure or total closure probability, fewer expected failed fees and a positive paired cash gain after removing the best positive origin. Cap each gross sale at today's signed credit in the gain comparison. Trim both speeds together. Ties on a strict test and missing evidence keep the submission.
- **retarget** combines the economic rule with Next entries. Only this combination may be promoted. Keep Screen as the reference. Next's earlier development results motivated the activity choice.

## Scoring

Repeat all arms twice on the [existing schedule](../smart-revisit/protocol.md) with 10 XOR for 336 hours, a 2 XOR fee budget and 87.2% capital protection. Preserve the criteria against Screen, Wait and Recheck. Retain 3,064 paired controls per arm, ten stresses, 91 depths, 20 intrahour schedules, speed changes and the latest complete start. Use 14 disjoint starts for primary inference, 177 overlapping starts for diagnostics, including refusals at zero. Keep 11 chronological folds with at least a day of embargo, 10,000 paired within-panel draws at each block length one to four, and shared sign flips across 91 policies, ten scenarios and four metrics. Compare activity, idle approvals, failures, outstanding DAI, fees, worst drawdown and spendable and marked XOR. Keep the one-hour five-depth comparison at 25%, 33%, 50%, 75% and 100% sale depth.

After scoring, reproduce Next and force one skip at each original eligible retry on the full and half depth one-hour schedules. Check the unchanged prefix, the current quote and outcomes against the original Revisit forks. Use the next hour's actual targets, legal whole-lot submissions and receipts only as labels. Compare projected and frozen targets, mean quoted and delayed credit, next signing and fill odds, and profitable closure through expiry. Score by order and by quote hour. Check concentration by deleting individual hours. Distinguish a profitable price, a permitted order and a profitable receipt. Treat all alternate paths as diagnostics. Never optimize on the observed examples.
