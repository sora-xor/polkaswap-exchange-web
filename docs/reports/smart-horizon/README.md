# Can Smart predict unsold DAI before approval expires?

SORA v2 · XOR/DAI · December 19, 2026 · Development replay

**Keep Screen as the research reference.** With one-hour execution, Horizon reduced idle approvals from six to four on the 14 disjoint starts. It also reduced completed rounds from four to three at both sale depths. Mean spendable XOR after fees fell from +0.039878 to +0.017943 at full depth and from +0.045502 to +0.018093 at half depth. The immediate schedule improved by three rounds and 0.049930 XOR per start.

The [protocol](protocol.md) and [input hashes](protocol.sha256) were fixed before scoring. No threshold changed afterward. All work used the two development panels through December 16 at 06:00 UTC. The holdout and its metadata remained untouched. No wallet, app default or live order changed.

## How the model works

The [terminal inventory model](../../../scripts/bots/smart-horizon-model.ts) tracks three outcomes for a purchased lot. A profitable receipt returns principal and fees with a surplus. A sale at break-even or a loss releases the proceeds. A lot that cannot settle before expiry leaves its purchase cost and fees debited from spendable XOR. The model reports both the frequency of open lots and their average contribution to the cash shortfall across all paths. It separates exhausted budgets, failed signatures, inadequate prices and blocked liquidity.

The forecast signs the first strictly profitable whole sale within the 5% impact limit and remaining fee budget. Each failure spends a fee, raises the next hurdle and requires a fresh review after the receipt. To approximate Smart’s settlement window, the model allows a discount from break-even of up to one quarter of principal during the last six hours, restricted to the final two hours for positions younger than 36 hours. It never credits receipts at or after expiry. Actual account results come from the full simulator, including its original partial-sale and protective rules.

The [decision code](../../../scripts/bots/smart-horizon-rule.ts) tests three variants against [Screen](../smart-unwind/README.md).

- **HorizonEntry** reviews the guaranteed DAI lot before a paid order. It prices each full remaining horizon ending a day apart in the 502 prior hourly books, with one-hour inclusion and both full and half sale depth. These paths overlap and assume historical pool levels can recur. An addition requires estimated purchase access above half, positive expected cash after removing the best path’s gain, and expected unsold debit no greater than a sale fee at both depths. A veto requires unsold debit to exceed all profitable gains with at least two unclosed paths and negative conditional cash even after forgiving the worst path at each depth. Established fast histories keep Screen’s admissions.
- **HorizonExit** considers a profitable whole sale that Screen would leave unsigned after a delayed purchase. It compares signing now and waiting on the same historical reserve movements applied to the visible pool, using the settled lag estimate. Acting early must lower the chance and amount of unsold inventory without raising expected failures. The estimated probability of a stale signature must be below half, and the cash advantage must survive omitting the best pair. It preserves all signed orders and leaves the final six hours alone.
- **Horizon** combines both interventions. Only this version was eligible for promotion.

## Account results

Each approved session starts with 10 XOR for 336 hours, a 2 XOR network fee allowance and 87.2% protected capital. Ten of 14 disjoint starts were approved. The 177 overlapping daily starts include those 14 and have 117 approvals. The disjoint calendar is primary. Mean cash and marked XOR changes include refusals at zero. Marks include remaining DAI at conservative liquidation value.

Buys and sales each count as fills. Closed counts completed round trips, idle counts approvals without an order and fee only counts approvals that paid for failures without any fill. All three [main schedules](attribution.json) include pool fees, a 50 basis point haircut and 0.100020612589707326 XOR per paid order.

On the three schedules below, HorizonEntry matched Horizon and HorizonExit matched Screen. The [complete results](attribution.json) include all three variants.

### 14 disjoint starts

