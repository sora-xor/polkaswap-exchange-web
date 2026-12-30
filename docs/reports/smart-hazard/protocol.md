# What happens to a Smart trade after a transaction fails?

SORA v2 · XOR/DAI · Development protocol · 22 December 2026 UTC

Model the whole life of one lot, from signing the purchase to a sale or expiry, including repeated paid failures. Use the two pinned development panels ending 16 December 2026 at 06:00 UTC and the archived development replays. Keep the holdout untouched. No orders, wallets, network requests or changes to the app.

This text was written before any outcome below was computed. Figures already published in earlier reports were known: rare paid failures in the mixed schedules, two failed sales on each added one-hour purchase of the [affordable-fee study](../smart-affordable/README.md), and failures dominated by competing fills when the [queue](../smart-queue/README.md) is off. No model form, bin or threshold here was chosen from them.

## States

`flat → buy pending → {buy missed, holding(0)}` and, for k = 0, 1, 2, …, `holding(k) → sale pending(k) → {closed(k), holding(k + 1)}`. Expiry competes with every transition. Absorbing states are buy missed, closed after k paid failed sales, and unsold at expiry. An exhausted network budget and a sale still pending at expiry are subsets of unsold and are counted separately.

A lot is **isolated** when no other wallet trades. Its fate is then a deterministic function of the recorded reserves, the order size, the delay and the rule that decides when to sign. Enumerate it instead of assuming a distribution. Dependence between failures comes from the path itself.

## Rules enumerated

- **Policy rule (primary).** The running engine's first-lot sale rule: the timed minimum of `minimumExitOutput` with the engine's own causal signals, plus every fee already lost to failed sales. An offer below that target can sign early only when two consecutive hourly offers after the latest receipt differ by no more than the 50 basis point band and both cover the reserve for a further failure. Whole lots only. Omit the engine's optional one-time wait after a miss, partial sales and later lots, and report how far this departs from archived receipts.
- **First profitable offer.** The rule in every earlier forecast: sign the first whole sale whose minimum exceeds the purchase and all charges, and require two fresh nondecreasing qualifying offers after a miss.

Both use a 5% maximum sale impact, a 50 basis point signed haircut, a 2 XOR network budget and a fresh confirmation after a miss.

## Delay

No measured distribution of user delay exists. A profile is an assumption about signing through inclusion.

- **Recorded grid.** The book changes only on the hour, as in the archived simulator. A quote is at most 15 minutes after the hour, so an order settles on a later book only when its delay is one hour.
- **Update within the hour.** The recorded change happens at an unknown time, uniform within the hour and independent of the order. An order with delay d meets the next hourly book with probability d / 1 hour. No price is interpolated. Check this against the pinned quarter-hour tape of the last start only.

Profiles: 60 seconds, 10 minutes, a mixture with the mean of the archived mixed clock (0.099375 of an hour, of which 0.025 is a full hour late) and one hour. One hour is the decision stress.

## Population

Every whole hour with at least five hours left in each of the ten approved disjoint starts. The order is the midpoint of the admissible fresh order band (`openingBand`), and the band ends are a sensitivity check. The base case is half sale depth, a 50 basis point settlement haircut and replenishing books. Report the full cross of rule, delay, depth (full, half), settlement haircut (25, 50) and liquidity book (replenishing, persistent own impact). Separately enumerate the distinct eligible offers recorded in the archived reference and affordable-fee replays, signed or not.

Every number carries its distinct starts and distinct date-hours. Hours overlap heavily. A calendar start is the unit of evidence. Intervals are delete-one-start jackknife intervals, with leave-one-start-out and adjacent-pair ranges.

## Estimands

