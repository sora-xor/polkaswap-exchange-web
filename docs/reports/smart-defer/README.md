# Smart entry timing with delayed sales and retry fees

SORA v2 · XOR/DAI · December 19, 2026 UTC · Offline development replay

**Retain [Screen](../smart-unwind/README.md).** Defer made exactly the same trades as Screen on the 14 disjoint starts under all three main execution schedules. The [promotion criteria](verdict.json) failed. The holdout and its metadata were untouched. No live trading or app settings changed.

On 177 overlapping starts, Defer activated two idle sessions under a one-hour delay at either sale depth. At half depth, it closed three more lots and had eight fewer failed sales. Spendable XOR still fell after fees, marked value improved slightly less than with Screen and worst drawdown stayed at 6.66%. One quote hour accounted for more than the entire cash improvement.

The forecast treated a confirmed quote as a likely next order. Screen often waited days longer or never signed. That makes the estimated benefit of entering now unreliable.

## The decision

The [earlier study](../smart-shock/README.md) found that some profitable buys replaced better opportunities. This experiment makes waiting an explicit alternative. It asks whether the first paid order should be signed now or left unsigned, with the same capital, history and deadline in both cases.

The [model](../../../scripts/bots/smart-defer-model.ts) starts from the current XOR and DAI pool. It uses past reserve changes from [Joint’s historical matches](../smart-joint/protocol.md), ranked by executable quote level and recent price moves. The starting points are at least 24 hours apart. Each supplies an entire remaining session ending before the latest completed close. The paths can overlap.

- **Enter now** signs the proposed size and minimum.
- **Wait** looks for the first later quote of the same size at or above the eligibility floor with two successive valid observations within the 50 bp confirmation band. Today’s quote can be the first observation. The cap and impact checks still apply. Missing the opportunity costs no fee. The simulated bid must precede the final day.
- **Settle** uses one shared clock per path. Immediate and one-hour inclusion are weighted using only receipts already visible to Smart. A stale or oversized purchase loses its network fee. A filled purchase carries the DAI actually received. The first possible sale review follows the purchase receipt. [Horizon’s exit model](../smart-horizon/protocol.md) charges each attempted sale and raises the next profit threshold after a failure. A retry needs a fresh review after inclusion, enough budget and time to settle. At expiry an unsold position has zero cash proceeds.

The [rule](../../../scripts/bots/smart-defer-rule.ts) keeps Screen’s decision when a fast clock is established, at most one day remains, a paid attempt has already occurred or fewer than three 24-hour blocks support the current state. It requires agreement at full and half sale depth. Cash must remain positive without the best historical gain. The preferred action must still lead without its largest paired advantage. It must have at least as many wins, no more failed attempts and an average debit on unsold positions per path of at most one sale fee.

**DeferEntry** can add a rejected quote only with profitable outcomes on more than half the path weight and majority fill under [Shock’s stressed reserve changes](../smart-shock/protocol.md). **DeferRisk** can decline a Screen bid only when waiting also has no higher stranded debit and strictly reduces failures or unsold frequency. **Defer** combines them. It is the only variant eligible for promotion.

The forecast models a single lot. The full replay uses fresh Screen checks on subsequent quotes, including actual sizing, approval, retry and sale rules. A deferral creates no future commitment. The [protocol](protocol.md) and [hashes](protocol.sha256) were fixed before scoring. The two development panels end by December 16, 2026 at 06:00 UTC. Repeated use limits how far these results generalize.

## Account results

Each approval starts with 10 XOR for 336 hours, a 2 XOR network fee budget and 87.2% capital protection. Each paid attempt costs 0.100020612589707326 XOR. All three main schedules apply a 50 bp haircut. Half depth applies to sales.

Ten of the 14 disjoint starts were approved. The 177 overlapping daily starts include those disjoint starts and had 117 approvals. Mean cash is the change in spendable XOR after pool and network fees per scheduled start, including refusals at zero. Marked change also values remaining DAI at conservative liquidation prices. A fill is one buy or sale. A round closes when the lot has been sold. An idle approval submitted nothing. A fee-only approval paid for an attempt without a fill.

### 14 disjoint starts

