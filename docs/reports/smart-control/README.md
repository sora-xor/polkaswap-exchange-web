# When should Smart enter, hold, sell or stay out?

SORA v2 · XOR/DAI · Development analysis · 22 December 2026 UTC, [corrected](#corrections-after-independent-verification) the same day · [Protocol](protocol.md) · [Experiments](experiments.md) · [Exact results](summary.json)

**Stay out, unless new data show that clearly more than 84% of the entry signal's advantage lasts.** On the development panels a signed purchase was worth +0.094 XOR with inclusion after one minute (95% interval −0.064 to +0.251). A purchase at an arbitrary hour was worth −0.506. Entering breaks even if about 84% of that difference persists on new data. With so few starts the true share could be anywhere from 61% to more than 100%. If unsold DAI counts at its market value, it is 60% (34% to 84%). No study has measured how much persists.

**No rule was frozen and no replay was run.** The five conditions for a test were fixed before any result. One of them, that the idea is new, excludes every action of this decision problem, because the program has already tried entry timing, exit timing, retries, sizes and a sale before the end. **So the empty list shows mainly that these ideas are used up, not that they are bad.** The most useful missing input is forecast skill proven on new data.

Values are XOR per lot of about 1.09 XOR unless stated. Means give each calendar start one weight, with the mean over all lots called _pooled_. **None of this is evidence of future profit.**

## The decision

One wallet, 10 XOR, 14 days, one decision per hour, 0.100021 XOR for every order that reaches a block.

- **State:** hours left, XOR, DAI held, fee budget, failed orders, place in the queue, current book, and the price relative to its 168-hour mean.
- **Actions:** wait, buy, wait an hour to confirm, change the size, sell all or part, retry, accept less, stay out.
- **Results:** an order fills, fails and pays the charge, or expires for free. DAI can be left unsold at the end.
- **Two accountings, never mixed.** _Spendable_ counts unsold DAI as zero. _Marked_ counts it at a full sale on the last book, less all costs.

The programs work backward from the last hour with exact token amounts. The XOR price follows a random walk or returns to its 168-hour mean, with a half-life of about 7 hours (fitted before each start, 1.2 hours for the first), 15.6 hours or 163 hours. The last two come from the full panels, so they are not usable forecasts.

Some answers need no estimate:

- **Without price reversal and without momentum, never buy.** A lot must recover two charges and its own price impact, so XOR must be expected to fall.
- **Fees already paid should not change the asking price.** They matter only through the budget. A second sale charge in reserve is worth 0.006 XOR at one minute and 0.043 at 414 seconds. More than three are worth almost nothing, and the budget allows 19 orders.
- **To maximize the chance of a profit, take the first offer that covers all costs.** To maximize expected XOR, ask for more at first and less near the end.
- **Selling in two parts hardly matters.** The sealed break-even study puts the most it could add to the best trades in hindsight at 0.020 XOR.

## Is the shipped exit rule right?

Inside the models it has the wrong shape. The panels do not show that another exit earns more.

Lowest acceptable sale for expected spendable XOR. The lot is 1.0901 XOR, bought 196 hours before the end, with orders included after 414 seconds. Break-even is 1.290. **The shipped column is the app's base minimum without its price signals.**

| Hours held | Hours left | Shipped | Best, 7 h half-life | Best, 163 h | Shipped rule is        |
| ---------: | ---------: | ------: | ------------------: | ----------: | ---------------------- |
|          6 |        190 |   1.672 |               1.432 |       1.533 | too patient            |
|         12 |        184 |   1.317 |               1.429 |       1.531 | too eager              |
|         48 |        148 |   1.290 |               1.413 |       1.505 | too eager              |
|        172 |         24 |   1.290 |               1.309 |       1.362 | slightly too eager     |
|        190 |          6 |   1.290 |               1.243 |       1.305 | about right            |
|        194 |          2 |   1.018 |               1.065 |       0.321 | depends on the model   |
|        195 |          1 |   1.018 |                   0 |           0 | too patient, spendable |

Each failed sale raises the shipped price by 0.100. The best price does not move. With its price signals the app's real minimum differs from the base for 17 of the 77 signed lots at 12 hours, 22 at 18, 27 at 24 and 14 at 48, by −0.41 to +0.58 XOR ([verifier's count](../smart-viability/verification/decision/results.txt)).

