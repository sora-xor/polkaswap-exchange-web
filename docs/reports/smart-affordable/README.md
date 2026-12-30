# What Smart can afford to pay per XOR/DAI trade

SORA v2 · Development simulation · December 22, 2026 UTC

**Keep the current reference.** The new rule completed 36–40 more round trips and reduced idle sessions under both liquidity assumptions. All 24 additional dual wins in each model came from the **same July 22 quote hour**. None survived an extra charge. The model overestimated how much users could afford to pay. With an hour of execution delay on every order it increased worst drawdown from 4.56% to 6.66% and lost money relative to the reference.

The [protocol](protocol.md) froze a single rule before running. [Exact results](summary.json) and the [paired replay](replay.ndjson.gz) are local. No fee was changed in the shared-wallet replay. No live strategy, wallet or deployment changed. The holdout stayed untouched.

## How much room did the new trades have?

The development charge was **0.100020612589707326 XOR per included order**, including failures. Two successful orders cost 0.200041225179414652 XOR in network fees alone. A dual win requires more spendable XOR and a higher DAI spot value than at launch, after costs. The DAI figure is a valuation. Realizing it in DAI would require a further executable conversion.

| Additional early purchases, per liquidity model   | Mixed delays | Fixed one-hour delay |
| ------------------------------------------------- | -----------: | -------------------: |
| Repeated purchases from the same hour             |           24 |                    2 |
| Sales that failed before the lot closed           |            0 |                    4 |
| Closed and ahead in both units at expiry          |           24 |                    0 |
| Still ahead after a further charge                |            0 |                    0 |
| Aggregate spendable change in XOR on those lots   |    +1.121607 |            −0.406468 |
| Forecast maximum per order with a further charge  |     0.124673 |             0.124673 |
| Actual fee ceiling covering all these lots        |     0.115023 |             0.049212 |
| Actual ceiling covering all with a further charge | **0.076682** |         **0.039370** |

Ceilings are in XOR per included order on the recorded execution paths, rounded for display. The mixed-delay ceilings with one more charge ranged from 0.076682 to 0.087867. Each one-hour purchase incurred a buy, two failed sales and a successful sale. The rule forecast more fee capacity than any of these purchases could deliver with that margin. Cheaper execution could change sale timing. These numbers neither guarantee profits nor represent fees known to be available.

## Matched wallet outcomes

Each comparison has 1,800 approved 10 XOR allocations and 720 launch refusals. Hourly liquidity replenishes on each observation. Persistent impact carries simulated reserve changes until the historical reserves change. Both share the same starts. Totals across repeated simulations are not one user's compound return.

| Metric after fees                                   | Hourly, reference → candidate | Persistent, reference → candidate |
| --------------------------------------------------- | ----------------------------: | --------------------------------: |
| Filled orders                                       |                 1,239 → 1,311 |                     1,029 → 1,109 |
| Completed round trips                               |                     606 → 642 |                         505 → 545 |
| Idle approvals                                      |                 1,328 → 1,288 |                     1,434 → 1,390 |
| Entire groups idle                                  |                       80 → 56 |                           80 → 56 |
| Paid failures                                       |                        9 → 13 |                             5 → 9 |
| Unfinished sessions                                 |                       27 → 27 |                           19 → 19 |
| Worst individual drawdown                           |                 7.91% → 7.91% |                     7.91% → 7.91% |
| Pool and network fees in XOR                        |             134.805 → 142.955 |                 111.740 → 120.747 |
| Total spendable gain in XOR                         |             +64.970 → +65.949 |                 +67.103 → +68.182 |
| Total gain including marked inventory in XOR        |             +92.466 → +93.445 |                 +85.826 → +86.905 |
| Dual wins at expiry                                 |                     192 → 216 |                         166 → 190 |
| Dual wins surviving one more charge                 |                       61 → 61 |                           49 → 49 |
| Dual wins where holding XOR was flat or down in DAI |                       74 → 74 |                           74 → 74 |
| Median spendable gain per approval in XOR           |                         0 → 0 |                             0 → 0 |
| Median DAI return per approval                      |               −0.63% → −0.63% |                   −0.63% → −0.63% |

