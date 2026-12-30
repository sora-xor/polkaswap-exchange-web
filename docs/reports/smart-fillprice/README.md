# Can Smart forecast what a sale will actually pay?

SORA v2 · Development simulation · 22 December 2026 UTC · [Corrected](#corrections-after-independent-verification) the same day after independent verification

**Partly. Whether a signed minimum survives the next hour can be forecast better than chance, on 14 starts. Whether a lot will ever recover its costs cannot, on ten starts.** No forecast tested here supports a trade. The older absolute-level forecast accepted 4 of 137 distinct offers. With one hour per leg, which is not how today's app behaves, three missed their purchase, one stayed open and none won.

The [protocol](protocol.md) was sealed before any statistic was computed, and its amendment before any score. **That seal covers the protocol only, not the code that was scored.** The code was first hashed after the results, in `evidence.sha256`. [Exact results](summary.json), [experiment log](experiments.md). Nothing here is a policy, and no default changed.

## Why did the absolute-level forecast overstate?

Logs of DAI per XOR unless stated. Brackets are jackknife 95% intervals over starts.

| Hypothesis                                              | Verdict                       | Evidence                                                                                                                                                                                                                                                                                                                          | Starts |
| ------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -----: |
| H1 Prices do not return to earlier levels               | **Not supported**             | Most hourly movement reverses. The 24-hour variance ratio is 0.15 [0.11, 0.19] against 0.96 without reversion, and at most 0.29 in every start. How far prices return to the 502-hour mean is unclear: over 168 hours the slope is 0.09 [−0.67, 0.86] pooled and 0.55 [0.06, 1.04] averaged by start.                             |     14 |
| H2 Attractive quotes are followed by worse prices       | **Reversed**                  | After eligible offers XOR fell by 0.110 in 24 hours and 0.148 in 168, against about zero in ordinary hours (p ≤ 0.002 at best). Both fall short of [break-even](#how-far-must-the-price-fall-to-break-even), which needs 0.235, or 0.307 after one failed sale. The purchase itself survives an hour less often: 66% against 84%. |      9 |
| H3 Freshness of the quote matters                       | **Supported**                 | A quote whose book just changed is less likely to survive an hour than one unchanged for three hours or more: purchase −0.17 [−0.21, −0.12], sale −0.11 [−0.15, −0.08]. Same sign in all 14 starts, p = 0.0001.                                                                                                                   |     14 |
| H4 Offers are accepted where the forecast is most wrong | **Supported, on four offers** | The fee ceiling was overstated by 0.112 XOR for accepted offers and by 0.016 for all offers. Worse in 3 of 3 starts, but the difference is 0.055 [−0.052, 0.163].                                                                                                                                                                 |      3 |
| H5 Liquidity changes are mistaken for price             | **Immaterial**                | The depth part of the error is 0.0001 [−0.0014, 0.0017]. The sealed 10% rule reads "material". **I overruled that reading after seeing the result**, because the total error it divides by is almost zero.                                                                                                                        |      9 |
| H6 Own and peer impact                                  | **Own: material. Peers: not** | Own impact at the best exit costs 0.034 at half depth. The forecast already includes it, so it does not explain the overstatement. Peer impact averages 0.005 to 0.008.                                                                                                                                                           |  9 / 7 |

**The level premise was not the main problem.** At eligible offers the price stood 0.146 above its earlier average, and it then fell by 0.147 more than the historical paths did. The average error in log proceeds is −0.001 [−0.076, 0.074]. What failed was the timing: the good prices were often gone an hour later.

**How strong is the H2 result?** The sealed test gave p = 0.0005, the smallest value that its 2,000 draws can give. All nine starts agree in sign, but a sign test on nine starts cannot go below 1/512. Read it as p ≤ 0.002 at best.

### How far must the price fall to break even?

| Fall needed, 1.18 XOR lot, half depth | Without the trade's own price impact |   With it, 65 XOR pool |
| ------------------------------------- | -----------------------------------: | ---------------------: |
| Purchase and sale, two charges        |                   16.36% (log 0.179) | **20.98% (log 0.235)** |
| After one failed sale, three charges  |                   22.01% (log 0.249) | **26.42% (log 0.307)** |

Only the second column is what a real lot needs. Pools of 75 to 81 XOR, more typical of the archived purchases, need 20.4% to 20.1%, or 25.9% to 25.6% after a failed sale. The observed average falls, 0.110 and 0.148 in logs, are further from break-even than this report first said, so **the conclusion gets stronger**. The 0.034 under H6 is the impact of the sale alone.

### How much is the one-hour assumption?

A shipped order can live at most **414 s** (30 s of preparation and a 64-block era of nominal 6 s blocks). It then expires without a fill or a charge. The delayed replay instead settles an hour later and charges a failure.

**Today's app stops even earlier.** If finality has not arrived 90 s after sending, it ends the session and sets the bot to `attention`, even when the order fills later (`src/features/bot-trading/live.ts:1152`). All results here that keep trading after an order takes more than 90 s, including every one-hour result, need the change proposed in the [lifetime study](../smart-lifetime/README.md). **They are not results for today's app.**

| Overstated fee ceiling, XOR per order | All 137 offers, 9 starts | 4 accepted offers, 3 starts |
| ------------------------------------- | -----------------------: | --------------------------: |
| Forecast minus one-hour replay        |    0.016 [−0.013, 0.045] |        0.112 [0.074, 0.151] |
| Left with instant settlement          |   −0.008 [−0.050, 0.034] |        0.086 [0.011, 0.160] |
| From waiting an hour to fill          |     0.019 [0.004, 0.035] |       0.026 [−0.087, 0.139] |
| From charging failures                |    0.005 [−0.006, 0.016] |                       0.000 |

- **All offers: mainly a simulator artefact.** With instant settlement the forecast no longer overstates.
- **Accepted offers: mainly the forecast.** About three quarters remains. The archived July 22 hour agrees: 0.048 of its 0.085 XOR gap is present with mixed delays, and 0.037 comes from the one-hour delay.
- In the archived reference only **49 of 2,290 orders** waited an hour. They produced all 14 failures, 34% of the 41 that settled. The other 2,241 never crossed an hourly book, so they were never exposed to a price change.

| 137 offers, half depth                      | One hour, failures charged (simulator only) | One hour, failures free (**needs the proposed app change**) | Instant |
| ------------------------------------------- | ------------------------------------------: | ----------------------------------------------------------: | ------: |
| Missed purchases                            |                                          33 |                                                          33 |       0 |
| Still open at expiry                        |                                          90 |                                                          78 |      30 |
| Ahead in both currencies                    |                                           3 |                                                          16 |      51 |
| Net XOR per offer hour, unsold lots at zero |                                      −0.490 |                                                      −0.337 |  −0.147 |

With the proposed change, a real order should lie between the first and last columns. **These data cannot say where.** The columns do not bracket today's app: after a late purchase it stops, and can leave a lot unsold that both one-hour columns would sell.

- Hourly books show no change in 58% [48%, 68%] of hours. An order quoted at the hour and included within 414 s therefore keeps its minimum with a chance between 58% and 100%. That is the chance that the order fills, not that the app is still trading afterwards.
- The quarter-hour tape covers one start only and narrows that to between 92% and 100%.
- Slower blocks lengthen the window. At the 6.8 s per block seen from 12 to 15 November it would be about 465 s. Both ranges hold for any window shorter than their grid step, so they do not change.
- Neither grid sees inside the window. The bounds assume that a pool which moved does not return to exactly the same reserves.

## Does any forecaster show skill?

Walk-forward Brier scores, equal weight per start, lower is better. Proceeds use the pinball loss of the best executable amount as a share of the purchase.

| Forecast            | Purchase survives 1 h | Sale survives 1 h | Lot covers two charges | Best proceeds |
| ------------------- | --------------------: | ----------------: | ---------------------: | ------------: |
| Constant 0.5        |                0.2500 |            0.2500 |                 0.2500 |             — |
| Base rate           |                0.1700 |            0.1777 |                 0.2129 |        0.0457 |
| Base rate by time   |                0.1705 |            0.1779 |                 0.2113 |             — |
| No change           |                     — |                 — |                      — |        0.0844 |
| Walk (martingale)   |                0.1582 |            0.1652 |                 0.2808 |        0.0970 |
| Reversion           |                0.1581 |            0.1679 |                 0.2024 |        0.0444 |
| State               |            **0.1533** |        **0.1623** |                 0.3067 |        0.1065 |
| Calibrated          |                0.1559 |            0.1641 |                 0.1909 |             — |
| Old: absolute level |                0.1587 |            0.1650 |             **0.1551** |        0.0424 |
| Old: relative move  |                0.1587 |            0.1650 |                 0.1601 |    **0.0398** |
| Starts / quotes     |            14 / 4,690 |        14 / 4,690 |               10 / 520 |      10 / 520 |

The sealed criterion asks for a better score than every baseline, after deleting any start or adjacent pair, with p at most 0.0042.

- **Purchase survival: demonstrated** for the calibrated form. It beats the walk in 11 of 14 starts (p = 0.0021) and the base rate in 13. State has the best score but is only suggestive against the walk (p = 0.028).
- **Sale survival: suggestive** for the calibrated form (p = 0.0045 against the walk). It passes on the logarithmic score only.
- **Lot covers its charges: none.** Calibrated gains 0.022 over the base rate, but loses that lead when one adjacent pair is removed. The old level model scores best and is not significant either (p = 0.11).
- **Best proceeds: none.** No form reliably beats historical quantiles.

The walk fails on long horizons because it lets hourly noise accumulate, and most of that noise reverses. In its largest group of forecasts it gave 0.69 where 0.31 happened.

These panels have been reused for many experiments. This is evidence of skill on development data, not predictive validation.

### Would better forecasts have changed the trades?

With only the forecast replaced, the sealed acceptance rule took **none of the 137 offers** under the walk, reversion, state, calibrated or relative forecast. The absolute-level rule took four: three misses, one open lot, −0.058 XOR per eligible offer hour. With instant settlement the same four all gained XOR and two won in both currencies, but none would have survived one more charge. Among the cut-offs from 0.5 to 0.9, the only positive averages (at most +0.010 XOR) come from **one start**, 2 December.

## What a policy agent should call

```ts
const signal = observe(history, quote); // 502 completed hours, then the current pool
const params = fitParams(segments, samples, label); // refit per start, expired samples only
purchaseSurvival(signal, params, 'calibrated'); // signed DAI minimum survives one hour
saleSurvival(signal, params, 'calibrated'); // signed XOR minimum survives one hour
eraSurvival(signal, params, 'walk'); // { low, high: 1 } inside the era, nominally 414 s
entryForecast({ history, quote, gross, hours, depth, profile, targets, params, form, label });
```

All are in `scripts/bots/smart-fillprice-model.ts`. Amounts are integer base units. **Do not gate a trade on the passage odds or proceeds quantiles of `entryForecast`**, because they showed no skill. Use `eraSurvival` as a range, never as a midpoint. It says nothing about the app's 90 s stop.

## Limits

- Fourteen starts, ten approved, nine with offers. The four accepted offers cannot support a conclusion alone.
- The entry rule was developed on these panels, so the favourable H2 result may be flattered.
- Offers are counted in three ways: 137 distinct offers of an unused wallet in 97 hours are replayed, H2 uses all 107 hours with an offer, and the reference signed 51 of the 137. The hazard study's 150 uses another filter. Do not compare rates across them.
- Unsold DAI counts as zero in net XOR. That understates its value and never books it as profit.
- Two sealed readings proved poor. The H5 ratio was overruled after the result, as described above. The slope of the later move on the level premise (−0.63) was to be read against zero, but paths without reversion already give −0.50 [−0.81, −0.18], so it is not used as evidence.
- Persistent impact gave identical results for isolated lots, because no sale was signed before the reserves next changed.

**What would settle it:** reserves recorded at every block, or at least every minute, around hourly decisions. That would replace the 58–100% range with a measurement. It is the largest open uncertainty in these results.

## Corrections after independent verification

22 December 2026, in answer to [verification.md](../smart-viability/verification.md). Old and new wording with reasons are in the [experiment log](experiments.md#response-to-independent-verification). No score, frozen decision or number in `summary.json` changed.

| Finding                   | What was wrong or missing                                                                              | What changed                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5                         | The app ends the session 90 s after sending, even if the order fills later. The report did not say so. | Stated in the summary, beside both one-hour columns, under the survival range and beside `eraSurvival`. The claim that a real order lies between the columns now needs the proposed app change. |
| 6                         | The fall needed to break even left out the trade's own price impact.                                   | 0.179 and 0.249 became 0.235 and 0.307. Both definitions are shown. The conclusion gets stronger.                                                                                               |
| 14                        | The seal was not described precisely.                                                                  | It covers the protocol, not the scored code. The sealed H5 reading was overruled after the result.                                                                                              |
| 21                        | p = 0.0005 was the smallest value that the draws allow.                                                | Now p ≤ 0.002 at best.                                                                                                                                                                          |
| Table of differing values | Offer counts and the failure rate had no stated basis.                                                 | Three offer counts are named. The 14 failures are 34% of the 41 one-hour orders that settled.                                                                                                   |
| 16                        | 414 s assumes 6 s blocks.                                                                              | Marked as nominal, about 465 s at the block time seen in November. The ranges do not change.                                                                                                    |

**The access log of the original scored runs was not kept**, so the audit could not check the claim that they read nothing protected. The first scored runs also came before the guard was in use. The unchanged report was therefore run again under the guard. It gave the same `summary.json` byte for byte, and [its log](guard-access-report.log) contains no protected data path. That supports the claim for this code, but it does not replace the lost log.

## Reproduce

```sh
SMART_GUARD_LOG=/tmp/fillprice-access.log \
  sandbox-exec -D REPO="$PWD" -f scripts/bots/smart-viability-guard.sb \
  node --import ./scripts/bots/smart-viability-guard.mjs --import tsx \
  scripts/bots/smart-fillprice-report.ts > summary.json

for name in stats model labels economics data diagnosis lifetime followup evaluate report; do
  NODE_OPTIONS="--import=$PWD/scripts/bots/smart-viability-guard.mjs" node node_modules/vitest/vitest.mjs \
    run --project unit-scripts tests/unit/scripts/bots/smart-fillprice-$name.spec.ts
done
shasum -a 256 -c docs/reports/smart-fillprice/evidence.sha256
```
