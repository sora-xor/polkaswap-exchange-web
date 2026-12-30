# Attributing changes in Smart activity

This is a supplementary development analysis planned after seeing the timing result. Preserve the initial decision and its failed acceptance checks. Freeze this design and its implementation before computing the component results. No parameter search, adjustment to decisions, production selection or new data. All holdout information stays excluded.

Cross three capacity tests with four decision rules. For each quote, None keeps the original Smart ceiling. Now caps quoted DAI at half the present and each one-step stressed sale reserve divided by 19. Both additionally accounts for delayed buy output and second reserve moves as in the [timing protocol](protocol.md). Use the same maximum affordable, quote-checked grid principal and fee floor throughout.

| Decision at each eligible buy                | None     | Now       | Both       |
| -------------------------------------------- | -------- | --------- | ---------- |
| Largest admissible size, no extra forecast   | opening  | nativeNow | nativeBoth |
| Previous forecast and screening              | anchor   | anchorNow | anchorBoth |
| Matched origins and economic screen          | costNone | costNow   | costBoth   |
| Matched origins, economics and wait decision | ruleNone | ruleNow   | timing     |

Report every cell on all 14 disjoint starts in ten stresses. Also include all 177 overlapping starts for direct, delay and delayHalf. Keep the chronology, refusals, signed minima, accounting, sales and interventions identical. Require byte agreement with all paired v22 controls and three archived policies before publishing any table. Differences between cells include any later decisions that the first difference changed. They are descriptive and cannot identify the value of a single isolated fill.

Include all nine new cells in the prior joint diagnostic, including any tied results. Use 19 trials × 10 stresses × 4 outcomes on disjoint starts. Keep the chronological selection and sign reversals unchanged. Do not select a new strategy from this table or infer out-of-sample returns.
