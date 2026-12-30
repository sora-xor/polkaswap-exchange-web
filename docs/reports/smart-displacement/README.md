# Did Smart earn enough to justify the trades it displaced?

SORA v2 · XOR/DAI · Development simulation · December 21, 2026 UTC

**Keep the existing one-entry rule.** Every extra purchase the model made on the primary schedules closed profitably after fees. The wallet groups earned less XOR overall because the extra purchase often used their only early-entry opportunity. In those cases, a different wallet missed a more valuable order 11 days later.

## Results across all scheduled wallets

Each row contains 2,520 fresh wallet allocations, 1,800 of them approved, distributed across 24 mixed-delay schedules. Net XOR and fees are means per scheduled wallet session. Net XOR is the change in spendable balance after pool and network fees. Idle counts cover approved sessions with no submissions. A fill is one successful buy or sale. A round trip requires sale of the whole lot.

| Liquidity  | Rule                  |   Net XOR | Network fees in XOR | Fills | Round trips | Idle wallets | Idle groups | Paid failures | Unsold | Pending | Worst drawdown |
| ---------- | --------------------- | --------: | ------------------: | ----: | ----------: | -----------: | ----------: | ------------: | -----: | ------: | -------------: |
| Hourly     | Reference             | +0.025782 |            0.053494 | 1,239 |         606 |        1,328 |          80 |             9 |     27 |       8 |          7.91% |
| Hourly     | Fees only             | +0.022353 |            0.053815 | 1,247 |         610 |        1,324 |          56 |             9 |     27 |       8 |          7.91% |
| Hourly     | Fees and displacement | +0.022512 |            0.053902 | 1,249 |         611 |        1,323 |          56 |             9 |     27 |       8 |          7.91% |
| Persistent | Reference             | +0.026628 |            0.044341 | 1,029 |         505 |        1,434 |          80 |             5 |     19 |       0 |          7.91% |
| Persistent | Fees only             | +0.023398 |            0.046374 | 1,077 |         529 |        1,414 |          56 |             5 |     19 |       0 |          7.91% |
| Persistent | Fees and displacement | +0.023398 |            0.046374 | 1,077 |         529 |        1,414 |          56 |             5 |     19 |       0 |          7.91% |

The fee screen accepted all 48 replacement opportunities per liquidity assumption from the [previous one-hour experiment](../smart-idle-timing/README.md). Including displacement rejected one of them under hourly replenishment, saving 0.401165 XOR across all schedules there. It changed no decision under persistent impact. The model beat the existing reference on spendable cash in one of 48 primary comparisons. No comparison retained a positive increment after dropping its strongest start. Failures and worst drawdown remained unchanged.

## Where the XOR went

The [attribution](../../../scripts/bots/smart-displacement-attribution.ts) reconciles the entire group against the reference. Values below are summed XOR across repeated simulations of the **fees and displacement** policy, with no compounding. Totals use exact amounts before rounding.

| Source of change                                        |        Hourly |    Persistent |
| ------------------------------------------------------- | ------------: | ------------: |
| Added lots after pool costs, before network fees        |    +10.559140 |    +10.791247 |
| Paid network fees on those lots                         |     −9.401938 |     −9.601979 |
| **Added lots after all fees**                           | **+1.157202** | **+1.189269** |
| Remaining trades of the same buyers                     |             0 |             0 |
| Trades of other wallets in directly affected groups     |     −9.157529 |     −9.570451 |
| Other grants affected through changed receipt histories |     −0.238790 |     +0.240717 |
| **Total change from the reference**                     | **−8.239116** | **−8.140465** |

All added purchases came from just two start dates.

- **August 9** accounted for all 24 profitable activations among the 80 originally idle groups in either simulation. The purchases earned a combined 0.604419 XOR. They took about 29 hours to sell on average. All 24 of these groups stayed idle under the reference. Removing this date removes all the gains in previously idle groups.
- **August 23** had almost identical entry economics. The mechanical comparison forecast roughly 43–46 hours of occupied capital. Sales actually took about 304 hours. A different wallet presented an eligible watch 264 hours after the early order in every schedule. The model displaced 23 peer round trips with hourly replenishment and 24 with persistent impact. Those grants produced less XOR in every case where the extra order was placed.

