# What happens to a Smart trade after a transaction fails?

SORA v2 · XOR/DAI · Development evidence through 16 December 2026 at 06:00 UTC · 22 December 2026

**One failed sale usually ends the trade's profit.** Suppose every order lands 414 seconds after its quote. Then a signed purchase that has already lost one sale ends with a profit 30% of the time, averaged over starts, or 21% of the time per lot. With the gains and losses seen per lot, it needs about 87% to break even. That rests on 3.6 weighted lots in six starts. Two failed sales are too rare to judge.

**The archived failures cannot happen in the shipped app.** With the shared queue on, every paid failure in the archived mixed-delay schedules comes from an order included exactly one hour after its quote. The shipped app's orders expire free of charge, nominally 414 seconds after the quote at the latest.

**The failure rate inside that window is unknown, and it decides the sign of the result.** _Exploratory: this table was added after the first results were known._ Mean spendable change of a signed purchase, with one weight per start:

| If                                                       | Per start | Per lot |
| -------------------------------------------------------- | --------: | ------: |
| no order ever misses                                     |    +0.101 |  +0.038 |
| every order lands after one minute, moves evenly spread  |    +0.094 |  +0.030 |
| every order lands after 414 seconds, moves evenly spread |    +0.053 |  −0.016 |
| every hourly move hits the order                         |    −0.246 |  −0.333 |

The study supports only the range, from +0.101 to −0.246 XOR per start. Hourly books cannot tell these rows apart, and none is an expected value.

**Rows with orders slower than 90 seconds describe an app that does not exist yet.** Today's app ends the session 90 seconds after sending if the order is not final, even if it fills later.

**The forecaster does not beat simple history.** It cannot support an entry decision.

This is development evidence. The policy was built on these same starts. Nothing here predicts future returns.

## How an order fails

| Step        | Simulator                                                                                                                                                                                                                                     | Source                                                          |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Sign        | The minimum is the output on the quoted book less 50 basis points. A sale is priced on half or all of the pool's depth                                                                                                                        | `priceCohortOrder`, `scripts/bots/smart-cohort-book.ts`         |
| Settle      | At quote time plus delay, on the book of that hour after any earlier peer fills. It fills only if output less a 25 or 50 basis point haircut reaches the minimum                                                                              | `shareBook`, same file                                          |
| Fail        | The charge of 0.1000206 XOR is paid. The pool does not change                                                                                                                                                                                 | same                                                            |
| Late        | An order due after the last observation stays pending, uncharged and unfilled                                                                                                                                                                 | same                                                            |
| Book update | Reserves change on the hour. With persistent impact they change only when the recorded reserves change                                                                                                                                        | `scripts/bots/smart-cohort-carry.patch`                         |
| Queue       | One outstanding purchase and one sale per group. A refused wallet pays nothing and quotes again next hour                                                                                                                                     | `scripts/bots/smart-queue-reservations.ts`                      |
| Retry       | Only at a later hourly quote. The timed target rises by every charge already lost. Signing below it early needs two consecutive covering offers after the receipt, so a one-hour miss costs at least two to three hours                       | `profitableHurdle`, `scripts/bots/smart-resilience-rule.ts`     |
| Stop        | A sale is refused when the next charge does not fit the 2 XOR network allowance. At expiry the DAI stays unsold and counts as zero spendable XOR. In the last six hours the policy may sell for up to a quarter of the order below break-even | `minimumExitOutput`, `src/features/bot-trading/quote-target.ts` |

The simulated delay stands for everything between the signing quote and inclusion, including the user's wallet. **No measured distribution of user delay exists.**

**Failure is almost a switch on the delay.** Quotes fall in the first 15 minutes of an hour, and the longest delay below one hour is 45 minutes. A lone order therefore meets a new hourly book only at a delay of exactly one hour. The archives confirm it. The table counts included orders. The reference signed 8 more one-hour orders that were still pending at the end, so its 14 failures are 34% of 41 included or 29% of 49 signed one-hour orders. The 49 in the second row is a different count:

| Archive (all with the queue on)      | Included orders | Delay under one hour | Failed | One-hour delay | Failed | Pending |
| ------------------------------------ | --------------: | -------------------: | -----: | -------------: | -----: | ------: |
| Reference, 48 mixed schedules        |           2,282 |                2,241 |      0 |             41 |     14 |       8 |
| Affordable fee, 48 mixed schedules   |           2,442 |                2,393 |      0 |             49 |     22 |       8 |
| Reference, 4 one-hour schedules      |              79 |                    0 |      – |             79 |     22 |       0 |
| Affordable fee, 4 one-hour schedules |              95 |                    0 |      – |             95 |     30 |       0 |

"Few failures" in the mixed schedules means "few one-hour orders". It is not a measured success rate.

**The shipped app differs.** `src/features/bot-trading/live.ts` signs with a 64-block era (384 seconds), refuses preparation older than about 30 seconds, and requotes after signing. The longest path to inclusion is nominally 414 seconds: 30 before sending and 64 blocks of 6 seconds. Blocks can be slower. Two heights in `AGENTS.md`, for 12 and 15 November, give about 6.8 seconds per block. The era alone then lasts about 435 seconds, and the path about 465. A later order expires with no fee and no fill. In the archives, 473 of 2,282 reference orders (432 of them within the hour) and 492 of 2,442 affordable-fee orders were included later than 414 seconds. The app would have dropped 459 and 470 of their fills as well as all 14 and 22 failures.

**Today's app also stops after 90 seconds.** If an order is not final 90 seconds after sending, the app ends the session and marks it for attention (`live.ts:1152`). This happens **even when the order fills later**, and also when it never lands. A fresh quote below the signed minimum ends the session too.

The shipped rows below assume that the policy simply acts again at its next hourly quote. All rows in which an order can take longer than 90 seconds therefore describe an app with the change proposed by the [lifetime study](../smart-lifetime/README.md), not today's app. Those are _mixed_, _limit_ and _ceiling_. Only prompt orders, _floor_ and _one minute_, can fit today's app, and only if they are final within 90 seconds of sending.

## What happened to each lot

Lots are enumerated alone, without other wallets. The half-depth, 50 basis point, replenishing case is shown. All 234 cells of the declared cross are in [summary.json](summary.json). Persistent impact changes no mean by more than 0.0002 XOR.

- **Archived** keeps the simulator's rule: a late order is included and charged.
- **Shipped** drops orders after 414 seconds. _Floor_ puts every recorded move outside the window. _One minute_ includes every order 60 seconds after its quote. _Limit_ includes every order at 414 seconds, the last possible moment. Both assume that a move is equally likely at any time in its hour. _Ceiling_ puts every hourly move inside the window. _Mixed_ is the archived clock with 20% of orders expiring.

_Limit_ combines the worst allowed delay with an average price path. It is not a typical case. Waiting for a block normally takes one or two of them, about 6 to 12 seconds.

### Purchases the policy signed

**Exploratory.** This table was added after the first results. 77 distinct purchases in 38 date-hours and 8 starts, each counted once. In pairs, the first number weights every start equally and the second every lot.

| Delay            | Fits today's app | Mean of starts (without one start) | Starts positive | Mean per lot | Marked, per start / per lot |
| ---------------- | ---------------- | ---------------------------------: | --------------: | -----------: | --------------------------: |
| Archived, mixed  | no               |         **0.059** (0.020 to 0.096) |          6 of 8 |       −0.009 |               0.105 / 0.068 |
| Archived, 1 hour | no               |      **−0.265** (−0.304 to −0.163) |          1 of 8 |       −0.368 |             −0.114 / −0.099 |
| Shipped, floor   | if prompt        |         **0.101** (0.060 to 0.142) |          7 of 8 |        0.038 |               0.132 / 0.089 |
| Shipped, 1 min   | yes              |         **0.094** (0.053 to 0.134) |          7 of 8 |        0.030 |                   0.127 / – |
| Shipped, mixed   | no               |         **0.060** (0.028 to 0.090) |          6 of 8 |        0.000 |               0.092 / 0.055 |
| Shipped, limit   | no               |         **0.053** (0.015 to 0.089) |          5 of 8 |       −0.016 |               0.100 / 0.065 |
| Shipped, ceiling | no               |      **−0.246** (−0.286 to −0.159) |          1 of 8 |       −0.333 |             −0.110 / −0.092 |

