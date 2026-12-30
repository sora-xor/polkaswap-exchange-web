# Smart Unwind and the cost of splitting a delayed sale

SORA v2 · XOR/DAI · December 19, 2026 · Offline development study

**Keep Smart v22 unchanged and retain [Wait](../smart-wait/README.md) as the research reference.** Screening for a reliable exit before entering protected spendable XOR. It also left more approvals idle. Splitting a legal whole sale into 55% and 45% increased the fill count without completing any additional positions. The combined rule, Unwind, failed the [predefined requirements](verdict.json).

The primary evidence is small. Across 14 non-overlapping starts, only ten received approval. With an hour of execution delay, [Recheck](../smart-recheck/README.md), Screen, Split and Unwind all completed four round trips at either sale depth. Screen avoided one stranded purchase at the cost of one more idle approval. **That one start accounts for its entire cash improvement over Recheck on this calendar.**

## Which purchases the screen rejected

Screen applies a historical sale test before signing a purchase. It uses the minimum guaranteed DAI, includes failure fees and gives no spendable credit for a position that remains open. Split changes only the sale. Unwind combines the two. The [protocol](protocol.md) fixed each rule before scoring, and only Unwind was eligible for promotion.

- On the 177 overlapping daily starts, the screen would have refused 17 of Recheck's 58 delayed first orders. Those orders came from just five quote hours. At full sale depth, 13 stayed open and four closed at a profit. At half depth, 14 stayed open, two lost money and one earned money. The 17 orders came from nine pauses and eight quiet markets. All 23 bids during continuing rises were retained.
- In the actual delayed Screen replay, 33 initial purchases were signed immediately and eight after confirmation. One in each group failed to settle. The conditions for advancing a quiet watch early never fired. The screen's benefit came from skipping purchases. This comparison does not establish which timing would have been best on the same opportunity.
- At full depth, screening alone reduced paid sale failures from 19 to five. Failed purchases stayed at two. Exposure after failed sales fell from 2,682 to 335 account-hours. At half depth the corresponding changes were 61 to 48 failed sales and 5,381 to 3,063 hours. The combined rule added 98 hours of exposure at each depth.
- At both depths, 76 of 117 approved starts remained idle with Screen. Eighteen had no eligible watch or veto and 34 had only stale watches. With hindsight, just eight of the 76 had any watched or vetoed purchase with a possible profitable whole sale at full depth. At half depth there were five. These are optimistic counts for those specific proposals. A trader would still have had to select a successful sale before knowing the receipt.

The [forecast audit](evidence.json) weights each settled purchase quote hour equally. At full depth the historical sale frequency was 73.5% for retained bids and 43.8% for vetoed bids. Actual profitable first cycles under Recheck averaged 90.0% and 40.0% respectively. At half depth the estimates were 73.5% and 16.3%, against 73.5% and 20.0% observed. The two groups share hours. There were only 12 distinct hours with settled purchases. These estimates use a simplified whole-sale rule and cannot be treated as calibrated probabilities of a profitable trade. Failed purchases are excluded from forecast accuracy and their fees remain in cash.

## What a second sale cost

The [receipt audit](partials.json) repriced every submitted portion and its whole-lot alternative using the same signing and inclusion books. A stale quote would settle below its signed minimum. The final column counts accounts ending with DAI after any partial attempt, including failed attempts that left the whole lot unsold.

| Execution       | Rule   | Attempts | Hours | Filled | Stale | Whole fills | Slice only | Whole only | Both stale | Ends open |
| --------------- | ------ | -------: | ----: | -----: | ----: | ----------: | ---------: | ---------: | ---------: | --------: |
| 1 h             | Split  |       25 |     4 |     11 |    14 |          11 |          0 |          0 |         14 |        14 |
| 1 h, half depth | Split  |       16 |     4 |     11 |     5 |          11 |          0 |          0 |          5 |         5 |
| Immediate       | Split  |        0 |     0 |      0 |     0 |           0 |          0 |          0 |          0 |         0 |
| 1 h             | Unwind |       12 |     4 |     11 |     1 |          11 |          0 |          0 |          1 |         1 |
| 1 h, half depth | Unwind |       11 |     3 |     11 |     0 |          11 |          0 |          0 |          0 |         0 |
| Immediate       | Unwind |        0 |     0 |      0 |     0 |           0 |          0 |          0 |          0 |         0 |