1. Probability of a buy miss, of closing after k = 0, 1, 2, 3+ failed sales, and of ending unsold.
2. Hours from fill to the first signable sale and to close. Cumulative incidence of closing by k with expiry as censoring at the lot's own horizon (Aalen–Johansen), and Kaplan–Meier for the first offer.
3. Miss probability at attempt k + 1 given k misses, against the first attempt and the pooled rate, over lots and again counting each distinct sale hour once. Relative change from the failed minimum to the next signable offer and the hours between them. Split by delay, by trailing 24-hour range of the offer (pooled median), by the last hourly change of the offer (at most 0, up to 0.5%, up to 5%, above 5%) and by hours since the last reserve change (0, 1–5, 6–23, 24 or more).
4. Net spendable XOR by outcome (mean and quantiles), dual wins, and dual wins after one more charge. Marked inventory is separate: the terminal executable sale less its charge.
5. Break-even after k failures: proceeds R, purchase q, charge f, with R − q − (2 + k)·f > H and H = 10·max(0, P₀/P_T − 1).
6. Mean gain g when closed, mean loss L otherwise, the required closure probability (L + w)/(g + L) for w = 0 and w = f, and the observed closure probability, also conditional on k failures so far.
7. In archived full-policy ledgers: failures by cause (one-hour delay, competing fill), outcomes by lot, the same conditional miss rates, and the effect of 5 against 10 wallets with the queue on and off.

## Structures for dependence

Compare a common miss probability, a probability that depends on whether the lot has already failed (Markov in k), and a beta-distributed shared frailty per lot. Fit each on nine starts and score the misses of the tenth by log likelihood per start.

## Forecaster

`hazardForecast` receives reserves observed strictly before the decision, the bid, the remaining hours and network budget, sale depth and an assumed delay. It returns probabilities for buy miss, closed after 0, 1 and 2+ failed sales, and unsold, the expected spendable change in integer base units and a pessimistic bound. Training lots buy the same XOR amount at each past hour at that hour's own price, with the same remaining horizon. This removes the earlier assumption that prices return to old absolute levels. A training lot counts only when its entire horizon ended before the decision. Prior panels may be used once they have ended.

Three forms, all reported, none selected by score:

- **State (primary).** Outcome frequencies among matured lots in the same cell of two causal features at purchase: whether the DAI bought is below its trailing 168-hour median, and whether the trailing 168-hour range of that quote exceeds its median over the training lots. Shrink to the pooled frequencies with the weight of 48 lots.
- **Markov.** Pooled hazards for the buy miss, first offer, first miss, later offers and later misses, combined over the remaining horizon.
- **Frailty.** The same offer hazards with a beta-geometric miss law.

Probabilities get a Jeffreys count of one half per class. The expected change weights the mean integer result of each class. The pessimistic bound removes the best consecutive 24 training hours and charges one further fee on every filled lot, and never exceeds the expected change.

Baselines: the pooled historical frequency, the Markov model with one common miss probability (independence), and equal probabilities.

## Scoring

Walk forward over every population hour and, separately, the recorded offers. Multiclass Brier and logarithmic scores, averaged within each start and then equally over starts. Fractional outcomes of a delay mixture are scored by expectation. The forecaster beats a baseline only when both scores improve on average, after deleting any one start and after deleting any adjacent pair, in the one-hour base case over every hour. Report calibration in ten fixed probability bins, all delay profiles, depths and books, and group size on archived lots. Report a negative result as such.

For fee ceilings, compare the archived absolute-level forecast and the ceiling implied by matured own-price lots with the realized ceiling of each archived lot, and with isolated one-hour outcomes for unsigned offers.

## Checks

The enumerator must reproduce the existing isolated estimators (`passage`, `isolatedCycle`) exactly under their rule, and every archived hourly-book receipt from its signed terms. Estimators must match hand calculations on synthetic paths. Amounts are integers in base units; floating point is used only for probabilities and scores. Reruns must be byte identical under the access guard. Changes after this point are dated amendments below.

## Amendments

