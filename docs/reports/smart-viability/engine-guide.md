# Replay engine guide for a new policy arm

How to add a rule to the shared-wallet replay, what the rule may see, and how the result is checked. Paths without a directory are in `scripts/bots/`. Line numbers were read on 22 December 2026. [Corrected](#corrections-after-independent-verification) the same day.

Read [`gates.md`](gates.md) for the acceptance rules and [`holdout-boundary.md`](holdout-boundary.md) for the files that must not be opened.

## What to know first

1. **Run inside a calibration snapshot.** The live `src/features/bot-trading` differs from the pinned engine. The study patches do not apply to it.
2. **Decisions are hourly, and each wallet gets one quote per hour.** A rule that needs a faster reaction cannot be tested here.
3. **In the simulation only a 3,600-second delay exposes an order to price risk.** Books change on the hour, quotes fall in the first 15 minutes, and the next longest delay is 2,700 seconds. In the shipped app an order that late expires uncharged. See [Limits of the model](#limits-of-the-model).
4. **The usual hook can add or refuse a buy. It cannot resize a buy or move a sale target.** Those need a ledger patch.
5. **A veto costs more than the skipped hour.** The entry watch is dropped, so the wallet has to watch and confirm again.
6. **Replay whole calendars.** A wallet's receipts carry into its later starts, so changing one start can change the next.
7. **The wallet's drawdown comes from the reference's own trades.** An arm that only adds entries cannot lower it.

## Setup

```sh
repo=/Users/takemiyamakoto/dev/polkaswap-exchange-web
G="$repo/scripts/bots/smart-viability-guard.mjs"
cd "$repo"
root="$(node --import "$G" --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
cd "$root"
```

`createCalibrationSnapshot` (smart-calibrate-snapshot.ts:12) builds a temporary tree with the archived engine sources and checks their digests. It copies every `smart-*.ts` and `smart-*.patch` file from `scripts/bots`, so create your files first and rebuild the tree after editing them. It does not copy `.mjs` files, which is why `G` is an absolute path. Reports, fixtures and `node_modules` are symlinks into the repository. Delete the tree with `rm -rf "$root"` when finished.

## Call graph

```text
driver CLI            feeStudy (smart-affordable-study.ts:154), runCycle (smart-cycle-study.ts:104)
└ withFeeRule / withCycle        patch private copies of the decision wrapper and its audit
  └ withFirstLedger              smart-first-group-study.ts:109, supplies the wallet generator `run`
    └ withCohortLedger           smart-cohort-ledger.ts:64, applies the ledger patches to quant-loop.ts
    └ withCarryReplay            smart-cohort-carry.ts:38, supplies the persistent-impact `play`
      └ dualTrial                smart-dual-margin-study.ts:86, your rule runs here
        └ queueStudy             smart-queue-study.ts:93, reservations
          └ spacingStudy         smart-rotate-spacing.ts:40, quote rotation
            └ phaseReplay        smart-cohort-phase.ts:31, all starts of one schedule
              └ cohortGrant      smart-cohort-study.ts:159, all wallets of one start
                └ shareBook      smart-cohort-book.ts:76, the shared pool and event order
                  └ priceCohortOrder   smart-cohort-book.ts:39, fill or paid failure
```

Hourly replenishment passes `phaseReplay` as `play`. Persistent impact passes the version from `withCarryReplay`.

The wallet is a generator (`cohortWallet`) in the patched `quant-loop.ts`. It yields `{kind: 'quote', at}` and receives a pool. It then yields an order or its next quote. To read the patched file, copy `$TMPDIR/smart-cohort-*/quant-loop.ts` from inside a `withFirstLedger` callback. The directory is deleted when the callback returns.

## Adding a rule

Follow `withFeeRule` (smart-affordable-study.ts:69) for a rule that only adds entries. Follow `withCycle` (smart-cycle-study.ts:58) for one that can also refuse the reference's buys.

1. **Model.** Write a pure function `(bid, xs, ts)` in `smart-NAME-model.ts`.
   - `bid` is `{cash, available, gross, held, timeLeftMs, capitalX, capitalT}`. Amounts are BigInt base units. `held` is the signed DAI minimum, not the expected fill.
   - `xs` and `ts` hold 503 reserves. The last element is the close of the quote hour. Completed history is the first 502.
   - Return a plain JSON value. It is archived and compared with `deepEqual`, so convert BigInt to strings.
2. **Patch.** `smart-NAME-study.patch` swaps the forecast import in both `smart-dual-margin-study.ts` and `smart-dual-margin-audit.ts`. To refuse ordinary buys, also replace `allowBid`, as `smart-cycle-study.patch` does.
   - `applyStudyPatch` (smart-sizing-validation.ts:76) accepts layer names matching `^[a-z]+-(study|family|ledger|validation)$`. NAME must be one lowercase word, so `smart-viability-foo-study.patch` is refused.
   - It applies with zero fuzz and checks the patch digest against the pins.
3. **Driver.** `smart-NAME-study.ts` copies the two sealed files into a private directory, symlinks their imports, applies the patch and loads both. Add your model to the symlink list.
4. **Manifest.** List every input in `protocol.sha256` and check it before and after the run. Write `protocol.md` before scoring anything.
5. **Report.** `smart-NAME-report.ts` audits the ledger and writes `summary.json`. Start from `feeReport` (smart-affordable-report.ts:236).

### Decision sources

`allowBid(arm, source, enter)` (smart-dual-margin-study.ts:78) decides each proposal:

| Source      | When it arises                                                                                                         | `shadow` | `expand` | `screen` |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- | -------- | -------- | -------- |
| `incumbent` | The reference's own early entry. A wallet's first watch passes the regime test and the start's one slot is unused      | signs    | signs    | if enter |
| `ordinary`  | The engine confirmed a buy, or is repeating or retrying one                                                            | signs    | signs    | if enter |
| `extra`     | An unsigned first proposal while no wallet in the group has signed and the slot is unused. At most one per hour, group | no       | if enter | if enter |

`shadow` must equal the archived reference exactly: `assert.deepEqual(shadow.trial, controls[i])`, with `controls` from `firstControls()` (smart-first-group-study.ts:91).

### Hooks in the wallet

| Hook                 | Called                                                                                                                         | Can do                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `advanceWatch`       | An unadmitted first proposal with timing `watch` or `pass`, no earlier watch, no receipts or fees, and more than 25 hours left | Return true to sign now                   |
| `reserveOutput`      | Just before every buy and sale is signed                                                                                       | Return false to skip it, at no cost       |
| `observePatience`    | After each entry decision                                                                                                      | Observe. The rotation clock depends on it |
| `observeReplacement` | Each sale quote, with `raw` target, `hurdle`, `credit`, `blocked`, `partial`                                                   | Observe. The rotation clock depends on it |

`dualTrial` wraps the first two and passes sales straight through. Wrap the hooks again if you need more, and always call the original.

Preserve these properties, because the audits assert them:

- Assess a buy only when no other buy in the group is outstanding. A proposal that passes `allowBid` must end in a signature.
- The audit caches forecasts by start, hour, whole hours left, gross, held, cash and available. If your model uses the live pool or the exact minute, change that key and the audit call together.
- An `extra` entry needs a wallet with no earlier orders and more than 24 hours left.

### Changes that need a ledger patch

Order size, sale targets, sale timing, confirmation length and quote times are decided inside `quant-loop.ts`. Add a `smart-NAME-ledger.patch` on top of `firstgroup-ledger` and a matching study patch, as `withFirstLedger` does. Sizes come from `timingSizes`, `bidCap` and `selectMargin`. Sale targets come from `minimumExitOutput` and `profitableHurdle`. A new ledger also needs a new decision audit.

## What a decision may see

**Allowed**

- Reserves up to and including the close of the quote hour, and the live pool returned for this quote.
- The wallet's own settled cash, fees, receipts and measured past delays.
- Launch reserves and the approved impact limit.
- Whether the group's buy or sale slot is occupied, and whether the group has signed yet.
- Labels from earlier starts of the same panel whose full 336 hours ended at or before this launch (`past`, smart-dual-margin-study.ts:112).

**Not allowed**

- The delay profile, seed or haircut of the schedule, or the half-depth flag.
- The delay an order is about to get, or whether a pending order filled.
- Any later book, the ending price, or whether the group will stay idle.
- Archived outcomes for this start. This includes choosing a rule because it helps on 26 July.

Schedule data is in scope inside `dualTrial` (`s.depth`, `s.haircut`). It is used there only to reconstruct settled receipts. Do not pass it to a model.

## How the market is simulated

**Session.** Each start covers 336 hourly closes after 502 hours of history. The last observable close is 335 hours after launch. Launch approval comes from `launchReview`, and refused starts stay in the ledger as unchanged cash.

**Quotes.** Wallets quote at evenly spaced times in the first 15 minutes and move one place later each hour (`RotationClock`, smart-rotate-clock.ts:39). After an entry watch, or an unsigned whole-lot sale quote, the next quote keeps the same offset, so a confirmation is exactly one hour later. An hour is lost if an order is still pending at its quote time.

**Buys.** The engine proposes a buy from the hourly signal, picks a size, and normally needs a watch followed by a confirmation. A wallet holds one lot at a time. No first buy is signed in the last 24 hours. The latest repeat buy in the archived affordable ledger was at hour 312 of 336.

**Signing.** The minimum is the quoted output less the 0.5% slippage allowance. The pool fee is 0.6% on buys (`net = gross × 994 / 1000`) and 0.600000000000000018% on sales.

**Delay.** `cohortTime` (smart-cohort-clock.ts:44) derives it from the seed, wallet and close. Changing the policy does not change the delay for the same wallet and hour. Mixed schedules share a regime for six hours at a time:

| Regime | Weight | Delays in seconds, equally likely |
| ------ | -----: | --------------------------------- |
| Normal |   7/10 | 12, 30, 60, 90                    |
| Slow   |   2/10 | 180, 300, 600, 900                |
| Stress |   1/10 | 900, 1,800, 2,700, 3,600          |

This archived clock lets every order settle, however late. The shipped app does not.

**Inclusion.** At each instant, orders due earlier settle first, then new quotes see one shared snapshot. The order is repriced on the pool at inclusion with the schedule's 25 or 50 bp haircut. It fills if the output reaches the signed minimum. Otherwise the wallet pays the network fee and nothing else. At half depth only sale reserves are halved.

**Pool impact.** Filled orders move the pool for later wallets. With hourly replenishment the pool returns to the historical book every hour. With persistent impact the change stays until the historical reserves change.

**Fees.** Every included order pays 0.100020612589707326 XOR, filled or not. The 2 XOR allowance covers 19 orders at most. A buy also needs room for one sale fee. No wallet in the archived affordable ledger sent more than 11 orders in one start.

**Reservations.** One buy and one sale may be outstanding per group (`Reservations`, smart-queue-reservations.ts:23). The hold lasts from admission to receipt, including a failed receipt. A refused wallet pays nothing and quotes again at its next slot.

**Sales.** The engine sells the whole lot when the guaranteed output reaches its hurdle. It can split a lot that exceeds the sale limit, but the persistent book asserts `order.sold === 0` (smart-cohort-carry.patch:21), so the second slice stops the run. The archived affordable ledger has no second slice in 5,321 orders.

**Expiry.** Nothing is sold by force. An order still waiting at the last close is `pending`: it has no receipt and no fee. DAI left at the end adds nothing to spendable XOR. It does count in marked XOR.

**Drawdown.** Hourly marks use the historical book at the schedule's depth, not the pool the group has moved. The report gives the maximum fall from a wallet's own peak, in basis points.

## Limits of the model

I counted every order of the reference in the 48 primary schedules. These are repeated simulations of the same ten approved starts.

| Delay               | Orders | Settled on a changed book | Paid failures | Pending at the end |
| ------------------- | -----: | ------------------------: | ------------: | -----------------: |
| 12 to 2,700 seconds |  2,241 |                         0 |             0 |                  0 |
| 3,600 seconds       |     49 |                        14 |            14 |                  8 |

- All 14 paid failures came from 3,600-second delays. All 14 orders that met a changed book failed.
- **For the shipped app the archive overstates paid failures and fills.** An order there can live for about 414 seconds: 30 to prepare and send, then a 64-block signature at a nominal 6 seconds per block. A later order expires with no fill and no charge. The archive settles it as a fill or a paid failure.
- The [lifetime study](../smart-lifetime/README.md) replays the reference with that expiry. All 14 paid failures disappear, and so do about 20% of the fills. The loss of fills follows from the assumed delay mix above. With delays of 12 to 90 seconds nothing expires.
- **Price risk inside the order's life is not modeled at all.** Reserves change only on the hour, so neither the archive nor the lifetime replay can say how often a prompt order fails. Zero failures there is an artifact.
- Today's app also ends the session if an order is not final 90 seconds after sending. Every replay keeps trading.
- To score a new arm with expiring orders, follow `smart-lifetime-study.ts`. The gates still use the archived reference.
- A rule can look safer simply by signing fewer orders in the few stress hours of these three seeds. The gates also ask for the one-hour profile, where the reference had 22 paid failures in 79 orders. In the shipped app every one of those orders would expire.

## Schedules and partitions

`entryCases()` (smart-second-entry-study.ts:59) returns 64 cases in ledger order.

- **48 primary.** Two books × 24 mixed-delay schedules: 5 or 10 wallets, seeds 17, 29 and 43, full or half sale depth, 25 or 50 bp haircut. Each has 14 disjoint starts, ten of them approved. Hourly and persistent cases alternate.
- **12 fixed profiles.** Normal, slow and one-hour delays at seed 17, half depth and 50 bp. Cases 13–15, 18–20, 45–47 and 50–52.
- **4 rolling calendars.** Cases 16, 21, 48 and 53, with 163 overlapping starts, 107 approved.

`entryParts(count)` (:82) splits the cases by estimated work. `entryParts(64)` puts one case in each part. A schedule is never divided. Recent studies ran eight parts, repeated the work in seven, and compared every file.

## Ledger format

`replay.ndjson.gz` has one JSON line per case, packed by `packSecond` (smart-second-entry-report.ts:28). All amounts are strings: natural XOR units in `rows`, base units elsewhere.

| Object                                             | Fields                                                                                                                                                                                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Line, affordable                                   | `kind`, `trial`, `decisions`, `shadow`                                                                                                                                                                                                                                          |
| Line, dual margin                                  | `kind`, `expand`, `screen`, each with `trial` and `decisions`                                                                                                                                                                                                                   |
| Line, second entry                                 | `kind`, `control`, `active`, `pooled`                                                                                                                                                                                                                                           |
| `trial`                                            | `policy`, `replay`, `denials`, `checks`, `arm`, `mode`                                                                                                                                                                                                                          |
| `trial.replay`                                     | `mode`, `schedule`, `carry`, `outcomes`, `decisions` (counts), `logs`                                                                                                                                                                                                           |
| `outcomes[]`                                       | `startMs`, `rows` (one per wallet), `traces` (one per order)                                                                                                                                                                                                                    |
| `rows[]` (`WalletRow`, smart-cohort-metrics.ts:10) | `scenario`, `arm`, `panel`, `phase`, `startMs`, `wallet`, `accepted`, `cashXor`, `markedXor`, `feesXor`, `drawdownBps`, `fills`, `failures`, `open`, `pending`, `cycles`, `failedBuys`, `failedSales`, `collisions`, `collisionMisses`. Cash and marked are changes from 10 XOR |
| `traces[]`                                         | `wallet`, `quotedAt`, `due`, `side`, `input` (net of the pool fee on buys), `minimum`, `fee`, `sold`, `quoteX`, `quoteT`, `inclusionX`, `inclusionT`, `output` or null, `status`, `collision`, `collisionMiss`                                                                  |
| `denials[]`                                        | `startMs`, `wallet`, `at`, `side`, `holder`, `since`, `input`, `minimum`, `fee`, `sold`, `quoteX`, `quoteT`                                                                                                                                                                     |
| `checks[]`                                         | `startMs`, `panel`, `phase`, `wallet`, `at`, `input`, `minimum`, `fee`, `quoteX`, `quoteT`, `state`, `supported`, `advanced`, `forecast`                                                                                                                                        |
| `logs[]`                                           | `wallet`, `startMs`, `firstMs`, `watched`, `compared`, `confirmed`, `admitted`, `sales`, `missing` (hour numbers), `quotes`                                                                                                                                                     |
| `decisions[]`                                      | `startMs`, `wallet`, `at`, `source`, `cash`, `available`, `gross`, `held`, `x`, `t`, `forecast`, `signed`                                                                                                                                                                       |

## Where each metric is computed

| Metric                                                                       | Function                                                        |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------- |
| The nine per-schedule criteria                                               | `cohortComparison`, smart-cohort-metrics.ts:248                 |
| Pooled counts, idle approvals and cash without the best start                | `summarizeAdmissions`, smart-admission-economics.ts:55          |
| Dual wins, wins surviving another fee, start and pair deletions              | `cycleMetrics`, smart-cycle-metrics.ts:94, using `dualOutcomes` |
| Medians, losses, worst wallet, pool and network fees, static fee sensitivity | `earnings`, smart-wallet-earnings-metrics.ts:45                 |
| Wallet by wallet comparison                                                  | `walletChanges`, smart-wallet-earnings-metrics.ts:101           |
| DAI value against holding XOR                                                | `daiOutcomes`, smart-wallet-earnings-report.ts:30               |
| Newly active groups                                                          | `entryActivity`, smart-second-entry-activity.ts:43              |
| Idle reasons                                                                 | `idleReasons`, smart-second-entry-report.ts:154                 |
| Pass or fail against every gate                                              | `viabilityGates`, smart-viability-gates.ts                      |

A dual win needs a settled wallet with more than 10 spendable XOR and a higher DAI value than at launch, compared as exact ratios. Pool one book at a time. Do not add hourly and persistent results together.

## How the audits prove a decision used only the past

- `marginAudit` (smart-dual-margin-audit.ts:89) rebuilds every forecast from reserves `hour … 502 + hour` and the wallet's receipts due before the quote. It requires the archived forecast to match, requires `signed` to match `allowBid`, and matches every buy to one decision. It also replays the pool for each start.
- `auditQueue` (smart-queue-audit.ts:140) checks reservations, refusals, fees and cash.
- `auditRequote` (smart-requote-audit.ts:55) checks first watches and early signatures.
- `reconcileWallet` (smart-cohort-study.ts:96) rebuilds cash, inventory and cycles from receipts during the run.
- `checkActions` (smart-affordable-report.ts:32) requires the candidate to match the shadow until its first different decision.
- `GrantHistory` (smart-latency-history.ts:33) refuses overlapping starts in one receipt history.

Add prefix tests to your model's spec: change every reserve after the quote hour, the delay and the haircut, and require the same forecast.

## Commands and run time

Create your files, build the snapshot, print the manifest, then run. `$out` is an empty directory in your scratch folder.

```sh
s=scripts/bots/smart-NAME
node --import "$G" --import tsx "$s-study.ts" --manifest      # save as protocol.sha256 before scoring
node --import "$G" --import tsx "$s-study.ts" "$out/first" 0 8   # then parts 1 to 7
node --import "$G" --import tsx "$s-study.ts" "$out/second" 0 7  # then parts 1 to 6
for i in $(seq 0 63); do cmp "$out/first/$i.json" "$out/second/$i.json"; done
```

The affordable driver takes a fourth argument, `first` or `repeat`. In `first` mode it reuses archived paths when all decisions agree. That shortcut is valid only for rules whose ordinary buys always sign. Always simulate the second pass in full.

Then, from the repository root:

```sh
node --import "$G" --import tsx "$s-report.ts" --pack "$out/second" > "$doc/replay.ndjson.gz"
node --import "$G" --import tsx "$s-report.ts" "$doc/replay.ndjson.gz" > "$doc/summary.json"
node --import "$G" --import tsx scripts/bots/smart-viability-gates.ts "$doc/summary.json"
```

The gates command needs `hourly` and `persistent` objects shaped like those of the affordable and cycle summaries.

Measured under the guard with two processes on a machine that was also busy with other work. Each run started fresh, so the time includes about 30 seconds of setup. All three outputs matched their lines in the archived affordable ledger.

| Case                           | CPU time | Elapsed | Peak memory |
| ------------------------------ | -------: | ------: | ----------: |
| 38, primary, 5 wallets, hourly |     26 s |    43 s |      0.9 GB |
| 0, primary, 10 wallets, hourly |     36 s |    64 s |      0.9 GB |
| 48, rolling, 5 wallets, hourly |    119 s |   214 s |      1.4 GB |

Expect 35 to 40 minutes for one arm on all 64 cases with one process, and twice that with a shadow arm. That figure is an estimate from single schedules, not a measured full run. Building the snapshot takes 1 to 2 seconds and scoring the affordable ledger took 18 seconds.

To test the setup before writing any code, reproduce one archived line. This is case 38:

```sh
node --import "$G" --import tsx scripts/bots/smart-affordable-study.ts "$out/check" 40 64 repeat
gunzip -c docs/reports/smart-affordable/replay.ndjson.gz | sed -n 39p | cmp - "$out/check/38.json"
```

## Corrections after independent verification

22 December 2026, finding 12 of [verification.md](verification.md).

| Place                             | Before                                                                                                                                            | Now                                                                                                | Reason                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Limits of the model, second point | An order delayed by 15 to 45 minutes "carries no price risk here, and it would in production. The replay therefore probably understates failures" | Such an order expires uncharged in the shipped app. The archive overstates paid failures and fills | The direction was wrong. I had not checked how long a signed order stays valid |
| Same place                        | Nothing about shorter delays                                                                                                                      | Price risk inside the order's life is not modeled, in the archive or in the lifetime replay        | This is the real gap in the failure rate                                       |
| Same place, one-hour profile      | "Check the one-hour profile as well"                                                                                                              | The gates ask for it, but no shipped order can wait that long                                      | It is a stress of the archived simulator, not of the app                       |
| What to know first, point 3       | A 3,600-second delay exposes an order to price risk                                                                                               | Same, plus: in the shipped app that order expires uncharged                                        | Consistency                                                                    |
| Delay table                       | No comment                                                                                                                                        | The archived clock lets every order settle, however late                                           | Consistency                                                                    |

The order counts in the table did not change.
