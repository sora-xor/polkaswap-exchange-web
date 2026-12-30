# Smart Recheck and the value of waiting an hour

SORA v2 · XOR/DAI · December 19, 2026 · Offline development study

**Keep [Wait](../smart-wait/README.md) as the research reference.** Recheck traded more often and avoided most failed first purchases. With delayed execution, five additional positions stayed in DAI after the same failed sale. After-fee cash and drawdown missed the [promotion criteria](recheck/scorecard.json). Smart in the app remains unchanged. The holdout and its metadata stayed untouched.

## When did waiting help?

The [paired replay](forks.json) changed just the first eligible decision in each account. One branch signed immediately. The other requested a new quote an hour later. Both then followed the adaptive rule. They shared the same earlier receipts, approval, initial proposal and deadline. This isolates the first choice from the cumulative effects of always waiting. The execution delay is a separate stress applied after signature.

Of 117 approved daily starts, 99 reached a decision in each scenario. These represented only 30 distinct quote hours. The other 18 had no eligible opportunity. On the primary calendar, eight of ten approvals reached a decision. Signing now won four of eight with immediate execution and waiting won two. At either delayed depth waiting won five and signing now won two.

| Execution            | Now wins | Waiting wins | Ties | Completed sales, now → wait | Failed orders, now → wait | Combined cash XOR, now → wait |
| -------------------- | -------: | -----------: | ---: | --------------------------: | ------------------------: | ----------------------------: |
| Immediate            |       57 |           17 |   25 |                   193 → 131 |                     0 → 0 |       +33.657521 → +19.697676 |
| One hour             |       12 |           68 |   19 |                     31 → 41 |                   81 → 24 |       −17.756991 → −12.746265 |
| One hour, half depth |       19 |           61 |   19 |                     27 → 35 |                   85 → 60 |       −22.328909 → −20.904931 |

A win means higher spendable XOR at expiry. A smaller loss counts as a win. Both delayed branches lost cash in aggregate. With full sale depth, neither choice earned positive cash on 54 of 99 pairs. At half depth this rose to 66. Totals across overlapping accounts are for attribution only.

- **Continuing rises in DAI per XOR** gave the clearest split. With immediate execution, signing now won 24 of 34 pairs and waiting won four. With one-hour execution, waiting won 28, tied six and reduced failed first bids from 25 to zero. At half sale depth waiting won 24 and signing now won four. The direction of each combined difference survived omitting any one of the seven initial quote hours. Both delayed choices still lost cash in this group.
- **Quiet prices** gave little timing advantage. With immediate execution 16 of 17 pairs tied. With delay, the sign of the combined advantage changed when one quote hour was omitted.
- **Initial shocks** had inconsistent results. The delayed cash difference for waiting was +0.2719 XOR at full sale depth and −2.6963 at half depth. Grouping by quote hour instead of account reversed the full-depth result. Pauses and reversals each occurred at most twice by distinct hour.

The timing label also hides three different outcomes. With delayed execution at full depth, just 22 of 99 initial watches confirmed on the next hour. Those pairs contributed **−0.724099 XOR** relative to signing now. Another 36 submitted later and contributed **+1.455485**. The 41 that never signed contributed **+4.279340**, mainly through avoided losses. These are retrospective groups. The trader cannot know which outcome will occur at the original signal. In particular, observed fast execution can change before the next order.

## Complete policies

The [three full replays](protocol.md) apply the chosen rule to every eligible opening and maintain independent receipt histories. Each account starts with 10 XOR, including 2 XOR reserved for fees, for 336 hours. Ten of 14 disjoint starts and 117 of 177 overlapping daily starts passed review. Refusals count at zero. The daily calendar includes the disjoint starts.

A fill is one buy or sale. Idle counts approved accounts with no submission. Fee only counts accounts that paid for failed orders without any fill. Open counts accounts ending with DAI. Cash is the mean change in spendable XOR per scheduled start. Marked change includes a conservative value for open positions. Both include pool fees and network charges. Each paid attempt costs 0.100020612589707326 XOR in these three scenarios.

