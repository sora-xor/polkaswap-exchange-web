# Smart Backlog and the time left to sell

SORA v2 · XOR/DAI · December 20, 2026 UTC · Development study

**Keep Smart Queue as the research control.** Checking whether existing sellers could clear before expiry cut completed cycles from 492 to 466 under rotating priority. Unsold positions rose from 27 to 45. Mean spendable XOR after fees fell from +0.020538 to +0.009073 per scheduled wallet. No primary comparison had more fills. It also failed to reduce idle approvals, failures or worst drawdown.

The [protocol](protocol.md) and [source hashes](protocol.sha256) froze one decision rule before the replay. No threshold search, post-score changes to the rule, holdout access, signing or live app changes. The study uses the same two development panels through December 16 at 06:00 UTC as [Smart Queue](../smart-queue/README.md). These repeated observations cannot establish profitability for users.

## What changed at entry

The [inventory ledger](../../../scripts/bots/smart-backlog-study.ts) tracks confirmed peer DAI, sale proceeds, paid misses, partial exits and remaining fee budgets. In the rotating ordinary control, none of the 519 filled buys had another sale pending at the quote. Eighteen of the 27 purchases that ended unsold had peers holding DAI at entry. Every unsold purchase had over 105 hours left.

The [model](../../../scripts/bots/smart-backlog-model.ts) checks a buy only after the normal strategy approves it and the buy side is free. Conditional on receiving the guaranteed lot, it compares a sale alone with a sale behind those peers. Every historical window ends before the current close. The window spans the whole hours left to the final observable close, one hour before nominal expiry. The forecast uses historical reserve levels from the previous 502 hours. It models one hour to inclusion for each order, charges failures and requires fresh profitable quotes for retries. A peer with no eligible offer cannot hold up the simulated queue.

Two possible reasons can block an unsigned order.

- **Expiry risk** means no simulated path closed profitably, either alone or in the queue, at either sale depth.
- **Queue risk** requires fewer projected profitable exits, lower projected cash and nonpositive projected cash behind peers at both depths.

A blocked wallet can reconsider a fresh proposal later. The original output reservations, hourly confirmations, sale decisions, sizes and fee protections remain in force. The forecast assumption of one sale through the following hourly receipt is conservative. The settlement replay uses actual simulated delays from 12 seconds to one hour in the mixed profile and releases reservations at the observed receipt.

## Results against the same queue without the entry screen

Each column contains 24 comparisons of five or ten wallets, full or half sale depth, 25 or 50 bp settlement haircuts and three delay seeds. Each covers 14 nonoverlapping starts, ten approved. Each of the 2,520 scheduled sessions per column starts with 10 XOR and a 2 XOR network budget. The means include all 720 refusals at zero. Idle means approved without a fill, paid failure or pending order. The schedule rotates evenly spaced quote slots or keeps their initial order. The ordinary book resets at every observation. [Persistent impact](../smart-cohort/carry.md) keeps simulated fills in the shared book until the recorded reserves change.

| Control → screened         |    Rotating, ordinary |       Fixed, ordinary |  Rotating, persistent |     Fixed, persistent |
| -------------------------- | --------------------: | --------------------: | --------------------: | --------------------: |
| Mean spendable change, XOR | +0.020538 → +0.009073 | +0.020846 → +0.011831 | +0.021754 → +0.010596 | +0.021074 → +0.013166 |
| Mean marked change, XOR    | +0.031449 → +0.028712 | +0.029958 → +0.028273 | +0.029184 → +0.025785 | +0.028086 → +0.026063 |
| Mean fees, XOR             |   0.043735 → 0.042289 |   0.043442 → 0.042424 |   0.037999 → 0.034922 |   0.038811 → 0.035737 |
| Fills                      |           1,011 → 977 |           1,006 → 982 |             881 → 809 |             898 → 826 |
| Completed cycles           |             492 → 466 |             492 → 472 |             431 → 387 |             440 → 398 |
| Sessions with a fill       |             360 → 360 |             346 → 346 |             294 → 274 |             290 → 264 |
| Profitable sessions        |             333 → 311 |             320 → 306 |             275 → 231 |             270 → 232 |
| Losing sessions            |               31 → 53 |               26 → 40 |               19 → 43 |               20 → 32 |
| Idle approvals             |         1,436 → 1,436 |         1,454 → 1,454 |         1,506 → 1,526 |         1,510 → 1,536 |
| Paid failures              |                 9 → 9 |                 7 → 7 |                 5 → 5 |                 7 → 7 |
| Unsold positions           |               27 → 45 |               22 → 38 |               19 → 35 |               18 → 30 |
| Pending orders             |                8 → 12 |                4 → 10 |                 0 → 8 |                0 → 10 |
| Worst individual drawdown  |         7.91% → 7.91% |         7.98% → 7.98% |         7.91% → 7.91% |         7.98% → 7.98% |

