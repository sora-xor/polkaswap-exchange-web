# Smart XOR/DAI recovery before expiry

SORA v2 · December 19, 2026 · Development study

**Keep the candidate offline.** Using the time left before expiry improved spendable XOR slightly under both sustained delays. It did not increase fills or reduce idle approvals. One-hour delayed drawdown improved from 5.93% to 5.82% at full depth and stayed at 6.66% at half depth. The new candidate failed the [promotion checks](scorecard.json). No changes were made to production or wallets. The holdout and its metadata were left untouched.

## After-fee results

The reference is [Wait](../smart-wait/README.md), the last stronger research rule before the [24-hour retry experiment](../smart-retry/README.md). The [complete comparison](comparison.json) also reports Margin, Retry and Smart v22. Each 336-hour account starts with 10 XOR including a 2 XOR fee budget. A fill is an executed purchase or sale. Idle counts approvals with no submission. Cash is mean spendable XOR change per scheduled account after fees. Marked change also credits a conservative value for unsold DAI. Refusals stay in cash with zero change.

### Fourteen disjoint starts

Ten were approved. Four approvals stayed idle in every row. All three comparisons changed cash in only one of 14 accounts.

| Execution                      | Rule   | Fills | Paid failures | Unsold | Mean cash XOR | Mean marked XOR | Worst drawdown |
| ------------------------------ | ------ | ----: | ------------: | -----: | ------------: | --------------: | -------------: |
| Immediate                      | Wait   |    24 |             0 |      0 |     +0.133556 |       +0.133556 |          4.21% |
| Immediate                      | Expiry |    24 |             0 |      0 |     +0.133062 |       +0.133062 |          4.21% |
| One hour late                  | Wait   |     9 |             3 |      1 |     −0.054770 |       +0.013888 |          5.93% |
| One hour late                  | Expiry |     9 |             3 |      1 |     −0.053001 |       +0.013870 |          5.82% |
| One hour late, half sale depth | Wait   |     9 |             6 |      1 |     −0.049145 |       +0.018563 |          6.66% |
| One hour late, half sale depth | Expiry |     9 |             6 |      1 |     −0.047376 |       +0.018589 |          6.66% |

### Overlapping daily starts

There were 177 scheduled starts, 117 approvals and 60 refusals. These accounts share market events. Counts show how widely a decision affected the replay. Adding their changes together does not measure one account's return.

| Execution                      | Rule   | Fills | Idle | Paid failures | Unsold | Mean cash XOR | Mean marked XOR | Worst drawdown |
| ------------------------------ | ------ | ----: | ---: | ------------: | -----: | ------------: | --------------: | -------------: |
| Immediate                      | Wait   |   264 |   52 |             0 |      0 |     +0.116945 |       +0.116945 |          4.21% |
| Immediate                      | Expiry |   264 |   52 |             0 |      0 |     +0.116600 |       +0.116600 |          4.21% |
| One hour late                  | Wait   |    93 |   55 |            24 |      9 |     −0.038739 |       +0.006544 |          5.93% |
| One hour late                  | Expiry |    93 |   55 |            25 |      9 |     −0.037611 |       +0.006485 |          5.82% |
| One hour late, half sale depth | Wait   |    87 |   55 |            68 |     15 |     −0.083807 |       −0.005691 |          6.66% |
| One hour late, half sale depth | Expiry |    87 |   55 |            67 |     15 |     −0.082131 |       −0.005174 |          6.66% |

Under full-depth delay, nine starts improved cash, one deteriorated and 167 tied. At half depth ten improved and 167 tied. With immediate execution nine deteriorated and 168 tied. Both strategies had six losing round trips under half-depth delay and none under the other two conditions.

The latest complete development interval ran from December 2 at 07:00 through December 16 at 06:00 UTC. Both rules produced six immediate fills and +0.763862 XOR, two delayed fills and +0.466554 XOR, and two delayed half-depth fills and +0.442161 XOR. No failures or remaining inventory occurred in that interval.

## Where the additional cash came from

**Earnings from closed trades did not improve on the disjoint starts under either delay.** Both cash improvements came from leaving 0.024765625 XOR out of one unsold position. The [accounting audit](accounting.json) reconciles spendable change against completed trades, principal still in DAI, fees attached to open positions and fees without a purchase. Pool fees are already in the receipts.

| Across 177 paired starts       | Additional XOR earned on closed positions | Less principal in open positions | Change in spendable XOR | Change per start |
| ------------------------------ | ----------------------------------------: | -------------------------------: | ----------------------: | ---------------: |
| Immediate                      |                                 −0.061164 |                                0 |               −0.061164 |        −0.000346 |
| One hour late                  |                                 −0.023194 |                        +0.222891 |               +0.199697 |        +0.001128 |
| One hour late, half sale depth |                                 +0.073833 |                        +0.222891 |               +0.296724 |        +0.001676 |

Only two opening hours explain the differences in the main daily comparisons.

