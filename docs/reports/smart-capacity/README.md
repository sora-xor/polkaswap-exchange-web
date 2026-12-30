# Smart liquidity, order size and execution delay on SORA v2 XOR/DAI

**Decision on December 18, 2026 — retain Smart v22.** The proposed rule reduced average losses under severe liquidity and execution shocks. It also gave up 0.072251 XOR per ordinary session, reduced fills from 38 to 28 and left the largest combined shock drawdown at 15.14%. It failed three of seven [predeclared criteria](protocol.md). No wallet, saved review, production strategy or live trading was changed. The forward holdout remained sealed.

[Rule](../../../scripts/bots/smart-capacity-rule.ts) · [Ledger changes](../../../scripts/bots/smart-capacity-ledger.patch) · [Study runner](../../../scripts/bots/smart-capacity-study.ts) · [Summary and fingerprints](summary.json) · [Paired sessions](grants.csv) · [Proposals and receipts](fills.json) · [Slippage analysis](latency.csv)

## Results after fees

Each opportunity starts with 10 XOR including a 2 XOR network fee reserve. All 14 nonoverlapping 14-day opportunities count equally. Four failed the common review and stayed in cash. The tables show **mean change in spendable XOR** per opportunity, worst within-session drawdown from conservative marks, and total completed swaps. Open DAI contributes zero to spendable XOR. Fees include paid failures, and the ledger deducts both pool charges. These results describe separate historical simulations. They do not compound.

| Scenario                                |  v22 cash | Candidate cash | Worst drawdown, v22 → candidate | Fills, v22 → candidate |
| --------------------------------------- | --------: | -------------: | ------------------------------: | ---------------------: |
| Ordinary                                | +0.281788 |      +0.209537 |                   4.21% → 4.21% |                38 → 28 |
| One-hour inclusion delay                | −0.271733 |      −0.175632 |                   6.83% → 6.83% |                 11 → 8 |
| Same delay with 25 bp execution haircut | −0.080314 |      −0.086029 |                   6.84% → 6.84% |                 13 → 9 |
| 50% sale depth                          | +0.187816 |      +0.175254 |                   4.34% → 4.50% |                30 → 24 |
| 25% sale depth                          | −0.111702 |      −0.020477 |                 12.80% → 12.68% |                27 → 26 |
| 14% sale depth                          | −0.223423 |      −0.169147 |                 12.80% → 12.80% |                29 → 27 |
| One-hour delay and 50% sale depth       | −0.279918 |      −0.182012 |                 15.14% → 15.14% |                 11 → 8 |
| First sale fails                        | −0.091070 |      +0.006409 |                   8.16% → 8.16% |                18 → 17 |
| 25% higher network fees after launch    | +0.031539 |      +0.031539 |                   2.76% → 2.76% |                  2 → 2 |

- **Ordinary trading.** Seven of 14 completed buys used a smaller order. Paid costs fell from 4.116599 to 3.023401 XOR across the primary sessions. Average drawdown fell from 2.03% to 1.80%. Neither policy recorded a loss or an open position here. One admitted session became idle. Among the 117 admitted overlapping starts, idle sessions increased from zero to 22.
- **Most recent archived 14 days, December 2–16.** Cash fell from +0.763862 to +0.717962 XOR. Six fills became four. Drawdown fell from 2.55% to 2.51%. With one-hour inclusion both policies delivered +0.366533 XOR, two fills and one paid failure. These dates end at 06:00 UTC on December 16. No later observations were used.
- **Delay.** Average marked change improved from −0.063697 to −0.041374 XOR. Open positions fell from three to two and paid failures from 13 to 12. Both policies still lost cash in seven sessions. With half depth as well, mean marked change improved from −0.075679 to −0.050423 XOR. The worst joint drawdown came from the March 22 session, where the candidate paid two failed sale fees and retained DAI. Reducing the execution haircut to 25 bp reversed the cash advantage and increased losing sessions from five to six.
- **Thin sales.** At 14% depth the candidate had three open positions versus four, six cash losses versus seven and three losing round trips each. On the overlapping calendar, open positions fell from 41 to 23, cash losses from 76 to 54 and losing trips from 35 to 31. Across 91 depths the candidate reduced worst drawdown at 17, tied at 67 and increased it at seven. It earned less cash at 54 depths. Across the 20 recent timing combinations it reduced drawdown in 17 and earned more in five.

