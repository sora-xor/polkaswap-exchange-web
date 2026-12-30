# Smart signing and conditional fill risk

SORA v2 · XOR/DAI · December 19, 2026 UTC · Offline development study

**Keep [Screen](../smart-unwind/README.md) as the reference.** The two-stage model, Split, improved on [Next](../smart-next/README.md) when scoring all quote hours. Its combined fill prediction got worse on the first decision per approval. The 14 disjoint starts showed no trading improvement. Split failed the [promotion criteria](verdict.json). The holdout and its metadata remained untouched. No application behavior, live orders or deployments changed.

Under a one-hour delay, two more overlapping approvals traded and both closed profitably. A first purchase filled within 24 hours in ten approvals, up from seven for Screen and nine for Next. At full depth mean drawdown rose versus Screen. At half depth failed sales fell by eight but spendable XOR still declined after fees. Split earned less spendable XOR than Next in all three main schedules.

## How the two forecasts work

The [protocol](protocol.md) and [input hashes](protocol.sha256) were fixed before replay. The study uses two development panels ending by December 16, 2026 at 06:00 UTC. It does not fit to archived trades. Prior results informed the design, so performance on these panels still needs independent confirmation.

[Split](../../../scripts/bots/smart-split-access.ts) forecasts a buy after skipping the current opportunity. It follows historical reserve paths a day or more apart, transported to the current pool. The full simulated horizon must end before the current close. Each path has one chance to sign and each signature has a separate distribution of receipts.

1. **Will Smart sign again?** A stable legal quote one hour after an admitted bid may replace it. Otherwise the projected bid must reach the current ordinary target. Two historical half-depth sales at least a day apart must have covered the principal and three network fees, allowing for one retry. Each must have survived an hour to inclusion. The latest must be within the past week or the remaining horizon if shorter. A fresh bid needs consecutive confirmation within 50 bp. Only a current watch can supply the first quote. The final day is closed to new orders.
2. **Would that signature fill?** Classify the change in minimum DAI as flat, rising or falling, separating moves beyond 50 bp per hour. Take the first matching transition per 24-hour block from the trailing history. Exclude the block containing the simulated buy transition. Reprice the other one-hour reserve changes at the signed pool. Add one fill and one miss to smooth the estimate. The inclusion mix uses prior visible receipts. A missed minimum costs one fee. An oversized receipt is a fill with stranded principal.
3. **Is it worth paying now?** The [cash model](../../../scripts/bots/smart-split-model.ts) values a normal fill at its guaranteed DAI and checks the result again using the actual receipt on the historical path. Each exit uses the subsequent books on that path, including failed sales, higher retry hurdles and unsold positions. The [decision](../../../scripts/bots/smart-split-rule.ts) requires full and half sale depth to agree. It leaves approved size, fee budget, sale orders and actual settlement to the original ledger.

For each path the model multiplies the probability of signing by the chance of filling given that signature. The overall conditional rate divides filled probability by signed probability. An unsigned expiry costs nothing. Both unsigned expiry and a failed first bid count as the full remaining wait. The evaluation follows the first actual purchase through any later recovery.

SplitEntry can add a first bid with majority profit, a shorter expected wait and positive cash after separately removing the best profit and the best relative gain. Expected failed fees plus the debit on open positions must fit within one sale fee under both valuations. This replaces the prior comparison of failure counts for extra bids, since inactivity always has zero failures. The ceiling applies to projected averages and cannot cap a realized loss. SplitRisk can defer an approved bid only with a better robust cash and risk outlook and a majority joint probability of replacement at least as high as entering now. Only the combined rule, Split, was eligible for promotion.

## Account results

Each approval starts with 10 XOR for 336 hours, a 2 XOR network fee budget and 87.2% capital protection. Each paid attempt costs 0.100020612589707326 XOR. All three main schedules apply a 50 bp haircut. Half depth applies to sales.

Ten of the 14 disjoint starts were approved. The 177 overlapping daily starts include those disjoint starts and had 117 approvals. Mean cash is the change in spendable XOR after pool and network fees per scheduled start, including refusals at zero. Mean marked change also values remaining DAI at conservative liquidation prices. A fill is one buy or sale. A round closes when the lot has been sold. The five rules are Screen, Next, SplitEntry, SplitRisk and Split. An idle approval submitted nothing. A fee-only approval paid for an attempt without a fill.

### 14 disjoint starts

