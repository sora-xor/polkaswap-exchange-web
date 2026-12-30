# Smart wallet priority and hourly confirmation

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

**Keep Smart unchanged for users.** Round-robin timing gave every approved wallet an early turn and preserved all hourly comparisons. The cash advantage of the initially earliest wallet over the latest fell by 46%. Compared with fixed timing, rotation completed fewer trades, produced more paid failures and earned less spendable XOR. No primary comparison met all the economic requirements. The holdout remained untouched.

## How priority rotates

The [predeclared experiment](protocol.md) uses the [same strategy and execution queue](../smart-cohort/README.md) with fresh quotes. In **round-robin** mode five or ten wallets start at their original times within the first 15 minutes after the hourly close. Each moves one place later in the sorted list each hour, wrapping the last wallet to first. The roster and slot assignment must be known at the start. No later wallet decisions or receipt times are shared. The **minute** diagnostic moves only the wallet's own quote forward one minute each hour, wrapping at 15 minutes. It needs no roster but cannot guarantee every wallet a turn at the front.

The [scheduler](../../../scripts/bots/smart-rotate-clock.ts) holds the next request at exactly the same offset after an entry watch or a potentially comparable unsigned sale offer. Another watch renews the reservation. A submitted sale clears it because a receipt invalidates the earlier offer. After the sequence, the wallet rejoins the current rotation. A reserved quote can coincide with a peer's turn. Simultaneous quotes use the same book. The existing inclusion delays and tie priorities still decide settlement. No order waits deliberately after signing.

The [audit](../../../scripts/bots/smart-rotate-audit.ts) checked 4,653,066 requests and repriced 10,775 signed orders across the 282 original schedule and timing combinations. All 65,065 entry and 160,215 sale follow-ups inside the window occurred exactly one hour later. An additional 95 sale reservations ran past the last observed close and produced no simulated quote. On the primary ordinary book, round-robin produced 8,830 watches, 5,820 comparisons, 2,716 confirmations and 168 admissions after confirmation. A fresh request need not yield another eligible offer.

## What wallets earned

The [original results](summary.json) cover 14 distinct nonoverlapping starts, ten approved. The primary runs cross five and ten wallets, full and half sale depth, 25 and 50 bp settlement haircuts and three fixed seeds. Each column counts 2,520 simulated wallet sessions, including 720 refusals at zero. Each starts with 10 XOR and a 2 XOR network fee budget. The table weights each scheduled wallet equally. The decision rule checks each of the 24 scenarios separately.

| Primary results with a reset at each observation | Synchronized |     Fixed | Round-robin |    Minute |
| ------------------------------------------------ | -----------: | --------: | ----------: | --------: |
| Mean spendable XOR change after fees             |    −0.009184 | +0.012845 |   +0.008345 | +0.010872 |
| Mean spendable change excluding the best start   |    −0.016639 | +0.004387 |   +0.000834 | +0.002374 |
| Mean fees paid in XOR, already deducted          |     0.047861 |  0.044263 |    0.043167 |  0.043716 |
| Fills / completed round trips                    |    531 / 263 | 825 / 407 |   770 / 378 | 778 / 384 |
| Approved sessions without an order               |        1,026 |     1,378 |       1,378 |     1,368 |
| Sessions with fees but no fill                   |          624 |       134 |         154 |       168 |
| Paid buy / sale failures                         |      628 / 3 |  212 / 11 |    234 / 21 |  246 / 14 |
| Unsold positions                                 |            5 |        11 |          14 |        10 |
| Cash gains / losses                              |    141 / 633 | 243 / 179 |   220 / 202 | 216 / 216 |
| Worst individual drawdown                        |        7.04% |     7.98% |       7.98% |     7.98% |

Round-robin raised fills and reduced failures in all 24 comparisons against synchronization. Against the stronger fixed control, it raised spendable XOR in four, increased fills in two, reduced idle approvals in four, reduced failures in zero and lowered drawdown in four. Only one comparison retained a positive cash improvement over fixed timing after omitting any single start. The promotion rule required all criteria against both controls in all primary scenarios.

**Idle sessions changed hands.** Of the previously idle sessions, 32 gained a fill under round-robin and 14 paid fees with no fill. Another 34 previously filled sessions and 12 previously fee-only sessions became idle. The minute schedule reduced idle sessions by ten but raised failures from 223 to 260. For comparison, the previous fully random hourly schedule had 965 fills but no confirmed opening and a mean spendable loss of 0.000205 XOR.

