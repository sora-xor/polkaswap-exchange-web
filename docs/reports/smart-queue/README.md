# Smart Queue and shared XOR/DAI liquidity

SORA v2 · Development replay · December 20, 2026 UTC

**Keep this rule in simulation.** With every wallet participating, the queue eliminated failures caused by competing fills. Under rotating priority, it raised completed cycles from 397 to 492 and cut paid failures from 228 to 9. More sessions gained spendable XOR after fees. The cost was 44 more idle approvals and 13 more unsold positions. Only one of 24 rotating scenarios passed all checks on the ordinary book and none passed with persistent impact. Neither clock qualified.

The [protocol](protocol.md) and [source pins](protocol.sha256) fixed one rule before scoring. No thresholds, sizes, delays or seeds were tuned. The two development panels end on December 16 at 06:00 UTC. The holdout was untouched. No live app, wallet or signing changes were made.

## One reservation per output

The [pre-sign check](../../../scripts/bots/smart-queue-ledger.patch) runs after the existing Smart entry and exit checks. A buy reserves DAI and a sale reserves XOR in that group's pool. The [reservation book](../../../scripts/bots/smart-queue-reservations.ts) lets the other direction proceed. It releases a reservation only when the wallet observes a receipt, including a failed one. A pending order stays reserved through the cutoff. Simultaneous requests follow event order. New zero-delay orders hold through their quote batch.

A blocked wallet pays nothing and can try again with a fresh quote at its next scheduled opportunity. It never signs the stale quote. The [existing hourly clock](../smart-rotate/README.md) preserves confirmation and sale comparisons. On the ordinary book the rotating primary replay preserved the next hourly quote for 9,090 entry watches and 19,882 unsigned sale offers. Another 19 offers had no next slot before expiry. All 1,800 approved sessions had at least one earliest request.

In the five-wallet, full-depth test with 15-minute settlement and a 50 bp haircut, the first buy on December 2 signed at 07:01:30 UTC and filled at 07:16:30. Four other wallets wanted to buy at 07:04:30, 07:07:30, 07:10:30 and 07:13:30. All four paid for failures in the control. The queue declined them before signing. The [causality test](../../../tests/unit/scripts/bots/fixtures/smart-queue-causality.ts) changed the subsequent reserve observation to make that first buy fail. The signature terms and four prior refusals were identical, and a later buy could proceed.

## Matched results

The control in each column uses the same evenly spaced slots, delay draws and pool as the corresponding queue. Rotating slots advance hourly, subject to confirmation timing. Fixed slots retain initial priority. The [ordinary book](../smart-cohort/protocol.md) resets at each sample. The [persistent book](../smart-cohort/carry.md) carries simulated impact across unchanged reserves.

Each column covers 2,520 fresh wallet sessions starting with 10 XOR and a 2 XOR network budget. There were 1,800 approvals and 720 refusals at zero. The 24 scenarios cross five and ten wallets, full and half sale depth, 25 and 50 bp settlement haircuts and three seeds. All share 14 disjoint starts, ten approved. Arrows run from control to queue. Means weight scheduled wallets equally and never compound.

| Outcome                              |    Rotating, ordinary |       Fixed, ordinary |  Rotating, persistent |     Fixed, persistent |
| ------------------------------------ | --------------------: | --------------------: | --------------------: | --------------------: |
| Mean spendable XOR change after fees | +0.012899 → +0.020538 | +0.015484 → +0.020846 | +0.011468 → +0.021754 | +0.013206 → +0.021074 |
| Mean independent marked change, XOR  | +0.018473 → +0.031449 | +0.019207 → +0.029958 | +0.016304 → +0.029184 | +0.016101 → +0.028086 |
| Mean fees, XOR                       |   0.043736 → 0.043735 |   0.044242 → 0.043442 |   0.037519 → 0.037999 |   0.039236 → 0.038811 |
| Fills                                |           808 → 1,011 |           843 → 1,006 |             704 → 881 |             745 → 898 |
| Completed cycles                     |             397 → 492 |             417 → 492 |             346 → 431 |             369 → 440 |
| Sessions with a fill                 |             284 → 360 |             296 → 346 |             244 → 294 |             256 → 290 |
| Profitable sessions                  |             238 → 333 |             249 → 320 |             200 → 275 |             211 → 270 |
| Losing sessions                      |              170 → 31 |              161 → 26 |              136 → 19 |              139 → 20 |
| Idle approvals                       |         1,392 → 1,436 |         1,390 → 1,454 |         1,464 → 1,506 |         1,450 → 1,510 |
| Fees without any fill                |               124 → 4 |               114 → 0 |                92 → 0 |                94 → 0 |
| Paid failures                        |               228 → 9 |               203 → 7 |               184 → 5 |               183 → 7 |
| Failures caused by competing fills   |               221 → 0 |               193 → 0 |               179 → 0 |               173 → 0 |
| Unsold positions                     |               14 → 27 |                9 → 22 |               12 → 19 |                7 → 18 |
| Pending orders                       |                 0 → 8 |                 0 → 4 |                 0 → 0 |                 0 → 0 |
| Worst individual drawdown            |         7.98% → 7.91% |         7.98% → 7.98% |         7.98% → 7.91% |         7.98% → 7.98% |

