# Entry margin in XOR and DAI

SORA v2 · XOR/DAI · Development simulation · December 21, 2026 UTC

Freeze one model and two uses before scoring. Keep the [one-entry strategy](../smart-second-entry/README.md) as the comparator. The earlier [wallet accounting](../smart-wallet-earnings/README.md) motivates the goal. No live changes, parameter search, new market sources or holdout access. Use the previously studied two development panels through December 16, 2026 at 06:00 UTC. Repeated wallets, seeds, historical windows and overlapping starts are dependent.

## Forecast

At an unsigned bid, use the wallet's 10 XOR starting balance, launch reserve ratio, spendable cash, remaining network budget, gross order, signed minimum DAI and whole hours until the last observation. Use only the preceding 502 closed hourly books for scenarios. Omit the current hour. Refuse horizons shorter than the five hours required by the existing first-passage model.

For every possible historical start with that much history remaining, test whether an identical net buy's minimum survives a one-hour move. Debit one network fee on a miss. On success assume the guaranteed DAI quantity at today's quote. Model a return to historical absolute sale prices and depths. At full and half depth separately, follow the first legal whole sale that would recover the lot, both network charges and any paid sale failures. Apply pool costs, a 50 basis point haircut and the existing 5% impact ceiling. A sale must settle one hour later at or above the signed minimum. Charge failed attempts and require fresh confirmation to retry. Give unsold inventory zero spendable credit.

A path wins only if the lot settles profitably and the whole wallet finishes above 10 XOR and above the DAI value of that starting balance at the historical path's terminal rate. The terminal comparison scores that path after the sale decisions. No later trades are assumed in the forecast. Actual trials retain normal repeated purchases and the full original sale policy. Require a strict majority of winning paths and positive total spendable change at each depth. Require both to persist after removing the strongest consecutive 24 hourly origins for each measure. These are overlapping stress scenarios, not independent observations or calibrated probabilities.

## Policies

- **Expansion** preserves regular bids and the incumbent early-entry rule. Before any wallet in a group submits, consider the first otherwise eligible fresh watch or pass each hour. Respect existing vetoes, checks, the fee budget and the single shared early slot. Only the new margin test may advance such an extra bid.
- **Screen** uses the identical expansion but also requires the margin test on every incumbent early bid and every ordinary purchase, repeat or retry reaching a free queue. A rejection stays unsigned. A refused early offer follows its normal watch or pass.
- Leave wallet rotation, one-hour confirmations, liquidity reservations, sizes, execution clocks, pool costs, fee charges and sale rules intact. Only settled receipts update wallet balances. Reproduce the reference with overrides disabled wherever expansion intervenes. Test the same 48 mixed-delay schedules, 12 single-profile checks and four overlapping schedules as before, with separate checks for each liquidity assumption.

## Evaluation

Count resolved dual winners per approved session. A settled wallet must strictly exceed both its initial spendable XOR and the initial DAI equivalent after costs. Keep refusals, idle sessions, pending orders and holdings separate. Also count wins surviving one additional fee on unchanged receipts. Compare filled orders, closed cycles, idle sessions, paid failures, worst drawdown, spendable and marked XOR, and both DAI and XOR outcomes. Remove whole calendar starts across all clocks without retraining. Summarize the original joint criteria separately.

Neither policy is eligible for a live change. Further consideration requires both liquidity assumptions to improve settled dual wins, spendable and marked XOR, completed trades, fills, inactivity, paid failures and worst drawdown, with no increase in unfinished sessions or decline in wins after another fee. Incremental dual wins and cash must remain positive without any one calendar start. Count displacements and delayed consequences in the whole group. Do not choose a model or retune by observed outcomes.