| Execution       | Rule    | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen  |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Horizon |    34 |     17 |    2 |        0 |           0 |            0 |    0 |     +0.266047 |  +0.266047 |          4.21% |
| 1 h, full depth | Screen  |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Horizon |     6 |      3 |    4 |        3 |           3 |            0 |    0 |     +0.017943 |  +0.017943 |          2.65% |
| 1 h, half depth | Screen  |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Horizon |     6 |      3 |    4 |        3 |           3 |            4 |    0 |     +0.018093 |  +0.018093 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule    | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen  |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Horizon |   384 |    192 |   24 |        0 |           0 |            0 |    0 |     +0.222389 |  +0.222389 |          4.75% |
| 1 h, full depth | Screen  |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Horizon |    75 |     37 |   43 |       36 |          36 |            6 |    1 |     +0.000939 |  +0.006937 |          6.22% |
| 1 h, half depth | Screen  |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Horizon |    71 |     33 |   43 |       36 |          36 |           54 |    5 |     −0.028931 |  +0.004096 |          6.66% |

## Why fewer idle approvals did not yield more spendable XOR

All three newly active disjoint starts under delay paid a purchase fee and received no DAI. One previously profitable start, September 6, became idle. That removed 0.007026 XOR at full depth and 0.083668 XOR at half depth. The other ten disjoint starts had identical cash outcomes. Immediate execution gained 0.412923 XOR in the August 23 start and 0.286092 in the September 6 start. Each of the 14 starts had its own 10 XOR budget.

The [daily comparison](impact.json) shows the same mechanism. At both delayed depths, 36 originally idle approvals became active, all without a fill. Three previously active approvals became idle. Of the 41 previously active approvals, six changed their first order. On both schedules only 38 approvals had any fill, down from 39. Total fees increased by 3.283354 XOR at full depth and 3.892209 at half depth.

The 36 new fee-only starts cluster in three hours. The [opening audit](forecast.json) reproduced all 36 submissions on the original idle histories. None of the historical sale paths for these guaranteed lots predicted unsold DAI, but **all 36 missed their purchase minimum**. The probability of a purchase filling requires its own validation.

| Bid time UTC       | Starts | Estimated purchase success | Actual fills | Fees lost in XOR |
| ------------------ | -----: | -------------------------: | -----------: | ---------------: |
| June 19, 20:00     |     13 |                     66.66% |            0 |         1.300268 |
| July 6, 13:00      |     10 |                     60.00% |            0 |         1.000206 |
| September 3, 18:00 |     13 |                     64.28% |            0 |         1.300268 |

Immediate execution fared better. Seventeen originally idle approvals purchased DAI. Thirteen of those activations came in the same September 3 hour, which accounted for 6.530389 of the 7.415460 XOR total increase. Omitting that hour left +0.885071 XOR across the other starts. Daily average drawdown increased from 129.99 to 156.88 basis points.

## Which leg caused the shortfall?

The [paired execution replay](legs.json) reproduced the first signed orders on Screen and Horizon with their original histories. It then varied the purchase and sale delays independently between immediate and one hour. Each comparison ends at the first paid purchase failure, full sale of that lot or expiry. Replacement purchases cannot rescue a failed bid in this diagnostic.

Horizon made 40 additional opening decisions at each delayed depth. They include the 36 new activations and four bids in already active approvals. The same seven quote hours supplied both depth tests. Totals sum the 40 hypothetical first bids under a single clock. The last column averages within each distinct quote hour before giving hours equal weight. The alternatives cannot be combined as portfolio earnings.

| Sale depth | Delayed leg | Bids | Missed buy | Profitable | Closed at loss | Open | Failed sales | Total net XOR | XOR per quote hour |
| ---------- | ----------- | ---: | ---------: | ---------: | -------------: | ---: | -----------: | ------------: | -----------------: |
| Full       | Neither     |   40 |          0 |         40 |              0 |    0 |            0 |    +16.291382 |          +0.215740 |
| Full       | Buy         |   40 |         36 |          4 |              0 |    0 |            0 |     −3.325619 |          −0.003563 |
| Full       | Sales       |   40 |          0 |         39 |              1 |    0 |            8 |    +15.766841 |          +0.218678 |
| Full       | Both        |   40 |         36 |          4 |              0 |    0 |            2 |     −3.222866 |          +0.011116 |
| Half       | Neither     |   40 |          0 |         40 |              0 |    0 |            0 |    +15.112659 |          +0.196214 |
| Half       | Buy         |   40 |         36 |          4 |              0 |    0 |            0 |     −3.375521 |          −0.010692 |
| Half       | Sales       |   40 |          0 |         40 |              0 |    0 |            7 |    +14.711469 |          +0.190661 |
| Half       | Both        |   40 |         36 |          4 |              0 |    0 |            3 |     −3.353430 |          −0.007536 |

