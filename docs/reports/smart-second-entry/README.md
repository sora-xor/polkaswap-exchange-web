# Smart with one or two early entries per wallet group

SORA v2 · XOR/DAI · Development simulation · December 21, 2026 UTC

**Keep one early entry as the reference.** Two increased fills and completed round trips and reduced idle wallet sessions in every primary comparison. The extra activity only reached groups that were already trading. Removing the August 23 start reversed the average after-fee benefit under both liquidity assumptions. In thin liquidity some of the added purchases stayed in DAI at expiry.

## Trading and risk

Each column compares one → two early entries per group. Each liquidity assumption covers 24 schedules, 2,520 scheduled wallet sessions and 1,800 approved wallet sessions. Each starts with 10 XOR and a separate 2 XOR network fee budget. Balances do not compound. Refusals contribute zero. Spendable XOR measures the change after pool and network fees, including failed submissions. Unsold DAI receives no spendable credit. An open position can retain market value.

| Measure                                             |  Hourly replenishment |     Persistent impact |
| --------------------------------------------------- | --------------------: | --------------------: |
| Spendable XOR change per scheduled wallet           | +0.025782 → +0.026801 | +0.026628 → +0.028869 |
| Spendable XOR change per approved wallet            | +0.036094 → +0.037522 | +0.037279 → +0.040416 |
| Fees per scheduled wallet in XOR                    |   0.053494 → 0.059535 |   0.044341 → 0.046407 |
| Filled orders                                       |         1,239 → 1,380 |         1,029 → 1,077 |
| Completed round trips                               |             606 → 675 |             505 → 529 |
| Approved wallets completing at least one round trip |             448 → 517 |             354 → 378 |
| Approved wallets completing at least two            |             108 → 108 |             106 → 106 |
| Idle approved wallet sessions                       |         1,328 → 1,256 |         1,434 → 1,410 |
| Entirely idle approved groups                       |               80 → 80 |               80 → 80 |
| Paid failures                                       |                 9 → 9 |                 5 → 5 |
| Open positions at expiry                            |               27 → 30 |               19 → 19 |
| Pending orders at expiry                            |                 8 → 8 |                 0 → 0 |
| Worst individual drawdown                           |         7.91% → 7.91% |         7.91% → 7.91% |
| Mean individual maximum drawdown across approvals   |       0.784% → 0.898% |       0.631% → 0.668% |

Each successful buy or sale counts as one fill. A round trip requires liquidation of the purchase. Activity includes an attempt even if it failed or remained pending. With hourly replenishment, 72 idle wallets became active. Of those, 69 gained spendable XOR, two ended with unsold DAI and one closed at a loss of 0.270063 XOR. With persistent impact, 28 idle wallets became active and profitable while four formerly active wallets went idle. Maximum drawdown rose for 94 approved wallets and fell for six with hourly replenishment. It rose for 32 and fell for eight with persistent impact.

## Why sessions stayed idle

The same **80 of 240 approved groups** submitted no orders under either limit, in each liquidity model. Across their 600 wallet sessions, 360 had no eligible first watch on a free buy lane and 240 faced a Next veto or lacked half-depth exit support. The limit can only matter after another wallet has acted. An experiment aimed at fully idle groups should examine first opportunities and achievable exits.

The following breakdown includes idle wallets in active groups as well. It describes their observed first watches. A count under the cap does not imply a future fill or profitable sale. We count the first applicable reason in table order.

| Idle wallet reason                     | Hourly replenishment | Persistent impact |
| -------------------------------------- | -------------------: | ----------------: |
| No eligible early check                |            534 → 546 |         540 → 640 |
| Next veto or insufficient exit support |            410 → 410 |         524 → 524 |
| Fewer than 14 prior eligible dates     |            176 → 176 |         142 → 142 |
| Regime or replacement probability      |                0 → 0 |             0 → 0 |
| Group cap alone                        |            208 → 124 |         228 → 104 |

## Who earned the incremental XOR

All 44 second buys filled with hourly replenishment. Of those, 42 closed profitably and two stayed open. All 40 second buys filled and closed profitably with persistent impact. In both books, 16 second buyers would have traded later anyway. The first wallet still held its original purchase at 28 and 24 second signatures respectively. The lock prevents concurrent pending buys but cannot eliminate overlap in future sales.

The following totals sum **paired differences** over repeated simulated allocations. They include later trades and the effects of changed receipt histories. The two rows within each book cover different group sizes. The per-wallet measure includes refused starts.

| Liquidity  | Wallets per group | Extra fills | Extra completed trips | Fewer idle wallets | Extra spendable XOR per scheduled wallet |
| ---------- | ----------------: | ----------: | --------------------: | -----------------: | ---------------------------------------: |
| Hourly     |                 5 |          40 |                    20 |                 20 |                                +0.003511 |
| Hourly     |                10 |         101 |                    49 |                 52 |                                −0.000227 |
| Persistent |                 5 |          24 |                    12 |                 12 |                                +0.003275 |
| Persistent |                10 |          24 |                    12 |                 12 |                                +0.001724 |

