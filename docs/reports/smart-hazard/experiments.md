# Experiment log: failed transactions

22 December 2026 UTC. Development panels only, ending 16 December 2026 at 06:00 UTC. Every validation and scored run used `smart-viability-guard.mjs`. Two setup commands at 11:29 and 11:30 ran before it was adopted. They printed the generated engine source from a private copy in the scratch directory and scored nothing. Their imports and the files they hash contain nothing protected.

| #   | Time (UTC)                   | What ran                                                                                                                                                           | Kind                    | Result                                                                                                                                                    |
| --- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 11:35                        | Protocol frozen before any outcome. SHA-256 `f94ca4eb488db5e95b344f3f1ab1bd9478be3a7f9af665c1cfd8fa0334243286`                                                     | freeze                  | Superseded by dated amendments only                                                                                                                       |
| 2   | before 11:40                 | `first` rule against `isolatedCycle` on 1,951 recorded unsigned offers                                                                                             | code validation         | Identical net, wins and failure counts                                                                                                                    |
| 3   | before 11:47                 | `policy` rule against archived first lots of the affordable-fee replay, and repricing of 2,959 archived receipts                                                   | code validation         | Every receipt reprices. Departures classified by cause in `summary.json`                                                                                  |
| 4   | 11:57                        | Amended protocol and all seven source files pinned in `protocol.sha256` before the first scored run                                                                | freeze                  | Shipped order life added as a second, separately labelled analysis                                                                                        |
| 5   | 11:57–12:10                  | First run of every base section: population, quarter-hour check, both order semantics, dependence, ledger, 234-cell cross, declared forecast test, recorded offers | scored                  | Every hour loses money in every cell. No forecast form beats pooled history or independence                                                               |
| 6   | about 12:05                  | Boundary check after the deny-list was extended: static import closure of everything run or imported                                                               | boundary                | 486 files, none protected                                                                                                                                 |
| 7   | 12:11                        | Amendment: recorded offers enumerated under both order semantics (`offerDelays`)                                                                                   | amendment after results | Signed offers: +0.038 XOR at the floor, −0.016 at the limit, −0.333 at the ceiling                                                                        |
| 8   | 12:16                        | `offerDelays` grouped rows by cash as well as size. Any signature now marks the row                                                                                | fix                     | Output byte identical                                                                                                                                     |
| 9   | 12:16–12:28                  | Second run with an access log of every path read                                                                                                                   | rerun                   | All sections finished byte identical to run 5. No protected path in the log                                                                               |
| 10  | 12:10–12:25                  | Eight secondary forecast cells (`limit`, `ceiling`)                                                                                                                | **withdrawn**           | Scored a forecaster that kept its one-hour assumption. Mean forecast −0.724 XOR in every cell gave the error away                                         |
| 11  | 12:27                        | Matched assumptions passed to the forecaster, with a regression test. Sources pinned again                                                                         | fix after results       | Declared test unaffected                                                                                                                                  |
| 12  | from 12:28                   | Final run of every section from the final sources, joined into `summary.json`                                                                                      | scored                  | Every section also in run 5 is byte identical. No form beats independence in any of 24 forecast cells. The matched one-hour cell equals the declared test |
| 13  | 12:47–13:25                  | Repeat of all 24 secondary forecast cells                                                                                                                          | rerun                   | Byte identical to run 12                                                                                                                                  |
| 14  | 14:49                        | Regression test for the label cache, then the fix: `delay.expires` joins the key                                                                                   | fix                     | The test failed before the fix and passes after it                                                                                                        |
| 15  | 14:50–14:52                  | `smart-hazard-correction.ts`: the published signed table with one weight per start, and the one-minute reading asked for by the verifier                           | correction              | Per-lot figures equal `summary.json`. One minute: +0.094 XOR per start, +0.030 per lot, equal to the verifier                                             |
| 16  | 14:51–14:59                  | Rerun of `forecast` and `offers`, which reuse one model, with the fixed cache                                                                                      | rerun                   | Byte identical. `summary.json` unchanged                                                                                                                  |
| 17  | 15:02 (23 December in Tokyo) | README corrected and `evidence.sha256` resealed                                                                                                                    | bookkeeping             | Previous seal: SHA-256 `f882688d782e4c8ec9567496c81d41de14d9e2bca48e8fbc0c07991e97d1b86e`                                                                 |
| 18  | 15:26 (23 December in Tokyo) | Second pass of the verifier: a leftover placeholder in the quoted README text below replaced by the real count, 62. `evidence.sha256` resealed                     | bookkeeping             | No other placeholder. Previous seal: SHA-256 `6d85dc5703f6c69fa08ae2dca08470772268b52656c2d7755ece6e9bfc1a6683`                                           |