| Execution       | Rule     | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | -------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | All five |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | All five |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, half depth | All five |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule       | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ---------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen     |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Shock      |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180572 |  +0.180572 |          4.75% |
| Immediate       | DeferEntry |   360 |    180 |   36 |        0 |           0 |            0 |    0 |     +0.200654 |  +0.200654 |          4.75% |
| Immediate       | DeferRisk  |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180363 |  +0.180363 |          4.75% |
| Immediate       | Defer      |   360 |    180 |   36 |        0 |           0 |            0 |    0 |     +0.200523 |  +0.200523 |          4.75% |
| 1 h, full depth | Screen     |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Shock      |    79 |     39 |   76 |        1 |           1 |            8 |    1 |     +0.020982 |  +0.025925 |          5.72% |
| 1 h, full depth | DeferEntry |    81 |     40 |   74 |        2 |           2 |            5 |    1 |     +0.022321 |  +0.027264 |          5.77% |
| 1 h, full depth | DeferRisk  |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Defer      |    81 |     40 |   74 |        2 |           2 |            5 |    1 |     +0.022321 |  +0.027264 |          5.77% |
| 1 h, half depth | Screen     |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Shock      |    74 |     34 |   76 |        1 |           1 |           50 |    6 |     −0.010987 |  +0.022971 |          6.66% |
| 1 h, half depth | DeferEntry |    77 |     36 |   74 |        2 |           2 |           40 |    5 |     −0.006069 |  +0.020681 |          6.66% |
| 1 h, half depth | DeferRisk  |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Defer      |    77 |     36 |   74 |        2 |           2 |           40 |    5 |     −0.006069 |  +0.020681 |          6.66% |

The [attribution](attribution.json) and [lot outcomes](outcomes.json) reconcile each result to settled receipts. Mean drawdown across the daily starts rose from 130.0 to 139.2 bp with immediate inclusion and from 63.2 to 66.2 bp with a full-depth delay. It fell from 109.1 to 107.1 bp with a half-depth delay. Worst drawdown stayed unchanged in all three comparisons.

## Where the extra trades came from

The [first-order comparison](impact.json) groups changed starts by the hour of their first differing order. Cash totals below sum XOR differences across overlapping sessions. They describe the source of the differences. An account could not trade all these alternatives with the same capital.

| Execution       | Newly active starts | Cash from new starts | Other starts shifted | Cash from shifts | Total difference | Lowest difference omitting one changed hour |
| --------------- | ------------------: | -------------------: | -------------------: | ---------------: | ---------------: | ------------------------------------------: |
| Immediate       |                   5 |            +2.146653 |                    5 |        +1.398598 |        +3.545251 |                                   +1.503638 |
| 1 h, full depth |                   2 |            +0.176404 |                    4 |        −0.007964 |        +0.168440 |                                   +0.047124 |
| 1 h, half depth |                   2 |            +0.131611 |                    4 |        +1.138003 |        +1.269614 |                                   −0.168811 |

At both delayed depths, five additions followed rapid falls in the DAI minimum for the same XOR input on May 26–27. All five closed profitably. Two approvals would otherwise have sat idle. Three opened 188, 188 and 164 hours earlier. On June 3, the one deferral moved a buy from 02:00 to 03:00 UTC with no cash benefit. The entry-only rule produced the same delayed account results as the combined rule. With immediate inclusion, the deferral cost 0.023133 XOR across starts.

The three starts affected at **May 26, 18:00 UTC** contributed +1.438425 XOR at half depth. Excluding them leaves −0.168811 XOR. Excluding all starts attributed to May 26 leaves +0.007714 XOR at full depth and −0.266170 XOR at half depth. These are arithmetic omissions from the recorded differences. The rules and later histories stay fixed.

## What retries cost

The [sale ledger](retries.json) counts a retry when the previous sale attempt for that lot failed. Failed-sale fees include first attempts and retries. Retry fees include network charges and the pool fee on successful retries. These two categories overlap.

| Delayed sale depth | Rule   | First failures / attempts | Retry failures / attempts | Failed-sale fees, XOR | Retry fees, XOR | Profitable recoveries | Open after a failure |
| ------------------ | ------ | ------------------------: | ------------------------: | --------------------: | --------------: | --------------------: | -------------------: |
| Full               | Screen |                      5/39 |                       0/4 |              0.500103 |        0.436141 |                     4 |                    1 |
| Half               | Screen |                     23/37 |                     25/44 |              4.800989 |        4.593758 |                    15 |                    4 |
| Full               | Defer  |                      5/41 |                       0/4 |              0.500103 |        0.436141 |                     4 |                    1 |
| Half               | Defer  |                     20/39 |                     20/37 |              4.000825 |        3.870992 |                    13 |                    3 |

