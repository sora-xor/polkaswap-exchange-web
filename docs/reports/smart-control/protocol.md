# When should Smart enter, hold, sell or stay out?

SORA v2 · XOR/DAI · Development protocol · 22 December 2026 UTC

Treat one wallet's 14-day session as a sequential decision with a fixed charge per order. Solve the parts that can be solved, estimate the inputs, and state when entering beats staying out. Use the two pinned development panels ending 16 December 2026 at 06:00 UTC, the archived development ledgers and the sealed summaries of the earlier studies. Keep the holdout untouched. No orders, wallets, network requests or changes to the app.

Written before any number below was computed. **Already known** from sealed reports: the mean result of signed and of arbitrary lots under each delay, the 137 offers and their later price moves, the variance ratios and implied half-lives, the hindsight bounds, the reference totals and the rejection of the expiry-sale rule in `smart-wallet-earnings`. Known results are inputs here, not discoveries.

## Decision problem

**State.** Hours left, spendable XOR, DAI held, network budget left, failed orders so far, whether the group's buy or sale slot is taken, and the recorded book up to the quote hour.

**Actions.** Flat: wait, sign a purchase now, wait one hour for a confirmation, change the size, stay out for the session. Holding: wait, sell all, sell half, retry a failed sale now or later, accept a lower price, keep the DAI to the end.

**Transitions.** An order fills at the quoted book, fails and pays the charge, or expires without a charge. An unsold lot reaches the end of the session.

**Three utilities, never added together.**

- _Spendable_: the change in XOR. Unsold DAI counts zero.
- _Marked_: spendable plus unsold DAI at a whole sale on the last book after pool fee, impact, haircut and one charge, never below zero. The gap to spot value is the conversion cost and is reported.
- _Dual win_: one if everything is sold and both launch benchmarks are beaten, otherwise zero.

## Exit and entry programs

Solve by backward induction over whole hours. The log price of XOR in DAI moves on a grid. Books stay on one constant product curve. Token values are integers in base units. Probabilities are integer weights.

**Price models.** An hour changes the price with the observed update frequency. Changes are normal with the variance that reproduces the observed root mean square 24-hour move. All models therefore share the same day-scale risk and differ only in direction:

- **Walk.** No drift in the XOR value of DAI, so waiting has no expected gain.
- **Reversion** to the mean of the preceding 168 hourly closes, with three half-lives taken from the sealed fill-price study: _fitted_ (its walk-forward estimate for each start), 15.6 hours (its pooled one-hour slope) and 163 hours (its pooled 24-hour slope). The first number is causal. The other two are structural sensitivities from the full panels. All are reported and none is selected.

Update frequency and 24-hour move come from hours before each start.

**Failures.** _Exposure_ is the chance that the book moves to the next hourly value before inclusion: 0 (floor), 414/3,600 (limit) and 1 (ceiling), as in the hazard study. A separate price-independent loss chance is available in the calculator and is zero in the evaluation.

**Shipped exit in the model.** The engine's own `minimumExitOutput` for a first lot, with its price signals off, plus every fee lost to failed sales. The recorded-path evaluation uses the complete rule with its signals (`policyHurdle` in the hazard study).

## Declared computations

Base execution: half sale depth, 50 basis point haircut, replenishing book, lots alone. Lots: the 77 distinct signed purchases of the hazard study (primary), and every sixth hour of the ten approved starts with the middle order size (secondary). Totals already published for every hour are quoted, not recomputed, except where a second accounting is needed.

1. **Inequality.** Chance p of ending with a profit, mean gain g, mean loss L and the net value p·g − (1 − p)·L in both accountings, under the three exposures, for signed lots and for every hour. Reproduce the sealed spendable means exactly first.
2. **Exit.** Highest acceptable price by hours left and failures under each model, and the expected loss of the shipped rule against it in the same model. Then replace only the exit on recorded paths: shipped, each model's optimum for each accounting, first covering offer, and shipped plus a forced sale at the last useful quote. **Primary comparison:** the fitted optimum for spendable XOR against the shipped exit at the 414-second exposure, on signed lots, mean of starts.
3. **Band.** Lowest price above the 168-hour mean at which a purchase beats waiting, by hours left, pool size and model, with repeat trades allowed. Then the share of approved hours, distinct episodes and starts that reached it.
4. **Calibration of the band.** Value promised by the model against the recorded result of lots bought at those hours and sold by the same model's exit. **This can only refute a model.** A positive result would be a hypothesis for new data, because price position is an entry-timing family that has been tried 21 times on these panels.
5. **Forced sale.** For the unfinished sessions of the archived reference: spendable XOR gained and marked XOR lost if the DAI is sold at the last useful quote, within the 5% impact limit.
6. **One user.** The archived reference against staying out, over the 1,800 approved sessions of each book: mean, median, mean of the worst 5%, and the chance of ending behind in XOR, in DAI and in both. Staying out means holding 10 XOR.
7. **Waiting and occupation.** Mean result per approval from lots opened after a given hour, which is what a flat wallet still expects from the reference. Loss to the next wallet in line from the sealed queue table.
8. **Sensitivity.** Change one input at a time (fee, depth, lot, failure exposure, reversion) and recompute the model value of a session. On recorded lots, fixed-ledger changes of the fee only.

