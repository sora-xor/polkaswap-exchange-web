# Smart entry sizing under delayed execution

SORA v2 · XOR/DAI · December 19, 2026 · Development replay

**Keep the new rule offline.** Sizing by historical exit reliability and liquidity reduced idle sessions, but none of the extra positions completed a round trip under sustained delay. Compared with [Screen](../smart-unwind/README.md), the combined rule reduced worst full-depth drawdown from 5.77% to 5.29% on the overlapping calendar. It also cut mean spendable XOR from +0.021369 to +0.013410 and increased paid failures from seven to ten. At half depth the cash loss grew.

The strongest test was the 14 non-overlapping starts. Sized and Screen had identical cash outcomes on all 14 at immediate execution and at both delayed depths. Ten were approved. With an hour of delay, each rule closed four positions and left six approvals idle. There is no evidence here that the new sizing policy generalizes.

## What the smaller amounts changed

The [paired outcomes](attribution.json) separate a change of amount at the same hour from authorizing a previously skipped order. These examples come from the two development panels. Amounts are XOR after pool charges and all network fees unless stated as principal. Dates are UTC.

- **June 30 at 23:00.** Reducing 1.025 to 1.0003125 XOR saved 0.0246875 XOR of outstanding principal at both depths. Neither position closed. This was less cash tied up in DAI, with no realized profit.
- **July 23 at 02:00.** Reducing 1.1625 to 1.0375 XOR avoided a failed sale at half liquidity and closed two hours earlier. Cash rose from +0.018435 to +0.064168. At full liquidity the smaller lot closed an hour later, and cash fell from +0.046216 to +0.014045. The policy has to choose the purchase amount before seeing the eventual sale liquidity.
- **Three previously idle approvals became active.** Two starts shared the June 3, 04:00 purchase quote and each lost a network fee on stale inclusion. The July 2, 21:00 purchase settled, paid for one failed sale and ended with DAI. These three starts together cost 1.401332 XOR at each depth. All came from the reduced-size exception to the entry screen.
- **The remaining timing change** moved a July 24 purchase from 19:00 to 05:00. Both attempts failed for the same cost.

The two same-hour reductions together improved spendable cash by 0.070421 XOR at half depth. Of that, 0.045733 came from a better completed trade and 0.024688 from the smaller unsold position. At full depth they cost a combined 0.007484 XOR. The apparent benefit of adjusting for thin liquidity comes from one completed position. It does not justify a rule fitted to this episode.

### Could resizing alone have rescued an idle session?

The [same-hour comparison](access.json) used the original and proposed purchases on identical signing and receipt books. At each delayed depth, five reduced bids were submitted over four quote hours. For both sizes two bids went stale, two had profitable sale quotes that reversed before inclusion, and only one had an attainable profitable whole sale.

Among 73 idle approvals, there were 511 eligible size comparisons over 61 quote hours in the audit. Twenty-seven starts had no comparable smaller quote. Of the remaining 46, 27 had only stale purchases, five could not cover costs, twelve saw profitable sale quotes reverse, and just two could have completed a profitable whole sale with perfect timing. In every case where the smaller amount could sell at a profit, the original amount could too. This held at both sale depths. The calculation deliberately skips bad sale attempts for free. It is an optimistic upper bound for the recorded alternatives, with no authority to sign a rejected order.

### Size and admission effects across daily starts

Each row compares Sized with Screen over a mutually exclusive group of starts. Quoted amounts refer to the initial order. The other differences include all follow-up attempts in the session. Quote hours count distinct hours on either side and can overlap across groups. A smaller loss counts as better. The sums across separate accounts cannot be interpreted as a cumulative wallet return.