With both legs delayed, all four filled additions closed profitably at both depths. The 36 stale purchases cost 3.600742 XOR. At full depth the equally weighted hourly result was positive but fell to −0.02071 XOR when the best hour was removed. The favorable result with immediate purchases assumes execution at the quoted book. There is no evidence that those fills could be obtained under the delayed clock.

## What remained unsold

The [lot audit](outcomes.json) separates completed losses from the cost of DAI still held at the cutoff. The debit is the cash spent on that open lot after any partial proceeds. Its mark is included only in marked change. Holding hours sum the time from those purchases to expiry across the 177 daily starts.

| Depth | Policy  | Buys left open | After failed sales | Debited XOR | Mark of unsold DAI in XOR | Hours held | Losing closes | Realized loss in XOR |
| ----- | ------- | -------------: | -----------------: | ----------: | ------------------------: | ---------: | ------------: | -------------------: |
| Full  | Screen  |              1 |                  1 |   −1.225041 |                 +0.874962 |        121 |             0 |            +0.000000 |
| Half  | Screen  |              6 |                  4 |   −8.585194 |                 +6.010606 |       1159 |             4 |            −0.754680 |
| Full  | Horizon |              1 |                  1 |   −1.575082 |                 +1.061636 |         41 |             0 |            +0.000000 |
| Half  | Horizon |              5 |                  5 |   −7.850412 |                 +5.845803 |        594 |             4 |            −0.754680 |

At half depth, Horizon reduced unsold inventory by one lot and 0.734782 XOR of spendable debit. All five remaining lots had at least one failed sale. Four were purchases settled on July 22 at 08:00 UTC. At full depth the sole open lot changed from a July 1 purchase with one failed sale to a July 22 purchase with three failures. None of these open lots had a partial or pending sale at expiry.

On the original delayed Screen histories, the veto would have flagged three signed bids at two hours. They all ended open at half depth. At full depth one ended open and two earned 0.001310 XOR each. The full replay permits later replacement orders and updates each policy’s own receipt history. It therefore cannot claim those three avoided positions as savings. The [matched actions](outcomes.json) distinguish changed prior orders and histories.

## Forecast accuracy before entry

The [opening forecasts](forecast.json) were reconstructed from visible books and settled bid histories. Signed bids use the actual first Screen purchase and sale or expiry. Idle alternatives use [separate single-bid replays](../smart-joint/forks.json) on Screen’s originally inactive approvals. Bids that fail are excluded from inventory scores and charged their fee in the separate cash comparison. The profit-only benchmark treats the absence of a profitable whole sale as unsold. Horizon allows a settlement at or below break-even. All probabilities and Brier scores below weight distinct market hours equally, with the squared errors averaged within each hour first. Lower Brier scores are better.

| Depth | Group             | Bids | Filled | Open | Profitable | Purchase quote hours among fills | Forecast open | Observed open | Profit-only Brier | Horizon Brier |
| ----- | ----------------- | ---: | -----: | ---: | ---------: | -------------------------------: | ------------: | ------------: | ----------------: | ------------: |
| Full  | Signed            |   41 |     39 |    1 |         38 |                               10 |          7.8% |         10.0% |            0.0528 |        0.0498 |
| Full  | Idle alternatives | 1283 |   1058 |  467 |        114 |                              133 |         20.7% |         39.5% |            0.2553 |        0.2879 |
| Half  | Signed            |   41 |     39 |    6 |         29 |                               10 |         12.9% |         22.8% |            0.0902 |        0.0655 |
| Half  | Idle alternatives | 1283 |   1058 |  489 |         74 |                              133 |         33.4% |         43.3% |            0.4712 |        0.3241 |

Horizon reduced forecast error on the original signed sample at both depths. It still underestimated half-depth risk. On the idle alternatives it improved the half-depth estimate but increased full-depth error. None of the original inactive approvals whose bids Horizon selected had a successful delayed purchase, so there is no conditional inventory score for that selected group.

