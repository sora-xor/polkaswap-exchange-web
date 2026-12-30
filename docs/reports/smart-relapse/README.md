# Smart repeat sale failures in thin liquidity

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

**Keep [Screen](../smart-unwind/README.md) as the reference.** The retry model, Relapse, helped when one-hour execution delays coincided with half sale depth. At full depth it gave up a successful sale and left one additional disjoint approval holding DAI at expiry. It failed the [promotion criteria](verdict.json). Smart's application code and live trading behavior remain unchanged.

Across the 14 disjoint scheduled starts, one changed approval accounted for the benefit at half depth and a different one accounted for the harm at full depth. The overlapping calendar repeats the same market moves many times. Most of the extra activity came from the previously tested Next entry policy. The retry rule alone did not create new entries.

## What Smart knew at a retry

The [protocol](protocol.md) and [input manifest](protocol.sha256) fixed all three policies before scoring. The two development panels end by December 16, 2026 at 06:00 UTC. [Next](../smart-next/README.md) supplied an existing, more active entry policy. Prior development results informed that choice. All comparisons below use the same launch review, account limits, order sizes and settlement code within each entry policy.

The [ledger](../../../scripts/bots/smart-relapse-ledger.patch) records the failed sale's signed minimum, signing time and receipt time. It keeps earlier fees in the cost basis exactly once. Eligibility starts only after a paid sale failure on this lot. A failed buy cannot trigger a wait. The original impact and profit checks must pass. The entire lot must be offered, with two fees available and more than six hours remaining. Protected exits and partial orders proceed as before.

1. **Find comparable failures.** The [model](../../../scripts/bots/smart-relapse-model.ts) transports the trailing 502 hourly reserve changes to the visible pool. It reprices the same DAI lot with the pool fee and 50 bp haircut. It looks for a legal quote that would have failed an hour later, then a legal retry at the same signing gap rounded up to hours with a two-hour minimum. The recovery must have the same direction as the current recovery from the last signed minimum.
2. **Avoid repeated observations.** Rank by similarity in recovery and the last hourly move. Keep at most one example per 24 hours, with no overlap between selected pairs. Each example must end before this lot's first failed sale signature. The historical retry's next book is used to label it only after selection.
3. **Estimate the next miss.** Start with one vote from [Calibrate](../smart-calibrate/README.md) at an hour's delay. Add a vote per selected pair. Paid sale failures on this lot contribute up to one adverse vote per day, discounted by age and measured delay. Mix these odds with prompt execution using the delay estimated from settled receipts. No action changes without at least one historical pair and positive weight from observed misses.
4. **Price the wait.** The [cost rule](../../../scripts/bots/smart-relapse-rule.ts) compares the expected lost network fee with the sum of guaranteed surplus forgone on a successful sale and an allowance for losing access to the market. The latter charges cost basis on historical next books where another whole-lot signature would breach 5% impact or have zero output. A wait costs no fee. The next quote is reassessed normally. Only one wait is available per lot.

[Retry on Screen](relapseScreen/grants.csv) applies the cost rule to Screen. [Odds only](relapseRisk/grants.csv) uses Next entries and waits only above 50% predicted failure risk. [Relapse](relapse/grants.csv) uses Next entries and the cost rule. Only Relapse was eligible for promotion. The cost rule can skip a likely fill when its profit margin is small. A missed opportunity to sell can strand the entire principal even if the next pool still has sufficient depth.

## Account results

Each approval starts with 10 XOR for 336 hours, a 2 XOR network fee budget and 87.2% capital protection. Each paid attempt costs 0.100020612589707326 XOR. All three main schedules apply a 50 bp haircut. Half depth applies to sales.

Ten of the 14 disjoint starts were approved. The 177 overlapping daily starts include those disjoint starts and had 117 approvals. Mean cash is the change in spendable XOR after pool and network fees per scheduled start, including refusals at zero. Mean marked change also values remaining DAI at conservative liquidation prices. A fill is one buy or sale. A round closes when the lot has been sold. The five rules are Screen, Next, Retry on Screen, Odds only and Relapse. An idle approval submitted nothing. A fee-only approval paid for an attempt without a fill.

### 14 disjoint starts

| Execution       | Rule                     | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------------------------ | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | All five                 |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | Screen, Next, Odds only  |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Retry on Screen, Relapse |     7 |      3 |    6 |        0 |           0 |            1 |    1 |     −0.058574 |  +0.014064 |          4.63% |
| 1 h, half depth | Screen, Next, Odds only  |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Retry on Screen, Relapse |     8 |      4 |    6 |        0 |           0 |            3 |    0 |     +0.047168 |  +0.047168 |          5.82% |

