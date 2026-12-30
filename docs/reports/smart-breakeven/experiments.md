# Experiment log

All times are 22 December 2026 UTC. No trading rule was scored in this study. Every run used the two pinned development panels under `smart-viability-guard.mjs` unless the row says otherwise.

| Time  | Step                                                                           | Frozen beforehand                                                                     | Result and verdict                                                                                                                                                                                              |
| ----- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 11:34 | Protocol frozen (sha256 `4512bd2d…`)                                           | Definitions, formulas, grid, goal thresholds                                          | No market number computed yet                                                                                                                                                                                   |
| 11:37 | Code tried on synthetic random paths, without the guard and without panel data | –                                                                                     | Found the ambiguous index in the recursion and the loose partial-sale bound                                                                                                                                     |
| 11:40 | Amendments 1 and 2                                                             | Lagrangian partial-sale bound, herd without delay, 28-day construction, display grids | Written before any run on market data                                                                                                                                                                           |
| 11:47 | Run 1 started                                                                  | Protocol with amendments 1 and 2                                                      | Stopped twice, unread, after 21 and 30 of its task files. First to add the shipped profile, then because repeated work made it slow                                                                             |
| 11:48 | Amendment 3                                                                    | Shipped order life as a third profile                                                 | Written while run 1 was in progress and unread                                                                                                                                                                  |
| 11:50 | Run 2, three partitions                                                        | Protocol with all three amendments                                                    | Stopped after 68 task files because it was too slow. The formula tables and part of the 22 March start were read                                                                                                |
| 11:56 | Run 3, sale search skips more repeats                                          | Same protocol                                                                         | Stopped after 95 files, too slow under the machine's load. Files in common with run 2 were identical. The 22 March and 5 April price ranges were read                                                           |
| 12:08 | Run 4, floating-point screen before exact arithmetic                           | Same protocol                                                                         | Stopped after 44 files. All were identical to run 3                                                                                                                                                             |
| 12:16 | Run 5, three partitions, single forward pass when the fee budget does not bind | Same protocol                                                                         | Complete, 694 files. All 96 files shared with run 3 were identical. **Verdict:** today's settings fail the second goal threshold in every profile                                                               |
| 12:28 | Amendment 4, share of hindsight profit needed                                  | Post hoc, stated as such                                                              | Derived from run 5. No task was recomputed                                                                                                                                                                      |
| 12:28 | Run 6, two partitions, final code                                              | Protocol with four amendments                                                         | Complete, 694 files at 12:39. Every task file and the packed summary were byte-identical to run 5. **Verdict:** archived as `summary.json`                                                                      |
| 12:33 | Scratch check of the published delayed scan                                    | Its published conditions                                                              | Reproduced all ten counts with a fixed 1.179921875 XOR lot and an already profitable signed minimum. Without that condition the counts match this study's stressed hours to within one. Not part of the summary |

The changes from run 2 to run 5 affect speed only. No definition, grid cell, threshold or displayed table changed after a market number was read. The tests compare the fast program with the trip-by-trip program and with exhaustive search.

## Access audit

Written at 12:05 UTC after the boundary amendment to the [ground rules](../smart-viability/ground-rules.md).

- **Import closure.** The study modules reach `smart-cohort-panels`, `smart-dual-margin-model`, `smart-expiry-model`, `smart-intrahour`, `smart-validation-replay`, `super-smart-compare` and `super-smart-forward`. None of the forbidden modules is among them. The two spec-only additions are `smart-cohort-book` and `smart-execution-research`.
- **Shell searches that were too broad.** Before the amendment, a line count and one word search used the pattern `scripts/bots/smart-*.ts`. That pattern includes the source file `smart-validation-holdout.ts`. Only a total line count and unrelated file names were shown. Two later searches for a TypeScript command used `docs/reports/smart-*/README.md`. That expands a directory the rules exclude from globbing and would have searched `smart-validation-v22/README.md` if it exists. Both returned nothing. No protected content was displayed and no number depends on these commands.
- **Unguarded node commands.** Two scratch scripts on synthetic paths, and short readers of the archived `smart-wallet-earnings`, `smart-second-entry` and `smart-affordable` files, ran without the guard. Nothing in the results comes from them. The reference totals are recomputed by the guarded report.
- **Market data.** Every run on the panels was guarded.

