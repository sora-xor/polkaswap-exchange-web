# Evidence that could decide it

SORA v2 · XOR/DAI · Study design · 22 December 2026, corrected 23 December · [Protocol template](protocol-template.md) · [Telemetry](telemetry.md) · [Local-chain tests](chain-tests.md) · [Experiments](experiments.md) · [Numbers](summary.json)

**Profit data can rule this edge out, but cannot confirm it in any useful time. Order timing can be settled in weeks, and it may already show that there is no edge.**

- **To confirm:** if the reference really earns its development gain, the test below needs about 298 approved 14-day starts, or 16 years. The gain is small, 0.036 XOR per session, and the rules allow a session to lose 3.08. A few rare losses could cancel it, and only a long record rules them out. With that largest loss and that gain, no valid test reaches 80% power in fewer than 239 starts.
- **To dismiss:** about 54 approved starts, or 2.9 years, if there is no true gain, and 20 starts if the policy loses as much as it was hoped to earn.

So the order is: local-chain tests now, then three weeks of passive recording, then a paper study only if the first two leave something to test and the owner would act on a dismissal.

The first version of this page promised a confirmation in 57 starts. That was wrong. See the corrections of the [first](#corrections-after-independent-verification), [second](#corrections-after-the-second-pass) and [third](#corrections-after-the-third-pass) verification.

Nothing here was observed. No market, chain or price data was requested, and no policy was scored. All numbers come from published development summaries of ten approved starts, on panels that at least 140 policy arms have used. With that many, even a policy that won all ten starts would reach only p = 1/1,024, or about 0.137 after correction ([registry](../smart-viability/registry.md)). The numbers are guesses for planning, not estimates of future profit.

## Recommended design

| Stage                | What                                                                                                | Earliest          | Can end the program?                                             |
| -------------------- | --------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------- |
| 0. Local chain       | [Five tests](chain-tests.md) of expiry, free misses, fees and batches. App timing on a private node | now               | No, but it fixes what an order can cost                          |
| 1. Passive recording | Every block's pool reserves and unsigned shadow quotes, purchase and sale. No orders                | after the reserve | Only in an extreme case. It is an alarm and not a test of profit |
| 2. Paper study       | Frozen reference and at most one challenger, one value per 14-day start and book                    | 502 h after that  | Yes, by dismissal. A confirmation is out of reach                |
| 3. Small live test   | Real orders from one owner account                                                                  | separate decision | Not designed here. It needs its own authorization                |

**Start stage 2 with the reference against doing nothing.** No challenger has passed the gates, so this is the open question, and it costs the same time as any other.

## When may observation begin?

The reserved interval ends on 14 January 2027 at 16:00 UTC. This program treats every XOR/DAI observation after 16 December 2026 at 06:00 UTC as off limits. The owner decides between these:

| Option                                            | First launch           | What it needs from the owner                                                                                                                                      |
| ------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Wait, then collect fresh history** (advised) | 4 Feb 2027, 15:00 UTC  | Permission for read-only capture from 14 Jan, after 16:00 UTC. Confirmation that no sibling trial reserves later hours                                            |
| B. Reuse reserved closes as history               | 14 Jan 2027, 17:00 UTC | Everything in A. Also: score v22 first, then unseal its closes as input. The study would then start on hours whose v22 result is known                            |
| C. Capture blind during the reserve               | 14 Jan 2027, 17:00 UTC | An explicit exception to the reserve, plus custody by someone who cannot read the data. **Not advised**: it saves three weeks and risks the one untouched holdout |
| D. Mechanics only, before the reserve ends        | now                    | Nothing for a private chain. Timing on the public network without XOR/DAI data still needs permission, because this program makes no network request              |

Option A needs 502 completed hourly closes before the first launch, and stage 1 uses the same three weeks. A and D fit together. Other XOR pools are not a way around the reserve: they reveal the direction of XOR.

Freeze and hash the protocol before anyone opens the v22 result. Otherwise that result can influence the choice of challenger.

## The sequential test

One approved start gives one number per liquidity book: `D`, the challenger's mean spendable XOR per approved wallet session minus the comparator's, over all wallets, seeds and depths. Two claims are tested after every start. The endpoint is spendable XOR: unsold DAI counts as zero.

```
Gain         G(n) = Π (1 + D_i / B)                                         B = 3.0804 XOR
Dismissal    L(n) = average over s in {1/4, 1/2, 3/4, 1} of
                    Π (1 + s · (m − min(D_i, U)) / (U − m))                 m = 0.036, U = 0.25 XOR
```

- **`better`:** `G ≥ 20` in every book at the same look, and against doing nothing as well if the comparator trades.
- **`dismissed`:** the average of `L` over the two books is at least 20. Twenty in both books is enough, and so is 40 in one.

**`B` is the most a session can lose, so no loss is cut.** It follows from the shipped rules:

1. A purchase must leave at least 87.2% of the wallet's peak after its fee, and the peak is never below the starting 10 XOR ([`frontier-order.ts`](../../../src/features/bot-trading/frontier-order.ts)). So a wallet holds at least 8.72 XOR after its **last** purchase, whatever happened before. That is a loss of at most 1.28.
2. Only one lot is open at a time. After that purchase, sales add XOR or fail.
3. The allowance of 2 XOR fits 19 charges of 0.100021 XOR. At least one was paid by then, so at most 18 can follow: 1.80.

Together that is 3.0804 XOR, rounded up in the last digit. The worst single session in the archive lost 1.28, and the worst start 0.12 per session.

**A start that is lost still counts.** If an approved start ends without a result, because more than 24 hours of recording are missing, each test takes the value that is worst for its own claim: −`B` in `G`, +`U` in `L`. Both statistics are then at most what the true result would have given, at every look. So the guarantee below holds whatever the reason was, even if somebody stopped the recorder because the start went badly. No single value would do: −`B` in `L` would multiply the evidence for a dismissal by ten.

**What is guaranteed.** For each claim, the chance of ever making it falsely is at most 5%, however often the result is looked at and whenever the study stops. The average may move with the market, starts may depend on earlier starts, and no distribution is assumed.

- `better` is false if the average expected `D` is zero or less in any stream.
- `dismissed` is false if the average expected gain, counted up to `U` per start, is at least `m` in **both** books.
- Both averages run over all approved starts up to the look. None may be left out.

**Why.** Let `y_i ≥ −1` be the bracket without its stake and `μ_i` its mean given all earlier starts. The product of `(1 + s·y_i)/(1 + s·μ_i)` is a nonnegative martingale that starts at 1. Because `1 + u ≤ e^u`, the statistic is at most that martingale whenever the average of the `μ_i` is at most zero. An average of such statistics is bounded by an average of martingales, which is again one. Ville's inequality bounds the chance that it ever reaches 20 by 1/20.

**What it rests on:**

- The replay obeys the cash floor and the fee allowance, and the network fee stays above 0.1 XOR. Below that a 20th charge would fit. A loss beyond `B` against doing nothing means that the bound or the replay is wrong, and the study ends without a claim. The validator checks every session.
- Against a **trading** comparator, `D` can also fall below `−B` because the comparator had a windfall. The study then ends without a claim, and the wording of any claim must name this exception.
- Gains above 0.25 XOR per session count as 0.25 in the dismissal test only. So a policy that lives on rare huge gains could be dismissed. No published start exceeds 0.198.
- `B`, `U`, `m`, the stakes and the horizon are fixed before the first start.
- Launch approval depends only on earlier prices and is the same for both arms. A refusal must be written down within 30 seconds of the launch. Refused starts are listed but not scored.
- One challenger per protocol. A second one needs its own share of the 5%, fixed in advance.

**Simulated error rates.** 20,000 studies per case, watched after every start. The claim is false in every case. The simulation error is about 0.15 points at 5%.

| Case                                                                   | Within 57 starts | Within 3,000 starts | First version, 57 starts |
| ---------------------------------------------------------------------- | ---------------: | ------------------: | -----------------------: |
| `better`: gains 0.05, loses 1.2 XOR in 4% of starts (verifier)         |               0% |                5.2% |                  **41%** |
| `better`: gains 0.036, loses 1.164 XOR in 3% of starts (verifier)      |               0% |                4.7% |                  **40%** |
| `better`: gains 0.06, loses 1.14 XOR in 5% of starts (verifier)        |               0% |                5.0% |                      38% |
| `better`: gains 0.1, loses 0.9 XOR in 10% of starts (verifier)         |               0% |                4.9% |                      28% |
| `better`: gains 0.036, loses the full 3.08 XOR in 1.1% of starts       |               0% |                5.2% |                        – |
| `better`: published starts shifted to a mean of zero, both books       |               0% |                0.2% |                        – |
| `dismissed`: both books gain exactly `m`, independent of each other    |             2.7% |                3.4% |          6.4% (verifier) |
| `dismissed`: both books gain exactly `m` and share 90% of their values |             3.1% |                3.8% |          5.1% (verifier) |
| `dismissed`: published starts shifted to a mean of `m`                 |             1.5% |                4.4% |                        – |

The first five cases use the whole 5%, as they should: the test gives nothing away against such a policy.

**Starts given up halfway.** Here somebody watches the first half of every start and drops it if that suits the claim. Both claims are false.

| Claim       | What becomes of a dropped start | Within 57 starts | Within 3,000 starts |
| ----------- | ------------------------------- | ---------------: | ------------------: |
| `better`    | It is left out                  |          **99%** |                100% |
| `better`    | It counts as −`B` (this design) |            0.03% |               0.03% |
| `dismissed` | It counts as −`B`               |          **62%** |                100% |
| `dismissed` | It counts as +`U` (this design) |             1.8% |                2.1% |

**How few starts could any valid test need?** Take a policy that gains `g` in every start and one that differs only by losing `B` in a share `g/(g + B)` of them, so that its mean is zero. In `n` starts the second shows no loss with chance `(1 − share)^n`. A test that confirms the first with 80% power must be wrong about the second in at most 5% of studies. That forces `n ≥ ln 16 / ln(1 + g/B)`.

- For a gain of 0.036 XOR, a largest loss of 3.08 XOR and 80% power, that is **239 starts**. Every such number on this page holds only for the gain, the loss and the power next to it.
- It binds every test that errs in at most 5% of studies for all policies within the loss bound. A test that assumes more can be shorter, and the assumption then carries the result.
- A t-test assumes such losses away. It would confirm the 3% case above in about 31% of studies of 38 starts.

**Sources.** The product is the betting construction of [Waudby-Smith and Ramdas](https://arxiv.org/abs/2010.09686). The average null follows [Choe and Ramdas, Operations Research 72(4), 2024](https://doi.org/10.1287/opre.2021.0792), Theorem 3. The short arguments above are mine. The independent verification confirmed the first one for the earlier version of the test. Its second pass confirmed the two-book average, the value of `B` and the lower limit. The rule for lost starts is new and has had no outside review.

## How long it takes

80% power, 5% one-sided. "Starts" are approved 14-day starts. Ten of 14 launches were approved, so a year holds about 18.6. The interval for that share is 42% to 92%, which alone moves every duration by −22% to +70%.

**Confirming a gain in both books**

| Effect, XOR per approved session                       |          Mean |        Spread |        **This test** | Fewest for any valid test at this gain, largest loss 3.08 | t-test, if rare losses are impossible |
| ------------------------------------------------------ | ------------: | ------------: | -------------------: | --------------------------------------------------------: | ------------------------------------: |
| Reference against doing nothing                        | 0.036 / 0.037 | 0.087 / 0.073 | **298 starts, 16 y** |                                          239 starts, 13 y |                      38 starts, 2.0 y |
| Challenger that adds half of the reference's gain      |         0.018 | 0.087 / 0.073 |     635 starts, 34 y |                                          475 starts, 25 y |                     144 starts, 7.7 y |
| Order life: no order expires, against 414 s            | 0.013 / 0.014 | 0.027 / 0.029 |     754 starts, 40 y |                                          651 starts, 35 y |                      28 starts, 1.5 y |
| Same, against 126 s                                    | 0.030 / 0.026 | 0.047 / 0.039 |     377 starts, 20 y |                                          325 starts, 17 y |                      17 starts, 0.9 y |
| Prices inside the order life: best against middle case |         0.019 |         0.021 |     514 starts, 28 y |                                          456 starts, 24 y |                      10 starts, 0.5 y |
| Same, best against worst case                          |         0.131 |         0.145 |     82 starts, 4.4 y |                                          67 starts, 3.6 y |                      10 starts, 0.5 y |
| `cycle` rule, as measured                              | 0.002 / 0.006 | 0.007 / 0.022 |      more than 3,000 |                                                     4,000 |                      80 starts, 4.3 y |

- Two values are the hourly and the persistent book. The t-test column shows the slower book.
- **The first row also stands for a challenger that doubles the reference**, if its extra gain varies between starts as the reference's own gain does.
- **The development gain itself is not established.** The ten starts put the hourly mean between −0.026 and +0.098 XOR (95%, t-interval). Seven of them traded at all. On the scale of the test above they give evidence of 1.1, where 20 is needed.
- **The spread is poorly known.** Ten starts put it between 0.69 and 1.83 times the estimate. For the t-test of the first row that means 19 to 121 starts. This test hardly depends on it: the worst loss sets its length.
- **Order life** uses the per-start differences of the [lifetime study](../smart-lifetime/README.md). They follow from its assumed delays, not from measured ones.
- **Prices inside the order life** multiplies the per-lot results of the [hazard study](../smart-hazard/README.md) by 0.354 included purchases per approved session. The spread covers only the number of purchases.
- Smaller lots shrink the gain as much as the loss, and the charges not at all, so they do not help.

**Two other readings, as analysis only.** The endpoint stays spendable XOR.

| Reading                                | Largest loss |  Gain |         This test | Fewest for any valid test, 80% power |
| -------------------------------------- | -----------: | ----: | ----------------: | -----------------------------------: |
| Failed sales could never cost anything |         1.28 | 0.036 | 138 starts, 7.4 y |                    100 starts, 5.4 y |
| Marked wealth, unsold DAI at its price |         3.08 | 0.048 |  214 starts, 11 y |                    181 starts, 9.7 y |

For marked wealth the loss bound stays, because no rule limits how far the price of XOR in DAI can rise, and a lot could lose almost all its value. Only the development gain is larger.

**Dismissing the reference**, against doing nothing, with `m` = 0.036 XOR:

| Approved starts                                      | 13  | 19  | 26  | 38   | 54   | 65   | 78   |
| ---------------------------------------------------- | --- | --- | --- | ---- | ---- | ---- | ---- |
| About, in calendar years                             | 0.7 | 1.0 | 1.4 | 2.0  | 2.9  | 3.5  | 4.2  |
| Chance if there is no true gain, spread as published | 2%  | 13% | 31% | 58%  | 80%  | 89%  | 95%  |
| Chance if it loses 0.036 XOR per session             | 34% | 78% | 96% | >99% | >99% | >99% | >99% |

A challenger that never acts differently from its comparator is dismissed after 26 starts.

**A lost start is expensive.** One raises the 54 starts to 80, and the 26 to 47. It also ends every chance of the claim `better`, since a loss of 3.08 XOR in every wallet cannot be excluded. Two independent recorders are worth their cost.

**What an undismissed study would mean:** little. The mean and its spread may be reported as a description. They are not a claim, because a rare loss may simply not have happened yet. After `n` starts without one, a rate of up to about `3/n` per start remains possible (one-sided 95%), and 1.1% of starts with the worst loss would already cancel the gain.

## What is faster

Counts of clean observations are for exact two-sided 95% intervals and independent observations.

The mechanics of orders decide more per week than profit does, because every hour, block or order counts and not only every fortnight.

| Question                                                              | Measurement                                                       | Observations for a useful answer                                                                    | Time                          |
| --------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------- |
| **Do real orders take longer than 414 s?** The replay assumes 20%     | Quote to inclusion, real orders                                   | 17 in time refute 20%, or 27 if delays cluster like prices. 183 show less than 2%, 368 less than 1% | days, once authorized         |
| How often does the price pass the signed limit within the order life? | Hourly shadow quotes for purchase and sale, read after each block | 502 per side, worth about 36 to 45 independent ones                                                 | 3 weeks, no orders            |
| The same at hours when the reference would buy                        | Shadow quotes at eligible offers                                  | 122 distinct hours without a miss show less than 3%                                                 | 11 approved starts of stage 2 |
| Does an expired or impossible order really cost nothing?              | Private chain                                                     | one clean run per case, repeated three times                                                        | days                          |

**Delay comes first.** In the lifetime study the whole loss from 65.0 to 41.3 XOR comes from the assumed 20% of delays beyond 414 s. That is about 1.2 XOR per percentage point if it scales evenly. With delays of 12 to 90 s the loss is zero. The app itself refuses to broadcast a quote older than 30 s, so a longer delay needs a slow chain or a failing node. The assumed mix therefore looks pessimistic to me, but nobody has measured it.

**Then the miss rates, purchase and sale separately.** The hazard study gives the gain of an average signed purchase in three cases: no misses, an average price path inside the order's life, and every price move of the hour inside it. A missed purchase costs its charge and the gain forgone. The rest of the drop belongs to failed and late sales. It is **89%** of the drop between the first two cases, so missed purchases alone say little.

| Weighting of the 77 lots             | Gain without misses | Cost of a missed purchase | Cost of a missed sale quote | Break-even: purchases only | sales only | same rate on both |
| ------------------------------------ | ------------------: | ------------------------: | --------------------------: | -------------------------: | ---------: | ----------------: |
| Every start counts equally (advised) |               0.101 |                     0.201 |                       0.625 |                        50% |        16% |               12% |
| Every lot counts equally             |               0.038 |                     0.138 |                       0.933 |                        27% |       4.0% |              3.5% |

Costs are XOR per lot. The starts are the unit of this program, and their line is also the more lenient one. The two disagree about whether the middle case still earns anything, so the line is not firmly known.

**Stop before stage 2** if either of these holds after stage 1. The [template](protocol-template.md) fixes them:

1. `0.2008 · p + 0.6253 · q ≥ 0.26`, where `p` and `q` are the shares of missed purchase and sale quotes among the 502 hours. That is about 31% on both sides.
2. The measured delays, put through the frozen replay on the development panels, leave the reference at or below zero spendable XOR in either book. This is a decision, not a test: it has no error rate.

A quote counts as missed if its minimum, 0.5% below the quote, no longer holds 15 blocks later. That is 90 s, the longest the app waits before it ends the session.

**Rule 1 is an alarm for an extreme case.** Misses cluster, and the error rate depends on how strongly. The archive gives a correlation between two hours of one start of 0.036 for purchases and 0.046 for sales. Ten starts leave room for up to 0.16. I therefore **widened the margin**: the false stop rate stays below 5% even if one condition covers all 502 hours and the correlation is 0.08. Beyond that it is a range, up to 9% at 0.15.

**All of this assumes a shape as well:** that miss rates vary from one condition to the next like a beta distribution, with many degrees between good and bad. If three weeks are instead either calm or bad, with the same mean and the same correlation, the rule stops falsely in up to **14%** of studies at 0.08 and 9% at the measured 0.046. For equal rates on both sides and one condition, no other shape does worse. The archive has ten starts, too few to tell the shapes apart. So 5% is not a guarantee.

| Clustering of the hours                               | False stop, at most | The same, calm or bad | 20% on both sides | 25% | 30% | 40% | Hazard study, worst case (38% and 49%) |
| ----------------------------------------------------- | ------------------: | --------------------: | ----------------: | --: | --: | --: | -------------------------------------: |
| As measured, separate conditions in 336 and 166 hours |                0.3% |                    4% |                5% | 19% | 40% | 86% |                                    97% |
| As measured, one condition for all hours              |                1.5% |                    9% |               11% | 24% | 42% | 78% |                                    91% |
| Correlation 0.08, separate conditions                 |                1.4% |                    7% |               10% | 24% | 42% | 78% |                                    92% |
| **Correlation 0.08, one condition (the margin)**      |            **4.5%** |               **14%** |               16% | 28% | 42% | 71% |                                    84% |
| Correlation 0.15, one condition                       |                9.0% |                   24% |               21% | 31% | 42% | 64% |                                    76% |

A false stop is one at true rates on the break-even line, 12% if both sides are equal. In every row both sides miss together, which spreads the index most. Every column except "calm or bad" assumes the beta shape.

- **It misses much.** At 30% on both sides the average lot clearly loses money, and the rule stops in only two of five studies. Three weeks of clustered hours cannot do better. Its real use is the worst case of the hazard study.
- **The 5% leaves out the line itself**, which comes from 77 lots in eight starts and an assumed price path.
- **Eligible hours are worse than ordinary ones:** a purchase quote survives an hour at 66% of eligible offers and 84% of all hours. So ordinary quotes can reveal a problem but cannot clear the strategy.

Passing both rules proves no profit. It only shows that nothing extreme speaks against stage 2.

**No early stop on misses in stage 2.** Eligible offers bring about 21 distinct hours in two starts, too few for a decision. Their misses are reported by side, with the number of hours and starts behind them.

## The gate nobody can pass

Every primary schedule must show strictly fewer paid failures than the reference (A5, B9). The reference has none in 34 of 48 schedules. If the comparator also settles under the shipped order life, as I advise, it had no failures at all in the lifetime replay. A strict reduction is then impossible everywhere unless per-block prices bring failures back.

The gate stays as written and is reported as failed. While it stands:

- the study **can** dismiss the challenger, with the guarantee above. In principle it can also show that it earns more, but not within a decade for the effects seen so far, except one that avoids the worst case of the hazard study;
- the study **cannot** conclude "all gates passed", and the template has no wording for a promotion.

Whether to replace it is the owner's decision. One form to consider is "no more failures than the reference, and fewer in total whenever the reference has any". I do not assume it anywhere.

## Open decisions for the owner

1. Which start option: A, B, C or D?
2. May a recorder read public chain state after the reserve ends? Do any sibling trials reserve later hours?
3. Real timing needs real orders from an owner account. 183 swaps cost about 18.3 XOR in network fees plus pool fees and price risk. Is that authorized, and for how many?
4. Which question comes first: the reference against doing nothing (advised) or a named challenger?
5. Do both arms settle under the shipped order life of 414 s (advised), or under the archived one-hour rule?
6. Do the smallest worthwhile gain of 0.036 XOR per session and the gain cap of 0.25 XOR stand? Which weighting sets the break-even line, starts (advised) or lots?
7. **Is a study acceptable that can only dismiss?** 54 approved starts, about three years, give an 80% chance of that if there is no true gain, and 38 starts 58%. If a dismissal would change nothing, do not run it.
8. What happens to the unattainable failure gate? What threshold applies to the one-hour stress (D3), which has none? Must wins that survive another fee also survive the removal of any start (C1)?

## Files

| File                                                                             | Purpose                                                 |
| -------------------------------------------------------------------------------- | ------------------------------------------------------- |
| [`smart-prospect-sequence.ts`](../../../scripts/bots/smart-prospect-sequence.ts) | Exact values, both tests, limits and the verdict        |
| [`smart-prospect-power.ts`](../../../scripts/bots/smart-prospect-power.ts)       | Sample sizes, clustered miss rates and the stop rule    |
| [`smart-prospect-ledger.ts`](../../../scripts/bots/smart-prospect-ledger.ts)     | Record format and validator                             |
| [`smart-prospect-report.ts`](../../../scripts/bots/smart-prospect-report.ts)     | Generates [summary.json](summary.json) from six reports |

```sh
export NODE_OPTIONS="--import=$PWD/scripts/bots/smart-viability-guard.mjs"
node --import tsx scripts/bots/smart-prospect-report.ts | cmp - docs/reports/smart-prospect/summary.json
node node_modules/vitest/vitest.mjs run --project unit-scripts \
  tests/unit/scripts/bots/smart-prospect-{sequence,power,ledger,report}.spec.ts
```

The script's output is `summary.json`, byte for byte.

## Not verified

- How real delays, missed limits, launch approvals and spreads will look. All planning numbers come from reused development data.
- The behavior in [chain-tests.md](chain-tests.md). It is read from source code and has not been run.
- The recorder and the paper driver do not exist yet. Only the record format, the validator and the statistics do.
- The shape of the clusters behind the stop rule.
- What the validator cannot see: whether a launch approval, a missed block, a quote or a recording time was written down truthfully, and whether somebody rewrote the whole file. The last needs a line count and digest kept elsewhere ([telemetry](telemetry.md#what-the-validator-checks)). It does not compute the stop rules or the verdict.
- The journal pages of Waudby-Smith and Ramdas. I confirmed the preprint and the volume.

## Corrections after independent verification

23 December 2026. The [verification](../smart-viability/verification.md) found errors in the first version of 22 December. The changes on this page, with reasons in the [log](experiments.md#response-to-independent-verification):

| Finding | First version                                                                                        | Now                                                                                                                       |
| ------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 8       | Gain test on values cut at 0.25 XOR. Rare larger losses passed in about 40% of studies               | Losses count in full, on the scale of the largest possible one. The same cases pass in 0% within 57 starts, about 5% ever |
| 8       | Development gain confirmed with 80% power in 57 starts, 3.1 years                                    | 315 starts, 17 years. No valid test needs fewer than 254                                                                  |
| 7       | Dismissal when either book reaches 20, claimed error rate 5%, real bound 10%                         | Average of both books reaches 20. Proven bound 5%, simulated at most 4.2%                                                 |
| 7       | No true gain is dismissed in 61 starts                                                               | 54 starts                                                                                                                 |
| 4       | Stop at 24 missed purchases in 502 quotes, "above 3.1%". It fired in 10% of studies at a harmless 2% | Purchase and sale misses in one index, clustered error rate at most 5%, "prove" removed, low power stated                 |
| 4       | Stop after two starts at four misses in 21 eligible hours                                            | Withdrawn. It fired in 18% of studies at 10% missed purchases, far from the 50% where these alone would cancel the gain   |
| 9       | The validator accepted unsupported scores, missing starts and a cut end                              | Rejected, with tests                                                                                                      |
| 25      | 14 orders refute 20%, 149 show less than 2%, 299 less than 1% (one-sided, unlabeled)                 | 17, 183 and 368, two-sided like all other counts                                                                          |
| –       | 138 earlier policies                                                                                 | 140 policy arms                                                                                                           |
| –       | `summary.json` matched the script only after a separate Prettier run                                 | The script formats its own output                                                                                         |

**What this changes in the advice.** The paper study was offered as a way to a slow positive answer. It is not. Its only realistic result is a dismissal.

## Corrections after the second pass

23 December 2026, on the [second pass](../smart-viability/verification.md#second-pass-corrections) of the verification. It upheld the repairs above and found three more points. Numbers in the section above are those of the first correction. Reasons: [log](experiments.md#response-to-the-second-pass).

| Finding | First correction                                                               | Now                                                                                       |
| ------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| 27      | An approved start could be given up as `ended` while the study went on         | Only the end of the file may follow such a line                                           |
| 27      | A start void for a gap was listed and left out of the tests                    | It counts in both, each time with the value that is worst for the claim                   |
| 27      | An offer could be written down days later                                      | Within 30 seconds, and before its outcome. The same for refusals and stops                |
| 29      | Largest loss 3.28 XOR, valid but loose                                         | 3.0804 XOR, derived step by step                                                          |
| 29      | 315 starts, 17 years                                                           | 298 starts, 16 years                                                                      |
| 29      | "No valid test needs fewer than 254"                                           | 239, and always with the gain, the largest loss and the power it holds for                |
| 30      | Stop at an index of 0.1836. "At most 5%" held only for the measured clustering | Stop at 0.26. At most 5% up to a correlation of 0.08 and one shared condition, 9% at 0.15 |
| 30      | Stops in 35% of studies at 20% on both sides                                   | 5% to 21%, depending on the clustering                                                    |

## Corrections after the third pass

23 December 2026, on the [third pass](../smart-viability/verification.md#third-pass-decision-study) of the verification. It closed the points above and found two more, both of low severity. Reasons: [log](experiments.md#response-to-the-third-pass).

| Finding | Second correction                                                                                | Now                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| 42      | The validator accepted a sale quoted on a book 105 hours old                                     | The book may be 30 seconds old at most                                                       |
| 42      | It accepted a fill 290 hours after the order                                                     | At most 414 seconds under the model that makes the scores                                    |
| 42      | It accepted a sale of DAI an hour before the purchase was filled                                 | A session can sell only DAI that has arrived and is not on offer already                     |
| 42      | It accepted the last start as unfinished 29 hours after its horizon                              | The time of writing decides. From the horizon on, the start must be scored                   |
| 43      | False stops "below 5%" up to a correlation of 0.08, without saying that beta shapes were assumed | Shape named. Up to 14% at 0.08 and 9% at 0.046 if weeks are calm or bad. The threshold stays |
