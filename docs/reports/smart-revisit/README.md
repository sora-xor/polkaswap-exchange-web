# Smart profitable exits after a skipped retry

SORA v2 · XOR/DAI · December 20, 2026 UTC · Offline development study

**Keep [Screen](../smart-unwind/README.md) as the reference.** Revisit avoided the full-depth loss seen in [Relapse](../smart-relapse/README.md), but it also gave up the savings when liquidity halved. On the 14 disjoint starts, Revisit matched Screen on activity, failures, open positions, worst drawdown and spendable XOR across the three main schedules. The extra activity on overlapping starts came from the existing [Next](../smart-next/README.md) entry policy. The [promotion tests](verdict.json) did not justify a change to Smart. Application and live trading behavior remain unchanged.

## The missed exit

**A later price can still be profitable when Smart has stopped accepting it.** Three overlapping approvals had the same lot, quote and prior failure on September 14 at 13:00 UTC. A sale signed then would have earned 0.007026 XOR after fees. Waiting an hour left the same whole-lot quote of 1.478338 XOR available. It cleared the old target of 1.471312 XOR and survived the next hour of execution delay. With 108 or 132 hours left at the original decision, Smart raised the target to 1.588437 XOR and declined the replacement. The shorter approval accepted it.

| Hours left at retry | Modeled chance of profit after skipping | Result of forcing one skip | Spendable XOR change on lot | Revisit action |
| ------------------: | --------------------------------------: | -------------------------- | --------------------------: | -------------- |
|                  84 |                                    100% | Profitable sale in 2 hours |                   +0.007026 | Wait           |
|                 108 |                                    100% | Loss after 107 hours       |                   −0.278195 | Sign           |
|                 132 |                                    100% | DAI still held at expiry   |                   −1.371291 | Sign           |

These outcomes are from the [paired replays](forks.json). The [exploratory price check](access.json) repriced the next signature and receipt after every original Relapse wait. At full depth all four replacements could have filled profitably under the old target, but only two were signed. At half depth only one of twelve was eligible the following hour and that quote failed at inclusion. Eligibility under the earlier target is a diagnostic and never authorizes a sale.

The 100% estimates reflect unanimous historical paths. They missed both adverse outcomes. Revisit signed the two vulnerable retries because the estimated advantage in capped cash failed the economic test. The probability check alone would have approved both waits. The most useful follow-up is to project how the minimum sale target changes with the clock, lot age and market trend before treating a later price as accessible.

## Decision and controls

The [protocol](protocol.md) and [19 input hashes](protocol.sha256) were fixed before scoring. Only two pinned development panels were used, ending by December 16 at 06:00 UTC. The holdout was excluded. Each approval had 10 XOR, 336 hours, a 2 XOR fee budget and 87.2% capital protection. Each paid attempt cost 0.100020612589707326 XOR, with a separate pool fee and 50 bp credit haircut. Refusals count as zero. An idle approval signed nothing. A fill is one settled buy or sale. Mean cash is the change in spendable XOR per scheduled start after fees. Marked value also credits residual DAI using the conservative liquidation estimate.

The [model](../../../scripts/bots/smart-revisit-model.ts) compares signing now with skipping once on identical reserve paths. It selects origins at least a day apart from 502 hours of trailing observations. The full subsequent window must end before the lot's first failed sale signature. It reprices both reserves at visible depth and uses the observed delay estimate to weight prompt and one-hour settlement. A fresh whole-lot sale must fit the impact limit and be profitable after all paid failures. A receipt at expiry is too late. The simulator holds the current target fixed apart from extra fees. The account replay retains changing targets, partial sales and protective exits.

The [rule](../../../scripts/bots/smart-revisit-rule.ts) retains the earlier cost test and allows at most one unsigned wait per lot. Revisit Odds adds a majority chance of profitable replacement. Revisit also requires at least as much chance of profit as signing, lower expected failed fees and a positive paired cash gain after removing the best positive origin. Capping gross proceeds at today's signed minimum limits the effect of future price spikes. Revisit Screen tests this rule with the reference entries. Revisit Odds and Revisit use Next entries. Only Revisit was eligible for promotion.

## Account results

Ten of the 14 disjoint starts and 117 of the 177 overlapping starts were approved. The daily calendar includes the disjoint starts. [Order accounting](attribution.json) reconciles the receipts to the [approval ledger](revisit/grants.csv).

### Disjoint starts