## Checks

- The four specs hold 40 tests and pass under the guard. ESLint and Prettier are clean on the study files.
- TypeScript reports the same 370 existing diagnostics with and without the study files. This compares nine imported modules and is still a failing baseline.
- The reference by start equals `comparator.json` (sha256 `4a65e3df…`) on all 20 rows for approvals, active sessions, dual wins and mean gain.

## Response to independent verification

Written 22 December 2026, 14:52 UTC, after the [audit](../smart-viability/verification.md). It covers findings 3, 14 (break-even row), 15 and 17 and the table "The same quantity with different values".

| Finding                                                | Verdict                                                                     | Evidence                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 3                                                      | **Accepted**, except for one point                                          | The four routes are alternatives on the tested grid. All 26 passing 14-day shipped cells follow one of them, and 28-day sessions already differ                                                                                                                                                                                                                                                        |
| 3, "a capture threshold that was chosen after results" | **Rebutted for the 25% threshold.** Accepted for the "share needed" figures | The rule "κ = 25% of the surplus … in at least 6 of 10" is in section 4 of the original protocol. The file text above the first `---` line still hashes to `4512bd2d7ad6e0143670a17031765e772400e0274dc6f3a9b743e05b8c1513dd`, the value logged at 11:34. Amendment 4 added only the shares needed. The original rule applied to the stressed profile. Its use on shipped costs comes from Amendment 3 |
| 14                                                     | **Accepted**                                                                | Details below                                                                                                                                                                                                                                                                                                                                                                                          |
| 15                                                     | **Accepted and confirmed**                                                  | Recomputed from the archived ledger: 1,157 filled purchases, 61.6 to 118.4 XOR, median 75.1, and 80.9 over 36 quote hours. 156 of them (13.5%) met 66 XOR or less. The audit's falls agree with this study's code: 25.85% and 25.58%, 18.67% and 17.95%                                                                                                                                                |
| 17                                                     | **Accepted**                                                                | The refill assumption now stands beside each large-lot claim                                                                                                                                                                                                                                                                                                                                           |
| Different values                                       | **Accepted**                                                                | The README says which pool depth to use for which purpose                                                                                                                                                                                                                                                                                                                                              |
| Own check                                              | **Error found here**                                                        | Conclusion 2 ranked the 5% limits ahead of the cash floor. For today's lot `summary.json` shows the opposite: 10.90 against 7.30 XOR when only one of them is lifted                                                                                                                                                                                                                                   |

**When Amendment 3 was written.** The protocol labels the first run 11:47 and the amendment 11:50, three minutes later. This log says 11:48. The session transcript shows the run command at 11:46:50 and the append at 11:48:46, so the 11:50 label is wrong and the real gap was about two minutes. In between, the transcript shows only counts of finished files (14 and 17), no result. That supports "unread" but a reader without the transcript cannot check it. `protocol.md` is left as it is.

To check the original protocol text, run this from the repository root:

```sh
python3 -I -c "import hashlib; t = open('docs/reports/smart-breakeven/protocol.md').read(); print(hashlib.sha256((t.split('\n---\n')[0].rstrip('\n') + '\n').encode()).hexdigest())"
```

**What changed.** `README.md`, this log, two specs and `evidence.sha256`. No script changed, so `summary.json` was not regenerated and keeps its hash. `protocol.md` and `protocol.sha256` were not touched. No bound was run on a panel and no cell was rescored. The falls at 75 and 81 XOR are closed-form values from the unchanged model code. One new test pins them, and another pins the pool depths to the archived ledger.