- **Inside the 7-hour model** the shipped base minimum loses 0.165 XOR per lot (spendable) or 0.115 (marked).
- **On recorded prices a different rule was scored, not the prices in this table.** It uses the same solution but sells when XOR has fallen far enough against its _moving_ 168-hour mean. Against the complete shipped exit it gained **+0.013 XOR** (−0.143 to +0.168), with four starts up and four down. Marked, it lost 0.035 (−0.159 to +0.090). At one minute both changes are negative: −0.0135 and −0.047. This was the primary comparison. **It shows no difference for that rule.**
- **The tabulated minimum receipts have never been scored on recorded prices.** The two rules differ a lot: at 414 seconds the scored one sold 31 of 77 lots more than 0.02 XOR below the table's minimum, and 45 of 77 below break-even. Scoring the table now would be a new experiment.

## When does a purchase beat waiting?

XOR must stand far enough above its 168-hour mean:

| Price model      | 330 h left | 168 h |           48 h |  24 h | Hours reached, of 3,300 | Episodes | Starts, of 10 |
| ---------------- | ---------: | ----: | -------------: | ----: | ----------------------: | -------: | ------------: |
| Random walk      |      never | never |          never | never |                       0 |        0 |             0 |
| 7 h half-life    |        16% |   16% |            22% |   30% |              102 (3.1%) |       32 |             6 |
| 15.6 h half-life |        18% |   20% |            31% |   47% |               48 (1.5%) |       20 |             5 |
| 163 h half-life  |        41% |   61% | 230% (1 start) | never |                       1 |        1 |             1 |

Lots bought in those hours and sold by the model's own exit, spendable:

| Model            | Promised | One minute                | 414 seconds               | Ceiling | Starts up / down |
| ---------------- | -------: | ------------------------- | ------------------------- | ------: | ---------------- |
| 7 h half-life    |   +0.135 | +0.046 (−0.214 to +0.307) | +0.036 (−0.217 to +0.289) |  −0.048 | 3 / 3            |
| 15.6 h half-life |   +0.135 | +0.162 (−0.090 to +0.415) | +0.147 (−0.097 to +0.390) |  +0.019 | 3 / 2            |

The second row is a **lead for new data, not a rule**. Its half-life was estimated on these same panels, entry timing has already been tried in 21 experiments, and only five starts contain such hours.

## Enter or stay out

Enter if p·g − (1 − p)·L > w. Here p is the chance of a profit, g and L are the mean gain and loss, and w is the value of waiting. A failed purchase counts as a loss.

| 77 signed purchases   |     p |     g |     L | p needed | Value (95% interval)          | Pooled | Persistence needed |
| --------------------- | ----: | ----: | ----: | -------: | ----------------------------- | -----: | -----------------: |
| Spendable, no delay   | 0.922 | 0.126 | 1.006 |    0.889 | +0.101 (−0.059 to +0.261)     | +0.038 |                83% |
| Spendable, one minute | 0.910 | 0.126 | 0.947 |    0.883 | **+0.094** (−0.064 to +0.251) | +0.030 |            **84%** |
| Spendable, 414 s      | 0.842 | 0.127 | 0.776 |    0.860 | +0.053 (−0.094 to +0.200)     | −0.016 |                91% |
| Spendable, ceiling    | 0.286 | 0.156 | 0.528 |    0.772 | −0.246 (−0.473 to −0.020)     | −0.333 |               none |
| Marked, no delay      | 0.922 | 0.126 | 0.340 |    0.730 | +0.132 (+0.003 to +0.261)     | +0.089 |                59% |
| Marked, one minute    | 0.910 | 0.126 | 0.321 |    0.718 | **+0.127** (+0.001 to +0.254) | +0.086 |            **60%** |
| Marked, 414 s         | 0.842 | 0.127 | 0.264 |    0.676 | +0.100 (−0.009 to +0.210)     | +0.065 |                66% |
| Marked, ceiling       | 0.286 | 0.156 | 0.192 |    0.552 | −0.110 (−0.189 to −0.031)     | −0.092 |               none |

