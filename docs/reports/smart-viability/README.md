# Is Smart viable on XOR/DAI? Program results

SORA v2 · XOR/DAI · Development data only, ending 16 December 2026 06:00 UTC · Written 23 December 2026 · [Ground rules](ground-rules.md) · [Gates](gates.md) · [Registry](registry.md) · [Independent verification](verification.md)

**No candidate passed the gates, and none should be promoted.** In the archived simulation on the development panels a 10 XOR Smart wallet earned about +0.036 XOR per approved 14-day session, with a median of zero. That figure cannot be told apart from zero, its sign for today's app depends on order delays nobody has measured, and no valid paper-trading test could confirm it in less than about 13 years.

**Recommendation.** Do not present Smart on XOR/DAI as a source of profit, and do not enable any change from this program for users. The three reliability defects in the app were fixed in the working tree after the program closed ([App fixes](#app-fixes-implemented-after-the-program)); they are not committed or deployed. The five local-chain tests were run on 23 December ([results](../smart-chain-tests/README.md)): the costs assumed here hold for an order without a tip, and the fixes work on a chain. The tests also found that all bots paused 60 seconds after an order that stayed open, and that was fixed the same day. Next, measure real order timing. That may show within weeks that nothing is left to test. Passing proves nothing, and measuring timing needs real orders that the owner must authorize.

The research program traded, signed and deployed nothing and changed nothing under `src/`. All its files are new. After it closed, on the owner's instruction of 23 December, plan items 1 and 2 were implemented in the app code, and two polkadot-js packages were patched so that a failed chain read is asked again. The local-chain tests then ran on private chains on one computer. Nothing was committed or deployed.

## What was done

Ten studies, each with a report and a log of its experiments. The five that scored market data against a frozen question (break-even, failures, fill price, order lifetime, decision analysis) also have a protocol and two hash manifests. An independent agent audited all of them in four passes, and the authors corrected or rebutted what it found.

| Study                                             | Question                                                    | Result                                                                                                                                                       |
| ------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Foundation](holdout-boundary.md)                 | What is protected, what are the gates, what has been tried? | Access guard and boundary; gates consolidated as written; 68 earlier and current reports, 66 of which scored at least 140 policy arms on the same two panels |
| [Comparator](comparator.md)                       | Does the reference reproduce, and what does a user get?     | Byte for byte, 64 of 64 schedules, seven partitions                                                                                                          |
| [Architecture](../smart-architecture/README.md)   | What does an order really cost, and what could change that? | Flat charge, not reducible today; shipped orders live about 414 s; six structural options costed                                                             |
| [Break-even](../smart-breakeven/README.md)        | How far must the price move, and what is the ceiling?       | A 20–21% fall is needed just to recover the XOR; hindsight ceiling 7.2 XOR over ten starts for one wallet                                                    |
| [Failures](../smart-hazard/README.md)             | What do repeated failed orders do to a lot?                 | One failed sale usually ends the profit; failures look independent; the sign per lot is not identified                                                       |
| [Fill price](../smart-fillprice/README.md)        | Can executable prices be forecast?                          | Survival of a signed purchase minimum, yes; whether a lot recovers its charges, not reliably                                                                 |
| [Order lifetime](../smart-lifetime/README.md)     | What happens when late orders expire, as in the app?        | The only full-matrix challenger. Fails the gates at both windows                                                                                             |
| [Decision analysis](../smart-control/README.md)   | What does the mathematics say to do?                        | No admissible new rule. Robust choice: stay out unless the entry advantage is shown to last                                                                  |
| [Prospective design](../smart-prospect/README.md) | What evidence could settle it?                              | Profit can be dismissed in about three years but not confirmed; order timing can be measured in weeks                                                        |
| [Verification](verification.md)                   | What is wrong with all of the above?                        | 44 findings in four passes, all closed. None creates an edge. Two conclusions were withdrawn: confirmation in 57 starts, and the advice to test larger lots  |

## The economics

- **The charge is flat.** 0.100020612589707326 XOR for every order that reaches a block, whatever its size or outcome: 0.0007 XOR times the on-chain multiplier, plus 0.0000001 XOR per byte. A failed order pays it too. Nothing available today lowers it.
- **The lot is small.** The opening checks confine it to about 1.0002–1.18 XOR of a 10 XOR wallet.
- **The pool is shallow.** At the reference's 1,157 filled purchases it held 61.6 to 118.4 XOR, median 75.1 by order and 80.9 by distinct hour.
- **So the price must fall a long way.** XOR must fall against DAI by the amount below before a lot bought now can be sold back for more XOR than it cost, charges included. After such a fall the wallet is worth less in DAI. Winning in both currencies needs more, or a price that recovers.

| Lot                            | Without price impact | 65 XOR pool (cautious) | 81 XOR pool (typical) |
| ------------------------------ | -------------------: | ---------------------: | --------------------: |
| 1.18 XOR, today's lot          |               16.36% |                 20.98% |                20.09% |
| 1.18 XOR after one failed sale |               22.01% |                 26.42% |                25.58% |
| Best size                      |                    – |     19.03% at 2.02 XOR |    17.44% at 2.26 XOR |
| 3 XOR                          |      8.30%, unusable |                 20.12% |                17.95% |
| 5 XOR                          |                    – |                 24.88% |                21.57% |

- **Larger lots help little at this depth.** The trade's own impact cancels most of the saving on the charge. The best size needs two to three points less than today's lot, and its figures assume the pool refills between trades.
- **The ceiling is low.** One wallet with perfect hindsight and shipped costs gains 7.244 XOR in total over the ten approved starts, and wins in both currencies in 8 of 10. The reference captures about 5% of that. The best trade of each start, in hindsight, carries about two wallets (median; range 1 to 5); that count is exploratory.
- **After eligible quotes XOR does fall, but not far enough.** 0.110 in logs over 24 hours and 0.148 over a week, against 0.235 needed (0.307 after one failed sale).

## What a user gets from the reference

The reference is the `control` arm of the archived second-entry replay: one early entry per wallet group, with the shared-output reservation. Totals are sums over 1,800 approved simulated sessions per book in 48 primary schedules. They are not one user's income. **The evidence behind them is much smaller than 1,800:** the signed purchases are 77 distinct ones, in 38 hours of eight starts. The rest is the same trades repeated across wallets, seeds and depths.

| Measure                                            | Hourly replenishment |    Persistent impact |
| -------------------------------------------------- | -------------------: | -------------------: |
| Spendable XOR, total                               |              +64.970 |              +67.103 |
| Marked XOR, total (unsold DAI at its sale value)   |              +92.466 |              +85.826 |
| Spendable XOR, mean per session                    |               +0.036 |               +0.037 |
| Spendable XOR, median session                      |                    0 |                    0 |
| Spendable XOR, mean of the worst 5%                |               −0.338 |               −0.223 |
| Worst session                                      |               −1.280 |               −1.125 |
| Sessions that never trade                          |        1,328 (73.8%) |        1,434 (79.7%) |
| Completed round trips                              |                  606 |                  505 |
| Fills                                              |                1,239 |                1,029 |
| Failed purchases                                   |             4 of 637 |             0 of 524 |
| Failed sales                                       |             5 of 611 |             5 of 510 |
| Unfinished sessions, and their spendable shortfall |         27, 30.0 XOR |         19, 20.1 XOR |
| Worst individual drawdown                          |                7.91% |                7.91% |
| Wins in both currencies                            |                  192 |                  166 |
| … that survive one more charge                     |                   61 |                   49 |
| … that survive two more charges                    |                   19 |                   18 |
| Sessions with more / equal / less spendable XOR    |     441 / 1,328 / 31 |     347 / 1,434 / 19 |
| Sessions ending behind in DAI value                | 1,179 of 1,800 (66%) | 1,179 of 1,800 (66%) |
| … the same for simply holding XOR                  | 1,260 of 1,800 (70%) | 1,260 of 1,800 (70%) |
| Median DAI-equivalent return, marked               |               −0.63% |               −0.63% |
| Network fees / pool fees, XOR                      |      124.826 / 9.979 |      103.421 / 8.319 |
| Fees per completed round trip                      |           0.2225 XOR |           0.2213 XOR |
| Capital-weighted utilization                       |                0.45% |                0.32% |

- **The gain is concentrated.** Without the 14 June start it is +30.561 / +31.485 XOR. Without 31 May as well, +24.045 / +24.689. Wins in both currencies fall from 192 / 166 to 96 / 94 without 6 September.
- **It depends on the market's direction.** Starts where XOR was flat or down made +80.130 / +73.864. Starts where it rose lost 15.160 / 6.761.
- **No lot failed to sell twice.** All 14 paid failures came from orders drawn with a one-hour delay. The 2,241 orders with shorter delays had none.
- **The mean has a 95% interval of −0.026 to +0.098 XOR per session** (hourly book, by start).
- **Unsold inventory is never counted as a profitable trade.** Spendable XOR counts unsold DAI as zero. Marked XOR is reported beside it and never mixed with it.

### The archive overstates fills for today's app

The replay lets an order be included up to an hour after its quote. The shipped app signs with a 64-block era and refuses stale broadcasts, so an order lives about 414 seconds at 6-second blocks (about 465 at the slower blocks seen in November). A later order expires with no fee and no fill. The app also ends the session if an order is not final 90 seconds after sending, even when it fills later.

| Reading, mean spendable XOR per session              | Hourly | Persistent | Rests on                                                                            |
| ---------------------------------------------------- | -----: | ---------: | ----------------------------------------------------------------------------------- |
| Archived reference, late orders fill                 | +0.036 |     +0.037 | Replay, 1,800 sessions per book                                                     |
| App that carries on after a late order, 414 s window | +0.023 |     +0.023 | Replay, 1,800 sessions per book                                                     |
| Today's app, every order final in 12–90 s            | +0.039 |     +0.036 | 2 schedules, 150 sessions per book. Intervals −0.039 to +0.118 and −0.041 to +0.113 |
| Today's app, the replay's assumed mix of delays      | −0.055 |     −0.045 | Edited ledger. Intervals −0.106 to −0.004 and −0.085 to −0.005                      |

**No replay of today's app exists.** The last two rows edit the archived ledger: after a wallet's first order that takes more than 90 seconds, everything later is deleted. That assumes nobody restarts the bot or sells the DAI. The minus sign in the last row comes only from counting that stranded DAI as zero. Marked, the same sessions gain +0.025 / +0.026. The two rows are also not like for like: at the same depth and haircut the mix gives −0.066 / −0.056.

The assumed mix puts 20% of orders beyond 414 seconds and 30% beyond 90. It is an assumption of the research program, not a measurement. **The sign of the spendable result for today's app depends on real delays, which nobody has measured.**

## The challenger that was run

One frozen challenger went through the full 64-case matrix: late orders expire at 414 s (the shipped app) or 126 s (a 16-block era). Its shadow arm reproduced all 64 archived reference records byte for byte, two passes with different partitions were identical, and the verifier replayed 13 cases under a third partition. Causality was spot-checked on all 64 cases: 512 checks at 43 distinct cut hours, 42 of them inconclusive, then the 22 that lacked a control repeated at 7 hours. None failed.

| Per 1,800 approved sessions | Reference, hourly |     414 s |     126 s | Reference, persistent |     414 s |     126 s |
| --------------------------- | ----------------: | --------: | --------: | --------------------: | --------: | --------: |
| Spendable XOR               |           +64.970 |   +41.271 |   +10.980 |               +67.103 |   +41.433 |   +19.469 |
| Marked XOR                  |           +92.466 |   +70.020 |   +48.530 |               +85.826 |   +64.881 |   +49.191 |
| Round trips                 |               606 |       508 |       375 |                   505 |       402 |       322 |
| Idle sessions               |             1,328 |     1,389 |     1,489 |                 1,434 |     1,477 |     1,534 |
| Failed purchases / sales    |             4 / 5 |     0 / 0 |     0 / 0 |                 0 / 5 |     0 / 0 |     0 / 0 |
| Expired purchases / sales   |                 – | 220 / 257 | 622 / 487 |                     – | 176 / 249 | 622 / 472 |
| Unfinished sessions         |                27 |        26 |        35 |                    19 |        22 |        28 |
| Worst drawdown              |             7.91% |     7.22% |     5.68% |                 7.91% |     7.22% |     5.68% |
| Wins in both currencies     |               192 |       196 |       150 |                   166 |       154 |       123 |
| … after one more charge     |                61 |        60 |        49 |                    49 |        48 |        46 |
| Gates passed, of 25         |                 – |         5 |         2 |                     – |         2 |         2 |

**It fails.** No schedule passes all nine per-schedule criteria at either window. It is a correction of the simulator, not a strategy and not a new baseline. The zero failures are an artefact, since an order this short never meets a changed hourly book. With delays of 12–90 seconds the whole difference is zero.

No second challenger was run. The decision analysis fixed five conditions for a rule before its results, and no candidate met them. That outcome is largely automatic: the condition "not already tried" excludes entry timing, exit timing, retries, sizes and a sale before the end, which are all the actions the problem has. It shows that these ideas are used up on these panels, not that each is bad.

## Against the reference and the strongest earlier experiments

| Experiment                                                            | Spendable XOR, hourly / persistent | Round trips | Paid failures | Verdict                                                                         |
| --------------------------------------------------------------------- | ---------------------------------: | ----------: | ------------: | ------------------------------------------------------------------------------- |
| Reference                                                             |                  +64.970 / +67.103 |   606 / 505 |         9 / 5 | Comparator                                                                      |
| Fee-aware entry ([affordable](../smart-affordable/README.md), 22 Dec) |                  +65.949 / +68.182 |   642 / 545 |        13 / 9 | Rejected earlier: more failures, and all 24 extra wins came from one quote hour |
| Late orders expire, 414 s                                             |                  +41.271 / +41.433 |   508 / 402 |         0 / 0 | Fails the gates                                                                 |
| Late orders expire, 126 s                                             |                  +10.980 / +19.469 |   375 / 322 |         0 / 0 | Fails the gates                                                                 |
| Hindsight ceiling, one wallet, ten starts                             |                    +7.244 in total |           – |             – | A bound, not a policy                                                           |

Two earlier changes reached the reference: the shared-output reservation and one early purchase per wallet group. Nothing since has. No rejected experiment was used as a baseline.

## What the models say

**Failures** ([study](../smart-hazard/README.md))

- A clean closure earns about +0.115 XOR. A lot left unsold costs about 1.35 XOR of spendable balance, though its DAI keeps market value.
- After one failed sale a lot ends profitable 30% of the time by start (21% by lot). It needs about 87%. This rests on 3.6 weighted lots in six starts.
- Failures between attempts look independent. For orders that arrive an hour late, which the shipped app's cannot, misses follow volatility: 15% on calm days, 52% on wild ones.
- After such a missed sale 44% of lots never see another signable offer. The median next one comes 53 hours later and 15.5% lower.
- The mean per signed purchase runs from +0.101 XOR per start (no order misses) to −0.246 (the ceiling: every hourly price move hits the order inside its life). At 414 s it is +0.053 per start and −0.016 per lot; at one minute +0.094 and +0.030. This table is exploratory.
- All 150 eligible offers taken together lose spendable XOR in every reading. Marked, they gain by start in five of the seven readings. Buying at every hour loses 0.506 per lot spendable. The positive figures belong to the policy's own selection, which was developed on these panels.

**Executable prices** ([study](../smart-fillprice/README.md))

- Whether a signed purchase minimum survives an hour can be forecast: better than a random walk in 11 of 14 starts (p = 0.0021) and better than the base rate in 13 of 14. For sales the evidence is only suggestive (p = 0.0045).
- Whether a lot ever recovers its charges cannot, reliably. Several forecasts scored better than the base rate walking forward (0.155 against 0.213 at best), but none held up: p = 0.11, or the lead goes when one pair of starts is left out.
- Hourly price changes mostly reverse: the 24-hour variance ratio is 0.15. Good prices are often gone an hour later.
- Survival inside the order's real life is only bounded: 58–100% from hourly books, 92–100% from quarter-hour data on one start.

**The decision** ([study](../smart-control/README.md))

- Without price reversal and without momentum it is never worth buying. With reversal, XOR must stand 16% to 41% above its 168-hour mean with a full session left, depending on the assumed half-life, and more later. That happened in at most 3.1% of hours, in 6 of 10 starts.
- Entering beats staying out when p·g − (1 − p)·L is above zero, and beats waiting when it exceeds the value of waiting. At one-minute inclusion a signed purchase is worth +0.094 XOR spendable (95% interval −0.064 to +0.251) and +0.127 marked (+0.001 to +0.254). The marked interval includes zero once any one start is left out, though all eight start means are positive.
- **Clearly more than 84% of the entry signal's advantage over an arbitrary hour must persist on new data, or 60% if unsold DAI counts at market value.** 84% is a point estimate: resampling the ten approved starts, eight of which have purchases, gives 61% to more than 100%, and 34% to 84% marked. In 6.4% of draws no share is enough. No study has measured that share.
- Inside the model the shipped exit has the wrong shape: too patient in the first hours, too eager from 12 to 48 hours. On recorded prices a model exit that follows the 168-hour mean gained +0.013 XOR (−0.143 to +0.168), so no difference is shown. The tabulated minimum-price rule itself was not scored.
- Selling unfinished lots at the end adds 25.76 / 17.75 XOR spendable and costs 1.73 / 0.97 marked. The hourly figure is +17.89 without 8 sessions whose sale was already on its way. A user who wants spendable XOR is better off. Under the gates it cannot pass.
- The pessimistic and least-regret readings say stay out. The optimistic one says enter. In marked XOR that choice depends on allowing that none of the advantage persists: being sure of 14–16% turns a session to entering in the hourly book, and 6–8% in the persistent one. In spendable XOR it does not, because one reading of the unknown delay loses more than the best one gains.
- **For spendable XOR, entering is justified only if three things hold together:** orders are final within 90 seconds or the app carries on after a late one; clearly more than 84% of the entry advantage persists; and no other wallet wants the same trade, since with a second one the pair gains nothing on average.

## Why the gates cannot be passed as written

The gates were applied exactly as predeclared. They were not weakened.

- **"Fewer paid failures in every schedule" is unattainable in 34 of 48 schedules**, where the reference has none. Every candidate fails it by construction.
- **The worst drawdown is set by trades the reference already makes** on 31 May, 14 June and 28 June.
- **The panels are used up.** At least 140 policy arms, and 28 further rules and forecasters, have been scored on them. With ten approved disjoint starts the smallest attainable p-value is 1/1,024, about 0.137 after correction for 140. Nothing scored here is predictive validation.

Whether to reformulate the failure gate is the owner's decision. Until then a study can say "earned more" but never "promoted". Two smaller gate questions are also open: the one-hour stress has no threshold (D3), and it is undefined whether wins that survive another fee must also survive the removal of any start (C1).

## Is Smart economically viable?

**Not shown, and not showable soon.**

- **For one user of the archived reference**, which fills orders the shipped app cannot, the development mean is about 0.36% of the wallet per 14-day session (interval −0.26% to +0.98%), with zero as the most likely outcome, a 66% chance of ending behind in DAI value (70% for simply holding XOR), and a worst-5% mean loss of 0.22 to 0.34 XOR.
- **For today's app** the sign is unknown. In edited simulations one user gained about 0.04 XOR per session if every order is fast (150 sessions, interval −0.04 to +0.12). If 30% of orders are slow, the user lost about 0.05 when unsold DAI counts as nothing and gained about 0.03 when it counts at its price.
- **Structurally** the trade needs a 20–21% fall just to recover its XOR (81 and 65 XOR pools), the ceiling with perfect hindsight is 0.72 XOR per start, and the best trade of a start carries about two wallets.
- **Statistically** confirming the development gain needs about 298 approved 14-day starts, or 16 years, at 80% power and 5% error. No valid test needs fewer than 239 under those conditions, because a session can lose 3.08 XOR and the gain is 0.036. For dismissal, 54 starts (2.9 years) give an 80% chance if there is no true gain and no start is lost. One lost start makes it 80.

The strongest defensible position is the reference unchanged, described honestly as a conservative limit-order helper that mostly does nothing, with the app defects below fixed. The alternative the decision analysis prefers is to stay out until order timing is measured.

## Structural plan, in priority order

|   # | Change                                                                                                                            | Effect                                                                                                                                                                                                              | Needs                                                                                                                                                  |
| --: | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
|   1 | **Resolve an order that never lands.** Store the signed era's last valid block, prove expiry, release the order without a charge  | Before the fix one such order left the bot in `attention`, stayed `submitted` for good, and blocked every live bot of that account in that browser                                                                  | **Implemented 23 December**, uncommitted. Chain tests a and e confirm the release. They also found a 60-second pause, fixed the same day               |
|   2 | **Do not end the session for an order that is late but final**, and skip and retry when a refreshed quote misses the signed limit | Removes needless stops; decides the sign in the table above                                                                                                                                                         | **Implemented 23 December**, uncommitted. In chain test e a late order was settled as filled. Skip and retry is for Smart only and has unit tests only |
|   3 | **Measure real timing.** Quote to signature to broadcast to inclusion to finality, expiries, refused broadcasts, stop causes      | Identifies what the panels cannot. 17 orders in time refute a 20% late share (27 if delays cluster); 183 bound it below 2%                                                                                          | Telemetry, no personal data; owner's approval for any real order                                                                                       |
|   4 | **Make every replay use the shipped order life**                                                                                  | Stops counting fills the app cannot make                                                                                                                                                                            | Adopt the lifetime study's replay rule                                                                                                                 |
|   5 | **Separate sale account** holding less than one fee                                                                               | A missed sale would be rejected free. With one trip and a sweep it costs 0.1 XOR more when nothing fails, breaks even at one failed sale and gains from the second. Keeping the proceeds in place removes the sweep | Chain test b confirmed that such a sale is free. Still needs key handling and recovery. No runtime change                                              |
|   6 | **Limit check before charging**, in the runtime                                                                                   | Failed purchases and sales cost nothing                                                                                                                                                                             | Protocol review, governance                                                                                                                            |
|   7 | **Resting orders on a DAI/XOR book**                                                                                              | Round trip 0.200 → 0.139 or 0.077 XOR; move needed 13.06% or 6.14%                                                                                                                                                  | A working book with takers; unconfirmed                                                                                                                |
|   8 | **Lower fee multiplier**                                                                                                          | Halving gives a 14.68% move needed                                                                                                                                                                                  | Governance; affects burn, buyback and spam cost for everyone                                                                                           |

Not recommended now: larger lots (impact cancels most of the gain at this depth), a 16-block era (126 s earned less than 414 s under the assumed delays, and its failure risk cannot be ranked until the rate inside the window is measured), liquidity provision (needs about 100 times the wallet), and batching two swaps (refused by the runtime; in chain test d the refusal itself cost about 16.5 XOR).

Items 6 to 8 are hypothetical and need a runtime or governance change. Item 5 needs app work only, now that chain test b has run. None of the four is available today, and no result above assumes a lower fee.

## App fixes, implemented after the program

On 23 December the owner asked for plan items 1 and 2 to be implemented. They are in the working tree, uncommitted and not deployed. [Live bot orders: late, expired and declined](../../bots-order-recovery.md) describes the behaviour, the proof and the limits.

- **An order that never lands** is released without a charge once one complete, linked scan of the finalized chain shows that no block its era allowed contains it. The ledger checks the proof again before it releases anything.
- **An order that is late** no longer ends the session. Every live bot of the account waits, the receipt is looked for every 30 seconds, and after 30 minutes the bot goes to `attention`.
- **A signed Smart order whose refreshed quote misses its terms** is released unsent and the bot goes on. Other strategies end the session as before, because they would retry within seconds.

The work was done by three authors on separate files and attacked in three passes by an independent reviewer, who wrote temporary tests against the real controller and ledger. The reviewer found no way to release an order that can still be included. It did reproduce a second purchase after a late fill, a stopped bot that started again, and a lost cooldown after Continue. Its second and third passes found eight further defects around Stop, Pause and automatic continuation; some were older than this work, and one was introduced by a fix for another. All were fixed and retested, and the reviewer confirmed each fix by rerunning its reproduction.

- **Tests.** 28 spec files that reach the changed code pass under the guard, 1,739 tests (24 files and 1,450 tests before the fixes). The lifetime study's app spec passes unchanged, and so do the four translation specs. The access logs name no protected path. After the patches described below, the same 28 files and the five connection spec files pass together, 1,810 tests.
- **Static checks.** ESLint reports no errors on the 14 changed source and test files. Its one warning, which Prettier repeats, is a line of `storage.spec.ts` that was already unformatted before this work. A type check of the changed files and everything they import reports 793 diagnostics, none in a changed file and none that names a changed type. It was not compared with a run on the code as it was before. The production build succeeds.
- **Era arithmetic.** Checked against the installed `@polkadot/types` in 800,000 random cases: the stored end block was never too early, and the scan range never missed a block that could hold the order.

### Failed reads are asked again

The first version of these fixes had a limit that the owner asked to remove the same day. polkadot-js keeps the answer of every read by block hash, the app turns that cache's expiry off, and a failed read was kept like a good one. A scan interrupted by a dropped connection then failed again without a new request, also after the provider had reconnected, until the page was reloaded.

Two Yarn patches change that for the whole app: one for `@polkadot/rpc-provider` (the earlier subscription patch plus the new hunks, in a new file) and one for `@polkadot/rpc-core`, which kept a failed registry lookup of a block one layer up. A failure is now shared only by the callers already waiting for it. `null` for a header or a block, which a node also answers while it does not know the block yet, is asked again; an independent reviewer found that older defect while attacking the first patch. Successful reads are reused as before.

- **Tests.** Two new spec files, 50 tests: the provider on an in-memory socket, and the real `ApiPromise`, including the bots' order scan that a dropped connection interrupts and the next attempt completes. Without the provider patch 10 of the first 15 provider cases fail; with it but without the rpc-core patch 12 of the first 20 API cases fail. The reviewer repeated both counts, recovered 156 of 156 failure cases over 15 kinds of read, and confirmed the `null` fix on the installed code.
- **Install.** Both installed packages equal the unpatched 16.5.6 packages plus the patch files, byte for byte, checked by the orchestrator and the reviewer. `yarn.lock` changed only in the entries of the two patches and in the line that points to the provider's. `tools/community-store` keeps the earlier patch file, which was not touched.
- **Static checks.** ESLint and Prettier are clean on the new specs and the two files with comment changes. The narrow type check, now with those files, reports the same 793 diagnostics as before the patches. The production build succeeds and its bundle holds one copy of each package, both patched.
- **Cost.** A read that keeps failing now sends a request each time. By reading the app, the repeats are slow: about one every 2 seconds in the bridge's Ethereum history, one every 10 seconds in the Get TS progress, up to 16 every 30 seconds for a bot's order check, and up to about 250 a minute in the Burn page's scan while burns are not indexed. A failed read that no caller handles no longer raises the browser's `unhandledrejection` event; the app has no handler for it.
- **Not done.** No test against a node or in a browser. A dev server that is already running must be restarted to bundle the patched packages. Both patches must be made again when `@polkadot/api` is upgraded.

### Known limits

All are in the page linked above: the 30-minute limit works only while the bot has a session, so after a reload a bot with an open order waits until Continue or Stop resolves it; discovery-campaign bots gain nothing from the late-order fix; absence rests on one node's answers. The order code has since run against a private chain, which found the pause described under [Local-chain tests](#local-chain-tests-run-on-23-december), since fixed. Nothing was tried in a browser or with a real wallet.

## Local-chain tests, run on 23 December

The five planned tests ran on private chains built from SORA 4.8.15, the runtime mainnet reported that day. [Results](../smart-chain-tests/README.md) hold the details, the evidence and the limits. No mainnet or testnet transaction was sent.

| Test | Result                                                                                                            |
| ---- | ----------------------------------------------------------------------------------------------------------------- |
| a    | An expired order costs nothing and is never included                                                              |
| b    | A missed sale from an account without XOR is free. A waiting sale blocks its own correction until it is dropped   |
| c    | The fee formula is exact without a tip, for 12 lengths. A tip costs 142.86 times its amount. The app sends none   |
| d    | Two swaps in one batch are refused. The refusal costs about 16.5 XOR, or nothing if the account cannot advance it |
| e    | The app proves the expiry, releases the order without a charge and carries on                                     |

- **No cost assumed in this report changed.** One order of a live bot costs 0.100020712589707326 XOR.
- **Found in the app and fixed the same day:** every bot in the tab except goal bots paused 60 seconds after an order that was still open. With the built-in wallet the order then stayed reserved until the user pressed Resume and entered the password. With the fix, five more runs of test e kept every bot running, and the built-in wallet's order was released without Resume. The fix is uncommitted, like the other app fixes. An independent review of it found no way for it to move money. It did find three things, which are recorded in the results. Two are left as they are: a read that never returns no longer shows as a pause, and a wallet prompt answered late now ends in `attention`. The third was fixed the same day, on the owner's instruction: a Smart bot behind another bot's slow order was flagged as stale when the hour changed. A test with the real executor showed that this refused the sale of an open lot as well as a purchase. A second review found no way for an out-of-date close to trade after this fix. It noted one thing the fix gave up: after a sleep in the middle of a tick, only the app's one-second timer stopped the order. The scheduler now looks for such a sleep itself, before it evaluates a bot and before it hands an order over, also since 23 December and on the owner's instruction. A third review found no false pause. It showed that a sleep later, while the signing part reads before it prepares the order, still depended on the timer. Since 24 December the signing part asks the scheduler the same question, once the order is prepared and again right before it signs. Later that day the question became whether the bot's run has ended at all, and it is also asked as the wallet is asked and before sending. The sleeps that still flagged a bot now pause it. The open design points went to a second model, as the owner instructed, and a fifth review attacked the result. Both are recorded in the results.
- **Also found:** an order that the node refuses stays reserved after its era until another live bot or Resume proves the expiry. And the last commit, without the uncommitted work, refuses most orders of a live bot because its minimum-output check is off by one base unit. The public site does not have that defect: its bot code was read on 24 December and computes the minimum as the working tree does. Only the commit is behind the site.
- **Limits.** One validator, no forks, no browser, no real wallet. How often orders are late on mainnet is still unmeasured.

## What to do next

1. **Review and release the app fixes**, which now include the fix for the pause that the local-chain tests found. See the next section.
2. **Passive recording for about three weeks**, after the reserved interval: pool reserves per block and unsigned shadow quotes. Its stop rule is only an alarm.
3. **A paper study only if a dismissal would change a decision.** It can dismiss; it cannot confirm.

The [protocol template](../smart-prospect/protocol-template.md) is ready to freeze before the first observation. It uses a test that stays valid under continuous monitoring and counts any voided start against the claim.

## Decisions for the owner

1. Keep, pause or relabel Smart on XOR/DAI while timing is unmeasured.
2. Decided on 23 December: implement app fixes 1 and 2, and stop the provider from reusing failed reads. Also decided on 23 December: fix the 60-second pause that the chain tests found, which is done and uncommitted. The stale flag that the review of that fix found was fixed on the same day as well, and a sleep check was added to the scheduler. Both are also uncommitted. Still open: review, commit and release all of them, and what to do about the reservation that outlives a refused order and about the two other things that review found. Decided on 24 December: the signing part looks for a sleep before it signs, which is done and uncommitted. Also decided on 24 December: open questions about the sleeps that still flagged a bot go to a second model. Its answers were checked in the code, and those sleeps now pause the bot, which is done and uncommitted. Three points were left open by that work: whether a failure that the sleep does not explain should still flag the bot, a warning for an order that makes no progress, and Stop on a campaign bot. Later on 24 December the owner sent them to the second model again, and all three are done and uncommitted: such faults are stored even when the run has ended, the Bots page warns when a tick completes no step for three minutes, and a campaign's bots no longer offer Pause or Stop of their own. An independent review of that work found one regression, which was fixed before anything was committed. The owner then said once more to put open questions to the second model. It was asked about the limits that were still open, for a review of the whole uncommitted change before a release, and for its advice on the decisions in this list. The review named three blockers, which are fixed. Two independent reviews of that work followed, and what they found is fixed or listed as a limit. All of it is uncommitted; see the [chain-test results](../smart-chain-tests/README.md#another-tab-and-a-ledger-that-fails-for-a-moment). The model's advice is recorded below. Still open: review, commit and release, and the limits listed in `docs/bots-order-recovery.md`. One of them needs a change of the stored format: the ledger has no field for who paused a bot. Later on 24 December the owner said the same once more. The second model's second review named four blockers: three are fixed, and one is listed as a limit. A new spec runs the scheduler, the signing part and the ledger together, and a third independent review followed. Its findings are fixed, and its check of the fixes found no regression; see the [chain-test results](../smart-chain-tests/README.md#a-second-release-review-and-the-three-parts-together). All of it is uncommitted. Two more limits need new stored fields: a decision that a tab holds because it could not be stored, and an identifier of the run. On 25 December the work described up to here was committed locally as `6a1450766`; it is not pushed and not deployed, and "uncommitted" above describes the state before that commit. The same day the second model reviewed the committed code a third time and named five blockers. All five are fixed. Five independent reviews of those fixes, three of the second round of fixes and one of the last step followed; what they found is fixed or listed as a limit; see the [chain-test results](../smart-chain-tests/README.md#a-third-release-review-and-two-windows). This round is uncommitted. Still open for the owner: its review, commit and release; the two stored fields named above, which more limits depend on by now; whether a refusal should say which setting changed, which needs new text in every language; and whether the consent dialog should show the goal and the rule of a bot.
3. The unattainable failure gate: keep it, in which case nothing can be promoted, or reformulate it before any new study. With it, a threshold for the one-hour stress (D3) and the reading of C1.
4. When observation may begin. Advised: fresh history after 14 January 2027 16:00 UTC, with the protocol frozen before anyone opens the sealed v22 result.
5. Whether real timing orders are authorized, and how many. 183 swaps cost about 18.3 XOR in network fees.
6. Whether a study that can only dismiss is worth about three years.
7. Which weighting sets the break-even line for missed orders in the recording stage: by start (advised) or by lot.
8. Whether the request for blocks after the cutoff that another session reported on 24 December changes how the sealed result may be used (see [The holdout](#the-holdout)). The second model's advice is there.
9. Whether a new Smart policy for further pairs, which another session is building in this checkout (`pair-v1`, for XOR with DAI, KUSD, VAL and ETH), may reach real users. No candidate passed the gates of this program, and nothing in this program covers KUSD, VAL or ETH.

### What the second model advised on these decisions

On 24 December the second model (Codex, `gpt-6.3-astra` at its highest reasoning setting) was also asked for its view on the decisions above. It saw excerpts of this report and of the chain-test results, nothing else, and it ran nothing. **This is advice. Nothing was changed because of it, and no decision was taken.** The numbers are the ones in this report.

| Decision                    | Its advice                                                                                                                                                                                  | Its confidence |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 1. Smart on XOR/DAI         | Pause new Smart bots and further automatic orders of existing ones. Take the simulation panel off the trading page. Keep order status, balances and recovery                                | high           |
| 3. The failure gate         | Keep every verdict of the closed program. For a new study, set the gate before any new data is seen: no paid failure where the reference has none, strictly fewer where it has any          | medium         |
| 4. When observation begins  | After 14 January 2027 16:00 UTC, with the protocol frozen and timestamped first. The sealed result stays closed                                                                             | high           |
| 5. Real timing orders       | None now. Later, at most one separately approved test of 17 orders, and only if ruling out a 20% late share would change a decision. Not 183                                                | medium         |
| 6. The three-year study     | Do not start it. A dismissal would change no decision                                                                                                                                       | high           |
| 7. The weighting            | By start, as advised here. Publish the by-lot result beside it and look into any disagreement                                                                                               | medium         |
| The order of the next steps | Decide the Smart question first. Release the recovery work only after tests in a real browser with both wallets, two tabs and a private chain, and with Smart's automatic orders turned off | high           |

Where it differs from this report:

- It would pause Smart instead of keeping it available under a careful description.
- It would decide Smart before releasing the app fixes.
- It would tie real timing orders to a decision that their result would change.

One of its reasons does not hold. It assumed that the public site may refuse most orders, as the last commit does, so that releasing the rounding fix could start trading by bots that were inactive. The public site was read on 24 December and already computes the minimum output correctly. Only the commit is behind the site (see the [chain-test results](../smart-chain-tests/README.md), finding 3).

In its review of the code it also named two checks that differ from the last commit in a way that could allow more. Both come from other work on this branch and were not changed here. A staged sale is judged by its own sale band before the general price-impact limit; the model could not see whether that band allows more impact than the limit the user set. And a Smart bot with a quote-target strategy can be prepared for live trading and for an extended run, which the last commit refused. It listed what it would test before a release: two real tabs that share storage, the built-in and an extension wallet with sleep, reload and a late approval, a private chain with several validators, the block that each wallet really signs against, real aborted storage transactions, and the full test suite on the exact patched libraries.

## Evidence and reproduction

- **Exact arithmetic.** Token amounts are integers in base units throughout. Floats are used for statistics only.
- **Hash manifests.** Break-even, failures, fill price, order lifetime and decision analysis have `protocol.sha256` and `evidence.sha256`. The comparator has `evidence.sha256` only. Foundation, architecture and the prospective design have neither; the verifier's four snapshots hold hashes of all program files. One protocol manifest entry is knowingly stale: the failure model's file differs by the one line of a fix made after verification, and a test asserts exactly that.
- **Tests.** All 44 spec files the program created pass under the guard, 487 tests, in the final state of the files (23 December, 02:02 JST). The run's access log lists 24,103 opened paths and no protected one. The verifier's own run gave the same count.
- **The research engine after the app changed.** The lifetime study replays the app's own order code in a private copy of the bot sources, which the Screen study pinned by SHA-256 (`docs/reports/smart-unwind/screen/summary.json`). The calibration snapshot restores the six sources that had changed by then and stops at the first other difference. Order recovery and the pair policy have changed more of them since, so that snapshot could no longer be built, and with it the spec that replays the lifetime study could not run. Since 25 December `scripts/bots/smart-viability-snapshot.ts` repeats the snapshot's steps and restores every changed source from an archived copy: the calibration study's folder first, then [`sources/`](sources/), which holds fourteen sources with their pinned content. A copy is used only if its SHA-256 is the pinned one, and all 156 pins are checked at the end, so the tree is the one that the studies ran on, or none is made. Only regular files of the private tree are written; the checkout is not touched. `smart-lifetime-study.spec.ts` now builds its tree with it, and nothing else in the program changed. When another pinned source changes, its pinned content has to be saved in `sources/` as `<name>.txt`. That happened once more the same day: the last step of the order-recovery review changed `policy.ts` and `useAutopilot.ts`, the snapshot's spec failed on the first of them, and their two pinned copies were added. On 25 December the 44 spec files ran again under the guard, 487 tests, and the snapshot's own spec with 8; the access logs name no protected path. 486 and 8 passed as they are. The remaining one regenerates the prospect report and compares it byte for byte. On a machine that many other sessions kept busy it took about 470 seconds and so exceeded its limit of 300 seconds, twice. With that limit raised in memory only, it passed. After the last step of the order-recovery review, with the fourteen archived sources, all of them ran once more: the snapshot's 8 tests and 478 of the others passed as they are, and the nine tests of the prospect spec were run with the raised limit only, where they passed in about 360 seconds.
- **Static checks.** ESLint and Prettier are clean on all 89 source and spec files. A type check of the 88 TypeScript files reports 371 diagnostics and none in a program file: 370 in `src/lib/substrate`, which existed before, and one in existing code, `src/features/bot-trading/execution-codecs/pool.ts`, which a lifetime spec imports. Five generated JSON result files are kept as generated and are not Prettier-formatted.
- **One manifest for everything.** [`program-files.sha256`](program-files.sha256) lists every file the program created, with its hash at the close. This file's own line was regenerated on 23, 24 and 25 December, each time the section on the app fixes or the owner's decisions changed and when the chain-test results were added. On 25 December the line of `smart-lifetime-study.spec.ts` was regenerated as well, and the snapshot script, its spec and the fourteen archived sources were added. The chain tests' files are not in this manifest.
- **Reproduction.** Every node command preloads the guard:

```sh
G="$PWD/scripts/bots/smart-viability-guard.mjs"
node --import "$G" --import tsx scripts/bots/NAME.ts ARGS
NODE_OPTIONS="--import=$G" node node_modules/vitest/vitest.mjs run --project unit-scripts tests/unit/scripts/bots/NAME.spec.ts
```

Each study's README lists its own commands.

### Not verified

- Real inclusion delays, block times and miss rates. No study measured them.
- SORA runtime behavior beyond the five local-chain tests. They ran on one validator at runtime 142. Several validators, forks and the routes of mainnet were not tested.
- Whether each amendment was written before its results were read. Only the authors' logs say so. Results that rest on later amendments are marked exploratory in their reports.
- The full lifetime matrix by an independent hand: 13 of 64 cases were replayed, and causality was spot-checked on all 64.
- The persistence of the entry signal on new data, and any replay of today's app or of the tabulated exit rule. None exists.

## The holdout

**No sign was found that the holdout's data, results or manifests were read, queried, summarized, fingerprinted, modified or evaluated. A complete proof is not possible**, because shell commands leave no access log and the guard stops mistakes, not intent. The source code of the script that scores the holdout was read by searches, as listed below.

What supports it:

- The boundary was mapped before any simulation: the sealed v22 study, eleven sibling forward trials, post-cutoff closes in two extension files, and the scripts and specs that reach them ([boundary](holdout-boundary.md)).
- Node runs preloaded a guard that refuses protected paths, and kept access logs. The logs that were kept and the verifier's own reruns contain no protected path.
- The development loader asserts both panel digests and the end time of 16 December 2026 06:00 UTC.
- No script or spec that reaches the holdout was run or imported. The verifier checked the access logs and the import closures of the program's code.
- No file under `src/`, `scripts/bots/` or `tests/unit/scripts/bots/` outside the program's own new files has a modification time after the program began (checked 23 December, 00:53 JST; the verifier confirmed `src/` again at the close). All 154 program files the verifier hashed are untracked, so none replaced a tracked file.

Departures from the rules, disclosed by the agents and the orchestrator or found by the verifier:

- During the app fixes on 23 December two authors ran a project-wide type check six times in all, with the guard loaded and no access log. `tsconfig.json` includes `scripts/` and `tests/`, so that check loads the source of every script under `scripts/bots/` whose name the guard does not refuse. The guard refuses the script that scores the holdout and the other protected names. The authors read counts, file names and short previews of messages. They recall none from a protected name or folder, and the rest of the output was not inspected. The orchestrator's brief had quoted a baseline for that check, which invited it. Later type checks used a narrow file list with an access log and loaded no protected path.
- In the same work one author and the orchestrator ran Prettier on named files without the guard. That author also ran an empty node command and a Vitest start that failed while loading its configuration, both without it.
- Two searches by the architecture study opened the excluded `docs/bots-super-smart-forward.md`. One showed a single line with the pool fee, the network charge and the slippage limit. No market data, and no result depends on it.
- The foundation study read the source text of a holdout spec, listed `tests/fixtures/bot-trading`, and searched four named reports for path strings.
- Wildcard searches read the source code of `smart-validation-holdout.ts`, the script that scores the holdout: one by the comparator study, at 11:30 UTC on 22 December, and several by the break-even study. They printed nothing from it. That file holds code, not the holdout's data or results. Two break-even searches also used a wildcard that covered a protected folder's README and returned nothing.
- Before writing the ground rules, the orchestrator read matching lines of the same script's source to learn which paths it protects. It opened neither the manifest nor the data.
- The lifetime study listed `docs/reports/`, cut to 50 names. The names shown contain no protected one, but the command read the whole folder.
- The snapshot tool used by the lifetime study and the verifier copies the source text of six scripts that must not run. None was run.
- Some first runs happened before the guard existed. Their outputs were discarded or redone under it. The fill-price study did not keep its first access log; it reran the unchanged report under the guard, byte-identical, and kept that log.
- Lint, format and type checks were sometimes run without the guard, on named files. So were one round of the prospective author's commands on synthetic data, about ten small edit scripts of the decision author, and one probe by the foundation author.
- Two of the verifier's commands contained a forbidden wildcard. The permission check blocked both before they ran, as it did a probe by the foundation author that would have searched widely.
- The decision study read a few named, permitted archives with Python, which the guard does not cover.
- The verifier read other agents' transcripts for hashes and times, and ran its first shell reads without the kernel profile.

No result in this program depends on any of these.

**Reported by other work, after this program closed.** On 24 December another session that works in the same checkout, on Smart for further pairs, reported that its archive collector had asked a node for up to 16 blocks from shortly after the cutoff, because a time bound was reversed. By its account the batch was refused on the block times before any reserve was decoded, and nothing was printed or saved. This program did not do that and did not check it. That session's own report is the record.

The second model was asked on the same day how to treat this. It saw the paragraph above, the other session's message and excerpts of this report, and nothing else. **This is advice; nothing was decided or changed because of it.**

- Taken at its word, the request crossed the cutoff. Under a rule that forbids queries and metadata as well, that is a breach of procedure.
- Nothing shows that prices, decoded reserves or sealed results were seen. At most the collector learned that those blocks exist, their heights and their times. Whether it also received block contents that it did not decode depends on the call it used, which is not known here.
- It would matter for the sealed result if anything from that answer had influenced a research choice, a sample or an evaluation. Nothing reported shows that.
- Advised: keep the verdicts of the closed program, keep the sealed result sealed, and let the owner decide before it is opened whether this affects its use. It saw no reason to discard the result or to move the date of 14 January 2027.
- Evidence to keep: both versions of the collector, the command that was run and the request log of that batch, with requested, received, decoded, shown and saved kept apart.
- Reading block times first, which was the first repair, still asks the node about blocks after the cutoff. Advised instead: one highest block, taken from a trusted finalized block at or before the cutoff, checked at the one place where requests leave, before they leave.

The other session then reported that it rebuilt its collector in that way: nothing above block 28,742,200 (its time 2026-12-16T05:55:06Z, hash pinned) can be requested, the earlier repair was never run past the cutoff, and the older versions and the log of that batch are kept with its own report. This program checked none of that and did not open those files.

Later on 24 December the same session reported a second thing: it had opened the Bots page with network access and had seen price changes from after 16 December on it. It did not pass the figures on, and they are not in this report. This program did not open that page with network access. By its account this was at about 17:29 JST: percentage price changes of single tokens, DAI among them, for a few days inside its own test period and for days after 16 December. It says that choices in its own work were made afterwards and that its report lists each one, and that its main settings had been chosen before. It also said that its type checks, ESLint and tests ran without this program's guard, that the project-wide type check loads the source of every script in `scripts/bots`, and that it opened no protected data file. Its record is `docs/reports/smart-pairs/README.md`; the files it named as containing the figures were not opened here. Whether any of this matters for the sealed result is part of decision 8.

**The order-recovery work of 25 December.** Its agents ran named specs with the guard preloaded, and every access log was searched for the protected names, with no hit. Departures, none of which opened a protected file: one author and the orchestrator ran Prettier, and the orchestrator ESLint, on named files of the bots and on these reports without the guard, so those runs have no access log; and the orchestrator once asked git for the status of several bot folders, which printed the names of several hundred untracked files under `scripts/bots/` and `tests/unit/scripts/bots/`. Names only; no file was opened.