**Evidence rules.** A calendar start is the unit. Report the mean of start means with a delete-one-start jackknife interval, the pooled mean, and the range after deleting any start and any two adjacent starts. Every model parameter at a start uses earlier hours, except the two labelled half-lives. The last hourly close loaded is asserted to be the cutoff.

These add arms to the multiple-testing ledger: four band rules and eleven exits, scored on isolated lots only.

## Robust choice

Two readings are not identified by the panels: the failure exposure, and whether entry selection has skill on new data. Let r be the share of the selected lots' advantage that survives, so that a signed lot is worth r·(signed value) + (1 − r)·(value of an arbitrary hour). Report

- the pessimistic reading (worst exposure, r = 0), the optimistic one (floor, r = 1) and the choice each implies;
- the action with the smallest maximum regret over exposure and r in {0, 1};
- the r at which entering equals staying out, for each exposure and accounting.

## Admissibility of a rule

At most one rule may be frozen and replayed. It needs all of the following, checked before any replay:

1. **Mechanism.** It follows from the programs above with no parameter chosen on panel results.
2. **New.** Its decision variable and information are not a family already in `registry.md`. Entry timing, exit timing, retry, sizing and the sale at a loss before expiry are there.
3. **Implementable** through the hooks of `engine-guide.md`.
4. **Robust.** On recorded lots it is no worse than what it replaces in both accountings at every exposure, in the mean of starts and after deleting any one start. For additional entries, what they replace is staying out.
5. **Not excluded by arithmetic.** Its mechanism can add fills and reduce idle approvals, which the gates require strictly in every schedule. The failure gate is unattainable in 34 of 48 schedules for every rule and is not counted here.

If any item fails, run no replay and explain which item fails and what change in the inputs would make it pass.

## Checks

Compare the programs with closed forms, with brute-force enumeration on small synthetic problems and with the limits of zero fee, infinite depth, certain fill and zero horizon. The path walker must reproduce the hazard enumerator exactly under the shipped rule and under the first covering offer. Two complete runs with different partitions must be identical. Changes after this point are dated amendments below.

## Amendments

### Amendment 1, 22 December 2026, 13:44 UTC

Written after the order-lifetime study finished and before any panel or ledger number of this study was computed. No earlier paragraph is changed. SHA-256 of the version it extends: `f546d9f72776f1724917f576ff8f8070915e813eed4905973677fba900838d84`.

**The reference's value is an interval.** The archived reference counts orders that take longer than their signature is valid. The lifetime study replayed it with orders that expire after 414 and 126 seconds. With delays of 12 to 90 seconds the correction is zero. Computation 6 therefore scores three ledgers for one user: the archived reference and both lifetime arms. None is a new baseline, and none is selected. The value of entering is quoted as the range over them.

**An order that never lands can end trading.** In today's app such an order stays `submitted` and blocks every later order of the account. Replayed wallets carry on. Two readings are added on the 414-second ledger, by removing receipts of the same wallet and leaving all others unchanged:

- _Blocked_: nothing after the wallet's first expired order. An expired purchase costs nothing. An expired sale leaves the lot unsold.
- _Stopped_: nothing after the wallet's first order that takes more than 90 seconds, which is when the app ends the session. If that order still fills in time, its receipt counts. This assumes that the user never restarts the bot.

These are readings of execution, not rules. Removing receipts cannot show how freed liquidity would have changed other wallets.

**The model gets the same two inputs.** A signed order expires for free with chance q. Afterwards the wallet either continues or is blocked until the end. Computation 8 adds q = 0.2, the share of the replay's assumed delays above 414 seconds, with both consequences. The base case keeps q = 0.

