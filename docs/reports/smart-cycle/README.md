# Can Smart profit through a full XOR/DAI price cycle?

SORA v2 · Development replay · 22 December 2026 UTC

**Keep the one-early-entry reference.** The candidate avoided some unfinished positions, but none of the 48 primary schedules met all the predeclared criteria. No extra entry qualified. When price impact persisted, deferring existing bids cost 24 completed trades and 28 sessions that would have finished ahead in both currencies. There is no evidence here that switching users to this rule would improve their returns.

The [protocol](protocol.md) fixed one candidate before scoring. The [results](summary.json) and [replay archive](replay.ndjson.gz) include all schedules. The holdout stayed untouched.

## Wallet results after fees

Each column compares the [reference](../smart-second-entry/README.md) with the full-cycle rule under the same execution clocks. Each policy has 1,800 approved 10 XOR sessions per liquidity model. Another 720 allocations per model failed the existing launch review. A dual win means a settled session finished with more spendable XOR and a greater DAI spot value than at launch.

| Measure                                            | Hourly replenishment, reference → candidate | Persistent impact, reference → candidate |
| -------------------------------------------------- | ------------------------------------------: | ---------------------------------------: |
| Filled orders                                      |                               1,239 → 1,243 |                              1,029 → 969 |
| Completed round trips                              |                                   606 → 610 |                                505 → 481 |
| Idle approved sessions                             |                               1,328 → 1,328 |                            1,434 → 1,470 |
| Paid failures                                      |                                       9 → 9 |                                    5 → 5 |
| Unfinished sessions                                |                                     27 → 23 |                                   19 → 7 |
| Worst individual drawdown                          |                               7.91% → 7.91% |                            7.91% → 7.91% |
| Total pool and network fees in XOR                 |                           134.805 → 135.238 |                        111.740 → 105.289 |
| Aggregate spendable gain in XOR                    |                           +64.970 → +68.815 |                        +67.103 → +78.198 |
| Aggregate gain including marked inventory in XOR   |                           +92.466 → +92.959 |                        +85.826 → +85.712 |
| Median spendable gain across approvals in XOR      |                                       0 → 0 |                                    0 → 0 |
| Median DAI return across approvals                 |                             −0.63% → −0.63% |                          −0.63% → −0.63% |
| Dual wins at expiry                                |                                   192 → 194 |                                166 → 138 |
| Dual wins when holding XOR was flat or down in DAI |                                     74 → 74 |                                  74 → 74 |
| Dual wins surviving one extra network fee          |                                     61 → 61 |                                  49 → 49 |

Fees are already deducted. Spendable gain compares final free XOR with starting XOR. Marked gain also values unsold DAI. The totals add repeated simulations of the same dates and cannot be compounded into one user's return. In each candidate book, 1,179 of 1,800 approvals lost DAI value, versus 1,260 if they had held XOR. Relative improvement can still leave the user poorer in DAI.

**Where the extra spendable XOR came from.** With persistent impact, the aggregate spendable shortfall in open positions shrank from 20.090 to 6.593 XOR. That more than accounts for the 11.095 XOR increase in cash. Including inventory, value fell by 0.113 XOR. In that model 13 approvals gained cash relative to the reference, 28 lost cash and the rest were unchanged. With hourly replenishment 10 improved and four worsened.

**Dependence on one date.** All the hourly net gain and both extra dual wins came from the June 28 start. Removing that start leaves zero improvement. With persistent impact June 28 contributed +12.268 XOR and four fewer dual wins. September 6 contributed −1.173 XOR and 24 fewer dual wins. The other starts contributed zero net cash change. Both models also failed the test omitting any adjacent pair of starts.

## Did the price recover in time?

This descriptive check values the same final settled XOR balance at the last successful sale's pre-inclusion spot and at expiry. It keeps any later fees in both valuations. An expiry-only win required subsequent XOR appreciation. A sale-only win lost its DAI advantage by expiry.