| Execution       | Group          | Starts | Quote hours | Quoted XOR change | Cash XOR change | Closed rounds change | Failure change | Open change | Better | Worse |
| --------------- | -------------- | -----: | ----------: | ----------------: | --------------: | -------------------: | -------------: | ----------: | -----: | ----: |
| Immediate       | Smaller        |      1 |           1 |         −0.125000 |       −0.020463 |                    0 |              0 |           0 |      0 |     1 |
| Immediate       | Newly active   |      4 |           3 |         +4.181641 |       −0.097781 |                    4 |              0 |           0 |      3 |     1 |
| Immediate       | Different hour |      2 |           2 |         +0.025000 |       −0.091365 |                    0 |              0 |           0 |      0 |     2 |
| Immediate       | Same bid       |     73 |          19 |         +0.000000 |       +0.000000 |                    0 |              0 |           0 |      0 |     0 |
| 1 h             | Smaller        |      2 |           2 |         −0.149688 |       −0.007484 |                    0 |              0 |           0 |      1 |     1 |
| 1 h             | Newly active   |      3 |           2 |         +3.001719 |       −1.401332 |                    0 |              3 |           1 |      0 |     3 |
| 1 h             | Different hour |      1 |           2 |         +0.000000 |       +0.000000 |                    0 |              0 |           0 |      0 |     0 |
| 1 h             | Same bid       |     38 |           9 |         +0.000000 |       +0.000000 |                    0 |              0 |           0 |      0 |     0 |
| 1 h, half depth | Smaller        |      2 |           2 |         −0.149688 |       +0.070421 |                    0 |             -1 |           0 |      2 |     0 |
| 1 h, half depth | Newly active   |      3 |           2 |         +3.001719 |       −1.401332 |                    0 |              3 |           1 |      0 |     3 |
| 1 h, half depth | Different hour |      1 |           2 |         +0.000000 |       +0.000000 |                    0 |              0 |           0 |      0 |     0 |
| 1 h, half depth | Same bid       |     38 |           9 |         +0.000000 |       +0.000000 |                    0 |              0 |           0 |      0 |     0 |

## Results after fees

[DepthCap](depthCap/scorecard.json) uses liquidity pressure. [Reliable](reliable/scorecard.json) uses historical exit frequency. [Sized](sized/scorecard.json) combines both. Each starts from Screen and uses the same procedure to reprice one smaller amount. [Recheck](../smart-recheck/README.md) is the earlier timing rule without Screen's entry veto. Only Sized was eligible for promotion.

Each account starts with 10 XOR for 336 hours, with 2 XOR reserved for network fees. Cash is mean change in spendable XOR per scheduled start. Marked XOR adds a conservative value for remaining DAI. Both include refusals at zero. Fills count purchases and sales, while closed counts completed round trips including losing trades. Idle counts approved starts without a submission. Fee only counts starts that paid for failed orders and never filled. Failed counts paid failures and open counts starts ending with DAI. Drawdown is the largest decline within a session.

There were ten approvals on the primary calendar and 117 on the daily calendar. The 177 daily starts include the 14 disjoint starts. No new data entered the development panels after December 16 at 06:00 UTC.

### 14 disjoint starts