Each included order costs 0.100020612589707326 XOR in network fees, even if it fails. Pool fees are near 0.6%. Unsold DAI contributes no spendable proceeds. Pending orders receive no credit or charge at cutoff. Marks value wallets independently. These are fresh allocations, with no compounding or assumption of independent users.

## Which trades did the screen displace?

First, the model ran in shadow mode with no order blocking. That preserved every opportunity to test a prediction against the original cycle. The labels below describe filled buys on that unchanged path. A profitable close covers the purchase, pool fees, network charges, and any paid retries. A position with a pending sale counts as open.

| Forecast on unchanged trades        | Rotating, ordinary | Fixed, ordinary | Rotating, persistent | Fixed, persistent |
| ----------------------------------- | -----------------: | --------------: | -------------------: | ----------------: |
| Filled buys                         |                519 |             514 |                  450 |               458 |
| Flagged for expiry                  |                 16 |              12 |                   16 |                12 |
| Flagged for queue risk              |                  0 |               0 |                   24 |                24 |
| Flagged buys that closed profitably |                 14 |              12 |                   40 |                36 |
| Flagged buys that stayed open       |                  2 |               0 |                    0 |                 0 |
| Unsold positions the model missed   |                 25 |              22 |                   19 |                18 |

Under ordinary rotating priority, **14 of 16 flagged buys closed profitably**, while 25 of 27 unsold positions escaped detection. All flags in that comparison came from the expiry check. Under persistent impact, both clocks flagged 24 buys specifically because of the exit queue. All 24 closed profitably in each replay. Comparing hypothetical flags with a fixed control separates the forecast error from changes caused by later orders.

The queue estimate sometimes improved the forecast of profitable closure but made the timing estimate worse. On the 292 ordinary rotating buys filled with peers present, 274 closed profitably. For the full-depth projection, the Brier score fell from 0.1079 to 0.0932 after including peers, while mean absolute timing error rose from 31.5 to 42.8 hours. With persistent impact the same scoring method on 226 peer-exposed buys gave 0.1001 to 0.1676 and 33.7 to 39.3 hours. Lower is better for both measures. The Brier score is the mean squared error of each projected exit fraction against the realized profitable-close indicator. Time runs from signing the buy. The scorer caps elapsed time at the modeled horizon and assigns that horizon to any buy without a profitable exit. These are descriptive checks on overlapping histories.

**Once blocking was enabled**, the rotating ordinary screen declined 84 proposals in 42 sessions. All 42 bought later, with an average of 2.40 hours from first refusal to the next signed buy that filled. Twenty sessions newly ended with DAI and two previously open sessions finished without it. Fourteen of the 20 newly open sessions had an exact first refused quote that produced a profitable cycle in the control. Twenty-six of the 42 first refusals had no identical control signature after paths diverged. The cash reduction was concentrated entirely on the June 28 start, which recurs across scenarios.

With persistent impact, the rotating screen declined 256 proposals across 206 sessions, including 156 queue refusals. Only 36 of those sessions later filled a buy. Thirty-two previously filled sessions went idle and 12 previously idle sessions gained a fill. None of those 12 ended with positive spendable cash. The cash reduction occurred on the June 28 and September 6 starts.

### One later purchase with less time to sell

For wallet 2 on the June 28 start with ten wallets, rotating priority, full depth, 25 bp settlement haircut and seed 29, there were no participating peer positions at these three proposals. The following times are UTC on July 2. The guaranteed lot and input changed at the third proposal.

| Quote    | Hours left | Net input, XOR | Full-depth exits / paths | Half-depth exits / paths | Decision |
| -------- | ---------: | -------------: | -----------------------: | -----------------------: | -------- |
| 20:00:45 |        219 |       1.017996 |                  0 / 283 |                  0 / 283 | Wait     |
| 21:02:15 |        218 |       1.017996 |                  0 / 284 |                  0 / 284 | Wait     |
| 22:03:45 |        217 |       1.171988 |                260 / 285 |                  0 / 285 | Buy      |

The original wallet bought at the first proposal and sold the next morning. A second cycle also finished. It ended with **+0.213964 XOR**. The screen admitted a larger later buy. Its sale was still pending at the final close, leaving a spendable change of **−1.279083 XOR** with DAI outstanding. The ultimate sale result is unknown.

