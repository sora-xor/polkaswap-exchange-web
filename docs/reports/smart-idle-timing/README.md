# Should Smart enter now or wait in an idle wallet group?

SORA v2 · XOR/DAI · Development simulation · December 21, 2026 UTC

**Keep the existing one-entry rule.** The new model added eight round trips in each liquidity simulation, all losses after fees. Waiting one hour mechanically earned money on every extra first purchase it made, but it displaced more valuable trades. Neither new policy increased spendable XOR in any of the 48 primary comparisons. Both left failures and worst drawdown unchanged.

## What happened to the idle groups

There were 80 approved groups with no submissions under the reference in each liquidity simulation. We can identify those groups only after replaying the reference. Of these, 56 had a qualifying proposal. For the same initial proposals, immediate entry produced more spendable XOR in eight groups, waiting produced more in 24 and the remaining 24 tied.

| Start in 2026 | Idle groups | First eligible quote | Fresh replacement next hour | Enter immediately | Wait one hour |         Model |
| ------------- | ----------: | -------------------: | --------------------------: | ----------------: | ------------: | ------------: |
| March 22      |          24 |                    0 |                           0 |                 0 |             0 |             0 |
| June 28       |           8 |                    8 |                           0 |         +0.903457 |             0 |     −1.439136 |
| July 12       |          24 |                   24 |                           0 |        −30.718620 |             0 |             0 |
| August 9      |          24 |                   24 |                          24 |         +0.604419 |     +0.604419 |             0 |
| **Total**     |      **80** |               **56** |                      **24** |    **−29.210744** | **+0.604419** | **−1.439136** |

The final three columns sum spendable XOR after fees across repeated allocations. They include subsequent trading by any wallet in the group. Results for this subset were identical under both liquidity assumptions. Every nonzero number is tied to a single price history per row.

- **June 28** was a missed opportunity. Immediate entry worked. The model declined and kept reconsidering for 118 hours. All eight purchases eventually received a better guaranteed DAI amount per XOR spent, including both network fees in the price comparison. All eight sold in the last six hours. The sales recovered the principal plus 0.161194 XOR combined before network fees. The fees cost 1.600330 XOR.
- **July 12** explains most of the apparent gain from waiting. All 24 immediate purchases still held DAI at expiry. No fresh substitute appeared in the next hour, so the waiting policy avoided the debit by staying in XOR. Unsold DAI could still have market value.
- **August 9** accounted for all 24 profitable activations under the one-hour rule. Each replacement had the same guaranteed DAI per all-in XOR as the first proposal. Delaying produced exactly the same group cash. Removing this date leaves the waiting rule with no gains in formerly idle groups.

## What changed across all users

Each row covers 2,520 scheduled wallet sessions, including 1,800 approvals in 240 approved groups. Net XOR and fees are per scheduled wallet. Net XOR is the change in spendable balance after fees. A fill is one successful buy or sale. A round trip ends when the entire lot has been sold. Idle counts are approved wallets or groups that submitted nothing.

| Liquidity  | Policy        |   Net XOR | Fees in XOR | Fills | Round trips | Idle wallets | Idle groups | Paid failures | Unsold | Pending | Worst drawdown |
| ---------- | ------------- | --------: | ----------: | ----: | ----------: | -----------: | ----------: | ------------: | -----: | ------: | -------------: |
| Hourly     | Reference     | +0.025782 |    0.053494 | 1,239 |         606 |        1,328 |          80 |             9 |     27 |       8 |          7.91% |
| Hourly     | Immediate     | +0.006453 |    0.062254 | 1,441 |         687 |        1,222 |          24 |            13 |     67 |       5 |          7.04% |
| Hourly     | Wait one hour | +0.022353 |    0.053815 | 1,247 |         610 |        1,324 |          56 |             9 |     27 |       8 |          7.91% |
| Hourly     | Model         | +0.025211 |    0.054175 | 1,255 |         614 |        1,320 |          72 |             9 |     27 |       8 |          7.91% |
| Persistent | Reference     | +0.026628 |    0.044341 | 1,029 |         505 |        1,434 |          80 |             5 |     19 |       0 |          7.91% |
| Persistent | Immediate     | +0.012254 |    0.052812 | 1,227 |         590 |        1,338 |          24 |             6 |     47 |       2 |          6.95% |
| Persistent | Wait one hour | +0.023398 |    0.046374 | 1,077 |         529 |        1,414 |          56 |             5 |     19 |       0 |          7.91% |
| Persistent | Model         | +0.026057 |    0.045022 | 1,045 |         513 |        1,426 |          72 |             5 |     19 |       0 |          7.91% |