**Robust choice for a session.** In addition to the lot table, compare the reference with staying out over the five ledger readings (archived, 414 seconds, 126 seconds, blocked, stopped), crossed with r in {0, 1}. For r = 0, replace each filled purchase by the value of an arbitrary hour at the 414-second exposure.

The primary comparison, the arms, the evidence rules and the admissibility test do not change. In particular, a lifetime arm is not a comparator for them.

### Amendment 2, 22 December 2026, 14:19 UTC

Written after a first complete pass of the declared computations was seen, the primary comparison included. **The items below are therefore exploratory.** They add detail to actions and criteria that were already declared. They do not change the primary comparison, the arms, the evidence rules, the robust choice or the admissibility test. SHA-256 of the version extended: `c754d6ba1970f20b5cfbb88485fd460f0338efaa965026fe35ed90bcdea1cce9`.

1. **Band lots at the other exposures.** Admissibility item 4 asks for every exposure, but computation 4 did not name one. The first pass used the 414-second exposure only. The same purchases and sale rules, still solved at 414 seconds, are also scored at 0 and 1.
2. **Waiting an hour to confirm.** For each signed purchase: if the next hourly quote pays at least the first signed minimum for the same order, buy there, otherwise stay out. Shipped exit, both accountings, three exposures. This is an input to the calculator, not a new rule. The registry already holds the `confirm`, `wait` and `recheck` rules.
3. **Break-even charge in marked XOR**, with the final conversion counted as one more charge.
4. **Persistence that each exit needs**: the share r at which its signed lots and its every-sixth-hour lots give zero.
5. **Value of the fee budget** inside the models: the typical lot with 1, 2, 3, 5 and 19 sale charges left.
6. **Next wallet in line**: differences between neighbouring positions of the sealed queue table.
7. **Odds of bought lots**, without missed purchases, as the calculator needs them.
8. **Correction.** The outermost grid points absorb the tail of the price distribution, so they can show a purchase that the model does not support. The first pass listed one for the walk at 8.8 times the mean price. Entry prices within the last ten steps of the grid are now ignored. No recorded hour lies there.

The band is scored in both accountings. That makes eight band rules in the multiple-testing ledger, not the four announced above.

### Amendment 3, 22 December 2026, 14:45 UTC

Corrects item 8 of amendment 2. Ten grid steps are a small margin on the walk's wide grid but reach down to real entry prices on the coarse reversion grids. The rule removed the displayed entry prices it was meant to protect, and its last sentence was wrong for those grids. **The outermost ten steps are now ignored for the walk only.** With reversion the price is pulled away from the edge, so nothing is ignored. Only displayed entry prices are affected. Reached hours, lots and scores never used this margin. The mistake was found by comparing the second pass with the first. SHA-256 of the version extended: `6d504bc87c8b426760cc33a4d97fcb8f89c94b7d417e28c8a305ba55653ad71a`.

### Amendment 4, 22 December 2026, 14:51 UTC

Written after the program's [independent verification](../smart-viability/verification.md) and after the first pass and most of the second were seen. **The added computations are exploratory.** The primary comparison, the evidence rules, the declared robust choice and the admissibility test do not change. SHA-256 of the version extended: `345cb9b4ad2bf2d6135c445b8a9b31573616a66df1df5132979663075125ed39`.

1. **Inclusion after one minute.** The 414-second exposure puts every order at the last allowed second. Usual inclusion takes one or two blocks. The hazard study's one-minute exposure is added wherever an exposure is scored. Its values for signed lots must equal the verifier's.
2. **What today's app can reach.** It ends the session 90 seconds after sending if finality has not arrived, even when the order fills later. So every row in which a wallet carries on after a slower order describes an app with a proposed change: the 414-second and 414-second-ledger rows, the 126-second ledger, _blocked_, and the ceiling. Of the ledger readings, only _stopped_ describes today's app, and it depends on the assumed mix of delays.
3. **Fast orders.** The archived reference also has two cases per book in which every order takes 12 to 90 seconds. They are scored for one user in the same way. Today's app then lies between _stopped_ (assumed mix) and _fast_. Both are assumptions about delay. The robust choice is repeated over these two readings.
4. **Weights.** Means of starts stay primary, as declared. Pooled means are always shown beside them.
5. **Multiple testing.** The program now counts 140 arms. This study adds 19 comparisons on isolated lots: eight bands, ten exits and the confirmation. None is a session result.

No earlier number used the figures that the verification corrects. The falls needed to break even are computed here from whole books with the lot's own impact. The hazard forecaster and the four routes of the break-even study are not used.