At half depth, three fewer first misses and five fewer retry misses saved 0.800165 XOR in network fees. Total network and pool fees fell by 0.265914 XOR. Thirteen lots recovered a combined +2.326047 XOR after a sale failure. On two other lots, the 0.400082 XOR paid for failed sales turned a combined +0.055169 into −0.344913 XOR, holding every signature and execution price fixed.

| Half-depth cash across starts, XOR |    Screen |     Defer | Difference |
| ---------------------------------- | --------: | --------: | ---------: |
| Closed positions after fees        | +6.441342 | +6.060853 |  −0.380489 |
| Debit left in open positions       | −8.585194 | −6.935091 |  +1.650103 |
| Failed buys without a position     | −0.200041 | −0.200041 |          0 |
| Spendable cash change              | −2.343894 | −1.074280 |  +1.269614 |

One fewer lot remained open. Three of the five still open had a paid sale failure and two never reached a sale attempt. Less XOR tied up at expiry explains the increase in cash. Including conservative marks for open DAI, the total difference was **−0.006253 XOR**. Closed positions earned less despite the additional trades.

## Enter now or wait

The [paired replays](forecast.json) test the first order on the original Screen histories. For each proposal, sign now or skip it once and let Screen decide again. An unsigned expiry earns zero. A failed buy loses the fee. A fill is followed through its first lot. The [audit](../../../scripts/bots/smart-defer-forecast.ts) checked unchanged control traces, reused [archived idle alternatives](../smart-rebound/entry.json) and matched 2,718 decisions on shared histories. Each alternative starts with the same account and cannot be added to other alternatives.

There were 1,436 proposals per depth across 183 quote hours. Of 76 idle approvals, 75 produced proposals and one never had an eligible quote. The table compares first-lot cash for entering now minus waiting, averaging within each quote hour and then giving each hour equal weight. The counts are proposals. The bottom two rows are subsets of the earlier rows.

| Situation           | Proposals | Quote hours | Now better, full / half | Wait better, full / half | Expected difference, full / half XOR | Observed difference, full / half XOR |
| ------------------- | --------: | ----------: | ----------------------: | -----------------------: | -----------------------------------: | -----------------------------------: |
| Screen stayed idle  |     1,283 |         166 |                114 / 74 |            1,169 / 1,209 |                +0.038719 / +0.060931 |                −0.494088 / −0.549079 |
| Screen signed later |       112 |          51 |                 57 / 46 |                  51 / 62 |                −0.014809 / −0.009829 |                +0.053133 / +0.500529 |
| Screen signed now   |        41 |          12 |                 16 / 10 |                   6 / 12 |                +0.019113 / +0.040608 |                +0.052451 / −0.037879 |
| Defer would add     |        11 |           5 |                   7 / 7 |                    4 / 4 |                +0.143293 / +0.135931 |                +0.005118 / +0.205162 |
| Defer would wait    |         1 |           1 |                   0 / 0 |                    0 / 0 |                −0.083576 / −0.079831 |                                0 / 0 |

**A profitable entry can still be too early.** All 11 added proposals across six starts would have profited at either depth. Four would have earned more by waiting. The actual strategy acted on five additions per delayed depth because an earlier order removes later alternatives and changes the receipt history.

**A confirmed quote is a poor estimate of the next order.** For the 112 earlier proposals, the median forecast of conditional waiting time was 4 hours 20 minutes. The median time to Screen’s next signature was 164 hours 30 minutes. Applying the confirmation rule to the realized books after scoring found a later quote 109 times, typically within an hour. Only 12 matched the actual order time. It also found quotes in 1,217 of the 1,283 idle alternatives where Screen never signed.

Adding back only failed-sale fees, with orders and prices fixed, changed whether the forecast favored entering now in 46 cases at full depth and 50 at half depth. It changed the corresponding realized comparison in zero and 11 cases respectively. None of the 11 additions switched preference on this accounting check. The fee difference alone cannot explain the selection.

### When waiting really took one hour

In [44 paired alternatives](../../../tests/unit/scripts/bots/smart-defer-forecast.spec.ts) spanning 38 starts and 13 quote hours, Screen signed exactly one hour later if it skipped the current bid. Sixteen of the later buys failed at inclusion. All immediate decisions in those pairs filled after the same one-hour inclusion delay.