## Risk after purchase and after a missed sale

The [monitor](monitor.json) estimates the risk that the specific visible lot remains open at expiry. It uses the actual purchase amount, paid fees and visible depth, with one hour to inclusion. A closed lot stays closed even if the same account subsequently buys again. The table covers the original daily Screen accounts. It counts outstanding positions at each checkpoint independently. An account may enter after an earlier checkpoint. The no-profit comparison counts both open paths and nonprofitable settlements as unsold. Pending orders and partial lots remain visible outside the forecast score.

| Depth | Review         | Scored lots | Excluded | Still open at expiry | Forecast open | Observed open | No profit Brier | Horizon Brier |
| ----- | -------------- | ----------: | -------: | -------------------: | ------------: | ------------: | --------------: | ------------: |
| Full  | After purchase |          39 |        0 |                    1 |          9.2% |         10.0% |          0.0547 |        0.0587 |
| Full  | 168 h left     |           3 |        0 |                    0 |          0.0% |          0.0% |          0.0850 |        0.0000 |
| Full  | 72 h left      |           1 |        0 |                    1 |         38.9% |        100.0% |          0.0123 |        0.3735 |
| Full  | 24 h left      |           1 |        0 |                    1 |         65.0% |        100.0% |          0.0000 |        0.1225 |
| Full  | 6 h left       |           1 |        0 |                    1 |         66.7% |        100.0% |          0.0000 |        0.1111 |
| Half  | After purchase |          39 |        0 |                    6 |         12.7% |         22.8% |          0.0840 |        0.0664 |
| Half  | 168 h left     |          17 |        0 |                    3 |          2.9% |         17.6% |          0.0855 |        0.1468 |
| Half  | 72 h left      |          16 |        0 |                    6 |         14.2% |         37.5% |          0.1763 |        0.2764 |
| Half  | 24 h left      |          12 |        0 |                    6 |         26.7% |         50.0% |          0.1673 |        0.2829 |
| Half  | 6 h left       |          10 |        0 |                    6 |         22.4% |         60.0% |          0.1172 |        0.3694 |

The model became especially optimistic near expiry. With six hours left, six of ten outstanding Screen lots at half depth remained open. The estimate was 22.4%. Horizon’s own book had five open out of nine remaining, with a 15.9% estimate. Earlier historical prices often offered a discounted exit that never arrived before the current deadline.

The [failure audit](failure.json) makes a separate prediction at the first review after each paid sale failure. It applies comparable past reserve moves to the current pool. The profit-only benchmark uses the same paths. Repeated failures on one lot create multiple observations with the same eventual outcome. All failures below had a supported forecast. The counts refer to paid failures, and the rates and errors give each distinct failure hour equal weight.

| Depth | Policy  | Paid sale misses | Distinct receipt hours | Subsequently open | Predicted open | Observed open | Profit-only Brier | Horizon Brier |
| ----- | ------- | ---------------: | ---------------------: | ----------------: | -------------: | ------------: | ----------------: | ------------: |
| Full  | Screen  |                5 |                      3 |                 1 |          48.8% |         33.3% |            0.2964 |        0.2870 |
| Half  | Screen  |               48 |                     10 |                11 |          65.9% |         55.6% |            0.2385 |        0.2170 |
| Full  | Horizon |                6 |                      5 |                 3 |          34.0% |         50.0% |            0.1715 |        0.3329 |
| Half  | Horizon |               54 |                     12 |                15 |          64.2% |         56.1% |            0.3308 |        0.2865 |

The settlement model improved the half-depth Brier score after failures for both policies. It was worse on Horizon’s full-depth failures. There were only five distinct failure hours in that group. The data do not support a universal rule for taking an earlier sale.

## Changing execution speed

The [alternating replay](switch.json) keeps each policy’s own receipt history and alternates immediate and one-hour execution across successive starts in each panel and phase. In the daily calendar, starting fast raised fills from 176 to 213 and reduced idle approvals from 60 to 33. Open positions increased from zero to seven. Mean spendable XOR fell from +0.064498 to +0.043944 even though the marked result rose from +0.064498 to +0.080976. Starting slow raised fills from 111 to 185 and mean cash from +0.041193 to +0.089656, with two more open positions and seven more paid failures. Worst drawdown increased in both orders.