### 14 disjoint starts

| Execution       | Rule    | Fills | Idle | Fee only | Failed | Open |  Cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | ---: | -------: | -----: | ---: | --------: | ---------: | -------------: |
| Immediate       | Wait    |    24 |    4 |        0 |      0 |    0 | +0.133556 |  +0.133556 |          4.21% |
| Immediate       | Now     |    33 |    2 |        0 |      0 |    1 | +0.169047 |  +0.237434 |          6.34% |
| Immediate       | Hour    |    20 |    6 |        0 |      0 |    0 | +0.133669 |  +0.133669 |          3.04% |
| Immediate       | Recheck |    28 |    3 |        0 |      0 |    0 | +0.215537 |  +0.215537 |          4.21% |
| 1 h             | Wait    |     9 |    4 |        1 |      3 |    1 | −0.054770 |  +0.013888 |          5.93% |
| 1 h             | Now     |     9 |    2 |        3 |      7 |    1 | −0.097270 |  −0.029875 |          7.00% |
| 1 h             | Hour    |     3 |    6 |        2 |      4 |    1 | −0.101290 |  −0.032632 |          5.93% |
| 1 h             | Recheck |     9 |    5 |        0 |      2 |    1 | −0.047625 |  +0.021033 |          5.93% |
| 1 h, half depth | Wait    |     9 |    4 |        1 |      6 |    1 | −0.049145 |  +0.018563 |          6.66% |
| 1 h, half depth | Now     |     9 |    2 |        3 |      6 |    1 | −0.097025 |  −0.030548 |          6.88% |
| 1 h, half depth | Hour    |     3 |    6 |        2 |      3 |    1 | −0.095815 |  −0.028108 |          5.85% |
| 1 h, half depth | Recheck |     9 |    5 |        0 |      5 |    1 | −0.042001 |  +0.025707 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule    | Fills | Idle | Fee only | Failed | Open |  Cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | ---: | -------: | -----: | ---: | --------: | ---------: | -------------: |
| Immediate       | Wait    |   264 |   52 |        0 |      0 |    0 | +0.116945 |  +0.116945 |          4.21% |
| Immediate       | Now     |   392 |   18 |        0 |      0 |    6 | +0.190155 |  +0.220707 |          6.34% |
| Immediate       | Hour    |   216 |   58 |        0 |      0 |    0 | +0.088952 |  +0.088952 |          4.76% |
| Immediate       | Recheck |   334 |   35 |        0 |      0 |    0 | +0.178823 |  +0.178823 |          4.75% |
| 1 h             | Wait    |    93 |   55 |       11 |     24 |    9 | −0.038739 |  +0.006544 |          5.93% |
| 1 h             | Now     |    75 |   18 |       56 |     80 |   11 | −0.098570 |  −0.041357 |          7.00% |
| 1 h             | Hour    |    72 |   61 |       13 |     42 |   14 | −0.081030 |  −0.010116 |          6.65% |
| 1 h             | Recheck |    98 |   59 |        2 |     21 |   14 | −0.069419 |  +0.001494 |          6.65% |
| 1 h, half depth | Wait    |    87 |   55 |       11 |     68 |   15 | −0.083807 |  −0.005691 |          6.66% |
| 1 h, half depth | Now     |    71 |   18 |       56 |     83 |   15 | −0.126208 |  −0.051105 |          6.88% |
| 1 h, half depth | Hour    |    69 |   61 |       13 |     38 |   17 | −0.106819 |  −0.024236 |          6.55% |
| 1 h, half depth | Recheck |    92 |   59 |        2 |     63 |   20 | −0.113787 |  −0.010395 |          6.66% |

### Where the XOR went

The [account reconciliation](attribution.json) compares Recheck with Wait on the same starts.