"Fits today's app" means that every order can be final within 90 seconds of sending.

| Delay            | Purchase missed | Closed, no failed sale |  One failed |      Two failed |        Unsold | Purchase expired free |
| ---------------- | --------------: | ---------------------: | ----------: | --------------: | ------------: | --------------------: |
| Archived, mixed  |     4.4% / 3.7% |          87.5% / 87.0% | 3.5% / 1.5% | < 0.1% / < 0.1% |   4.6% / 7.8% |                     – |
| Archived, 1 hour |   44.0% / 37.7% |          21.0% / 28.6% | 7.1% / 5.2% |    12.5% / 1.3% | 15.3% / 27.3% |                     – |
| Shipped, floor   |         0% / 0% |          96.9% / 94.8% |     0% / 0% |         0% / 0% |   3.1% / 5.2% |                     – |
| Shipped, 1 min   |     0.7% / 0.6% |          95.3% / 93.5% | 0.6% / 0.3% | < 0.1% / < 0.1% |   3.4% / 5.6% |                     – |
| Shipped, mixed   |     0.7% / 0.6% |          75.6% / 73.7% | 0.5% / 0.2% | < 0.1% / < 0.1% |   3.2% / 5.4% |                   20% |
| Shipped, limit   |     5.1% / 4.3% |          86.1% / 85.8% | 4.0% / 1.7% | < 0.1% / < 0.1% |   4.8% / 8.1% |                     – |
| Shipped, ceiling |   44.0% / 37.7% |          19.3% / 26.0% | 7.9% / 6.5% |    14.8% / 5.2% | 14.0% / 24.7% |                     – |

When shipped, ten-minute and one-hour orders always expire. Nothing is bought, nothing is lost and nothing is earned.

No lot closed after three or more failed sales, except branches below 0.001% in the shipped mixed clock.

The weightings differ because starts have different numbers of purchases. The start with all four unsold lots at the floor holds 16 of the 77 lots, so it counts 21% per lot and 12.5% per start. Equal weights have a weakness too: one start has a single purchase, which alone moves a share by 12.5 points. The 12.5% after two failed one-hour sales is that one lot.

All 150 eligible offers, signed or not, lose in every row and in both weightings: −0.035 XOR per start and −0.082 per lot at the floor, −0.067 and −0.119 at the limit. **Any positive figure above belongs to the policy's own selection, on the starts it was tuned on.**

Mean spendable change by outcome, with starts / distinct end hours. These are lot-weighted, because most starts lack most outcomes:

| Delay            |          Missed | No failed sale |      One failed |     Two failed |         Unsold | Unsold, marked |
| ---------------- | --------------: | -------------: | --------------: | -------------: | -------------: | -------------: |
| Archived, 1 hour | −0.100 (7 / 14) |  0.134 (4 / 6) |  −0.305 (1 / 1) | −0.203 (1 / 1) | −1.283 (3 / 3) |         −0.296 |
| Shipped, limit   | −0.100 (7 / 14) | 0.115 (8 / 39) | −0.034 (5 / 15) |  0.095 (2 / 4) | −1.345 (4 / 4) |         −0.350 |
| Shipped, ceiling | −0.100 (7 / 14) |  0.081 (5 / 7) |  −0.212 (2 / 2) |  0.276 (2 / 2) | −1.284 (3 / 3) |         −0.309 |

An unsold lot costs roughly ten good trades. All four unsold lots at the floor come from one start.

### Every eligible hour

3,300 purchases, 330 hours in each of ten starts, so both weightings agree. These hours overlap heavily, so the ten starts are the evidence. The shipped one-minute row equals the archived one.

