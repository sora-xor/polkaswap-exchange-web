# Smart XOR/DAI entry opportunities and the price regime

SORA v2 · December 19, 2026 · Development results

**Retain [Wait](../smart-wait/README.md) as the research reference.** The new model cut the number of fills and reduced spendable XOR after fees across all six main comparisons. It failed the [promotion criteria](scorecard.json). Smart in the app is unchanged. The holdout and its metadata were untouched.

## After-fee results

Each account starts with 10 XOR, including a 2 XOR fee budget. A fill is an executed buy or sale. Idle counts approved accounts with no submission. Failures are paid, unsuccessful orders. Unsold counts accounts ending the 336-hour period holding DAI. Cash is mean spendable XOR change per scheduled account, including refusals at zero. Marked change includes a conservative valuation of remaining DAI. Drawdown is the worst marked portfolio drawdown. The [paired comparison](comparison.json) includes Wait, Margin, Expiry and Smart v22.

### Fourteen disjoint starts

Ten approvals and four refusals. Under delay the smaller worst drawdowns came with fewer fills, more idleness and negative average marked returns.

| Execution                      | Rule   | Fills | Idle | Failures | Unsold | Mean cash XOR | Mean marked XOR | Drawdown |
| ------------------------------ | ------ | ----: | ---: | -------: | -----: | ------------: | --------------: | -------: |
| Immediate                      | Wait   |    24 |    4 |        0 |      0 |     +0.133556 |       +0.133556 |    4.21% |
| Immediate                      | Regime |    22 |    5 |        0 |      0 |     +0.125673 |       +0.125673 |    4.05% |
| One hour late                  | Wait   |     9 |    4 |        3 |      1 |     −0.054770 |       +0.013888 |    5.93% |
| One hour late                  | Regime |     5 |    5 |        3 |      1 |     −0.067065 |       −0.000194 |    5.82% |
| One hour late, half sale depth | Wait   |     9 |    4 |        6 |      1 |     −0.049145 |       +0.018563 |    6.66% |
| One hour late, half sale depth | Regime |     5 |    5 |        5 |      1 |     −0.082767 |       −0.016802 |    6.44% |

### Overlapping daily starts

177 starts, 117 approvals and 60 refusals. Overlapping accounts often trade the same event. The counts show how widely decisions changed across start dates. They cannot establish the return of one continuously running account.

| Execution                                                                                                                                                                                                                                                                                                                                                                                                                         | Rule   | Fills | Idle | Failures | Unsold | Mean cash XOR | Mean marked XOR | Drawdown |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----: | ---: | -------: | -----: | ------------: | --------------: | -------: |
| Immediate                                                                                                                                                                                                                                                                                                                                                                                                                         | Wait   |   264 |   52 |        0 |      0 |     +0.116945 |       +0.116945 |    4.21% |
| Immediate                                                                                                                                                                                                                                                                                                                                                                                                                         | Regime |   240 |   59 |        0 |      0 |     +0.099933 |       +0.099933 |    4.11% |
| One hour late                                                                                                                                                                                                                                                                                                                                                                                                                     | Wait   |    93 |   55 |       24 |      9 |     −0.038739 |       +0.006544 |    5.93% |
| One hour late                                                                                                                                                                                                                                                                                                                                                                                                                     | Regime |    57 |   62 |       45 |     11 |     −0.068485 |       −0.011910 |    6.34% |
| One hour late, half sale depth                                                                                                                                                                                                                                                                                                                                                                                                    | Wait   |    87 |   55 |       68 |     15 |     −0.083807 |       −0.005691 |    6.66% |
| One hour late, half sale depth                                                                                                                                                                                                                                                                                                                                                                                                    | Regime |    55 |   62 |       49 |     13 |     −0.089227 |       −0.027146 |    6.66% |
| The latest complete development interval ran from December 2 at 07:00 through December 16 at 06:00 UTC. The smaller opening fell from 1.179921875 to 1.1465625 XOR. Activity was unchanged and all three after-fee gains fell. Immediate execution gave six fills and +0.745089 XOR versus Wait's +0.763862. Under delay, two fills earned +0.448920 versus +0.466554 at full depth and +0.425848 versus +0.442161 at half depth. |

## Why it lost opportunities

The [veto check](vetoes.json) matched rejected quotes to Wait's first submissions on the same start, exact timestamp, input, minimum and fee. Under either delayed scenario, the new rule rejected 19 matching bids across seven distinct hours. The forecast gave them a 77.2% average chance of failure. Only two failed. Within the modeled horizon, 17 of the 19 earned positive net XOR at full depth and 16 at half depth. Seven affected sessions became idle and all 12 later first attempts failed. The additional entry test considered 42 sessions and opened none. The two matching rejections on the disjoint calendar both displaced profitable trades.

