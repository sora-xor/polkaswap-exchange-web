# Smart Requote and the cost of waiting for a replacement buy

SORA v2 · XOR/DAI · Development replay · December 20, 2026 UTC

**Keep hourly confirmation.** The proposed [entry model](../../../scripts/bots/smart-requote-model.ts) advanced no purchases. Forcing immediate entry more than doubled completed cycles, but reduced spendable XOR after fees in all 48 matched scenarios. On the ordinary book every one of the 713 advanced buys filled. The main problem came later, when 185 sessions ended with unsold DAI, up from 27.

The [frozen protocol](protocol.md) uses the two development panels through December 16 at 06:00 UTC. The holdout was untouched. All changes are offline. The [Smart Queue control](../smart-queue/README.md) remains experimental. This comparison establishes no live return.

## What waiting was worth

The [separate sensitivity](immediate.md) advanced the first eligible unsigned watch per wallet whenever the participating buy queue was free. Smart retained current order sizes, approval checks, liquidity reservations, sale rules and fee limits. The control continued checking hourly. Both arms shared rotating priority and the same [simulated execution delays](../smart-cohort/protocol.md) from 12 seconds to one hour. The ordinary book resets at each recorded sample. The [persistent book](../smart-cohort/carry.md) retains trade impact across identical samples.

Each column covers 2,520 scheduled wallet sessions with 10 XOR each and a 2 XOR network budget. The 1,800 approvals and 720 refusals at zero come from 14 disjoint starts, ten approved. The 24 scenarios per book cross five or ten competing wallets, full or half sale depth, 25 or 50 bp settlement haircuts and three timing seeds. Arrows run from the original queue to immediate entry.

| Measure                                      |              Ordinary |            Persistent |
| -------------------------------------------- | --------------------: | --------------------: |
| Spendable XOR change per scheduled wallet    | +0.020538 → −0.034121 | +0.021754 → −0.035315 |
| Same measure excluding each arm's best start | +0.007413 → −0.057252 | +0.008206 → −0.056554 |
| Marked XOR change per wallet                 | +0.031449 → +0.039159 | +0.029184 → +0.035559 |
| Pool and network fees per wallet, XOR        |   0.043735 → 0.098516 |   0.037999 → 0.085618 |
| Filled orders                                |         1,011 → 2,293 |           881 → 1,990 |
| Completed cycles                             |           492 → 1,054 |             431 → 908 |
| Idle approvals                               |           1,436 → 744 |           1,506 → 868 |
| Paid failures                                |                 9 → 8 |                5 → 10 |
| Sessions gaining spendable XOR               |             333 → 846 |             275 → 742 |
| Sessions losing spendable XOR                |              31 → 210 |              19 → 190 |
| Unsold positions                             |              27 → 185 |              19 → 174 |
| Pending orders                               |                 8 → 4 |                0 → 11 |
| Worst individual drawdown                    |         7.91% → 6.99% |         7.91% → 7.09% |

Waiting preserved **0.054658 XOR per scheduled wallet** with ordinary replenishment and **0.057069 XOR** with persistent impact. Immediate entry added 0.054781 XOR in mean fees on the ordinary book, slightly more than the entire cash shortfall. This accounting comparison holds the executed trades fixed. Eliminating fees could also change which trades happen.

The marked values include estimates for unsold inventory. Multiple wallets may depend on the same liquidity to realize those marks. Worst drawdown improved in only two ordinary scenarios and one persistent scenario. Neither book had a scenario with higher cash or as few open positions as its control.

The ordinary result includes 546 previously idle sessions that became profitable. Of 713 wallets that entered early, 123 still held DAI at expiry. Across repeated scenarios, their combined cash change relative to control was −89.763 XOR and the change for other wallets was −47.976 XOR. An early trade affects later reservations, liquidity and order history. These differences measure a group policy and cannot identify the effect of a single purchase. Sessions use fresh capital without compounding.

## Forecast and observations

The [study](../../../scripts/bots/smart-requote-study.ts) compares entering now with the first qualifying later quote. It projects the initial XOR input in proportion to the future XOR reserve on earlier historical paths, subject to the approved ceiling. It also scores a fixed input. Both use integer token amounts, the fee-adjusted floor, impact limits and hourly confirmation. An increase in principal requires a fresh watch. A forecast never sets the actual later order size.

For each path the cost of waiting is immediate cash less later cash. The paired calculations include delayed settlement, a stale purchase, retries, unsigned expiry and unsold inventory. The reserve-scaled estimate averaged +0.041554 XOR at full sale depth and −0.003066 XOR at half depth per ordinary rotating watch. These are forecasts for one purchase and its sales. The wallet results above include every cycle and interactions with peers.

Of 1,262 first watches on the rotating ordinary book, 902 favored buying immediately at both depths. **Zero** retained both positive immediate cash and a positive advantage at both depths after removal of the most favorable historical contribution to each measure. All 344 active schedules matched their queue controls. The same conclusion held for fixed priority, one wallet outside the queue, overlapping starts and the last quarter-hour tape. No threshold was relaxed after scoring.

The [outcome analysis](../../../scripts/bots/smart-requote-outcomes.ts) uses only unchanged shadow replays. The rotating ordinary watches spanned eight dates. Of 1,262 watches, 1,014 expired without a signature, four later buys failed and 244 filled and closed profitably on their first cycle. Median time to a later signature was 24.46 hours. The table compares the exact net pool input after the buy fee with the watched input. Signing includes paid failures.