With hourly replenishment the second buyers gained a combined 3.050617 XOR relative to their controls and other wallets lost 0.481546 XOR relative to theirs. With persistent impact the changes were +5.817517 and −0.171134 XOR. Two ten-wallet schedules at half sale depth and a 50 bp settlement haircut accounted for all three additional open positions under hourly replenishment. Seeds 17 and 43 lost 0.926184 and 2.584472 spendable XOR relative to their controls across all scheduled wallets. One of the extra positions belonged to another wallet.

## Dependence on one start

Only the August 23 and September 6 starts produced second signatures. Both dates refer to the start of a 2026 grant. Purchases occurred later. On August 23 the increment summed to +5.812844 XOR on each book. On September 6 it was −3.243773 with hourly replenishment and −0.166460 with persistent impact. Even with all second purchases profitable under persistent impact, the other wallets lost more than the second buyers gained on that start.

| Check                                                        | Hourly replenishment | Persistent impact |
| ------------------------------------------------------------ | -------------------: | ----------------: |
| Increment per scheduled wallet in XOR                        |            +0.001019 |         +0.002241 |
| Increment after omitting August 23                           |            −0.001386 |         −0.000071 |
| Higher spendable XOR                                         |                22/24 |             24/24 |
| Positive spendable change versus starting XOR                |                23/24 |             24/24 |
| Higher spendable XOR after omitting any one start            |                14/24 |              1/24 |
| More activity with all [descriptive safeguards](protocol.md) |                14/24 |              1/24 |
| All original economic requirements                           |                 0/24 |              0/24 |

The original requirements include strictly fewer failures and lower worst drawdown. Neither improved in any primary schedule, and 15 and 19 controls respectively already had zero failures. The separate descriptive count permits unchanged risk and requires more completed round trips. The simpler pooled forecast reproduced all 48 two-entry order and wallet records exactly. There is no demonstrated additional trading benefit from regime conditioning here.

## Execution delay and overlapping starts

All stress checks use half sale depth, a 50 bp settlement haircut and seed 17. Values are changes from one to two. Each row is a separate comparison. Drawdown is the change in worst individual drawdown in basis points. All pending counts were unchanged.

| Liquidity  | Users | Delay     | Extra fills | Extra trips | Idle | Failures | Open | Drawdown | Extra spendable XOR per scheduled wallet |
| ---------- | ----: | --------- | ----------: | ----------: | ---: | -------: | ---: | -------: | ---------------------------------------: |
| Hourly     |     5 | 12–90 sec |          +4 |          +2 |   −2 |        0 |    0 |        0 |                                +0.002740 |
| Hourly     |     5 | 3–15 min  |          +2 |          +1 |   −1 |        0 |    0 |        0 |                                +0.002630 |
| Hourly     |     5 | 1 hour    |           0 |           0 |    0 |        0 |    0 |       +1 |                                −0.000106 |
| Hourly     |    10 | 12–90 sec |          +1 |           0 |   −2 |        0 |   +1 |        0 |                                −0.008130 |
| Hourly     |    10 | 3–15 min  |          +2 |           0 |   −2 |        0 |   +2 |        0 |                                −0.014661 |
| Hourly     |    10 | 1 hour    |           0 |           0 |   +1 |       −1 |    0 |       +1 |                                +0.000661 |
| Persistent |     5 | 12–90 sec |          +2 |          +1 |   −1 |        0 |    0 |        0 |                                +0.001986 |
| Persistent |     5 | 3–15 min  |          +2 |          +1 |   −1 |        0 |    0 |        0 |                                +0.002624 |
| Persistent |     5 | 1 hour    |          +1 |          +1 |    0 |       −1 |   −1 |     −159 |                                +0.020206 |
| Persistent |    10 | 12–90 sec |          +2 |          +1 |   −1 |        0 |    0 |        0 |                                +0.000993 |
| Persistent |    10 | 3–15 min  |          +2 |          +1 |   −1 |        0 |    0 |        0 |                                +0.001312 |
| Persistent |    10 | 1 hour    |           0 |           0 |    0 |        0 |    0 |        0 |                                −0.000021 |

With ten wallets and a one-hour delay under hourly replenishment, the wallet whose order previously failed completed a round trip. A different wallet went idle and lost a round trip. Total completions stayed flat.

The remaining 163 daily starts, including 107 approvals, exclude the 14 primary starts and use mixed delays. They overlap the original price windows. Keep these observations separate from the primary result.