## How much of the protection came from abstaining?

The August 9 session was the only new idle primary session. The price veto rejected every funded proposal there. For ordinary execution v22 earned 0.03266 XOR. Under one-hour delay it spent 1.37996 XOR net and retained DAI. Excluding this one session changes the candidate's mean delayed **cash advantage** from +0.096101 to **−0.002658 XOR**. The joint delay and half-depth advantage also reverses to −0.000714 XOR. For 14% depth the smallest leave-one-out advantage is only +0.000532 XOR. The evidence for a general improvement is weak.

The archive contains 13 primary opportunities in the older panel and one in the recent panel. The four chronological outer dates had 105, 119, 133 and 169 eligible earlier starts after excluding the 502-hour lookback, 336-hour outcome and 24-hour gap. The policy was fixed. There was no fitting on these rows or choosing among variants. Ordinary mean cash on those four dates fell from +0.378752 to +0.326006 XOR. Ordinary cash deteriorated in all 14 calendar alignments. Delayed cash improved in 11 and cash at 14% depth improved in all 14. The 177 daily windows overlap substantially. Prior research already used this archive, including the outer dates.

Paired within-panel moving-block resampling used 10,000 draws per block length from one to four, seed 20261218, retaining the singleton recent observation. With two-grant blocks the middle 95% of changes in mean **marked XOR** were [−0.174485, −0.006869] for ordinary execution, [−0.012212, +0.072038] for one-hour delay and [−0.000173, +0.161668] for thin sales. The JSON reports normalized returns, multiplied here by 10 XOR. This sensitivity analysis cannot turn reused data into independent evidence.

## Decision math

