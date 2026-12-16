# Chart analysis on Statistics

Use **Chart analysis** on Statistics to inspect Volume, Fees, TVL or the selected token’s supply. Volatility, Shifts, Anomalies and Shocks use only the chosen metric. The period selector changes that chart. Observations shows how many closed intervals have one valid reading out of all closed intervals in the range.

## Volatility

The panel opens on six hourly changes in Volume. The upper line shows their rolling population standard deviation (σ). The signed bars below show individual changes on a separate scale centered on zero. Select **Peak** to inspect the earliest window with the highest volatility.

For a window of length `n`, the calculation needs `n + 1` consecutive readings. A change is the current reading minus the previous reading, in the original units. Switching to **%** computes `100 × (current − previous) / previous` instead. A fall from a positive value to zero counts as −100%. A zero denominator restarts the window. Missing intervals do the same. A constant sequence of changes has zero volatility.

The implementation shares cumulative sums of changes, squared changes and squared declines across window lengths. Subtracting two cumulative sums gives the totals for a window. It evaluates `√(n Σd² − (Σd)²) / n` using scaled integers. Percentage calculations retain at least 160 decimal places before presentation. The result describes changes at the selected interval size. It is unannualized.

Use the heatmap to compare different windows ending at the same UTC time. Select a row to display that window on the main plot. You can also use the timeline’s arrow keys and then Tab to a row. The marker follows replay. Blank cells indicate an unavailable measure. A measured zero has a color.

- **Volatility percentile** compares σ with all defined values of σ in that row, including later observations in the selected range. The percentile is `100 × (count below + half the tied count) / count defined`. An entirely tied row reads 50%. This is a retrospective comparison and can change as the range moves.
- **Downside share** measures the share of squared movement from declines, `100 × Σ min(d, 0)² / Σ d²`. When every change is zero the share is undefined. Equal nonzero declines give a 100% downside share even though σ is zero.

## Shifts

Select **Shifts** to see when the spread of a metric’s changes expanded or contracted. The solid line shows the population standard deviation (σ) of the latest `n` signed changes. The dashed line shows σ for the `n` immediately preceding changes. Both use the chart’s original units. The shaded blocks below identify the changes that contributed to each line at the selected time.

Each comparison needs `2n + 1` consecutive closed readings. The two windows share their boundary reading and have no changes in common. For a six-hour setting, the first line can start after seven hourly readings and the first comparison needs thirteen. A gap restarts the calculation. Warm-up periods and missing comparisons stay blank in the colored strip.

**Volatility ratio** divides recent σ by previous σ. The 2× setting flags an increase when recent σ is more than twice previous σ and a decrease when it is less than half. The other settings use 1.5× or 3× with the corresponding reciprocal for decreases. The comparison uses exact scaled squared deviations before rounding. A positive σ after zero counts as higher with an undefined ratio. Two zeroes count as steady with an undefined ratio. A drop to zero from a positive σ counts as lower with ratio zero.

Select **Higher volatility** or **Lower volatility** to cycle through flagged comparisons. Each count uses all eligible comparisons as its denominator. Rings mark the beginning of each consecutive run in one direction. Select a row under **Longest runs** to jump to its first comparison. A bracket highlights the full run. The three longest runs appear in descending duration, with earlier events first on ties. The UTC labels identify the first and last bucket starts, inclusive. Consecutive comparisons reuse observations, so a single large change can influence several flags.

**Log** compresses both σ lines on their shared scale and the signed change bars on their separate scale. It uses the same zero-preserving transformation as Shocks below. Scale changes leave the readings, classifications and selected time unchanged.

## Anomalies

Each observed level is tested against the **preceding** `n` consecutive readings. The highlighted baseline excludes the current observation, so an unusual value cannot shift its own limits. The dashed line is the prior median. The shaded band extends to the lower and upper limits. In the IQR views a darker band shows the middle half of the baseline.

The quartiles use linear interpolation at zero-based position `(n − 1) × p` in the sorted window. For `IQR = Q3 − Q1`, the limits are `Q1 − k × IQR` and `Q3 + k × IQR`. Select **1.5× IQR** for the usual fences or **3× IQR** for wider fences. A negative lower limit is a mathematical boundary. All input levels must be nonnegative.