| Liquidity  | Users | Extra fills | Extra trips | Idle | Failures | Open | Extra spendable XOR per scheduled wallet |
| ---------- | ----: | ----------: | ----------: | ---: | -------: | ---: | ---------------------------------------: |
| Hourly     |     5 |         +37 |         +18 |  −17 |        0 |   +1 |                                +0.001886 |
| Hourly     |    10 |         +43 |         +21 |  −18 |        0 |   +1 |                                +0.001193 |
| Persistent |     5 |         +44 |         +22 |  −21 |        0 |    0 |                                +0.003772 |
| Persistent |    10 |         +48 |         +24 |  −21 |       −1 |    0 |                                +0.001634 |

## Method and limits

We [fixed the comparison](protocol.md) before replay and changed one number in the [previous regime rule](../smart-regime-odds/README.md). During each 14-day grant, a wallet group can sign up to one or two early purchases. This limit applies only to purchases that would otherwise wait for hourly confirmation. Regular purchases and sales follow their existing rules.

An early purchase requires a first eligible watch from a wallet that has paid no fees, with more than 25 hours left. The existing entry and half-depth exit checks must pass. There must be at least 14 fully elapsed daily starts with observations in the same panel, a matching regime and a forecast of a later signature below both 50% and the pooled rate. The second wallet must wait for the receipt of the first buy and pass its own checks on a fresh quote. All wallets participate in the shared reservation system. A failed buy still consumes a slot. No signed order is cancelled.

Each pair shares its schedule’s wait-only reference history, filtered at grant start. The timing stresses retain the mixed-delay history. The policy cannot see future delays. Its own earlier reconciled receipts can affect later decisions within the same wallet, panel, schedule and calendar phase. Consequently, the change in total filled orders can differ from twice the number of new early buys.

The 48 primary comparisons combine five or ten wallets, three seeds, settlement haircuts of 25 or 50 basis points, full or half sale depth, and two assumptions about reserves. Ordinary liquidity resets to recorded reserves each hour. Persistent impact carries simulated consumption across unchanged observations. [Mixed delays](../smart-cohort/protocol.md) use six-hour blocks weighted 70% fast, 20% slow and 10% stressed, spanning 12 seconds to one hour. These are assumptions. There is no measured user latency distribution or guarantee that independent wallets can coordinate reservations.

Only two development panels ending December 16, 2026 at 06:00 UTC were used. The 14 disjoint starts include ten approvals. Repeated clocks, wallets and overlapping windows do not increase the number of independent market periods. Repeated development experiments can still overfit this history. No thresholds were tuned to this result. The holdout stayed untouched. No live orders, strategy deployment or app changes were made.

## Verification

Runs in eight and seven partitions produced byte-identical records and matching summaries for all 64 schedules. Each one-entry primary control matched the corresponding archived regime record exactly. Checks covered the timing of confirmations, receipt ordering, reservations, the two-signature limit, fees, wallet balances and forecasts based on completed history. An independent recount of orders and net cash agreed with the reported primary totals.

All 16 study tests and 93 related regression tests passed across 20 files. Prettier and ESLint passed. The scoped TypeScript comparison matched the 370 existing baseline diagnostics with no new errors.

## Reproduction

Use Node 26 and the repository's pinned Yarn dependencies. From the repository root, verify the [evidence](evidence.sha256) and rebuild the [summary](summary.json) directly from the [archive](replay.ndjson.gz).

```sh
set -eu
out="$(mktemp -d)"
script=scripts/bots/smart-second-entry
report=docs/reports/smart-second-entry
shasum -a 256 -c "$report/evidence.sha256"
node --import tsx "$script-study.ts" --manifest | cmp - "$report/protocol.sha256"
node --import tsx "$script-report.ts" "$report/replay.ndjson.gz" > "$out/summary.json"
cmp "$report/summary.json" "$out/summary.json"
```

To rerun the [study](../../../scripts/bots/smart-second-entry-study.ts) from the pinned development panels, continue in the same shell. The [cap patch](../../../scripts/bots/smart-second-study.patch) applies only to a private copy. For parallel replay append a zero-based part index and part count to the study command. Run each part once per fresh output directory.

```sh
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(cd "$root" && node --import tsx "$script-study.ts" "$out/trials")
node --import tsx "$script-report.ts" --pack "$out/trials" > "$out/replay.ndjson.gz"
node --import tsx "$script-report.ts" "$out/trials" > "$out/repeated.json"
cmp "$report/summary.json" "$out/repeated.json"
```

The [report code](../../../scripts/bots/smart-second-entry-report.ts) audits both policies against the decision rules and paired clocks. The archive stores all 64 schedules in design order. Each primary line contains the original and revised regime rules plus the two-entry pooled comparison. Its one-entry pooled control comes from the [pinned previous archive](../smart-regime-odds/replay.ndjson.gz). The other 16 lines contain only the two regime policies.
