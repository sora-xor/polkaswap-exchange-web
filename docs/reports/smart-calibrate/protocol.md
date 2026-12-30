# Smart first entry and sale fill calibration

SORA v2 · XOR/DAI · December 19, 2026 UTC · Development only

[Split](../smart-split/README.md) found that modeling signatures and receipts separately could worsen the first replacement forecast. Test whether earlier completed decisions correct it and whether a separate correction for sale fill risk saves fees without missing profitable sales. Freeze before replay. Use only the same two development panels through December 16 at 06:00 UTC. Leave the holdout and its metadata untouched. No deployment or live orders. No adjustment to these rules after scoring.

## First proposal

Consider only the first Screen opening in each approval. Retain the original size, legal quote checks, lag estimate, fast clock exclusion, three days of support and final day exclusion. Subsequent proposals follow Screen. At each depth separately, take one prior vote for Split. Use only first-proposal forks from the frozen Split archive whose entire 336-hour grant ended at least 24 hours before the start of the current grant's 502-hour lookback. Earlier panels can supply history. Match Screen admission and whether Split gave a replacement fill at least even odds. Average within quote hours, then across hours within each 336-hour block counted back from the cutoff. Each block gets one vote times the estimated fraction of an hour of delay. Without support, retain the raw forecast.

Calibrate immediate fills, later signatures and fills, profitable outcomes, cash and the advantage of signing now. Cap each positive historical cash or advantage contribution at one sale fee and count full losses. Keep Split's removal of the best projected gain for the robust calculations and subtract the best positive historical block contribution separately.

- Add only if the stress majority holds and both depths have a majority chance of an immediate fill and profitable outcome, higher fill probability than waiting, at least as many expected wins, positive robust cash and advantage, positive paired advantage and both projected risk measures within a sale fee.
- Defer an admitted bid only when both depths pass Split's waiting test, the calibrated replacement fill has a majority, neither fill nor win probability falls by waiting and calibrated cash favors waiting.

## Profitable sale

Only consider a normal whole-lot sale after observed delay, with over six hours left and two sale fees available. Include retries. Preserve protected exits. Give the [Survival](../smart-survival/README.md) estimate two votes. Reprice the actual lot using both reserve changes, fee and credit haircut. In the preceding 502 hours take the earliest matching move per 24-hour block with receipt strictly before the quote, separating unchanged, upward and downward moves inside and beyond 50 bp. Give each block one vote for the delayed component. Require at least three matching blocks and less than even fill odds even after omitting one adverse observation. Also require positive savings after dropping the best projected saving, charging forgone fills without speculative gains. Allow one unsigned wait per lot, then reassess on the ordinary clock.

## Evaluation

Run entry alone (calibrateEntry), sale alone (calibrateSale) and both (calibrate). Only the combination is eligible for promotion. Keep the [existing criteria](../smart-split/protocol.md) against Screen, Wait and Recheck and compare with Split. Use 10 XOR, 336 hours, a 2 XOR fee budget and 87.2% capital protection. Repeat all variants twice. Use 14 disjoint starts as primary, 177 overlapping starts for diagnostics, refusals at zero. Retain 3,064 paired controls per variant, ten stresses, 91 depths, 20 intrahour schedules, changing speeds and the latest complete start. Keep 11 chronological folds with at least one day of embargo, 10,000 paired draws within panels for block lengths one to four and shared sign flips for 82 policies, ten scenarios and four metrics.

Score delayed first proposals on identical frozen Screen forks at each depth. Compare immediate fill, profitable entry, replacement signature, joint replacement fill and paid misses with Brier scores, including Split and Next where available. Check calibration bands, cold and supported predictions, quote-hour weighting and realized cash differences including fees and open principal. For eligible sales independently reprice the next receipt, compare calibrated and prior fill scores by proposal and hour, separate first sales from retries and follow skipped sales through expiry. Report activity, idle starts, failures, open inventory, fees, net XOR, drawdown and concentration. Overlapping starts and repeated use of development history limit inference.
