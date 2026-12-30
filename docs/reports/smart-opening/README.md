# How much XOR can Smart risk on the first buy?

SORA v2 · XOR/DAI · Historical development study · December 18, 2026

**Keep Smart v22 in place.** The new opening limit had no incremental effect on the original comparisons. The candidate passed six of eight [predeclared checks](protocol.md). Worst drawdown stayed at 6.83% with a one-hour delay and 15.14% with both a one-hour delay and half sale liquidity. Those ties fail both required drawdown improvements.

This work ran offline. The holdout and its metadata were untouched. No wallet, live order, saved permission or website changed.

## What the opening check does

The [sizing calculation](../../../scripts/bots/smart-opening-size.ts) asks whether a profitable whole-position sale could still fit inside the 5% impact limit after one missed exit. It uses the current buy quote, trailing price changes and approved fees. The first order cannot observe its own inclusion delay or the subsequent sale pool. A favorable price change during that delay may deliver more DAI than expected, leaving a larger position to sell.

The [derivation](protocol.md) bounds the DAI inventory H following a delayed purchase. The available reserve product K is computed at half depth. G is the gross XOR required to recover principal, the buy fee, a failed sale fee, the final sale fee and one base unit of surplus after pool charges and the signed haircut. With r the price fraction remaining after the larger of the existing delay and two-hour tail estimates, the condition is

```text
K ≥ H G (361/r + 19/√r)
```

At 5% impact, a reserve of 19 H DAI is the smallest that can take H in one sale. A constant-product price reversal increases the required reserve at the retry to at least 19 H / √r. Even the most favorable retry book must cover G. This is an optimistic feasibility check. It cannot predict whether that book will occur or a signed sale will settle.

