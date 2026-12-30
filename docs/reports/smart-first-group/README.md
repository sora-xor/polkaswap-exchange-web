# Smart first entries in idle wallet groups

SORA v2 · XOR/DAI · Development simulation · December 21, 2026 UTC

**Keep the one-entry reference.** The model rejected every extra opportunity on the disjoint starts. Simply taking the first eligible quote increased trading in all 48 primary comparisons, yet earned more spendable XOR in only two. The model underestimated the chance of a profitable exit and failed to distinguish the best time to enter. Neither approach met the [predeclared criteria](protocol.md).

## Where the missed trades were

Each liquidity assumption had 80 approved group sessions with no submissions under the control. The same 56 had an eligible first quote. All 56 first purchases filled in the mechanical comparison. **32 groups earned more XOR after fees and 24 were still in DAI at expiry.** The 24 unclosed positions outweighed the 32 gains. The other 24 groups had no eligible quote.

| Grant start in 2026            | Idle groups | With a quote | Profitable at first entry | Profitable only at a later quote in hindsight | Change in spendable XOR from taking the first quote |
| ------------------------------ | ----------: | -----------: | ------------------------: | --------------------------------------------: | --------------------------------------------------: |
| March 22                       |          24 |            0 |                         0 |                                             0 |                                                   0 |
| June 28                        |           8 |            8 |                         8 |                                             0 |                                           +0.903457 |
| July 12                        |          24 |           24 |                         0 |                                            24 |                                          −30.718620 |
| August 9                       |          24 |           24 |                        24 |                                             0 |                                           +0.604419 |
| Total per liquidity assumption |          80 |           56 |                        32 |                                            24 |                                          −29.210744 |

The cash column includes the full group session and any later ordinary trades. Totals sum repeated simulated allocations. For the 600 wallet sessions in those groups, the average spendable change was −0.048685 XOR. There were 96 fills, 36 complete round trips and no paid failures. The unclosed positions still had DAI exposure. A decline in spendable XOR does not measure a final realized loss on that DAI.

## Overall activity and returns

The arrows compare **the reference → taking the first eligible quote** regardless of forecast. The model exactly matched every reference ledger. Each column covers 2,520 scheduled wallet sessions including 1,800 approvals. A fill is a successful buy or sale. A complete round trip requires a sale of all purchased inventory. An approved wallet is idle only if it submitted nothing.

| Measure                                                   |  Hourly replenishment |     Persistent impact |
| --------------------------------------------------------- | --------------------: | --------------------: |
| Mean spendable XOR change after fees per scheduled wallet | +0.025782 → +0.006453 | +0.026628 → +0.012254 |
| Mean fees in XOR per scheduled wallet                     |   0.053494 → 0.062254 |   0.044341 → 0.052812 |
| Filled orders                                             |         1,239 → 1,441 |         1,029 → 1,227 |
| Completed round trips                                     |             606 → 687 |             505 → 590 |
| Idle approved wallet sessions                             |         1,328 → 1,222 |         1,434 → 1,338 |
| Entirely idle groups out of 240                           |               80 → 24 |               80 → 24 |
| Paid failures                                             |                9 → 13 |                 5 → 6 |
| Unsold positions                                          |               27 → 67 |               19 → 47 |
| Pending orders                                            |                 8 → 5 |                 0 → 2 |
| Worst individual drawdown                                 |         7.91% → 7.04% |         7.91% → 6.95% |

The decision cannot know whether a group would otherwise stay idle. In the 160 groups that would eventually have traded, the mechanical rule reduced spendable XOR by a further 19.498750 under hourly replenishment and 7.011931 under persistent impact. The lower maximum drawdown occurred alongside more unsold positions. Portfolio marks and available XOR answer different questions.

## What the forecast missed

All 1,200 scored hours in originally idle groups failed the majority-profit test at one or both sale depths. Neither the estimated cost of waiting nor the one-entry cap caused these rejections. Among the 56 first orders actually placed by the mechanical comparison, the model predicted a mean **7.5%** chance of profit at the evaluated sale depth. **57.1%** closed profitably. These orders came from only three start dates. Most of the forecast errors repeated the same price moves.

