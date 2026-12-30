# Smart Admission and replacement purchases under delay

SORA v2 · XOR/DAI · Development replay · December 20, 2026 UTC

**Keep the existing hourly confirmation.** Replaying every entry check improved the replacement forecast over [Smart Requote](../smart-requote/README.md). It still overestimated signing and filling by a wide margin. The proposed rule advanced zero buys and changed no trading outcomes across 48 paired scenarios. It failed the [qualification criteria](protocol.md). No app or live trading changes were made. The holdout was untouched.

## Where the replacement was lost

Each column follows 1,262 first unsigned watches on the unchanged [Smart Queue](../smart-queue/README.md) path. The ordinary book resets on each observed sample. The persistent book carries local price impact across identical samples. A replacement is the wallet's first subsequent signed purchase before expiry, even if its eventual size changes.

| Outcome after the watch                                  | Ordinary | Persistent |
| -------------------------------------------------------- | -------: | ---------: |
| No later buy reached the reservation check               |      956 |      1,014 |
| A buy was refused and none was subsequently signed       |       58 |         68 |
| First signed buy failed and paid a fee                   |        4 |          0 |
| First signed buy filled and exited profitably after fees |      244 |        180 |
| Total                                                    |    1,262 |      1,262 |

Of the 248 ordinary signatures, 74 followed an earlier refusal. Of the 180 persistent signatures, 16 followed a refusal. No replacement signed exactly one hour after its watch on either book. The forecast assigned 4.46% to that outcome. Most unsigned waits never produced an order eligible to reserve liquidity. A shorter queue alone would leave that problem unresolved.

The new [projection](../../../scripts/bots/smart-admission-path.ts) resumes the original wallet with its launch cap, observed receipts and current watch on earlier relative reserve paths. Each projected buy must pass the trading signal, pricing, size, fees, exit support, timing, confirmation, final validation and reservation. The first order and its receipt are separate events. Projected peers share the same initial watch across five or ten slots. Their first purchases compete on a separate mixed delay clock with a shared congestion regime. The projection assumes replenishment each hour and stops peers after their first receipt. Actual evaluation retains the complete multi-wallet ledger including later purchases and sales.

## Forecast accuracy

Lower Brier scores mean smaller squared probability errors. Each endpoint includes unsigned waits. A paid miss counts as signed and unfilled. Requote fill rates use the archived signed rate minus its miss rate, both rounded down to basis points.

| Measure                        | Ordinary sign | Ordinary fill | Persistent sign | Persistent fill |
| ------------------------------ | ------------: | ------------: | --------------: | --------------: |
| Observed                       |        19.65% |        19.33% |          14.26% |          14.26% |
| Requote prediction             |        98.63% |        84.83% |          98.57% |          85.17% |
| Full checks prediction         |        64.29% |        63.99% |          63.74% |          63.45% |
| Requote Brier                  |         0.778 |         0.566 |           0.831 |           0.626 |
| Full checks Brier              |         0.442 |         0.438 |           0.421 |           0.418 |
| Earlier completed starts Brier |         0.154 |         0.154 |           0.162 |           0.162 |
| Always unsigned Brier          |         0.197 |         0.193 |           0.143 |           0.143 |

The [history benchmark](../../../scripts/bots/smart-admission-scores.ts) averages completed start rates within a schedule and panel, starting with one success and one miss. Full checks beat Requote for signing on seven of eight ordinary dates and all eight persistent dates. For fills they improved four and five dates respectively. The pooled improvement over Requote remained positive after removing any one date. Both simple baselines still beat full checks on both endpoints.

Only three of the eight watch dates produced any later signature. For example, the model predicted an 87% signing rate on August 23 and none of those 180 watches signed. On December 2 it predicted about 45% under both books. Ordinary replenishment produced 120 signatures from 156 watches and persistent impact produced 36. Replaying the checks cannot establish that an earlier price path represents the new market or that all peers will see the same opportunities.

## Why trading stayed unchanged

