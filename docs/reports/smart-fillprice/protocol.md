# Can the amount a Smart sale actually receives be forecast?

SORA v2 · XOR/DAI · Development protocol · 22 December 2026 UTC

Frozen before any test statistic, label or score below was computed. At the time of freezing we had read earlier reports, inspected the loaders and counted archived offers per start (hours and sources only, no outcomes). Changes after freezing are appended as dated amendments at the end. The panels have been reused by dozens of studies. Nothing here can validate a live forecast.

## Data and units

- `cohortPanels()` only: 14 disjoint primary starts of 336 hourly books with 502 prior hourly books each (ten approved at launch), plus the quarter-hour tape of the last start. All data end 16 December 2026 at 06:00 UTC. Archived offers come from `docs/reports/smart-affordable/replay.ndjson.gz` and `docs/reports/smart-second-entry/replay.ndjson.gz`, digests asserted.
- Token amounts are integer base units (BigInt). Floats hold only logarithms of ratios, probabilities and scores.
- `X` XOR reserve, `T` DAI reserve, `z = ln(T/X)` (DAI per XOR), `l = ln(XT)/2` (liquidity), `r` the hourly change in `z`. A sale of DAI for XOR improves when `z` falls. A purchase of DAI survives when `z` does not fall.
- **The unit of evidence is a start.** Average within a start first, then give each start equal weight. Uncertainty comes from the delete-one-start jackknife and from exact or seeded sign-flip tests on start means. Overlapping hours are never counted as independent.
- Standard lot: `q = 1.179921875` XOR gross (the size used by the earlier delayed diagnostic). It holds `D`, the DAI minimum signed for `q` at the current book with the 0.6% pool fee and 50 bp haircut. Archived offers use their own gross and minimum.

## Executable proceeds

For a lot `D` at decision hour `i` with `h` whole hours to the end of the start, `out(s)` is the integer 50 bp minimum for a whole sale at book `s`, after pool fee and own impact, at full or half depth. A signature is legal when `19 D <= T(s) / depth factor` (5% impact).

- **Hour profile** (one hour on each leg): purchase at `i+1`, sale signatures `s` in `[i+2, i+h-1]`, executable if legal and `out(s+1) >= out(s)`.
- **Prompt profile** (inclusion within the same hourly book): purchase at `i`, signatures in `[i+1, i+h-1]`, executable if legal.
- `B` is the largest executable `out(s)`, zero if none. **Passage k** is `B >= q + k f + 1` with `f` the observed network charge and `k` in {0, 2, 3}: principal, two charges, three charges.

## Part 1: why did the absolute-level forecast overstate?

| Hypothesis                                    | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Reading fixed in advance                                                                                                                                                                                                                                                                        |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **H1** no return to earlier price levels      | Variance ratios of `z` at 2, 6, 24, 72 and 168 hours within start windows. Regression through the origin of the move over 1, 24, 72 and 168 hours on the gap between the trailing 502-hour mean of `z` and `z`. Slope 1 is a full return, 0 a random walk. Null from 2,000 seeded paths that flip the sign of each hourly change independently, which keeps update times and sizes. Power from simulated reverting series with the same updates and half-lives of 24, 72, 168 and 336 hours. | Reversion is detected if the one-sided null p at 24 or 168 hours is at most 0.025. H1 is supported if reversion is not detected, or if it is but the jackknife 95% upper bound of the bias-corrected 168-hour slope is below 0.5. State the half-life the test could have found with 80% power. |
| **H2** adverse selection of attractive quotes | Every distinct eligible offer hour, signed or not (shadow offers, watch checks and queue denials in the archived reference), against all hours of the same start with at least 24 hours left. Endpoints: fall of `z` over 1, 24 and 168 hours (truncated at expiry), `ln(B/q)` at half depth and hour profile, one-hour survival of the purchase. Null: 2,000 circular shifts of the eligible hours within each start.                                                                       | Supported if the start mean of the fall at 24 or 168 hours is lower for eligible hours with one-sided p at most 0.025. Reversed if higher with p at most 0.025. Otherwise inconclusive, with the interval.                                                                                      |
| **H3** staleness                              | Hours since the last reserve change at the quote, in buckets 0, 1–2, 3–5, 6–11 and 12 or more. One-hour survival of the protected purchase and sale minimum, chance of a reserve update, and mean log shortfall when it fails. Contrast age 0 with age 3 or more by start, two-sided exact sign flip. Quarter-hour tape: survival at 15, 30, 45 and 60 minutes against `1 - (1 - (1-u)^d)/2`, one start, descriptive.                                                                        | Supported for a side if p is at most 0.025.                                                                                                                                                                                                                                                     |
| **H4** selection on forecast error            | Archived absolute-level fee ceiling with one extra charge (null counts as zero) minus the realized ceiling of the same lot under the isolated one-hour, half-depth, 50 bp replay, for accepted offers and for all eligible offers. Same comparison for `ln B`. Slope of realized on forecast ceiling across offers.                                                                                                                                                                          | Supported if the mean error of accepted offers exceeds that of all eligible offers in the same starts in most starts with an accepted offer. Report how many starts that is.                                                                                                                    |
| **H5** depth is not price                     | Split each reserve update into `dz` and `dl`. Share of updates with `abs(dl) > 0.001`, share of variance, drift of `l` between the trailing 502 hours and the exit. Depth part of the proceeds error (below).                                                                                                                                                                                                                                                                                | Material if the depth part is at least 10% of the absolute overstatement or at least 0.01 in log proceeds.                                                                                                                                                                                      |
| **H6** own and peer impact                    | Own: `ln(1 + D / depth)` at the realized exit. Peers: for every included archived reference order, log output at the inclusion pool minus log output at the observed book of the same hour, hourly and persistent books separately.                                                                                                                                                                                                                                                          | Material if the start-mean absolute difference is at least 0.01.                                                                                                                                                                                                                                |