The one-hour policy made another 24 early purchases in groups that would eventually have traded. **All 24 lots closed profitably**, earning 0.584850 XOR after fees. Yet total cash in those groups fell by 9.244700 XOR with hourly replenishment and 8.744884 XOR with persistent impact relative to the reference. The August 23 groups alone finished 8.985601 XOR behind in either simulation. Early purchases altered later choices and receipt history. With hourly replenishment the groups completed 20 fewer round trips, offsetting 20 of the 24 gained in idle groups.

After dropping the largest incremental start across all schedules, the waiting policy still trailed by 0.003951 and 0.003737 XOR per scheduled wallet respectively. The model trailed by 0.000615 XOR under both assumptions after the same deletion procedure. Neither new policy passed the [original joint test](../smart-queue/protocol.md) in any primary schedule. Some reference schedules already have zero paid failures. Even allowing ties on that measure would leave the cash shortfall.

## Where the model went wrong

The model predicted a 21.7% chance of another eligible quote on average in the 56 idle groups with an opportunity. The observed rate was 42.9%. Only three dates contributed those opportunities. The mean squared probability error was 0.320 against 0.250 from a constant 50% forecast.

On the 52 immediate proposals with matching wallet, executable quote and estimated delay between the model and immediate simulation, the mean projected probability of profit was 10.5%. In fact 28 of 52 closed profitably. For the eight later bids the model actually selected, its forecast averaged **91.7%**, and **none** closed profitably. These eight all represent the same June start.

Of 1,184 opportunities the model evaluated in previously idle groups, 1,176 failed the majority-profit check at one or both sale depths. The remaining eight passed every check. The projected cost of waiting never decided a rejection in these groups. Improving the frequency estimate alone would leave the main forecasting error unresolved. Future work should estimate the change in whole-group cash from acting now, including displaced later orders and the chance that a late sale fails to cover both fees.

## Delay and calendar checks

The 12 fixed-delay checks used half sale depth, a 50 basis point haircut and seed 17. The model matched the reference at 12–90 seconds. At 3–15 minutes it added one losing round trip per schedule. At an hour it added a paid failure and no fills in each schedule. The mechanical waiting rule trailed on spendable cash in 11 of the 12 checks. Its one gain disappeared after removing the best start.

The following model results use 163 overlapping daily starts per schedule, including 107 approvals. Changes are relative to the reference. No schedule improved the worst drawdown. Only the two ten-wallet gains survived deleting the single strongest start. The overlap prevents treating these results as independent confirmation.

| Liquidity  | Wallets | Extra fills | Extra round trips | Idle wallets | Paid failures | Change in net XOR per scheduled wallet | After best start removed |
| ---------- | ------: | ----------: | ----------------: | -----------: | ------------: | -------------------------------------: | -----------------------: |
| Hourly     |       5 |         +22 |               +11 |          −11 |            +2 |                              −0.000417 |                −0.000645 |
| Hourly     |      10 |         +38 |               +19 |          −15 |             0 |                              +0.000598 |                +0.000273 |
| Persistent |       5 |         +24 |               +12 |          −11 |            +1 |                              +0.000772 |                −0.000421 |
| Persistent |      10 |         +28 |               +14 |          −11 |             0 |                              +0.000417 |                +0.000091 |

## Method and limits

The [protocol](protocol.md) was frozen before scoring these two policies. The [study](../../../scripts/bots/smart-idle-timing-study.ts) ran from a private snapshot of the archived Smart engine. The [temporary patch](../../../scripts/bots/smart-idletiming-study.patch) leaves the existing policy, wallet rotation, hourly comparisons, submission checks, slippage floors, queue reservations and exit rules in force. It changes the decision for an extra opportunity at most once per signal hour. A signed purchase ends eligibility even if it fails. There is still only one early slot across all wallets for each 336-hour grant.