Changes in the next grant on September 6 also mattered. The hourly simulation completed 19 fewer round trips there without a new intervention. Across all dates the 47 added lots therefore yielded just five extra round trips. With persistent impact, 48 added lots produced 24 additional round trips.

## Why the forecast missed displacement

The [study](../../../scripts/bots/smart-displacement-study.ts) gave an approved group that had never submitted a purchase one extra chance. It skipped the first fresh proposal and checked for a new one in the next signal hour. The rotating wallet could change. Ordinary orders had priority. Any submitted buy ended the option, including a failed or pending one. Each group could sign at most one early order across the entire 336-hour grant. Its later inactivity was unknown at decision time.

The [fee model](../../../scripts/bots/smart-displacement-model.ts) estimates whether a proposed lot can be fully sold for a positive cash gain by the last observed close. It uses only approved one-entry grants that had expired at the current grant start. Within each matching schedule, panel and nonoverlapping phase, each grant contributes one vote divided equally among wallets that signed. A miss pays its fee. Each partial sale credits actual historical proceeds scaled by the guaranteed DAI value at the signing spot. The forecast stretches each historical inclusion delay to at least the current wallet's estimate. It charges repeated fees and excludes receipts beyond hour 335. An unclosed position gets no credit for remaining DAI.

The fee screen requires at least two prior signing grants, a majority of positive completions by weight and positive expected spendable cash. The second screen estimates the lost positive wallet earnings from earlier grants that were still unsigned at the same age. It charges all affected wallets during the pending buy and one wallet's expected share during the subsequent holding period. Its projection assumes the past trades' relative proceeds and receipt success transfer to the new opportunity. The actual simulation reprices at inclusion, including all shared reservations and peer effects.

The [audit of mechanical orders](../../../scripts/bots/smart-displacement-scores.ts) includes proposals the new model rejected. Among groups that would later trade, expected displaced cash summed to 0.098918 XOR with hourly replenishment and 0.086794 XOR with persistent impact. The observed shortfall on other trades was **9.570451 XOR** under either assumption. The model underestimated how long the position would stay open and how much of the opportunity belonged to other wallets.

We also checked whether the identical later wallet, timestamp, amount, minimum and reserves still passed the reference's supported-watch test when its early slot was hypothetically free. All 24 later watches per liquidity assumption passed. With the slot used, all 24 failed. This isolates the decision at the watch. The full ledger comparison also includes subsequent price and history changes.

## What if Smart reserves the early order?

After seeing the missed peer orders, we froze a [separate exploratory rule](slot.md). At grant start it checked whether any of the three market directions could qualify for the reference's early order given a supported signal. It used only expired historical labels. If any direction qualified, the rule kept the slot free. This check did not use the direction that would actually occur.

Reservation blocked all 47 remaining purchases under hourly replenishment and all 48 under persistent impact. The resulting ledgers matched the reference exactly on all 64 schedules. That protected the later orders and gave up all 24 profitable activations of idle groups in each simulation. This diagnostic was ineligible for selection.

## Delays and overlapping starts

The 12 fixed-delay checks used half sale depth, a 50 basis point haircut and seed 17. At 12–90 seconds and 3–15 minutes, all added lots closed profitably. Group cash fell in all eight of those comparisons. With a full hour of delay **none of the eight added orders across four checks recovered their fees by expiry**. Three checks ended with an additional unsold position and two had an extra paid failure. Across all fixed delays, worst drawdown increased by as much as 1.98 percentage points.

The only cash improvement in the 12 checks was +0.000534 XOR per scheduled wallet with five wallets, persistent impact and a one-hour delay. Removing its strongest start changed the result to −0.021230 XOR.