## Response to independent verification

22 December 2026, in reply to [verification.md](../smart-viability/verification.md). The post hoc parts are corrections of reporting. No rule, threshold, population or frozen decision changed, and nothing was selected.

| Finding                           | Answer                          | What was done                                                                                                                                                          |
| --------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1                                 | Fixed                           | One weight per start leads, with the per-lot figure beside it. The 414-second case is a gain per start and a small loss per lot. It is not described as a loss         |
| 2                                 | Fixed                           | "Central case" is gone. The one-minute reading was recomputed with my own code and equals the verifier's to the last digit. The conclusion is a range                  |
| 5                                 | Fixed                           | Rows with orders slower than 90 seconds are labelled as an app with the change proposed by the lifetime study                                                          |
| 11                                | Fixed                           | Cache key, regression test and README advice                                                                                                                           |
| 14                                | Fixed                           | See the freeze record below. The headline on signed purchases is marked exploratory                                                                                    |
| 16                                | Fixed, with one figure rebutted | 414 seconds is called nominal. The verifier's 435 seconds is 64 blocks of 6.8 seconds. From quote to inclusion, 30 seconds before sending come on top, hence about 465 |
| 22                                | Fixed                           | The caveat stands beside the secondary forecasts and now covers the declared test too                                                                                  |
| "Same quantity, different values" | Fixed                           | Both denominators of the 14 failures, the split of the 473 late orders and the filters behind 1,951, 1,509, 150, 77 and 73 are stated. No value was wrong              |

### Freeze record

| Time (UTC) | `protocol.sha256`              | Protocol    | Relation to results                                                                      |
| ---------- | ------------------------------ | ----------- | ---------------------------------------------------------------------------------------- |
| 11:35      | not written, hash logged above | `f94ca4eb…` | before any outcome                                                                       |
| 11:57      | first written                  | `46b9fe27…` | before the first scored run                                                              |
| 12:16      | overwritten                    | `4ec78f1f…` | after the first results. Adds `offerDelays` (12:11) and its code. Not logged at the time |
| 12:28      | overwritten                    | `f75b773b…` | after the first results. Adds the repaired secondary forecasts                           |

The file therefore proves only the final scored state. The order of events rests on my own log, which nobody else can check. Row 4 above says "pinned", and row 11 "pinned again", without saying that the older pins were lost. From now on the file is never rewritten. The model source differs from its pin by the one line of the cache fix, and `smart-hazard-report.spec.ts` checks exactly that.

`protocol.md` still calls the uniform-timing case "the central assumption". It stays as it was, because it is frozen. Row 7 above quotes per-lot figures.

ESLint, Prettier and TypeScript ran without the guard until this correction, on this study's named files. All commands of this correction used it.

### Sentences changed in the README

**1. Findings 1, 2.** Leads with one weight per start. "Central case" suggested an expected value.

Old:

```text
**One failed sale usually ends the trade's profit.** Among purchases the policy signed, a lot that has already lost one sale ends with a profit 21% of the time in the central case and needs 87% to break even. That rests on 3.6 weighted lots in six starts. Two failed sales are too rare to judge.
```

New:

```text
**One failed sale usually ends the trade's profit.** Suppose every order lands 414 seconds after its quote. Then a signed purchase that has already lost one sale ends with a profit 30% of the time, averaged over starts, or 21% of the time per lot. With the gains and losses seen per lot, it needs about 87% to break even. That rests on 3.6 weighted lots in six starts. Two failed sales are too rare to judge.
```

**2. Finding 16.** 414 s assumes 6 s blocks.

Old:

```text
The shipped app's orders expire after at most 414 seconds, free of charge.
```

New:

```text
The shipped app's orders expire free of charge, nominally 414 seconds after the quote at the latest.
```

**3. Findings 1, 2, 14.** The start is the program's unit of evidence. The old text showed only the per-lot figures, whose sign differs in the 414-second case, and presented the slowest allowed delay as the middle case. The table came from an amendment made after results.

Old:

```text
**The failure rate inside 414 seconds is unknown, and it decides the sign of the result.** On signed purchases the mean spendable change is +0.038 XOR per lot if no order ever misses, −0.016 under a uniform-timing assumption and −0.333 if every hourly move lands inside the window. Hourly books cannot tell these apart.
```

New:

```text
**The failure rate inside that window is unknown, and it decides the sign of the result.** _Exploratory: this table was added after the first results were known._ Mean spendable change of a signed purchase, with one weight per start:

| If                                                       | Per start | Per lot |
| -------------------------------------------------------- | --------: | ------: |
| no order ever misses                                     |    +0.101 |  +0.038 |
| every order lands after one minute, moves evenly spread  |    +0.094 |  +0.030 |
| every order lands after 414 seconds, moves evenly spread |    +0.053 |  −0.016 |
| every hourly move hits the order                         |    −0.246 |  −0.333 |

The study supports only the range, from +0.101 to −0.246 XOR per start. Hourly books cannot tell these rows apart, and none is an expected value.

**Rows with orders slower than 90 seconds describe an app that does not exist yet.** Today's app ends the session 90 seconds after sending if the order is not final, even if it fills later.
```

**4. Finding 16.** The limit counts blocks, not seconds. The verifier's 435 s is the era without the 30 s before sending.

Old:

```text
The longest path to inclusion is 414 seconds. A later order expires with no fee and no fill.
```

New:

```text
The longest path to inclusion is nominally 414 seconds: 30 before sending and 64 blocks of 6 seconds. Blocks can be slower. Two heights in `AGENTS.md`, for 12 and 15 November, give about 6.8 seconds per block. The era alone then lasts about 435 seconds, and the path about 465. A later order expires with no fee and no fill.
```

**5. Finding 5.** The old text mentioned only orders that never land.

Old:

```text
One more difference favours these tables. An order that never lands stays `submitted` in the app, the session stops and is marked for attention. The shipped analysis below assumes the policy simply acts again at its next hourly quote. **Today's app does not do that.**
```

New:

```text
**Today's app also stops after 90 seconds.** If an order is not final 90 seconds after sending, the app ends the session and marks it for attention (`live.ts:1152`). This happens **even when the order fills later**, and also when it never lands. A fresh quote below the signed minimum ends the session too.

The shipped rows below assume that the policy simply acts again at its next hourly quote. All rows in which an order can take longer than 90 seconds therefore describe an app with the change proposed by the [lifetime study](../smart-lifetime/README.md), not today's app. Those are _mixed_, _limit_ and _ceiling_. Only prompt orders, _floor_ and _one minute_, can fit today's app, and only if they are final within 90 seconds of sending.
```

**6. Finding 2.** "Limit" was read as the central case.

Old:

```text
- **Shipped** drops orders after 414 seconds. _Floor_ puts every recorded move outside the window. _Limit_ includes every order at 414 seconds and assumes a move is equally likely at any time in its hour. _Ceiling_ puts every hourly move inside the window. _Mixed_ is the archived clock with 20% of orders expiring.
```

New:

```text
- **Shipped** drops orders after 414 seconds. _Floor_ puts every recorded move outside the window. _One minute_ includes every order 60 seconds after its quote. _Limit_ includes every order at 414 seconds, the last possible moment. Both assume that a move is equally likely at any time in its hour. _Ceiling_ puts every hourly move inside the window. _Mixed_ is the archived clock with 20% of orders expiring.

_Limit_ combines the worst allowed delay with an average price path. It is not a typical case. Waiting for a block normally takes one or two of them, about 6 to 12 seconds.
```

**7. Finding 14.** Marks the post hoc table and explains the two weightings.

Old:

```text
77 distinct purchases in 38 date-hours and 8 starts, each counted once.
```

New:

```text
**Exploratory.** This table was added after the first results. 77 distinct purchases in 38 date-hours and 8 starts, each counted once. In pairs, the first number weights every start equally and the second every lot.
```

**8. Findings 1, 2, 5.** The start is the unit. The one-minute row is a correction requested by the verifier, not a new experiment. All old per-lot values are unchanged.

- Old: One table. Outcome shares and the main mean per lot, with the mean of starts in the ninth column. No one-minute row.
- New: Two tables. The mean of starts leads, with the number of positive starts and the mean per lot beside it. Outcome shares per start and per lot. New column for today's app. New row "Shipped, 1 min".

**9. Finding 1.** Explains the difference and keeps the positive figures from being read as an edge.

Old:

```text
No lot closed after three or more failed sales, except branches below 0.001% in the shipped mixed clock.

Mean spendable change by outcome, with starts / distinct end hours:
```

New:

```text
No lot closed after three or more failed sales, except branches below 0.001% in the shipped mixed clock.

The weightings differ because starts have different numbers of purchases. The start with all four unsold lots at the floor holds 16 of the 77 lots, so it counts 21% per lot and 12.5% per start. Equal weights have a weakness too: one start has a single purchase, which alone moves a share by 12.5 points. The 12.5% after two failed one-hour sales is that one lot.

All 150 eligible offers, signed or not, lose in every row and in both weightings: −0.035 XOR per start and −0.082 per lot at the floor, −0.067 and −0.119 at the limit. **Any positive figure above belongs to the policy's own selection, on the starts it was tuned on.**

Mean spendable change by outcome, with starts / distinct end hours. These are lot-weighted, because most starts lack most outcomes:
```

**10. Finding 1.** States the weighting.

Old:

```text
3,300 purchases, 330 hours in each of ten starts. These hours overlap heavily, so the ten starts are the evidence.
```

New:

```text
3,300 purchases, 330 hours in each of ten starts, so both weightings agree. These hours overlap heavily, so the ten starts are the evidence. The shipped one-minute row equals the archived one.
```

**11. Finding 1.** States the weighting.

Old:

```text
Profit needed is the share of lots that must end with a profit for the mean to reach zero: L / (g + L), with mean gain g and mean loss L from the same lots.
```

New:

```text
This table weights lots equally. Profit needed is the share of lots that must end with a profit for the mean to reach zero: L / (g + L), with mean gain g and mean loss L from the same lots.
```

**12. Findings 1, 2.** Adds the start-weighted figures and the one-minute reading.

Old:

```text
- **After one failed sale:** usually not. Profitable recoveries exist, but far below the needed share.
```

New:

```text
- **After one failed sale:** usually not. Averaged over starts, 30% of signed lots still end with a profit at the limit, 29% at one minute, 20% at the ceiling and none in the archived one-hour case. The mean change is −0.54, −0.54, −0.55 and −0.78 XOR. The one-minute figure rests on half a weighted lot in six starts.
```

**13. Finding 1.** States the weighting.

Old:

```text
All of the archived failure charges, under the shipped rule. But the charge is the small part.
```

New:

```text
All of the archived failure charges at one hour, under the shipped rule. But the charge is the small part. Holding hours and unsold shares are per lot.
```

**14. Finding 1.** The start is the unit. All per-lot values are unchanged.

- Old: Table per lot.
- New: The same table per start and per lot.

**15. Finding 1.** Leads with the start.

Old:

```text
- One-hour orders cost signed purchases 0.405 XOR per lot against the floor. Only 0.065 is failed charges. The other 0.340 is the lost sale: longer holding and more unsold DAI.
```