- With immediate execution, 18 formerly idle approvals traded. Sixteen earned a profit and two lost cash. One profitable start became idle. All of the combined +10.952392 XOR came from completed trades. Omitting the ten pairs linked to June 19 at 20:00 UTC left just +0.320614 XOR. Recheck incurred four losing round trips versus zero for Wait. On the disjoint calendar its improvement came from one winning start against one losing start.
- Under either delay, ten former fee-only accounts stayed idle. Six formerly idle accounts traded. One finished profitable and five stayed open. At full depth paid purchase failures went from 11 to two while sale failures went from 13 to 19. Completed trades earned 5.218335 XOR versus 5.268813 for Wait across the overlapping accounts. The net change from open positions and fee-only starts was −5.379942 XOR. The combined cash difference was −5.430420 XOR. At half depth completed trades gained 0.073481 XOR, leaving a combined shortfall of 5.306462. On the disjoint calendar each delayed improvement was one avoided fee and 13 ties.
- In the app's [Smart v22 control](recheck/comparison.json), full-depth delayed execution produced 82 fills, 130 failures, 6.83% worst drawdown and −0.153507 mean cash. With immediate execution it produced 456 fills, no failures and +0.254726 mean cash. Recheck improves on the delayed control while giving up immediate performance.

### Did the additional purchases have an exit?

The [sale audit](exits.json) inspected only the scored development accounts after replay. It tests every remaining legal hour for one whole sale, assumes perfect foresight to skip failures for free and requires a positive signed net return after both fees, pool charges and 50 bp haircuts. The next book must deliver at least the signed minimum. It ignores discretionary sale signals and partial sales. This optimistic check cannot identify a trade in advance.

At full depth Recheck signed 36 openings immediately. Thirty-five first cycles closed profitably and one purchase failed. Of 22 confirmed purchases submitted, seven first cycles were profitable, one purchase failed and 14 stayed open. These groups have different starting conditions. The matched branches above are the timing comparison.

All 14 open first cycles had a profitable sale quote but every qualifying quote reversed before settlement. This includes the five extra stranded positions at both sale depths. Those five came from two entry hours and all paid for a failed sale quoted on July 3 at 10:00 UTC. A more permissive entry rule alone cannot recover that inventory using a delayed profitable whole sale under this model.

Of the 59 idle approvals, 18 never had an eligible watch and 34 had only stale watched bids. Three could buy but lacked a profitable legal whole-sale quote. Four had at least one possible profitable round trip at each depth. These counts cover observed watches at the proposed sizes only.

### Latest complete development account

The December 2 07:00 to December 16 06:00 UTC account made six immediate fills for +0.763862 XOR with every rule. With one-hour execution Wait, Now and Recheck made two fills for +0.466554 at full depth and +0.442161 at half depth. Hour paid one failed-purchase fee and ended at −0.100021 at both depths. The [Now](now/grants.csv), [Hour](hour/grants.csv) and [Recheck](recheck/grants.csv) ledgers retain each scheduled start.

## Robustness and verification

The [chronological comparison](validation.json) selected ruleNone six times and v22 five times across 11 folds. None selected Now, Hour or Recheck. Each fold retained 502 hours of history and at least 24 hours of embargo. Within-panel paired bootstraps used 10,000 draws at each block length from one through four. With blocks of two, the central 95% ranges for the disjoint Recheck cash return difference against Wait were −0.0194 to +2.4788 percentage points for immediate execution and 0 to +0.2143 points at each delayed depth. Shared sign flips covered 34 policies, ten scenarios and four metrics. The block-length-one family-adjusted cash p-values against v22 were 0.947 and 0.910 for the two delayed depths. Reuse of development data and shared market events limit inference.

On [alternating execution clocks](switch.json), daily mean cash fell from +0.047877 to +0.020962 XOR when starting fast and from +0.019380 to −0.008230 when starting slow. Switching every UTC day increased fills from 172 to 182 and cut failures from 17 to 11, but worst drawdown rose from 4.21% to 8.49%. At a 25 bp settlement haircut with a one-hour delay, cash fell from +0.025516 to −0.005159. Across 91 sale depths every new rule reached 12.80% worst drawdown. Recheck tied Wait on all 20 intrahour schedules of the latest account. See the [scenario results](recheck/summary.json), [clock tests](recheck/clocks.json), [transitions](recheck/transitions.json), [lifecycle](recheck/lifecycle.json) and [slippage](recheck/slippage.json).