The [decision traces](fills.json) and [paired accounting](accounting.json) separate two effects. At each delayed depth, 19 accounts changed or lost their opening hour, 19 traded at the same time for a different principal and the remaining 79 approvals had unchanged first bids or stayed idle. For each group, sum the paired spendable differences from [the grants](grants.csv) after matching by start and scenario. These totals are attribution across overlapping accounts and include downstream trades.

| Opening change                  | Full depth cash difference | Half depth cash difference |
| ------------------------------- | -------------------------: | -------------------------: |
| Later bid or no bid             |              −2.261212 XOR |              −2.910345 XOR |
| Different size at the same time |              −3.003810 XOR |              +1.951033 XOR |
| Unchanged bid or still idle     |                          0 |                          0 |

The smaller size helped some thin-pool accounts, but it also made fixed fees harder to recover. At full depth nine of the 19 size changes improved cash and ten reduced it. At half depth 16 improved and three deteriorated. With immediate execution all 32 same-time size changes lost cash relative to Wait.

Failed buys rose from 11 to 21 under both delays. At full depth failed sales rose from 13 to 24 and accumulated exposure after failed sales rose from 1,696 to 2,705 hours. At half depth failed sales fell from 57 to 28 and exposure fell from 4,501 to 3,288 hours. Fewer accounts held positions. Loss-making round trips increased from zero to one at full depth and from six to seven at half depth. Cash declined in 13 of 14 overlapping start phases at full depth and 11 of 14 at half depth. The [first-hour omission check](regime-audit.json) consistently favored Wait at full depth. At half depth dropping the eight accounts linked to June 3 at 05:00 UTC reversed the aggregate sign.

## How well the price signals worked

All 55 delayed first bids had matching [forecasts](calibration.json). They came from only ten quote hours. A successful outcome here requires a confirmed purchase and a profitable full liquidation by the forecast deadline, with every failed fee included. A Brier score is mean squared probability error. A fixed 50% guess scores 0.25 and lower is better.

| Event                    | Average forecast |      Observed | Brier score |
| ------------------------ | ---------------: | ------------: | ----------: |
| Stale bid                |            15.9% | 21/55 (38.2%) |       0.181 |
| Profitable at full depth |            42.4% | 18/55 (32.7%) |       0.298 |
| Profitable at half depth |            42.0% |  8/55 (14.5%) |       0.173 |

Of 47 bids after a negative daily move in XOR per DAI, 21 failed and ten closed profitably within the horizon at full depth. None closed profitably within the horizon at half depth. The other eight bids had a daily change of zero after basis-point rounding and all eight were profitable. They shared just two hours on December 2. No bid followed a positive daily change. These counts cannot support a rule that buys only in flat markets.

## What remained idle

The [retrospective check](idle.json) used subsequent development books only after scoring. For each idle start it checks recorded rejected bids against a hypothetical one-hour receipt, then looks for any profitable sale of the entire lot before expiry, at or below 5% impact, that still meets its signed minimum an hour later. This gives perfect knowledge of when to skip a failed sale. It omits unrecorded sizes, staged sales and the policy's discretionary exit timing. It cannot be treated as executable performance.

| Best recorded opportunity among 62 idle approvals            | Full depth | Half depth |
| ------------------------------------------------------------ | ---------: | ---------: |
| No opening reached the recording stage                       |          5 |          5 |
| All recorded bids would have failed                          |         20 |         20 |
| A bid could fill but no legal profitable sale quote followed |          5 |          7 |
| A profitable sale quote existed but none would settle        |         10 |         15 |
| A profitable delayed round trip was possible with hindsight  |         22 |         15 |

The last row represents only seven distinct first profitable exit hours at full depth and six at half depth. For the five idle disjoint approvals, the corresponding counts of possible round trips were two and one. Simply lowering the entry hurdle would expose many sessions to failed bids or unsold inventory.

## What the candidate tested

The [protocol](protocol.md) was frozen before the replay. The [model](../../../scripts/bots/smart-regime-model.ts) separates the pool's XOR per DAI price from the quote a user would actually receive. It compares hourly, daily and weekly price changes plus the current price rank within a day. It picks the three or four closest historical starting hours, each at least 24 hours apart. Every matched path ends before the latest close. Applying both reserve changes to the current pool preserves the joint movement of price and liquidity.