The [entry rule](../../../scripts/bots/smart-admission-model.ts) considers buying immediately only when fewer than half the projected paths produce a subsequent signature. That happened for 400 ordinary and 406 persistent watches. **None had positive modeled immediate spendable XOR after fees at either sale depth**, even before excluding the best path. Waiting still produced 64 profitable first purchases in the ordinary subset and 28 in the persistent subset. The remaining ordinary attempts included four paid misses.

Across all watches, 180 in each book had positive immediate mean cash at half sale depth. All lost that advantage when the best historical origin was removed. The modeled sale step includes retry fees, delayed receipts and the debit for unsold inventory. It approximates sale timing in hourly buckets on exogenous reserves. The paired evaluation uses the actual simulated sale policy and shared reserves.

| Measure shared by control and candidate               |  Ordinary | Persistent |
| ----------------------------------------------------- | --------: | ---------: |
| Spendable XOR change per scheduled wallet, after fees | +0.020538 |  +0.021754 |
| Same measure excluding the best start                 | +0.007413 |  +0.008206 |
| Network and pool fees per scheduled wallet, XOR       |  0.043735 |   0.037999 |
| Filled orders                                         |     1,011 |        881 |
| Completed cycles                                      |       492 |        431 |
| Idle approvals out of 1,800                           |     1,436 |      1,506 |
| Paid failures, buys / sales                           |     4 / 5 |      0 / 5 |
| Unsold positions                                      |        27 |         19 |
| Pending orders                                        |         8 |          0 |
| Worst individual drawdown                             |     7.91% |      7.91% |
| Scenarios meeting every improvement criterion         |    0 / 24 |     0 / 24 |

Each book includes 2,520 scheduled sessions starting with 10 XOR each, a 2 XOR network budget and no compounding. Refused sessions contribute zero. Unsold DAI contributes no spendable XOR. The primary design crosses five or ten wallets, full or half sale depth, 25 or 50 bp settlement haircuts and three mixed delay seeds from [12 seconds to one hour](../smart-cohort/protocol.md).

These are repeated simulations on the same 14 disjoint development starts through December 16 at 06:00 UTC. Ten starts qualified and only eight contributed watches. Wallets and timing draws do not supply independent market histories. The results cannot establish live profitability. Any future comparison should first test whether historical reserve paths reproduce the frequency of eligible quotes across different starts, with the completed-start rate as a benchmark.

## Verification

Two runs using eight and seven partitions produced byte-identical paired replays and summaries. All 48 inactive runs reproduced the previous control after normalizing the order of the schedule and mode fields. Wallet records, reservations, rotation logs, denials and orders matched exactly. Changing only later market depth changed subsequent trades while leaving the initial decision identical.

The 57 focused admission, queue and replacement tests passed across 12 files. ESLint and Prettier passed. The scoped TypeScript comparison, including the patched private ledger, produced the same 370 pre-existing diagnostics as the baseline.

## Reproducing the comparison

Use Node 26 and the repository's pinned dependencies. The [study](../../../scripts/bots/smart-admission-study.ts) applies the [resume patch](../../../scripts/bots/smart-admission-ledger.patch) inside a disposable calibration snapshot. The archived engine and previous reports stay unchanged. No network access or running wallet is required. From the repository root, choose a fresh output directory and run the following commands.

```sh
set -eu
out="$(mktemp -d)"
report=docs/reports/smart-admission
script=scripts/bots/smart-admission
shasum -a 256 -c "$report/evidence.sha256"
node --import tsx "$script-study.ts" --manifest | cmp - "$report/protocol.sha256"
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(cd "$root" && node --import tsx "$script-study.ts" "$out/trials")
node --import tsx "$script-report.ts" --pack "$out/trials" > "$out/replay.ndjson.gz"
node --import tsx "$script-report.ts" "$out/replay.ndjson.gz" > "$out/summary.json"
cmp "$out/summary.json" "$report/summary.json"
```

For parallel replay, append a zero-based part number and total count to the study command and run each part once into the same fresh directory. To verify the recorded results without rerunning the market replay, pass the [archive](replay.ndjson.gz) to the [report script](../../../scripts/bots/smart-admission-report.ts). The [summary](summary.json) includes the full decision criteria per schedule. The [manifest](protocol.sha256) binds the decision model and the scoring rules. The [evidence hashes](evidence.sha256) also cover the later reporting and test code.