Two independent runs reproduced the complete evidence byte for byte. Each policy matched 3,064 original v22 controls. [All 351 matched pairs](forks.json) reproduced the corresponding adaptive branch, including its receipts and terminal economics. Prefix tests removed later observations and varied hidden settlement conditions. The 49 new tests, 396 earlier research tests and 79 app execution and receipt tests passed. Scoped ESLint and Prettier passed. Focused TypeScript checking of the patched copy and research files reproduced the existing 370 Substrate diagnostics byte for byte. The type check remains unresolved. No production build, deployment or live transaction was involved.

## Matched timing results by price state

These are the 99 daily starts reaching a decision in each scenario. Each row compares waiting at the first opportunity against entering immediately, with the same adaptive decisions available thereafter. The [hour analysis](hours.json) reports the combined difference in spendable XOR and the mean difference giving each distinct decision hour equal weight. Positive favors waiting. The last column gives the range of combined differences after excluding all pairs tied to each initial quote hour in turn. The timing columns show the waiting branch's first actual signature. An idle branch never signed.

### Immediate

| First move   | Starts | Hours | Now wins | Hour wins | Signed at +1 h | Signed later | Idle | Δ cash XOR | Equal-hour mean XOR |  Omit one hour, XOR |
| ------------ | -----: | ----: | -------: | --------: | -------------: | -----------: | ---: | ---------: | ------------------: | ------------------: |
| Continuation |     34 |     7 |       24 |         4 |              6 |           15 |   13 |   −16.3688 |             −0.2898 | −16.4453 to −5.7370 |
| Pause        |      8 |     1 |        8 |         0 |              0 |            0 |    8 |    −0.5974 |             −0.0747 |                   — |
| Quiet        |     17 |     8 |        1 |         0 |             14 |            3 |    0 |    −0.0111 |             −0.0014 |  −0.0111 to +0.0000 |
| Reversal     |      2 |     2 |        1 |         0 |              1 |            1 |    0 |    −0.0139 |             −0.0069 |  −0.0139 to +0.0000 |
| Shock        |     38 |    12 |       23 |        13 |              2 |           21 |   15 |    +3.0313 |             −0.0038 |  −7.4954 to +9.3283 |
| All          |     99 |    30 |       57 |        17 |             23 |           40 |   36 |   −13.9598 |             −0.0725 | −24.4866 to −3.3281 |

### One-hour execution

| First move   | Starts | Hours | Now wins | Hour wins | Signed at +1 h | Signed later | Idle | Δ cash XOR | Equal-hour mean XOR |  Omit one hour, XOR |
| ------------ | -----: | ----: | -------: | --------: | -------------: | -----------: | ---: | ---------: | ------------------: | ------------------: |
| Continuation |     34 |     7 |        0 |        28 |              6 |           15 |   13 |    +3.4955 |             +0.1000 |  +2.2178 to +3.4955 |
| Pause        |      9 |     2 |        1 |         8 |              1 |            0 |    8 |    +0.6257 |             −0.0372 |  −0.1745 to +0.8002 |
| Quiet        |     17 |     8 |        1 |         3 |             14 |            1 |    2 |    +0.1974 |             +0.0247 |  −0.0642 to +0.7639 |
| Reversal     |      2 |     2 |        0 |         2 |              0 |            2 |    0 |    +0.4202 |             +0.2101 |  +0.1626 to +0.2576 |
| Shock        |     37 |    11 |       10 |        27 |              1 |           18 |   18 |    +0.2719 |             −0.0137 |  −3.6833 to +5.8970 |
| All          |     99 |    30 |       12 |        68 |             22 |           36 |   41 |    +5.0107 |             +0.0364 | +1.0555 to +10.6358 |

### One-hour execution at half sale depth