The separate question of whether a still-idle group would eventually submit an order was scored once per unchanged group with a quote. The model predicted 41.9% on average and observed 100 signatures in 156 groups, or 64.1%. Its mean squared probability error was 0.226 against 0.250 for a constant 50% forecast. Removing one start could increase the error to 0.257. These estimates are too fragile to rely on for live trading.

### Could a later entry have worked?

A separate [retrospective review](review.json) tested each quote in isolation against the recorded hourly books and simulated inclusion times. It kept the quoted order, charged both fees and required a whole-lot sale with positive guaranteed proceeds that survived its delay before expiry. The hypothetical seller knew which attempts to skip, paid no failed sale fees and faced no other simulated wallets. This optimistic diagnostic cannot be implemented as a trading rule.

Of 1,200 alternative purchases, 696 had at least one such exit and 504 had none. These alternatives compete for the same capital and cannot be added together. In the July 12 sessions the first quote failed this test, but later quotes passed in all 24 schedules. The model gave those quotes no useful preference.

Within each group we compared pairs of quotes, one with and one without a feasible exit. The lower of the two predicted profit probabilities ranked the feasible quote higher only **45.2%** of the time on average, counting ties as half. A constant score gets 50%. The model needs a better estimate of the exit price and available depth before expiry. Loosening its profit threshold on these few dates would risk fitting their outcomes.

## Execution delays and overlapping starts

In all 12 fixed-profile checks at half sale depth, 50 basis points and seed 17, the model left the control unchanged. These checks covered 12–90 seconds, 3–15 minutes and a full hour under each liquidity assumption and wallet count.

The model did act on the other 163 overlapping daily starts, 107 of which were approved. Each schedule added three early purchases. All three closed profitably, yet the full wallet results depended on group size. The table shows changes versus the one-entry reference. Drawdown is the change in the worst individual maximum, in basis points.

| Liquidity  | Wallets | Extra fills | Extra round trips | Idle wallets | Paid failures | Open positions | Drawdown | Extra XOR per scheduled wallet |
| ---------- | ------: | ----------: | ----------------: | -----------: | ------------: | -------------: | -------: | -----------------------------: |
| Hourly     |       5 |          +6 |                +3 |           −3 |             0 |              0 |        0 |                      −0.000426 |
| Hourly     |      10 |         +13 |                +7 |           −6 |            −1 |             −1 |      −14 |                      +0.000759 |
| Persistent |       5 |          +6 |                +3 |           −3 |             0 |              0 |        0 |                      −0.000426 |
| Persistent |      10 |          +7 |                +4 |           −4 |            −1 |             −1 |      −14 |                      +0.000661 |

Only the ten-wallet hourly schedule activated previously idle groups. A June 24 intervention gained 0.431352 XOR in that group. Changed receipt history also led to a previously idle July 8 group trading and losing 0.271653 XOR without a new intervention. Both ten-wallet improvements turned negative when their strongest start was removed. The overlapping observations do not qualify the policy for promotion.

## How the comparison works

The [predeclared protocol](protocol.md) kept one early signature per wallet group over 336 hours. The [study](../../../scripts/bots/smart-first-group-study.ts) recreated each [one-entry control](../smart-second-entry/README.md) before applying the new rule. The group is eligible for an additional opportunity only until its first actual submission. Pending and failed buys end that eligibility. Scoring uses at most one fresh proposal per signal hour, preserves the existing priority order and does not interrupt a reserved hourly confirmation. Any purchase consumes the same early slot. A later ordinary trade can still occur.

The [private ledger patch](../../../scripts/bots/smart-firstgroup-ledger.patch) exposes two types of fresh quotes. A watch would normally wait for confirmation. A probe marked `pass` has cleared the initial amount, floor, budget and liquidity checks but lacks the original historical exit support. The model can replace that support test with its forecast. Explicit vetoes, the existing size, the final price check and shared reservations remain in force. The first-quote benchmark bypasses only the added forecast requirement. Its outcomes illustrate what can happen when prioritizing activity.