| Execution | Rule               | Fills | Idle | Failures | Open | Mean cash XOR | Worst drawdown |
| --------- | ------------------ | ----: | ---: | -------: | ---: | ------------: | -------------: |
| Immediate | Screen and Revisit |    28 |    3 |        0 |    0 |     +0.216117 |          4.21% |
| 1 h, full | Screen and Revisit |     8 |    6 |        1 |    0 |     +0.039878 |          3.45% |
| 1 h, full | Relapse            |     7 |    6 |        1 |    1 |     −0.058574 |          4.63% |
| 1 h, half | Screen and Revisit |     8 |    6 |        4 |    0 |     +0.045502 |          6.66% |
| 1 h, half | Relapse            |     8 |    6 |        3 |    0 |     +0.047168 |          5.82% |

### Overlapping daily starts

| Execution | Rule    | Fills | Idle | Failures | Open | Mean cash XOR | Mean marked XOR | Worst drawdown |
| --------- | ------- | ----: | ---: | -------: | ---: | ------------: | --------------: | -------------: |
| Immediate | Screen  |   322 |   41 |        0 |    0 |     +0.180493 |       +0.180493 |          4.75% |
| Immediate | Revisit |   366 |   35 |        0 |    0 |     +0.204109 |       +0.204109 |          4.75% |
| 1 h, full | Screen  |    77 |   76 |        7 |    1 |     +0.021369 |       +0.026312 |          5.77% |
| 1 h, full | Relapse |    82 |   73 |        7 |    2 |     +0.014321 |       +0.025010 |          5.77% |
| 1 h, full | Revisit |    83 |   73 |        7 |    1 |     +0.023720 |       +0.028663 |          5.77% |
| 1 h, half | Screen  |    72 |   76 |       50 |    6 |     −0.013242 |       +0.020716 |          6.66% |
| 1 h, half | Relapse |    81 |   73 |       30 |    3 |     +0.016143 |       +0.029292 |          6.21% |
| 1 h, half | Revisit |    79 |   73 |       42 |    5 |     −0.004840 |       +0.021910 |          6.66% |

Revisit matched Next's aggregate results on these schedules. With half liquidity, the positive marked result still involved five open positions and negative spendable cash. Revisit saved eight failures relative to Screen but incurred twelve more than Relapse. Immediate trading increased mean drawdown from 130.0 to 141.3 basis points while the worst case stayed constant.

## What one skipped retry changed

The [fork replay](../../../scripts/bots/smart-revisit-forks.ts) reproduced the archived Next orders and receipts for each delayed approval. It then skipped one eligible retry at a time, preserving every prior order and receipt, and resumed the ordinary policy without further deferrals. The outcomes follow that lot through final sale or expiry, charging every failed attempt. Several forks can refer to the same lot. Sums across them cannot be earned in a single account.

| Sale depth | Quotes / hours | Action | Profitable | Loss | Open | Failed sales from decision | Mean hours to sale or expiry |
| ---------- | -------------: | ------ | ---------: | ---: | ---: | -------------------------: | ---------------------------: |
| Full       |          4 / 2 | Sign   |          4 |    0 |    0 |                          0 |                         1.00 |
| Full       |          4 / 2 | Skip   |          2 |    1 |    1 |                          0 |                        60.75 |
| Half       |         31 / 4 | Sign   |         25 |    4 |    2 |                         20 |                        70.19 |
| Half       |         31 / 4 | Skip   |         26 |    5 |    0 |                         13 |                        55.29 |

At half depth skipping rescued five profitable exits and lost four. It saved 0.700144 XOR in failed fees across the 31 paired replays. Removing the eleven July 23 quotes changed the sum of cash differences from +3.575796 to −0.249219 XOR. At full depth all the −1.663538 XOR difference came from September 14. Counting the overlapping approvals as independent evidence would exaggerate precision.

On the original Next paths, Relapse proposed waiting on four full-depth quotes and 17 half-depth quotes. The probability test accepted every proposal. The economic test retained one full-depth wait with unchanged final proceeds and rejected all 17 half-depth waits. Only twelve waits actually occurred at half depth under Relapse because earlier waits changed later opportunities.

### Forecast accuracy

Each market hour receives one vote after averaging within the hour. Brier scores are mean squared probability errors, so lower is better. The last two columns evaluate simpler forecasts on exactly the same skipped-sale outcomes. The first assumes signing and skipping have identical chances of eventual profit. The second assigns certainty to recovery.

| Sale depth | Predicted profit after skip | Observed | Skip Brier | Same as signing | Certain recovery |
| ---------- | --------------------------: | -------: | ---------: | --------------: | ---------------: |
| Full       |                      77.46% |   66.67% |     0.4350 |          0.4250 |           0.3333 |
| Half       |                      82.03% |   81.06% |     0.1203 |          0.1097 |           0.1894 |