Results also changed sign across the two disjoint alternations. With immediate execution first, mean cash fell from +0.067234 to +0.053823 XOR. With a delay first, it rose from +0.086775 to +0.114014. This sensitivity limits how much weight to give the immediate-execution gain.

## Robustness and decision

**Retain Screen.** Horizon failed the [promotion requirements](verdict.json) against Screen, Recheck and Wait, as well as the separate activity and risk checks. Fewer idle approvals reflected fee-only attempts under both delays. An entry that looks safe assuming a successful purchase may still be unprofitable to submit.

- Each arm used [3,064 paired v22 controls](horizon/summary.json). HorizonEntry matched Horizon on all except one, and HorizonExit matched Screen on all except that same comparison. At 25 basis points of slippage with a one-hour delay, the July 13 start gained 0.094218 XOR from the earlier sale. Its worst drawdown stayed at 2.62%. With the standard 50 basis points the exit intervention changed no account result on the main schedules.
- The immediate sweep added fills and reduced idle approvals at all 91 depths. Cash rose at 83, fell at eight and worst drawdown increased at 16. All 20 intrahour schedules matched Screen. The latest complete approval starting December 2 at 07:00 UTC matched Screen on the three main schedules.
- Across [337 simulated accelerations](horizon/transitions.json), cash increased on 282 and fell on 55. Failures increased on 197, and worst drawdown rose on 66. Across [ten changing clocks](horizon/clocks.json) cash rose on six, and failures increased on nine. These schedules reuse the same 14 starts.
- The [chronological selector](validation.json) used 502 hours of history and at least a day of embargo. It selected the prior ruleNone policy in six folds and v22 in five. Shared sign flips covered 61 policies, ten execution stresses and four metrics. Family-adjusted cash p-values for Horizon versus v22 were 1 for immediate execution and at least 0.50 and 0.46875 for the full and half delayed depths respectively across block lengths one through four. Whole-panel flips gave 1 for both delays.
- The [paired bootstrap](horizon/comparison.json) used 10,000 within-panel draws per block length against Screen and Wait. At block length one, the 95% intervals for average change in spendable XOR per disjoint start versus Screen were [0, +0.120294] immediately, [−0.043368, −0.001004] at delayed full depth and [−0.050010, −0.007144] at delayed half depth. Both delayed intervals reached zero at block lengths two and three. The two panels have been reused across many studies. These results do not establish future performance.

The next question is whether a bid can survive a delayed purchase during a rapid price move. Any further study should evaluate purchase misses and expiry debits together, score the first opening separately from later replacements, and check whether results persist across distinct hours. A filter chosen to exclude the three observed failure hours would overfit this sample.

## Verification

Two independent runs using the same 616 pinned inputs reproduced 43 byte-identical outputs. The [attribution audit](attribution.json) reconciled 441 traces per variant, and the [decision checks](../../../tests/unit/scripts/bots/fixtures/smart-horizon-causality.ts) changed future books, hidden speed and undisclosed receipts. The forecast audit independently reproduced 2,714 delayed opening evaluations for Horizon and reconciled every original signed and idle label. All 64 new tests, 929 earlier Smart research tests and 79 app execution and receipt tests passed. ESLint and Prettier passed on the new code. The focused TypeScript check including the patched simulator reproduced all 370 pre-existing Substrate diagnostics byte for byte.

The [previous evidence](../smart-rebound/evidence.sha256) verified. The [evidence manifest](evidence.sha256) covers the protocol, results, report, scripts, patches, fixtures and tests. The two development panels and scenario inputs are unchanged.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-horizon
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in horizonEntry horizonExit horizon
do
  node --import tsx "$t/smart-horizon-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-horizon-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-horizon-comparison.ts" "$out"
for tool in attribution verdict impact outcomes forecast failure monitor legs
do
  node --import tsx "$t/smart-horizon-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{horizonEntry,horizonExit,horizon}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-horizon-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{rebound,joint,window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