| First move   | Starts | Hours | Now wins | Hour wins | Signed at +1 h | Signed later | Idle | Δ cash XOR | Equal-hour mean XOR | Omit one hour, XOR |
| ------------ | -----: | ----: | -------: | --------: | -------------: | -----------: | ---: | ---------: | ------------------: | -----------------: |
| Continuation |     34 |     7 |        4 |        24 |              6 |           15 |   13 |    +3.6946 |             +0.0964 | +2.1511 to +3.9011 |
| Pause        |      9 |     2 |        1 |         8 |              1 |            0 |    8 |    +0.6736 |             −0.0133 | −0.1265 to +0.8002 |
| Quiet        |     17 |     8 |        1 |         3 |             14 |            1 |    2 |    +0.0057 |             +0.0007 | −0.2702 to +0.5478 |
| Reversal     |      2 |     2 |        1 |         1 |              0 |            2 |    0 |    −0.2535 |             −0.1268 | −0.2630 to +0.0094 |
| Shock        |     37 |    11 |       12 |        25 |              1 |           18 |   18 |    −2.6963 |             −0.0468 | −3.9802 to +2.9288 |
| All          |     99 |    30 |       19 |        61 |             22 |           36 |   41 |    +1.4240 |             −0.0038 | −0.1194 to +7.0491 |

## How the test works

[Wait](../smart-wait/README.md) is the previous research reference. Its name refers to a forecast. It can sign immediately. [Now, Hour and Recheck](../../../scripts/bots/smart-recheck-rule.ts) all review the same expanded set of possible openings given the same history. It includes Wait admissions and qualifying bids with evidence of two profitable historical half-depth sales a day apart, each still executable an hour later. A prior sale cannot guarantee an exit before this account expires.

- **Now** signs at once.
- **Hour** asks for a fresh quote after one hour. The new signal, size, price floor and risk checks must all pass. The input cannot grow. Guaranteed DAI per XOR including both network fees must be within 50 bp of the original rate in either direction. Otherwise the confirmation expires. A fresh opportunity can start its own watch.
- **Recheck** signs at once when prior finalized purchases show fast execution without failures. Without that evidence it signs immediately only on Wait admissions in a quiet market or a continuing rise in DAI per XOR. It requests confirmation in other cases.

Only observed execution history enters the decision. Unknown speed carries a one-hour prior. A five-minute measured lag boundary comes from the existing rule. Price states compare two successive movements of the guaranteed bid for the same size. The threshold is the existing 50 bp signing band. [Full protocol](protocol.md) and [source checksums](protocol.sha256) were frozen before scoring. Recheck was the sole candidate. The other two policies measure timing effects.

The [private replay patch](../../../scripts/bots/smart-recheck-ledger.patch) leaves the launch time, fee budget and expiry in place. A watch creates no submission, fee or receipt. Execution delay starts at signature. With an hour of execution delay, signing at the first signal can deliver DAI at hour one. Waiting and confirming can deliver it at hour two. Sales require a subsequent quote and their own settlement. The earliest corresponding sale receipts are hours three and four.

## Reproduction

Use Bash from the project root with Node 26.15 and pinned Yarn 4.18.1. The runner verifies 441 inputs through the earlier manifests. All generated evidence goes into a fresh directory. The three policies and their histories run independently.

```bash
set -e
r=docs/reports/smart-recheck
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$r/protocol.sha256"
shasum -a 256 -c "$r/evidence.sha256"
out=$(mktemp -d)
for mode in now hour recheck
do
  node --import tsx "$t/smart-recheck-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-recheck-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-recheck-comparison.ts" "$out"
node --import tsx "$t/smart-recheck-attribution.ts" "$out" > "$out/attribution.json"
node --import tsx "$t/smart-recheck-forks.ts" "$out"
node --import tsx "$t/smart-recheck-hours.ts" "$out"
node --import tsx "$t/smart-recheck-exits.ts" "$out"
for file in "$out"/*.json "$out"/{now,hour,recheck}/*
do
  cmp "$file" "$r/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=120000 "$d"/smart-recheck-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=120000 "$d"/smart-{bid,regime,expiry,retry,wait,confirm,margin,latency,tempo,arrival}-*.spec.ts
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
```
