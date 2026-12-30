# Can Smart find profitable entries after a day without a bid?

SORA v2 · XOR/DAI · December 19, 2026 · Development replay

**Keep Screen unchanged.** Window submitted more first bids, but fewer idle sessions did not translate into more completed rounds under one-hour delays. Immediate execution improved on the overlapping calendar. The disjoint calendar showed no immediate improvement.

## Account results

Each approved session starts with 10 XOR for 336 hours, including a 2 XOR fee allowance and 87.2% protected capital. The primary calendar has 14 disjoint starts and ten approvals. The 177 daily starts include the primary starts and 117 approvals. They share many market hours. Mean spendable cash is the change in XOR per scheduled start, with zero for refusals. Marked change includes remaining DAI at conservative liquidation value.

The signed quote includes the pool fee of approximately 0.6% and a 50 basis point haircut. Each paid attempt in the three schedules below costs 0.100020612589707326 XOR. An idle start is approved but submits nothing. A fee-only start pays for at least one failed order and has no fill. A closed round requires selling the entire position.

### 14 disjoint starts

| Execution       | Rule      | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | --------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen    |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Entry     |    34 |     17 |    2 |        0 |           0 |            0 |    0 |     +0.266047 |  +0.266047 |          4.21% |
| Immediate       | Exit cost |    34 |     17 |    2 |        0 |           0 |            0 |    0 |     +0.266047 |  +0.266047 |          4.21% |
| Immediate       | Window    |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | Screen    |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Entry     |     8 |      4 |    4 |        2 |           2 |            1 |    0 |     +0.025641 |  +0.025641 |          3.46% |
| 1 h, full depth | Exit cost |     8 |      4 |    4 |        2 |           2 |            1 |    0 |     +0.025641 |  +0.025641 |          3.46% |
| 1 h, full depth | Window    |     8 |      4 |    5 |        1 |           1 |            1 |    0 |     +0.032733 |  +0.032733 |          3.45% |
| 1 h, half depth | Screen    |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Entry     |     8 |      4 |    4 |        2 |           2 |            4 |    0 |     +0.031257 |  +0.031257 |          6.66% |
| 1 h, half depth | Exit cost |     8 |      4 |    4 |        2 |           2 |            4 |    0 |     +0.031257 |  +0.031257 |          6.66% |
| 1 h, half depth | Window    |     8 |      4 |    5 |        1 |           1 |            4 |    0 |     +0.038358 |  +0.038358 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule      | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | --------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen    |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Entry     |   376 |    188 |   25 |        0 |           0 |            0 |    0 |     +0.218294 |  +0.218294 |          4.75% |
| Immediate       | Exit cost |   376 |    188 |   25 |        0 |           0 |            0 |    0 |     +0.218321 |  +0.218321 |          4.75% |
| Immediate       | Window    |   328 |    164 |   38 |        0 |           0 |            0 |    0 |     +0.182159 |  +0.182159 |          4.75% |
| 1 h, full depth | Screen    |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Entry     |    76 |     38 |   45 |       34 |          34 |            4 |    0 |     +0.010216 |  +0.010216 |          5.77% |
| 1 h, full depth | Exit cost |    76 |     38 |   45 |       34 |          34 |            4 |    0 |     +0.010216 |  +0.010216 |          5.77% |
| 1 h, full depth | Window    |    76 |     38 |   64 |       15 |          15 |            4 |    0 |     +0.020944 |  +0.020944 |          5.77% |
| 1 h, half depth | Screen    |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Entry     |    71 |     33 |   45 |       34 |          34 |           47 |    5 |     −0.024397 |  +0.004684 |          6.66% |
| 1 h, half depth | Exit cost |    71 |     33 |   45 |       34 |          34 |           47 |    5 |     −0.024397 |  +0.004684 |          6.66% |
| 1 h, half depth | Window    |    71 |     33 |   64 |       15 |          15 |           47 |    5 |     −0.013667 |  +0.015414 |          6.66% |