| Every hour, 3,300 purchases |     p |     g |     L | p needed | Value (95% interval)      |
| --------------------------- | ----: | ----: | ----: | -------: | ------------------------- |
| Spendable, one minute       | 0.291 | 0.097 | 0.753 |    0.886 | −0.506 (−0.753 to −0.259) |
| Marked, one minute          | 0.291 | 0.097 | 0.306 |    0.760 | −0.189 (−0.281 to −0.098) |

The p, g, L and p needed columns pool all lots. _Ceiling_ means that the price always moves before inclusion. _Persistence needed_ uses the mean of starts. Pooled, spendable needs 93–94% up to one minute and has no solution at 414 seconds.

**The persistence needed is uncertain.** At one minute, from resampling the starts in every possible way:

| One minute | Point estimate | 95% range             | If the value of waiting counts | The same, pooled |
| ---------- | -------------: | --------------------- | -----------------------------: | ---------------: |
| Spendable  |            84% | 61% to more than 100% |                            89% |    close to 100% |
| Marked     |            60% | 34% to 84%            |                            70% |              80% |

In 6.4% of the draws no share is enough for spendable XOR. **A bar for new data must therefore be clearly above 84%.**

- **Entry selection carries the whole result.** The margin over the needed p is only three points at one minute.
- **The marked gain rests on few starts.** Its interval (+0.001 to +0.254) includes zero as soon as any one of the eight starts is left out, for example −0.021 to +0.204 without 14 June. On the other hand, all eight start means are positive (sign test, one-sided p = 0.004).
- **Waiting (w)** is worth about +0.028 XOR per approval from day 5 and +0.003 after day 7 in the archived hourly reference. If a lot uses up the only chance to trade, buying beats waiting by 0.002 XOR (one minute, pooled).
- **Waiting an hour to confirm** keeps 62% of offers and lowers the value from +0.094 to +0.001.
- **Another wallet in line** loses 0.187 XOR on average, 0.114 to 0.289 by start, if it wants the same trade. That comes from the sealed table of best trades in hindsight. With a second wallet the average spendable gain of the pair is zero.

## Sell at a loss before the session ends?

The archived reference leaves 27 sessions unfinished with hourly replenishment and 19 with persistent impact, all from two starts.

| Direction       |                                        Spendable, hourly / persistent |              Marked, hourly / persistent | Gates it fails                                                                                                                                                                                                             |
| --------------- | --------------------------------------------------------------------: | ---------------------------------------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sell at the end | +25.76 / +17.75. Hourly **+17.89** without sales already on their way | −1.73 / −0.97. Hourly −0.99 without them | Marked XOR (A8, B5). Idle approvals (A4, B8), which an exit cannot change. More cash and fills in every schedule (A2, A3), since 8 of 24 have nothing to sell. More dual wins (B1), since all 46 sessions still end behind |
| Keep the DAI    |                                                         0 (reference) |                            0 (reference) | Nothing improves. Waiting longer still, as the marked optimum with a 163 h half-life does, lowered spendable XOR by 0.53 to 0.57 per lot below the ceiling and would fail A2, A7, B4 and B11                               |

**The hourly +25.76 is too high.** 7.87 of it comes from 8 sessions whose sale was already on its way at the last quote. In 16 of the 27 sessions another wallet of the same group sells too, and each sale is valued alone. The persistent figure has neither problem. The conclusion holds either way, because marked XOR falls in both books.

These are totals over 1,800 simulated sessions per book, by editing the archived ledger. An earlier replay of a similar rule went from +64.970 to +72.422 spendable and from +92.466 to +92.404 marked. **For a user who wants spendable XOR, selling is better. Under the program's gates it cannot pass.** It also lowers the persistence that an entry needs, from 85% to 61% at one minute.

## One user

10 XOR, one approved session of 14 days. A staying-out wallet keeps its XOR and ends behind DAI in 70% of the sessions.