The four additional schedules below each used 163 overlapping daily starts with 107 approvals. All changes compare the displacement model with the reference. Paid failures and worst drawdown were unchanged. Overlapping dates share observations and cannot serve as independent confirmation.

| Liquidity  | Wallets | Fills | Round trips | Idle wallets | Net XOR per scheduled wallet | After best start removed |
| ---------- | ------: | ----: | ----------: | -----------: | ---------------------------: | -----------------------: |
| Hourly     |       5 |   +26 |         +13 |          −13 |                    −0.001310 |                −0.001428 |
| Hourly     |      10 |   +22 |         +11 |          −11 |                    −0.000619 |                −0.000677 |
| Persistent |       5 |   +28 |         +14 |          −14 |                    −0.001454 |                −0.001573 |
| Persistent |      10 |   +20 |         +10 |          −10 |                    −0.000536 |                −0.000594 |

## Evidence and limitations

Each primary simulation combines five or ten wallets, full or half sale depth, 25 or 50 basis point haircuts and three timing seeds. The delay profile changes every six hours with 70% fast, 20% slow and 10% stressed blocks, spanning 12 seconds to one hour. The hourly simulation resets the wallets' price impact at every close. Persistent impact carries forward while observations stay unchanged.

Each wallet receives 10 XOR plus 2 XOR for network fees. Sessions start fresh and declined allocations contribute zero. Unsold DAI may retain market value. It contributes no spendable XOR until sold. The [summary](summary.json) also reports marked balances.

The [primary protocol](protocol.md) was frozen before scoring. No thresholds were tuned against the results. Only the two development panels through December 16, 2026 at 06:00 UTC were used. They have been studied repeatedly. The primary schedules share just 14 disjoint start dates, ten approved. After removing the strongest date across all schedules, the model trailed by 0.003779 XOR per scheduled wallet under hourly replenishment and 0.003737 XOR under persistent impact. No primary comparison met the [joint criteria](../smart-queue/protocol.md). Some reference schedules already had zero paid failures. Allowing ties on failures would still leave the shortfall in cash.

The holdout stayed untouched. No application settings, signing behavior or live trading changed. These simulations cannot establish future profitability.

## Verification

Two runs partitioned seven and eight ways produced byte-identical outputs over 64 schedules each. The archives and second run produced the same summary. Independent receipt accounting reconciled all ten primary policy and liquidity combinations. The [replay audit](../../../scripts/bots/smart-displacement-audit.ts) checks the inputs to the decisions and verifies the resulting orders against the prior ledgers.

All 24 new unit tests and 154 related regression tests passed. Prettier and ESLint passed. Scoped TypeScript checks reproduced the existing 370 diagnostics with no new errors.

## Reproduction

Use Node 26 and the repository's pinned Yarn dependencies. From the repository root, verify the [primary archive](replay.ndjson.gz) and [exploratory archive](slot.ndjson.gz) and rebuild the summary against the earlier reference and one-hour ledgers.

```sh
set -eu
out="$(mktemp -d)"
s=scripts/bots/smart-displacement
r=docs/reports/smart-displacement
shasum -a 256 -c "$r/evidence.sha256"
node --import tsx "$s-study.ts" --manifest | cmp - "$r/protocol.sha256"
node --import tsx "$s-slot.ts" --manifest | cmp - "$r/slot.sha256"
node --import tsx "$s-report.ts" "$r/replay.ndjson.gz" "$r/slot.ndjson.gz" > "$out/summary.json"
cmp "$r/summary.json" "$out/summary.json"
```

Continue in the same shell to repeat both simulations from an isolated snapshot. Each study also accepts a zero-based part number and part count after the output path for parallel runs.

```sh
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(cd "$root" && node --import tsx "$s-study.ts" "$out/main" && node --import tsx "$s-slot.ts" "$out/slot")
node --import tsx "$s-report.ts" "$out/main" "$out/slot" > "$out/repeated.json"
cmp "$r/summary.json" "$out/repeated.json"
yarn test:unit tests/unit/scripts/bots/smart-displacement-*.spec.ts
```