| Execution       | Rule     | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | -------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | All five |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | All five |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, half depth | All five |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule   | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------ | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Next   |   366 |    183 |   35 |        0 |           0 |            0 |    0 |     +0.204109 |  +0.204109 |          4.75% |
| Immediate       | Split  |   360 |    180 |   36 |        0 |           0 |            0 |    0 |     +0.200860 |  +0.200860 |          4.75% |
| 1 h, full depth | Screen |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Next   |    83 |     41 |   73 |        2 |           2 |            5 |    1 |     +0.023720 |  +0.028663 |          5.77% |
| 1 h, full depth | Split  |    81 |     40 |   74 |        2 |           2 |            5 |    1 |     +0.022019 |  +0.026963 |          5.77% |
| 1 h, half depth | Screen |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Next   |    79 |     37 |   73 |        2 |           2 |           40 |    5 |     −0.004840 |  +0.021910 |          6.66% |
| 1 h, half depth | Split  |    77 |     36 |   74 |        2 |           2 |           40 |    5 |     −0.006379 |  +0.020371 |          6.66% |

The [entry-only rule](splitEntry/grants.csv) produced the same account outcomes as Split. The [deferral rule](splitRisk/grants.csv) produced the same outcomes as Screen. Worst drawdown held steady. On the daily calendar mean drawdown increased from 130.0 to 139.3 bp for immediate inclusion and from 63.2 to 67.2 bp for delayed full depth. It fell from 109.1 to 108.1 bp for delayed half depth. Against Next, Split had lower mean drawdown and fewer fills in each main schedule.

## Which delayed approvals changed?

The [first-bid record](retries.json) follows all 117 overlapping approvals. Signatures start execution. Receipts confirm purchases. The two failed buys in each schedule never recovered. The times below count a full 336 hours for an approval without the relevant event. Both sale depths had the same first buys.

| First buy                                 | Screen |   Next |  Split |
| ----------------------------------------- | -----: | -----: | -----: |
| Signed                                    |     41 |     44 |     43 |
| Filled given a signature                  |  39/41 |  42/44 |  41/43 |
| Filled within 24 hours of approval        |      7 |      9 |     10 |
| Filled within one week                    |     29 |     35 |     34 |
| Mean hours to signature or expiry         | 252.85 | 242.00 | 243.35 |
| Mean hours to fill or expiry              | 258.75 | 247.92 | 249.26 |
| Mean hours to fill among filled approvals | 104.26 |  90.64 |  88.49 |

Two idle sessions bought at hours 46 and 73 after approval, earning a combined +0.117804 XOR at full depth and +0.073763 at half depth after fees. Three others bought 195, 193 and 169 hours earlier than Screen. Together those earlier purchases lost 0.002657 XOR relative to waiting at full depth. The [cash attribution](impact.json) assigns each changed account to its first differing order. These sums describe overlapping simulations that cannot all be funded by the same 10 XOR.

| First change in UTC | Newly active | Earlier buys | Full-depth difference | Half-depth difference | Half-depth failures avoided |
| ------------------- | -----------: | -----------: | --------------------: | --------------------: | --------------------------: |
| May 25, 22:00       |            1 |            0 |             +0.053260 |             +0.031411 |                           0 |
| May 25, 23:00       |            0 |            1 |             −0.005911 |             +1.685157 |                           4 |
| May 26, 01:00       |            1 |            1 |             +0.066161 |             −0.229730 |                           2 |
| May 27, 01:00       |            0 |            1 |             +0.001637 |             −0.272062 |                           2 |
| Total XOR           |            2 |            3 |             +0.115147 |             +1.214775 |                           8 |

Removing the strongest hour at each depth leaves **+0.048986 XOR** at full depth and **−0.470381 XOR** at half depth. These figures remove contributions while keeping subsequent histories fixed. With immediate inclusion five more approvals traded, but one newly active approval lost 0.265318 XOR. Across the full immediate calendar there was one more losing round.

### What the eight avoided failures saved

At half depth first sale failures fell from 23 of 37 attempts to 20 of 39. Failed retries fell from 25 of 44 to 20 of 37. That saved 0.800165 XOR in failed-sale fees. With extra successful trades included, total fees fell by 0.264954 XOR. At full depth the same five sales failed and total fees rose by 0.432766 XOR.

Across the overlapping half-depth accounts, the [closed positions](outcomes.json) earned **0.435328 XOR less**. One fewer unsold position reduced the amount tied up by **1.650103 XOR**. Failed buy fees were unchanged. Together that improved spendable cash by 1.214775 XOR. Including the conservative value of remaining DAI, the difference was **−0.061092 XOR**. Earlier access to XOR accounts for the gain in cash.

## Did separating the two stages help?

### Same proposal, same history

The [forecast audit](forecast.json) reprices the 1,436 delayed Screen proposals across 116 approvals and 183 quote hours. One approval never proposed a trade. For each proposal the [archived continuation](../smart-next/forecast.json) skips that bid once and lets Screen decide again. There were 1,284 unsigned expiries, 152 later signatures, 132 fills and 20 paid misses with no eventual recovery. The opening forecasts and labels matched across sale depths. We count each proposal once. The [audit script](../../../scripts/bots/smart-split-forecast.ts) also reproduced all 2,592 matching decisions across both depths where Split still had the original inputs.