| Execution       | Rule     | Fills | Closed | Idle | Fee only | Failed | Open |  Cash XOR | Marked XOR | Worst drawdown |
| --------------- | -------- | ----: | -----: | ---: | -------: | -----: | ---: | --------: | ---------: | -------------: |
| Immediate       | Recheck  |    28 |     14 |    3 |        0 |      0 |    0 | +0.215537 |  +0.215537 |          4.21% |
| Immediate       | Screen   |    28 |     14 |    3 |        0 |      0 |    0 | +0.216117 |  +0.216117 |          4.21% |
| Immediate       | DepthCap |    28 |     14 |    3 |        0 |      0 |    0 | +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Reliable |    28 |     14 |    3 |        0 |      0 |    0 | +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Sized    |    28 |     14 |    3 |        0 |      0 |    0 | +0.216117 |  +0.216117 |          4.21% |
| 1 h             | Recheck  |     9 |      4 |    5 |        0 |      2 |    1 | −0.047625 |  +0.021033 |          5.93% |
| 1 h             | Screen   |     8 |      4 |    6 |        0 |      1 |    0 | +0.039878 |  +0.039878 |          3.45% |
| 1 h             | DepthCap |     8 |      4 |    6 |        0 |      1 |    0 | +0.039878 |  +0.039878 |          3.45% |
| 1 h             | Reliable |     8 |      4 |    5 |        1 |      2 |    0 | +0.032733 |  +0.032733 |          3.45% |
| 1 h             | Sized    |     8 |      4 |    6 |        0 |      1 |    0 | +0.039878 |  +0.039878 |          3.45% |
| 1 h, half depth | Recheck  |     9 |      4 |    5 |        0 |      5 |    1 | −0.042001 |  +0.025707 |          6.66% |
| 1 h, half depth | Screen   |     8 |      4 |    6 |        0 |      4 |    0 | +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | DepthCap |     8 |      4 |    6 |        0 |      4 |    0 | +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Reliable |     8 |      4 |    5 |        1 |      5 |    0 | +0.038358 |  +0.038358 |          6.66% |
| 1 h, half depth | Sized    |     8 |      4 |    6 |        0 |      4 |    0 | +0.045502 |  +0.045502 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule     | Fills | Closed | Idle | Fee only | Failed | Open |  Cash XOR | Marked XOR | Worst drawdown |
| --------------- | -------- | ----: | -----: | ---: | -------: | -----: | ---: | --------: | ---------: | -------------: |
| Immediate       | Recheck  |   334 |    167 |   35 |        0 |      0 |    0 | +0.178823 |  +0.178823 |          4.75% |
| Immediate       | Screen   |   322 |    161 |   41 |        0 |      0 |    0 | +0.180493 |  +0.180493 |          4.75% |
| Immediate       | DepthCap |   330 |    165 |   37 |        0 |      0 |    0 | +0.179323 |  +0.179323 |          4.75% |
| Immediate       | Reliable |   322 |    161 |   41 |        0 |      0 |    0 | +0.180400 |  +0.180400 |          4.75% |
| Immediate       | Sized    |   330 |    165 |   37 |        0 |      0 |    0 | +0.179309 |  +0.179309 |          4.75% |
| 1 h             | Recheck  |    98 |     42 |   59 |        2 |     21 |   14 | −0.069419 |  +0.001494 |          6.65% |
| 1 h             | Screen   |    77 |     38 |   76 |        2 |      7 |    1 | +0.021369 |  +0.026312 |          5.77% |
| 1 h             | DepthCap |    78 |     38 |   73 |        4 |     10 |    2 | +0.013303 |  +0.023055 |          5.29% |
| 1 h             | Reliable |    77 |     38 |   75 |        3 |      8 |    1 | +0.020841 |  +0.025656 |          5.77% |
| 1 h             | Sized    |    78 |     38 |   73 |        4 |     10 |    2 | +0.013410 |  +0.023062 |          5.29% |
| 1 h, half depth | Recheck  |    92 |     36 |   59 |        2 |     63 |   20 | −0.113787 |  −0.010395 |          6.66% |
| 1 h, half depth | Screen   |    72 |     33 |   76 |        2 |     50 |    6 | −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | DepthCap |    73 |     33 |   73 |        4 |     52 |    7 | −0.020868 |  +0.017836 |          6.66% |
| 1 h, half depth | Reliable |    72 |     33 |   75 |        3 |     51 |    6 | −0.013754 |  +0.020079 |          6.66% |
| 1 h, half depth | Sized    |    73 |     33 |   73 |        4 |     52 |    7 | −0.020762 |  +0.017845 |          6.66% |

On immediate execution, Sized completed four more rounds and left four fewer approvals idle than Screen. Three newly active starts gained cash, and one loss outweighed those gains. On delayed execution, the extra fill at each depth was a purchase left open. Exposure after paid sale failures increased from 335 to 374 account-hours at full depth and fell from 3,063 to 2,988 hours at half depth. The [forecast reconstruction](forecast.json) checks the amounts, delay estimates, liquidity pressures and recovery evidence for every recorded size proposal on the three main clocks.