| Reading                                        | Book       | Schedules / sessions | Mean spendable (95% interval) | Mean marked (95% interval) | Worst 5% mean | Behind in XOR | Behind in DAI | In both |
| ---------------------------------------------- | ---------- | -------------------: | ----------------------------- | -------------------------- | ------------: | ------------: | ------------: | ------: |
| Staying out                                    | both       |                    – | 0                             | 0                          |             0 |            0% |           70% |      0% |
| **Today's app**, every order in 12–90 s        | hourly     |              2 / 150 | +0.039 (−0.039 to +0.118)     | +0.059 (−0.007 to +0.124)  |        −0.430 |          2.7% |         67.3% |      0% |
| **Today's app**, every order in 12–90 s        | persistent |              2 / 150 | +0.036 (−0.041 to +0.113)     | +0.055 (−0.011 to +0.122)  |        −0.398 |          2.0% |         67.3% |      0% |
| **Today's app**, assumed mix of delays         | hourly     |           24 / 1,800 | −0.055 (−0.106 to −0.004)     | +0.025 (−0.008 to +0.059)  |        −1.262 |          6.6% |         67.3% |    4.3% |
| **Today's app**, assumed mix of delays         | persistent |           24 / 1,800 | −0.045 (−0.085 to −0.005)     | +0.026 (−0.009 to +0.061)  |        −1.245 |          5.8% |         67.4% |    3.7% |
| Archived reference, same mix, late orders fill | hourly     |           24 / 1,800 | +0.036 (−0.026 to +0.098)     | +0.051 (+0.000 to +0.102)  |        −0.338 |          1.7% |         65.5% |    0.2% |
| Archived reference, same mix, late orders fill | persistent |           24 / 1,800 | +0.037 (−0.015 to +0.089)     | +0.048 (−0.000 to +0.096)  |        −0.223 |          1.1% |         65.5% |      0% |
| App that carries on after a late order, 414 s  | hourly     |           24 / 1,800 | +0.023 (−0.036 to +0.082)     | +0.039 (+0.001 to +0.077)  |        −0.379 |          1.6% |         65.9% |      0% |
| App that carries on after a late order, 414 s  | persistent |           24 / 1,800 | +0.023 (−0.029 to +0.075)     | +0.036 (+0.000 to +0.072)  |        −0.306 |          1.2% |         65.9% |      0% |

**No replay of today's app exists.** Its rows are derived from replays of other rules, under these conditions:

- **Assumed mix.** This is an edited ledger. Everything after a wallet's first order slower than 90 seconds is deleted, as if nobody ever restarted the bot or sold the DAI. Then 119 (hourly) and 104 (persistent) of 1,800 sessions end with unsold DAI worth 145 and 129 XOR. **The minus sign comes only from counting that DAI as zero.** Marked, the same sessions gain.
- **Fast orders.** Two schedules and 150 sessions per book, with one random seed for delays. The 64 and 50 purchases fall in 27 and 20 distinct hours of seven starts.
- **The two are not like for like.** At the depth and haircut of the fast cases, the mix gives −0.066 (−0.136 to +0.005) hourly and −0.056 (−0.110 to −0.002) persistent.
- **The clock is approximate.** The app waits for finality and the edit for inclusion, which is too kind. The app counts from sending and the edit from the quote, which is too harsh. Neither effect was measured.

> In edited simulations of today's app, one user with 10 XOR gained about 0.04 XOR per session on average if every order is fast (150 sessions, 95% interval −0.04 to +0.12). If 30% of orders are slow, the user lost about 0.05 when unsold DAI counts as nothing (−0.11 to −0.005) and gained about 0.03 when it counts at its price (−0.01 to +0.06). The median is zero in every case.

**The median session is 0 in every row**, because most sessions never trade. Today's app finishes ahead in both currencies in 11% / 7% of sessions with fast orders and in 7% / 5% with the assumed mix. Staying out never does.

Today's app stops trading if an order is not final 90 seconds after it was sent, even when it fills later. In the mix, 30% of orders take longer. **The sign of the result therefore depends on real delays, which nobody has measured, and on how unsold DAI is counted.**

## The robust choice