**A turn at the front does not guarantee an executable trade.** In ordinary primary comparisons, all 1,800 approved sessions had at least one earliest request under round-robin. Minute timing reached 1,466. Round-robin shared the lead on 3,542 of 80,400 observed group hours. The initially earliest and latest wallets averaged +0.030170 and −0.004373 XOR, compared with +0.057418 and −0.006468 under fixed timing. These rank means include refusals and one wallet per rank per start and scenario. The average absolute cash difference across all wallet pairs in the same session fell from 0.058041 to 0.055851 XOR. Among 180 wallet and scenario combinations, the number losing cash across all 14 starts rose from 83 to 95.

**The recent panel contains only one disjoint start.** Round-robin averaged +0.003795 XOR across the 13 earlier starts and +0.067498 in the recent one. With five wallets, half sale depth and the higher haircut it lost 0.00965 XOR on average. With ten wallets at the same depth and haircut it lost 0.00189. On the latest quarter-hour tape with five wallets, full depth and the higher haircut, delays of 15, 30, 45 or 60 minutes all produced two fills and four failures. In each case the group earned XOR while four wallets lost it.

## Does even spacing help?

Other fills after signing caused 254 of 255 failures in the original ordinary round-robin comparison. To isolate clustering, the [follow-up](spacing.md) placed wallets at the midpoints of equal intervals in the same 15-minute window. That gives five wallets nominally 180 seconds apart and ten wallets 90 seconds apart. The starting rank was unchanged. Both policies still reserved exact hourly follow-ups. **This diagnostic was specified after the original results were visible and cannot qualify a strategy for release.**

| Primary ordinary results        | Original fixed | Original rotation | Even fixed | Even rotation |
| ------------------------------- | -------------: | ----------------: | ---------: | ------------: |
| Mean spendable XOR change       |      +0.012845 |         +0.008345 |  +0.015484 |     +0.012899 |
| Fills / completed round trips   |      825 / 407 |         770 / 378 |  843 / 417 |     808 / 397 |
| Idle approvals                  |          1,378 |             1,378 |      1,390 |         1,392 |
| Paid failures                   |            223 |               255 |        203 |           228 |
| Unsold positions                |             11 |                14 |          9 |            14 |
| Initially first wallet mean XOR |      +0.057418 |         +0.030170 |  +0.058790 |     +0.034774 |
| Initially last wallet mean XOR  |      −0.006468 |         −0.004373 |  −0.007374 |     +0.003445 |
| Worst drawdown                  |          7.98% |             7.98% |      7.98% |         7.98% |

Even spacing recovered 38 fills and avoided 27 failures relative to the original rotation. It also left 14 more sessions idle. The [matched comparison](sensitivity.json) found that rotating evenly spaced slots beat keeping the same slots fixed on mean cash in seven of 24 ordinary scenarios. It reduced failures in two and idle sessions in none. On average, keeping evenly spaced slots fixed earned more XOR but exposed the initially last wallet to a loss. The first slot was shared in 2,490 observed group hours under even rotation. Resuming from an hourly reservation can still put two wallets on the same slot.

The initially last wallet under even rotation averaged **−0.00736 XOR for five wallets** and **+0.01425 for ten**. The overall positive last-rank mean masks that difference. The mean absolute gap between wallet pairs actually rose from 0.05507 XOR with even fixed timing to 0.06030 with even rotation. Reducing one rank imbalance does not imply better outcomes for every user.

### Liquidity that stays depleted

The ordinary model replenishes the pool at every historical sample. The [persistence stress](../smart-cohort/carry.md) keeps successful trades in the book across identical observations until a reserve changes. The disjoint primary results were as follows.

| Timing        | Mean net XOR | Fills |  Idle | Failures | Open | Worst drawdown |
| ------------- | -----------: | ----: | ----: | -------: | ---: | -------------: |
| Synchronized  |    −0.009184 |   531 | 1,026 |      631 |    5 |          7.04% |
| Fixed         |    +0.011059 |   727 | 1,442 |      197 |    9 |          7.98% |
| Round-robin   |    +0.008660 |   685 | 1,438 |      221 |   11 |          7.98% |
| Minute        |    +0.012220 |   696 | 1,420 |      222 |    4 |          7.98% |
| Even fixed    |    +0.013206 |   745 | 1,450 |      183 |    7 |          7.98% |
| Even rotation |    +0.011468 |   704 | 1,464 |      184 |   12 |          7.98% |