### README, old and new text

Each block shows the wording before formatting. Lines that start with `-` were replaced by lines that start with `+`.

**1. Finding 14.** Amendment 3 followed the start of the first market run.

```diff
- The [protocol](protocol.md) was frozen before any market number was computed. Its fourth amendment is post hoc and marked as such. [Exact results](summary.json) · [Experiment log](experiments.md)
+ **What was fixed in advance.** The [protocol](protocol.md) and Amendments 1 and 2 were written before any run on market data. **Amendment 3 was not.** It defines the "shipped" costs in the headline and was written three minutes after the first market run had started, by the protocol's own time labels (11:47 and 11:50 UTC). The session transcript puts the gap at about two minutes. The log says that the run's output was unread, which a reader cannot check. Amendment 4 was written after the results were read. Everything that rests on Amendment 3 or 4 is **exploratory**: the shipped results from the panels, the list of routes to the goal, and every share of hindsight profit needed. The frozen stressed profile gives the same headline, 8 and 5 of 10.
+
+ [Exact results](summary.json) · [Experiment log](experiments.md) · [Corrections](#corrections-after-independent-verification)
```

**2. Finding 3.** Limits the sentence to the tested grid.

```diff
- With today's lots, only a zero fee passes both goal thresholds.
+ With today's lots, only the zero fee passes both goal thresholds among the five fee levels tested.
```

**3. Finding 15.** 65 XOR is near the low end of observed depths.

```diff
- | 65 XOR is the reference case, taken from archived trade rows. The ten approved starts opened with 75 to 118 XOR |
+ | **81 XOR is typical, 65 XOR is a cautious case.** At the reference's 1,157 filled purchases the pool held 61.6 to 118.4 XOR, median 75.1. The median over the 36 distinct hours is 80.9. The ten approved starts opened with 75 to 118 XOR |
```

**4. Finding 15.** Adds the falls at the observed depths beside the 65 XOR case.

```diff
- | Fall in DAI per XOR needed at 65 XOR, largest lot | **20.98%** with shipped costs, 19.02% with the best costs                                                       |
- | Same after one failed sale                        | 26.42%, or 29.93% if the price also rose 5% before the retry                                                    |
- | Smallest fall that can pay at any lot size        | 19.03%, at a lot of 2.02 XOR                                                                                    |
+ | Fall in DAI per XOR needed, shipped costs  | 65 XOR, cautious |        75 XOR | 81 XOR, typical |
+ | ------------------------------------------ | ---------------: | ------------: | --------------: |
+ | Largest lot today, 1.18 XOR                |       **20.98%** |        20.38% |      **20.09%** |
+ | Same after one failed sale                 |           26.42% |        25.85% |          25.58% |
+ | Same if it rose 5% before the retry |           29.93% |        29.38% |          29.12% |
+ | Lot of 3 XOR                               |           20.12% |        18.67% |          17.95% |
+ | Smallest fall that can pay at any lot size |           19.03% |        17.98% |          17.44% |
+ | Lot size at that smallest fall             |         2.02 XOR |      2.17 XOR |        2.26 XOR |
+
+ With the best costs, the 1.18 XOR lot needs 19.02%, 18.62% and 18.43%.
```

**5. Finding 15.** At 81 XOR the saving is 2.65 points.

```diff
- so size alone saves about two points.
+ so size alone saves two to three points.
```

**6. Finding 15.** Typical depth first.

```diff
- In a 65 XOR pool with shipped costs, the 3 XOR lot needs **20.12%**. With full sale depth it needs 16.31%.
+ With shipped costs the 3 XOR lot needs **17.95%** in a typical 81 XOR pool and 20.12% at 65 XOR. With full sale depth it needs 14.81% and 16.31%.
```

**7. Finding 15.** Adds 75 and 81 XOR.