- 2026-12-22 11:40 UTC, before any outcome was computed. Arithmetic correction: the archived mixed clock has a mean of 357.6 seconds, 0.099333 of an hour (70% at 48, 20% at 495 and 10% at 2,250 seconds), not 0.099375. The full-hour share stays at 0.025.
- 2026-12-22 12:35 UTC, before any outcome was scored. The code was checked against archived receipts first, and that comparison showed how to state three details. Quotes sit 7.5 minutes after each hour, the middle of the archived window. A training lot uses the decision's remaining horizon rounded down to a whole day (12 or 5 hours below one day), because the engine's rule depends on the hours left. Archived first lots that depart from the enumerated policy rule are classified by cause: a sale refused by the shared queue at the enumerated hour, a shift of one hour from the rotating quote time, or other.
- Same time. One descriptive addition: the mean realized change of hours whose expected change, or pessimistic bound, is positive. It selects nothing.
- 2026-12-22 11:47 UTC, before any outcome was scored. Timestamp correction: the two entries above marked 12:35 UTC were saved at 11:40 UTC. Two definitions left open by the text are fixed here. A first lot whose sale hour follows a peer's fill on the same book is a fourth cause of departure, called crowded. The ceiling implied by own-price lots applies the archived `feeLimit` rule to the matured one-hour lots, moves each lot's final reserves to the current price by their relative change, and takes the lower of full and half sale depth.
- 2026-12-22 11:49 UTC, before any outcome was scored. **Second analysis: shipped order life.** The coordinator reported, and the source confirms, that the shipped app cannot produce a paid failure after an hour. `src/features/bot-trading/live.ts` signs with `era: 64` (384 seconds from the finalized block), refuses a longer era, refuses preparation older than about 30 seconds, and requotes after signing. The longest path from quote to inclusion is 30 + 384 = 414 seconds. The analysis above keeps the archived simulator's semantics, stays primary and is unchanged, because the existing gates use that matrix. The following is reported beside it under its own label:
  - An order that would be included more than 414 seconds after its quote expires. It pays nothing and fills nothing. The lot stays as it was, no failure is counted and the policy may act at its next hourly quote. Only a move within 414 seconds can cause a paid failure. An expired purchase ends the lot at zero change, since the next hour is already its own member of the population.
  - Archived delay profiles map as follows. One minute stays on time. Ten minutes and one hour always expire, so no lot ever opens. The mixed clock keeps 80% of its orders on time with a mean delay of 72 seconds, and 20% expire independently. The archived clock shares its slow periods for six hours, which this ignores. Two further cells: `limit`, where every order is included at exactly 414 seconds, and `half`, the mixed clock with half of all orders expiring.
  - The recorded tapes cannot resolve a move inside 414 seconds. Do not state one failure probability. Report a floor of zero (each recorded change falls outside the window), the central assumption of the first analysis (a uniform time of change, so probability d / 1 hour), and a ceiling (`ceiling`) where every recorded hourly change falls inside the window and the receipt is prompt. Use the quarter-hour tape of the last start for a tighter ceiling on that start. All three assume no move that reverses between two recorded books. Such moves are unobserved and unbounded here.
  - Report the joint table and the dependence between failures under both semantics. For each clock, split the change in mean result into charges for failed orders and everything else, next to holding time and the share unsold.
  - Score the forecaster also with `limit` and `ceiling` as its delay. This is secondary and cannot satisfy the test above.
  - Optimistic parts of this semantics: the current app marks a session for attention and stops after an order that never lands or a requote below the signed limit, so it would not act again by itself.
- 2026-12-22 12:11 UTC, **after** the first run of the base tables, the ledger, the declared forecast test and the recorded offers. One omission is repaired: the second analysis covers the recorded offers too, but the first code enumerated them only with one-hour orders. They are now also enumerated with the archived mixed clock and with `floor`, `mixed`, `limit` and `ceiling`. No rule, bin, threshold or population changed, and nothing is selected from this table.
- 2026-12-22 12:26 UTC, **after** seeing the first `limit` and `ceiling` forecast scores. Code error: the secondary forecast cells built their matched assumptions but did not pass them to the forecaster, which kept its one-hour default. That contradicts the entry above, which asks for `limit` and `ceiling` as its delay. The eight finished cells are withdrawn and all secondary cells run again with the matched delay and depth. The declared one-hour test already matched and is unchanged. No form, bin, prior or threshold changed.