Select **MAD** to measure distance from the prior median `m` using the median absolute deviation, `MAD = median(|x − m|)`. The modified z-score is `0.67448975 × (current − m) / MAD`. A flag requires a score strictly below −3.5 or above 3.5. The comparison uses exact products before display rounding. Zero MAD makes a score undefined, so the chart omits that test from the count and leaves a gap in the limits.

Only readings strictly outside the limits receive a flag. With zero IQR, the limits coincide and any departure from the common quartile is flagged. This can happen frequently for intermittent activity. A flag describes the local history and does not establish an error. **Flagged** shows the flag count over the number of eligible tests. Select it to move to the next flag, wrapping to the first at the end.

**Largest deviations** ranks up to three flags by the absolute distance beyond the breached limit in the metric’s units. Equal amounts appear in time order. Select any entry to inspect its observed value and the prior window used to classify it.

## Shocks

Select **Shocks** to find sudden changes in one metric. The vertical bars show the signed change `d` in the original units. Gray bars mark the initial changes used to establish the baseline. The solid lines show the positive and negative prior root mean square (RMS). The dashed lines mark the selected limits. A ring marks a change that crossed a limit. Use **Flagged** to step through all shocks or **Upward shocks** and **Downward shocks** to follow one direction.

For a window setting of `n`, the first `n` consecutive changes initialize `V` to their mean square. The first test therefore needs `n + 2` levels. Each subsequent change is compared to the previous RMS, `√V`. **Move size** is `|d| / √V`. The default threshold is 2×. Choose 3× or 4× to focus on larger jumps. A flag requires `d² > threshold² × V` using exact integer products. With a zero baseline, a nonzero move receives a flag and its multiplier remains undefined.

After the comparison, `V ← ((n − 1) × V + d²) / n`. The **RMS** readout shows the square root of this updated value. It measures change magnitude around zero, so a series of equal nonzero changes has positive RMS and zero standard deviation. Each reading continues to influence later estimates with exponentially decreasing weight until a gap resets the calculation. Changing the period can change the starting baseline.

The lower bands and ring divide the current mean square into three contributions. Upward and downward shock contributions start at zero. They follow the same recurrence as `V`, with the new squared change included only for the matching flag. The remaining contribution includes the initial baseline and all unflagged moves. **Shock share** is the sum of the two shock contributions divided by `V`, expressed as a percentage. Shares are unavailable before the first test or when `V` is zero. A high share can persist while RMS falls. The reading describes past moves and does not predict a future change.

**Linear** is the default vertical scale. **Log** compresses large moves, preserves zero and direction, and leaves every statistic unchanged. For peak absolute change or limit `P`, the signed vertical fraction of each half of the plot is `sign(x) × log(1 + 10⁶ × |x| / P) / log(1 + 10⁶)`. Intermediate ticks label ±`P / 1000`. If all changes and limits are zero the plot uses the center line.

## Joint shocks

Choose **Joint shocks** to compare two metrics. Each series builds its own prior RMS using its full selected history, including any observations before the shared range. A gap resets only the affected series. Each test requires two valid observations and both prior baselines. A measured zero is a valid baseline.

The two lines show absolute move size in multiples of each metric’s prior RMS. The upper line represents the first metric and the lower line represents the second. The display caps each line at twice the selected threshold. The readouts and tests use the full values. An open circle marks a shock from zero RMS, where the multiplier is undefined. Solid connectors join shocks in the same direction and dashed connectors join opposite moves. Select the **Joint shocks** count to jump between them.

Select a **Time offset** from −3 to +3 hours or days. At +1, the first metric at time `t` is paired with the second one interval later. At −1, it is paired with the second one interval earlier. Both timestamps must fall within the shared range. The bar shows the observed joint count and the tick shows the count expected under independence. Offsets can have different sample sizes. The timeline follows the first metric. Only offset zero shares a guide with the other charts. At other offsets, the two UTC labels follow metric order.

For each offset, let `n` be the number of eligible pairs, `x` and `y` the individual shock counts within those pairs, and `b` the number with both shocks.

- **Expected** is `x × y / n`. **Lift** is `b × n / (x × y)`. A lift above one means the two flags coincided more often than expected from their individual frequencies.
- **Same direction** counts joint events where both changes rose or both fell, out of `b`.
- **φ** is the correlation between the two binary shock indicators, `(n × b − x × y) / √(x × (n − x) × y × (n − y))`. A positive value means the flags tend to occur together, even when the underlying changes have opposite signs.