```diff
- | Lot, XOR              | 65 XOR pool | 100 XOR | 200 XOR | 1,000 XOR | No impact |
- | --------------------- | ----------: | ------: | ------: | --------: | --------: |
- | 1.18, today's maximum |      20.98% |  19.40% |  17.90% |    16.67% |    16.36% |
- | 2                     |      19.03% |  16.36% |  13.77% |    11.62% |    11.08% |
- | 3                     |      20.12% |  16.23% |  12.38% |     9.13% |     8.30% |
- | 5                     |      24.88% |  18.88% |  12.73% |     7.36% |     5.94% |
- | 8                     |      32.76% |  24.35% |  15.22% |     6.84% |     4.57% |
+ | Lot, XOR              | 65 XOR pool | 75 XOR | 81 XOR | 100 XOR | 200 XOR | 1,000 XOR | No impact |
+ | --------------------- | ----------: | -----: | -----: | ------: | ------: | --------: | --------: |
+ | 1.18, today's maximum |      20.98% | 20.38% | 20.09% |  19.40% |  17.90% |    16.67% |    16.36% |
+ | 2                     |      19.03% | 18.02% | 17.54% |  16.36% |  13.77% |    11.62% |    11.08% |
+ | 3                     |      20.12% | 18.67% | 17.95% |  16.23% |  12.38% |     9.13% |     8.30% |
+ | 5                     |      24.88% | 22.67% | 21.57% |  18.88% |  12.73% |     7.36% |     5.94% |
+ | 8                     |      32.76% | 29.71% | 28.18% |  24.35% |  15.22% |     6.84% |     4.57% |
```

**8. Same quantity with different values.** States which of the three published definitions to use.

```diff
- Shipped costs, two charges, one wallet. Both books lie on one constant product curve.
+ Shipped costs, two charges, one wallet. Both books lie on one constant product curve. Use the 81 XOR column for typical conditions and 65 XOR for a cautious plan. The no-impact column repeats the architecture review's definition and is not usable for planning, since price impact is more than half of what a 3 XOR lot needs in pools of 65 to 81 XOR.
```

**9. Finding 15.** Adds the typical depth.

```diff
- At 65 XOR with shipped costs, the fifth wallet in line needs a fall of about 51% and the tenth about 76%.
+ With shipped costs, the fifth wallet in line needs a fall of about 46% in an 81 XOR pool and 51% at 65 XOR. The tenth needs about 68% and 76%.
```

**10. Finding 15.** Shows that the loss table is a cautious case too.

```diff
- in a 65 XOR pool with shipped costs. Fees are included.
+ in a 65 XOR pool with shipped costs. Fees are included. In an 81 XOR pool the +10% column would be 3.7% for the 1.18 XOR lot and 14.2% for 5 XOR.
```

**11. Finding 15.** Adds the typical depth.

```diff
- | XOR per order       | none | 0.0173 | 0.0523 | 0.0917 | 0.1362 | 0.1870 | 0.3136 |
+ | XOR per order       | none | 0.0173 | 0.0523 | 0.0917 | 0.1362 | 0.1870 | 0.3136 |
+
+ In an 81 XOR pool, falls of 10%, 20% and 30% support 0.0237, 0.0992 and 0.1960.
```

**12. Finding 15.** States the range instead of the cautious case alone.

```diff
- Require a fall of at least 26% to be plausible, enough for one failed sale at 65 XOR.
+ Require a plausible fall of about 26%. That covers one failed sale of today's lot in pools of 65 to 81 XOR, where the need is 26.42% to 25.58%.
```

**13. Findings 3, 14.** "Needed" read as a requirement.

```diff
- | Share of shipped profit needed | Reference mean |
+ | Hurdle as share of shipped profit | Reference mean |
```

**14. Findings 3, 14.** Labels both columns and limits their meaning.