## Did idle sessions turn into trades?

The [first-order audit](impact.json) pairs each approved daily start with Screen. Activated means Screen made no order. Displaced means both accounts submitted a bid but their first orders differed. Closed flat counts starts with at least one completed round and no remaining DAI. Cash changes are totals across the stated starts. They include later effects on the same account.

| Clock           | Rule      | Activated | Failed first | Filled starts | Fee only | Closed flat | Open | Cash change XOR | Displaced | Displaced cash change XOR |
| --------------- | --------- | --------: | -----------: | ------------: | -------: | ----------: | ---: | --------------: | --------: | ------------------------: |
| Immediate       | Entry     |        16 |            0 |            16 |        0 |          16 |    0 |       +6.123398 |         3 |                 +0.567354 |
| 1 h, full depth | Entry     |        31 |           31 |             0 |       31 |           0 |    0 |       −3.100639 |         4 |                 +1.126495 |
| 1 h, half depth | Entry     |        31 |           31 |             0 |       31 |           0 |    0 |       −3.100639 |         4 |                 +1.126242 |
| Immediate       | Exit cost |        16 |            0 |            16 |        0 |          16 |    0 |       +6.123398 |         2 |                 +0.572183 |
| 1 h, full depth | Exit cost |        31 |           31 |             0 |       31 |           0 |    0 |       −3.100639 |         3 |                 +1.126495 |
| 1 h, half depth | Exit cost |        31 |           31 |             0 |       31 |           0 |    0 |       −3.100639 |         3 |                 +1.126242 |
| Immediate       | Window    |         3 |            0 |             3 |        0 |           3 |    0 |       +0.294840 |         0 |                 +0.000000 |
| 1 h, full depth | Window    |        12 |           12 |             0 |       12 |           0 |    0 |       −1.200247 |         1 |                 +1.125021 |
| 1 h, half depth | Window    |        12 |           12 |             0 |       12 |           0 |    0 |       −1.200247 |         1 |                 +1.125021 |

**One delayed quote explains all 12 new submissions.** The same June 19, 2026 at 20:00 UTC quote recurred in 12 overlapping accounts. Window estimated 66.66% access. Every order missed its signed minimum one hour later. The 12 fees cost 1.200247 XOR on each delayed schedule. Only one of the 12 starts belongs to the disjoint calendar. On that calendar the extra fee reduced mean spendable cash by 0.007144 XOR per scheduled start at both depths.

**A displaced bid masked the cost.** In a different account the changed receipt history led to an unsuccessful first bid instead of an eventual unclosed purchase. Avoiding that inventory debit improved spendable cash by 1.125021 XOR. Across the daily starts the net difference was −0.075227 XOR at either depth. Open positions fell by one and total paid failures rose by 12. Removing the June 19 quote reverses the cash comparison. Removing the displaced bid leaves the full fee loss.

**Immediate settlement differed.** Window activated three starts. One came directly from its new rule and two followed changes in later accounts' receipt histories. Two ended profitably and one lost XOR. The total gain of 0.294840 XOR becomes a loss of 0.034725 XOR if the June 19 start is omitted. Immediate losing rounds rose from two to three. The less restrictive rules raised completed rounds from 161 to 188 but generated 31 fee-only activations at either delayed depth. Picking a rule on immediate execution alone would ignore that cost.

## How many unsigned quotes could have worked?

The [forecast audit](forecast.json) returns to the original Screen histories after scoring. On each delayed schedule, 75 of 76 idle approvals produced at least one reviewed opening proposal. The 1,283 proposals per schedule include passes as well as watches and vetoes. To establish an optimistic upper bound, the audit gives each proposal the benefit of perfect sale timing and skips failing sales for free. It still requires the actual one-hour purchase, a legal whole sale, both signed floors and profit after fees within the original grant. Proposals before the offer stage and partial exits lie outside this bound.