| When the wallet was ahead in both units | Hourly, reference → candidate | Persistent, reference → candidate |
| --------------------------------------- | ----------------------------: | --------------------------------: |
| At both marks                           |                       34 → 34 |                           34 → 34 |
| Only at expiry                          |                     158 → 160 |                         132 → 104 |
| Only at the last sale                   |                       24 → 24 |                           48 → 48 |
| At both marks after an extra fee        |                       16 → 16 |                           16 → 16 |

The candidate changed only the number of wins that needed a later recovery. Even with hourly replenishment, 160 of 194 dual wins depended on the price rising after the last sale. The extra charge removes the entire two-win improvement.

## Why trading did not broaden

- **Concentrated exits.** Of 1,426 hourly and 1,424 persistent proposals for additional first orders, 1,378 and 1,376 had historical matches. In each model only 16 had a confirmed dual win at both depths. Eight showed positive net credit and survived removing their best 24 hours of entry origins. Zero survived also testing removal of the best sale receipt hour separately. Overlapping entries could depend on the same exit.
- **Deferred purchases.** With hourly replenishment, 16 deferrals affected 14 allocations. All 14 later signed. With persistent impact, 562 deferrals affected 166 allocations and just four later signed. Wallets can propose repeatedly after a deferral. Only 36 previously active approvals became idle. Many wallets that could propose after a deferral were already idle in the reference. Neither model activated a previously idle approval.
- **Forecast error.** On matched first orders from the reference, the new forecast averaged 9.0% hourly and 9.6% persistent against observed first-lot dual wins of 142/400 and 116/294. Mean squared probability error (Brier score, lower is better) worsened from 0.333 to 0.368 and 0.389 to 0.421 versus the [previous forecast](../smart-dual-margin/README.md). Even a constant 50% forecast scores 0.250. Equal weighting by start also favors the previous forecast. These comparisons isolate the first lot and freeze its proceeds through expiry. The scores omit 72 unmatched first submissions in each model, including 24 wins. The paired samples span only six starts. The model's conservative scenario fractions are unsuitable as calibrated probabilities.
- **Missed winners.** On the original paths, the candidate flagged 10 hourly and 40 persistent first submissions for deferral. Four and 28 respectively were dual-winning first lots. None was a failed buy. These counts describe the reference paths before queue changes.

### What if we had entered idle groups anyway?

The [retrospective check](../../../scripts/bots/smart-cycle-opportunity.ts) isolated each eligible unsigned bid in an otherwise idle reference group. It used the offered size, half sale depth, 50 basis point haircuts, one hour on each leg, hourly historical liquidity, the first profitable whole sale and paid retries. It omits competing orders and any later strategy vetoes. It is a diagnostic on realized prices, excluded from the decision rule. The two models have the same idle-group results, counted once.

| Start in 2026 | Idle groups | Distinct offer hours | Hours with a dual win | Hours still winning after one extra fee |
| ------------- | ----------: | -------------------: | --------------------: | --------------------------------------: |
| March 22      |          24 |                    0 |                     0 |                                       0 |
| June 28       |           8 |                   21 |                     0 |                                       0 |
| July 12       |          24 |                    3 |                     1 |                                       0 |
| August 9      |          24 |                   40 |                     0 |                                       0 |
| Total         |          80 |                   64 |                     1 |                                       0 |

The single winning hour appeared in 24 repeated simulations. Taking the first opportunity in each of the 56 groups with an offer would have left 32 positions open with a failed sale each. This check covers only eligible offers and this exit rule. Other times, sizes or exit policies could behave differently.

### Delay stress

The fixed one-hour stress used 150 approved sessions per model at half sale depth with 50 basis point haircuts. The hourly result was unchanged at −1.603 spendable XOR, 14 round trips, 13 failures and six dual wins. Under persistent impact the result improved from −0.239 to +1.163 spendable XOR. Failures fell from nine to eight and worst drawdown from 4.56% to 2.83%, while round trips fell from 13 to 12, idle approvals rose from 128 to 130 and dual wins fell from seven to six. Both models still had only two dual wins after the extra charge. Neither shorter delay profile nor the overlapping calendars produced more round trips in either book. All diagnostic schedules remain separate from the primary comparison.