**What changed.** All 24 extra first orders in each model activated otherwise idle groups. They occurred 246 hours into the July 12 start, on July 22 at 07:00 UTC. All were ahead at both the last sale mark and expiry. Additional gains under flat or falling passive XOR were zero. The extra fee test held both marks for just 16 sessions before and after. In each model 1,179 of 1,800 approvals still lost DAI value.

**Later effects.** The next start, July 26, had no additional early order. Changed receipt histories led to 12 more cycles under hourly replenishment and 16 under persistent impact. Four ordinary buy attempts failed in each model. All were quoted August 3 at 16:01:30 UTC with one-hour delay. These orders were outside the new rule's scope. The later start lost 0.142468 and 0.042324 XOR relative to the reference. Omitting July 12 therefore erases all the extra dual wins and reverses the net cash gain. Removing adjacent starts also fails the prespecified robustness test.

**Reliability.** At both depths combined, the rule required a historical majority under its stress assumptions. In each primary book it projected enough room for the extra charge on 64 first purchases. Zero of those lots actually won in both currencies after that charge. Of these 64, 40 were ordinary or incumbent first purchases already present in the reference. Only the 24 new purchases depended on this forecast. The other orders remained eligible under the existing rule. This error rules out treating the estimate as a safe fee quote.

## Fee ceilings across all purchases

The following is the highest uniform charge per order covering at least half the stated population under fixed receipts. The half-coverage statistic includes impossible outcomes. It is a sensitivity measure, separate from the strict-majority rule used to decide extra entries.

| Population                            | Hourly, reference → candidate | Persistent, reference → candidate |
| ------------------------------------- | ----------------------------: | --------------------------------: |
| All submitted buys                    |                     637 → 677 |                         524 → 568 |
| Fee covering half of buy attempts     |           0.081498 → 0.082667 |               0.091672 → 0.093753 |
| Same, with another fee per lot        |           0.054332 → 0.055112 |               0.061114 → 0.062502 |
| Settled active sessions               |                     445 → 485 |                         347 → 391 |
| Fee covering half of settled sessions |           0.086993 → 0.086993 |               0.096887 → 0.096887 |
| Same, with another fee per session    |           0.057995 → 0.060944 |               0.068229 → 0.068541 |

The [lot calculation](../../../scripts/bots/smart-affordable-lots.ts) stops before the next purchase, freezes the proceeds through expiry, and leaves earlier charges in the wallet. Missed buys and open lots count against coverage. The [session calculation](../../../scripts/bots/smart-affordable-receipts.ts) reprices every included receipt on each resolved active wallet, including failures. It excludes pending or open wallets. Even with zero network fees, 214 of 485 hourly and 130 of 391 persistent candidate settlements could not beat both launch benchmarks at expiry. Requiring both the last sale mark and expiry leaves 387 and 277 impossible. Lower fees alone cannot make half the settlements profitable at both marks.

## What happens when fees change the time of sale?

For the eligible offers from the original idle groups the [separate replay](../../../scripts/bots/smart-affordable-idle.ts) recomputes which sale would be signed. It isolates one offered size at a time, imposes one-hour execution on each leg, half sale depth, a 50 basis point haircut, 5% maximum sale impact, a 2 XOR budget and a full sale with confirmation after a miss. It does not replay the whole group at a different fee. It uses the union of eligible sizes and timings within each date-hour, so this is an optimistic retrospective opportunity count.

| Network fee per submission   | Dual-winning hours out of 64 | Also cover a further charge |
| ---------------------------- | ---------------------------: | --------------------------: |
| Observed, about 0.100021 XOR |                            1 |                           0 |
| Half, about 0.050010 XOR     |                            9 |                           9 |
| Zero                         |                           18 |                          18 |

Only 56 of 80 idle groups offered an eligible bid. Across the 64 distinct hours, 46 had no viable fee under this exit rule, including all 40 August 9 start offers. At most 18 could win at any common fee. No offer with an extra charge could pay above 0.087125207732472926 XOR per order in this isolated test. The actual wallet policy can sign at other times and use partial exits. Its one-hour results above are the appropriate comparison for users.

