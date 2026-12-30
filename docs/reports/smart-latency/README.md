# Smart XOR/DAI bid delays and fixed fees

SORA v2 · December 19, 2026 · Development results

**Keep the trading change offline.** The candidate avoided four delayed first failures across 177 overlapping starts. Three became idle approvals and one became a filled purchase. The 14 disjoint starts matched the stricter [Arrival](../smart-arrival/README.md) reference on all three principal scenarios. The [promotion criteria](scorecard.json) failed. The holdout and its metadata stayed untouched.

## What the Bots page measures

In **Bots → My bots → Activity**, select a live Smart XOR/DAI bot in the connected wallet. For up to four recent eligible bids within the displayed 50 events the page shows elapsed time between the chain head sampled before signing and the inclusion block. Confirmed buys and paid failures both qualify. The diagnostic requires no new transaction, wallet permission or analytics service. It is separate from signing, settlement and trading policy.

The [ledger filter](../../../src/features/bot-trading/latency/orders.ts) checks the bot, network, account, direction, exact amounts, fee, unique proof and matching activity. The [chain reader](../../../src/features/bot-trading/latency/chain.ts) checks finalized block hashes, signed transaction and receipt effects before using either timestamp. Missing history, a changed connection, inconsistent records or a timeout leaves the interval blank. The [activity panel](../../../src/features/bot-trading/latency/activity.ts) performs bounded sequential reads on demand when the matching activity is visible. It holds timings in memory and does not add them to strategy exports.

**Limits.** The interval includes wallet signing and pre-broadcast checks. It ends at inclusion, excluding subsequent finality and recovery time. The original signing head height was saved without its hash, so the reader uses the canonical block now at that height. A fork at signing cannot be ruled out. Historical timestamp or event state may be pruned. The display is a recent sample, unsuitable for estimating a population failure rate. No live account, funds or live latency data were used in this study. The UI and chain reader were tested against mocks. No production publication was made.

## What the paper strategy learned

The [frozen protocol](protocol.md) and [input hashes](protocol.sha256) fixed one rule. The [simulation](../../../scripts/bots/smart-latency-ledger.ts) uses the same observation format as the browser, with quote time standing in for the pre-sign head. Execution speed is imposed by each stress scenario. A receipt cannot influence an opening until one hour after inclusion and strictly before that decision. Each phase, market and stress has its own sequence of nonoverlapping grants. A new grant starts with fresh capital. Only previous purchase outcomes and times carry over.

The [rule](../../../scripts/bots/smart-latency-rule.ts) starts at the one-hour risk limit, allows earlier bids after fast successful purchases and withholds up to one extra buy fee from optional opening size following adverse receipts. A failed bid counts as a full hour of risk even if it landed promptly. The recorded time is unchanged. All size, fee, liquidity, impact and signed minimum tests remain in force.

## Results after fees

Each scheduled start has 10 XOR, 336 hours and a 2 XOR fee budget. The two development panels end December 16 at 06:00 UTC. Of 177 daily starts, 117 were approved. The other 60 remain in the denominator at zero. Arrows go from Arrival to the new rule. Cash is mean change in spendable XOR per scheduled start. Marked change includes conservatively valued unsold DAI. Fills include purchases and sales. Idle approvals have no submission, pending order or fee. Failures include both directions.

| Execution                      |    Idle |     Fills | Paid failures |  Unsold |              Cash XOR |            Marked XOR | Worst drawdown |
| ------------------------------ | ------: | --------: | ------------: | ------: | --------------------: | --------------------: | -------------: |
| Immediate                      | 50 → 49 | 270 → 272 |         0 → 0 |   0 → 0 | +0.118231 → +0.117898 | +0.118231 → +0.117898 |  4.21% → 4.21% |
| One hour late                  | 50 → 53 |   93 → 92 |       29 → 25 |  9 → 12 | −0.041564 → −0.063455 | +0.003719 → −0.005508 |  5.93% → 6.07% |
| One hour late, half sale depth | 50 → 53 |   87 → 89 |       73 → 70 | 15 → 15 | −0.086633 → −0.083884 | −0.008516 → −0.005912 |  6.66% → 6.66% |

The [paired openings](openings.json) show 21 smaller first bids in each delayed scenario. The 12 remaining failures of first bids occurred in just two quote hours. Total simulated fees at full delayed depth fell from 12.931653 to 12.413919 XOR across these overlapping starts. At half depth fees fell from 16.707100 to 16.618333 XOR. These sums across repeated dates cannot be interpreted as one trading account.

Against the [prior Tempo experiment](../smart-tempo/README.md), delayed failures fell from 43 to 25 at full depth and 90 to 70 at half depth. Tempo had 37 idle approvals in each case. Under immediate execution Tempo made 316 fills and earned +0.138506 XOR on average. The full [comparisons](comparison.json) include both references, Resilience and Smart v22.

### Disjoint and recent windows

Ten of the 14 disjoint grants passed review. In each case four approved starts were idle. The [ledger](grants.csv) shows the same principal results as Arrival.