The [model](../../../scripts/bots/smart-first-group-model.ts) estimates the chance of any later signature from earlier approved groups that were still idle at the same elapsed time. Groups must have expired by the current start. Histories stay separate by policy, panel, nonoverlapping calendar phase and schedule. One prior success and one prior miss put the estimate at 50% when no history is available.

[Next](../../../scripts/bots/smart-next-model.ts) uses historical reserve movements applied to the current quote to estimate what the proposed lot and a later alternative can earn. It weights same-hour and next-hour settlement using past observed delays. The model values waiting by multiplying the positive projected cash conditional on a later signature by the estimated group signing probability. A candidate must beat that amount, show positive projected cash without its best path, have more than half its forecast weight in profitable completions and limit expected unsold debit to one sale fee. Both sale depths must agree. This proxy does not identify which wallet would actually trade next.

For evaluation the [shared book](../smart-cohort/protocol.md) uses five or ten wallets, three timing seeds, 25 or 50 basis points of settlement haircut, full or half sale depth and two replenishment assumptions. Mixed delays span 12 seconds to one hour, with 70% fast, 20% slow and 10% stressed six-hour blocks. One book resets hourly. The other carries private impact across unchanged observations. Each wallet starts with 10 XOR and a separate 2 XOR network budget. Results include pool fees and paid failures. Unsold DAI has no spendable XOR credit and can still have market value. Refused grants contribute zero and sessions do not compound.

The 14 disjoint starts include ten approvals. Repeated wallets, clocks and overlapping windows do not provide independent evidence. The two development panels end December 16, 2026 at 06:00 UTC. After inspecting opportunity types in an unchanged control, we froze the experimental rules before scoring the new policies. Repeated work on these panels still risks overfitting. No thresholds were fitted to the results. The holdout stayed untouched and there were no production, app or live trading changes.

## Verification

Two runs using seven and eight partitions produced byte-identical records for all 64 schedules. Each one-entry control matched the previous archive exactly. The regenerated summaries and exit reviews matched. An independent calculation from receipts and wallet balances verified primary cash, fills, round trips, idle approvals, failures, pending orders and maximum drawdown.

All 31 new tests and 104 related regression tests passed. Prettier and ESLint passed. The scoped TypeScript comparison matched the existing 370 baseline diagnostics without adding an error.

## Reproduction

Use Node 26 with the repository's pinned Yarn dependencies. From the repository root, recompute the [summary](summary.json) from the saved [archive](replay.ndjson.gz). The archive uses the same ordering as the previous study. It includes observed control forecasts, the complete model replay, and the first-quote comparison on primary schedules. The original control ledgers come from the previous pinned archive.

```sh
set -eu
out="$(mktemp -d)"
script=scripts/bots/smart-first-group
report=docs/reports/smart-first-group
shasum -a 256 -c "$report/evidence.sha256"
node --import tsx "$script-study.ts" --manifest | cmp - "$report/protocol.sha256"
node --import tsx "$script-report.ts" "$report/replay.ndjson.gz" > "$out/summary.json"
cmp "$report/summary.json" "$out/summary.json"
```

The [exit availability review](review.json) additionally requires the archived development engine. Continue in the same shell to reproduce both that diagnostic and the full trading experiment. Parallel workers can append a zero-based part number and the number of parts to the study command. Run every part once per fresh directory.

```sh
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(cd "$root" && node --import tsx "$script-review.ts" "$report/replay.ndjson.gz") > "$out/review.json"
cmp "$report/review.json" "$out/review.json"
(cd "$root" && node --import tsx "$script-study.ts" "$out/trials")
node --import tsx "$script-report.ts" --pack "$out/trials" > "$out/replay.ndjson.gz"
node --import tsx "$script-report.ts" "$out/trials" > "$out/repeated.json"
cmp "$report/summary.json" "$out/repeated.json"
```
