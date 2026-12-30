# Can Smart avoid failed XOR/DAI swaps by waiting?

SORA v2 · December 18, 2026 · Offline comparison with Smart v22

**Keep the existing Smart policy.** Waiting for a steadier price cut paid failures from 13 to 7 in the one-hour delay test. It also missed profitable sales, raised worst drawdown from 6.83% to 9.11% and reduced mean marked equity. With simultaneous delay and half liquidity the new policy reduced worst drawdown from 15.14% to 9.84% but lost more XOR. It failed four of eight [predeclared checks](protocol.md). No change was made to the website, wallet, signed grants or existing strategy. The holdout and its metadata stayed untouched.

[Timing and sizing rule](../../../scripts/bots/smart-cadence-rule.ts) · [Replay patch](../../../scripts/bots/smart-cadence-ledger.patch) · [Historical comparison](../../../scripts/bots/smart-cadence-study.ts) · [Summary and source hashes](summary.json) · [Paired sessions](grants.csv) · [Decisions and receipts](fills.json) · [Independent receipt audit](audit.json)

## After-fee performance

The 14 primary opportunities each start with 10 XOR including a 2 XOR network fee reserve. Four refused launches stay in cash at zero. Each cell shows v22 → timing candidate. Cash is the mean change in spendable XOR per 14-day session. The mark adds conservative executable credit for any remaining DAI. Worst drawdown uses the within-session marked peak. Fills and paid failures are totals. These simulated sessions start separately and cannot be compounded.

| Execution condition                   |              Cash XOR |            Marked XOR | Worst drawdown |   Fills | Paid failures | Open positions |
| ------------------------------------- | --------------------: | --------------------: | -------------: | ------: | ------------: | -------------: |
| Ordinary                              | +0.281788 → +0.281788 | +0.281788 → +0.281788 |  4.21% → 4.21% | 38 → 38 |         0 → 0 |          0 → 0 |
| One hour late                         | −0.271733 → −0.146429 | −0.063697 → −0.072652 |  6.83% → 9.11% | 11 → 13 |        13 → 7 |          3 → 1 |
| One hour late and half sale liquidity | −0.279918 → −0.414580 | −0.075679 → −0.131769 | 15.14% → 9.84% | 11 → 10 |        13 → 9 |          3 → 4 |
| One hour late with 25 bp haircut      | −0.080314 → −0.219792 | −0.014535 → −0.076968 |  6.84% → 9.13% | 13 → 12 |        11 → 8 |          1 → 2 |
| Alternating fast and slow days        | +0.022680 → +0.052820 | +0.162057 → +0.126597 |  6.83% → 5.77% | 28 → 27 |         6 → 3 |          2 → 1 |

No admitted primary session became idle in these comparisons. One sale remained pending at the joint shock cutoff and received no proceeds. The one-hour test had seven cash losses for each policy and losing round trips rose from one to two. Average drawdown improved from 2.76% to 2.55%. Under joint stress nine sessions lost cash, up from seven. Without a slow buy the rule stays inactive. The 91 ordinary depth comparisons tied, with worst drawdown of 12.80%. The isolated fee rise and forced first-sale failure also tied.

**Latest archived fortnight, December 2 at 07:00 through December 16 at 06:00 UTC.** Both earned +0.763862 XOR on six direct fills with 2.55% drawdown. With one-hour inclusion v22 earned +0.366533 XOR, the candidate +0.003453. At hour 2 the candidate deferred a sale that would have delivered 1.846517 XOR. The refreshed quote one hour later had the same minimum but failed at inclusion, as did a subsequent attempt. The sale submitted at hour 68 delivered 1.583457 XOR. With delay and half liquidity, +0.342141 became −1.580004 spendable XOR, with −0.480002 marked XOR and DAI still held. Across the 20 timing combinations on this same fortnight, the candidate earned more cash in three, tied five and earned less in 12. Paid failures summed to 20 versus nine. The combinations share the same observations.

## Where the fee savings went