| Delay            | Purchase missed | Closed, no failed sale | One failed | Two failed | Unsold | Mean spendable XOR (without one start) | Mean marked XOR | Win in both currencies |
| ---------------- | --------------: | ---------------------: | ---------: | ---------: | -----: | -------------------------------------: | --------------: | ---------------------: |
| Archived, 1 min  |            0.3% |                  61.1% |      0.21% |    < 0.01% |  38.4% |              −0.506 (−0.556 to −0.448) |          −0.189 |                  11.1% |
| Archived, 10 min |            2.9% |                  56.5% |      1.96% |      0.03% |  38.6% |              −0.515 (−0.561 to −0.459) |          −0.195 |                  10.2% |
| Archived, mixed  |            1.7% |                  58.4% |      1.20% |      0.01% |  38.7% |              −0.513 (−0.561 to −0.456) |          −0.192 |                  10.7% |
| Archived, 1 hour |           17.5% |                  27.5% |      7.30% |      0.33% |  47.5% |              −0.644 (−0.686 to −0.597) |          −0.232 |                   4.0% |
| Shipped, floor   |              0% |                  61.6% |          0 |          0 |  38.4% |              −0.505 (−0.556 to −0.447) |          −0.188 |                  11.2% |
| Shipped, limit   |            2.0% |                  58.1% |      1.39% |      0.01% |  38.5% |              −0.511 (−0.559 to −0.455) |          −0.193 |                  10.5% |
| Shipped, ceiling |           17.5% |                  34.4% |      7.39% |      0.33% |  40.4% |              −0.575 (−0.619 to −0.532) |          −0.232 |                   3.9% |

Buying at an arbitrary hour loses about 0.5 XOR even if nothing ever fails. No start is positive in any of the 234 cells. **Removing failures does not create an edge. Entry selection carries the whole result.**

"Closed" does not mean profitable. Of one-hour lots closed without a failed sale, 30% made money. The rest were mostly sold at a loss in the last six hours.

## Does the trade survive?

This table weights lots equally. Profit needed is the share of lots that must end with a profit for the mean to reach zero: L / (g + L), with mean gain g and mean loss L from the same lots. "With one more charge" asks for a mean of one network fee.

| Lots so far                              | Weight | Starts | Mean gain | Mean loss | Ended with a profit | Needed | With one more charge | Mean spendable XOR |
| ---------------------------------------- | -----: | -----: | --------: | --------: | ------------------: | -----: | -------------------: | -----------------: |
| Signed, limit, purchase filled           |   73.7 |      8 |     0.127 |     1.032 |               88.0% |  89.1% |                97.7% |             −0.012 |
| Signed, limit, one failed or more        |    3.6 |      6 |     0.158 |     1.095 |           **21.4%** |  87.4% |                95.3% |             −0.827 |
| Signed, ceiling, one failed or more      |     24 |      5 |     0.368 |     1.016 |               16.7% |  73.4% |                80.7% |             −0.785 |
| Signed, ceiling, two failed or more      |      4 |      2 |     0.436 |     0.203 |               75.0% |  31.8% |                47.5% |              0.276 |
| Signed, archived hour, one or more       |     20 |      4 |         – |     1.016 |                  0% |      – |                    – |             −1.016 |
| Every hour, archived hour, filled        |  2,724 |     10 |     0.102 |     0.866 |               11.1% |  89.5% |                99.8% |             −0.759 |
| Every hour, archived hour, one or more   |    542 |     10 |     0.144 |     0.853 |                5.0% |  85.6% |                95.6% |             −0.803 |
| Every hour, archived hour, two or more   |     94 |      6 |     0.199 |     1.307 |                3.2% |  86.8% |                93.4% |             −1.259 |
| Every hour, archived hour, three or more |     20 |      2 |         – |     1.490 |                  0% |      – |                    – |             −1.490 |