New:

```text
- One-hour orders cost signed purchases 0.366 XOR per start (0.405 per lot) against the floor. Only 0.087 (0.065) is failed charges. The other 0.279 (0.340) is the lost sale: longer holding and more unsold DAI.
```

**16. Findings 1, 5.** Leads with the start. The row needs the proposed app change.

Old:

```text
- With the mixed clock and free expiry, a purchase that lands is worth 0.000 XOR instead of 0.038 at the floor. Failed charges explain 0.002 of that. Late sales explain most of the rest. **Free expiry does not make lateness free.**
```

New:

```text
- With the mixed clock and free expiry, a purchase that lands is worth 0.075 XOR per start (0.000 per lot) instead of 0.101 (0.038) at the floor. Failed charges explain 0.002. Late sales explain most of the rest. **Free expiry does not make lateness free**, even in an app that keeps trading afterwards. The 20% of late orders is an assumption.
```

**17. Finding 1.** Leads with the start.

Old:

```text
- What remains inside 414 seconds lies between no failures and 0.074 XOR of failed charges per signed lot. These bounds assume no move that reverses between two recorded books.
```

New:

```text
- What remains inside 414 seconds lies between no failures and 0.092 XOR of failed charges per start (0.074 per lot). These bounds assume no move that reverses between two recorded books.
```

**18. Finding 2.** The old sentence judged one of two opposite errors.

Old:

```text
**The central assumption is therefore somewhat optimistic.**
```

New:

```text
**Even spacing of moves is therefore somewhat optimistic**, while placing every order at 414 seconds is pessimistic. How far these offset each other is unknown.
```

**19. "Same quantity" table.** The verifier lists 14 of 41 and 14 of 49. Both are right, with different denominators.

Old:

```text
The archives confirm it:
```

New:

```text
The archives confirm it. The table counts included orders. The reference signed 8 more one-hour orders that were still pending at the end, so its 14 failures are 34% of 41 included or 29% of 49 signed one-hour orders. The 49 in the second row is a different count:
```

**20. "Same quantity" table.** Names the split the verifier lists.

Old:

```text
In the archives, 473 of 2,282 reference orders and 492 of 2,442 affordable-fee orders were included later than that.
```

New:

```text
In the archives, 473 of 2,282 reference orders (432 of them within the hour) and 492 of 2,442 affordable-fee orders were included later than 414 seconds.
```

**21. Finding 22.** Puts the caveat beside the numbers and extends it to the declared test.

Old:

```text
The other delays, depths and books are secondary. In each, the forecaster assumes the delay and depth it is scored on.
```

New:

```text
The other delays, depths and books are secondary. In each, the forecaster assumes the delay and depth it is scored on. **They show consistency, not skill:** the same assumptions make the labels and the forecast. The declared test shares this for its one-hour delay. Only the prices are observed.
```

**22. "Same quantity" table.** The verifier found the counts easy to confuse.

Old:

```text
### Fee ceilings

A ceiling is the highest network charge at which a lot still beats both starting amounts. Lots repeat across schedules: 1,509 signed purchases cover 38 date-hours in 8 starts.
```

New:

```text
### Fee ceilings

A ceiling is the highest network charge at which a lot still beats both starting amounts. Lots repeat across schedules: 1,509 signed purchases cover 38 date-hours in 8 starts. The percentages count these repeats, not starts.

Do not compare rates across this report's offer counts:

| Count | What it is |
| ----: | - |
| 1,951 | Unsigned offers used only to check the enumerator |
| 1,509 | Signed purchases of every wallet and schedule, with repeats |
| 150 | Distinct eligible offers by start, hour and size, in 107 date-hours of 9 starts |
| 77 | Those of the 150 that at least one wallet signed, in 38 date-hours of 8 starts |
| 73 | Those of the 150 that nobody signed |
```

**23. Finding 11.** The cache key omitted `delay.expires`. The old advice led straight to the fault.

Old:

```text
Reuse `HazardModel.forecast` for many quotes. `STRESS` is one hour. Pass `{ ...STRESS, delay: SHIPPED.limit }` for the shipped order life. Use the rates as a stress description, not as a gate.
```

New:

```text
`HazardModel.forecast` can be reused for many quotes and any mix of delays since the correction of 22 December. **Before it, a reused model gave two delays that differ only in `expires` the same labels.** Discard results that reused one model across `SHIPPED.mixed` and `SHIPPED.half`. `STRESS` is one hour. Pass `{ ...STRESS, delay: SHIPPED.minute }` for orders that land after a minute, or `SHIPPED.limit` for the last possible moment. With `expires`, rates describe purchases that land. Use the rates as a stress description, not as a gate.
```

**24. "Same quantity" table.** Names the filter.

Old:

```text
`isolatedCycle` on 1,951 recorded offers, with identical
```

New:

```text
`isolatedCycle` on 1,951 recorded unsigned offers, with identical
```

**25. Checks.** Prettier was never clean on `summary.json`. The unguarded tool runs were not disclosed.

Old:

```text
- Every section was produced at least twice, with byte-identical output.
- 58 focused tests pass. ESLint and Prettier are clean, and TypeScript reports the same 370 diagnostics as before, none in these files.
- The log of every path read contains no protected file.
```

New:

```text
- Every section was produced at least twice, with byte-identical output. The corrected cache key changes no section: the two that reuse a model were rerun with it, and the others use a new model per cell or none.
- [correction.json](correction.json) repeats every per-lot figure of `summary.json` exactly and equals the verifier's own one-minute run.
- 62 focused tests pass. ESLint and Prettier are clean, except for the generated JSON files. TypeScript reports the same 370 diagnostics as before, none in these files.
- The logs of paths read by the report runs contain no protected file. ESLint, Prettier and TypeScript ran on this study's files without the guard before the correction, and with it since.
```

**26. Finding 16.** 414 s assumes 6 s blocks.

Old:

```text
- Hourly books cannot identify failures inside 414 seconds. A measurement needs block-level reserves or real receipts.
```

New:

```text
- Hourly books cannot identify failures inside 414 seconds. A measurement needs block-level reserves or real receipts.
- 414 seconds is nominal. Slower blocks lengthen the window. The era starts at a block that is already finalized, which shortens it.
```

**27. Finding 5.** The 90-second stop also follows orders that fill.

Old:

```text
3. **Let a session continue** after a free expiry or a worse requote, once the order is proven absent and its era has passed.
```

New:

```text
3. **Let a session continue** after a late fill, a free expiry or a worse requote, once the order is proven filled, or absent with its era passed. Without this, no row slower than 90 seconds is reachable.
```

**28. Finding 11.** Adds the correction to the commands.

Old:

```text
> docs/reports/smart-hazard/summary.json
```

````

New:

```text
> docs/reports/smart-hazard/summary.json
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/smart-hazard-correction.ts \
  > docs/reports/smart-hazard/correction.json
````

````

**29. Finding 14.** The old text implied that the frozen hash proves the order of events.

Old:

```text
The [protocol](protocol.md) was fixed before any outcome was scored. Its last two amendments came after the first results and say so. [experiments.md](experiments.md) lists every run.
````

New:

```text
**What was fixed before results, and what was not**

- **Before:** the analysis of every hour, the dependence tests, the forecaster and its declared test (11:35 UTC), and the shipped order life (11:49).
- **After the first results:** the table of signed purchases under each delay (12:11), the repaired secondary forecasts (12:27), and the start-weighted and one-minute figures (after the verification). The headline on signed purchases rests on these and is **exploratory**.
- **What the files prove:** less than that. `protocol.sha256` was first written at 11:57 and overwritten at 12:16 and 12:28, after results. It shows the final scored state only. The earlier hashes are in [experiments.md](experiments.md), from my own log, and nobody else can confirm them.

[experiments.md](experiments.md) lists every run.
```

Added: the README section "Corrections after independent verification".