One bid hour showed why a ceiling alone can mislead. At hour 69 of the June 28 start, the modeled lot could withstand the extra charge at 0.05 XOR but failed at 0.04 XOR. Lower fees made a different sale eligible earlier. The solver partitions integer fees whenever sale eligibility or remaining budget can change. It recomputes settlement, retries and credit within each interval and checks the original charge against the [prior isolated replay](../../../scripts/bots/smart-cycle-opportunity.ts). No grid search is used to find the ceiling. The counts at 5% steps in the summary are for display only.

## How the rule works

The [forecast](../../../scripts/bots/smart-affordable-model.ts) tests the previous 502 completed hourly reserve pairs. It excludes the quote hour and requires at least five whole hours remaining. Each origin checks whether the minimum for the same gross input would survive an hour. Historical sales use today's guaranteed DAI lot at the historical absolute reserve levels. That assumes a return to those levels, even when the historical buy level differed. It can overstate the opportunities actually available. It uses no realized trading delay, endpoint or subsequent wallet outcome.

Let C be the wallet's initial 10 XOR, W its spendable balance before the bid, q the gross XOR input, R the sum of XOR sale receipts after pool charges and price impact, B the remaining network allowance, and P the DAI price of one XOR. Work in integer base units. For a lot with n paid submissions, plus r optional stress charges, define

```
required_gain = max(1, max(C, floor(C × P_launch / P_expiry)) + 1 − W)
headroom      = R − q − required_gain
fee_ceiling   = floor(min(B, headroom) / (n + r))
```

The one-unit increment enforces strict gains and avoids equality at a rounded boundary. Negative headroom means no fee works on those receipts. The fee is per included order. Failed sales count in n. Partial-sale proceeds remain part of one lot. A failed purchase pays its network fee and earns no credit. An open position is charged its entire spendable shortfall. Neither can count as a dual win.

For each depth, take the greatest fee at which a strict majority of paths can win, the sum of all spendable changes stays positive and the most expensive path fits the budget. The pooled cash ceiling uses the sum of proceeds less gross filled buys, minus one base unit, divided by the total number of charged attempts. It includes failed buys and unclosed lots. Test on the entire set and after dropping every contiguous 24-hour block of origins. Use the lower result over both depths. The [driver](../../../scripts/bots/smart-affordable-study.ts) requires coverage including a reserve for one additional charge on each filled purchase. It preserves incumbent decisions, unchanged purchase amounts, rotation, reservation limits, partial sales, confirmation and retry behavior. Simulated receipts pay only charges actually incurred.

## Delay and concentration checks

Primary clocks mix delays of 12 seconds to one hour in six-hour blocks. The original design combines five or ten wallets, three seeds, two execution haircuts and two sale depths per liquidity model. Fixed profiles use half depth, a 50 basis point haircut and seed 17. Each fixed profile has 150 approved sessions per model. The overlapping calendars reuse dates and stay outside the primary totals.

| Candidate change relative to reference | Extra cycles | Idle change | Failure change | Dual win change | Net spendable XOR change |
| -------------------------------------- | -----------: | ----------: | -------------: | --------------: | -----------------------: |
| 12–90 seconds, hourly                  |           +4 |          −4 |              0 |              +2 |                +0.083439 |
| 12–90 seconds, persistent              |           +4 |          −4 |              0 |              +2 |                +0.077452 |
| 180–900 seconds, hourly                |           +4 |          −4 |              0 |              +2 |                +0.123691 |
| 180–900 seconds, persistent            |           +4 |          −4 |              0 |              +2 |                +0.077452 |
| One hour, hourly                       |           +2 |          −2 |             +4 |               0 |                −0.406468 |
| One hour, persistent                   |           +2 |          −2 |             +4 |               0 |                −0.406468 |
| Overlapping starts, hourly             |          +47 |         −21 |              0 |             +19 |                +3.133897 |
| Overlapping starts, persistent         |          +37 |         −13 |             +1 |             +11 |                +1.852064 |

