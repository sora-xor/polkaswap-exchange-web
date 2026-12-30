# Smart exits when execution speeds up

SORA v2 · XOR/DAI · Development replay · December 18, 2026

**Keep Smart v22 in place.** The candidate submitted all 11 qualifying sales at the instant execution accelerated. The [previous candidate](../smart-continuation/README.md) deferred one. The new rule also avoided some failed repeat buys. It passed six of the eight [predeclared checks](protocol.md). Both strict drawdown checks failed. The worst declines under sustained delay were unchanged from v22 and larger than with the previous candidate.

This study ran offline on previously used historical data. The holdout and its metadata stayed untouched. There were no changes to the app, wallet, permissions or live orders.

## What changed

- **Sell at the first eligible quote.** A previous slow receipt cannot reveal a sudden acceleration. The candidate submits whenever the existing Smart rules allow the sale. Impact, recovery targets, staged sales, fee checks and signed minimums stay in force. The prior rule's wait recommendation is recorded for analysis only.
- **Limit delayed repeat buys.** The first proposal and proposals following an immediate receipt use v22. After a slow receipt, the [sizing rule](../../../scripts/bots/smart-speed-size.ts) limits the next buy using settled gains, forecast exposure to delay, a joint price and liquidity shock, and the cost of one failed sale. It skips the order if no economic size fits.

## Every possible hourly speedup

The [switch study](../../../scripts/bots/smart-speed-switch.ts) used all 337 change points on a 336-hour session, including the two constant endpoints. Each schedule ran on the same 14 nonoverlapping opportunities. An order in flight retained its original delay. Only fresh orders could benefit from the switch.

The count below covers profitable ordinary whole sales after a slow receipt that qualified for the previous timing comparison. It excludes protected exits such as staged sales. Each policy has its own inventory and eligible set. We checked immediate sales against actual simulated fills at the quote timestamp.

| Measure                         | Previous candidate | New candidate |
| ------------------------------- | -----------------: | ------------: |
| Eligible exactly at the switch  |                 11 |            11 |
| Deferred exactly at the switch  |                  1 |             0 |
| Eligible at or after the switch |                360 |           360 |
| Deferred at or after the switch |                 53 |             0 |

The 53 deferrals occurred when the switch fell in hours 109 through 161. They repeat the same missed opportunity across schedules. They do not represent 53 independent trades. The [paired clock tests](clocks.json) below also verify the same March sale against each of its four previously observed delays.

| Across [337 schedules](transitions.json)  |       v22 | Previous candidate | New candidate |
| ----------------------------------------- | --------: | -----------------: | ------------: |
| Mean spendable XOR change per opportunity | −0.002963 |          −0.015956 |     −0.003200 |
| Mean marked XOR change per opportunity    | +0.093197 |          +0.090521 |     +0.092960 |
| Fills                                     |     6,839 |              6,734 |         6,787 |
| Paid failures                             |     2,221 |              1,939 |         2,114 |
| Sessions ending with DAI                  |       473 |                526 |           473 |
| Worst drawdown                            |     6.83% |              6.77% |         6.83% |

The new rule gained **0.012756 spendable XOR per opportunity** versus the previous candidate, with 53 more fills and 175 more paid failures. It earned more on 53 schedules, tied on 97 and earned less on 187. A few large recoveries outweighed many small fee losses. Against v22 it saved 107 failures but gave up 52 fills and **0.000237 XOR per opportunity**. Worst drawdown tied v22 on all 337 schedules. Equal schedule weights are a sensitivity check. They do not estimate how often the network speeds up.

## Fourteen disjoint fortnights

Each starts with 10 XOR including a 2 XOR network fee reserve. Four refused launches count as zero. Cash is the average change in spendable XOR after all fees across the 14 opportunities. Marked change also credits conservatively executable proceeds from unsold DAI. Drawdown measures the worst decline from a session's marked peak. Counts are totals. Each cell gives **v22 → new candidate**.

