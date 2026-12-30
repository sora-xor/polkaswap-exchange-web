# Liquidity and recovery time after a failed Smart exit

SORA v2 · XOR/DAI · December 18, 2026

One fixed development study. The [previous opening study](../smart-opening/README.md) found that the static capacity check left every submitted opening unchanged and a fixed failure charge sacrificed five of ten accepted sessions. Both earlier results, including the March loss, are known. Freeze this protocol, decision code and scoring before running historical comparisons. No choice among settings, no tuning after scoring, no promotion on reused data. Exclude the holdout and its metadata entirely.

## Decision

Change only the first purchase. Keep the previous opening capacity ceiling, delayed repeat sizing and submission of every eligible sale. Keep the 5% sale quote limit, 50 bp signed tolerance, slippage, fee reserve, expiry, liquidation marks and all v22 checks. Use integer base units throughout.

At the previous opening ceiling compute full pre-haircut DAI inventory H. Assume half the current pool reserves, rounded down, with product K. Model the first opportunity to sell the whole inventory for principal plus both network fees and one base unit of surplus. Let G be the smallest gross XOR giving that much after pool fee and signed haircut. Solve Y(Y + H) ≤ KH/(G + 1) for the largest integer Y. The extra base unit covers rounding the XOR reserve down. Use at least 19 H DAI for the 5% limit, with floor(K/Y) XOR. The capacity check already requires enough product to meet G at the boundary. This hypothetical sale is a reference point, not a prediction of a hit.

Rebase each joint path of reserve changes from the preceding 168 closed hours onto this reference book. For each offset multiply each reference reserve by the ratio of its own historical level at that offset to its historical starting level, rounding down. There are 143 overlapping paths, each with time for a one-hour inclusion and a 24-hour recovery period. This uses both price and liquidity changes. No future pool, simulated shock or latency schedule enters the model.

Stress a one-hour delay. Submit the initial sale at hour zero. If the next signed-equivalent receipt is below the original minimum, charge the fee and start counting at hour one. Retry at the first later quote with legal impact and remaining fees that recovers the reference target plus paid failures. Use one hour to settle each attempt. A repeated failure spends another fee. No action is possible at the receipt itself. Count exposure through the successful receipt or hour 25, whichever comes first. A successful sale at hour 25 resolves at the 24-hour limit. No future recovery is assumed for unresolved paths.

Sum all exposed hours S and those hours B when the inventory cannot fit a whole sale under the impact limit or the fee balance cannot fund one. Losing whole-sale capacity can still leave a partial sale available. An underwater but liquid lot contributes to S. Successful initial sales contribute zero to both. Divide by M = 143 × 24 for unconditional occupancy under this stress. Freeze these weights at the opening ceiling to avoid optimizing the simulation over candidate sizes.

With R the spendable room above the existing 87.2% peak cash floor after the purchase fee and F the sale fee, require

```text
q + (S F + B q) / M ≤ R
q ≤ floor((M R − S F) / (M + B))
```

This provisions one fee in proportion to exposure and principal in proportion to lost whole-sale capacity. It is a sizing allowance only. The actual ledger charges actual fees. Round down to the largest permitted grid size through the original capacity checks. Reject uneconomic sizes. No fee, approval or target is relaxed.

## Evaluation

Preserve [the eight economic checks](../smart-opportunity/protocol.md) and [the full calendar](../smart-opening/protocol.md). Verify all 3,064 control and previous candidate rows. Keep the 14 disjoint starts including four refusals, four purged chronological comparisons, 177 overlapping starts, 14 alignments, ten economic scenarios, 91 depth levels, 20 intrahour clocks, ten alternating schedules and 337 single speedups. Preserve seed 20261218 and 10,000 paired moving-block resamples per length one through four. Require no discretionary missed immediate exits. Report activity, net XOR, failures, worst drawdowns and the effect of excluding new idle starts and the known March start.

For all accepted named and intrahour runs measure time from a paid failed sale receipt to final disposal of that position or exclusive session expiry. Count repeat failures once per episode. Distinguish actual zero liquidation credit from positive partial credit and from merely waiting for a better price. Carry each observed mark only to the next observation. Report unresolved episodes separately. Their durations are lower bounds. Measure both sustained delay scenarios against the previous candidate. Require no increase in aggregate exposure, zero-credit time or unresolved episodes in either, with an improvement in at least one measure in each, before calling this a recovery improvement. These checks supplement the unchanged economic tests.