**Next experiment.** Prioritize measuring whether a genuinely cheaper execution route could make additional trades viable. On a separate forward paper sample, record the actual available fee, minimum received, rejected quotes and delayed fills for both legs. Compare the fee each completed trade could bear against the observed charge, with a reserve for one failed sale. Keep the reference fixed and group results by disjoint starts. The current panels give little reason to loosen the exit test or tune another entry threshold.

## From buying DAI to recovering purchasing power

A wallet starts with 10 XOR including its 2 XOR fee allowance. A buy spends XOR to acquire DAI. The wallet benefits in XOR terms if it sells that DAI back when XOR is cheaper. If XOR is still cheap at expiry, the wallet may have gained XOR while losing DAI purchasing power. The [previous study](../smart-execution-research/README.md) found that most settled wins in both units depended on appreciation after the last sale.

Write P for DAI per XOR, C for starting XOR, W for settled XOR after a sale, and G for the net gain on that lot. At a particular valuation time, the joint surplus in XOR is

```
S = W − max(C, C × P_launch / P_mark)
```

A strict win requires S above zero. For example, with 10.2 XOR at the end of a 10 XOR session, a price 3% below launch leaves the wallet down 1.06% in DAI. Recovery to the launch price gives a 2% gain in both units. DAI values are spot marks. A final conversion to DAI would require its own executable quote, fees and market impact.

The [model](../../../scripts/bots/smart-cycle-model.ts) examines only 502 completed hourly reserve observations before each proposal. Each historical scenario must finish before the quote hour. No later observation informs the price or timing of an order. A scenario follows one continuous series of observations through each of the following steps.

1. **Match the entry.** Keep the first hour of each run of identical reserves. The same gross buy must quote at least the proposed DAI minimum and at most one network fee’s worth more. If the proposed minimum is D, the historical minimum is M, gross XOR is q and the fee is f, require 0 ≤ q × (M − D) ≤ f × D. This prevents a rich purchase from being paired with a sale on a path where that inventory was never available.
2. **Attempt settlement.** Delay the historical bid one hour and test against its own minimum. A miss spends one fee. On success use only D for the exit forecast. This is conservative when M exceeds D. The actual shared-wallet simulation settles each purchase at its simulated output.
3. **Find a sale.** Test the first profitable whole sale at both full and half depth with 5% maximum impact, pool costs and a 50 basis point execution haircut. Check delivery one hour after signing. A failure spends another fee and requires two fresh, qualifying, nondecreasing quotes before retrying. Respect the remaining budget and expiry. Unsold DAI gets zero spendable credit. The actual policy keeps its existing partial sale and retry behavior.
4. **Test the recovery.** Compare wealth at the sale and at expiry. Classify an expiry win as immediate or dependent on subsequent appreciation. Require a dual win on the preceding hour as well if already sold then. Credit at most G and the smaller of the two surpluses. A positive lot that falls short of this requirement earns no credit. A missed bid or unclosed position bears its full spendable shortfall. The surplus calculation rounds required wealth up in integer base units. Win counts use exact cross-products.
5. **Reject concentrated evidence.** Both depths need more confirmed wins than misses and unclosed purchases combined. Net credit must stay positive after deleting the best consecutive 24 origin hours and, separately, all credit from the best sale receipt hour. Hours with no matches count as zero, including at sample edges. This tests whether many apparent opportunities really depend on one exit.
6. **Preserve existing orders by default.** Defer an existing proposal only when its minimum has deteriorated since the preceding hour, both depths show more buy misses than wins surviving another fee, and cash is negative even after removing the worst 24 origin hours. A deferral submits nothing, spends nothing and promises no later order. Otherwise keep the original decision. Only an unsigned group can use an extra opportunity, at most once per hour, with the same single early slot and queue restrictions.

The fixed development charge was **0.100020612589707326 XOR per included order**. The extra fee test charges a hypothetical additional fee on fixed settled receipts. It is distinct from the actual failed attempts charged in the execution replay. A wallet with unsold inventory or a pending transaction cannot count as a settled winner.