|                                | Pessimistic | Optimistic | Smallest regret | Largest regret, stay out / enter | Entering has the smaller regret from a persistence of |
| ------------------------------ | ----------- | ---------- | --------------- | -------------------------------: | ----------------------------------------------------- |
| One lot, spendable             | stay out    | enter      | **stay out**    |                    0.101 / 0.575 | no share. Without the ceiling 73%                     |
| One lot, marked                | stay out    | enter      | **stay out**    |                    0.132 / 0.232 | 82%. Without the ceiling 21%                          |
| Session, spendable, hourly     | stay out    | enter      | **stay out**    |                    0.036 / 0.180 | no share                                              |
| Session, marked, hourly        | stay out    | enter      | **stay out**    |                    0.051 / 0.068 | 14%                                                   |
| Today's app, spendable, hourly | stay out    | enter      | **stay out**    |                    0.039 / 0.216 | no share. With fast orders only 69%                   |
| Today's app, marked, hourly    | stay out    | enter      | **stay out**    |                    0.059 / 0.081 | 16%                                                   |

Every row allows that nothing of the entry advantage persists. The last column drops that: it gives the smallest persistence one must be sure of before entering has the smaller regret. **In marked XOR the choice to stay out depends on this assumption**, and being sure of 14–16% is enough to turn it for a session. In spendable XOR it does not: one delay reading loses more at full persistence than the best one gains. The persistent book gives the same choices.

**For spendable XOR, entering is justified only if all of these hold:**

1. Orders are final within 90 seconds, or the app is changed to carry on after a late order.
2. Clearly more than 84% of the entry advantage persists. Counted per purchase, about 88 of 100 must end with a profit if gains and losses keep their size.
3. No other wallet wants the same trade. With a second one the pair gains nothing on average.

The conditions are not independent: a weakness in one raises the bar for the others. Marked XOR needs 53–63% persistence under either reading of today's app, as a point estimate.

**What staying out gives up:** about 0.04 XOR per session on average if the panels repeat and every order is fast (−0.04 to +0.12), with a median of 0. It avoids a worst-5% loss of about 0.4. With the assumed delays staying out is better by 0.045 to 0.055 in spendable XOR and worse by about 0.025 in marked XOR.

## Why no rule was tested

The conditions were fixed at 13:36 UTC, 17 minutes before the first run on market data. **"New" fails automatically**: entry timing, exit timing, retries, sizes and the sale before the end are all in the registry, and they are all the actions of this problem. An exit also fails the idle condition by construction. The table therefore does not show that the candidates are bad. Without those two conditions each still fails the one on recorded lots, two of them narrowly.

| Candidate                | Mechanism                           | New                          | Can be built | Robust on recorded lots           | Can meet the idle gate |
| ------------------------ | ----------------------------------- | ---------------------------- | ------------ | --------------------------------- | ---------------------- |
| Best exit, 7 h half-life | yes                                 | **no**, exit timing          | yes          | **no**                            | **no**                 |
| Sale at the end          | yes                                 | **no**, `wallet-earnings`    | yes          | **no**, marked by 0.0007          | **no**                 |
| Entry band, 7 h          | yes                                 | **no**, entry timing         | yes          | **no**                            | possible               |
| Entry band, 15.6 h       | **no**, half-life from these panels | **no**, entry timing         | yes          | **no**, fails only at the ceiling | possible               |
| Wait an hour to confirm  | yes                                 | **no**, `confirm` and `wait` | yes          | **no**                            | **no**                 |

An exit cannot turn an idle approval into an active one. A stricter entry cannot add fills. The size is pinned by the 2 XOR budget and the 5% limit on sale impact. That leaves additional entries, and those need a forecast.

## Which single change would create a rule?

**Forecast skill.** A signal with the advantage of the current one, shown to persist at clearly more than 84% on new data, would be enough at today's fee, depth and lot size.

No other input can replace it. The table shows the value of a whole session inside the 7-hour model, starting at the mean price. The base is 0.122. **The model takes the price reversal as given, and that is exactly the skill in question.**

