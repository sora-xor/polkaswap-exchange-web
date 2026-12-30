# Smart under execution delays and shared liquidity

SORA v2 · XOR/DAI · December 20, 2026 UTC · Development simulation

**Keep the current Smart policy unchanged.** Spreading quotes increased fills and reduced failed transactions in every primary comparison, but neither schedule reduced idle approvals in any of the 24 comparisons. Gains depended heavily on queue position, depth and start date. The results do not establish profitability for users. No application behavior, wallet settings or live orders changed. The holdout remained untouched.

## What a wallet earned

The [original protocol](protocol.md) compares synchronized requests on the hour with a fresh random offset of 0–899 seconds per wallet each hour. The [fixed schedule](phase.md) is a follow-up that holds each wallet's first offset constant through its 336-hour session. It resets at the next session. It was specified after early results were visible, so it cannot qualify for promotion.

Each column contains the same **2,520 simulated wallet sessions**, including 1,800 approved and 720 refused at zero. They repeat **14 distinct starts** across three seeds, two wallet counts, two sale depths and two settlement haircuts. Each wallet starts with 10 XOR. Each session has equal weight, so a ten-wallet scenario contributes twice as many rows as a five-wallet one. The decision rule evaluates each scenario separately. These are dependent replays, without compounding or independent statistical trials.

| Primary results                                     | Synchronized | Random each hour | Fixed per wallet |
| --------------------------------------------------- | -----------: | ---------------: | ---------------: |
| Mean change in spendable XOR after fees             |    −0.009184 |        −0.000205 |        +0.012845 |
| Mean change including estimated sale of inventory   |    −0.007184 |        +0.010690 |        +0.017318 |
| Mean network and pool fees in XOR, already deducted |     0.047861 |         0.055991 |         0.044263 |
| Sessions with a cash gain / loss                    |    141 / 633 |        313 / 303 |        243 / 179 |
| Approved sessions without an order                  |        1,026 |            1,184 |            1,378 |
| Sessions paying fees with no fill                   |          624 |              244 |              134 |
| Sessions with a fill                                |          150 |              372 |              288 |
| Fills / completed round trips                       |    531 / 263 |        965 / 469 |        825 / 407 |
| Paid failures on buys / sales                       |      628 / 3 |         324 / 44 |         212 / 11 |
| Failures caused by other fills after signing        |          624 |              340 |              210 |
| Unsold positions / pending orders                   |        5 / 1 |           27 / 0 |           11 / 0 |
| Worst individual drawdown                           |        7.04% |            7.04% |            7.98% |

Idle means approved with no signed order. Every paid failure counts as activity. Of the sessions that became idle with fixed timing, 308 had previously paid fees without a fill and 71 had previously traded. Only 21 previously idle sessions gained a fill. The fixed schedule saved fees and enabled more completed trades overall, but also excluded some previously active wallets.

The [summary](summary.json) reproduces the [paired outcomes](paired/) and [fixed outcomes](fixed/). **Zero of 24** original comparisons passed every requirement. Random offsets increased cash in 16, delivered positive cash in 13, reduced worst drawdown in nine and avoided additional open positions in seven. The cash improvement survived dropping any one start in 11. Fixed offsets improved cash in 24, delivered positive cash in 21, reduced worst drawdown in 14, avoided additional open positions in 18 and retained a positive advantage after omitting any one start in 22. None met all requirements.

## Who benefits

Mean spendable XOR changes below average the three paired seeds. Depth applies to sales. The buying pool is common. The signed minimum always includes 50 basis points of protection. A 25 bp settlement haircut leaves some room for adverse pool moves, while a 50 bp haircut consumes that allowance.

| Wallets | Sale depth | Settlement haircut | Synchronized |   Random |    Fixed |
| ------: | ---------: | -----------------: | -----------: | -------: | -------: |
|       5 |       100% |              25 bp |     +0.00925 | +0.02004 | +0.03085 |
|       5 |       100% |              50 bp |     +0.00394 | +0.00990 | +0.03099 |
|       5 |        50% |              25 bp |     −0.00599 | +0.00480 | +0.02695 |
|       5 |        50% |              50 bp |     −0.01622 | −0.01983 | +0.00615 |
|      10 |       100% |              25 bp |     −0.00890 | +0.00758 | +0.01745 |
|      10 |       100% |              50 bp |     −0.01310 | +0.00476 | +0.01298 |
|      10 |        50% |              25 bp |     −0.01434 | −0.00571 | +0.00481 |
|      10 |        50% |              50 bp |     −0.01425 | −0.01532 | −0.00564 |

