# Telemetry

What to record, why, and how much of it is enough. Corrected on 23 December 2026, see [the end](#corrections-after-independent-verification). The format is enforced by [`smart-prospect-ledger.ts`](../../../scripts/bots/smart-prospect-ledger.ts). Sample sizes are in [summary.json](summary.json) under `mechanics`.

**Priority: first quote-to-inclusion delay, then missed limits within the order life, then why sessions stop.**

## Rules

- **Nothing before the owner allows it**, and no XOR/DAI observation inside a reserved interval. The validator knows the program's reserve, demands it in the configuration as well, and also rejects history that touches it.
- **Owner's machines only.** Polkaswap is a static site without a server. No user of the app is measured, and this design adds no reporting to the app.
- **No account data.** There is no field for an address, account, transaction hash, block hash, nonce or free text, and unknown fields are rejected. `session` and `offer` are labels made up by the study.
- **Real orders are identifiable even so.** The chain carries few transactions, about 53 a day in the [architecture study](../smart-architecture/README.md), so a block number and an amount point to one account. Use one dedicated owner account. Keep that ledger private. Publish only durations, counts, rates and block offsets.
- **Every hour counts, also the empty ones.** A `tick` states how many offers were eligible. Without it, a gap in the recording looks like a quiet market.
- **Observed and simulated never mix.** Each receipt says `observed` or `simulated`. A simulated one names its frozen model. An observed one needs all steps of a real order.

Times are UTC milliseconds. Amounts are integer strings in base units (18 decimals). `at` is when something happened, `recordedAt` when it was written. `previous` is the SHA-256 of the line before.

## Records

| Record    | Fields besides `at`, `recordedAt`, `previous`                                                                                                                    | When                                                                                                                           |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `freeze`  | `protocol`, `comparator`, `challenger`, `ideas`                                                                                                                  | Once, as the first line                                                                                                        |
| `start`   | `start`, `historyFrom` (502 hours before `at`), `approved`, `reason` (`rule`, `recorder` or `runtime`)                                                           | Every scheduled start. A refusal within 30 seconds of the launch                                                               |
| `book`    | `block`, `phase` (best or finalized), `x`, `t` (XOR and DAI reserves), `swaps` (count in that block)                                                             | Every block. At least from 5 blocks before a quote to 70 after it                                                              |
| `tick`    | `start`, `hour` (0 to 335), `eligible`, `missedBlocks`                                                                                                           | Every hour of an approved start, within an hour after it. Later only as a missed hour                                          |
| `offer`   | `start`, `offer`, `session`, `arm`, `liquidity` (hourly, persistent or live), `side`, `block`, `input`, `output`, `minimum`, `decision` (take or skip), `reason` | Every eligible quote, taken or not, on a book of the last 30 seconds. Written within 30 seconds and before its outcome         |
| `step`    | `offer`, `stage`, `block`, `scanned`                                                                                                                             | Real orders only (`liquidity: live`), at each stage                                                                            |
| `receipt` | `offer`, `branch`, `model`, `status`, `charge`, `output`, `adverseBps`                                                                                           | One per offer, and one per model if simulated. `at` is the end of the order: for a simulated one the quote time plus its delay |
| `stop`    | `start`, `session`, `cause`, `unresolved`, `blockedBots`, `resumed`                                                                                              | Whenever a session ends or needs attention, within 30 seconds                                                                  |
| `score`   | `start`, `liquidity`, `sessions`, `comparator`, `challenger`                                                                                                     | After the start's horizon, once per book                                                                                       |
| `void`    | `start`, `reason` (`gap` or `ended`)                                                                                                                             | Instead of a score: too many missed hours (the start is lost and counts against both claims), or the study closes              |
| `close`   | `records`, `starts`, `scored`, `voided`                                                                                                                          | Once, as the last line                                                                                                         |

**Stages:** `prepared`, `signed`, `requoted`, then `refused` (requote below the minimum, not sent) or `broadcast`, then `included`, `expired` or `dropped`, and `finalized`. The delays are the differences between their times. For `signed`, `block` is the birth block of the era. The app's own `signedAtBlock` is a separate read and can differ.

**Skip reasons:** `confirm`, `queue`, `cash`, `fee`, `impact`, `time`, `forecast`, `rule`, `other`.

**Stop causes:** `requote`, `timeout` (the app's 90-second wait for finality), `context` (quote older than 30 s or changed), `funds`, `fee` (budget), `chain` (connection or network), `receipt`, `hidden` (tab in background), `user`, `end`, `other`.

## What the validator checks

`checkLedger` reports problems. An empty list means that the file may be used. Its configuration is frozen with the protocol: reserved intervals, first launch, number of scheduled launches, sessions per start, settlement model and the largest possible loss of a session.

- **Scores equal receipts.** For each start, book and arm: sale proceeds minus purchases minus charges, over the taken offers as settled by the frozen model, to the last base unit. Skipped offers and other models never count. No session may lose more than the possible maximum.
- **Every scheduled start is there.** Launches must fall exactly on the schedule. An approved start that is still open 48 hours after its horizon is a problem. It needs scores in both books, in calendar order, or a `void`. The reason `gap` is accepted only with more than 24 missed hours, and then a score is refused.
- **Decisions come before their results.** Refusals, offers and stops must be in the file within 30 seconds. That is the age at which the shipped app refuses to send a quote. A simulated outcome must lie after the moment its offer was written. An hour counted more than an hour late must be a missed one.
- **Times fit an order.** An offer rests on a book first seen at most 30 seconds earlier. Recording the block again when it is final does not renew it. Under the scored model an outcome comes at most 414 seconds after the offer, also if the protocol freezes a shorter life. Other models, such as the archived one-hour rule, may take longer because they never make a score.
- **Nobody sells what has not arrived.** A sale needs DAI from purchases of the same session, book and arm that were filled before it and whose receipts stand above it in the file. DAI on offer is not free until that sale has failed.
- **Nobody can drop a start.** `gap` keeps it in the tests: `studyStreams` hands it to the verdict as lost. `ended` closes the study: after it only another `ended` or `close` is valid. It must be written before the start's horizon, because from then on the result is known.
- **The history is complete.** Each launch declares exactly 502 hours of closes. None may be reserved.
- **The end is there.** An open file needs its number of lines and the digest of its last line from elsewhere. A finished file needs `close` with matching counts.
- **The reserve is protected** even if the configuration leaves it out, and leaving it out is a problem of its own.

It cannot see whether a launch approval, a missed block, a quote or the reserves of its book were recorded truthfully. `recordedAt` is the recorder's own statement. Only notes of the file's length and digest that were made elsewhere at the time, at least daily, can prove it. It cannot recognize a file that was rewritten as a whole, unless the declared tail was kept out of the writer's reach.

## What each field answers

**All sizes are for exact two-sided 95% intervals.** "Clean" means without a single event. One-sided limits need fewer clean observations: 9 instead of 11 for 30%, 14 instead of 17 for 20%, 59 instead of 72 for 5%, 149 instead of 183 for 2%, 299 instead of 368 for 1%.

**All assume independent observations, and failures come in clusters.** Spread them over at least 14 days. If delays cluster as strongly as hourly prices do within one start, refuting 20% takes 27 clean orders and refuting 30% takes 14.

| Field                                                      | Open quantity                                                                                               | Useful amount                                                                                                                                                        |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`offer.at` to `step.included`**                          | Share of orders that outlive 414 s (the replay draws 20%) or 126 s (30%)                                    | 17 and 11 clean orders refute those shares. 183 show less than 2%, 368 less than 1%                                                                                  |
| `prepared`, `signed`, `broadcast`, `included`, `finalized` | Where the time goes: wallet, app, network or finality                                                       | 112 orders: median known within ±10 percentage points. 214: 90th percentile within ±5                                                                                |
| `step.expired`, `scanned`                                  | Expiries, proven by reading all 63 possible blocks                                                          | Every case. 1,148 orders for 2% within ±1 point, 391 within ±2                                                                                                       |
| `book.x`, `book.t` after a quote                           | Would the minimum of a purchase and of a sale have held 1, 5, 15, 20 or 63 blocks later? Two separate rates | 502 hourly quotes per side. Clustering makes them worth about 36 to 45 independent ones, which know 5% only as about 1 to 17%. If they were independent: 3.2 to 7.3% |
| The same at `offer` records                                | Missed purchases and missed sales when the reference wants to trade                                         | 122 clean distinct hours show less than 3%, about 11 approved starts. Break-even depends on both sides: [README](README.md#what-is-faster)                           |
| `receipt.charge` with `missed`                             | Is a missed limit charged in full?                                                                          | One per side confirms the rule. 72 clean orders show a failure share below 5%                                                                                        |
| `receipt.adverseBps`                                       | How far the price moved when an order failed                                                                | Every failure. About 100 for a distribution, which may take years                                                                                                    |
| `step.refused`                                             | Orders stopped for free by the requote after signing                                                        | 144 signatures for 5% within ±5 points                                                                                                                               |
| `offer.decision`, `reason`                                 | Results of offers that were skipped (selective labels)                                                      | All of them. 150 offers gave 107 distinct hours in the archive, and only 77 were signed                                                                              |
| `tick.eligible`                                            | How rare opportunities are                                                                                  | All hours. Expect about 11 distinct hours per approved start                                                                                                         |
| `stop.cause`                                               | How often automation ends for attention, and why                                                            | 72 sessions without a stop show a rate below 5%, 183 below 2%                                                                                                        |
| `stop.unresolved`, `blockedBots`                           | Orders without a proven end, which block all bots of the account                                            | Every case. One is enough to show the defect                                                                                                                         |
| `book.swaps` with the reserve change                       | Do other traders move or refill the pool between our orders?                                                | All blocks. Decides between the hourly and persistent book. A daily share is known within about ±13 points after 60 days                                             |
| `book.block`, `book.at`                                    | Block time, gaps and stalls, which set the real length of 64 blocks                                         | 14,400 blocks a day. One stall matters more than any average, so count days: 72 without one show less than 5%                                                        |

## Notes on cause and effect

**Shadow quotes measure the price, not the order.** Take one purchase and one sale quote per hour and never pool them: a missed sale costs about three to seven times as much as a missed purchase. They follow from the `book` records and need no records of their own. An unsigned quote shows whether the limit would have held. It cannot show wallet, network or inclusion delays. Combine it with the measured delays by the rule frozen in the protocol.

**Skipped offers matter most.** Signed orders are a selection. In the [hazard study](../smart-hazard/README.md), with the shipped order life and mixed delays, signed purchases averaged 0.000 XOR per lot and all eligible ones −0.105. A model trained or judged on signed orders alone would miss that.

**An order that never lands is the worst case today.** After 90 s the app raises `bots.errors.pending`, ends the session and sets the bot to `attention`. The order stays `submitted`, nothing resolves it, and every live bot of that account is refused new orders ([lifetime study](../smart-lifetime/README.md#today-an-order-that-never-lands-stops-trading-for-good)). An order that fills after 90 s also ends the session. Record `cause: timeout`, `unresolved: true` and the number of blocked bots, and follow the order until `included` or `expired`.

**What real orders cost.** One swap costs 0.100021 XOR on the network. 17 swaps cost 1.7 XOR, 183 cost 18.3 and 368 cost 36.8, plus the pool fee and price risk. A cheaper transaction type could time the network without trading. Whether the runtime allows a suitable one, and at what fee, is unverified.

## Corrections after independent verification

23 December 2026. Reasons and evidence: [log](experiments.md#response-to-independent-verification).

| Finding | Before                                                                                             | Now                                                                                       |
| ------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 25      | Orders beyond 126 s: 33%                                                                           | 30% of the delays the replay draws. One third was the share among the fills that resulted |
| 25      | 14 and 8 orders refute 20% and 30%                                                                 | 17 and 11, two-sided. One-sided it is 14 and 9. Eight was too few either way              |
| 25      | 59, 149 and 299 clean observations, one-sided, next to two-sided sizes                             | 72, 183 and 368, all two-sided                                                            |
| 4       | Break-even at 3.1% missed purchases                                                                | A line for purchases and sales together. Both sides are recorded                          |
| 4       | 502 quotes know 5% as 3.2 to 7.3%                                                                  | Only if they were independent. Clustered, about 1 to 17%                                  |
| 9       | Scores, missing starts, history length, the end of the file and an absent reserve were not checked | All checked. `offer` has a `liquidity` field, and `void` and `close` are new records      |

## Corrections after the second pass

23 December 2026. Reasons: [log](experiments.md#response-to-the-second-pass).

| Finding | First correction                                               | Now                                                                   |
| ------- | -------------------------------------------------------------- | --------------------------------------------------------------------- |
| 27      | A purchase of hour 5 could be written down in hour 201         | Rejected. 30 seconds for each decision, and always before its outcome |
| 27      | A start could be given up as `ended` and the study could go on | Rejected. Only the end of the file may follow                         |
| 27      | A `gap` took a start out of the tests                          | The start counts as lost in both                                      |
| 27      | Free text label as the reason of a refusal, within an hour     | Three reasons, within 30 seconds                                      |

## Corrections after the third pass

23 December 2026. Reasons: [log](experiments.md#response-to-the-third-pass).

| Finding | Second correction                                             | Now                                                                |
| ------- | ------------------------------------------------------------- | ------------------------------------------------------------------ |
| 42      | An offer needed a book, of any age                            | A book first seen at most 30 seconds earlier                       |
| 42      | An outcome could come any time after its offer                | Within 414 seconds under the scored model                          |
| 42      | Sales were compared with purchases only when they were filled | Compared when they are offered, and only with DAI that has arrived |
| 42      | A late `ended` passed if it claimed an earlier time           | The time of writing decides                                        |
