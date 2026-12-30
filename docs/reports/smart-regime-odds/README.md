# Smart replacement odds by market regime

SORA v2 · XOR/DAI · Development simulation · December 20, 2026 UTC

**One carefully limited early purchase improved trading in all 48 comparisons.** Spendable XOR after fees rose, more orders filled and fewer approved wallets sat idle. Failures and worst drawdown stayed unchanged. The regime forecast beat both historical benchmarks for signing and filling, but the simpler pooled rule made exactly the same trades. The evidence supports further paper testing of the simpler rule. It does not establish a benefit from trading on regime differences.

The [frozen protocol](protocol.md) used development data through December 16, 2026 at 06:00 UTC. The holdout was untouched. No live orders were submitted and the app's strategy is unchanged.

## Trading outcomes

The candidate can advance only the first qualifying unsigned quote in a wallet group during a 14-day session. It needs at least 14 fully elapsed daily starts with watches, a historical same-regime match and predicted replacement signing odds below both 50% and the pooled rate. It retains the approved size, queue reservation and final order checks. Half-depth historical sale quotes must cover fees, survive a one-hour delay and show support for an additional sale fee in the past week. The pooled version uses the same safeguards and a 50% signing threshold without conditioning on regime.

Each column compares unchanged hourly confirmation with the candidate. It covers 2,520 scheduled wallet sessions, including 1,800 approvals. Each session starts with 10 XOR and a 2 XOR fee budget. Refused sessions contribute zero, unsold DAI adds no spendable XOR, and balances do not compound.

| Metric                                                    |    Ordinary liquidity |     Persistent impact |
| --------------------------------------------------------- | --------------------: | --------------------: |
| Mean spendable XOR change per scheduled wallet after fees | +0.020538 → +0.025782 | +0.021754 → +0.026628 |
| Increment per scheduled wallet                            |             +0.005244 |             +0.004874 |
| Mean spendable XOR change per approved wallet             | +0.028753 → +0.036094 | +0.030456 → +0.037279 |
| Pool and network fees per scheduled wallet, XOR           |   0.043735 → 0.053494 |   0.037999 → 0.044341 |
| Filled orders                                             |         1,011 → 1,239 |           881 → 1,029 |
| Completed cycles                                          |             492 → 606 |             431 → 505 |
| Idle approvals                                            |         1,436 → 1,328 |         1,506 → 1,434 |
| Paid failures                                             |                 9 → 9 |                 5 → 5 |
| Unsold positions                                          |               27 → 27 |               19 → 19 |
| Pending orders                                            |                 8 → 8 |                 0 → 0 |
| Worst individual drawdown                                 |         7.91% → 7.91% |         7.91% → 7.91% |

Each book had 72 early purchases across just three start dates. All 72 affected wallets finished their sessions with positive spendable XOR changes. Under ordinary replenishment 108 previously idle approvals became active and profitable. With persistent impact 92 became active and profitable while 20 other approvals became idle. That displacement matters when wallets compete for the same pool.

**Concentration is substantial.** The August 23 start accounted for 72.4% of incremental spendable XOR under ordinary replenishment and 77.9% under persistent impact. Removing that whole date left gains of +0.001558 and +0.001159 XOR per remaining scheduled wallet. The other dates with incremental gains were July 26 and September 6. Every schedule retained positive incremental cash after deleting any one start. The date deletion keeps later predictions fixed.

No schedule satisfied every [economic criterion](../smart-queue/protocol.md). All 48 improved spendable XOR, fills and idle counts. None reduced paid failures or worst drawdown. Fifteen ordinary and nineteen persistent controls already had zero failures, making a strict reduction impossible there. The original requirement remains in force for this experiment.

## How well did the odds predict a replacement?

The 1,262 watches per book are the unchanged control's first eligible unsigned quotes. A signature counts the first later submitted buy. A fill requires its successful receipt. A profitable replacement must also exit with positive spendable XOR after fees. An unsigned wait scores zero on all three outcomes. A paid miss scores one only for signing.

| Book and price regime   | Dates | Watches | Predicted signing | Actual signing | Fills |
| ----------------------- | ----: | ------: | ----------------: | -------------: | ----: |
| Ordinary, falling       |     6 |     926 |            29.05% |   128 (13.82%) |   128 |
| Ordinary, range-bound   |     2 |     308 |            36.07% |   100 (32.47%) |    96 |
| Ordinary, rising        |     1 |      28 |            50.00% |    20 (71.43%) |    20 |
| Persistent, falling     |     6 |     908 |            28.05% |   144 (15.86%) |   144 |
| Persistent, range-bound |     3 |     354 |            36.69% |    36 (10.17%) |    36 |
| Persistent, rising      |     0 |       0 |                 — |              — |     — |

Regimes can share a start date. Only one date contributed rising observations, all on the ordinary book. The model still overestimated aggregate signing rates at 31.23% predicted versus 19.65% observed on the ordinary book and 30.47% versus 14.26% with persistent impact.