**Attribution.** For each anchor the absolute-level model gives one path per historical origin `o`. With `m` the average over origins,

```
ln B = ln(D keep) - z(exit) - ln(1 + factor D / T(exit))
overstatement = m[ln B(o)] - ln B(realized) = level + move + depth
level = z(now) - m[z(o)]
move  = (z(exit) - z(now)) - m[z(exit of o) - z(o)]
depth = ln(1 + factor D / T(exit)) - m[ln(1 + factor D / T(exit of o))]
```

The identity is exact up to integer rounding. A true return to earlier levels would make `move` cancel `level`, so regress `move` on `level` across anchors (slope -1 is full reversion, 0 none). Evaluate on (a) all hours every sixth hour, (b) all eligible offers, (c) offers the absolute model accepted. (b) minus (a) is adverse selection, (c) minus (b) is selection on forecast error. Hour profile and half depth. Anchors without an executable sale on the realized path or on some origins are counted and excluded from the logarithms.

## Part 2: the forecasters

All forms simulate `z` forward from the current quote and hold liquidity `XT` constant, so a price path fixes both reserves. The current book is known. Everything else uses books strictly before it.

**Walk (baseline, martingale).** From the 502 completed hours before the quote plus the quote: chance of an update per hour `u = (updates + 1)/(hours + 2)`, sizes drawn from the observed absolute changes, up and down equally likely.

