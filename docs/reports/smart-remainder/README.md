# Smart partial exits under delay and thin liquidity

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

**Keep [Screen](../smart-unwind/README.md) as the reference.** Selling more DAI on the first partial exit improved early cash but left one more position unsold and caused one more failed sale at both 25% and 33% depth. Both setbacks came from the same market move. The combined rule matched [Replacement](../smart-replacement/README.md) in the 3,064 standard paired outcomes. It failed the [promotion tests](verdict.json) against Screen, Wait and Recheck. No live policy changed. The holdout was untouched.

The clearest reversal came when the larger first sale filled. At 25% depth, the three affected positions gained a combined 0.213079 XOR of cash in the first day versus the original split, then ended 0.418071 XOR behind at expiry. At 33%, two positions went from 0.582509 ahead to 0.431107 behind. These scenarios share a position and must be read separately.

## Why the smaller balance missed its exit

On June 8 at 13:00 UTC, Smart held 6.276219 DAI with 36 hours left. The [paired order histories](forks.json) reproduce the same purchase and signed orders up to the sizing choice. Both initial amounts filled. At hour 30, the original balance could cover its allocated stressed floor and a fixed fee. Selling more up front left less DAI to pay that same fee. The following amounts are XOR except for the DAI balance.

| Depth | Split             | DAI after first fill | Hour 30 credit | Required floor with fee | Later result      | Net cash at expiry |
| ----- | ----------------- | -------------------: | -------------: | ----------------------: | ----------------- | -----------------: |
| 25%   | Original          |             2.510488 |       0.495039 |                0.494005 | Filled at hour 31 |          +0.063700 |
| 25%   | Larger first sale |             1.570945 |       0.306883 |                0.346558 | Missed at hour 32 |          −0.351173 |
| 33%   | Original          |             2.824299 |       0.571923 |                0.543254 | Filled at hour 31 |          +0.098674 |
| 33%   | Larger first sale |             1.488164 |       0.298293 |                0.333566 | Missed at hour 32 |          −0.317985 |

The smaller balances both qualified at hour 31. At 25% depth, the signed credit of 0.390782 fell to 0.309645 at inclusion. At 33%, it fell from 0.381110 to 0.301013. Both failures cost 0.100021 XOR and left DAI at expiry. The model's final projected receipt was at hour 25. This later sequence was outside its horizon. The two runs describe the same June event.

## Account results

The [ledger](../../../scripts/bots/smart-remainder-ledger.ts) starts with 10 XOR for 336 hours, a 2 XOR fee budget, 87.2% protection, 0.100020612589707326 XOR per paid attempt, applicable pool fees and a 50 bp quote haircut. A fill is a settled buy or sale. Idle counts approved sessions without a signature. Open counts positions still held at expiry. Fees are totals. Cash is mean change in spendable XOR after fees per scheduled start, including refusals at zero. Marked change also includes the conservative value allowed for residual DAI. Neither measure assumes a pending receipt settles.

### Disjoint starts

Ten of 14 starts were approved. Screen, Replacement and the three new arms matched across these scenarios. There were 14, four and four completed cycles respectively. One half-depth cycle lost XOR.

| Execution | Rule | Fills | Idle | Failures | Open | Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| --------- | ---- | ----: | ---: | -------: | ---: | -------: | --------: | ---------: | -------------: |
| Immediate | All  |    28 |    3 |        0 |    0 | 3.036069 | +0.216117 |  +0.216117 |          4.21% |
| 1 h, full | All  |     8 |    6 |        1 |    0 | 0.965459 | +0.039878 |  +0.039878 |          3.45% |
| 1 h, half | All  |     8 |    6 |        4 |    0 | 1.267819 | +0.045502 |  +0.045502 |          6.66% |

### Overlapping daily starts

The 177 starts include the 14 disjoint starts. There were 117 approvals. Several approvals replay the same price move. Totals across overlapping sessions cannot be compounded or treated as one account's return.