| Execution                             |              Cash XOR |            Marked XOR |  Worst drawdown |   Fills | Paid failures |  Open |
| ------------------------------------- | --------------------: | --------------------: | --------------: | ------: | ------------: | ----: |
| Immediate                             | +0.281788 → +0.281788 | +0.281788 → +0.281788 |   4.21% → 4.21% | 38 → 38 |         0 → 0 | 0 → 0 |
| One hour late                         | −0.271733 → −0.264588 | −0.063697 → −0.056553 |   6.83% → 6.83% | 11 → 11 |       13 → 12 | 3 → 3 |
| One hour late and half sale depth     | −0.279918 → −0.265629 | −0.075679 → −0.061390 | 15.14% → 15.14% | 11 → 11 |       13 → 11 | 3 → 3 |
| Alternating fast and slow days        | +0.022680 → +0.022680 | +0.162057 → +0.162057 |   6.83% → 6.83% | 28 → 28 |         6 → 6 | 2 → 2 |
| One hour late with 25 bp fill haircut | −0.080314 → −0.073169 | −0.014535 → −0.007391 |   6.84% → 6.84% | 13 → 13 |       11 → 10 | 1 → 1 |

Both policies lost cash in seven sessions with steady delay at full and half depth. Each had one losing round trip in each stress. There were no idle accepted sessions or pending swaps in this table. All 91 depth-only comparisons tied, with worst drawdown of 12.80%. Both policies tied under a forced first-sale failure and the separate fee increase. The latter left nine accepted sessions idle.

The previous candidate had lower drawdown under one-hour delay at full depth (6.77%), half depth (14.15%) and alternating days (5.85%). It also had a worse result when the simulated haircut was 25 bp, averaging −0.168088 spendable XOR with 12 failures and two open positions.

**Latest archived fortnight, December 2 at 07:00 through December 16 at 06:00 UTC.** Immediate execution returned +0.763862 XOR on six fills with 2.55% drawdown for both v22 and the candidate. With one-hour delay the repeat shrank from 1.2396875 to 1.065546875 XOR but still failed, leaving +0.366533 XOR. At half sale depth with the same delay, skipping a failed repeat raised +0.342141 to +0.442161 XOR with two fills, zero failures and unchanged 2.62% drawdown. All 20 intrahour quote and delay combinations tied v22 on cash, marks and worst drawdown. Both had 82 fills and nine failures across those repeated paths.

## Why drawdown stayed high

The March 22 session bought 5.196647679289361871 DAI for 1.075 XOR at the hour 97 quote. Sales quoted at hours 108 and 161 both failed after one hour. No repeat order occurred. The first position alone set both worst drawdowns.

At full depth, marked equity fell from 10.195845 XOR at hour 108 to 9.499970 at hour 216. At half depth, it fell from 10.162898 at hour 108 to 8.624938 at hour 239. The liquidation check blocked the sale at that trough and assigned zero credit to the remaining DAI. It later regained some executable value.

**Would smaller sales at those two quotes have helped?** For a lot h, let x and y denote quote reserves and X and Y the inclusion reserves. Gross output before rounding changes by a factor of X(y + h) / [x(Y + h)]. In all four comparisons the [post-score test](../../../tests/unit/scripts/bots/fixtures/smart-speed-causality.ts) verifies 100 X(y + h) < 85 x(Y + h) at both zero and the whole lot. The difference is linear in h, so the inequality holds for every intermediate lot. A signed quote retains at least 98% of gross less three base units after rounding. The gap exceeds rounding for every lot large enough to cover the sale fee. No such smaller order could have cleared its own signed minimum after one hour on those books. This diagnosis uses realized reserves only after scoring. It says nothing about sales at other times.

A repeat-only size limit cannot lower this particular peak-to-trough loss. The opening position and the possibility of losing all executable credit during a delayed exit are the remaining risks.

## Paired sale decisions and changing clocks

The [branch audit](audit.json) reversed each of 76 eligible submissions once, with its prior history fixed. Submitting improved final cash 26 times, tied 28 and hurt 22. Later decisions could change, so these differences cannot be added. The prior decision rule recommended waiting on five quotes reached here.

- For the March 22 start, submitting at hour 161 cost 0.100021 XOR in each of the three slow cases where the prior rule favored waiting.
- For the June 28 start with a 25 bp fill haircut, selling at hour 93 instead of waiting recovered 1.328866 spendable XOR and 0.365019 marked XOR. Waiting left unsold DAI.
- For the July 26 start with delayed execution and half depth, submitting at hour 243 gave up 0.058724 XOR.