The skipped-sale forecast was less accurate than reusing the signing probability at both depths. With equal weights per order, the half-depth prediction was 83.58% and the observed rate was 83.87%. This apparent agreement masks hour-level errors. At July 31, 15:00 UTC, the half-depth forecast was 67.53% and two of six lots closed profitably after skipping. Historical paths with daily separation can overlap, and the two full-depth and four half-depth hours provide very little independent evidence.

## Liquidity and execution stress

The [five-depth audit](depth.json) compares Next, Relapse and Revisit under a one-hour delay. Next and Revisit had the same account totals at every depth. At 25% and 33% none of the 35 retries at each depth qualified for this rule. The worst drawdown exceeded 12.8% in both settings despite the capital protection setting.

| Sale depth | Revisit fills | Failures | Repeat sale failures | Open | Mean cash XOR | Worst drawdown |
| ---------: | ------------: | -------: | -------------------: | ---: | ------------: | -------------: |
|        25% |            95 |       51 |                   18 |   25 |     −0.103852 |         14.76% |
|        33% |            97 |       41 |                   10 |    8 |     −0.029774 |         14.76% |
|        50% |            79 |       42 |                   20 |    5 |     −0.004840 |          6.66% |
|        75% |            79 |        7 |                    0 |    5 |     −0.009710 |          6.15% |
|       100% |            83 |        7 |                    0 |    1 |     +0.023720 |          5.77% |

[Alternating receipts](switch.json) used separate histories for each policy. Starting with prompt receipts increased daily fills from 176 to 210 and cash from +0.064498 to +0.083835 XOR per start against Screen. Failures rose from 17 to 18. Starting with slow receipts increased fills from 111 to 117 and cash from +0.041193 to +0.043544 XOR. Failures stayed at ten.

## How much evidence supports the rule?

Across all ten stresses, Revisit changed 85 of 3,064 paired outcomes relative to Screen and 17 relative to Relapse. [Revisit Screen](revisitScreen/grants.csv) matched Screen, [Revisit Odds](revisitOdds/grants.csv) matched Relapse and [Revisit](revisit/grants.csv) matched Next on every final grant field other than the policy identifier. The recorded order paths differed even where the balances agreed.

Aggregate results matched Screen in [ten clock schedules](revisit/clocks.json), [337 hourly accelerations](revisit/transitions.json), the [91-depth sweep and 20 intrahour schedules](revisit/summary.json). The separate five-depth check above delays every order by one hour. All four block lengths in the [paired bootstrap](revisit/comparison.json) gave exactly zero cash differences versus Screen on the three primary schedules, with 10,000 within-panel draws each. Identical realized differences give no information on performance in fresh markets.

The [chronological check](validation.json) selected ruleNone six times and v22 five times in 11 folds with at least a day of separation. Shared sign flips covered 88 policies, ten scenarios and four metrics. The smallest adjusted cash p-values against v22 were 1 for prompt execution, 0.5 for full-depth delayed execution and 0.4375 for half-depth delayed execution. All three were 1 with whole-panel flips. This adjustment cannot undo repeated development on the same market history. The study used no threshold tuning after scoring.

## Verification

Both runs produced all 40 replay and audit files byte for byte. All three policies shared 799 verified inputs. The [evidence manifest](evidence.sha256) covers the protocol, report, implementation, tests and outputs. All 45 new tests, 1,490 earlier strategy tests and 79 application tests passed locally. The timing tests truncate the market at each decision and alter hidden receipt terms. ESLint and Prettier passed. The focused TypeScript check reproduced the existing 370 vendored Substrate diagnostics byte for byte.

## Reproduction

Use Bash with Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-calibrate-snapshot.ts) restores the archived practice engine and bot sources in a temporary directory. All runs check the previous policy's source hashes. The checkout's engine is left intact. Each run writes to a fresh directory.

```bash
set -e
a=docs/reports/smart-revisit
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in revisitScreen revisitOdds revisit
do
  node --import tsx "$t/smart-revisit-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-revisit-comparison.ts" "$out"
for tool in switch depth forks access
do
  node --import tsx "$t/smart-revisit-$tool.ts" > "$out/$tool.json"
done
for tool in attribution verdict
do
  node --import tsx "$t/smart-revisit-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{revisitScreen,revisitOdds,revisit}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-revisit-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{relapse,calibrate,split,next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,unwind,sizing,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