| Sale depth | Enter now better | Ties | Wait better | Failed sales now / later | Hour-weighted difference after fees, XOR | With failed-sale fees restored, XOR |
| ---------- | ---------------: | ---: | ----------: | -----------------------: | ---------------------------------------: | ----------------------------------: |
| Full       |               18 |   21 |           5 |                    9 / 8 |                                +0.001874 |                           +0.009568 |
| Half       |               12 |   21 |          11 |                  50 / 24 |                                −0.034175 |                           −0.002000 |

At half depth failed-sale fees explained most of the cash shortfall from entering now. The later signature is known only after the decision, so this subset cannot be used as an entry signal.

### Buy and sale delays separately

The [four timing replays](legs.json) hold each first signed order and its history fixed. Values sum the first-lot cash changes in XOR across overlapping starts. Only the indicated legs take an hour. Each column is a separate simulation. With different clocks a strategy could have chosen different orders.

| Sale depth | Rule   | Orders | Neither delayed | Sale only |  Buy only | Both delayed |
| ---------- | ------ | -----: | --------------: | --------: | --------: | -----------: |
| Full       | Screen |     41 |       +5.662393 | +0.674279 | +4.880111 |    +3.782298 |
| Full       | Defer  |     43 |       +5.703829 | +1.913515 | +5.084963 |    +3.950737 |
| Half       | Screen |     41 |       +2.481600 | −0.509184 | +2.341187 |    −2.343894 |
| Half       | Defer  |     43 |       +2.496762 | +0.694492 | +2.503019 |    −1.074280 |

At half depth, delaying the sale when the buy was already delayed took Defer from +2.503019 to −1.074280 XOR. The five added bids themselves earned positive combined cash in each timing simulation. Those five bids shared only three quote hours.

## Robustness and decision

- The [account records](defer/grants.csv) differ from Screen on 77 of 3,064 paired outcomes across 20 start times. Entry alone changed 69 across 17 starts and deferral alone changed eight across three starts. The [latest complete start](defer/summary.json), December 2 at 07:00 UTC, matched Screen on all three main schedules.
- All 91 depth tests, 20 intrahour schedules, [ten changing clocks](defer/clocks.json) and [337 acceleration times](defer/transitions.json) matched Screen. [Alternating fast and slow sessions](switch.json) also tied on the disjoint starts. On overlapping starts, fast first raised fills from 176 to 204, reduced idle approvals from 60 to 57 and raised failures from 17 to 18. Slow first raised fills from 111 to 115, reduced idle approvals from 70 to 68 and left failures at ten. Mean cash and mean drawdown rose on both.
- The [chronological checks](validation.json) use 502 hours of history and at least one day of embargo. Six of 11 folds selected ruleNone and five selected v22. The family adjustment used shared sign flips across 73 policies, ten scenarios and four metrics. Minimum adjusted cash p-values against v22 over block lengths one through four were 1 for immediate execution, 0.50 for delayed full depth and 0.4375 for delayed half depth. Flipping entire panels gave 1 for all three.
- All [paired resamples](defer/comparison.json) of disjoint cash differences against Screen gave zero, with 10,000 draws within panels per block length. This follows from identical outcomes. The overlapping daily starts provide no independent confirmation.

Defer failed the [joint, activity and risk criteria](verdict.json). Keep Screen as the reference. A future experiment should estimate the time to a bid Screen would actually sign and the probability of no order before expiry. It should learn only from completed earlier histories, keep incomplete observation windows separate from true no-order expiries and retain the failed-sale fees. No rule was retuned after scoring.

## Verification

The two replays produced 42 byte-identical files each. The [input checks](protocol.sha256) cover 20 additions to a chain of 696 verified inputs. The [evidence manifest](evidence.sha256) covers the report, scripts, tests and results.

All 57 Defer tests, 1,178 earlier Smart tests and 79 execution and receipt tests passed in focused runs. ESLint and Prettier passed. The focused TypeScript check, including the patched simulator, reproduced the existing 370 Substrate errors byte for byte with no additional diagnostics.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-defer
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in deferEntry deferRisk defer
do
  node --import tsx "$t/smart-defer-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-defer-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-defer-comparison.ts" "$out"
for tool in attribution verdict impact outcomes forecast legs retries
do
  node --import tsx "$t/smart-defer-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{deferEntry,deferRisk,defer}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-defer-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