| Later buy size | Signed | Filled | Closed profitably | Still open |
| -------------- | -----: | -----: | ----------------: | ---------: |
| Smaller        |     32 |     32 |                32 |          0 |
| Same           |    120 |    116 |               116 |          0 |
| Larger         |     96 |     96 |                96 |          0 |

A refusal because a peer was already buying had a different outcome. The 306 refusals affected 208 wallet sessions on four dates. From the first refusal, 72 never signed again, four paid for a failed buy and 132 filled. The median wait among signers was 4.85 hours. All six larger replacements stayed open. They came from one date. This sample can overlap the watch sample. A general rule against larger orders would also exclude profitable replacements in the watch group.

| Forecast quality on the 1,262 watches                | Fixed size | Reserve-scaled |
| ---------------------------------------------------- | ---------: | -------------: |
| Mean predicted signing rate, 19.65% observed         |    100.00% |         98.63% |
| Signing Brier score, lower is better                 |     0.8035 |         0.7779 |
| Mean absolute net input error on 248 signatures, XOR |   0.038082 |       0.068362 |
| Mean absolute time error on the same signatures      |    37.91 h |        34.76 h |

The projected quotes rarely expired. The real replay also requires a new trading signal, approval by the other screens and a free queue. The model does not simulate those future decisions. Reserve scaling slightly reduced timing error and increased size error.

### Earlier sessions

The exploratory [history benchmark](history.md) followed the primary results. It [uses only completed earlier grants](../../../scripts/bots/smart-requote-history.ts) from the same wallet, scenario, clock, book and panel. It skipped 336 cold starts. On the remaining 926 rotating ordinary watches over six dates, only 48 signed. Prior frequencies predicted 19.00% against 5.18% observed. Signing Brier score improved from 0.9132 with reserve scaling to 0.1668 with history. Always predicting no signature would score 0.0518 on this sparse subset. Mean absolute error in first-cycle cash after waiting fell from 0.411853 to 0.014348 XOR, including unsigned outcomes at zero.

Only 22 signatures had a previous signed replacement for that wallet. All came from one evaluation date. On that subset historical ratios increased mean size error to 0.134948 XOR from 0.119499 for reserve scaling. There is too little evidence to change entry sizing. A useful next test would replay the future signal and admission checks on prior paths before estimating a replacement amount. The present results give no basis for using a fitted timing cutoff.

## Verification

The [results](summary.json) include the complete scenario comparisons. The [primary archive](replay.ndjson.gz) matched across eight and nine partitions and the [immediate archive](immediate.ndjson.gz) matched across four and five. The primary runs included 248 participating schedules, 96 with one outsider and 96 shadow controls. The [audit](../../../scripts/bots/smart-requote-audit.ts) and [scorer](../../../scripts/bots/smart-requote-report.ts) verified 6,873,993 active quotes, 13,634 orders, 13,591 active and 5,032 shadow checks. Every shadow replay reproduced its control. Doubling both reserves after the first eligible decision in a [five-wallet test](../../../tests/unit/scripts/bots/fixtures/smart-requote-replay.ts) changed the later receipts and preserved the first forecast exactly.

All 24 new and 299 related regression tests passed. Prettier and ESLint passed. The focused TypeScript check matched the 370 existing diagnostics under `src/lib` byte for byte with no new errors.

### Reproduce locally

Use Node 26 from the repository root. The private calibration snapshot restores the pinned replay sources. Each study accepts an optional zero-based partition and partition count after the output directory. Every schedule writes one new file.

```bash
set -e
t=scripts/bots
d=tests/unit/scripts/bots
v=docs/reports/smart-requote
y=.yarn/releases/yarn-4.18.1.cjs
for manifest in protocol immediate history evidence
do
  shasum -a 256 -c "$v/$manifest.sha256"
done
shasum -a 256 -c docs/reports/smart-queue/evidence.sha256
shasum -a 256 -c docs/reports/smart-backlog/evidence.sha256
node "$y" vitest run --project unit-scripts --maxWorkers=2 --testTimeout=240000 "$d"/smart-requote-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{backlog,queue,rotate,cohort}-*.spec.ts "$d"/smart-{patience,recheck,latency,replacement,tempo}-rule.spec.ts "$d"/smart-latency-history.spec.ts
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
(
  cd "$lane"
  node --import tsx "$t/smart-requote-study.ts" "$out/results"
  node --import tsx "$t/smart-requote-immediate.ts" "$out/first"
  node --import tsx "$t/smart-requote-report.ts" --pack "$out/results" > "$out/replay.ndjson.gz"
  node --import tsx "$t/smart-requote-report.ts" --pack-immediate "$out/first" > "$out/immediate.ndjson.gz"
  node --import tsx "$t/smart-requote-report.ts" "$out/replay.ndjson.gz" "$out/immediate.ndjson.gz" > "$out/summary.json"
  cmp "$out/summary.json" "$v/summary.json"
  cmp <(gzip -dc "$out/replay.ndjson.gz") <(gzip -dc "$v/replay.ndjson.gz")
  cmp <(gzip -dc "$out/immediate.ndjson.gz") <(gzip -dc "$v/immediate.ndjson.gz")
)
```