The [independent check](../../../tests/unit/scripts/bots/fixtures/smart-backlog-replay.ts) reproduces all six forecasts with the earlier [expiry model](../../../scripts/bots/smart-expiry-model.ts). At the third proposal the full-depth history contained only 46 profitable, executable quote hours in five continuous stretches. Multiple rolling windows used the same prices. The full-depth cash sum was still negative despite 260 projected exits. With no peer demand the queue condition could not trigger, and a single depth with positive exits cleared the expiry condition.

## Stress checks and limits

With wallet zero outside the reservation system, the rotating ordinary screen reduced failures from 75 to 73 but raised open positions from 27 to 47 and lowered mean cash from +0.018381 to +0.006464 XOR. Under persistent impact, failures fell from 56 to 52, open positions rose from 18 to 28 and mean cash fell from +0.020268 to +0.013143 XOR. Participation is simulated. Independent browser wallets have no common atomic inventory or reservation service here.

On the 177 overlapping starts with five wallets, rotating priority, a 50 bp haircut and ordinary replenishment, full-depth mean cash rose from +0.041570 to +0.041757 XOR with one fewer idle session and unchanged fills. Half-depth worst drawdown fell from 10.44% to 9.08%, but fills fell from 527 to 513 and mean cash from +0.018841 to +0.018369 XOR. These starts include the primary calendar. They illustrate sensitivity to timing.

With rotating priority and ordinary replenishment, five wallets, half sale depth and the 50 bp haircut, mean cash fell from +0.013687 to −0.007436 XOR. On the most recent quarter-hour observations with five wallets and full sale depth the screen never intervened at a fixed 15, 30, 45 or 60 minute delay. It left the 45-minute loss of 0.146618 XOR per wallet unchanged.

**No primary comparison passed all criteria.** Across 96 primary comparisons only one increased spendable XOR. None increased fills, reduced idle approvals, cut paid failures, reduced worst drawdown or preserved a positive cash improvement when removing any one start. The rotating ordinary result on the 13 older starts changed from +0.009782 to −0.002564 XOR per wallet. The one recent start stayed at +0.160355 XOR. Excluding each arm's best start left +0.007413 and −0.004934 XOR respectively.

A useful next comparison would estimate the cost of a later, potentially larger purchase when the current quote is refused. That comparison would need to account for how many distinct periods contributed executable prices. The findings here give no basis for switching to a tuned wait time.

## Verification

Two runs using eight and nine partitions produced identical results for all 440 schedules. All 96 shadow results reproduced their original Smart Queue records byte for byte, excluding the additional predictions. The 248 active full-participation and 96 active outsider schedules contained 6,873,995 quote requests, 13,274 signed orders and 7,610 prospective checks. The shadow cases added 1,945 checks. The [independent audit](../../../scripts/bots/smart-backlog-audit.ts) checked wallet ownership at the quote, the signing clock, the available horizon and withheld orders. The [scorer](../../../scripts/bots/smart-backlog-report.ts) also verified calendar alignment, cash, cycle labels and agreement through the first change in each primary comparison.

See the [complete results](summary.json) and [ordered archive](replay.ndjson.gz). In the results, `spaced` means rotating priority, `steady` means fixed and `carry` denotes persistent impact. For each combination, `guard` compares the active screen against the original participating queue, `shadow` scores the unchanged buys and `outsider` tests incomplete participation.

All 24 backlog tests and 275 related regression tests passed. Prettier and ESLint passed. The focused TypeScript check reproduced all 370 existing diagnostics under `src/lib` with no new errors.

### Reproduce locally

Use Node 26 from the repository root. The private snapshot restores the verified replay sources. The optional zero-based partition index and count follow the study output directory. Use the same directory for all partitions of one run. Each partition owns distinct files.

```bash
set -e
t=scripts/bots
d=tests/unit/scripts/bots
v=docs/reports/smart-backlog
y=.yarn/releases/yarn-4.18.1.cjs
for manifest in protocol evidence
do
  shasum -a 256 -c "$v/$manifest.sha256"
done
shasum -a 256 -c docs/reports/smart-queue/evidence.sha256
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-backlog-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{queue,rotate,cohort}-*.spec.ts "$d"/smart-{patience,recheck,latency,replacement,tempo}-rule.spec.ts "$d"/smart-latency-history.spec.ts
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
(
  cd "$lane"
  node --import tsx "$t/smart-backlog-study.ts" "$out/results"
  node --import tsx "$t/smart-backlog-report.ts" --pack "$out/results" > "$out/replay.ndjson.gz"
  node --import tsx "$t/smart-backlog-report.ts" "$out/replay.ndjson.gz" > "$out/summary.json"
  cmp "$out/summary.json" "$v/summary.json"
  cmp <(gzip -dc "$out/replay.ndjson.gz") <(gzip -dc "$v/replay.ndjson.gz")
)
```