Every successful voluntary slice could also have sold the entire position at that time. Every stale slice had a stale whole-sale alternative. The 11 filled slices at each depth came from only three market hours, eight of them from December 2 at 09:00 UTC. Nine remainders sold two hours later. The other two encountered a failed sale and closed 51 hours later. All filled voluntary splits eventually closed in these two scenarios.

Compared with selling whole, the second leg and retries cost an additional 1.300268 XOR in network fees across the overlapping starts at each depth. Sale proceeds after pool charges fell by 0.227401 XOR at full depth and 0.227666 XOR at half depth. Two of 11 split lots did better at full depth and none did better at half depth. The net change was **−1.527669 XOR at full depth and −1.527934 XOR at half depth**. These totals are paired differences across separate replay accounts. The result was the same with or without the entry screen.

The two positions with a failed second sale on June 6 set the combined rule's worst daily drawdown. Both ultimately closed in profit. On the last complete start, December 2 at 07:00 to December 16 at 06:00 UTC, Screen made +0.466554 XOR with an hour of delay at full depth. Unwind made +0.287881. At half depth the figures were +0.442161 and +0.265833. Immediate execution gave both +0.763862. Across 20 start-minute and lag combinations for that account, splitting reduced cash in nine and tied in eleven.

Mandatory partial sales are a separate case. At 25% and 14% sale depth the whole lot was blocked by the impact limit on five Unwind submissions per scenario. All five portions filled and one affected account in each scenario finished with DAI. These outcomes cannot establish a benefit from splitting when the whole sale is allowed.

## Complete policies

Each 336-hour start has 10 XOR, including a 2 XOR network fee budget. The fixed charge was 0.100020612589707326 XOR per included order, including failures, with approximately 0.6% pool fees on each swap and a 50 basis point execution haircut. The grant retains 87.2% capital protection. The two development panels end no later than December 16 at 06:00 UTC. The holdout and its metadata were left untouched.

Cash is the mean **change in spendable XOR after fees** across all scheduled starts. Marked XOR includes the conservative value of outstanding DAI. Refused starts earn zero. Fills count individual buys and sales. Closed counts completed round trips, including losses. Idle counts approvals with no submission. Fee only counts approvals that paid fees without a fill. Failed counts paid failures. Open counts starts ending with DAI. Worst drawdown is the largest within-session decline. The 177 daily starts reuse price history and include the 14 disjoint starts.

### 14 disjoint starts