| Execution                      | Fills | Paid failures |  Cash XOR | Marked XOR | Worst drawdown |
| ------------------------------ | ----: | ------------: | --------: | ---------: | -------------: |
| Immediate                      |    24 |             0 | +0.133556 |  +0.133556 |          4.21% |
| One hour late                  |     9 |             3 | −0.054770 |  +0.013888 |          5.93% |
| One hour late, half sale depth |     9 |             6 | −0.049145 |  +0.018563 |          6.66% |

The latest development fortnight, December 2 at 07:00 through December 16 at 06:00 UTC, was unchanged. Immediate execution gained 0.763862 XOR on six fills. An hour of delay yielded two fills, with +0.466554 XOR at full sale depth and +0.442161 at half depth.

## What the failed receipts added

Of 96 daily starts reaching an opening decision under sustained delay, only 26 had unexpired observations at that first decision. Three included a prior failure. On the disjoint calendar just one of eight decisions had any prior evidence, and none had an eligible failed purchase. Immediate execution had recent evidence in 37 of the 96 daily starts.

The [independent comparison](switch.json) kept all fees and suppressed failed receipts only in the reference history. Under sustained delay at both depths, including failures prevented one additional charge, with identical fills and one extra idle approval. The cash improvement was +0.000392 XOR per scheduled start at full depth and +0.000419 at half depth. With alternating speeds beginning slow, including failures reduced fills from 151 to 147 and mean cash from −0.006753 to −0.009870 XOR. Beginning fast, results matched. The disjoint comparisons showed no benefit from including failures.

### Why smaller bids sometimes trapped XOR

The [exit audit](exit-audit.json) matched each newly unsold purchase to its original sale opportunity. The starts on July 9, 10 and 11 shared one July 13 purchase. The previous bid of 1.179921875 XOR could sell on July 14 for a net gain of 0.001309694499228417 XOR. The reduced bid of 1.167578125 XOR would have lost 0.000371499566345958 XOR after the two fixed network fees at that same sale. It had no profitable full-lot sale remaining at the observed books. Both orders would have fit the impact limit.

The three additional open positions explain 3.806725 XOR of the 3.874638 XOR aggregate cash shortfall across overlapping delayed starts. That shortfall includes money still held in DAI. The audit uses subsequent books for diagnosis only. A future sizing study should check whether the reduced lot can still cover fixed fees in the historical exit scenarios before admitting it.

## Overfitting checks

All 3,064 paired Smart v22 controls matched. The [validation](validation.json) retained 11 chronological folds, a 502-hour market history and at least 24 hours of embargo. The selector chose an earlier rule six times and v22 five times. It did not select this candidate. The 24-policy joint check used ten stresses and four outcomes. Family-adjusted cash values against v22 with single-grant blocks were 0.921 and 0.878 at full and half delayed depth. All 10,000 paired bootstrap draws at each block length yielded zero principal cash difference against Arrival because every disjoint pair tied.

The [summary](summary.json) includes 20 intrahour schedules and 91 sale depths. The largest drawdown across depths was 12.80%. The [clock](clocks.json), [transition](transitions.json), [lifecycle](lifecycle.json) and [slippage](slippage.json) checks use independent cold starts. Results are exploratory because of repeated development use, serial dependence and overlapping prices. No thresholds were retuned after scoring.

## Local verification

Node 26.15.0 and Yarn 4.18.1. Both complete replays and the two success-only comparisons reproduced byte for byte. The 957 targeted app tests, 100 research tests including both reference suites and 13 translation checks passed. Scoped ESLint, formatting and locale script checks passed. Ancient-script translations are approximate. The page tests emitted two jsdom canvas warnings. The focused research type check matched the 370 existing Substrate diagnostics, and the app check matched the 791 baseline error locations and codes. These checks overlap and are not clean project type checks. No release build or live tests were performed.

The [source manifest](protocol.sha256) covers the rule and inputs. The [evidence manifest](evidence.sha256) also covers the post-score audit and receipt reader. Run from the repository root.

```bash
set -e
evidence=docs/reports/smart-latency
shasum -a 256 -c "$evidence/protocol.sha256"
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-latency-ledger.ts "$out/run"
for file in "$out"/run/*
do
  cmp "$file" "$evidence/$(basename "$file")"
done
node --import tsx scripts/bots/smart-latency-switch.ts > "$out/switch.json"
node --import tsx scripts/bots/smart-latency-audit.ts > "$out/exit-audit.json"
cmp "$out/switch.json" "$evidence/switch.json"
cmp "$out/exit-audit.json" "$evidence/exit-audit.json"
yarnfile=.yarn/releases/yarn-4.18.1.cjs
node "$yarnfile" vitest run --project unit-scripts tests/unit/scripts/bots/smart-{latency,tempo,arrival}-*.spec.ts
node "$yarnfile" vitest run --project unit tests/unit/features/bot-trading/{BotsPage,live-receipt,live,smart-storage,storage,controller,latency-chain,latency-orders,latency-activity}.spec.ts
node "$yarnfile" test:translation
```