1. **Reversion.** The walk with each update shifted by `K (m - z) / u`, `m` the mean of `z` over the 168 hours before the quote (the strategy's signal window). `K` is fitted at each start on all panel hours before it: least squares through the origin of `r` on the previous gap, minus its mean under 200 sign flips, times `max(0, 1 - 1/t²)` with `t` the ratio to the flip standard deviation, zero if negative. Without support it is exactly the walk.
2. **State.** The walk with four probabilities: chance of an update after an hour with and without one, and chance that an update repeats the direction of the previous update, again after an hour with and without one. Fitted at each start on all panel hours before it, shrunk with 24 pseudo-counts towards the pooled update rate and one half. Sizes as in the walk.
3. **Calibrated.** `logit p = a + b logit p(walk) + c ln(v) + d s`, `v` the ratio of the root mean square hourly change in the last 24 hours to that in the last 502, clipped to [1/4, 4], `s` the change of `z` over the last 24 hours in units of `sqrt(24)` times the 502-hour root mean square, clipped to [-3, 3]. Penalized likelihood on anchors of earlier starts only (all already expired), total weight 4 per start, independent normal priors with means (0, 1, 0, 0) and standard deviations (1, 0.5, 0.5, 0.5). One fit pools the three passage targets at half depth and hour profile. Separate fits for purchase and sale survival. Without earlier starts it equals the walk.

No other form, window, prior or feature will be tried. Simulations use 2,000 paths in sign-mirrored pairs with a seed derived from the decision time. Sub-hour delays use `1 - (1-u)^(d / 1 h)` as the chance of an update.

**Other baselines.** Constant 0.5. Unconditional base rate: event rate over anchors of earlier starts, equal weight per start, plus one start of weight at 0.5. Base rate by remaining time: the same within thirds of the remaining-hours range. Absolute-level model: historical origins at their own reserves. Relative transplant: historical origins rescaled to the current reserves. Origin frequencies are `(events + 1)/(origins + 2)`.

## Part 3: evaluation

- Survival anchors: every hour of the 14 starts with a next book. Passage and proceeds anchors: hours 0, 6, 12, … with at least 24 hours left. The four refused starts cannot sell the standard lot legally at half depth for long stretches, so the ten approved starts are primary for passage and proceeds and all 14 are secondary. All 14 are primary for survival.
- **Primary endpoints:** E1 purchase minimum survives one hour. E2 sale minimum survives one hour (half depth). E3 passage 2, half depth, hour profile, lot held. E4 mean pinball loss of `B/q` at 10, 25, 50, 75 and 90%, half depth, hour profile. Base-rate quantiles for E4 come from earlier starts, and at the first start from the current book.
- Scores: Brier, logarithmic with every probability clipped to [0.01, 0.99], pinball. Reliability in five equal probability bins.
- **Skill is demonstrated** for a form on an endpoint only if its start-equal mean score beats the constant, both base rates and the walk (proceeds: base-rate quantiles, no change and the walk), stays better after deleting any one start and any adjacent pair, and the one-sided exact sign-flip p against each is at most 0.05/12. "Suggestive" means better everywhere under deletion with p at most 0.05. The walk itself is scored against the constants the same way. If only the walk passes, the skill is distance, volatility and time left. It is not a view on direction.
- Secondary, all reported: other targets, full depth, prompt profile, joint purchase fill and passage, all 14 starts, and splits by causal regime (`watchRegime`), depth and delay profile.
- **Economic check on every distinct eligible fresh-wallet offer.** Fee ceiling with one extra charge implied by the absolute, relative, walk, reversion and state path sets (the existing `feeLimit`), against the realized ceiling of the isolated lot, null counted as zero. Realized outcomes for both delay profiles, both depths, hourly and persistent books.
- **Decision rule, fixed now:** accept when the ceiling with one extra charge covers `f` at both depths, the Affordable rule with only the forecast replaced. For the calibrated form accept when its purchase survival times its passage 3 probability at half depth exceeds 0.5. Report accepted lots, dual wins, buffered wins, misses, open lots and net XOR by start. Also report, for every forecast and each cut-off 0.5, 0.6, 0.7, 0.8 and 0.9 on its joint fill and passage 2 probability, the net XOR of accepted lots with equal weight per start. No cut-off is selected.

These are diagnostics of forecasts. They propose no policy and change no default.

## Amendment 1, 22 December 2026: orders live at most 414 seconds

Written after a mechanics note from the coordinator and before any hypothesis test, score or panel outcome was computed. Only unit tests on synthetic series had run. The text above this heading is unchanged. Its SHA-256 is `3cf9aaad95cf62202f21244d3e3d8d78d0450ca5f54b037144925720c05ea708`, sealed at 11:36:11 UTC. Everything above stays primary, including the archived delay profiles, endpoints, skill criterion and decision rule.

**Fact, read in the source.** The app signs with a 64-block era of 384 s (`live.ts`, `era: 64`), quotes again after signing and stops if the new quote is below the signed minimum, and refuses preparation older than 30 s (`policy.ts`, `assertPreparedContext`). Quote to inclusion is therefore at most about 414 s. A later order expires with no fill and no charge. The archived one-hour replay instead fills or fails such an order an hour later and charges the failure.

**A1. Survival inside 414 s, labelled separately and never mixed with E1 or E2.** Reserves are recorded hourly, and every 15 minutes for the last start only. Neither grid shows what happens inside 414 s, so no point estimate is given.

- Lower bound: the share of intervals with no reserve change. Upper bound: 1. This applies to an order quoted at the start of an interval and included within it, for both sides. It assumes that reserves which moved do not return to exactly the same pair within the interval.
- Report the hourly bound for all 14 starts and the quarter-hour bound for the last start. Also report the share of adverse interval ends. That share is not a bound, because the price can cross the minimum and return.
- The model gives the same kind of interval, from its one-hour chance of no update to 1. Its Brier score on "no change this hour" is descriptive and carries no skill claim.

**A2. How much of the overstatement is the one-hour charge?** Every distinct fresh eligible offer is replayed alone at half depth on hourly books under three settlements with the same exit rule:

- `charged`: the archived replay, with one hour per leg and a charge for each failure.
- `free`: the same one-hour check, but a failed minimum expires without a fill or a charge.
- `instant`: every order settles on the book it was quoted on.

With `F` the archived absolute-level ceiling and `R` the realized one, null counted as zero and one extra charge reserved throughout:

```
F - R(charged) = [F - R(instant)] + [R(instant) - R(free)] + [R(free) - R(charged)]
                  left at instant    one-hour wait to fill   paid-failure charge
```

Report the three terms as start-equal means with jackknife intervals, for all offers and for offers the absolute model accepted, with net XOR and dual wins under each settlement. Because `F` was itself built with one-hour failures, also report the like-for-like error `F(instant) - R(instant)`, with the absolute model rebuilt on the same origins under instant settlement. Repeat the split for `ln B` using the prompt profile.

Reading fixed now: the last two terms together are the simulator artefact. The overstatement is **mainly artefact** if they exceed half of the total in the start mean, and **mainly forecast** otherwise. An order in the shipped app lies between `instant` and `charged`, because an adverse move inside 414 s after the second quote is still charged. The data cannot place it more exactly.