The [model](../../../scripts/bots/smart-idle-timing-model.ts) compares the same proposed amount now and one signal hour later on matched historical reserve paths. It estimates replacement availability from earlier, fully expired groups in the waiting simulation, with one prior success and one miss. History stays separate by market panel, calendar phase, book and schedule. The policy never sees whether the reference would have stayed idle. If it skips, it may reconsider the next fresh quote, even several days later. The forecast prices a single hour of waiting and omits the option to keep deferring.

For the first two hours the forecast applies historical relative moves to the current price and depth. It then assumes the reserves move back to historical levels by hour 24. Both sale depths must show projected spendable cash above the waiting value and pass the unchanged profit, concentration and inventory checks. A new purchase uses the actual fresh quote and wallet. Conditions that differ between wallets or change the subsequent trading of their peers can make realized group cash very different from the model's single purchase.

The projected order assumes a 50 basis point haircut, a whole-lot sale, and a fee-only miss if the projected buy receipt exceeds the lot cap. A receipt can arrive immediately or one hour later in the forecast, weighted by past delays. Actual simulated execution uses shared liquidity, signed minimums, partial sales where applicable, actual simulated delays, and a 25 or 50 basis point haircut. The book's last observation is 335 hours after the start. Later receipts stay pending. Forecasts and the time-to-expiry diagnostic use the nominal 336-hour horizon. This can overstate the time available to sell near the end.

Each primary column represents 24 schedules with five or ten wallets, full or half sale depth and three timing seeds. Mixed delays run from 12 seconds to one hour in six-hour blocks, with 70% fast, 20% slow and 10% stressed. The hourly book resets simulated impact on every close. The persistent book carries it through unchanged observations. Each wallet starts with 10 XOR plus a separate 2 XOR fee budget. Results include pool fees and paid failures. Unsold DAI may retain market value but receives no spendable XOR credit. Refused grants contribute zero. Sessions do not compound.

The same 14 disjoint starts include ten approvals. The two development panels end by December 16, 2026 at 06:00 UTC. Repeated wallet counts, seeds, depths and book assumptions share the same prices. We have already used these panels for many studies. Freezing the rule before this comparison limits further fitting and cannot remove earlier selection bias. No rule was tuned after seeing these results. The holdout stayed untouched. No app behavior or live orders changed.

## Verification

Eight-part and seven-part runs produced byte-identical records across all 64 schedules. Summaries rebuilt from the archive and the second run matched. An independent check repriced primary receipts and reconciled net balances, fees, fills, failures, inventory, pending orders, idle sessions, drawdown totals and strongest-start deletions across all eight policy and liquidity combinations.

All 19 new tests and 135 related regression tests passed. The tests include a no-action replay against the archived control, timing boundaries, maturity of historical labels, adverse prices, fee attribution and tampered records. Prettier and ESLint passed. Scoped TypeScript output matched the existing 370 baseline diagnostics with no additional errors.

## Reproduction

With Node 26 and the pinned Yarn dependencies, verify the [archive](replay.ndjson.gz) and regenerate the [summary](summary.json) in a temporary directory. The summary uses the earlier pinned control and mechanical first-quote ledgers. The archive stores both new ledgers, their original proposals and the model scores in proposal order.

```sh
set -eu
out="$(mktemp -d)"
study=scripts/bots/smart-idle-timing
report=docs/reports/smart-idle-timing
shasum -a 256 -c "$report/evidence.sha256"
node --import tsx "$study-study.ts" --manifest | cmp - "$report/protocol.sha256"
node --import tsx "$study-report.ts" "$report/replay.ndjson.gz" > "$out/summary.json"
cmp "$report/summary.json" "$out/summary.json"
```

To repeat the simulation, continue in the same shell. Each worker takes a zero-based partition number and a total count. Run every part once in a fresh output directory. The single-worker alternative below omits both arguments.

```sh
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(cd "$root" && node --import tsx "$study-study.ts" "$out/trials")
node --import tsx "$study-report.ts" --pack "$out/trials" > "$out/replay.ndjson.gz"
node --import tsx "$study-report.ts" "$out/trials" > "$out/repeated.json"
cmp "$report/summary.json" "$out/repeated.json"
yarn test:unit tests/unit/scripts/bots/smart-idle-timing-*.spec.ts
```