The design separates fixed and proportional costs as in [Angeris and colleagues](https://arxiv.org/abs/2204.05238). The distinction between a quote and a successful delayed execution is also central to [Li, Dahmani and Cai](https://arxiv.org/abs/2605.06060). The capacity, sizing and shortfall calculations below are specific to this study. Neither paper establishes profitability for this pair.

1. Keep the reviewed v22 proposal as a ceiling. Each network fee is 0.100020612589707326 XOR at launch. Pool fees are 0.6% on purchase and 0.600000000000000018% on sale. Each signed minimum retains 99.5% of its quote. Keep the existing 5% sale **quote** impact ceiling. Impact can differ at inclusion. On a buy fee change the original v22 size equality check can veto a resized order even if the new capacity test passes.
2. On entry, halve each visible reserve in the stress calculation. A previously confirmed lag moves the retention linearly from 50% to 25% over one hour. Limit the product further by the lowest sale reserve product actually observed so far in this grant. The policy cannot see the simulated liquidity multiplier at entry. A worse observed book, a slower receipt or a smaller fee balance can restrict subsequent bids.
3. Apply the [common-book liquidity ceiling](../smart-execution/README.md) and tighten it using the full pre-slippage DAI quote. For sale count n, let h = (20/19)ⁿ − 1, Q be that quote and G be gross XOR needed to cover principal, all network fees including one retry, and proportional charges. Require stressed K ≥ GQ(1 + h)/h². Only consider funded sales with room for a retry on the remaining hourly clock. Keep v22's 87.2% peak cash floor after setting aside up to a sale fee for delay or the fractional product shortfall if both reserves fall to one eighth. These stress assumptions are fixed research choices. They provide no hard drawdown ceiling.
4. All the preceding upper limits are monotone in principal per leg count. Search the original integer grid for the highest allowed size. Reject orders below five times the combined buy and sale fees. A separate price test checks positive recovery at this size. Smaller orders can be harder to justify when fixed costs dominate.
5. For that price test use the **signed minimum** DAI inventory H, the same funded sale count and the trailing 168-close high P in XOR per DAI. Discount P by the observed lag fraction of the existing adverse delay estimate. Include an extra failed fee after delay. If T is the gross XOR needed for at least one base unit of net profit, the required DAI reserve Y satisfies Y ≥ √(K/P). Gross output KH/[Y(Y + H)] decreases as Y grows. With P = a/b, a possible recovery therefore requires **Ha − Tb > 0** and **K(Ha − Tb)² ≥ (TH)²ab**. Both comparisons use integers. The combined tests are optimistic about split rounding and the available sale sequence. A later receipt may change inventory, and actual prices can exceed the assumed high. The gates can veto profitable trades.
6. Releasing the discretionary premium on an unsplit sale requires both a confirmed lag and a paid sale failure. A delayed failure can supply both observations. The ledger includes all previous failed sale fees and preserves lower existing exit thresholds and hard floors. Splits, signed output checks and liquidation marks follow the original ledger. A proposal in the trace precedes the remaining v22 checks and may never be submitted.

## Could another size have fixed a failed swap?

The [post-study calculation](../../../scripts/bots/smart-capacity-latency.ts) uses the **realized simulated books after the run**. None of those future books feed the rule. It holds quote and inclusion times fixed and asks whether any economic size would have met its own signed minimum. It cannot establish whether a different signal, submission time, competing order or live route would have succeeded.

For a net input u, the two constant-product books have input reserves R₀ and R₁, and output reserves S₀ and S₁. Let A and B denote the respective output reserves multiplied by the sell retention when applicable and by the signed or realized slippage retention. Before integer rounding the minimum minus the receipt is

**u [A(R₁ + u) − B(R₀ + u)] / [(R₀ + u)(R₁ + u)].**

On [lo, hi], the bracket is affine. When both endpoints are positive, substitute the smaller bracket, lo for the leading factor and hi in the denominator. Floor the bound and subtract three output base units to allow for all quote-side rounding. A positive remainder certifies a shortfall everywhere on the interval. Zero is inconclusive.

- Buy inputs range from the economic fee floor to the 2 XOR base ceiling after the buy pool fee. Sale inputs range from the amount needed to gross one network fee up to R₀/19. The audit excludes previously depleted books. The CSV records integer base units, DAI output for buys and XOR output for sales.
- Every one of the candidate's **five failed buys and seven failed sales** in the one-hour test had a positive lower bound. They cost **1.200247351076487912 XOR** across those 14 opportunities. All 13 baseline failures did too. The same check covers all 25 failures across both policies under delay plus half depth and all 22 with 25 bp headroom. Those scenarios reuse observations.
- The standard test charges the entire 50 bp allowance upon inclusion. Even a small adverse movement can then trigger a paid failure. The retrospective result explains why reducing the order after a slow receipt can have limited value. A future execution study needs separately observed quote age, submission timing, inclusion timing and fee outcomes before it can estimate how useful deferring a trade would be. This comparison supplied no evidence for relaxing signed minima or the impact ceiling.

## Reproduction

Run from the repository root with Node 26, the pinned Yarn release and Git. The runner applies a fixed diff to a temporary copy, checks the original source fingerprints, requires identical unmodified ledger output on the primary named scenarios and compares all 2,887 control rows byte for byte. The result directory must be new. The latency calculation consumes the archived, hash-checked receipts. A second execution reproduced all four files byte for byte.

```sh
evidence=docs/reports/smart-capacity
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-capacity-study.ts "$out/results"
node --import tsx scripts/bots/smart-capacity-latency.ts > "$out/results/latency.csv"
for file in grants.csv fills.json summary.json latency.csv
do
  cmp "$evidence/$file" "$out/results/$file" || exit 1
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
  tests/unit/scripts/bots/smart-capacity*.spec.ts \
  tests/unit/scripts/bots/smart-execution-{capacity,rule,recovery,metrics}.spec.ts \
  tests/unit/scripts/bots/smart-validation-{bootstrap,folds,statistics,replay,stability}.spec.ts
```

88 tests passed across 15 suites. They cover the arithmetic, interval proof, delayed failures, prior decisions under modified future prices and clocks, exact controls and paired statistics. ESLint and Prettier passed on the new TypeScript files. The targeted TypeScript check including the temporary replay produced exactly the same 370 diagnostics under `src/lib/substrate` as the baseline. Full type checking remains unresolved. No live execution, holdout validation or publication was attempted.