### 177 overlapping daily starts

| Execution       | Rule            | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | --------------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen          |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Next, Odds only |   366 |    183 |   35 |        0 |           0 |            0 |    0 |     +0.204109 |  +0.204109 |          4.75% |
| Immediate       | Retry on Screen |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Relapse         |   366 |    183 |   35 |        0 |           0 |            0 |    0 |     +0.204109 |  +0.204109 |          4.75% |
| 1 h, full depth | Screen          |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Next, Odds only |    83 |     41 |   73 |        2 |           2 |            5 |    1 |     +0.023720 |  +0.028663 |          5.77% |
| 1 h, full depth | Retry on Screen |    76 |     37 |   76 |        2 |           2 |            5 |    2 |     +0.011970 |  +0.022659 |          5.77% |
| 1 h, full depth | Relapse         |    82 |     40 |   73 |        2 |           2 |            5 |    2 |     +0.014321 |  +0.025010 |          5.77% |
| 1 h, half depth | Screen          |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Next, Odds only |    79 |     37 |   73 |        2 |           2 |           40 |    5 |     −0.004840 |  +0.021910 |          6.66% |
| 1 h, half depth | Retry on Screen |    74 |     35 |   76 |        2 |           2 |           36 |    4 |     +0.007740 |  +0.028098 |          6.21% |
| 1 h, half depth | Relapse         |    81 |     39 |   73 |        2 |           2 |           28 |    3 |     +0.016143 |  +0.029292 |          6.21% |

The odds-only policy reproduced Next across all 3,064 paired outcomes. Relative to Screen, the Next entry policy accounted for all three fewer idle approvals under both delayed schedules. At half depth Next added seven fills and the cost rule added another two by closing more lots. At full depth the retry rule reduced fills by one relative to Next. Immediate inclusion gave identical results within each entry policy and higher average drawdown with Next, from 130.0 to 141.3 bp. The [order summary](attribution.json) reconciles attempts, fills, failures, fees and open inventory.

## Why the half-depth result changed

The [five-depth replay](depth.json) keeps Next entries and the one-hour execution delay constant. The table covers all 177 scheduled starts. Drawdown is the worst peak-to-trough decline. The last two columns count skipped retries that would have failed or filled respectively, independently repriced at inclusion. Quotes in the diagnostics can differ after a wait.

| Sale depth | Failures Next → Relapse | Open lots Next → Relapse | Next mean cash XOR | Relapse mean cash XOR | Drawdown Next → Relapse | Skipped misses | Skipped fills |
| ---------- | ----------------------: | -----------------------: | -----------------: | --------------------: | ----------------------: | -------------: | ------------: |
| 25%        |                 51 → 51 |                  25 → 25 |          −0.103852 |             −0.103852 |         14.76% → 14.76% |              0 |             0 |
| 33%        |                 41 → 41 |                    8 → 8 |          −0.029774 |             −0.029774 |         14.76% → 14.76% |              0 |             0 |
| 50%        |                 42 → 30 |                    5 → 3 |          −0.004840 |             +0.016143 |           6.66% → 6.21% |             11 |             1 |
| 75%        |                   7 → 7 |                    5 → 5 |          −0.009710 |             −0.009710 |           6.15% → 6.15% |              0 |             1 |
| 100%       |                   7 → 7 |                    1 → 2 |          +0.023720 |             +0.014321 |           5.77% → 5.77% |              0 |             4 |

On the overlapping calendar, [paired account differences](retries.json) identify the largest effects. All times are UTC. The totals below sum hypothetical approvals, which cannot be compounded as a single wallet.

- **July 23, 20:00 at half depth.** Eleven approvals avoided the same failed retry. Including later attempts, these approvals had 13 fewer failures, two more completed sales and +3.825015 XOR in cash compared with Next. The gain in marked value was smaller at +1.417696 XOR because Next still held two lots. The one disjoint approval that changed reduced its loss by 0.023316 XOR. The lot still lost 0.179917 XOR.
- **July 31, 15:00 at half depth.** One skipped order would have filled. Waiting cost 0.111105 XOR and added one failure. Removing the July 23 hour therefore reverses the entire half-depth advantage.
- **September 14, 13:00 at full depth.** Three approvals skipped a successful retry with a forecast fill probability of 83.81%. Waiting cost 1.663538 XOR in cash and 0.646607 XOR in marked value. The September 6 approval alone lost 1.378317 XOR of spendable cash relative to Next. Its position remained open for the final 132 hours. The other full-depth wait and the 75% depth wait changed no final cash.