```diff
- "Reference mean" is the hourly result per approved session, inactive sessions included.
+ "Reference mean" is the hourly result per approved session, inactive sessions included. The shipped column (Amendment 3) and the hurdle share (Amendment 4) are exploratory. The share is arithmetic for today's lot, shipped costs and hourly prices. It is not a requirement on other designs.
```

**15. Finding 14.** Rests on Amendment 3.

```diff
- Hypothetical cells for shipped costs over 14 days.
+ **Exploratory.** Hypothetical cells for shipped costs (Amendment 3) over 14 days.
```

**16. Finding 17.** Puts the refill assumption beside the large-lot cells.

```diff
- **5% impact limits lifted**
+ **5% impact limits lifted.** These cells assume that the pool refills to its recorded state after each trade, even after lots of 5 or 8 XOR.
```

**17. Findings 3, 14.** Separates what was frozen from what was not.

```diff
- In the stressed profile today's band also passes only at zero fee. With the impact limits kept, 3 XOR lots pass from the 50% fee down.
+ The stressed profile and both thresholds were fixed in the original protocol. There the same cells pass, plus lots of 3 XOR or more at half the fee with the impact limits kept. Today's band again passes only at zero fee.
```

**18. Findings 3, 14.** "Needs" read as a requirement.

```diff
- - **Skill.** Winning both units in 6 of 10 starts needs 62% of hindsight profit today. It needs 42% with 3 XOR lots and 20% with 3 XOR lots at a quarter of the fee.
+ - **Share of hindsight profit (exploratory, Amendment 4).** Within these cells, winning both units in 6 of 10 starts would take 62% of hindsight profit with today's settings, 42% with 3 XOR lots and 20% with 3 XOR lots at a quarter of the fee. These figures describe three tested cells. They are not requirements for other designs.
```

**19. Finding 17.** Puts the refill assumption beside the claim.

```diff
- Over 14 days, the only cells that pass at today's fee use lots of 5 XOR or more without impact limits.
+ Over 14 days, the only cells that pass at today's fee use lots of 5 XOR or more without impact limits, **and they need a refilled pool**. A 5 XOR purchase alone moves DAI per XOR by 12.0% in a 75 XOR pool and 11.2% in an 81 XOR pool. The study takes the next recorded book as if that trade had not happened.
```

**20. Finding 14.** Rests on Amendment 3.

```diff
- | Ten approved starts                      | Best costs | Shipped costs |
+ | Ten approved starts                      | Best costs | Shipped costs, exploratory |
```

**21. Finding 14.** Shows the frozen counterpart.

```diff
- When ten wallets take the same trades throughout a start,
+ The frozen stressed profile gives the same medians (2, 1 and 1) and the same 2 of 10. When ten wallets take the same trades throughout a start,
```

**22. Finding 3.** Limits the answer to what was tested.

```diff
- 1. **Is the goal attainable today?** No. Two of ten starts were out of reach with perfect foresight. Three more needed at least 61.5% of the hindsight profit. The realistic ceiling in this data is about 5 of 10 starts, and those follow the direction of XOR against DAI.
+ 1. **Is the goal attainable today?** No, for one wallet with today's lot, shipped costs and hourly prices. Two of ten starts were out of reach even with perfect foresight. In three more the hurdle was 61.5% to 98.8% of hindsight profit, which is an exploratory measure. That leaves about 5 of 10 starts in this data, and those follow the direction of XOR against DAI. It says nothing about designs that were not tested.
```

**23. Own check, not in the audit.** The order of the last two was wrong for today's lot. Not in the audit.

```diff
- 2. **What binds?** The fixed charge relative to a pool of about 65 to 118 XOR. Next come the 5% impact limits, which cap useful lots near 2 XOR. The 87.2% cash floor comes third.
+ 2. **What binds?** First the fixed charge relative to a pool that held 62 to 118 XOR when the reference bought. With today's lot the 87.2% cash floor comes next. Allowing 3 XOR lots alone raises the shipped hindsight total from 7.24 to 10.90 XOR, while lifting the 5% impact limits alone raises it to only 7.30. Once lots may exceed about 2 XOR, the 5% limits bind.
```