| Scope                     | No proposal | Stale only | Below cost | Sale reversed | Possible profit |
| ------------------------- | ----------: | ---------: | ---------: | ------------: | --------------: |
| Full depth, all hours     |           1 |         29 |          5 |            14 |              27 |
| Full depth, after one day |           1 |         30 |          7 |            14 |              24 |
| Half depth, all hours     |           1 |         29 |         10 |            19 |              17 |
| Half depth, after one day |           1 |         30 |         12 |            18 |              15 |

Each start appears once per row at its furthest attainable stage. A reversed sale had enough value at signing and missed the minimum at receipt. On the six disjoint idle approvals, at most two had a profitable whole-sale opportunity at full depth and one at half depth.

### Where the model missed

After the first day, 1,177 proposals remained across 166 quote hours. For the first signal of each rule in each original idle start, the table compares forecast access with the actual inclusion book. The measured early sale cost is zero for a failed purchase because it never produced DAI to sell.

| Depth | Rule      | Starts | Distinct hours | Stale | Possible | Early wins | Patient wins | Expected fill | Actual fill | Estimated cost XOR | Observed cost XOR |
| ----- | --------- | -----: | -------------: | ----: | -------: | ---------: | -----------: | ------------: | ----------: | -----------------: | ----------------: |
| Full  | Entry     |     31 |              3 |    31 |        0 |          0 |            0 |        64.23% |       0.00% |           0.014435 |          0.000000 |
| Full  | Exit cost |     31 |              3 |    31 |        0 |          0 |            0 |        64.23% |       0.00% |           0.014435 |          0.000000 |
| Full  | Window    |     12 |              1 |    12 |        0 |          0 |            0 |        66.66% |       0.00% |           0.015300 |          0.000000 |
| Half  | Entry     |     31 |              3 |    31 |        0 |          0 |            0 |        64.23% |       0.00% |           0.015176 |          0.000000 |
| Half  | Exit cost |     31 |              3 |    31 |        0 |          0 |            0 |        64.23% |       0.00% |           0.015176 |          0.000000 |
| Half  | Window    |     12 |              1 |    12 |        0 |          0 |            0 |        66.66% |       0.00% |           0.014795 |          0.000000 |

None of the three rules selected a profitable opportunity in these idle accounts under one-hour execution. The [inventory comparison](misses.json) held subsequent books fixed and changed only the amount of DAI received.

- At full depth 145 proposals in 48 quote hours could reach a profitable whole sale with perfect timing. Of these, 140 could do so with only the signed DAI minimum. The model estimated positive cash on 20 of the 145 at this depth.
- At half depth 108 proposals across 37 quote hours could clear profitably. All 108 could also do so with the signed minimum. The model estimated positive cash on **zero** of these at half depth. Of the 108, 84 occurred during quiet price changes. The 12 selected bids instead shared a single continuing price move.
- A mechanical first-profitable-quote sale with failed retries closed profitably on 128 full-depth proposals and 90 half-depth proposals. Requiring another fee of margin throughout reduced those counts to five and two. These are hypothetical opportunities, with multiple alternatives per session and no other Screen sale conditions. The corresponding disjoint counts under the first-sale rule were zero and one.

The error is broader than assuming only the guaranteed inventory. The model relied on old absolute resale prices to value a future recovery, independently of whether the entry actually filled. It rejected many quiet quotes where profitable resale later became possible and favored a small number of stale bids. These outcomes do not establish a reliable quiet-market trading rule.

## What did early exits cost?

A separate [paired replay](premium.json) changes only the sale hurdle. Every original purchase, filled or failed, starts from the same prior history. An eligible first-lot whole sale with strictly positive guaranteed net profit below one sale fee waits for a larger margin. Every fresh attempt faces the same check. The last six hours, protective sales, partial sales and subsequent positions retain the original terms. The premium rule can miss a sale indefinitely. It preserves each grant's initial history so the results measure individual decisions without simulating a new history across grants.

