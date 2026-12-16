# Super Smart · Dynamic for SORA v2 XOR/DAI

**15 December 2026.** Guarded finished the latest 14-day replay with **11.954624 spendable XOR** from 10 XOR. [Pulse](bots-xor-dai-super-smart-pulse.md) ended with 11.942729. That is an extra **0.011895 XOR** after costs. Both completed six round trips with no losing sales and no DAI left over. Maximum drawdown rose from 3.42% to 3.47%. Neither the latest week nor the standard weekly loss count improved.

Start a new paper review in **Bots → Try a strategy → XOR → DAI → Super Smart · Dynamic** or Strategy Studio. The existing link ID is `super-smart-flex`. New reviews record `super-smart-guarded`. Saved sessions retain the policy they reviewed. Smart remains the default. No real trades or network fees were generated.

## What changed

- **How much to buy.** The signal uses a verified direct XYK quote at the reviewed ceiling. For a fraction $u$ of that size and observed impact $i$, the estimated impact is $ui/(1-i+ui)$. The bot tries the desired size, base, 75% of base and half base in order. It skips choices above the desired size. The first qualifying order is frozen. At execution, a fresh fee or impact can veto the order. The bot waits for another signal before resizing.
- **What a trade can cost.** Total network fees for entry and exit must fit 25% of the order, or 15% below base. For a 2 XOR base, the ordinary two fees of about 0.20004 XOR rule out the 1 XOR step. Smaller orders can have better execution and still cost too much. The bot never enlarges an order to pay for fees.
- **When to take risk.** The strategy measures the last 24-hour change and 48 overlapping two-hour declines. It averages the five largest declines, counting rises as zero. A falling market with a tail average of at least 10%, a 24-hour fall of at least 10%, a tail average of at least 15% or ceiling impact above 5% selects the defensive rules. A quiet falling first bid in this regime needs a fee-covering price sustained on two separate days. With positive trend and a tail average at most 5%, outside that defensive regime, the quiet and momentum strategies can jointly approve an alternative until 72 hours remain. The usual cutoff is 120 hours.
- **How much to reuse.** On the faster schedule, a repeat can add 60% of settled gains, rising to two thirds once gains reach half the base. The increase is capped at 40% of base plus one sixteenth of gains and the full order must stay inside the reviewed maximum. [The remaining timing and price tests](../bots-quant-loop.md#super-smart--dynamic) still apply.
- **What counts as equity.** [Whole-lot accounting](../bots-guarded-liquidation.md) keeps cash, open DAI and estimated liquidation separate. A blocked or unavailable sale contributes zero to equity. A valid sale estimate contributes its minimum output less its network fee. Only a completed sale increases cash. Older saved policies keep their own valuation rules.

### Entry budget

Let $C$ be available XOR holdings including reserved fees when flat, $H$ the highest recorded portfolio equity, $q$ the proposed principal and $F$ both fixed network fees. The entry check requires

$$
\max(0.25q,\ q+F-P)\le C-0.92H.
$$

For the stress estimate $P$, first deduct both pool rates and both slippage rates as a combined share of $q$. Apply the remaining factors sequentially for entry impact, adverse delay and twice the impact on exit. The delay assumption is the larger of the mean two-hour decline and a full reversal of the latest one-hour rise. Costs round up to basis points and payouts round down in integer token units. Actual fills still use the directional XYK formula. A separate check protects the unspent fee reserve.

The paper ledger persists its peak before chart sampling. A missing peak on a traded account prevents a new purchase while allowing an exit. **The 8% rule limits new exposure. A blocked sale or a price gap can produce a larger drawdown.** This replay reached 9.53% at ordinary costs and up to 24.01% under stress.

Using peak equity to reduce exposure draws on [Hsieh and Barmish](https://arxiv.org/abs/1710.01503) and [Nystrup and colleagues](https://web.stanford.edu/~boyd/papers/multiperiod_portfolio_drawdown.html). Separate delay and depth tests reflect execution risks discussed in [Arbitrage and the Stability of AMM Price Tracking](https://arxiv.org/abs/2605.06060). The order ladder, thresholds and stress formula here are experimental choices for this bot. Those studies do not validate them or establish a loss bound for XOR/DAI.

## Historical evidence

The [full comparison CSV](bots-xor-dai-super-smart-guarded.csv) includes both fee schedules and every scenario. Each start has 10 XOR including 2 XOR reserved for network fees, a 2 XOR base and a 3 XOR maximum. Ordinary costs use [0.100020612589707326 XOR per swap measured in September](../../tests/fixtures/bot-trading/mainnetFees20260914.json), a 0.6% pool fee on the XOR side and 0.5% slippage on each output. The higher-cost run uses 0.125025765737134158 XOR per swap and 1% slippage. These are modeling assumptions. Actual costs can change.

The two historical panels span 1 March to 20 September and 2 November to 14 December 2026 UTC. No window crosses the gap. A separate latest replay ends at [block 28,733,717](../../tests/fixtures/bot-trading/xorDaiSuperPulse20261215.json) on 15 December at 12:00 UTC. Its 336 closes begin on 1 December at 13:00 UTC. All signals use completed information. Normal execution uses the following hourly reserves. Both policies receive the same conservative credit rules for remaining DAI in these comparisons.

### Ordinary costs

Each cell compares **Pulse → Guarded**. Net XOR is the mean change in spendable cash after all simulated costs. Drawdown is the mean of each session's maximum peak-to-trough decline. A trip includes one purchase and its full sale. An idle session has no fills.

| Sample                       |           Trips | Losing trips | Idle sessions |     Net XOR per start |      Drawdown |
| ---------------------------- | --------------: | -----------: | ------------: | --------------------: | ------------: |
| Latest 7 days                |           1 → 1 |        0 → 0 |         0 → 0 | +0.012264 → +0.012264 | 3.11% → 3.11% |
| Latest 14 days               |           6 → 6 |        0 → 0 |         0 → 0 | +1.942729 → +1.954624 | 3.42% → 3.47% |
| 5,212 reviewed weeks         |   8,621 → 8,524 |      13 → 13 |     253 → 252 | +0.462998 → +0.458608 | 4.16% → 4.11% |
| 4,540 reviewed fortnights    | 14,667 → 15,017 |        0 → 0 |         1 → 0 | +1.022683 → +1.041813 | 4.82% → 4.74% |
| 5,546 weeks, wide limit      |   9,137 → 9,020 |      13 → 13 |     348 → 348 | +0.464994 → +0.462064 | 4.09% → 4.08% |
| 5,210 fortnights, wide limit | 17,149 → 16,948 |        0 → 0 |         0 → 0 | +1.041042 → +1.026730 | 4.88% → 4.87% |
| 35 disjoint weeks            |         57 → 56 |        0 → 0 |         4 → 4 | +0.462845 → +0.454805 | 3.70% → 3.71% |
| 17 disjoint fortnights       |         57 → 56 |        0 → 0 |         0 → 0 | +1.106687 → +1.102289 | 4.63% → 4.61% |

The reviewed rows use each policy's own prior review (`own`). Each requires a full prior interval, so the reviewed samples have fewer starts. Historical impact and same-state quotes in both directions determine the limit. The latest, wide and disjoint rows use a 20% upper limit. The headline gain in reviewed fortnightly trading disappears with wide limits. Both disjoint samples also gave up one trip and a little cash.

All rows above ended flat. The 13 weekly losses came from just two purchase hours per strategy and also produced 13 cash-losing sessions. The other ordinary rows above had no cash-losing sessions. Overlapping starts reuse market events. The two disjoint horizons also reuse prices. Never add these counts or interpret summed fees as achievable revenue.

### How sensitive is the latest gain to order size?

At the 2 XOR base, the [fill ledger](bots-xor-dai-super-smart-guarded-fills.csv) shows identical trade times. Both opened at 2.3 XOR. Guarded increased the next two orders from 2.619503 and 2.668589 to 2.679669 and 2.714048 XOR. Those two round trips produced 0.011775 of the 0.011895 extra XOR. Both paid 1.200247 XOR in modeled network fees. Pool fees rose from 0.215994 to 0.217368 XOR.

The [three base sizes](bots-xor-dai-super-smart-guarded-sizes.csv) produced the same latest results under their own limits and the wide ceiling. The final three columns compare Guarded cash against Pulse in [168 fortnights per base](bots-xor-dai-super-smart-guarded-recent.csv) ending hourly from 8 December at 13:00 through 15 December at 12:00 UTC. Limits come from each policy's prior review.

| Base  | Latest limit |        Latest net XOR | Latest maximum drawdown | Better | Tied | Worse |
| ----- | -----------: | --------------------: | ----------------------: | -----: | ---: | ----: |
| 1 XOR |           3% | +0.615310 → +0.615310 |           2.79% → 2.79% |      0 |  168 |     0 |
| 2 XOR |           4% | +1.942729 → +1.954624 |           3.42% → 3.47% |    168 |    0 |     0 |
| 3 XOR |           5% | +2.751698 → +2.515610 |           4.92% → 4.18% |      1 |  149 |    18 |

At 2 XOR, the 168 comparisons share most prices and yield only ten distinct cash differences. Mean cash improved by 0.018589 XOR. Drawdown increased for 135 of the 168 starts. At 3 XOR the last 18 starts all gave up 0.236089 XOR with a smaller drawdown. In the [latest 3 XOR ledger](bots-xor-dai-super-smart-guarded-3xor.csv), the entire difference comes from the second entry on 2 December. Guarded spent 3 XOR and Pulse spent 3.995926 XOR. Both sold on 5 December at 02:00 UTC. A separate integer ledger reproduced every fill, fee, hourly equity point and drawdown in this check.

After freezing the trial, the [13:00 UTC close](bots-xor-dai-super-smart-guarded-hour.json) on 15 December finalized at block 28,734,214. All 166 preceding overlapping reserve pairs matched. Moving the [14-day cutoff forward one hour](bots-xor-dai-super-smart-guarded-cutoff.csv) left gains, trade counts and maximum drawdowns unchanged at all three bases. That close completed the warmup and is excluded from forward scores.

### Delay, liquidity and cost sensitivity

These stress runs use the same prior Pulse review for both policies. The half-depth run halves **both** sides of the pool at all times. The quarter-depth run leaves entries unchanged and shrinks only the exit pool. Neither test changes the spot price mechanically. All totals count overlapping starts.

| Conditions                      | Days |           Trips | Losing trips | Open DAI at end, sessions | Cash-losing sessions |          Mean net XOR |   Mean drawdown |
| ------------------------------- | ---: | --------------: | -----------: | ------------------------: | -------------------: | --------------------: | --------------: |
| Two-hour delay                  |    7 |   8,324 → 8,135 |    301 → 277 |                   40 → 36 |            288 → 288 | +0.392417 → +0.388735 |   4.85% → 4.79% |
| Two-hour delay                  |   14 | 14,212 → 14,096 |      57 → 50 |                   87 → 72 |              95 → 80 | +0.960722 → +0.979026 |   5.55% → 5.34% |
| Half depth                      |    7 |     744 → 1,661 |    335 → 239 |                    56 → 5 |            391 → 231 | −0.028109 → +0.032836 |   1.08% → 1.36% |
| Half depth                      |   14 |   1,994 → 3,907 |    373 → 226 |                  110 → 88 |            475 → 301 | +0.014993 → +0.126172 |   3.35% → 2.88% |
| Quarter depth on exit           |   14 |         24 → 24 |      24 → 24 |             4,515 → 4,516 |        4,539 → 4,540 | −2.097905 → −2.097376 | 21.08% → 21.07% |
| Higher costs                    |    7 |   5,049 → 4,713 |      74 → 74 |                     0 → 0 |              66 → 66 | +0.302250 → +0.280450 |   3.34% → 3.30% |
| Higher costs                    |   14 |   9,331 → 8,877 |      10 → 10 |                     0 → 0 |                0 → 0 | +0.681846 → +0.645424 |   5.11% → 5.06% |
| Higher costs and two-hour delay |    7 |   4,773 → 4,686 |    204 → 131 |                    30 → 0 |            152 → 122 | +0.267519 → +0.279979 |   3.95% → 3.84% |
| Higher costs and two-hour delay |   14 |   8,911 → 8,629 |      60 → 11 |                     0 → 0 |                0 → 0 | +0.643329 → +0.631688 |   5.25% → 5.06% |

- Under half depth the weekly losing-trip count fell, but distinct losing purchase hours rose from five to nine. With higher costs and half depth together Guarded made **zero trades** at either horizon.
- Under higher costs, both latest fortnights gained 1.418559 XOR in two trips. Both latest weeks stayed idle.
- At quarter depth on exit, Guarded finished with open DAI in **4,516 of 4,540** fortnights. Negative cash change includes principal tied up in those holdings. Few completed losses can conceal a large unsold position. This is the most serious remaining failure mode.
- Hourly reserves cannot show the exact quote a user could obtain, intrahour movements or the effect of repeated real trades on later reserves. Multiple strategy variants were tried on these prices. These are development results. No trading rule here guarantees gains in XOR or DAI.

## Preregistered 28-day comparison

The [manifest](bots-xor-dai-super-smart-guarded-forward.json) was frozen at 12:54:43 UTC on 15 December 2026. Its SHA-256 is `37cf1c772e5072fe08a5dfe9a865c32f7709f9b8674fba85e90d2bb32fa67c1e`. The [initial receipt](bots-xor-dai-super-smart-guarded-capture.json) records 166 warmup closes and zero scored hours. The checker rejected a scoring attempt on that partial capture. The [complete warmup receipt](bots-xor-dai-super-smart-guarded-warmup.json) now binds all 167 warmup hours. The first scored close is **15 December 2026 at 14:00 UTC**. The last is **12 January 2027 at 13:00 UTC**, or **22:00 Tokyo**. There is no forward result yet.

The trial uses 167 warmup closes followed by 672 unseen hourly closes. Compare spendable XOR changes, completed and losing trips, idle sessions, unsold DAI, liquidation marks, peak drawdowns and both fee types. Report each of four disjoint weeks and two disjoint fortnights under both cost schedules, with a one-hour lag, a separate two-hour lag and a separate half-depth sale shock. The fixed 20% ceiling isolates policy behavior. This trial cannot establish outcomes at all individual review limits or prove reliability from a single month.

### Reproduction

The [study guide](../bots-super-smart-forward.md) describes [historical replay](../../scripts/bots/super-smart-compare.ts), [read-only capture](../../scripts/bots/super-smart-capture.ts) and [offline verification](../../scripts/bots/super-smart-forward.ts). From the repository root, use the retained local source copy for this trial if the working tree changes. Keep the Node 26 environment and dependencies matching the frozen lockfile. A local recovery archive at `output/xor-study/guarded/forward/guarded-snapshot.tar.gz` contains the frozen study inputs, three unmodified warmup pages and verification receipts. It excludes installed dependencies. Its SHA-256 is `093794a1989c2da83092b84ce461e3ae5a5acfa0bb8e478b4082f4a214952620`.

```sh
cd output/xor-study/guarded/forward/frozen
manifest=37cf1c772e5072fe08a5dfe9a865c32f7709f9b8674fba85e90d2bb32fa67c1e
node --import tsx scripts/bots/super-smart-capture.ts manifest.json "$manifest" ../pages > ../latest.json
node --import tsx scripts/bots/super-smart-forward.ts check manifest.json "$manifest" ../pages/*.json > ../verified.json
cmp ../latest.json ../verified.json
```

Check that the first three source hashes match the complete warmup receipt. Once all 839 hours are available, score the exact verified bytes.

```sh
evidence=$(node -p 'require("../verified.json").evidenceSha256')
node --import tsx scripts/bots/super-smart-forward.ts score manifest.json "$manifest" "$evidence" ../pages/*.json > ../report.json
```

The manifest and retained response hashes provide local reproducibility. They cannot independently establish the time of capture or certify the indexer. Any change to the frozen study or retained evidence invalidates its hash.

## Verification in this checkout

- The full bot test run passed 5,112 tests in 184 suites. A separate focused run passed 129 tests including the subsequently added Practice message for a blocked sale. The 11 comparison and forward-study tests and 13 translation checks passed.
- All 31 locale catalogs contain both new messages. Automated checks cover the keys, placeholders and restricted scripts. The translations have not had independent native-speaker review.
- The static build passed. The built Bots page includes the unpriced position message, and the strategy is present in the page and workers. The project-level type check over the affected modules and their dependencies remains unsuccessful with 597 diagnostics outside the changed files. Focused lint found no errors and 11 existing formatting warnings in `storage.ts`.
- The single-process historical comparison matched the independently partitioned CSV byte for byte. The study validator accepted all 167 warmup closes with matching source hashes in both the current checkout and the frozen copy. No wallet signing or production publication was tested.