- **After one failed sale:** usually not. Averaged over starts, 30% of signed lots still end with a profit at the limit, 29% at one minute, 20% at the ceiling and none in the archived one-hour case. The mean change is −0.54, −0.54, −0.55 and −0.78 XOR. The one-minute figure rests on half a weighted lot in six starts.
- **After two:** no reliable answer. The favourable signed cell is four lots from two starts, and the wide population shows 3 profitable lots of 94.
- **The full archived ledgers agree.** In the affordable-fee schedules, all lots closed after one failed sale (4 with five wallets, in each book) come from one sale hour of one start, at +0.269 XOR. The only lot closed after two came from one hour of one start, at −0.203 XOR.

At break-even the middle-sized order of 1.090 XOR must return 1.290 XOR, 1.390 after one failed sale and 1.490 after two, before the DAI hurdle. In the one-hour case the median closed lot returned 1.082, 1.141 and 1.305 XOR.

## Are failures independent?

They depend on the market, not on the number of earlier failures.

| One-hour orders, every hour      | Miss rate over lots | Each sale hour once | Sale hours | Starts |
| -------------------------------- | ------------------: | ------------------: | ---------: | -----: |
| First sale                       |       37.4% ± 12.3% |        41.8% ± 6.2% |         91 |     10 |
| After one failed sale            |       28.1% ± 33.8% |       40.9% ± 11.0% |         22 |      7 |
| After two                        |       64.5% ± 46.2% |       37.5% ± 21.9% |          8 |      5 |
| Calm day (range below median)    |         6.0% ± 4.1% |        14.7% ± 4.6% |         34 |      9 |
| Wild day (range above median)    |       66.4% ± 14.9% |        52.3% ± 7.4% |         88 |     10 |
| Offer fell or held in last hour  |         2.4% ± 1.8% |        27.6% ± 9.8% |         29 |     10 |
| Offer jumped more than 5%        |       60.4% ± 14.6% |        53.1% ± 8.1% |         64 |     10 |
| No reserve change for 6–23 hours |                  0% |                  0% |          3 |      2 |

Errors are delete-one-start jackknife errors. The miss chance after a failure is not measurably different from the first attempt. A held-out start is best described by one common probability. Its mean log score per attempt is 0.704, against 0.729 for a shared frailty and 0.778 for a Markov probability. **Neither dependence model beats independence here.** Lower is better. Shipped-limit scores are 0.1708, 0.1712 and 0.1715 in the same order.

Failures still cluster, because volatile hours produce both the tempting offer and the miss. The larger cost comes afterwards:

- 44% of failed one-hour sales never saw another signable offer.
- The median next offer was 53 hours later and 15.5% lower. It was lower 64% of the time. The policy relaxes its target as time runs out, so later acceptable offers can be poor ones.

An offer the policy would sign is slow to arrive in the first place. One-hour lots reach their first signable sale within 24 hours 6% of the time, 72 hours 24% and 168 hours 46%, treating expiry as censoring (Kaplan–Meier). By 168 hours 27.8% had closed with no failed sale, 6.8% after one and 0.3% after two or more (Aalen–Johansen).

## How much of the cost is an artefact?

All of the archived failure charges at one hour, under the shipped rule. But the charge is the small part. Holding hours and unsold shares are per lot.

| Signed purchases, XOR, per start / per lot |   Archived mean |    Shipped mean |        Change | Failed charges removed | Everything else |  Holding hours | Unsold after a fill |
| ------------------------------------------ | --------------: | --------------: | ------------: | ---------------------: | --------------: | -------------: | ------------------: |
| Mixed clock                                |  0.059 / −0.009 |   0.060 / 0.000 | 0.001 / 0.009 |          0.008 / 0.007 |  −0.007 / 0.003 |   54.3 to 59.0 |        8.1% to 6.9% |
| One hour, always expires                   | −0.265 / −0.368 |           0 / 0 | 0.265 / 0.368 |          0.087 / 0.065 |   0.178 / 0.303 |  120.3 to none |       43.8% to none |
| One hour, replaced by the 414-second limit | −0.265 / −0.368 |  0.053 / −0.016 | 0.318 / 0.352 |          0.076 / 0.056 |   0.242 / 0.296 |  120.3 to 55.2 |       43.8% to 8.5% |
| One hour, replaced by the ceiling          | −0.265 / −0.368 | −0.246 / −0.333 | 0.019 / 0.035 |        −0.005 / −0.009 |   0.025 / 0.044 | 120.3 to 124.6 |      43.8% to 39.6% |