Screen rows include all approvals. Other rows include only the new bids that each rule actually authorized, including bids that displaced a later Screen order. Changes are totals relative to the original orders in each row. Holding hours include open positions to expiry. Quote hours count distinct times of skipped sales.

| Calendar | Depth | Account set | Changed | Quote hours | Better | Worse | Failed sales Δ | Closed Δ | Open Δ | Holding h Δ | Net XOR Δ |
| -------- | ----- | ----------- | ------: | ----------: | -----: | ----: | -------------: | -------: | -----: | ----------: | --------: |
| Disjoint | Full  | Screen      |       3 |          38 |      2 |     1 |              1 |        0 |      0 |         199 | +0.313171 |
| Daily    | Full  | Screen      |      27 |          57 |     19 |     8 |             21 |       -2 |      2 |        3588 | +0.842839 |
| Disjoint | Half  | Screen      |       3 |          27 |      2 |     1 |             -2 |        0 |      0 |         129 | −0.230071 |
| Daily    | Half  | Screen      |      26 |          34 |     23 |     3 |            -23 |        2 |     -2 |         307 | +3.840710 |
| Daily    | Full  | Entry       |       0 |           0 |      0 |     0 |              0 |        0 |      0 |           0 | +0.000000 |
| Daily    | Half  | Entry       |       0 |           0 |      0 |     0 |              0 |        0 |      0 |           0 | +0.000000 |
| Daily    | Full  | Exit cost   |       0 |           0 |      0 |     0 |              0 |        0 |      0 |           0 | +0.000000 |
| Daily    | Half  | Exit cost   |       0 |           0 |      0 |     0 |              0 |        0 |      0 |           0 | +0.000000 |
| Daily    | Full  | Window      |       0 |           0 |      0 |     0 |              0 |        0 |      0 |           0 | +0.000000 |
| Daily    | Half  | Window      |       0 |           0 |      0 |     0 |              0 |        0 |      0 |           0 | +0.000000 |

On the disjoint starts, waiting for extra margin at full depth increased total spendable cash by 0.313171 XOR but raised worst drawdown from 3.45% to 6.08% and added a losing round. Half-depth cash fell by 0.230071 XOR despite saving two failed sale fees. Each depth had only three affected starts.

The overlapping half-depth result is worth tracking. Screen's total cash moved from −2.343894 to +1.496817 XOR, failures fell from 50 to 27 and two more rounds closed. Losing rounds doubled from four to eight. Full-depth failures jumped from 7 to 28, and two fewer rounds closed. At each depth the first deferrals occurred in only five distinct hours. Removing the best first-deferral hour turns the full-depth cash improvement into a 2.366179 XOR loss. The half-depth improvement falls to 1.486665 XOR. This is a diagnostic of the price of early exits. It was never used to tune the entry rules.

## Decision and sensitivity

Window failed the [frozen requirements](verdict.json) against Screen, Wait and Recheck and both separate diagnostics. Entry access is the first constraint to solve. A future test should estimate the joint chance of buying at the signed floor and then selling profitably, keeping repeated quote hours together. Tightening the sale hurdle cannot recover a failed purchase.

- The [chronological evaluation](validation.json) used 11 folds with 502 hours of earlier data and at least one day of embargo. It selected ruleNone six times and v22 five times. The shared sign flips covered 52 policies, ten scenarios and four metrics. The family-adjusted cash p-values versus v22 with one-start blocks were 0.752 at full depth and 0.641 at half depth.
- The [paired bootstrap](window/comparison.json) used 10,000 draws within panels for each block length from one to four. The disjoint mean cash return difference versus Screen had a 95% interval of −0.214 to 0 percentage points at both delayed depths and zero under immediate execution. These are reused development panels.
- Window matched Screen on 65 of [91 depth settings](window/summary.json) and all 20 intrahour schedules. Both reached 12.80% worst drawdown in depth stress. It improved cash on five of [ten changing clocks](window/clocks.json) and 140 of [337 hourly accelerations](window/transitions.json).
- With [alternating fast and slow grants](switch.json), daily fills increased from 176 to 209 when fast execution came first and from 111 to 127 with slow execution first. Mean cash fell from +0.064498 to +0.062387 XOR in the first case and rose from +0.041193 to +0.053196 in the second. Open positions rose from zero to five and from one to three respectively.
- The latest full start, December 2 at 07:00 UTC, retained Screen's +0.763862 XOR immediately, +0.466554 XOR with one hour of delay and +0.442161 XOR with the same delay at half depth.