- **June 30 at 23:00 UTC.** Nine starts shared the smaller bid, reduced from 1.025 to 1.000234375 XOR. The disjoint account had no profitable recovery on any of 237 modeled half-depth windows for either size. The comparison allowed a smaller purchase even though neither cleared. Both positions remained unsold under delay. With immediate execution the original, larger bid earned more. Removing this opening hour leaves the delayed cash difference at −0.023194 XOR at full depth and +0.073833 at half depth.
- **July 25 at 03:00 UTC.** One start supplied the only change in earnings on delayed completed trades. At full depth, the model deferred a sale that would have settled. The next sale failed and a later retry closed for +0.051257 XOR versus +0.074451. At half depth it deferred a sale that would have failed, closing for +0.100352 versus +0.026518. Removing this start eliminates both changes in paid failures. The [receipts and decisions](fills.json) preserve each quote, fee and outcome.

Of 62 delayed opening submissions at each depth, 49 proposed a reduction, 46 had a qualifying smaller price and nine adopted it. The new support test admitted no additional bids in the three main scenarios. Each delay still had 11 failed first bids, all at three shared quote hours. The first-sale rule advanced no sale and deferred one per delayed scenario. Neither deferral occurred in the disjoint calendar.

## Recovery before expiry

The [episode audit](expiry-audit.json) starts the clock at the first paid sale failure of each position. A recovery requires a full sale covering principal and all network fees, including failed attempts. An exit at a loss ends exposure. A position open at expiry accrues time through the cutoff, with later outcomes unknown.

| Half-depth delay, time left at first failed sale | Episodes | Recovered | Closed at a loss | Open at expiry | Exposed hours |
| ------------------------------------------------ | -------: | --------: | ---------------: | -------------: | ------------: |
| Up to 24 hours                                   |        0 |         0 |                0 |              0 |             0 |
| 25 to 72 hours                                   |        2 |         0 |                1 |              1 |           118 |
| 73 to 168 hours                                  |       11 |         2 |                3 |              6 |         1,311 |
| More than 168 hours                              |       18 |        13 |                0 |              5 |         3,068 |
| **Total**                                        |   **31** |    **15** |            **4** |         **12** |     **4,497** |

Under half-depth delay, exposure fell four hours from 4,501. The longer group recovered more often, but its 18 episodes share market events. These observations do not establish a safe minimum time to trade. The other three of 15 unsold positions had no paid sale failure. At full depth exposure rose from 1,696 to 1,699 hours. Across disjoint starts both measures tied Wait at 384 and 235 hours respectively.

The retrospective [opportunity check](calibration.json) priced the whole lot independently at every remaining hour after a failed sale. At half depth, 68 hours could not accept a new order in time. Another 3,248 were uneconomic even excluding previous failed sale charges. Those charges erased the margin in 1,145 more hours. Of 36 economically viable quotes, 21 would have gone stale at inclusion and the bot took all 15 that could settle. No hours were blocked solely by the sale impact limit or fee budget. Earlier first-exit decisions still had consequences for later inventory.

### How accurate were the forecasts?

The opening model conditions on a filled bid. The 51 delayed first fills in each scenario represented only 11 distinct quote hours. For the event of nonnegative closure before expiry, an open position at expiry counts as a miss. The Brier score averages squared probability errors, with lower values better. The second weighting gives each distinct opening quote hour equal weight. It changes the contribution of duplicated starts without creating independent observations.

| Delay and weighting       | Forecast recovery | Observed recovery | Brier score |
| ------------------------- | ----------------: | ----------------: | ----------: |
| Full depth, by start      |            62.90% |            82.35% |      0.1255 |
| Full depth, by quote hour |            74.72% |            90.91% |      0.0880 |
| Half depth, by start      |            69.12% |            58.82% |      0.1791 |
| Half depth, by quote hour |            75.40% |            75.95% |      0.1228 |

The near agreement for the equally weighted half-depth average conceals sizable individual errors. On the five disjoint half-depth first fills the score was 0.2744. Among the 31 overlapping half-depth positions with an actual failed sale, the hypothetical early-failure branch averaged 38.65% recovery against 48.39% observed. This is a stress comparison over four distinct opening hours. The projected failure happens at hour three, while the observed failure can happen at any hour.

## How the rule works

The [protocol](protocol.md) fixes one candidate. It starts from Wait's order and price checks and keeps the 87.2% reserve protection, 5% exit impact ceiling and 50 bp signed haircut. Market data and hypothetical receipts used in post-score diagnostics are separate from decision inputs.

The [recovery model](../../../scripts/bots/smart-expiry-model.ts) asks when a whole sale could first return more than the lot cost and every network fee. It uses all complete windows of the remaining term in the preceding 502 books and repeats the calculation at half sale depth. For each window it follows the first qualifying quote. A stale receipt adds a fee, leaves the tokens in inventory and requires two fresh profitable readings before a retry. A backwards index finds the next qualifying sale for each accumulated fee amount. The signed minimum stays fixed. A position with no recovery at the last observable receipt contributes its cash debit and its capped duration.

The [sizing and first-sale rules](../../../scripts/bots/smart-expiry-rule.ts) use these estimates at two different moments.

