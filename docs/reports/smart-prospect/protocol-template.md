# Prospective paper study: protocol

**Template, not in force.** Corrected on 23 December 2026, see [the end](#corrections-after-independent-verification). Fill every `OWNER` slot, delete this paragraph and the last three sections, save the file under a new name, and hash it before the first observation:

```sh
shasum -a 256 docs/reports/smart-prospect/NAME.md
```

The hash goes into the ledger's first line (`freeze.protocol`). Any later change makes a new protocol with a new ledger. Recommended values are given next to the slots.

## 1. Question

| Item       | Value                                                                                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Challenger | `OWNER:` ______ (advised: the sealed one-early-entry reference)                                                                                                                                                         |
| Comparator | `OWNER:` ______ (advised: doing nothing, which scores zero). If the challenger is a new rule: the sealed one-early-entry reference                                                                                      |
| Claims     | **Dismissal:** in at least one book the average expected gain is below the worthwhile one. **Gain:** in both books it is above zero. The second is not expected within the horizon ([why](README.md#how-long-it-takes)) |

Files and SHA-256 of both policies, their settings, the replay code and this repository's commit: `OWNER:` ______

One challenger only. Every further challenger needs its own protocol and a share of the error rate fixed here in advance: `OWNER:` ______ (advised: none).

## 2. Ideas tried before

List every policy scored so far on the development panels, with its outcome, and hash the list: `OWNER:` ______

- [registry.ndjson](../smart-viability/registry.ndjson) with at least 140 arms. With that many, even ten wins in ten development starts give only p = 1/1,024, about 0.137 after correction.
- The `control` study. The registry holds a placeholder for it and does not count it yet.
- The arms of all studies after that registry, from their experiment logs, if the registry does not hold them yet. The two windows of [smart-lifetime](../smart-lifetime/README.md) are in the 140.
- Every earlier prospective study that was closed, with its scores. Stopping one and starting again makes two studies.

Put the total into `freeze.ideas`. Development results give no credit here. The score starts at zero.

## 3. Observations

- **Reserved intervals:** `OWNER:` ______ (at least 2026-12-16T06:00:00.001Z to 2027-01-14T16:00:00.000Z, plus any later hours of a sibling trial). They go into the validator's configuration, which refuses to work without the first of them.
- **First observation:** `OWNER:` ______ (advised: after 2027-01-14T16:00Z, option A).
- **History:** 502 completed hourly closes before each launch, plus the quote-hour close. None may be reserved.
- **First launch:** `OWNER:` ______ (advised: 2027-02-04T15:00Z). Later launches follow every 336 hours exactly, whatever the market does.
- **Scheduled launches:** `OWNER:` ______ (advised: 76, which should bring about 54 approved starts). The validator demands every one of them until the study closes.
- **Permission for read-only capture, and its source:** `OWNER:` ______
- **This protocol was frozen before the v22 result was opened:** `OWNER:` yes / no. If no, say who had seen it.

**Unit.** One calendar start of 336 hours with all its wallets, delay seeds, sale depths and haircuts. Starts never overlap. Wallets and schedules are not separate evidence.

**Schedules.** The reference's 24 per book: 5 and 10 wallets, seeds 17, 29 and 43, haircuts of 25 and 50 basis points, half and full sale depth. That makes 180 wallet sessions per start and book.

**Launch approval.** The reference's own rule, computed from history alone, identical for both arms. A refusal is recorded within 30 seconds of the launch, and the start is not scored. Reasons: `rule`, `recorder` (not working at that moment) or `runtime` (changed). A start that is written down later counts as approved.

## 4. Settlement

Every fill of this study is **simulated**. Observed are the pool, block times and, if authorized, receipts of real orders in a separate ledger.

- **Order life:** `OWNER:` ______ (advised: 414 s for both arms, then expiry without charge). The archived one-hour rule is reported separately.
- **Delay:** from the quote to the end of the order, drawn from the empirical distribution measured in stage 1. The receipt carries the quote time plus this delay as `at`, 414 s at most. Without real measurements, every order takes `OWNER:` ______ (advised: the full 414 s, the least favorable value).
- **Price:** the recorded book at the first block after the drawn delay, with the arm's own earlier trades applied. The order fails and pays its fee if the signed minimum does not hold there.
- **Liquidity:** both books. Hourly removes the arm's own impact each hour. Persistent keeps it.
- **Fees:** the live network fee and pool fee at the quote. No reduction that is unavailable to users.
- **An order still open after a session ends** is followed to its end. Unsold DAI counts as zero spendable XOR.

## 5. Records

Format, stages and reasons: [telemetry.md](telemetry.md). Validator: [`smart-prospect-ledger.ts`](../../../scripts/bots/smart-prospect-ledger.ts).

- Every eligible offer of either arm, taken or not, with its book, quote, minimum, reason and simulated outcome. Skipped offers get outcomes too.
- One hourly count of eligible offers, also when it is zero.
- Observed and simulated receipts in separate branches. Tables never add them.
- No addresses, accounts, transaction hashes or free text.

**Decisions are written down at once.** An offer or a stop must be in the file within 30 seconds, the age at which the shipped app refuses a quote, and an offer always before its outcome. The book behind an offer may be 30 seconds old at most. A sale needs DAI from purchases whose receipts are already in the file. An hourly count must follow within an hour. Later it stands for a missed hour.

**Gaps.** An hour is missed if 60 or more of its roughly 600 blocks were not recorded. No arm may quote in it. With up to 24 missed hours a start must be scored, and the claim is about the policy with these outages. With more it **must** be `void` for the reason `gap`.

**A void start still counts.** It enters both tests with the value that is worst for each claim: a loss of 3.0804 XOR per session in `G`, a gain of 0.25 in `L`. One such start ends every chance of `better` and raises the 54 starts for a dismissal to 80. This is why the 5% holds whatever the reason for the gap was. Nobody may leave such a start out, and nobody may choose the value.

**The end.** A start that is still running when the study closes is `void` for the reason `ended`. That line must be written before the start's horizon. Later the result is known and must be scored. After that line only `close` may follow, and the start belongs to no look.

**Adjudication.** A start is scored once in both books, between 336 h and 414 s after launch and 48 h later, in calendar order. Its scores must equal the sums of its receipts under the model named here: `OWNER:` ______ (a label such as `life-414`). Scores are never revised. If a bug is found, the study ends and a new protocol starts with new observations.

**The end of the file.** At least once a day and after every score, write down the time, the number of lines and the SHA-256 of the last line in a place that the recorder cannot change: `OWNER:` ______. The validator needs the last of these notes until the file ends with `close`. The earlier ones are the only proof that `recordedAt` is true: a recorder that lies about the time can only change what follows the latest note.

## 6. Primary endpoint and test

For each approved start and each book: `D` = mean spendable XOR per approved session, challenger minus comparator, from exact integer totals. Losses are never cut.

| Constant                            | Value                                                                                                                                                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Largest loss of a session `B`       | 3.0804 XOR for a wallet of 10 XOR: 1.28 for the last purchase and 18 later charges ([derivation](README.md#the-sequential-test)). Derive it again if the cash floor, the allowance or the network fee changes: `OWNER:` ______ |
| Smallest worthwhile gain `m`        | `OWNER:` ______ (advised: 0.036 XOR, about the reference's development mean)                                                                                                                                                   |
| Gain counted per start, at most `U` | `OWNER:` ______ (advised: 0.25 XOR). Used by the dismissal test only                                                                                                                                                           |
| Error rate per claim                | 5%, one-sided, for all looks together                                                                                                                                                                                          |
| Stakes                              | Gain: 1. Dismissal: 1/4, 1/2, 3/4, 1 with equal weight                                                                                                                                                                         |
| Horizon in approved starts          | `OWNER:` ______ (54 gives an 80% chance of dismissal if there is no true gain, 38 gives 58%)                                                                                                                                   |

Statistics: `G` and `L` in the [README](README.md#the-sequential-test). `studyStreams` in the validator reads the values from a file without problems, and `verdict` decides. Do not enter values by hand. `verdict` is in [`smart-prospect-sequence.ts`](../../../scripts/bots/smart-prospect-sequence.ts) and runs after every start that was scored or lost. Streams: both books against the comparator and, if the comparator is a trading policy, both books against doing nothing. The first verdict other than `continue` is final:

| Verdict        | Rule                                                                 | What may be said, and nothing beyond it                                                                                                                                                                                                                                                                                               |
| -------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `better`       | `G ≥ 20` in every stream at the same look                            | "Averaged over these ___ starts, the expected spendable gain was above zero in both books, in simulated fills on observed prices. This allows for losses of up to 3.08 XOR per session." With a trading comparator, add: "It leaves out starts in which the comparator finishes more than 3.08 XOR per session ahead. None occurred." |
| `dismissed`    | The average of `L` over both books against the comparator reaches 20 | "In at least one book, the average expected gain was below ___ XOR per session, counting at most 0.25 XOR per start." Say how many starts were lost and counted as a gain of 0.25. The challenger is dropped                                                                                                                          |
| `bound broken` | `D < −B` in any stream                                               | No claim. Against doing nothing: the replay or the bound is wrong. Against a trading comparator: it had a windfall                                                                                                                                                                                                                    |
| `horizon`      | None of these by the horizon                                         | "Undecided". Mean, spread and the largest loss may be described. No extension, no change of `m`, no claim from the direction of the result                                                                                                                                                                                            |

**Not allowed after any verdict:** "earned more" without the words above, a statement about future profit, or a t-test as evidence of a gain. A t-test does not notice losses that are rare enough to have stayed away.

The study also ends, without a claim, if a runtime upgrade changes fees or swaps, if the shipped policy or order life changes, or if the pool can no longer be recorded. Scores up to that point stay published.

## 7. The predeclared gates

All lines A to E of [gates.md](../smart-viability/gates.md) are reported at the end, unchanged. "Each start" means each observed start. "Adjacent pair" means two consecutive scheduled starts.

- **A verdict of `better` does not replace the gates.** Every attainable gate must pass as well.
- **A5 and B9 (strictly fewer paid failures)** count as **failed** wherever the comparator has no failure. State the number of such schedules. While these gates stand, the strongest possible conclusion is the sentence for `better`, followed by "gates not passed". This protocol cannot recommend promotion. Owner's decision on their future: `OWNER:` ______ (open, nothing is assumed).
- **One-hour stress (D3)** has no threshold. Report it alone. Threshold: `OWNER:` ______
- **C1 applied to wins that survive another fee:** `OWNER:` yes / no.

**Secondary endpoints**, without any claim: marked XOR, dual wins with 0, 1 and 2 extra charges, dual wins while XOR was flat or down, fills, round trips, idle sessions, expired orders, paid failures, unfinished sessions, worst drawdown, fees, median session and worst 5%. Keep spendable XOR and marked inventory apart. Give counts with denominators and the number of distinct starts and quote hours behind each change.

## 8. Before the first launch

Stage 1 records the pool for the 502 warm-up hours. In each hour, at one fixed minute, one frozen formula computes an unsigned **purchase** quote and an unsigned **sale** quote from the recorded books, each with the minimum that the shipped app would sign. Size: `OWNER:` ______ (advised: 1.09 XOR, the middle order of the hazard study, and its DAI value for the sale). A quote counts as missed if its minimum does not hold 15 blocks later. The two sides are counted separately and never pooled.

**Do not launch if:**

1. `0.2008 · p + 0.6253 · q ≥ 0.26`, with `p` and `q` the shares of missed purchase and sale quotes, or
2. the reference, replayed on the development panels with the measured delays, ends at or below zero spendable XOR in either book. This needs real delays. Without them, write "not tested". It is a decision without an error rate.

| Line for rule 1                      | Index                 | Stop at | Break-even, same rate on both sides |
| ------------------------------------ | --------------------- | ------: | ----------------------------------: |
| Every start counts equally (advised) | `0.2008 p + 0.6253 q` |    0.26 |                                 12% |
| Every lot counts equally             | `0.1375 p + 0.9325 q` |    0.16 |                                3.5% |

Chosen line: `OWNER:` ______.

**Rule 1 is an alarm, not a test with a guaranteed error rate.** At true rates on the break-even line, either line stops in at most 5% of studies under two assumptions:

- **Strength.** Two hours of one start have a correlation of up to 0.08, even when one condition covers all 502 hours. The archive shows 0.036 for purchases and 0.046 for sales, but ten starts leave room for up to 0.16. At 0.15 the advised line stops falsely in 9% and the other one in 7%.
- **Shape.** Miss rates vary between conditions like a beta distribution. If the three weeks are either calm or bad, with the same mean and correlation, the advised line stops falsely in up to 14% at 0.08, 9% at the measured 0.046 and 24% at 0.15. The other line: 12%, 7% and 18%.

Report the correlation that stage 1 itself shows next to the result. Three weeks cannot show the shape.

**What the advised rule finds.** Under the beta shape it stops in 5% to 21% of studies if both true rates are 20%, in 40% to 42% at 30%, and in 76% to 97% in the worst case of the hazard study. **Neither a stop nor a pass proves anything about the true rate.** Report both counts and the hours behind them. If fewer than 502 hours were recorded, compute the threshold again with `stopThreshold` in [`smart-prospect-power.ts`](../../../scripts/bots/smart-prospect-power.ts) for one condition and a correlation of 0.08, and its rate for calm or bad weeks with `falseStopsWithTwoStates`, before anyone looks at the misses.

Eligible offers are unknown before 502 closes exist. In stage 2 their misses are reported by side and by distinct hour. They stop nothing.

Changes to these lines: `OWNER:` ______ (advised: none)

Also required: [chain tests](chain-tests.md) a and e done, the recorder and paper driver tested, both arms reproduced twice with identical bytes on development data, and the validator run on a synthetic ledger.

## 9. Not covered

No real order, no wallet, no change of a default. A live test needs its own authorization. A verdict of `better` would describe one market period with simulated fills. It is not a forecast of profit.

Frozen by `OWNER:` ______ on `OWNER:` ______ (UTC), before the first observation.

## Corrections after independent verification

23 December 2026, for the template of 22 December. Reasons and evidence: [log](experiments.md#response-to-independent-verification).

| Section | Finding | Before                                                              | Now                                                                                  |
| ------- | ------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1, 6    | 8       | Values cut at ±0.25 XOR. "Earned more on average over these starts" | Losses in full, scale 3.28 XOR. Wording names the losses that the claim covers       |
| 6       | 8       | Any loss beyond 0.25 XOR per session fails the challenger           | It counts in full. Only a loss beyond the possible maximum ends the study            |
| 6       | 7       | `not worthwhile` when either book reaches 20                        | `dismissed` when the average of both books reaches 20                                |
| 6       | 8       | Horizon of 57 starts for an 80% chance of confirming                | Horizon chosen for dismissal: 54 starts for 80%                                      |
| 8       | 4       | Interval for missed purchases above 3.1%                            | One index of purchase and sale misses, with its error rates                          |
| 8       | 4       | Four misses in 21 eligible hours end stage 2                        | Withdrawn                                                                            |
| 3, 5    | 9       | Rules for gaps and scores in words only                             | Enforced by the validator: schedule, void starts, receipts, history, end of the file |
| 2       | –       | 138 arms                                                            | 140 arms, `control` not yet counted                                                  |

## Corrections after the second pass

23 December 2026. Numbers in the section above are those of the first correction. Reasons: [log](experiments.md#response-to-the-second-pass).

| Section | Finding | First correction                                                    | Now                                                                        |
| ------- | ------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 5       | 27      | A start void for a gap was only listed                              | It counts in both tests with the value that is worst for the claim         |
| 5       | 27      | `ended` was allowed at the end of the study, and nothing checked it | After it, the validator accepts only the end of the file                   |
| 3, 5    | 27      | Refusals within an hour, no limit for offers                        | 30 seconds for refusals, offers and stops, and offers before their outcome |
| 5       | 27      | Length and digest noted after every score                           | Also once a day, with the time                                             |
| 6       | 29      | Largest loss 3.28 XOR                                               | 3.0804 XOR                                                                 |
| 8       | 30      | Stop at 0.1836 or 0.1012, "at most 5%" without its condition        | Stop at 0.26 or 0.16, with the clustering for which the 5% holds           |

## Corrections after the third pass

23 December 2026. Reasons: [log](experiments.md#response-to-the-third-pass).

| Section | Finding | Second correction                                    | Now                                                                                    |
| ------- | ------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 4       | 42      | No limit for the time of a simulated outcome         | Quote time plus the drawn delay, 414 s at most                                         |
| 5       | 42      | No limit for the age of the quoted book              | 30 seconds                                                                             |
| 5       | 42      | DAI could be offered before its purchase was filled  | Only DAI from receipts that are already in the file                                    |
| 5       | 42      | `ended` was checked by the time it claimed           | By the time it was written. From the horizon on, the start must be scored              |
| 8       | 43      | "At most 5%" named the correlation but not the shape | An alarm. The beta shape is named, with up to 14% false stops if weeks are calm or bad |