| Execution       | Rule    | Fills | Closed | Idle | Fee only | Failed | Open |  Cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | -----: | ---: | -------: | -----: | ---: | --------: | ---------: | -------------: |
| Immediate       | Wait    |    24 |     12 |    4 |        0 |      0 |    0 | +0.133556 |  +0.133556 |          4.21% |
| Immediate       | Recheck |    28 |     14 |    3 |        0 |      0 |    0 | +0.215537 |  +0.215537 |          4.21% |
| Immediate       | Screen  |    28 |     14 |    3 |        0 |      0 |    0 | +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Split   |    28 |     14 |    3 |        0 |      0 |    0 | +0.215537 |  +0.215537 |          4.21% |
| Immediate       | Unwind  |    28 |     14 |    3 |        0 |      0 |    0 | +0.216117 |  +0.216117 |          4.21% |
| 1 h             | Wait    |     9 |      4 |    4 |        1 |      3 |    1 | −0.054770 |  +0.013888 |          5.93% |
| 1 h             | Recheck |     9 |      4 |    5 |        0 |      2 |    1 | −0.047625 |  +0.021033 |          5.93% |
| 1 h             | Screen  |     8 |      4 |    6 |        0 |      1 |    0 | +0.039878 |  +0.039878 |          3.45% |
| 1 h             | Split   |    10 |      4 |    5 |        0 |      2 |    1 | −0.060388 |  +0.008270 |          5.93% |
| 1 h             | Unwind  |     9 |      4 |    6 |        0 |      1 |    0 | +0.027115 |  +0.027115 |          3.45% |
| 1 h, half depth | Wait    |     9 |      4 |    4 |        1 |      6 |    1 | −0.049145 |  +0.018563 |          6.66% |
| 1 h, half depth | Recheck |     9 |      4 |    5 |        0 |      5 |    1 | −0.042001 |  +0.025707 |          6.66% |
| 1 h, half depth | Screen  |     8 |      4 |    6 |        0 |      4 |    0 | +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Split   |    10 |      4 |    5 |        0 |      5 |    1 | −0.054596 |  +0.013112 |          6.66% |
| 1 h, half depth | Unwind  |     9 |      4 |    6 |        0 |      4 |    0 | +0.032907 |  +0.032907 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule    | Fills | Closed | Idle | Fee only | Failed | Open |  Cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | -----: | ---: | -------: | -----: | ---: | --------: | ---------: | -------------: |
| Immediate       | Wait    |   264 |    132 |   52 |        0 |      0 |    0 | +0.116945 |  +0.116945 |          4.21% |
| Immediate       | Recheck |   334 |    167 |   35 |        0 |      0 |    0 | +0.178823 |  +0.178823 |          4.75% |
| Immediate       | Screen  |   322 |    161 |   41 |        0 |      0 |    0 | +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Split   |   334 |    167 |   35 |        0 |      0 |    0 | +0.178823 |  +0.178823 |          4.75% |
| Immediate       | Unwind  |   322 |    161 |   41 |        0 |      0 |    0 | +0.180493 |  +0.180493 |          4.75% |
| 1 h             | Wait    |    93 |     42 |   55 |       11 |     24 |    9 | −0.038739 |  +0.006544 |          5.93% |
| 1 h             | Recheck |    98 |     42 |   59 |        2 |     21 |   14 | −0.069419 |  +0.001494 |          6.65% |
| 1 h             | Screen  |    77 |     38 |   76 |        2 |      7 |    1 | +0.021369 |  +0.026312 |          5.77% |
| 1 h             | Split   |   109 |     42 |   59 |        2 |     23 |   14 | −0.078050 |  −0.007137 |          7.49% |
| 1 h             | Unwind  |    88 |     38 |   76 |        2 |      9 |    1 | +0.012738 |  +0.017681 |          7.49% |
| 1 h, half depth | Wait    |    87 |     36 |   55 |       11 |     68 |   15 | −0.083807 |  −0.005691 |          6.66% |
| 1 h, half depth | Recheck |    92 |     36 |   59 |        2 |     63 |   20 | −0.113787 |  −0.010395 |          6.66% |
| 1 h, half depth | Screen  |    72 |     33 |   76 |        2 |     50 |    6 | −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Split   |   103 |     36 |   59 |        2 |     65 |   20 | −0.122420 |  −0.019028 |          7.32% |
| 1 h, half depth | Unwind  |    83 |     33 |   76 |        2 |     52 |    6 | −0.021875 |  +0.012083 |          7.32% |

## Where the cash came from

At full depth, the cash from completed rounds under Screen was 0.010955 XOR lower than under Recheck across all daily starts. The reduction in outstanding DAI debits accounted for the entire net improvement. At half depth, the completed rounds contributed another 0.436059 XOR and the decline in outstanding debits contributed 17.360400 XOR. The [paired ledger](attribution.json) includes every comparison and the effect of omitting shared events.