- One-hour orders cost signed purchases 0.366 XOR per start (0.405 per lot) against the floor. Only 0.087 (0.065) is failed charges. The other 0.279 (0.340) is the lost sale: longer holding and more unsold DAI.
- With the mixed clock and free expiry, a purchase that lands is worth 0.075 XOR per start (0.000 per lot) instead of 0.101 (0.038) at the floor. Failed charges explain 0.002. Late sales explain most of the rest. **Free expiry does not make lateness free**, even in an app that keeps trading afterwards. The 20% of late orders is an assumption.
- What remains inside 414 seconds lies between no failures and 0.092 XOR of failed charges per start (0.074 per lot). These bounds assume no move that reverses between two recorded books.

The quarter-hour tape of the last start (335 hours, 104 changed quarters) narrows this for that start only. A sale quoted at any quarter missed 4.5% of the time after 15 minutes and 13.2% after an hour (60 and 177 of 1,337 overlapping quotes). A uniform change time predicts 3.3% after 15 minutes. **Even spacing of moves is therefore somewhat optimistic**, while placing every order at 414 seconds is pessimistic. How far these offset each other is unknown.

## Do more wallets add failures?

Yes without a queue, no with one. Archived queue study, 24 mixed schedules per cell, hourly replenishment, five starts with trades:

| Queue        | Wallets | Included orders | Failed purchases, by delay / by a peer | Failed sales, by delay / by a peer | Failure rate |
| ------------ | ------: | --------------: | -------------------------------------: | ---------------------------------: | -----------: |
| Off          |       5 |             929 |                                8 / 118 |                              2 / 5 |        14.3% |
| Off          |      10 |           1,153 |                                4 / 278 |                             3 / 13 |        25.8% |
| One outsider |       5 |           1,033 |                                 4 / 38 |                              8 / 5 |         5.3% |
| One outsider |      10 |           1,110 |                                 0 / 52 |                             2 / 12 |         5.9% |
| On           |       5 |             996 |                                  4 / 0 |                              8 / 0 |         1.2% |
| On           |      10 |           1,037 |                                  0 / 0 |                              4 / 0 |         0.4% |

The lower rate for ten wallets reflects fewer one-hour orders in those schedules (4 against 12), not safety in numbers. Peer failures come from fills on the same book. They are not an artefact of long delays, so the queue stays necessary.

## Forecaster

`hazardForecast` in `scripts/bots/smart-hazard-model.ts` uses only reserves before the quote hour and lots whose full session had ended. The declared test uses 3,300 hours, one-hour orders and equal weight for each of ten starts. Lower is better.

| Forecast             |  Brier | Log score | Beats pooled history | Beats independence | Beats equal odds |
| -------------------- | -----: | --------: | -------------------- | ------------------ | ---------------- |
| State (primary)      | 0.6643 |    1.2891 | no                   | no                 | yes              |
| Markov               | 0.6705 |    1.2984 | no                   | no                 | yes              |
| Frailty              | 0.6702 |    1.2979 | no                   | no                 | yes              |
| Pooled history       | 0.6685 |    1.2802 | –                    | –                  | –                |
| Independent failures | 0.6717 |    1.2862 | –                    | –                  | –                |
| Equal odds           | 0.8000 |    1.6094 | –                    | –                  | –                |

The state form improves the Brier score by 0.004 and worsens the log score by 0.009 against pooled history. It understates one failed sale (forecast 2.5%, observed 7.3%) and overstates unsold lots in the middle of its range (forecast 64%, observed 54%).

On the 150 recorded offers no form beats even equal odds. With its one-hour assumption, **the expected change was negative for every hour and every recorded offer**, including the 23 offers that made money. Used as an entry gate it would stop all trading.