The [v22 app control](sized/comparison.json) had 456 immediate fills and +0.254726 mean cash XOR. With an hour of delay at full depth it had 82 fills, 130 failures, 18 open positions, 6.83% worst drawdown and −0.153507 mean cash XOR. At half depth it had 79 fills, 131 failures, 21 open positions, 15.14% worst drawdown and −0.182676 mean cash XOR. Screen already delivered most of the benefit under delay. These are hypothetical results.

## Changes in execution speed and liquidity

The [alternating replay](switch.json) changes execution speed between successive grants in each calendar phase. Each policy maintains its own history. These are the 177 daily starts.

| First grant | Rule   | Fills | Idle | Failures | Open | Mean cash XOR | Worst drawdown |
| ----------- | ------ | ----: | ---: | -------: | ---: | ------------: | -------------: |
| Fast        | Screen |   176 |   60 |       17 |    0 |     +0.064498 |          4.21% |
| Fast        | Sized  |   186 |   56 |       17 |    0 |     +0.064017 |          4.21% |
| Slow        | Screen |   111 |   70 |       10 |    1 |     +0.041193 |          5.77% |
| Slow        | Sized  |   112 |   67 |       13 |    2 |     +0.033234 |          5.29% |

When speed switched every UTC day within grants, Sized made 154 fills against 148 for Screen. Idle approvals fell from 74 to 71. Both paid for five failures and reached 8.49% worst drawdown. Mean cash rose from +0.062967 to +0.063386. The direction reversed when delayed receipts had a 25 basis point haircut, with +0.015023 for Sized against +0.029930 for Screen. Under the forced first sale failure, Sized lost 0.053770 XOR per start against 0.038184 for Screen.

All 91 [sale-depth checks](sized/summary.json) on the disjoint calendar matched Screen. Worst drawdown reached 12.80% between 10% and 20% depth. On the last complete start from December 2 at 07:00 to December 16 at 06:00 UTC, both policies earned +0.763862 XOR with immediate execution, +0.466554 with an hour of delay and +0.442161 with the delay at half depth. Their results matched across the 20 intrahour schedules.

## Evidence and decision

The [verdict](verdict.json) retains the published results and separately applies the predeclared correction for comparisons against zero failed first purchases. A benchmark with zero requires zero. Every positive count still requires a strict reduction. The combined policy failed against Wait, Recheck and Screen, including all eight checks for more completed delayed rounds against Screen and Recheck. It also lost more immediate round trips than Screen and increased exposure after failed sales at full depth.

The [11 chronological folds](validation.json) use 502 hours of history and at least a day of separation. The selector chose the earlier ruleNone policy six times and v22 five times. Shared sign flips covered 40 policies, ten scenarios and four metrics. The single-start family-adjusted cash comparisons against v22 gave p-values of 0.706 at full depth and 0.570 at half depth under delay. Earlier experiments informed the design and the development history has been reused.

The [paired bootstrap](sized/comparison.json) used 10,000 within-panel draws for blocks of one to four starts. Against Screen, all disjoint cash differences were zero, so resampling cannot estimate the benefit of the changes seen only in the overlapping sample. Against Wait, Sized gained on two disjoint starts and tied on twelve at each delayed depth. The central 95% range with two-start blocks included zero, extending to +2.697 percentage points of cash return at each depth. Removing any single first-quote hour and all exposed daily pairs left the delayed cash difference against Screen negative at both depths. The rule was frozen before scoring. There was no search for a better threshold after seeing the outcomes.

## Verification

The two complete runs reproduced the recorded evidence byte for byte. Each policy matched 3,064 unchanged Smart v22 control rows and recorded 441 receipt traces. The ledger reconciled purchases, sales, outstanding DAI and paid fees. The position sizes were recomputed from prior books and visible purchase history. The causality tests truncated future price history and changed undisclosed settlement outcomes. The study includes [receipt clock](sized/clocks.json), [transition](sized/transitions.json) and [lifecycle](sized/lifecycle.json) stresses. The primary comparisons use the ledger's own drawdowns and conservative marks.