A collision failure means the same signed minimum would have cleared without intervening simulated fills. The mixed profile assumes shared six-hour congestion regimes, with 70% fast, 20% slow and 10% stressed weights. Simulated delays span 12 seconds to one hour. Pool fees are near 0.6%. An included order costs 0.100020612589707326 XOR even on failure. Pending orders receive no proceeds or charge before the cutoff. Unsold DAI contributes no spendable XOR. Independent marks cannot establish joint liquidation value.

## Who benefited and who waited

The following counts refer to rotating priority with ordinary replenishment.

- **Fee savings explain the aggregate gain.** Failed-order charges fell by 21.904514 XOR. Spendable cash rose by 19.248324 XOR across all 2,520 sessions. The remaining change was −2.656190 XOR, including costs on fills and capital held in DAI. With persistent impact the gain was 25.920124 XOR, of which 17.903690 was saved failure fees. These are sums over repeated simulations.
- **Idle and fee-only outcomes moved in different directions.** Of 124 previously fee-only sessions, 78 gained a fill, 42 went idle and four remained fee-only. Of the previously idle sessions, 68 gained a fill and 52 finished with a cash profit and no DAI left. Another 70 previously filled sessions went idle. A session is idle only if approved with no fill, failure or pending order.
- **Blocking also costs good trades.** The queue declined 306 buys and 56 sales across 232 sessions. Of those sessions, 152 later filled on the first declined side. Among the 362 declined orders, 139 had identical failed signatures in the control and 36 matched successful ones. The other 187 had no identical control signature as paths diverged. Counting every refusal as a prevented failure would overstate the benefit.
- **Exit risk increased.** Twenty sessions newly ended with inventory while seven previously open sessions finished without it. Sixteen of the new open positions were in sessions that previously had no fill. Ten of the 50 sessions with a blocked sale ended open. All eight pending orders were sales on the June 28 start, included in the 27 unsold positions. They are unresolved at expiry.
- **Priority still mattered.** The initially earliest wallet averaged +0.052845 XOR with the queue, up from +0.034774. The initially last wallet fell from +0.003445 to −0.003097. Fixed priority with the queue produced +0.095454 and −0.024510 respectively. Across all 14 starts, 19 of 180 wallet and scenario combinations lost cash under rotating priority with the queue, down from 83.

## Robustness checks

The [full criteria](protocol.md) apply within each scenario. Each clock needed all 24 passes on both books. The table counts favorable scenarios out of 24. The paid failure count fell and the mean marked change held or rose in all cases. Every scenario had positive average spendable XOR with the queue.

| Condition                                | Rotating, ordinary | Fixed, ordinary | Rotating, persistent | Fixed, persistent |
| ---------------------------------------- | -----------------: | --------------: | -------------------: | ----------------: |
| Higher spendable XOR                     |                 20 |              19 |                   24 |                22 |
| Higher cash after removing any one start |                 15 |              15 |                   19 |                 9 |
| More fills                               |                 24 |              22 |                   24 |                22 |
| Fewer idle approvals                     |                  6 |               6 |                    0 |                 6 |
| Lower worst drawdown                     |                  8 |               7 |                    6 |                 5 |
| No more open positions                   |                 14 |              15 |                   17 |                14 |
| All criteria together                    |                  1 |               0 |                    0 |                 1 |