Across the twelve waits at half depth, all lots eventually sold. Ten were profitable. On the full calendar, the number of failed sales fell from 40 with Next to 28 with Relapse. That saved 1.200247 XOR in failed sale fees. Closed lots earned 6.842280 XOR, outstanding positions accounted for 3.784926 XOR of debits and the two failed buys cost 0.200041 XOR, leaving +2.857312 XOR in spendable cash across the overlapping approvals. At full depth, all four waits gave up successful sale opportunities. Two later closed profitably, one sold at a loss and one expired unsold.

### The thinnest pools

The [depth audit](../../../scripts/bots/smart-relapse-depth.ts) counts failed retries even when they never reach the ordinary whole-lot decision. A successful partial sale resets the paid failure sequence. At both 25% and 33% depth there were 35 retries and none qualified. Nine came in the last six hours, ten others settled as partial sales and sixteen were outside the rule for other reasons. The last category combines protected, size, fee and profitability exclusions. A failed order has no partial fill receipt to classify it further.

| Depth | Failed buys | Failed first sales | Failed retries | Distinct retry failure hours | Failures on eligible retries |
| ----- | ----------: | -----------------: | -------------: | ---------------------------: | ---------------------------: |
| 25%   |           2 |                 31 |             18 |                            4 |                            0 |
| 33%   |           2 |                 29 |             10 |                            3 |                            0 |
| 50%   |           2 |                 20 |              8 |                            2 |                            8 |
| 75%   |           2 |                  5 |              0 |                            0 |                            0 |
| 100%  |           2 |                  5 |              0 |                            0 |                            0 |

The 87.2% capital protection setting did not guarantee a 12.8% drawdown ceiling. At 25% and 33% depth both policies experienced 14.76% worst drawdown. Late failures and illiquid positions are still carried through expiry. The thinner books make exit capacity at entry and the chance of another profitable whole-lot quote after a wait important unresolved risks.

## How well did the model predict another failure?

The [fixed-order audit](reference.json) scores the original Next and Screen retries without carrying out any waits. This keeps the forecast comparison on identical orders even when waiting would have changed subsequent opportunities. The [candidate audit](exits.json) follows each policy's actual orders. Only post-decision diagnostics inspect the next book to price an unsigned quote.

The table uses Next's original eligible retries. Each distinct quote hour gets one vote, averaging within each hour first. Brier is mean squared probability error, so smaller is better. Multiple approvals in one hour can share the same underlying price move.

| Sale depth | Retries | Hours | Actual repeat failure rate | Calibrate prediction | Relapse prediction | Calibrate Brier | Relapse Brier |
| ---------- | ------: | ----: | -------------------------: | -------------------: | -----------------: | --------------: | ------------: |
| Full       |       4 |     2 |                         0% |                26.1% |              18.0% |          0.0714 |        0.0326 |
| Half       |      31 |     4 |                        50% |                28.8% |              26.1% |          0.3126 |        0.2580 |

Screen had four eligible full-depth retries and 36 half-depth retries with the same hour-weighted scores. At half depth the model improved on three hours and worsened on one. It still underestimated the overall failure rate. Removing the strongest hour, July 23 at 20:00 UTC, makes its Brier score worse than Calibrate's by 0.0141. Four independent market moves would already be very little evidence, and these hours need not be independent.

| Next half-depth retry, UTC | Orders | Earlier misses | Comparable pairs | Repeat risk | What actually happened |
| -------------------------- | -----: | -------------: | ---------------: | ----------: | ---------------------- |
| June 5, 05:00              |      7 |              1 |                5 |      24.49% | All failed             |
| June 8, 12:00              |      7 |              2 |                3 |      15.29% | All filled             |
| July 23, 20:00             |     11 |              1 |                8 |      39.28% | All failed             |
| July 31, 15:00             |      5 |              2 |                1 |      22.40% | All filled             |
| July 31, 15:00             |      1 |              1 |                2 |      41.08% | Filled                 |

The July 31 orders share a single market move but have different failure histories. Counting each order equally instead of each hour, 18 of 31 retries failed and Brier dropped from 0.3607 to 0.2784.

The July 23 forecast increased failure risk from 20.68% to 39.28%. The expected missed fee outweighed the small guaranteed surplus, so the cost rule could wait even though a fill was more likely. On June 5 it assigned less risk than Calibrate to another miss and chose to sign. On the changed Relapse paths, 36 eligible half-depth retry quotes covered six hours. The hourly Brier score moved from 0.3514 to 0.3197. These quotes include new opportunities that arose only because a prior sale was deferred.

The estimates are approximations. Earlier hypothetical signatures do not reproduce the entire trading history of a real lot. A reserve pair can also appear in the prior and the additional evidence.