All 48 new tests and 79 app execution and receipt tests passed. Of 501 prior research tests, 500 passed on the first run. One existing regime test took 134 seconds during concurrent replays and exceeded its 120-second timeout. Its two-test file passed separately in 55 seconds with the same timeout. Scoped ESLint and Prettier passed. The focused TypeScript check including the patched engine matched all 370 pre-existing Substrate diagnostics byte for byte. No production strategy, wallet or live order was changed.

## How an entry was sized

The [protocol](protocol.md) and [19 new digests](protocol.sha256) were fixed before replay. The starting rule was [Screen](../smart-unwind/README.md), which tests sale opportunities before purchasing DAI. All three variants keep its ordinary sale behavior, including required impact protection. None adds voluntary partial sales. They change only supported first offers or their unsigned watches when execution is slow or unknown. If recent finalized receipts establish fast execution or the prior policy protected an exceptional size to preserve its fee margin, the original offer stays in force.

The [model](../../../scripts/bots/smart-sizing-model.ts) separates two risks. For liquidity, it applies each historical pair of successive reserve moves to the current pool. It prices the delayed purchase before the slippage haircut to allow for a larger DAI receipt. At half the lower reserve on receipt and one hour later, the maximum 5% whole-sale impact allows a lot of one nineteenth of that reserve. The highest fraction of this allowance used, capped at 100%, determines the liquidity reduction. The historical moves are stresses. The actual future pool and settlement delay are unknown.

For exit reliability, the model starts with the minimum DAI guaranteed on a successful buy. At each of two sale depths, it asks how often an earlier window with the same time remaining could reach a profitable sale receipt after the purchase, one-hour execution delays and fees. Failed attempts consume fees, and open positions retain their full debit. The smaller of the two recovery fractions determines the reliability allowance. Historical windows overlap, price levels can drift, and this estimate says nothing about whether the purchase will settle.

DepthCap retains the unused liquidity fraction of optional principal. Reliable retains the recovery fraction. Sized multiplies those fractions. The reduction scales with the estimated delay as a fraction of one hour. Unknown speed uses one hour. Each rule rounds down to one approved grid point without increasing the original amount or going below the smallest eligible lot.

A successful round requires two network fees of 0.100020612589707326 XOR each. Five times this total puts the economic floor at 1.000206125897073260 XOR. At the 87.2% capital protection boundary the initial principal has at most 1.179979387410292674 XOR of room after the first network fee. Thus the two fees alone cost about 17% to 20% of principal before pool charges of about 0.6% on each swap and a 50 basis point signed haircut. A smaller bid can reduce price impact yet need a larger market move to recover its cost.

The [decision rule](../../../scripts/bots/smart-sizing-rule.ts) tests one smaller amount through the same price, impact, fee and timing checks. For a previously accepted bid, the new size needs independent admission and no deterioration in historical recoveries, failed fees, recent support or cash after removing the best profitable sale spell. These checks cover both depths, with and without an early failed sale. A previously declined bid can be reopened at reduced size only after fresh one-hour confirmation, recent recovery and at least two profitable sale spells at each depth, plus half-depth sale support a day apart. A smaller watch can therefore change future timing as well as the eventual amount. No holding, retry or repeat-purchase rule learns the stress setting.

## Reproduction

Use Bash from the project root, Node 26.15, the pinned Yarn 4.18.1 and installed dependencies. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) creates a private replay root. Like the preceding study, it uses the archived practice engine that matches the original manifest. Two rendering modules added independently in the shared checkout were outside that manifest. Only the private copy excludes later additions. Every original input still has to match. The holdout and its metadata were left untouched.

```bash
set -e
a=docs/reports/smart-sizing
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in depthCap reliable sized
do
  node --import tsx "$t/smart-sizing-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-sizing-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-sizing-comparison.ts" "$out"
for tool in attribution verdict access forecast
do
  node --import tsx "$t/smart-sizing-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{depthCap,reliable,sized}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-sizing-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{unwind,recheck,bid,regime,expiry,retry,wait,confirm,margin,latency,tempo,arrival}-*.spec.ts
cd -
```