The [scores](../../../scripts/bots/smart-split-grade.ts) average within each current quote hour first, then equally across hours. Each outcome is scored against its predicted probability with mean squared error, the Brier score. Lower is better. Conditional scores give each represented hour equal weight again after restricting to actual signatures. This is why multiplying the two table averages does not yield the joint rate.

| Event                                      | Observed | Next estimate | Split estimate | Next Brier | Split Brier |
| ------------------------------------------ | -------: | ------------: | -------------: | ---------: | ----------: |
| Another signature                          |   18.35% |        66.67% |         42.47% |    0.45450 |     0.22220 |
| Fill given that signature, shared coverage |   85.25% |        80.17% |         79.07% |    0.22364 |     0.16150 |
| Later signature and fill                   |   13.92% |        47.32% |         35.03% |    0.33009 |     0.19626 |
| Later signature and paid miss              |    4.43% |        19.34% |          7.42% |    0.10946 |     0.04573 |
| Fill if signed now                         |   80.33% |        67.14% |         79.34% |    0.17694 |     0.15062 |

Both models supplied conditional probabilities for 148 of 152 actual later signatures across 61 hours. In four cases Split forecast no signature. Assigning 50% to a missing conditional forecast for scoring gives 0.22003 for Next and 0.16332 for Split over all 152. Each of Split’s 4,906 projected replacement signatures had at least one matching transition day.

Holding Next's conditional probabilities fixed and using Split's signing probabilities gave a joint score of **0.16574**. The reverse combination gave **0.36355**. These diagnostic combinations also use 50% for missing factors. The new signing stage explains most of the improvement in joint predictions. The new conditional stage scored better on actual signatures, yet combining it with the new signing stage increased joint error relative to using the old conditional component. No combination was used to revise the rule.

### Where the gains disappear

- **Early versus late.** One-hour signature error fell from 0.11589 to 0.03588. Two-hour fill error fell from 0.08063 to 0.03258 and one-week fill error from 0.31797 to 0.17229. Mean absolute error for time from proposal to fill or expiry fell from 89.38 to 67.85 hours. [Completed prior approvals](../smart-next/history.json) gave 49.22 hours. Always predicting expiry gave 25.94 hours and a joint fill score of 0.13916.
- **Disjoint starts.** Across 98 proposals on nine approvals, signing error fell from 0.46606 to 0.21732 and joint error from 0.32402 to 0.18195. Only ten later bids were signed. Conditional error on all ten with neutral fallback rose from 0.24624 to 0.25409.
- **First decision per approval.** Giving each of the 116 first proposals one vote raised joint error from 0.33658 to 0.43798 and time error from 114.55 to 129.96 hours. Conditional error with neutral fallback improved from 0.25086 to 0.16056. The improvements depend on which decisions get counted.
- **Concentration.** Removing each of 42 UTC quote dates in turn left a joint score reduction between 0.10861 and 0.16964. The shared conditional score reduction ranged from 0.03914 to 0.13375 across 21 date omissions. These are sensitivity checks on recorded forecasts. The older panel supplied 181 of 183 hours. The recent panel supplied only eight proposals in two hours.
- **Calibration.** For the 97 proposals assigned at least a 75% chance of a later fill, the mean estimate was 82.57% and the observed rate was **5.21%** after equal weighting within that band by hour. The high estimates are unreliable.

### Rejections and skipped admissions

For 1,283 proposals from approvals that stayed idle, the mean signing forecast dropped from 63.58% to 38.45%. Applying the simplified signing checks to the actual subsequent books for diagnosis reduced false confirmations from 564 to 103. But for the 112 rejected proposals that did precede another signature, the forecast fell from 64.48% to 50.90%. The same change that removed false opportunities also missed genuine ones.

Of the 41 bids Screen signed, skipping once would have produced 40 further signatures and 17 failed buys. Conditional fill averaged 45.45% across the eleven represented hours against a Split prediction of 82.33%. On this subset the signing score worsened from 0.11482 to 0.14936. Even predicting the next signature accurately would leave substantial execution risk.

### What the additional bids were worth

Split would have added 58 bids on the original Screen histories, representing 29 hours in five approvals. It would have withheld none. Signing now would have won 52 times and failed six times. Waiting would have filled all 44 later signed bids and left 14 opportunities unsigned. Only five additions happened in the account replay because acting once changes subsequent opportunities.