| Execution | Rule      | Fills | Idle | Failures | Open |  Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| --------- | --------- | ----: | ---: | -------: | ---: | --------: | --------: | ---------: | -------------: |
| Immediate | Screen    |   322 |   41 |        0 |    0 | 34.881180 | +0.180493 |  +0.180493 |          4.75% |
| Immediate | Remainder |   366 |   35 |        0 |    0 | 39.652751 | +0.204109 |  +0.204109 |          4.75% |
| 1 h, full | Screen    |    77 |   76 |        7 |    1 |  9.021362 | +0.021369 |  +0.026312 |          5.77% |
| 1 h, full | Remainder |    83 |   73 |        7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |
| 1 h, half | Screen    |    72 |   76 |       50 |    6 | 12.808038 | −0.013242 |  +0.020716 |          6.66% |
| 1 h, half | Remainder |    79 |   73 |       42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |

The higher activity here came from the existing [Next entry policy](../smart-next/README.md). The combined rule matched Replacement and Next on every grant field except the policy label. With Screen entries it matched Screen. The [account reconciliation](attribution.json) shows 37 completed half-depth cycles versus Screen's 33, with four losing cycles under each. The combined rule still lost 0.856598 spendable XOR in aggregate at half depth. A positive marked result includes DAI still held.

## One-hour delay across five sale depths

These [additional replays](depth.json) combine one-hour delay with thinner sale books. The standard ten scenarios cover one-hour execution at full and half depth. The table uses all 177 starts. Every row below had 73 idle approvals. Replacement uses the original split with Next entries. Size only takes every feasible increase. Remainder applies the forecast checks. These three policies matched at 50%, 75% and 100% where there were no successful partial exits.

| Depth | Rule        | Fills | Failures | Open |  Fees XOR |  Cash XOR | Marked XOR | Worst drawdown |
| ----- | ----------- | ----: | -------: | ---: | --------: | --------: | ---------: | -------------: |
| 25%   | Replacement |    95 |       51 |   25 | 15.169165 | −0.103852 |  −0.088688 |         14.76% |
| 25%   | Size only   |    85 |       52 |   35 | 14.267916 | −0.099757 |  −0.084593 |         14.76% |
| 25%   | Remainder   |    94 |       52 |   26 | 15.172160 | −0.101063 |  −0.085899 |         14.76% |
| 33%   | Replacement |    97 |       41 |    8 | 14.443690 | −0.029774 |  −0.013972 |         14.76% |
| 33%   | Size only   |    88 |       34 |   17 | 12.828528 | −0.034546 |  −0.018744 |         14.76% |
| 33%   | Remainder   |    96 |       42 |    9 | 14.441075 | −0.032210 |  −0.016408 |         14.76% |
| 50%   | Remainder   |    79 |       42 |    5 | 12.759798 | −0.004840 |  +0.021910 |          6.66% |
| 75%   | Remainder   |    79 |        7 |    5 |  9.232610 | −0.009710 |  +0.015326 |          6.15% |
| 100%  | Remainder   |    83 |        7 |    1 |  9.671016 | +0.023720 |  +0.028663 |          5.77% |

At 25% depth, Remainder raised mean cash by 0.002789 XOR per start but lost a fill, added a failure and left an extra position open. At 33%, cash fell by 0.002436 XOR and the same three counts worsened. Worst drawdown stayed at 14.76% at both depths. The [variant with Screen entries](depth.json) had 76 idle approvals. Its 25% and 33% replays had 60 and 49 failures, respectively.

On the **14 disjoint starts** the 25% cash difference of +0.005843 XOR per start came from one start, with 13 ties. Mean cash was still −0.076118 XOR. At 33% all 14 tied at an average +0.021274 XOR. Remainder matched Replacement on fills, idle approvals, failures, open positions and worst drawdown at both depths. Worst drawdown was 13.76% in each case.

### What remained after a successful partial sale