The code checks the sign before squaring and uses integer arithmetic throughout. Both H and G increase or stay constant as principal rises. Binary search finds the largest valid v22 grid amount up to the original proposal. An uneconomic principal or zero signed inventory cancels the proposal. The original fee reserve, 87.2% cash floor after buying, price and impact checks, and staged sales still apply. The [ledger patch](../../../scripts/bots/smart-opening-ledger.patch) leaves the [previous candidate's](../smart-speed/README.md) repeat sizes and prompt sale submissions intact.

[Cartea, Drissi and Monga](https://arxiv.org/abs/2307.03499) examine execution costs and price risk in constant-product markets. [Bergault, Hafsi and Sánchez-Betancourt](https://arxiv.org/abs/2602.10798) model trading with stochastic delays. The inventory and retry bounds here are specific to this experiment. These papers provide no evidence of future returns on this pair.

## Original comparison

Each of 14 separate two-week opportunities started with 10 XOR, including a 2 XOR network fee reserve. Four refused launches stayed in cash at zero change. Mean spendable XOR excludes unsold DAI. The marked change also credits conservatively executable proceeds. Worst drawdown is measured from each session's marked peak. Each attempt, including a failure, cost 0.100020612589707326 XOR. The pool charged 0.6% on buys and 0.600000000000000018% on sales. The signed tolerance and default simulated haircut were both 50 bp.

Each cell gives **v22 → candidate**. The previous candidate and the new opening rule produced identical terminal outcomes on all 3,064 [paired comparisons](grants.csv). All differences below therefore come from the earlier repeat policy.

| Execution                              |         Mean cash XOR |       Mean marked XOR | Paid failures |   Fills |  Open |  Worst drawdown |
| -------------------------------------- | --------------------: | --------------------: | ------------: | ------: | ----: | --------------: |
| Immediate                              | +0.281788 → +0.281788 | +0.281788 → +0.281788 |         0 → 0 | 38 → 38 | 0 → 0 |   4.21% → 4.21% |
| One hour late                          | −0.271733 → −0.264588 | −0.063697 → −0.056553 |       13 → 12 | 11 → 11 | 3 → 3 |   6.83% → 6.83% |
| One hour late with half sale liquidity | −0.279918 → −0.265629 | −0.075679 → −0.061390 |       13 → 11 | 11 → 11 | 3 → 3 | 15.14% → 15.14% |
| Alternating fast and slow days         | +0.022680 → +0.022680 | +0.162057 → +0.162057 |         6 → 6 | 28 → 28 | 2 → 2 |   6.83% → 6.83% |
| One hour late with 25 bp fill haircut  | −0.080314 → −0.073169 | −0.014535 → −0.007391 |       11 → 10 | 13 → 13 | 1 → 1 |   6.84% → 6.84% |

None of the ten accepted sessions in these scenarios was idle or pending. On the March 22 start the same 1.075 XOR initial purchase went through. Both delayed sales failed. At half depth the remaining DAI temporarily received zero liquidation credit. Removing March leaves the same worst drawdowns for all three policies of 6.77% with delay alone and 6.66% with half depth too.

**Latest archived fortnight, December 2 at 07:00 through December 16 at 06:00 UTC.** All three policies earned +0.763862 XOR on six immediate fills with 2.55% drawdown. Delayed results were +0.366533 XOR. With delay and half depth v22 earned +0.342141 XOR and both offline candidates earned +0.442161 XOR. One failed repeat fee accounts for the difference.

The [ten changing clocks](clocks.json) and [337 one-way speed changes](transitions.json) also reproduced the previous results. Both candidates filled all 11 eligible sales exactly at acceleration and all 360 at or after it. These are repeated schedules. Compared with v22, both candidates saved 107 failures, gave up 52 fills and averaged 0.000237 less spendable XOR per opportunity across the 337 schedules.

## Additional test with thinner liquidity visible at entry

The original depth shocks affect sales. After seeing the primary result I added a [separate diagnostic](visible-depth.md) where the executable pool was already smaller before the first buy. All three policies used the same 91 depth levels from 10% through 100%, with immediate or delayed inclusion and with or without a further 50% sale shock. The [script](../../../scripts/bots/smart-opening-depth.ts) kept the original launch decision and reviewed impact limit. The first attempt stopped before scoring because the rounded reserves and original exact closes disagreed. Recomputing the closes from the rounded reserves preserves the ledger check. Rounding can also slightly change the simulated DAI lot cap derived from the launch close. The four 100% endpoints matched all original results.

Across [15,288 simulated outcomes](visible.csv), the original opening check and its predecessor had identical first submissions and outcomes. Only the two offline candidates record first submission size and time. In each condition the 1,274 depth and session combinations included 364 refusals, 594 idle accepted starts and 316 active starts. The comparison also tied after excluding March or restricting to those active starts.

| Condition                            | v22 mean cash XOR | Both offline candidates | Fills v22 → candidates |  Failures |    Open | Worst drawdown |
| ------------------------------------ | ----------------: | ----------------------: | ---------------------: | --------: | ------: | -------------: |
| Immediate                            |         +0.038034 |               +0.038034 |              825 → 825 |     0 → 0 | 11 → 11 |          7.17% |
| Immediate with additional sale shock |         +0.017479 |               +0.017479 |              759 → 759 |     0 → 0 | 13 → 13 |          7.25% |
| Delayed                              |         −0.082490 |               −0.081431 |              236 → 234 | 314 → 298 | 74 → 74 |          7.17% |
| Delayed with additional sale shock   |         −0.086360 |               −0.085535 |              241 → 231 | 293 → 276 | 77 → 77 |         15.14% |

The existing entry checks already excluded many thin books. The capacity test can bind on synthetic quotes but added no protection to the submitted trades here.

## Separate sensitivity to a failed sale in the loss budget

After the first study I specified [one additional diagnostic](loss.md). It keeps the original capacity limit and asks what happens if Smart reserves for a failed sale inside v22's existing 4.78% opening shock allowance. This was a second look at familiar observations. No parameters were optimized and neither result qualifies for deployment.

The [loss calculation](../../../scripts/bots/smart-opening-loss.ts) prices the signed minimum inventory against half the current pool, with the remaining XOR reserve reduced by the larger of the delay and tail estimates. Subtract the principal and three network fees for the buy, a failed sale and a fresh successful sale. The hypothetical remaining equity must cover at least 95.22% of peak equity. A later blocked sale can still lose more. The search uses monotonicity of the sale proceeds to skip impossible sizes. It does not assume that rounded loss increases at every step.

**Three of eight checks passed.** Immediate worst drawdown fell, but many profitable openings disappeared. Both required drawdown improvements under delay failed again. Each cell below compares v22 with this separate calculation. Its [outputs](loss/summary.json) use the same schema inside the `loss/` directory.

| Condition                              |         Mean cash XOR |       Mean marked XOR |   Fills | Paid failures |  Worst drawdown |
| -------------------------------------- | --------------------: | --------------------: | ------: | ------------: | --------------: |
| Immediate                              | +0.281788 → +0.097698 | +0.281788 → +0.097698 | 38 → 16 |         0 → 0 |   4.21% → 2.67% |
| One hour late                          | −0.271733 → −0.265254 | −0.063697 → −0.057219 |  11 → 5 |        13 → 6 |   6.83% → 6.83% |
| One hour late with half sale liquidity | −0.279918 → −0.259852 | −0.075679 → −0.055613 |  11 → 5 |        13 → 5 | 15.14% → 15.14% |
| Alternating fast and slow days         | +0.022680 → −0.128147 | +0.162057 → +0.011230 | 28 → 12 |         6 → 4 |   6.83% → 6.83% |
| One hour late with 25 bp fill haircut  | −0.080314 → −0.075511 | −0.014535 → −0.009733 |  13 → 7 |        11 → 4 |   6.84% → 6.84% |

The [first submissions](loss/fills.json) explain the tradeoff. Five of ten accepted sessions went idle. Four retained the original purchase. The August 23 opening fell from 1.179921875 to 1.10703125 XOR, with ordinary cash gain falling from 0.41292 to 0.18357 XOR. Ordinary fees fell from 4.116599 to 1.730266 XOR, and joint-stress fees from 2.487331 to 1.038019 XOR. Both sustained-delay tests still ended with three open positions. No swaps remained pending on the primary calendar.

- **Same active starts.** Among the five sessions where both offline candidates traded, the stricter opening budget saved zero additional failures or net XOR under either sustained-delay test. It lost an average 0.045870 XOR with immediate execution. The entire reduction from 11 to 5 joint-stress failures against the previous candidate came from inactivity. The other two failures saved versus v22 came from the previous repeat policy.
- **March 22.** The trailing two-hour tail estimate was 7.35% and the delay estimate was 1.11%. The stressed sale credited 0.919561 XOR before network fees. The 1.075 XOR purchase and three fees implied a projected loss of 0.455501 XOR, inside the 0.478 XOR allowance. Later, liquidation became unavailable. The peak-to-trough loss reached 1.537960 XOR. The scenario assumed a sale remained possible. Removing March lowers joint worst drawdown from 6.66% for v22 to 5.85% for this diagnostic, with six fewer failures versus the previous candidate, again from idle starts.
- **Broader sensitivity.** All 20 recent timing cases tied v22 on cash, marks and worst drawdown. The latest fortnight remained unchanged versus the previous candidate. Across 91 sale depths, worst drawdown was lower at 64 and tied at 27, while cash fell at 71. Across the 337 speed changes, all five remaining eligible exits at acceleration filled. Mean cash fell to −0.080588 XOR, with 3,107 fills and 1,078 failures. The previous candidate had 11 such exits, 6,787 fills and 2,114 failures. The ten alternating schedules averaged −0.066910 XOR versus −0.029464 previously.

## Limits of the evidence

The development panels span March 1 through September 20 and November 4 through December 16, 2026. The four chronological outer dates use a 502-hour lookback, a 336-hour session and a 24-hour embargo. No fitting used these dates. Ordinary mean cash tied v22 at +0.378752 XOR for the primary candidate and fell to +0.245023 for the extra loss check. The [summary](summary.json) and [sensitivity summary](loss/summary.json) retain the full results.

Among 177 overlapping daily starts, 117 were accepted. The loss check added 45 idle starts, cut ordinary fills from 456 to 196 and introduced six ordinary losing round trips. Ordinary mean cash fell on all 14 calendar alignments. With delay and half depth it improved on 13 alignments. Among the 72 starts active in both offline candidates, the extra check saved four failures and gained 0.000479 XOR per start under joint stress, but saved four failures and lost 0.000608 XOR under delay alone.

Paired moving-block resampling within panels used seed 20261218 and 10,000 draws per block length from one to four. For the additional loss check versus v22, the middle 95% of differences in mean marked XOR at length two were [−0.42752, −0.01776] for immediate execution, [−0.04177, +0.04136] for sustained delay and [−0.02462, +0.05670] under joint stress. The single recent observation stays fixed. Repeated use of the same history and overlap between schedules limit inference.

The unresolved risk is a loss of executable value between the first missed sale and a later attempt. Neither a feasible retry at some price nor a single stressed resale price captures that event. Reducing the size of every opening to pay for a failure sacrificed substantial ordinary earnings without preventing it.

## Reproduce locally

From the repository root use Node 26, Git and the pinned Yarn release in Bash or Zsh. The programs build temporary copies of the ledger, use the archived development panels only and refuse to overwrite results.

```sh
evidence=docs/reports/smart-opening
shasum -a 256 -c "$evidence/evidence.sha256" || exit 1
out=$(mktemp -d)
node --import tsx scripts/bots/smart-opening-ledger.ts "$out/main" || exit 1
node --import tsx scripts/bots/smart-opening-depth.ts "$out/visible.csv" || exit 1
node --import tsx scripts/bots/smart-opening-loss-study.ts "$out/loss" || exit 1
cmp "$out/visible.csv" "$evidence/visible.csv" || exit 1
for f in grants.csv fills.json summary.json audit.json clocks.json transitions.json
do
  cmp "$out/main/$f" "$evidence/$f" || exit 1
  cmp "$out/loss/$f" "$evidence/loss/$f" || exit 1
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
  tests/unit/scripts/bots/smart-opening-*.spec.ts \
  tests/unit/scripts/bots/smart-speed-*.spec.ts \
  tests/unit/scripts/bots/smart-continuation-*.spec.ts \
  tests/unit/scripts/bots/smart-opportunity-*.spec.ts \
  tests/unit/scripts/bots/smart-cadence-*.spec.ts \
  tests/unit/scripts/bots/smart-capacity*.spec.ts \
  tests/unit/scripts/bots/smart-execution-{capacity,rule,recovery,metrics}.spec.ts \
  tests/unit/scripts/bots/smart-validation-{bootstrap,folds,statistics,replay,stability}.spec.ts
```

All 13 output files reproduced byte for byte. All 197 focused tests in 38 suites passed, including exhaustive sizing comparisons on 392 synthetic books. Truncating history, changing later prices, accelerating inclusion and injecting a failure left the initial decision unchanged. Independent tests reconcile receipts, fees, reversed sale branches, first orders and controls. ESLint and Prettier passed. Both targeted TypeScript checks reproduced the existing 370 diagnostics in `src/lib/substrate` byte for byte. Type checking remains unresolved.