These are sums of changes over the 177 scheduled starts. Closed XOR and Open XOR refer to cash attributable to completed and unfinished positions. Better and worse count starts by final spendable XOR. A smaller loss counts as better.

| Execution       | Change           | Closed XOR |   Open XOR |   Cash XOR | Closed rounds | Slice fills | Failed sales | Better | Worse |
| --------------- | ---------------- | ---------: | ---------: | ---------: | ------------: | ----------: | -----------: | -----: | ----: |
| Immediate       | Recheck → Screen |  +0.295607 |  +0.000000 |  +0.295607 |            -6 |           0 |            0 |      8 |     4 |
| Immediate       | Recheck → Split  |  +0.000000 |  +0.000000 |  +0.000000 |             0 |           0 |            0 |      0 |     0 |
| Immediate       | Recheck → Unwind |  +0.295607 |  +0.000000 |  +0.295607 |            -6 |           0 |            0 |      8 |     4 |
| Immediate       | Screen → Unwind  |  +0.000000 |  +0.000000 |  +0.000000 |             0 |           0 |            0 |      0 |     0 |
| 1 h             | Recheck → Screen |  −0.010955 | +16.080458 | +16.069503 |            -4 |           0 |          -14 |     13 |     4 |
| 1 h             | Recheck → Split  |  −1.527669 |  +0.000000 |  −1.527669 |             0 |          11 |            2 |      2 |     9 |
| 1 h             | Recheck → Unwind |  −1.538624 | +16.080458 | +14.541834 |            -4 |          11 |          -12 |     15 |    13 |
| 1 h             | Screen → Unwind  |  −1.527669 |  +0.000000 |  −1.527669 |             0 |          11 |            2 |      2 |     9 |
| 1 h, half depth | Recheck → Screen |  +0.436059 | +17.360400 | +17.796459 |            -3 |           0 |          -13 |     16 |     1 |
| 1 h, half depth | Recheck → Split  |  −1.527934 |  +0.000000 |  −1.527934 |             0 |          11 |            2 |      0 |    11 |
| 1 h, half depth | Recheck → Unwind |  −1.091876 | +17.360400 | +16.268525 |            -3 |          11 |          -11 |     16 |    12 |
| 1 h, half depth | Screen → Unwind  |  −1.527934 |  +0.000000 |  −1.527934 |             0 |          11 |            2 |      0 |    11 |

## How sensitive the results were

**One failed sale mattered disproportionately.** Removing every pair exposed to the July 3, 11:00 UTC failed sale removed 14 daily starts from the comparison against Recheck. Screen's remaining full-depth difference was −0.010955 XOR. Unwind's was −1.538624. At half depth the remaining gains were +1.716001 and +0.188067. This sensitivity removes affected pairs from the measured results and leaves the original receipt histories intact.

Against Wait, Unwind did better on two disjoint starts, worse on one and tied on eleven at each delayed depth. Screen did better on two and tied on twelve. With two-start blocks, the central 95% bootstrap ranges for Unwind's difference in cash return against Wait were −0.128 to +2.569 percentage points at full depth and −0.126 to +2.571 at half depth. Screen's corresponding ranges included zero at both depths. The [paired bootstrap](unwind/comparison.json) used 10,000 within-panel draws at each block length from one to four.

The [11 chronological folds](validation.json) used 502 hours of history and at least a day of embargo. Six selected the earlier ruleNone policy and five selected v22. None selected a new rule. With shared signs across 37 policies, ten scenarios and four metrics, the family-adjusted cash comparisons against v22 gave p-values of 0.800 and 0.661 for Unwind in the full and half depth delays, respectively, using single-start blocks. Screen's were 0.705 and 0.570. The same development examples informed earlier design choices. These checks cannot establish performance on new prices.