Lower Brier scores mean smaller squared probability errors. The simple history benchmark uses earlier disjoint starts. The pooled forecast uses all earlier matured rolling starts without conditioning on regime. The earlier [Smart Admission](../smart-admission/README.md) simulation supplied the full-check forecast. Its profit estimate averages the two modeled sale-depth win rates.

| Endpoint                   | Regime | Pooled | Simple history | Full checks | Always zero |
| -------------------------- | -----: | -----: | -------------: | ----------: | ----------: |
| Ordinary signature         | 0.1364 | 0.1552 |         0.1541 |      0.4417 |      0.1965 |
| Ordinary fill              | 0.1363 | 0.1550 |         0.1541 |      0.4377 |      0.1933 |
| Ordinary profitable exit   | 0.1359 | 0.1545 |         0.1541 |      0.1447 |      0.1933 |
| Persistent signature       | 0.1338 | 0.1513 |         0.1619 |      0.4211 |      0.1426 |
| Persistent fill            | 0.1338 | 0.1513 |         0.1619 |      0.4177 |      0.1426 |
| Persistent profitable exit | 0.1338 | 0.1510 |         0.1619 |      0.1331 |      0.1426 |

For signing and filling, the advantage over both historical benchmarks survived deleting each date in turn. For profitable exits, the earlier full-check model had a slightly lower error with persistent impact. A [separate rolling check](rolling.md) also found lower signing and fill errors than both historical rates with both wallet counts and both books. Those windows overlap and share market history with the main comparison.

## Method and limits

A watch is a supported entry quote awaiting confirmation. Each approved wallet contributes at most one fresh watch when the buy queue is free, the wallet has incurred no charges and more than 25 hours remain. The [model](../../../scripts/bots/smart-regime-odds-model.ts) compares the price of DAI in XOR with its level a day earlier. It identifies a rising or falling market only for moves larger than both the 50 bp quote haircut and the typical daily move over the preceding seven days. All other watches are range-bound.

For each [delay schedule](../smart-cohort/protocol.md) and book, the unchanged strategy simulated 177 daily starts. A later decision can use a start only once its entire 336-hour window has elapsed, and only in the same panel and execution scenario. Wallets split one date's weight. A rolling date has one fourteenth of a full grant's weight. Regimes borrow two grants' worth of observations at the pooled rate, so sparse groups stay close to that benchmark. The odds predict a replacement by expiry. The model does not know the next inclusion time or the actual trading decisions of competing wallets.

The 48 primary cases span five or ten wallets, 25 or 50 bp settlement haircuts, full or half sale depth, three simulated clocks with delays from 12 seconds to one hour, and two replenishment assumptions. Ordinary liquidity resets at every hourly observation. Persistent impact carries simulated consumption across unchanged observations. The same 14 disjoint development starts underlie all 48 comparisons. Ten received approval and eight produced watches. Only these dates determine the decision. The repeated wallets, clocks and daily starts do not supply independent evidence of future profitability.

## Verification

Two full runs with eight and seven partitions yielded byte-identical paired records, including daily ledger digests, and identical summaries. All 48 shadow replays matched Smart Admission. The four rolling five-wallet control histories that already existed also matched. A timing test confirmed that a grant expiring one millisecond late was excluded even when later market depth changed.

All 72 focused tests across 16 files passed. Prettier and ESLint passed. The scoped TypeScript comparison reproduced the existing 370 baseline diagnostics with no additional errors.

## Reproduction

Use Node 26 and the repository's pinned dependencies. The [study](../../../scripts/bots/smart-regime-odds-study.ts) runs in a private copy of the archived engine. The [report](../../../scripts/bots/smart-regime-odds-report.ts) can also check the [saved archive](replay.ndjson.gz) without replaying market data.

```sh
set -eu
out="$(mktemp -d)"
script=scripts/bots/smart-regime-odds
report=docs/reports/smart-regime-odds
shasum -a 256 -c "$report/evidence.sha256"
node --import tsx "$script-report.ts" "$report/replay.ndjson.gz" > "$out/summary.json"
cmp "$report/summary.json" "$out/summary.json"
```

To regenerate the paired trials, continue in the same shell. For parallel replay append a zero-based part number and the number of parts to the study command. Run every part once in the same fresh output directory.

```sh
node --import tsx "$script-study.ts" --manifest | cmp - "$report/protocol.sha256"
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(cd "$root" && node --import tsx "$script-study.ts" "$out/trials")
node --import tsx "$script-report.ts" --pack "$out/trials" > "$out/replay.ndjson.gz"
node --import tsx "$script-report.ts" "$out/trials" > "$out/repeated.json"
cmp "$report/summary.json" "$out/repeated.json"
```

Each archive record contains the full primary trials and the compact daily labels with a digest of the daily ledger. The [summary](summary.json) preserves each scenario's cash and decision criteria. The [source manifest](protocol.sha256) and [secondary check](rolling.sha256) pin the designs. The [evidence manifest](evidence.sha256) also binds the final scores, reporting code and tests.