| Change                                                     |                            Session value |
| ---------------------------------------------------------- | ---------------------------------------: |
| Free orders                                                |                                    0.646 |
| Fee cut to a quarter                                       |                                    0.446 |
| Half-life of 2 hours                                       |                                    0.345 |
| Pool without impact                                        |                                    0.217 |
| Twice the depth                                            |                                    0.167 |
| Largest allowed lot, 1.18 XOR                              |                                    0.149 |
| No failures                                                |                                    0.136 |
| Price always moves before inclusion                        |                                    0.031 |
| Half-life of 60 hours                                      |                                    0.036 |
| Half the depth, 2 XOR or 3 XOR lot                         | 0 to 0.021, the 5% limit blocks the sale |
| One order in five expires, and the account is then blocked |                                    0.000 |

**The fee is the strongest known lever.** Even free orders leave an arbitrary purchase at −0.344 XOR spendable, so at least 54% of the entry advantage would still have to persist. In marked XOR an arbitrary purchase would then break even (+0.011).

## The calculator

[`smart-control-model.ts`](../../../scripts/bots/smart-control-model.ts) takes estimated inputs and returns the value of every action and the boundaries. Token amounts are integers in base units.

```ts
decide({
  fee,
  size,
  depth,
  costs,
  lot: { win, gain, loss },
  miss,
  lapse,
  later,
  laterAfter,
  stand,
  confirmed,
  arbitrary,
  charges,
  peers,
});
// → values { abstain, wait, enter, confirm }, best, margin, groupMargin, requiredWin, largestFee, requiredFall, requiredRetention
```

With the pooled one-minute inputs and one lot at most: enter 0.0299, wait 0.0281, confirm −0.0130. Break-even needs a fall of DAI per XOR of 20.6%, or 26.4% after a failed sale, in an 84.5 XOR pool. `exitProgram`, `holdProgram` and `cycleProgram` give the sale prices and the entry band. `robustChoice` compares readings.

```sh
G=./scripts/bots/smart-viability-guard.mjs
node --import $G --import tsx scripts/bots/smart-control-report.ts run DIR PART COUNT   # every PART from 0 to COUNT − 1
node --import $G --import tsx scripts/bots/smart-control-report.ts join DIR
```

## Not verified

- **How long real orders take, and how often the price moves first.** Every number that depends on delay is a scenario.
- **Whether the entry signal works on new data.** Ten approved starts, eight with signed purchases. The program has tried 140 arms, and this study adds 19 comparisons on isolated lots.
- **The sale prices in the table and today's app.** Neither has been replayed.
- **The price models.** They ignore changing volatility and fit one kind of reversal. The exit is solved once at the purchase.
- **Interaction between wallets.** Lots are scored alone. Edited ledgers do not show how freed liquidity would be used.
- **The four amendments.** Everything added in amendments 2 to 4 was chosen after results were seen and is exploratory.

## Corrections after independent verification

22 December 2026, 16:25 UTC. The program's [audit of this study](../smart-viability/verification.md#third-pass-decision-study) confirmed the calculator, the reproduction and the advice to stay out. It asked for these corrections, all made in place above. No new rule was scored, no code changed and `summary.json` is the same. Details and evidence are in the [log](experiments.md#response-to-independent-verification).

| Finding | Before                                                                 | Now                                                                                                                         |
| ------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 33      | Figures for today's app without intervals or conditions                | Intervals, session counts and conditions beside the table. No replay of today's app exists                                  |
| 34      | "Every candidate fails at least two of the five conditions"            | The condition "new" excludes every action of the problem, so this is largely automatic                                      |
| 35      | "The same optimum" gained +0.013 on recorded prices                    | A rule based on the moving mean was scored. The tabulated prices were not                                                   |
| 36      | "At least 84%"                                                         | 84% is a point estimate with a range of 61% to more than 100%. The bar is clearly above it                                  |
| 37      | Marked interval above zero                                             | It needs all eight starts. All eight means are positive                                                                     |
| 38      | Selling at the end adds 25.76 XOR hourly                               | 17.89 without the 8 sales already on their way                                                                              |
| 39      | Six rows of "stay out"                                                 | The persistence at which each choice turns. The three spendable rows do not turn, so there the finding applies only in part |
| 40      | Shipped sale prices                                                    | Labelled as the base minimum without price signals, with the size of the difference                                         |
| 41      | "Without price reversal, never buy", half-life "about 7 hours", −0.014 | "and without momentum", 1.2 hours for the first start, −0.0135                                                              |