- **Queue position.** For each start and scenario, rank the fixed offsets by scheduled quote time, breaking ties by wallet index. The earliest wallet averaged +0.05742 XOR and the last averaged −0.00647 across 336 observations each, including refusals. This is a comparison of assigned times. Receipt order can differ. Across 180 wallet and scenario combinations, 83 had negative cumulative cash under fixed timing. The worst averaged −0.16326 per session.
- **Concentration.** The older panel contains 13 starts, including four refusals. The recent panel contains only one. Fixed offsets averaged +0.00600 on the older panel and +0.10183 on the recent one. Removing the single best start for each arm across every wallet and scenario left −0.01664 for synchronized timing, −0.01004 for random timing and +0.00439 for fixed timing. Among ten-wallet runs alone the fixed result fell from +0.00740 to −0.00030. Among five-wallet runs it fell from +0.02374 to +0.01150.
- **Shared capacity.** In the [five separate pools](paired/primary-5-mixed-100-50-17-separate.json) control with full depth, 50 bp settlement and seed 17, synchronized trading averaged +0.07122 XOR with 94 fills and one failure. With the [same clocks sharing a pool](paired/primary-5-mixed-100-50-17-shared.json), it averaged −0.00732 with 20 fills and 16 failures. The shared result improved to +0.01393 with random offsets and +0.02657 with [fixed offsets](fixed/primary-5-mixed-100-50-17-shared.json). Simulating every user against a private pool overstates the available opportunity in this example.

## Why timing matters

The [entry rule](../../../scripts/bots/smart-recheck-rule.ts) compares a watched price only when the next quote arrives exactly one hour later. Of 5,038 watches with synchronized timing, the engine made 3,168 comparisons, confirmed 2,828 and admitted 180 after confirmation. Randomizing timing every hour produced 10,332 watches, four comparisons and **zero confirmations**. Fixed timing produced 8,730 watches, 5,756 comparisons, 2,644 confirmations and 172 admissions after confirmation. These counts describe decision events, including reconsidered sizes. A decision can still fail before settlement.

Staggering also affects [sale timing](../../../scripts/bots/smart-patience-rule.ts), the [entry price comparison](../../../scripts/bots/smart-arrival-rule.ts) against the latest hourly close and whether a previous receipt blocks the next quote. An unchanged book shortly after the close can look quiet. A same-time receipt blocks the next decision. A positive offset loses the final quote beyond the observed cutoff. These effects can occur in an isolated pool too.

| Five wallets at full depth, 50 bp, seed 17 | Sync mean XOR | Random mean XOR | Fixed mean XOR | Fills in the same order |
| ------------------------------------------ | ------------: | --------------: | -------------: | ----------------------: |
| Immediate                                  |      +0.02036 |        +0.06691 |       +0.07037 |            28 / 68 / 50 |
| 12–90 seconds                              |      +0.01049 |        +0.05471 |       +0.06376 |            28 / 56 / 48 |
| 3–15 minutes                               |      +0.01250 |        +0.01225 |       +0.01989 |            24 / 20 / 22 |
| Mixed                                      |      −0.00732 |        +0.01393 |       +0.02657 |            20 / 43 / 32 |
| One hour                                   |      −0.01001 |        −0.01878 |       −0.01181 |              12 / 4 / 4 |

On the latest start with [quarter-hour observations](paired/quarter-5-q15-100-50-17-shared.json), fixed delays of 15, 30, 45 or 60 minutes yielded two fills and four paid failures for each timing policy at full depth and 50 bp. Each time one wallet gained and four lost. In the 15-minute case the group averaged +0.01329 XOR even though the median wallet lost 0.10002 XOR.

The overlapping 177-start calendar includes the same 14 disjoint starts. At five wallets, full sale depth and 50 bp, random timing reduced idle approvals from 354 to 326 and increased mean cash from +0.00020 to +0.02908. Worst drawdown rose from 7.04% to 10.17% and unsold positions increased from one to five. At half depth, idle approvals fell from 352 to 319, while drawdown rose from 6.88% to 10.02% and unsold positions from four to 12. These overlapping results cannot override the disjoint comparisons.

## When liquidity stays depleted

The original queue restores recorded reserves on every observation. That assumption matters because 1,236 of 1,340 quarter-hour transitions in the last start had identical reserves. The [additional stress](carry.md) keeps each fill's impact through identical observations and resets the book only after a recorded change. It uses the same delays, signatures at fresh prices, wallet priorities and development periods. The [60 comparisons](carry/) include all 24 primary schedules. No partial sales occurred in this stress. The queue stops if one occurs to prevent double-counting depletion.

| Primary results with persistent impact | Synchronized |    Random |     Fixed |
| -------------------------------------- | -----------: | --------: | --------: |
| Mean spendable XOR change              |    −0.009184 | +0.009007 | +0.011059 |
| Fills / completed round trips          |    531 / 263 | 691 / 341 | 727 / 359 |
| Paid failures                          |          631 |       276 |       197 |
| Idle approvals                         |        1,026 |     1,380 |     1,442 |
| Unsold positions                       |            5 |         9 |         9 |
| Worst individual drawdown              |        7.04% |     7.04% |     7.98% |