The [opening rule](../../../scripts/bots/smart-regime-rule.ts) values a delayed bid through the earlier of a week or the remaining receipt horizon. It charges failed transactions and both pool and network fees. Unsold DAI gets no credit toward spendable cash. It tests the native pool and half sale depth separately, retaining the 50 bp signed haircut and 5% sale impact limit. The forecast assumes a profitable first whole-lot sale followed by freshly confirmed retries. The scored positions use the existing Wait sale logic. This difference is one reason to evaluate forecasts on actual submissions.

An additional stable quote must clear the recovery floor and show positive after-fee cash at both depths even after removing the best path. A separate timing test withholds an otherwise eligible bid when a majority would go stale after weighting by observed delay and neither depth earns positive cash. Sizing reserves part of one sale fee for the estimated chance of stranded inventory. Every smaller lot must be independently qualified and preserve modeled recoveries and net proceeds.

The nearest historical patterns are sparse. Paths starting on different days can share the same later rally. A [synthetic example](../../../tests/unit/scripts/bots/smart-regime-rule.spec.ts) reproduces three profitable matches from one two-hour price event. Dropping the best path cannot remove this dependence. A future test should group by distinct recovery events, allow an explicit unknown state when support is sparse, and measure how often deferring a profitable opening makes the next one worse. No such revision was tuned on these results.

## Validation and limitations

All 3,064 paired Smart v22 controls matched across ten execution stresses, 91 sale depths and 20 intrahour schedules. The worst drawdown in the [depth sweep](summary.json) was 12.74% at 36% sale depth. In the [alternating clock tests](switch.json), which keep receipt histories separate, mean cash per scheduled daily start fell from +0.047877 to +0.032635 XOR when fast execution came first and from +0.019380 to −0.010854 XOR when slow execution came first. The accompanying [clock](clocks.json), [lifecycle](lifecycle.json), [transition](transitions.json) and [slippage](slippage.json) diagnostics remain separate from the decision.

The [chronological evaluation](validation.json) used 11 folds with 502 hours of history and an embargo of at least 24 hours. The selector chose `ruleNone` six times and v22 five times. It never chose Regime. There were 10,000 paired within-panel resamples per block length from one through four. At length two the central 95% ranges for the disjoint cash return difference versus Wait were −0.3684 to +0.0228 percentage points at full delayed depth and −0.9460 to +0.0550 at half depth. The family adjustment covered 30 policies, ten scenarios and four metrics. At block length one the adjusted cash p-values against v22 were 0.977 and 0.996 for those two scenarios. Repeated development on the same panels limits any inference about future performance.

Two full runs, two independent clock comparisons and duplicate runs of each post-score diagnostic agreed byte for byte. An independent hour-by-hour simulation matched the model on 48 synthetic paths at both depths. Tests also truncated future observations and varied pending receipts. All 55 new tests, 296 earlier strategy tests and 79 execution and receipt tests passed. Scoped ESLint and Prettier checks passed. Focused TypeScript output matched the baseline byte for byte, including 370 existing Substrate diagnostics. The type check remains unresolved. No wallet, live trading, production build or deployment was involved.

## Reproduce the development checks

Use Node 26.15 and Yarn 4.18.1 from the project root in Bash. The [frozen manifest](protocol.sha256) and earlier manifests bind 416 inputs. The runner applies the [decision patch](../../../scripts/bots/smart-regime-ledger.patch) to a private copy. A new run takes several minutes. The calibration and cash checks read archived development receipts. The idle diagnostic additionally uses subsequent books inside the same development accounts. No diagnostic is imported into the policy.

```bash
set -e
evidence=docs/reports/smart-regime
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-regime-ledger.ts "$out/replay"
node --import tsx scripts/bots/smart-regime-switch.ts > "$out/replay/switch.json"
for file in "$out"/replay/*
do
  cmp "$file" "$evidence/$(basename "$file")"
done
node --import tsx scripts/bots/smart-regime-audit.ts > "$out/regime-audit.json"
node --import tsx scripts/bots/smart-regime-accounting.ts > "$out/accounting.json"
node --import tsx scripts/bots/smart-regime-calibration.ts > "$out/calibration.json"
node --import tsx scripts/bots/smart-regime-calibration.ts --vetoes > "$out/vetoes.json"
node --import tsx scripts/bots/smart-regime-idle.ts > "$out/idle.json"
for file in "$out"/*.json
do
  cmp "$file" "$evidence/$(basename "$file")"
done
yarnfile=.yarn/releases/yarn-4.18.1.cjs
node "$yarnfile" vitest run --project unit-scripts --testTimeout=60000 tests/unit/scripts/bots/smart-{expiry,retry,wait,confirm,margin,latency,tempo,arrival}-*.spec.ts
node "$yarnfile" vitest run --project unit-scripts tests/unit/scripts/bots/smart-regime-*.spec.ts
node "$yarnfile" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
```