A partial start below means a purchase with at least one successful partial sale. Misses include **every** failed sale after that first partial fill, including the first attempt to clear the balance and the last six hours. [Replacement's breakdown](../smart-replacement/coverage.json) counted only qualifying retries in its remainder category. Hours are the mean from first partial receipt until closure or expiry. Closed net is combined cash after principal and fees on fully closed staged positions. Read it alongside the unsold count.

| Depth | Rule        | Partial starts | Closed | Profitable | Unsold | Misses | Miss fees XOR | Hours | Closed net XOR |
| ----- | ----------- | -------------: | -----: | ---------: | -----: | -----: | ------------: | ----: | -------------: |
| 25%   | Replacement |             36 |     17 |         11 |     19 |     27 |      2.700557 |  74.9 |      +1.054884 |
| 25%   | Size only   |             36 |      7 |          2 |     29 |     28 |      2.800577 | 130.1 |      −0.739572 |
| 25%   | Remainder   |             36 |     16 |         10 |     20 |     28 |      2.800577 |  75.1 |      +0.987986 |
| 33%   | Replacement |             21 |     18 |         14 |      3 |     17 |      1.700350 |   8.7 |      −0.073360 |
| 33%   | Size only   |             21 |      9 |          5 |     12 |     10 |      1.000206 |  61.1 |      −0.428230 |
| 33%   | Remainder   |             21 |     17 |         13 |      4 |     18 |      1.800371 |   9.0 |      −0.186482 |

At 33% depth, sizing unconditionally cut remainder failures from 17 to ten while leaving 12 partial positions open instead of three. At 25%, that rule closed only seven of 36 and lost 0.739572 XOR on the closed lots. The forecast checks retained eight profitable closures sharing the December 2 decision hour at 25% depth. That single episode accounts for all eight extra profitable closures versus size only.

## Forecast quality and concentration

The [paired diagnostic](forks.json) follows the first eligible decision per approval on the original Replacement history. It holds the earlier orders and receipts fixed. At 25% depth, 39 decisions shared ten distinct signing hours. Four decisions came from disjoint starts. At 33%, 23 decisions shared six signing hours, with two decisions on disjoint starts. Every decision had a structurally legal increase. The forecast accepted 16 of 39 and two of 23. Only three and two of those accepted first signatures filled, respectively.

Each row grades the combined rule. The first-day label stops at a missed first signature, just as the forecast does. The expiry label includes later attempts and fresh sizing decisions. Fill refers to the first signature. Close requires selling all DAI by the forecast limit. All such first-day closures here were profitable. Cash differences are per eligible decision against Replacement, weighting either decisions or distinct decision hours equally. Probabilities are truncated to basis points.

| Depth | Weight | Forecast fill | Actual fill | Forecast close | Actual close | Day cash Δ XOR | Expiry cash Δ XOR |
| ----- | ------ | ------------: | ----------: | -------------: | -----------: | -------------: | ----------------: |
| 25%   | Order  |        62.83% |      48.71% |         25.90% |       25.64% |      +0.005464 |         +0.012658 |
| 25%   | Hour   |        58.65% |      60.00% |         18.46% |       20.00% |      +0.021468 |         −0.019679 |
| 33%   | Order  |        66.32% |      17.39% |         21.35% |        8.69% |      +0.025326 |         −0.018744 |
| 33%   | Hour   |        60.47% |      50.00% |         16.58% |       16.66% |      +0.097085 |         −0.071851 |

- At 25%, ten positions whose first signature failed gained 0.911747 XOR in total from later decisions. This masked the loss on the three changed initial fills. Giving every decision hour equal weight reversed the sign. Leaving out one hour at a time produced expiry differences from −0.034949 to +0.024232 XOR.
- At 33%, expiry differences stayed negative after removing any one hour, ranging from −0.086221 to −0.002890 XOR. The model projected a 66.32% first fill rate per order, but only four of 23 filled. Eleven orders shared the July 22 decision hour.
- With equal weight per hour, Remainder reduced average DAI held at the first-day limit from 4.088637 to 3.994683 at 25% depth and from 5.178484 to 4.694040 at 33%. By expiry the direction reversed to 1.943694 versus 2.000133 and 0.460484 versus 0.708511, respectively. Mean paid failure fees through expiry also rose at both depths.

## Method and limits

The [protocol](protocol.md) and [19 new pins](protocol.sha256) were fixed before scoring. The two development panels end by December 16 at 06:00 UTC. The [rule](../../../scripts/bots/smart-remainder-rule.ts) considers only an already-approved forced partial exit on the first purchase with observed settlement delay, the ordinary fee, no competing prior execution and over six hours left. It never cancels the original sale. The proposed increase must fit 5% impact and leave enough DAI for the remaining share of the stress floor and a fee on the depleted pool at the current book. The ledger independently rechecks the signed amount, credit, impact, funding and target.

The [model](../../../scripts/bots/smart-remainder-model.ts) uses the current book and 502 trailing hours. It matches changes in DAI reserves and the original partial credit. Each forecast used five to 14 disjoint historical paths ending before the purchase. Different forecasts can reuse the same histories. It moves both reserves, applies the impact of previously sold DAI once per book, and recomputes the timed target, floor, possible third sale and fee allowance. It weights prompt and one-hour execution by settled history. Signatures run through hour 24 and receipts through hour 25, strictly before expiry. An open lot receives no credit for unsold DAI and cannot count as profitable. The actual ledger continues through expiry.

Both forecast arms require at least two histories, no deterioration in first fills, closures, profitable closures, expected residual DAI or failed fees, and higher expected cash. Capped cash must still improve after removing the strongest favorable paired contribution. The cap uses the visible whole-lot credit only for valuation. The full sale remains subject to the impact limit. Only the variant with Next entries was eligible for promotion.

The [alternating speed checks](switch.json) produced 210 versus Screen's 176 daily fills when prompt execution came first, with 18 versus 17 failures. Starting slow gave 117 versus 111 fills and ten failures each. The separate [ten clocks](remainder/clocks.json), [337 accelerations](remainder/transitions.json) and [91 depth and 20 intrahour schedules](remainder/summary.json) matched Screen. The projection simplifies intrahour timing, competing orders and fee changes. Realized receipts in this report are simulated.

The [paired bootstrap](remainder/comparison.json) used 10,000 draws within panels at each of four block lengths. Cash differences versus Screen were zero for the disjoint starts in the three main schedules. The [chronological validation](validation.json) selected ruleNone six times and v22 five times across 11 embargoed folds. Shared sign flips covered 97 policies, ten scenarios and four metrics. The smallest adjusted cash p-values against v22 were 1, 0.5 and 0.4375 for immediate, full-depth delayed and half-depth delayed execution. Whole-panel flips gave 1 throughout. Repeated research on these panels and few distinct thin-market hours limit inference. No thresholds were refitted.

**Next test.** Estimate whether each possible balance can still pay the fixed fee when a later quote first clears the floor, then whether the signed price survives inclusion. Follow the first failed signature through retries and expiry. Keep the original split as the control and count shared decision hours once. The June example motivates this test but supplies no independent evidence for a new cutoff.

## Verification

Two independent runs reproduced all 39 result files byte for byte. A fresh snapshot verified all 856 inputs for each policy. The [evidence manifest](evidence.sha256) covers scripts, tests, protocol, report and outputs. All 46 new tests, 1,629 earlier strategy tests and 79 application tests passed. Timing tests truncated decision histories and altered hidden settlement conditions. The post-score audit independently repriced each signed amount and compared skipped balances when a paired account signed. ESLint and Prettier passed. The focused TypeScript check reproduced the 370 existing vendored Substrate diagnostics byte for byte.

## Reproduction

Use Bash with Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-calibrate-snapshot.ts) restores the archived practice engine and bot sources in a temporary directory. All runs check the previous policy's source hashes. The checkout's engine is left intact. Each run writes to a fresh directory.

```bash
set -e
a=docs/reports/smart-remainder
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in remainderScreen remainderSize remainder
do
  node --import tsx "$t/smart-remainder-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-remainder-comparison.ts" "$out"
for tool in switch depth forks
do
  node --import tsx "$t/smart-remainder-$tool.ts" > "$out/$tool.json"
done
for tool in attribution verdict
do
  node --import tsx "$t/smart-remainder-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{remainderScreen,remainderSize,remainder}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-remainder-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{replacement,retarget,revisit,relapse,calibrate,split,next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,unwind,sizing,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