The [Unwind scorecards](unwind/scorecard.json) failed against Wait, Margin and Recheck. All four delayed requirements for more completed rounds against Recheck failed. The inherited requirement for strictly fewer failed first bids is impossible against Recheck on both disjoint delayed samples because its count there is already zero. The frozen test retains that condition. Even setting it aside, Unwind fell short on activity, idle approvals and drawdown. The [inventory checks](verdict.json) also found two immediate loss-making exits on the daily calendar against zero for Wait and Margin. [Screen](screen/scorecard.json) and [Split](split/scorecard.json) are diagnostic comparisons. Neither cleared the inherited requirements.

### Changing execution speed

The [alternating replay](switch.json) changed speed between successive grants within each panel and phase. Each policy maintained its own finalized purchase history. The results below use daily starts.

| Speed      | Rule    | Fills | Idle | Failed | Open | Mean cash XOR | Worst drawdown |
| ---------- | ------- | ----: | ---: | -----: | ---: | ------------: | -------------: |
| Fast first | Wait    |   193 |   52 |     18 |    3 |     +0.047877 |          5.93% |
| Fast first | Recheck |   208 |   41 |     24 |    6 |     +0.020962 |          6.65% |
| Fast first | Unwind  |   179 |   60 |     19 |    0 |     +0.063943 |          7.49% |
| Slow first | Wait    |   154 |   55 |      9 |    6 |     +0.019380 |          5.93% |
| Slow first | Recheck |   144 |   53 |     17 |    8 |     −0.008231 |          5.93% |
| Slow first | Unwind  |   119 |   70 |     10 |    1 |     +0.033118 |          5.77% |

Switching speed each UTC day gave Unwind +0.059035 XOR per start with 151 fills, 74 idle approvals, seven failures and 8.49% worst drawdown. Wait returned +0.070745 with 172 fills, 53 idle, 17 failures and 4.21% drawdown. With a 25 basis point settlement haircut under the hour delay, Unwind returned +0.021292 against Wait's +0.025516. The [91 depth checks](unwind/summary.json) reached 12.80% worst drawdown from 10% through 20% depth. The 5.77% figure for Screen applies only to full depth and sustained one-hour delay.

The [v22 app control](unwind/comparison.json) made 456 immediate fills for +0.254726 XOR per daily start. Under the one-hour delay at full depth it had 82 fills, 130 failures and −0.153507 XOR per start, with 6.83% worst drawdown. At half depth it had 79 fills, 131 failures and −0.182676 XOR per start, with 15.14% worst drawdown. These figures are simulations.

## Verification

Both runs matched byte for byte. Each mode matched 3,064 v22 controls. The receipt audit reconciled 441 traces per mode, including exact pool and network fees, pending submissions and outstanding DAI. The replay skips the older whole-lot slippage calculation when its sample includes a staged order. The independent audit reprices those orders in the [partial-sale audit](partials.json). Drawdowns and conservative marks come from the replay's grant ledger. The checks cover [receipt clocks](unwind/clocks.json), [transitions](unwind/transitions.json), [lifecycle stresses](unwind/lifecycle.json), future-price changes, hidden delays and a pending or failed receipt on each sale leg.

The 56 new tests, 445 earlier research tests on the frozen inputs and 79 app receipt and execution tests passed. Scoped ESLint and Prettier passed. The focused TypeScript check including the patched replay reproduced 370 existing Substrate diagnostics byte for byte. There were no new diagnostics. No app code was changed for this study, and no live orders were submitted.

## How decisions were made

The [protocol](protocol.md) and [input hashes](protocol.sha256) fixed the experiment before scoring. Earlier development results, including known failed sales, informed the design. The same 14 disjoint and 177 overlapping daily accounts were reused. These accounts are hypothetical, and their shared trades cannot be summed into a single wallet return.