The other delays, depths and books are secondary. In each, the forecaster assumes the delay and depth it is scored on. **They show consistency, not skill:** the same assumptions make the labels and the forecast. The declared test shares this for its one-hour delay. Only the prices are observed.

- **No form beats independence in any of the 24 cells.** The state form also never beats pooled history.
- With the 414-second limit at half depth the state form scores 0.557 and 0.878, against 0.548 and 0.864 for pooled history.
- At full depth and short delays the frailty form beats pooled history by at most 0.0014 Brier. The independent model scores the same, so dependence is not the reason.
- The expected change was positive only at full depth and short delays: at most 46 of 3,300 hours, from two starts, with a realized mean of 0.054 XOR. The pessimistic bound was never positive.

The first run of the shipped cells was wrong and is withdrawn. It scored a forecaster that still assumed one-hour orders.

### Fee ceilings

A ceiling is the highest network charge at which a lot still beats both starting amounts. Lots repeat across schedules: 1,509 signed purchases cover 38 date-hours in 8 starts. The percentages count these repeats, not starts.

Do not compare rates across this report's offer counts:

| Count | What it is                                                                      |
| ----: | ------------------------------------------------------------------------------- |
| 1,951 | Unsigned offers used only to check the enumerator                               |
| 1,509 | Signed purchases of every wallet and schedule, with repeats                     |
|   150 | Distinct eligible offers by start, hour and size, in 107 date-hours of 9 starts |
|    77 | Those of the 150 that at least one wallet signed, in 38 date-hours of 8 starts  |
|    73 | Those of the 150 that nobody signed                                             |

| Forecast                                 | Predicted to cover the charge | Of those, did | All lots that did |
| ---------------------------------------- | ----------------------------: | ------------: | ----------------: |
| Archived price levels                    |                  264 of 1,509 |     100 (38%) |         691 (46%) |
| Archived price levels, one extra failure |                  156 of 1,509 |             0 |         182 (12%) |
| Own-price lots                           |                    0 of 1,509 |             – |         691 (46%) |

The archived ceiling was a worse guide than the base rate. Of 73 unsigned purchases enumerated with one-hour orders, one would have covered the charge, and no forecast flagged it.

## Calling the forecaster

```ts
import { hazardForecast, HazardModel, STRESS } from './smart-hazard-model';

const f = hazardForecast(
  [{ start, xs, ts }], // hourly reserves ending before the quote hour, one entry per contiguous panel
  { at, pool, gross, timeLeftMs, available } // quote time, quoted reserves, XOR to spend, time and network budget left
);
if (f.ready) {
  f.rates; // missed, closed0, closed1, closed2 (two or more), open
  f.expected; // bigint, mean spendable change in base units
  f.pessimistic; // bigint, without the best training day and with one further charge
}
```

It refuses with `expiry` below five hours, `budget` below two charges and `history` below 49 matured lots. `HazardModel.forecast` can be reused for many quotes and any mix of delays since the correction of 22 December. **Before it, a reused model gave two delays that differ only in `expires` the same labels.** Discard results that reused one model across `SHIPPED.mixed` and `SHIPPED.half`. `STRESS` is one hour. Pass `{ ...STRESS, delay: SHIPPED.minute }` for orders that land after a minute, or `SHIPPED.limit` for the last possible moment. With `expires`, rates describe purchases that land. Use the rates as a stress description, not as a gate.

## Checks

- The enumerator matches `passage` at every tested origin and `isolatedCycle` on 1,951 recorded unsigned offers, with identical cash, wins and failures.
- All 17,433 hourly-book receipts in three archives follow from their signed terms.
- Archived first lots of the 24 fixed-delay schedules were compared with the enumerated policy rule. In the one-hour schedules every departure is a queue refusal. Elsewhere the causes are queue refusals, a peer's fill on the same book, a one-hour shift from the rotating quote time, and 10 unexplained lots of 368. The engine's optional wait after a miss, partial sales and later lots are not modelled.
- The matched one-hour cell reproduces the declared test exactly.
- Every section was produced at least twice, with byte-identical output. The corrected cache key changes no section: the two that reuse a model were rerun with it, and the others use a new model per cell or none.
- [correction.json](correction.json) repeats every per-lot figure of `summary.json` exactly and equals the verifier's own one-minute run.
- 62 focused tests pass. ESLint and Prettier are clean, except for the generated JSON files. TypeScript reports the same 370 diagnostics as before, none in these files.
- The logs of paths read by the report runs contain no protected file. ESLint, Prettier and TypeScript ran on this study's files without the guard before the correction, and with it since.