A dash marks an undefined ratio, including φ when either indicator is constant. Rare events can yield high lift from very few observations. These comparisons describe the selected history and cannot establish causation.

## Comparing two metrics

Joint shocks, Rolling correlation, Trends and Scatter plot add a second metric. The period selector changes both selected charts. When their ranges differ, the selector shows a dash. The panel uses their overlap if both charts have the same interval size.

**Rolling correlation** opens on a six-hour window for the one-day range. The solid line is Pearson r, which measures linear association between the levels. The dashed line is Spearman ρ, which compares their ranks. Both range from −1 to +1. Each point uses the selected number of consecutive UTC intervals ending at that point. The highlight picks out those intervals on the two underlying traces. Each trace uses its own vertical range.

The one-day view offers 3, 6 and 12 hours. The week offers 6, 12, 24, 48 and 72 hours. The month uses 3, 7 and 14 days. Longer periods offer 7, 14, 30, 60 and 90 days where the range permits. A missing observation restarts the window. Constant values on either axis make the coefficient undefined. The raw traces remain available even if no window qualifies.

**Trends** fits a separate line to each metric over the full set of matched intervals. The slope gives the fitted change per hour or day in that metric’s display units. R² is the share of variation explained by the line. A horizontal fit to a constant series has zero slope and zero error, with R² undefined. The shaded band extends one root mean square error (RMSE) above and below the fit. It describes the spread of the observed residuals. It has no confidence level or forecast interpretation. The small connector shows the residual at the inspected time.

**Scatter plot** starts on Spearman midranks. Select Pearson to see the original levels. The displayed R² refers to the selected coordinate system. A numbered point groups repeated pairs. The strip below the plot follows UTC time from left to right. Correlation alone cannot establish causation.

Drag or tap a timeline, or use the arrow keys, Home and End to inspect individual observations. Replay skips undefined windows and visits all matched observations for Trends and Scatter plot. Escape releases the selection. With Link charts enabled, visible charts with the same interval size highlight the selected UTC bucket. The charts respect reduced motion and playback stops when the panel leaves the viewport.

## Coverage and calculation

The panel reads the current chart data through a page-scoped registry. Switching the period uses the visible metrics’ existing chart loaders. Changing the view or window and inspecting or replaying points require no additional queries.

The request clock determines the boundaries even if a request finishes in a later hour. Only fully enclosed UTC hours or days qualify. Dates identify the starts of the included buckets. Volume and fees use covered calendar flows. TVL and supply use the observation timestamp within each interval. Each side must have exactly one valid reading. Genuine zeros count. Matched intervals gives the pair count over the number of eligible slots. Rolling correlation, Trends and Scatter plot require at least three matched pairs. Joint shocks needs at least five overlapping slots to offer its shortest window.

For a rolling day that starts partway through an hour, there are 23 complete hours. The two partial hours still contribute to the 24-hour total when coverage permits. Summary statistics under each individual chart describe its own observed points, including the partial intervals.

Calculations use decimal values before display rounding. Rolling correlation uses exact scaled integers and updates the centered products as observations enter and leave the window. Pearson r divides `n Σxy − Σx Σy` by the geometric mean of the corresponding centered sums of squares. Spearman applies the same operation to local ranks, giving tied values the average rank they occupy. Updating twice the centered ranks preserves half ranks without sorting every window again.

The trend uses ordinary least squares with an intercept and the elapsed UTC bucket as the explanatory variable. Missing observations retain their actual time distances. RMSE is the square root of the sum of squared residuals divided by the number of matched pairs. The line stops at the first and last matches. A gap has no observed or fitted readout. The fitted line may fall outside the observed range. Native floating-point values are used for screen coordinates only after the amount calculations.

## Local regression checks

Run `yarn test:unit --project unit tests/unit/components/pages/Stats tests/unit/components/shared/Chart`. The offline [snapshot test](../tests/unit/components/shared/Chart/relationshipSnapshot.spec.ts) uses public hourly Pi indexer aggregates from 16 December 2026 at 04:36:20 UTC. It checks chart projections, totals, 23 matched pairs including 12 tied zero pairs, signed changes, volatility, shift ratios and runs, percentiles, downside shares, quartiles, modified z-scores, adaptive RMS, shock contributions, flags, simultaneous and offset joint shocks, rolling correlations, fitted levels, slopes, R² and RMSE against independent decimal calculations. The application never uses the fixture.