[Screen](../../../scripts/bots/smart-unwind-rule.ts) starts from the previous [Recheck](../smart-recheck/README.md) timing decision. It prices the minimum DAI a signed purchase must deliver. The [forecast](../../../scripts/bots/smart-unwind-model.ts) uses only the preceding 502 hourly books. At each historical starting point that fits the remaining session, it tests the first profitable whole sale at native and half liquidity. The purchase and sale each take an hour to arrive, and the sale needs a later quote. A stale sale incurs a fee. A retry needs two new profitable readings with nondecreasing output. Ending with DAI leaves the entire purchase debited. The second pass debits an early failed sale and requires fresh confirmation, even when the first sale would have been ineligible.

For each sale depth the screen also removes the gains from the most profitable continuous period of eligible quotes and tests the latest week separately. Wait is the earlier research policy, which can sign immediately. A candidate outside Wait with unknown or slow execution needs recent recovery and positive cash after removing those gains at both depths. The screen vetoes even an established bid when both depths have no recent recovery and nonpositive untrimmed cash. A new quiet watch can advance one hour only with two nonnegative price changes and the stronger recovery evidence even after a failed sale. All normal quote checks still apply. The guarantee covers DAI output on successful settlement only. No subsequent sale is guaranteed.

[Split](../../../scripts/bots/smart-unwind-ledger.patch) tests the 55% first portion used in the existing impact rule, on an otherwise eligible whole first sale following an observed purchase delay over five minutes. This voluntary use is confined to a private replay. The app requires excessive whole-sale impact to stage a sale. Existing forced splits and conservative inventory marks remain unchanged. No partial signs unless both current slices could cover the purchase and all fees on a sequentially depleted pool. The first slice must also clear its share of cost and its partial target computed from the original whole-sale target. A fresh quote, fee and settlement are required for the remainder. The calculation uses actual proceeds and carries the DAI already sold into the new reserve curve. A voluntary split ends buying for the session. Requiring positive cumulative net cash on the final leg can strand inventory if the price falls.

**Unwind** combines Screen and Split. It is the only candidate designated for promotion. Each complete replay maintains its own earlier purchase receipts. The two comparisons isolate each change in the full policy, including the effect on later decisions. The independent [sale audit](partials.json) also compares a partial submission with selling the remaining lot at the very same signing and receipt books. That matched price comparison stops at the order or lot. It cannot measure the subsequent purchases that a whole sale might allow.

## Reproduction

Use Bash in the project root with Node 26.15 and the pinned Yarn 4.18.1. The [evidence manifest](evidence.sha256) covers the study materials and the runner checks 460 inputs. Use a fresh directory for each run. The [snapshot helper](../../../scripts/bots/smart-unwind-snapshot.ts) makes a temporary project root and links the study directories and installed dependencies without enumerating market data. Only the two pinned development panels and the existing bounded intrahour data are used. Retain the existing development input files and installed dependencies.

A concurrent app edit changed how practice mode sets the starting value in `quant-practice.ts`. The original shared-tree regression run reported 18 failures out of 445 when its source fingerprint changed. I discarded the interrupted run and used the [archived source](quant-practice.ts.txt) from the private replay. Its SHA-256 matches Recheck's prior manifest. Both full reruns used that version. The helper copies it only into the temporary project root. The ledger rejects any other change to a pinned input. The app checkout keeps its newer file.

```bash
set -e
r=docs/reports/smart-unwind
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$r/protocol.sha256"
shasum -a 256 -c "$r/evidence.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-unwind-snapshot.ts")
cd "$lane"
out=$(mktemp -d)
for mode in screen split unwind
do
  node --import tsx "$t/smart-unwind-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-unwind-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-unwind-comparison.ts" "$out"
for tool in evidence attribution partials verdict
do
  node --import tsx "$t/smart-unwind-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{screen,split,unwind}/*
do
  cmp "$file" "$r/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-unwind-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{recheck,bid,regime,expiry,retry,wait,confirm,margin,latency,tempo,arrival}-*.spec.ts
cd -
```