[No comparison passed every criterion](persistence.json). Fixed timing improved cash in every primary comparison and produced positive mean cash in 19. It increased fills in 20. At ten wallets, half sale depth and 50 bp settlement, fixed timing lost 0.00623 XOR per session on average. The earliest scheduled wallet averaged +0.05549 XOR across all primary cases and the last averaged −0.00670. The overlapping full-depth calendar also lost its apparent idle improvement. Synchronized timing left 356 idle, random timing 361 and fixed timing 368.

These tests identify two issues for future paper validation. A scheduler should preserve consecutive price comparisons while avoiding permanent priority for the same wallet. A capacity estimate should cover competing sales and the possibility that liquidity stays depleted. Neither change has been validated here. Realistic estimates still require independent observations of quote time, inclusion time and pool changes between them.

## Limits and verification

The [paired clock](../../../scripts/bots/smart-cohort-clock.ts) uses the same seed, UTC hour and wallet for each arm. Six-hour blocks share a simulated congestion state. Fast, slow and stressed intervals have assumed weights of 70%, 20% and 10%. Each wallet then draws a signing-to-inclusion delay within its block, ranging from 12 seconds to 60 minutes. The actual queue uses seconds. Smart retains its historical treatment of delays through five minutes as prompt for its internal estimate. No participant latency sample supports those weights. Wallets request fresh quotes at their assigned times and send immediately if approved.

The [shared queue](../../../scripts/bots/smart-cohort-book.ts) prices both directions against the same XYK reserves. An included fill moves the pool, a failure pays only the network cost and a pending order contributes no fee or fill by the cutoff. Failed-order attribution reprices the unchanged signed minimum without intervening fills. The network cost is 0.100020612589707326 XOR for each included order, with a 2 XOR network budget per allocation. Pool fees are approximately 0.6% per side. Half sale depth is a stress assumption. Each session starts afresh with observed reserves. Simulated price impact does not alter the historical signal series. Drawdown uses individual marks and hourly history. It can miss intrahour losses and cannot measure what all wallets would receive by liquidating together.

The [private replay](../../../scripts/bots/smart-cohort-ledger.ts) uses Next entry decisions and the Replacement retry policy. All 61 synchronized solo outcomes reproduced the corresponding [Fee Cover](../smart-feecover/README.md) comparisons. They include 14 starts at two depths with immediate or one-hour execution and five lags on the latest quarter-hour tape. The primary comparison reused the existing development panels ending **December 16 at 06:00 UTC**. Neither repeated seeds nor diagnostics provide new market evidence.

Repeated runs produced byte-identical files. The archive records every order in integer base units and each wallet's change in natural XOR. The tests check all 16,954 simulated orders against signed and settled prices, check fee debits, inventory and cash, compare overlapping and disjoint results at matching starts, and change a future book to confirm that already signed orders are unaffected. The focused TypeScript run still reports the same 370 existing diagnostics in vendored Substrate sources, with byte-identical output to the local baseline. The local checks passed 61 cohort tests, 243 related research tests and 79 application tests. The related tests covered Fee Cover, latency, continuation, opportunity, recheck and unwind suites apart from their separate causality runs. ESLint and Prettier passed for the new sources and tests.

## Reproduce locally

Use the repository's Node 26 and Yarn 4 installation. Run the commands from the repository root. The private snapshot restores the original research sources without modifying the application. The replay commands also accept a zero-based part number and a part count after their directory arguments. Give every part the same destination and run each part once. The files are created exclusively. Keep all shards of one step complete before starting the next step.

```bash
set -e
t=scripts/bots
d=tests/unit/scripts/bots
a=docs/reports/smart-cohort
y=.yarn/releases/yarn-4.18.1.cjs
for name in protocol phase carry evidence
do
  shasum -a 256 -c "$a/$name.sha256"
done
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-calibrate-snapshot.ts")
out=$(mktemp -d)
(
  cd "$lane"
  node --import tsx "$t/smart-cohort-study.ts" "$out/paired"
  node --import tsx "$t/smart-cohort-phase.ts" "$out/paired" "$out/fixed"
  node --import tsx "$t/smart-cohort-carry.ts" "$out/carry"
  node --import tsx "$t/smart-cohort-report.ts" "$out/paired" "$out/fixed" > "$out/summary.json"
  node --import tsx "$t/smart-cohort-report.ts" "$out/carry" > "$out/persistence.json"
  for file in "$out"/*.json "$out"/{paired,fixed,carry}/*.json
  do
    cmp "$file" "$a/${file#"$out"/}"
  done
  node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "$d"/smart-cohort-*.spec.ts
  specs=()
  for file in "$d"/smart-{feecover,latency,continuation,opportunity,recheck,unwind}-*.spec.ts
  do
    [[ "$file" == *-causality* ]] || specs+=("$file")
  done
  node "$y" vitest run --project unit-scripts --maxWorkers=3 --testTimeout=240000 "${specs[@]}"
)
```