## Verification

The two independent runs produced byte-identical results, including the subsequent missed-opportunity audit, across 41 files. Each arm verified 3,064 v22 controls and retained 441 traces. The [account reconciliation](attribution.json) covers failed attempts, both fee types, terminal inventory and spendable cash. Causality tests truncated later market data and changed hidden slippage, delays and receipt outcomes while verifying earlier decisions.

All 58 new tests, 748 earlier Smart research tests and 79 app execution and receipt tests passed locally. ESLint and Prettier passed for new code. The focused TypeScript check including the patched engine matched the 370 existing Substrate diagnostics byte for byte. The [evidence manifest](evidence.sha256) covers the report, protocol, scripts, tests and replay files.

## What Smart could know

The [protocol](protocol.md) and [20 new hashes](protocol.sha256) were fixed before scoring. The 556 verified inputs cover the two development panels ending by December 16, 2026 at 06:00 UTC and the prior replay lineage. The holdout and its metadata stayed untouched. All changes are offline research. The production strategy, UI and wallet are unchanged.

The [rule](../../../scripts/bots/smart-window-rule.ts) starts from Screen. After 24 hours with no paid attempt or receipt, it can reconsider an existing unsigned opening proposal with more than a day left. It can intervene even if Screen would trade later. It has no signal for eventual inactivity. It preserves current admissions, the original quote floor and all size, impact, budget, repricing and protection checks. A changed earlier bid can displace a later one or change receipt history. Each policy keeps its own observations.

The [entry model](../../../scripts/bots/smart-window-model.ts) compares the two latest hourly moves and the preceding day with earlier examples in the same price regime. It transfers their next reserve changes to the current bid and counts how often the receipt would meet the signed minimum and fit the authorized lot. Matches are separated by at least 24 hours. The delayed estimate includes one extra miss. The prior settled bid history determines the weight of one-hour delays versus immediate execution. A miss costs the purchase fee. A bid needs at least one match and strictly greater than 50% estimated access.

The exit estimate uses the exact signed DAI floor. It samples the 502 earlier books at full and half depth, looking back over the complete remaining horizon at daily intervals. A sale can sign two hours after the opening quote and settle one hour later. A miss costs a fee and increases the next required credit. There is no cash value for unliquidated inventory. The model uses historical absolute prices. A past high-price period can look reachable after a regime shift. Horizons can overlap across origins, and the separate model of access and resale can miss dependence between a successful buy and subsequent adverse price changes.

- **Entry** requires positive expected net cash at both depths after purchase risk and sale costs.
- **Exit cost** also deducts the expected proceeds forgone when taking the first profitable sale instead of waiting for an extra sale fee of margin. The model counts positive differences only. That estimate is a reserve used for admission and never a charged fee.
- **Window** also removes the strongest continuous run of profitable quotes at each depth. It removes only positive contributions after the cost adjustment, preserving every loss. No rule changes a live exit or uses the realized settlement schedule.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-window
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in windowEntry windowExit window
do
  node --import tsx "$t/smart-window-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-window-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-window-comparison.ts" "$out"
for tool in attribution verdict impact forecast premium misses
do
  node --import tsx "$t/smart-window-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{windowEntry,windowExit,window}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-window-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