| Sale depth | Immediate decision better | Waiting better | Predicted cash advantage, XOR | Realized advantage, XOR |
| ---------- | ------------------------: | -------------: | ----------------------------: | ----------------------: |
| Full       |                        49 |              9 |                     +0.294148 |               −0.001275 |
| Half       |                        30 |             28 |                     +0.280002 |               +0.253558 |

The counts are per proposal. Cash differences weight each quote hour equally. At half depth, adding back failed-sale fees on the same paths shrinks the advantage to +0.046619 XOR. Several proposals share the same later blocked position and retry sequence. These are alternative decisions on the same account, so their gains cannot be added together.

## Execution checks

The [separate clocks](legs.json) keep the first signed bid and the history at that point fixed. Only execution times change. Each cell sums net spendable XOR from first lots on the overlapping calendar. The immediate columns here use orders chosen for delayed execution, so they answer a different question from rerunning the whole policy with immediate inclusion.

| Sale depth | Rule   | Neither delayed | Sale only |  Buy only | Both delayed |
| ---------- | ------ | --------------: | --------: | --------: | -----------: |
| Full       | Screen |       +5.662393 | +0.674279 | +4.880111 |    +3.782298 |
| Full       | Split  |       +5.732443 | +1.885597 | +5.031405 |    +3.897444 |
| Half       | Screen |       +2.481600 | −0.509184 | +2.341187 |    −2.343894 |
| Half       | Split  |       +2.515958 | +0.660397 | +2.447926 |    −1.129119 |

Under both delays the five added or earlier purchases returned +0.303929 XOR at full depth and +0.193540 at half depth with no failed orders. Across all 43 bids at half depth, adding the sale delay to delayed purchases reduced cash from +2.447926 to −1.129119 XOR. Sale execution remains the main risk in that comparison.

[Alternating inclusion schedules](switch.json) matched Screen on the disjoint calendar. On the overlapping calendar, starting fast raised fills from 176 to 204 and failures from 17 to 18. Idle approvals fell from 60 to 57. Mean cash rose from +0.064498 to +0.080516 XOR and mean drawdown rose from 82.3 to 86.3 bp. Starting slow raised fills from 111 to 115, with ten failures for each rule. Idle approvals fell from 70 to 68. Mean cash rose from +0.041193 to +0.041844 XOR and mean drawdown rose from 72.8 to 76.7 bp.

Across all ten stresses, 72 of 3,064 [paired account results](splitBoth/grants.csv) differed from Screen, spanning 14 starts. The [91 depths and 20 intrahour schedules](splitBoth/summary.json), [ten clock scenarios](splitBoth/clocks.json), [337 acceleration times](splitBoth/transitions.json) and latest complete start on December 2 at 07:00 UTC matched Screen on the main outcomes.

## Selection and limitations

The [chronological selector](validation.json) separates training outcomes from test lookback by at least 24 hours. Across eleven folds it selected ruleNone six times and v22 five times. With 10,000 paired within-panel draws per block length from one to four, all disjoint [95% intervals](splitBoth/comparison.json) for the difference in mean cash return versus Screen were [0, 0]. Identical observations tell us little about performance in another market.

Shared sign flips covered 79 policies, ten stresses and four metrics, or 3,160 comparisons. Against v22, the smallest family-adjusted cash p-values over those block lengths were 1 for immediate inclusion, 0.50 for delayed full depth and 0.4375 for delayed half depth. Flipping whole panels gave 1 in every main schedule. Prior unrecorded experiments and unverified block symmetry limit these diagnostics. Split missed required activity and drawdown improvements against Screen, Wait and Recheck.

The projection fixes the current target and size. It approximates later Screen decisions and treats an ordinary delayed fill as exactly the minimum DAI when estimating conditional cash. One-hour transitions are only an approximation for fractional-hour inclusion. The execution ledger rechecks each bid with its actual clock and prices. Adjacent historical paths can share reserves even after excluding a transition block. The repeated development data, concentration in a few older quote hours and sparse replacement signatures rule out a claim of a durable trading improvement.

Two replays reproduced 42 output files byte for byte. The study verified 739 pinned inputs. The [evidence manifest](evidence.sha256) covers the report, study code, patches, tests and outputs. All 66 new tests, 1,300 earlier study tests and 79 application tests passed. ESLint and Prettier passed. Focused TypeScript checking reproduced the same 370 errors in vendored Substrate code as the baseline, with identical output.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-split
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in splitEntry splitRisk splitBoth
do
  node --import tsx "$t/smart-split-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-split-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-split-comparison.ts" "$out"
for tool in attribution verdict impact outcomes forecast legs retries
do
  node --import tsx "$t/smart-split-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{splitEntry,splitRisk,splitBoth}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-split-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{next,defer,shock,refresh,surge,horizon,rebound,joint,window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