**Calendar dependence.** Pooling the rotating ordinary scenarios by start, four dates improved cash, one lost ground and nine were unchanged. June 28 lost 17.841841 XOR relative to control. December 2 gained 13.963723. Mean cash per scheduled wallet went from +0.007524 to +0.009782 across the 13 earlier starts and from +0.082779 to +0.160355 on the only recent start. Removing each arm's own best start left +0.003265 and +0.007413 respectively. This differs from removing the same start from both arms in each scenario.

**Thin liquidity.** With ten wallets, half sale depth and a 50 bp haircut, rotating ordinary mean cash rose from +0.006175 to +0.012821 XOR. Paid failures fell from 39 to zero. Idle sessions rose from 239 to 252, open positions from two to four and worst drawdown from 6.62% to 6.81%. Across 177 overlapping starts with five wallets and the same haircut, full-depth drawdown fell from 10.17% to 9.23%, while half-depth drawdown rose from 10.02% to 10.44%. The overlapping calendar includes the disjoint starts.

**Delay.** On the most recent quarter-hour tape with five wallets, full depth and a 50 bp haircut, the rotating ordinary queue at 15 minutes produced ten fills, zero failures and five profitable sessions. At 45 minutes the same rule left one position open, and the mean fell to −0.146618 XOR despite four profitable wallets. The corresponding control averaged +0.013294 XOR at both delays.

**One nonparticipating wallet.** With wallet zero bypassing the queue on each start, rotating ordinary mean cash was +0.018381 XOR, with 993 fills, 75 failures and 27 open positions. Of 66 collision failures, 31 fell on participating wallets and 35 on the outsider. With persistent impact, 51 collision failures remained. A static client has no shared atomic reservation across independent wallets. The simulation assumes participating wallets see reservations immediately. It cannot prevent unrelated users trading or establish live profitability.

The main remaining risk is entering a position that cannot be sold in time. A useful next experiment would measure whether the existing sale backlog and remaining time justify another entry, keeping the exit rules and confirmation clock fixed. No such filter was fitted to these outcomes.

## Verification and reproduction

Two runs with eight and nine partitions produced identical files across all 440 schedules. All 96 disabled controls reproduced the [previous spacing replay](../smart-rotate/spacing.ndjson.gz) byte for byte. The [audit](../../../scripts/bots/smart-queue-audit.ts) and [report](../../../scripts/bots/smart-queue-report.ts) checked the 248 full-participation and 96 outsider schedules, covering 6,873,993 quote requests, 13,634 submitted orders and 4,173 unsigned refusals. The [archive](replay.ndjson.gz) retains exact integer amounts and receipt traces. The [summary](summary.json) includes the four main comparisons, setting and wallet breakdowns, all scenario checks, and cash changes by start. `spaced` means rotating, `steady` means fixed and `carry` means persistent impact.

All 31 queue tests and 244 related regression tests passed. Prettier and ESLint passed. The focused TypeScript check reproduced the existing 370 diagnostics byte for byte, with no new errors.

Use Node 26 and the pinned Yarn release from the repository root. The [study](../../../scripts/bots/smart-queue-study.ts) accepts a fresh output directory and optional zero-based partition index and partition count. The private calibration snapshot restores the pinned engine. The scripts use offline development inputs. The replay, tests and evidence checks do not need a provider.

```bash
set -e
t=scripts/bots
d=tests/unit/scripts/bots
h=docs/reports/smart-queue
y=.yarn/releases/yarn-4.18.1.cjs
for manifest in protocol evidence
do
  shasum -a 256 -c "$h/$manifest.sha256"
done
shasum -a 256 -c docs/reports/smart-rotate/evidence.sha256
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-queue-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{rotate,cohort}-*.spec.ts "$d"/smart-{patience,recheck,latency,replacement,tempo}-rule.spec.ts "$d"/smart-latency-history.spec.ts
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
(
  cd "$lane"
  node --import tsx "$t/smart-queue-study.ts" "$out/results"
  node --import tsx "$t/smart-queue-report.ts" --pack "$out/results" > "$out/replay.ndjson.gz"
  node --import tsx "$t/smart-queue-report.ts" "$out/replay.ndjson.gz" > "$out/summary.json"
  cmp "$out/summary.json" "$h/summary.json"
  cmp <(gzip -dc "$out/replay.ndjson.gz") <(gzip -dc "$h/replay.ndjson.gz")
)
```