In the ten changing clocks, all four [previous deferrals](../smart-continuation/switches.json) shared the same observable March history. The new rule filled the sale under 6 h A and 48 h B. The previous matched branch comparison valued each immediate sale at +1.468845 spendable XOR or +0.550447 marked XOR relative to waiting. Under 24 h A and the slow-first midpoint the sale still failed and cost one fee.

Phase A has slow inclusion on even UTC epoch intervals and B reverses it. The final pair switches once at hour 168. Cash and marked differences are per opportunity. Fees are total changes per 14 opportunities. Unless indicated, differences are new minus v22, counts show v22 → new, and worst drawdown tied.

| Clock      |  Cash XOR | Cash vs previous | Marked XOR |  Fees XOR |   Fills | Failures |  Open | Worst drawdown |
| ---------- | --------: | ---------------: | ---------: | --------: | ------: | -------: | ----: | -------------: |
| 6 h A      |         0 |        +0.097773 |          0 |         0 | 28 → 28 |    8 → 8 | 0 → 0 |          5.87% |
| 6 h B      |         0 |                0 |          0 |         0 | 12 → 12 |    7 → 7 | 2 → 2 |          5.93% |
| 12 h A     | −0.004502 |        −0.000955 |  −0.004502 | −0.002579 | 22 → 22 |    5 → 5 | 2 → 2 |          5.93% |
| 12 h B     | +0.007144 |        −0.006581 |  +0.007144 | −0.100021 | 17 → 17 |  11 → 10 | 1 → 1 |          6.83% |
| 24 h A     |         0 |        −0.007144 |          0 |         0 | 28 → 28 |    6 → 6 | 2 → 2 |          6.83% |
| 24 h B     |         0 |                0 |          0 |         0 | 15 → 15 |    8 → 8 | 1 → 1 |          6.69% |
| 48 h A     | +0.007144 |                0 |  +0.007144 | −0.100021 | 18 → 18 |   10 → 9 | 2 → 2 |          6.77% |
| 48 h B     |         0 |        +0.105586 |          0 |         0 | 29 → 29 |    5 → 5 | 1 → 1 |          5.66% |
| Slow first |         0 |        −0.007144 |          0 |         0 | 14 → 14 |    8 → 8 | 2 → 2 |          6.83% |
| Fast first |         0 |                0 |          0 |         0 | 30 → 30 |    8 → 8 | 2 → 2 |          6.77% |

Across those ten schedules the new candidate averaged −0.029464 spendable XOR, versus −0.030442 for v22 and −0.047617 for the previous candidate. Total fills stayed at 213 for each. Paid failures were 74, 76 and 71 respectively. Open positions were 15, 15 and 17.

## Sizing and execution assumptions

For n settled observations with lags in hours, let L be the last lag and a its age. Use the [previous forecast](../../../scripts/bots/smart-continuation-rule.ts) with a five-minute dead band, one-hour cap and paid failures included. The lag weight d is rounded up to milliseconds.

```text
μ = (0.5 + sum of lags) / (1 + n)
d = (24 L + a μ) / (24 + a)
d × [q + buy fee + 2 × sale fee − R(q)] ≤ settled gain in XOR
```

Here q is the repeat principal. R(q) prices the minimum signed buy inventory at half depth after reducing the XOR reserve by the existing mean of the five worst two-hour drops among 48 observations. It deducts pool fees and signed slippage. Recovery credit falls to zero if the full quoted inventory breaches 5% impact at half depth. The fee terms outside R are network fees. Each attempt including a failure costs 0.100020612589707326 XOR. Pool fees are 0.6% buying and 0.600000000000000018% selling. The signed tolerance is 50 bp. Default fills use the full 50 bp haircut. The 25 bp test changes only the simulated fill.