- **Before a purchase**, condition on receiving the minimum DAI. Estimate the fraction of half-depth paths that fail to recover after paying for an unsuccessful first sale. Multiply this fraction by one sale fee and the predicted lag in hours. Reduce the original principal by this reserve before grid rounding. Reprice the smaller lot and require no worse cash, recovery count, failures or time in each of the four comparisons. A separate route for an otherwise unsupported stable bid requires positive cash after deleting the best origin and majority recovery in each comparison. Existing price vetoes remain in force.
- **Before the first sale**, estimate the chance that the signature will go stale using responses to similar historical quote changes and measured delay. Compare the signed gain or failed-sale continuation with waiting for a fresh quote. Require the advantage to survive deletion of its best contributing origin at both depths. The policy can defer once per lot. Advancing requires a profitable nondecreasing pair. Subsequent attempts, staged sales, protective exits and the final six hours retain Wait's rules.

These historical windows overlap. They measure how often an opportunity occurred at earlier absolute reserve levels. Prices and depth may never return to those levels. A guaranteed minimum purchase is a conservative lot estimate, while a real receipt can exceed it and make the sale impact constraint more binding. The hypothetical first failure occurs at a fixed early time. Actual first sales can occur much later. The proxy assumes one-hour settlement for future attempts and omits staged and protective exits. The account replay retains those paths.

## Validation and limitations

The policy and scoring sources were hashed before the two runs. No tuning followed scoring. All 3,064 Smart v22 controls matched. The [chronological validation](validation.json) used 11 folds with 502 hours of lookback and at least a 24-hour embargo. The selector picked ruleNone six times and v22 five times. It never selected Expiry. Paired within-panel resampling used 10,000 draws for each block length from one to four. At block length two both delayed disjoint cash return differences had a central 95% range from zero to +0.0531 percentage points of starting capital. With 29 policies, ten scenarios and four outcomes, the family-adjusted cash p-values against v22 at block length one were 0.913 at full delayed depth and 0.879 at half depth. Repeated use of these development panels limits inference. No future profit or drawdown limit is established.

In the [speed-switch test](switch.json), alternating grants starting slow raised failed orders from nine to ten with unchanged fills. Starting fast kept the same fills and failures. In the separate [stress replay](summary.json), the one-hour delay with a 25 bp settlement haircut reduced disjoint fills from ten to nine and raised worst drawdown from 3.46% to 5.83%. Across 91 immediate sale depths, mean cash fell at 74 and rose at 17. The worst drawdown was unchanged at each depth and reached 12.80% in the sweep. All 20 intrahour comparisons matched Wait.

**Boundary discrepancy.** For an exit without a prior quote, the protocol describes all eligible historical signatures. The frozen implementation still requires a preceding book, so it uses 500 of 501 eligible pairs on the two affected main delayed decisions. The [post-score check](boundary.json) included the missing pair independently. Both December 2 orders still submitted. The scored implementation is unchanged. This sensitivity check covers the two main delayed scenarios only.

## Local verification

Both complete runs, both speed-switch runs and duplicate executions of all four post-score audits matched byte for byte. The indexed recovery calculation matched an independent forward scan across 48,100 synthetic branch outcomes. Prefix checks removed later books and altered pending receipts without changing the tested decisions. All 47 new tests, 249 previous strategy tests and 79 receipt tests passed. The prior strategy suite used a 60-second test timeout during parallel replay. Scoped lint and formatting passed. The focused TypeScript check reproduced all 370 existing Substrate diagnostics byte for byte, so the project type check remains unresolved. No production build, deployment or real order was attempted.

## Reproduce the development run

Use Node 26.15 and the project's Yarn 4.18.1 from the repository root in Bash. The [input manifest](protocol.sha256) binds the new rule and the prior checksums. The runner verifies 403 inputs and applies the research changes to a temporary copy. Each audit reads archived results, with the calibration and boundary audits also reading the two fixed development panels. The decision code never reads audit outcomes.

```bash
set -e
evidence=docs/reports/smart-expiry
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-expiry-ledger.ts "$out/replay"
node --import tsx scripts/bots/smart-expiry-switch.ts > "$out/replay/switch.json"
for file in "$out"/replay/*
do
  cmp "$file" "$evidence/$(basename "$file")"
done
node --import tsx scripts/bots/smart-expiry-audit.ts > "$out/expiry-audit.json"
cmp "$out/expiry-audit.json" "$evidence/expiry-audit.json"
node --import tsx scripts/bots/smart-expiry-calibration.ts > "$out/calibration.json"
cmp "$out/calibration.json" "$evidence/calibration.json"
node --import tsx scripts/bots/smart-expiry-accounting.ts > "$out/accounting.json"
cmp "$out/accounting.json" "$evidence/accounting.json"
node --import tsx scripts/bots/smart-expiry-boundary.ts > "$out/boundary.json"
cmp "$out/boundary.json" "$evidence/boundary.json"
yarnfile=.yarn/releases/yarn-4.18.1.cjs
node "$yarnfile" vitest run --project unit-scripts tests/unit/scripts/bots/smart-{expiry,retry,wait,confirm,margin,latency,tempo,arrival}-*.spec.ts
node "$yarnfile" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
```