For example, in the ten-wallet one-hour replay on the hourly book, the July 22 purchase filled. Sale orders quoted July 23 at 12:02 and 20:02 UTC both missed. The order quoted July 25 at 20:12 UTC filled. The lot paid four charges totaling 0.400082450358829304 XOR. Its spendable loss was 0.203233906290970412 XOR. With that additional activity, aggregate one-hour cash change fell from −1.603 to −2.009 XOR on hourly liquidity and from −0.239 to −0.645 XOR with persistent impact.

None of the 48 main schedules passed all requirements. Each book had higher spendable gains in 20 of 24 schedules and more fills in all 24. None reduced failures or maximum drawdown. The 14 disjoint starts include just ten approvals on development panels through December 16, 2026 at 06:00 UTC. Wallets, schedules and overlapping scenarios are dependent. Date deletions change attribution, leaving the recorded later decisions intact. Reusing the panels for successive ideas limits what can be inferred about future performance.

**Next test.** Measure whether a minimum sale quote survives until inclusion before crediting the entry with a fee allowance. Specifically compare actual settlement, a second missed sale and the resulting delay against the one-charge stress on fresh forward paper observations. The current result identifies a failure mechanism. It provides no basis to tune a new cutoff on July 22 or assume a cheaper fee is available.

## Verification and reproduction

The [manifest](protocol.sha256) binds the rule, archived input and study code. The [audit](../../../scripts/bots/smart-affordable-report.ts) reconstructs unsigned reference offers, recomputes decisions using only the historical prefix, verifies the first divergence, reconciles receipts and matches every wallet and clock. The first pass reused 20 schedules matching the previous expansion on every action and ran 44 differing calendars from the first grant. The second reran all 64 changed reference calendars from their first grants with different partitioning. All 64 schedule files matched byte for byte, including 19,366 decision records across both arms. The idle solver also matched exhaustive enumeration on 24,576 synthetic fee and path combinations.

Run from the repository root with Node 26 and the repository's pinned Yarn. Verify the archived analysis without running the simulation again.

```sh
set -eu
doc=docs/reports/smart-affordable
script=scripts/bots/smart-affordable
out="$(mktemp -d)"
shasum -a 256 -c "$doc/protocol.sha256"
shasum -a 256 -c "$doc/evidence.sha256"
node --import tsx "$script-report.ts" "$doc/replay.ndjson.gz" > "$out/summary.json"
cmp "$doc/summary.json" "$out/summary.json"
```

For complete simulation passes continue in the same shell. Partitions within one pass can run concurrently.

```sh
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(
  cd "$root"
  for i in 0 1 2 3 4 5 6 7
  do
    node --import tsx "$script-study.ts" "$out/first" "$i" 8 first
  done
  for i in 0 1 2 3 4 5 6
  do
    node --import tsx "$script-study.ts" "$out/second" "$i" 7 repeat
  done
)
for i in $(seq 0 63)
do
  cmp "$out/first/$i.json" "$out/second/$i.json"
done
node --import tsx "$script-report.ts" --pack "$out/second" > "$out/replay.ndjson.gz"
cmp "$doc/replay.ndjson.gz" "$out/replay.ndjson.gz"
```

Local verification passed 107 tests in 19 files, ESLint and source formatting. The focused TypeScript check reproduced the existing 370 diagnostics byte for byte with no additional errors. It is still a failing baseline.

```sh
d=tests/unit/scripts/bots
yarn test:unit "$d"/smart-affordable-*.spec.ts "$d"/smart-cycle-*.spec.ts \
  "$d"/smart-dual-margin-model.spec.ts "$d"/smart-dual-margin-metrics.spec.ts \
  "$d"/smart-expiry-model.spec.ts "$d"/smart-first-group-scores.spec.ts \
  "$d"/smart-cohort-book.spec.ts "$d"/smart-queue-audit.spec.ts \
  "$d"/smart-second-entry-activity.spec.ts "$d"/smart-wallet-earnings-metrics.spec.ts \
  "$d"/smart-execution-research.spec.ts
```