The [post-study audit](../../../scripts/bots/smart-cadence-audit.ts) reprices each proposed input using the recorded quote and inclusion books. It verifies every signed minimum, fee, actual fill, failure and open inventory in the four timing scenarios. Each wait is also priced as a hypothetical immediate submission. The hypothetical trades are **independent alternatives at those timestamps**. They cannot all be executed along the same path. A wait only counts when a quote had already passed the candidate's other checks.

| Scenario                    | Waited | Would have failed | Would have filled | Failed fees saved, XOR | Change in gross sale receipts, XOR |
| --------------------------- | -----: | ----------------: | ----------------: | ---------------------: | ---------------------------------: |
| One hour                    |     15 |                 9 |                 6 |              +0.600124 |                          +1.354172 |
| One hour and half liquidity |     19 |                14 |                 5 |              +0.400082 |                          −2.385373 |
| One hour with 25 bp haircut |     17 |                 9 |                 8 |              +0.300062 |                          −2.352780 |
| Alternating                 |     13 |                 6 |                 7 |              +0.300062 |                          −1.199764 |

The last two columns are differences between the actual policies across the primary calendar. Sale receipts include pool deductions and precede network fees. Spendable change equals sale receipts less purchase principal, successful network fees and failed network fees. In the one-hour test, principal was identical and successful swap fees rose by 0.200041 XOR. The total cash advantage was 1.754254 XOR, or 0.125304 per opportunity. Part came from selling DAI that the control still held. Marked change was 0.008954 XOR worse per opportunity.

Only one resized repeat was submitted in the primary one-hour scenario. It failed. Two other resized buys were deferred. Seven successful purchases used the original size. This experiment supplies little evidence about the returns from sizing itself. Three of the six completed sales used a lower discretionary target than v22 would require on the same state. Timing and price concessions were tested together, so the difference cannot be assigned to either change alone.

## What the rule could observe