## Robustness and limitations

The [switch test](switch.json) alternates immediate and one-hour receipts across grants with separate observable histories. Starting fast raised daily fills from 176 to 210 relative to Screen, reduced idle approvals from 60 to 56 and raised mean cash from +0.064498 to +0.082224 XOR. Failures rose from 17 to 18 and worst drawdown from 4.21% to 4.63%. Starting slow raised fills from 111 to 116 and reduced idle approvals from 70 to 67, but mean cash fell from +0.041193 to +0.035818 XOR and failures rose from ten to eleven.

The [337 changes from slow to fast execution](relapse/transitions.json) provide a further check on missed opportunities. In the 161 schedules with acceleration at hour 176 or later, Relapse had lower mean cash, one fewer fill and worse maximum drawdown than Screen. A switch at hour 204 coincided with a skipped sale that could have settled immediately. All schedules reuse the same calendar, so the results are dependent. Across [ten clock scenarios](relapse/clocks.json), mean cash improved twice, fell three times and stayed unchanged in five. The [91-depth sweep, 20 intrahour schedules](relapse/summary.json) and latest complete start matched Screen on aggregate outcomes. The separate five-depth diagnostic above imposes an hour of delay on every order.

Across ten stresses 102 of 3,064 [paired outcomes](relapse/grants.csv) changed from Screen. Seventeen changed from Next. The [chronological selector](validation.json) chose ruleNone six times and v22 five times over eleven folds with a day of embargo. For each block length from one to four there were 10,000 paired within-panel draws. All disjoint [95% intervals](relapse/comparison.json) for the difference in mean cash return versus Screen included zero. The adjusted cash p-values against v22 were 1 for immediate and delayed full-depth execution and at least 0.4375 for delayed half depth. With whole-panel sign flips all three were 1. The shared comparisons cover 85 policies, ten scenarios and four metrics. They cannot correct for undocumented choices or repeated study of the same markets.

A useful future test would estimate the chance of another profitable and executable sale before expiry if the current retry is skipped. The September loss shows why the current surplus alone can understate that opportunity cost. Restricting the rule to the single depth that worked or tuning a cutoff to the July episode would give an unreliable estimate of future performance.

### Separating buy and sale delays

The [four-clock audit](legs.json) holds the first signed bid and prior observations fixed. Each cell sums the spendable XOR change from first lots in the overlapping approvals. The two policies share the same 44 initial bids. Changing the timing independently is a diagnostic, since a fresh strategy replay could choose different entries.

| Sale depth | Policy  | Neither delayed | Sale only |  Buy only | Both delayed |
| ---------- | ------- | --------------: | --------: | --------: | -----------: |
| Full       | Next    |       +5.762104 | +1.922103 | +5.324245 |    +4.198430 |
| Full       | Relapse |       +5.762104 | +5.742320 | +5.324245 |    +2.534892 |
| Half       | Next    |       +2.525494 | +0.676629 | +2.712511 |    −0.856598 |
| Half       | Relapse |       +2.525494 | +0.594490 | +2.712511 |    +2.857312 |

The effect of changing retry behavior reverses at each depth when the purchase delay changes. None of these comparisons justifies selecting a depth-specific policy on this history.

## Verification

Two independent runs reproduced all 42 outputs byte for byte. All three variants verified the same 780 inputs. The [evidence manifest](evidence.sha256) covers the report, code, patches, tests and outputs. All 56 new tests, 1,434 earlier strategy tests and 79 application tests passed. ESLint and Prettier passed. Focused TypeScript checking reproduced the existing 370 vendored Substrate errors with byte-identical diagnostics.

All replays and scoring used the two pinned development panels. No holdout information was used, reported or scored. During source inspection one search unexpectedly defaulted to the checkout and stopped after 33 unrelated source matches. Its output contained no holdout data or metadata. Its complete file access list is unknown.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-calibrate-snapshot.ts) restores the archived practice engine, five additional pinned bot files and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-relapse
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in relapseScreen relapseRisk relapse
do
  node --import tsx "$t/smart-relapse-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-relapse-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-relapse-comparison.ts" "$out"
for tool in attribution verdict exits legs retries
do
  node --import tsx "$t/smart-relapse-$tool.ts" "$out" > "$out/$tool.json"
done
node --import tsx "$t/smart-relapse-depth.ts" > "$out/depth.json"
node --import tsx "$t/smart-relapse-exits.ts" "$out" --reference > "$out/reference.json"
for file in "$out"/*.json "$out"/{relapseScreen,relapseRisk,relapse}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-relapse-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{calibrate,split,next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