Even rotation with ten wallets, half sale depth and a 50 bp haircut averaged +0.00618 on the ordinary book and +0.00284 with persistent impact. Five wallets under those assumptions averaged +0.00119 and −0.00096. These are descriptive results. Picking different schedules by group size after seeing them would require independent validation.

On the overlapping calendar with 177 starts, five wallets, full depth and a 50 bp haircut, even rotation cut failures from 111 to 73 compared with original rotation but raised idle sessions from 356 to 378. Worst drawdown rose from 10.16% to 10.17%. These starts include the 14 disjoint sessions. They are a check on sensitivity to starting time.

## Limits and checks

All delays are simulated. The paired mixed clock assumes shared six-hour congestion periods with 70% fast, 20% slow and 10% stressed weights. Actual inclusion ranges from 12 seconds to one hour in the model. The experiments share a 50 bp minimum-output haircut, a 25 or 50 bp settlement haircut, pool fees near 0.6% and a 0.100020612589707326 XOR network fee for every included order, including failures. Unsold inventory contributes no spendable proceeds. Pending orders have no modeled charge before the cutoff. Individual drawdowns and marks cannot measure joint liquidation. The same observations, seeds and users recur. The results provide no independent profitability estimate or proof that a roster can be coordinated on a live network.

The two runs used different shard counts. All 530 results and both reports matched byte for byte. The [original archive](original.ndjson.gz) and [spacing archive](spacing.ndjson.gz) contain one full schedule per compressed JSON line, including per-wallet event hours, omissions, orders and balances. The clock checks actual request times during replay. The independent audit reconstructs the schedule from those events and checks signatures and receipt timing. Across both experiments 20,597 orders were repriced. The 117 single-wallet round-robin sessions matched the previous fixed control. In a causal check, changing the first quarter-hour book after five wallets signed changed settlement without changing any of their signatures under all four schedules. No user data, network calls or market data past December 16 at 06:00 UTC entered the replays.

Local checks passed 50 rotation tests, 115 related research tests and 79 application tests. Prettier and ESLint passed. Focused TypeScript output matched the pre-existing baseline byte for byte, with 370 diagnostics in vendored Substrate sources.

## Reproduce offline

Use Node 26 and the repository's Yarn 4 installation. The first two replay commands also accept a zero-based shard index and shard count after their output directory. Each shard owns complete schedules. Use a fresh output directory for every run. The calibration helper creates a private copy of the archived research engine and preserves the application checkout.

```bash
set -e
t=scripts/bots
d=tests/unit/scripts/bots
h=docs/reports/smart-rotate
y=.yarn/releases/yarn-4.18.1.cjs
for manifest in protocol spacing evidence
do
  shasum -a 256 -c "$h/$manifest.sha256"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-rotate-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-cohort-*.spec.ts "$d"/smart-{patience,recheck,latency,replacement,tempo}-rule.spec.ts "$d"/smart-latency-history.spec.ts
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
(
  cd "$lane"
  node --import tsx "$t/smart-rotate-study.ts" "$out/original"
  node --import tsx "$t/smart-rotate-spacing.ts" "$out/spacing"
  node --import tsx "$t/smart-rotate-report.ts" "$out/original" > "$out/summary.json"
  node --import tsx "$t/smart-rotate-report.ts" "$out/original" "$out/spacing" > "$out/sensitivity.json"
  cmp "$out/summary.json" "$h/summary.json"
  cmp "$out/sensitivity.json" "$h/sensitivity.json"
  node --import tsx "$t/smart-rotate-report.ts" --pack "$out/original" > "$out/original.ndjson.gz"
  node --import tsx "$t/smart-rotate-report.ts" --pack "$out/spacing" --spacing > "$out/spacing.ndjson.gz"
  for arm in original spacing
  do
    cmp <(gzip -dc "$out/$arm.ndjson.gz") <(gzip -dc "$h/$arm.ndjson.gz")
  done
)
```