Choose the largest qualifying v22 grid amount with the original ceiling, 87.2% peak cash floor after buying, five times the combined network fees as minimum principal, retry reserve and [one-sale liquidity check](../smart-capacity/README.md). All sizing uses integer base units. Rounding can make neighboring sizes fail on both sides of a valid amount. Binary search handles only constraints that remain satisfied for smaller sizes. If the loss test fails with legal impact, smaller orders cannot recover more proceeds. That gives a safe upper bound for the next grid step.

[Bergault, Hafsi and Sánchez-Betancourt](https://arxiv.org/abs/2602.10798) model stochastic execution delays and outstanding orders. [Busseti, Ryu and Boyd](https://arxiv.org/abs/1603.06183) study drawdown probability constraints on stake sizes. Here d is an exposure weight with no calibrated probability interpretation. This scenario constraint gives no guarantee on drawdown or future profit.

## Robustness and reproduction

The [ledger](../../../scripts/bots/smart-speed-ledger.ts) applies a [temporary patch](../../../scripts/bots/smart-speed-ledger.patch). The protocol and decision code were fixed before historical scoring. No parameters were fit or adjusted afterward. All 3,064 [v22 controls](grants.csv) matched the prior archive. Development panels span March 1 through September 20 and November 4 through December 16, 2026. These panels are familiar, including the previous failures.

The four chronological outer tests separate history and scoring by accounting for 502 prior hours, a 336-hour session and a 24-hour embargo. Nine of ten scenario means tied v22 on these four starts. With delay and half depth, one fewer failed attempt raised mean cash from −0.309466 to −0.284461 XOR. The improvement was entirely in the last start.

Across 177 overlapping daily starts, 117 were admitted. Delayed failures fell from 130 to 126 at full depth, from 131 to 119 at half depth, and from 114 to 110 with a 25 bp fill haircut. Cash improved in 4, 11 and 4 of the 14 start alignments respectively, tying elsewhere. Under alternating days, failures fell from 78 to 71 and fills from 321 to 300. Mean cash improved from +0.107293 to +0.112586 but marked change fell from +0.172026 to +0.170134. Two alignments gained cash and five lost it. One order remained pending for each arm under steady delay, joint stress and alternating days.

The [summary](summary.json) retains paired moving-block resampling within each panel with seed 20261218 and 10,000 draws per length from one to four. At length two the middle 95% of mean marked changes relative to v22 were [0, +0.021433] XOR under delay and with the smaller fill haircut, [+0.007144, +0.028577] under joint stress, and zero under alternating days. The single recent fortnight stays fixed in every resample. Its one saved fee explains the positive lower endpoint under joint stress. Repeated schedules, overlapping starts and this interval provide no independent confirmation of improved returns.

Run in Bash or Zsh from the repository root with Node 26 and Git.

```sh
evidence=docs/reports/smart-speed
shasum -a 256 -c "$evidence/evidence.sha256" || exit 1
out=$(mktemp -d)
node --import tsx scripts/bots/smart-speed-ledger.ts "$out/results" || exit 1
node --import tsx scripts/bots/smart-speed-switch.ts "$out/results/transitions.json" || exit 1
for file in grants.csv fills.json summary.json audit.json clocks.json transitions.json
do
  cmp "$evidence/$file" "$out/results/$file" || exit 1
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
  tests/unit/scripts/bots/smart-speed-*.spec.ts \
  tests/unit/scripts/bots/smart-continuation-*.spec.ts \
  tests/unit/scripts/bots/smart-opportunity-*.spec.ts \
  tests/unit/scripts/bots/smart-cadence-*.spec.ts \
  tests/unit/scripts/bots/smart-capacity*.spec.ts \
  tests/unit/scripts/bots/smart-execution-{capacity,rule,recovery,metrics}.spec.ts \
  tests/unit/scripts/bots/smart-validation-{bootstrap,folds,statistics,replay,stability}.spec.ts
```

All six outputs reproduced byte for byte. All 165 focused tests across 33 suites passed. Checks cover the [receipts](fills.json), independent cash reconstruction, reversed sales, unexpected speedups, future-book changes and exhaustive grid comparisons in 192 synthetic cases. ESLint and Prettier passed on the added TypeScript. Targeted type checking including the temporary replay modules reproduced the existing 370 diagnostics in `src/lib/substrate` byte for byte. That check remains unresolved.