## Corrections after independent verification

22 December 2026, after the [verification](../smart-viability/verification.md). [experiments.md](experiments.md#response-to-independent-verification) shows every old and new sentence.

| Finding | What changed here                                                                                                                                                                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | Signed-purchase figures now lead with one weight per start. The 414-second case is +0.053 XOR per start and −0.016 per lot, so it is not a loss                                                   |
| 2       | That case puts every order at the last possible moment and is no longer called central. The one-minute reading is added: +0.094 per start, +0.030 per lot. The conclusion is a range, not a value |
| 5       | Rows with orders slower than 90 seconds need an app that keeps trading. Today's app ends the session, even if the order fills later                                                               |
| 11      | The label cache ignored `expires`. Fixed, with a regression test. No published number changes                                                                                                     |
| 14      | The signed-purchase table was added after the first results and is marked exploratory. The hash file proves only the final state                                                                  |
| 16      | 414 seconds is nominal. At about 6.8 seconds per block the path takes about 465 seconds. The verifier's 435 covers the era without the 30 seconds before sending                                  |
| 22      | The caveat that secondary forecasts show consistency, not skill, now stands beside them                                                                                                           |
| Table   | Denominators and filters are named for paid failures, late orders and offers                                                                                                                      |

`summary.json` and `protocol.sha256` are unchanged. No rule, threshold or population changed.

## Limits

- Ten starts, eight with a signed purchase. All development data, and the policy was tuned on it.
- Hourly books cannot identify failures inside 414 seconds. A measurement needs block-level reserves or real receipts.
- 414 seconds is nominal. Slower blocks lengthen the window. The era starts at a block that is already finalized, which shortens it.
- The mixed clock is treated as independent between orders. The archived clock shares slow periods for six hours, so real lateness would cluster.
- Isolated lots ignore how one wallet's outcome changes what its peers do.
- Whether a sale from an account holding less than one charge would be rejected without a fee is untested. It is not assumed.

## What to do next

1. **Measure real delay and failure.** Record quote time, inclusion block and reserves for every order. This settles the question above. Nothing in the archives can.
2. **Replay with the shipped order life** as a new frozen experiment: no charge and no fill after the signed era. The existing gates stay as they are.
3. **Let a session continue** after a late fill, a free expiry or a worse requote, once the order is proven filled, or absent with its era passed. Without this, no row slower than 90 seconds is reachable.
4. **Treat the first failed sale as a warning.** It marks a volatile hour, and most lots do not recover.

## Reproduce

```sh
for s in population quarter archived archivedFirst shipped crossPolicy crossFirst forecast \
  forecastArchived forecastShipped ledger offers offerDelays; do
  node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/smart-hazard-report.ts $s > DIR/$s.json
done
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/smart-hazard-report.ts join DIR \
  > docs/reports/smart-hazard/summary.json
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/smart-hazard-correction.ts \
  > docs/reports/smart-hazard/correction.json
```

**What was fixed before results, and what was not**

- **Before:** the analysis of every hour, the dependence tests, the forecaster and its declared test (11:35 UTC), and the shipped order life (11:49).
- **After the first results:** the table of signed purchases under each delay (12:11), the repaired secondary forecasts (12:27), and the start-weighted and one-minute figures (after the verification). The headline on signed purchases rests on these and is **exploratory**.
- **What the files prove:** less than that. `protocol.sha256` was first written at 11:57 and overwritten at 12:16 and 12:28, after results. It shows the final scored state only. The earlier hashes are in [experiments.md](experiments.md), from my own log, and nobody else can confirm them.

[experiments.md](experiments.md) lists every run.