## Scope and checks

The [protocol](protocol.md) and [input digest](protocol.sha256) were frozen before scoring. The [driver](../../../scripts/bots/smart-cycle-study.ts) changes only entry decisions in a temporary copy of the prior study. It preserves the cash reserve, gross sizes, queue reservations, hourly confirmations, rotation, fees and sale policy. Each reference history runs alongside the candidate using identical clocks. Earlier reconciled receipts can affect later decisions, even across fresh allocations.

The two reused development panels end December 16, 2026 at 06:00 UTC. Each main book has 24 schedules across 14 disjoint 336-hour starts, ten of which passed review. Five or ten competing wallets, three clock seeds, 25 or 50 basis point execution haircuts, and full or half sale depth reuse those same prices. Mixed delays range from 12 seconds to one hour. These are assumed timings. The two books model replenishment every hour or persistence of simulated impact until historical reserves change. Separate diagnostics use fixed delay profiles and overlapping dates. Schedules, wallets, repeated prices and overlapping paths are dependent. Removing a date changes attribution only, leaving later decisions as recorded.

The [independent reconstruction](../../../scripts/bots/smart-cycle-reconstruct.ts) uses archived, originally unsigned proposals and earlier paid receipts to reconstruct the reference decisions. Whenever the policy would change an action, the entire candidate calendar runs again. A [separate audit](../../../scripts/bots/smart-cycle-report.ts) checks the books, forecast prefixes, order permissions, first divergence, balances, queue and settlement traces. Joint outcomes and both whole-start omission tests use [paired accounting](../../../scripts/bots/smart-cycle-metrics.ts). The holdout stayed untouched. No wallet, network order, app default or deployment changed.

## Reproduction

From the repository root with Node 26, first verify the evidence and regenerate the summary without rerunning the strategy.

```sh
set -eu
doc=docs/reports/smart-cycle
report=scripts/bots/smart-cycle-report.ts
out="$(mktemp -d)"
shasum -a 256 -c "$doc/protocol.sha256"
shasum -a 256 -c "$doc/evidence.sha256"
node --import tsx "$report" "$doc/replay.ndjson.gz" > "$out/summary.json"
cmp "$doc/summary.json" "$out/summary.json"
```

For a full replay, continue in the same shell. Each partition contains complete schedule histories. Workers can run concurrently within a pass.

```sh
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(
  cd "$root"
  for part in 0 1 2 3 4 5 6 7
  do
    node --import tsx scripts/bots/smart-cycle-study.ts "$out/first" "$part" 8
  done
  for part in 0 1 2 3 4 5 6
  do
    node --import tsx scripts/bots/smart-cycle-reconstruct.ts "$out/second" "$part" 7
  done
)
for i in $(seq 0 63)
do
  cmp "$out/first/$i.json" "$out/second/$i.json"
done
node --import tsx "$report" --pack "$out/first" > "$out/replay.ndjson.gz"
cmp "$doc/replay.ndjson.gz" "$out/replay.ndjson.gz"
```

Both passes agreed byte for byte on 64 schedules. The audit checked 20,086 proposal records across both arms, including repeated decisions. Local checks passed for 80 tests in 13 files, ESLint and Prettier. The focused TypeScript comparison reproduced the same 370 existing diagnostics as the baseline with no new diagnostics. The project type check remains unclean.

```sh
d=tests/unit/scripts/bots
yarn test:unit "$d"/smart-cycle-*.spec.ts \
  "$d"/smart-dual-margin-model.spec.ts "$d"/smart-dual-margin-metrics.spec.ts \
  "$d"/smart-expiry-model.spec.ts "$d"/smart-first-group-scores.spec.ts \
  "$d"/smart-cohort-book.spec.ts "$d"/smart-queue-audit.spec.ts \
  "$d"/smart-second-entry-activity.spec.ts "$d"/smart-wallet-earnings-metrics.spec.ts
```