The [previous analysis](../smart-capacity/README.md) showed why shrinking an order could not rescue the same failed swaps at the same timestamps. This experiment instead chooses whether to submit at the current close. The distinction between quoted and realized execution is also explored in [research on swap costs](https://arxiv.org/abs/2309.13648). The assumptions below are specific to this simulation.

- **Lag.** Only a completed purchase supplies a measurement. [Live settlement](../../../src/features/bot-trading/storage.ts) records a successful buy's inclusion timestamp and [the order](../../../src/features/bot-trading/types.ts) records local creation time. The simulation substitutes the purchase quote time for local creation. A gap of five minutes or less leaves v22 intact. Above five minutes, let d be that gap divided by an hour, capped at one. A faster successful buy clears the signal. The model cannot anticipate a failed first buy, and a prior slow buy can stay relevant too long when the network recovers.
- **Timing.** Require d times the latest absolute hourly percentage change to fit within 0.5%. Also require the current pool spot to be within 0.5% of the completed close. Reconsider skipped orders at the next completed observation using a new quote. Preserve stressed sales, staged exits and v22's last six hours. The entry and exit slippage tolerance stays at 0.5%. The 5% sale impact ceiling applies to the quote. Impact at inclusion can differ.
- **Retry costs.** In 168 completed closes, take the earlier steady moves that have an observed successor. Let n count those moves and a count adverse successors, rises for purchases and falls for sales. The estimate p = d(2a + 1)/(2n + 2) scales a [Jeffreys-smoothed binomial estimate](https://online.stat.psu.edu/onlinecourses/sites/stat504/files/lesson03/bayes.pdf#page=6) by the elapsed fraction. Reserve the ceiling of fee × p/(1 − p). This uses geometric retry odds as a planning heuristic. Adjacent observations are dependent and the estimate has no demonstrated probability calibration.
- **Size and sale timing.** Restrict repeat buys to the original v22 grid below the proposed size. Deduct the retry provisions on both legs from the available risk budget, keep at least 87.2% of peak equity in cash after provisioning and reserve funding for at least one extra sale attempt. Check the full DAI quote against the one-sale common-book bound at half depth. After a slow buy, an ordinary confirmed sale may take an earlier positive margin covering estimated retry cost. Keep any lower original target and add all previously paid sale failures. The accounting ledger only charges fees actually incurred.

The standard simulator applies the full 50 bp haircut on inclusion. Even a small unfavorable movement can cause a paid failure. The 25 bp case retains the signed 50 bp minimum. The launch snapshot uses 0.100020612589707326 XOR per transaction, a 0.6% buy fee and a 0.600000000000000018% sale fee. The [live bot](../../../src/features/bot-trading/live.ts) separately refreshes the quote after signing and checks the prepared intent again before broadcast. The historical books cannot establish real quote age during those checks, signing latency, finality or failure rates. An hour of simulated inclusion delay is a stress assumption.

## Robustness and reproduction

The known archive covers March 1 through September 20 and November 4 through December 16. Every review uses the opening close and 502 earlier hours. The four chronological outer tests had 105, 119, 133 and 169 eligible earlier daily starts under the 862-hour separation rule. No model selection used those rows. Outer mean cash under one-hour delay fell from −0.303368 to −0.394138 XOR. These dates were already familiar from prior development.

Across the 177 overlapping starts, 117 were admitted. In the one-hour scenario failures fell from 130 to 114 and open positions fell from 18 to 14. Cash losses rose from 90 to 103, mean cash changed from −0.153507 to −0.158168 XOR and worst drawdown rose to 9.11%. Only six of 14 calendar alignments improved mean cash, and three improved mean marks. The primary cash advantage remained positive on removing any one opportunity, but it was sensitive to the calendar. Under alternating delays the candidate improved marked change in zero alignments.

The paired within-panel moving-block bootstrap uses 10,000 draws per block length from one to four and seed 20261218. Thirteen primary opportunities are in the older panel and the single recent observation stays fixed. With two-opportunity blocks the middle 95% of estimated differences in mean marked XOR were [−0.080771, +0.042063] under delay and [−0.112974, −0.012528] with half liquidity too. The summary uses normalized returns, multiplied by 10 here. Neither repeated archive splits nor resampling can establish future profit. The rule was frozen before scoring and left unchanged after the comparison.

All 2,887 original control rows matched. The alternating-delay schedule added 177 paired starts, giving 3,064 pairs including stress variations. The simulator alone switches inclusion by UTC epoch day. The replay uses a temporary patched ledger, with the unchanged engine as control. Pending orders have no simulated receipt beyond the cutoff. Prefix tests changed later prices and failures, checked unresolved receipts and crossed an hourly boundary with a 45-minute quote offset and 60-minute inclusion delay.

Run from the repository root with Node 26, Git and the pinned Yarn release. The diagnostic uses the hash-checked receipts under this report directory. A second execution reproduced each of the four result files byte for byte.

```sh
evidence=docs/reports/smart-cadence
shasum -a 256 -c "$evidence/evidence.sha256"
out=$(mktemp -d)
node --import tsx scripts/bots/smart-cadence-study.ts "$out/results"
node --import tsx scripts/bots/smart-cadence-audit.ts > "$out/results/audit.json"
for file in grants.csv fills.json summary.json audit.json
do
  cmp "$evidence/$file" "$out/results/$file" || exit 1
done
node .yarn/releases/yarn-4.18.1.cjs vitest run --project unit-scripts \
  tests/unit/scripts/bots/smart-cadence-*.spec.ts \
  tests/unit/scripts/bots/smart-capacity*.spec.ts \
  tests/unit/scripts/bots/smart-execution-{capacity,rule,recovery,metrics}.spec.ts \
  tests/unit/scripts/bots/smart-validation-{bootstrap,folds,statistics,replay,stability}.spec.ts
```

110 focused tests in 20 suites passed. ESLint and Prettier passed for the new TypeScript. The targeted TypeScript check including the temporary ledger reproduced the existing 370 diagnostics in `src/lib/substrate` byte for byte. Type checking remains unresolved.