**24. Findings 3, 14, 17.** Alternatives were called necessary conditions.

```diff
- 3. **How much must change?** On the tested grid, with shipped costs over 14 days, one of these:
-    - a zero charge with today's lots;
-    - a charge of 0.025 XOR or less with lots of about 2 XOR;
-    - a charge of 0.075 XOR or less with 3 XOR lots and no 5% limits;
-    - today's charge with lots of 5 XOR or more, no 5% limits and at least about four times today's loss.
-
-    Each is a necessary condition. Each also needs a signal that captures about three to five times as much as today's 5%.
+ 3. **Which changes would make hindsight profit large enough? Exploratory.** The four routes below are **alternatives**. None is a necessary condition. Every 14-day shipped cell that passed both thresholds follows one of them:
+    - a zero charge with today's lots;
+    - a charge of 0.025 XOR or less with lots of 2 XOR or more;
+    - a charge of 0.075 XOR or less with lots of 3 XOR or more and no 5% limits;
+    - today's charge with lots of 5 XOR or more, no 5% limits, at least about four times today's loss, **and a pool that refills after each trade**.
+
+    At most, this says that one of these was needed on the tested grid of fees, lot sizes and impact limits, given these costs, 14 days and the 25% threshold. That threshold was fixed in the original protocol, but it is a convention and the list depends on it. **The list cannot rule out designs outside the grid and must not be used as a requirement list.** Sessions of 28 days already differ: today's lots pass there at half the fee.
+
+    Passing is not a forecast of profit. By the post hoc measure of Amendment 4, winning in 6 of 10 starts at the mildest cell of each route would take 13% to 24% of hindsight profit. The reference captured about 5%.
```

**25. Finding 14.** Rests on Amendment 3.

```diff
- Admit one or two wallets per book.
+ Admit one or two wallets per book, an exploratory figure.
```

**26. Finding 14.** Names both late amendments.

```diff
- - The share of profit needed was added after reading the results. It rearranges reported numbers and changes no threshold.
+ - The shipped profile was added after the first market run had started, and the share of profit needed after the results were read. Both are exploratory. Neither changed a frozen threshold.
```

**27. Finding 17.** Links the limit to the large lots.

```diff
- - Books are exogenous.
+ - Books are exogenous. Large lots depend on this most.
```

**28. Test count.** Two tests pin the corrected figures.

```diff
- Two complete passes with different partitions produced identical task files and an identical summary. All 40 tests passed under the guard, covering the pool simulator, exhaustive search, a trip-by-trip version of the hindsight program and rounding edges.
+ Two complete passes with different partitions produced identical task files and an identical summary. The independent audit regenerated the same summary. All 42 tests pass under the guard, covering the pool simulator, exhaustive search, a trip-by-trip version of the hindsight program, rounding edges and the corrected figures below.
```

**29. New section.** Added "Corrections after independent verification" before "Reproduce".

### Checks after the corrections

- The four specs hold 42 tests and pass under the guard. Two are new. ESLint and Prettier are clean on the scripts, specs and Markdown. `summary.json` stays exactly as the report command prints it, so Prettier would reflow it.
- TypeScript reports the same 370 existing diagnostics with and without the study files.
- `evidence.sha256` was resealed because the README, this log and two specs changed. The earlier seal had sha256 `7102bbf9defc354981c4e82db0a1ca19137e1e0f953ba8c6656ea84dd51db109`. The hashes of `summary.json`, `protocol.md`, `protocol.sha256` and all four scripts are the same in both seals.
- **Access.** Every node command, including ESLint, Prettier and TypeScript, had the guard preloaded, with at most one process at a time. Only named files were opened. Nothing protected was touched.
