# Can Smart recover profitably after a failed sale?

SORA v2 · XOR/DAI · December 19, 2026 · Development replay

**Keep Screen as the research reference.** Rebound changed no result on the 14 disjoint starts, including both one-hour delay tests. Across 177 overlapping daily starts, one earlier purchase produced one extra completed round at each delayed depth. Mean spendable XOR after fees rose by 0.000986 per start at full depth and 0.000715 at half depth. The half-depth mean stayed negative. No idle session became active. Worst drawdown stayed flat and average drawdown increased.

The extra trade recovered profitably after a failed sale at half depth. The actual retry rule never chose to wait. All gains came from the entry rule and disappeared when one July 25 start was removed. Rebound failed the promotion requirements. The holdout and its metadata remained untouched.

## How Rebound handles a failed sale

A missed sale leaves the account holding DAI and consumes a network fee. Each further attempt has to cover that fee as well as the purchase, earlier fees and its own fee. The [recovery model](../../../scripts/bots/smart-rebound-model.ts) tracks both the chance of another failure and the chance of a later profitable receipt. Unclosed inventory remains a debit in spendable XOR. A profitable quote alone earns nothing.

The [protocol](protocol.md) froze three variants against [Screen](../smart-unwind/README.md) before scoring. Only the combined policy was eligible for promotion.

- **ReboundEntry** keeps Screen’s admissions. Before the first paid order, an additional quiet or paused bid with a nondecreasing minimum can qualify. Estimated purchase success must exceed half. The model prices the guaranteed lot against 502 earlier hourly books using one-hour settlement, at full and half sale depth separately. At both depths, ordinary expected cash must be positive after fees, including missed purchases. Forcing the first eligible sale to fail must still yield profitable receipts on more than half of all paths across at least two different recovery days. Paths start one day apart and last up to seven days, so they can overlap.
- **ReboundRetry** considers skipping one profitable whole-lot quote after a paid sale failure. It compares submitting with waiting on the same historical reserve paths using only the delay estimate from settled receipts. A skip requires a greater than 50% chance of another failure, lower expected failed fees, at least equal recovery probability and a cash advantage even after dropping the most favorable path. It needs funding for two attempts and more than six hours remaining. Protected, partial and stressed sales remain unchanged.
- **Rebound** combines both decisions. The [rule](../../../scripts/bots/smart-rebound-rule.ts) preserves the original sizing, funding, impact and signing checks. The [paper simulator](../../../scripts/bots/smart-rebound-ledger.patch) makes each decision before looking up its execution. No wallet, production code or live defaults changed.

## Account results

Each approval starts with 10 XOR for 336 hours, a 2 XOR network fee allowance and 87.2% protected capital. The disjoint calendar has 10 approvals among 14 starts. The overlapping daily calendar includes those starts and has 117 approvals among 177. Refusals contribute zero to mean spendable and marked change per scheduled start. Marked change includes the conservative liquidation value of remaining inventory.

All three schedules below include pool fees, a 50 basis point haircut and 0.100020612589707326 XOR per paid order. Fills count both sides. Closed counts completed round trips. Idle counts approvals with no submission. Fee only counts approvals that paid for failed orders without a fill. The [account audit](attribution.json) separates purchase failures from sale failures.

ReboundRetry matched Screen and ReboundEntry matched Rebound in every row. The tables show one policy from each pair.

### 14 disjoint starts

| Execution       | Rule    | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen  |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| Immediate       | Rebound |    28 |     14 |    3 |        0 |           0 |            0 |    0 |     +0.216117 |  +0.216117 |          4.21% |
| 1 h, full depth | Screen  |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, full depth | Rebound |     8 |      4 |    6 |        0 |           0 |            1 |    0 |     +0.039878 |  +0.039878 |          3.45% |
| 1 h, half depth | Screen  |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |
| 1 h, half depth | Rebound |     8 |      4 |    6 |        0 |           0 |            4 |    0 |     +0.045502 |  +0.045502 |          6.66% |

### 177 overlapping daily starts

| Execution       | Rule    | Fills | Closed | Idle | Fee only | Failed buys | Failed sales | Open | Mean cash XOR | Marked XOR | Worst drawdown |
| --------------- | ------- | ----: | -----: | ---: | -------: | ----------: | -----------: | ---: | ------------: | ---------: | -------------: |
| Immediate       | Screen  |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Rebound |   322 |    161 |   41 |        0 |           0 |            0 |    0 |     +0.180493 |  +0.180493 |          4.75% |
| 1 h, full depth | Screen  |    77 |     38 |   76 |        2 |           2 |            5 |    1 |     +0.021369 |  +0.026312 |          5.77% |
| 1 h, full depth | Rebound |    79 |     39 |   76 |        1 |           1 |            5 |    1 |     +0.022355 |  +0.027298 |          5.77% |
| 1 h, half depth | Screen  |    72 |     33 |   76 |        2 |           2 |           48 |    6 |     −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Rebound |    74 |     34 |   76 |        1 |           1 |           49 |    6 |     −0.012527 |  +0.021431 |          6.66% |

## The one start that earned more XOR

The [order comparison](impact.json) found two earlier purchases at each delayed depth. Both replaced a bid in an already active session. No other daily start changed its spendable result.

- **July 24 UTC** — Rebound bid at 05:00 and Screen at 19:00. Both bids missed their signed minimum. Each policy spent 0.100021 XOR on the failed purchase.
- **July 25 UTC** — Screen bid at 04:00 and lost the same fee. Rebound bid at 03:00, paid 1.025 XOR at 04:00 and received 8.753658 DAI. At full depth the sale settled at 18:00 for **+0.074451 XOR** after all fees. At half depth the sale failed at 19:00. At 22:00 the model estimated a 22.64% chance of another missed sale, so it submitted. The sale settled at 23:00 for **+0.026518 XOR** after the purchase, failed sale and successful sale. The four hours from failure to recovery were the only extra post-failure exposure.

Relative to Screen, this July 25 session gained 0.174471 XOR at full depth and 0.126539 at half depth. Its drawdown grew from 1.01% to 2.54% and 2.69% respectively. Across all 177 starts, mean drawdown increased from 63.22 to 64.08 basis points at full depth and from 109.12 to 110.07 at half depth. Aggregate fees increased by 0.114054 and 0.214391 XOR. Full depth saved one failed purchase. Half depth exchanged one failed purchase for one failed sale.

Both earlier bids had 14 profitable forced recoveries out of 14 simulated horizons at both depths. Only one ordinary path per bid and depth had a natural sale failure. The model estimated purchase success at 72.72% and 81.81% from ten matches each. This is limited evidence about either decision.

## How often did a failed sale recover?

The [receipt audit](outcomes.json) follows each affected lot once, from its first paid sale failure to full sale or approval expiry. A second failure raises the hurdle on that same lot. Cash includes all costs from purchase onward. The table counts only lots with at least one failed sale. Hours sum time exposed after the first failure. Independent clocks and overlapping starts cannot be added together.

| Calendar | Sale depth | Policy  | Lots | Distinct first failure hours | Failed sales | Profitable | Sold at loss | Open | Hours | Net spendable XOR |
| -------- | ---------- | ------- | ---: | ---------------------------: | -----------: | ---------: | -----------: | ---: | ----: | ----------------: |
| Disjoint | Full       | Both    |    1 |                            1 |            1 |          1 |            0 |    0 |    29 |         +0.007026 |
| Disjoint | Half       | Both    |    2 |                            2 |            4 |          1 |            1 |    0 |   178 |         +0.111200 |
| Daily    | Full       | Both    |    5 |                            3 |            5 |          4 |            0 |    1 |   335 |         −1.157748 |
| Daily    | Half       | Screen  |   23 |                            4 |           48 |         15 |            4 |    4 | 3,063 |         −3.825074 |
| Daily    | Half       | Rebound |   24 |                            5 |           49 |         16 |            4 |    4 | 3,067 |         −3.798555 |

**A high recovery rate still left a cash shortfall.** At half depth Screen’s 15 profitable recoveries earned 2.954915 XOR. Four losing closes cost 0.754680 XOR. Four positions still open at expiry left 6.025309 XOR unavailable. These are spendable debits on open positions, whose remaining DAI contributes to marked results. Paid repeat failures alone cost 2.500515 XOR, already included in these totals.

None of Screen’s affected lots recovered within 24 hours at either depth. By 72 hours, three full-depth lots and zero half-depth lots had recovered, with one unresolved early expiry at each depth. By 168 hours, ten half-depth recoveries were observed, three had insufficient follow-up and the other ten had no profitable recovery by that horizon. The sale failures at half depth spanned ten distinct hours and the closes just six.

## Could the model forecast recovery after a miss?

The [forecast audit](forecast.json) starts one hour after each original Screen sale failure, including when the next quote cannot cover the new hurdle. It reconstructs the visible balance, fee basis and time left. Both estimates rank earlier reserve paths by the two latest hourly moves and the preceding day’s move in executable sale value. The matched version also requires that the historical sale would have missed its signed minimum. Only paths ending strictly before the review qualify. Both use a one-hour delay and the first profitable whole sale, which simplifies Screen’s actual exit logic. These forecasts were graded separately after scoring.

Each distinct failure receipt hour has equal weight. The Brier score measures squared probability error for a profitable full sale before expiry. Lower is better. A later failure on the same lot creates a new forecast and shares its final outcome. All 53 failures had support.

| Daily Screen failures | Failures | Hours represented | Ordinary Brier | Matched Brier | Matched recovery | Observed recovery | Matched hours left to close or expiry | Observed hours |
| --------------------- | -------: | ----------------: | -------------: | ------------: | ---------------: | ----------------: | ------------------------------------: | -------------: |
| Full, first           |        5 |                 3 |         0.3262 |        0.2506 |            42.1% |             66.7% |                                 133.3 |           91.3 |
| Half, first           |       23 |                 4 |         0.2163 |        0.2026 |            41.8% |             58.9% |                                 107.8 |          111.1 |
| Half, repeat          |       25 |                 6 |         0.1866 |        0.1979 |             3.2% |             22.6% |                                  56.5 |           39.1 |
| Half, all             |       48 |                10 |         0.1985 |        0.1998 |            18.7% |             37.1% |                                  77.0 |           67.9 |

Matching past failures improved first-failure forecasts but hurt repeat forecasts. At half depth across all failures, the matched model predicted another miss in 13.5% of cases versus 32.8% observed at equal hour weights. Its estimated mean lot cash was −1.199950 XOR versus −0.811161 observed. Even with more failures than predicted, profitable recoveries were more frequent than estimated. The few distinct failure hours and overlapping paths limit any inference.

## What if Smart had skipped one retry?

The [paired replay](forks.json) first reproduces Screen’s receipts, decisions and final account balances. It then independently skips one eligible whole-lot retry and resumes Screen. Each alternative uses the same prior history and execution schedule as its matching submission. The table groups the overlapping daily starts by decision hour. A lot can appear at several hours. These alternatives cannot be combined into a strategy return.

| Sale depth | Retry hour UTC | Decisions | Retry failed again | Profitable if submitted | Profitable if skipped | Change in failed sales | Mean change in net XOR if skipped |
| ---------- | -------------- | --------: | -----------------: | ----------------------: | --------------------: | ---------------------: | --------------------------------: |
| Full       | Jul 31 14:00   |         1 |                  0 |                       1 |                     1 |                      0 |                                 0 |
| Full       | Sep 14 13:00   |         3 |                  0 |                       3 |                     1 |                      0 |                         −0.554513 |
| Half       | Jun 5 05:00    |        10 |                 10 |                       9 |                     9 |                      0 |                                 0 |
| Half       | Jun 8 12:00    |         9 |                  0 |                       9 |                     9 |                      0 |                         +0.030429 |
| Half       | Jul 23 20:00   |        11 |                 11 |                       5 |                    10 |                    −13 |                         +0.347729 |
| Half       | Jul 31 15:00   |         6 |                  0 |                       6 |                     2 |                     +6 |                         −0.077037 |

**The model never recommended waiting on these 40 decisions.** Its highest estimate of another failure was 48.11%. At half depth, 21 of 36 retries failed again, yet 14 of those 21 lots still closed profitably. These 21 failures came from just two quote hours. On June 5 skipping changed no net proceeds. On July 23 skipping helped, but the next observed retry hour on July 31 went the other way. Giving equal weight to the four half-depth hours yields +0.075280 XOR per skipped retry. Removing July 23 turns that into −0.015536 XOR.

At full depth all four retries succeeded. Skipping the sole disjoint retry on September 14 turned a +0.007026 XOR close in one hour into an unclosed lot with −1.371291 spendable XOR after 132 hours. The three disjoint half-depth decisions involved only two lots. The July 23 skip on that calendar reduced a loss from 0.203234 to 0.179917 XOR. It still failed to recover profitably. For every fork the change in spendable XOR through expiry matched the change on the affected lot.

## Why idle sessions stayed idle

The [entry audit](entry.json) graded every recorded opening and used [Joint’s single-bid replays](../smart-joint/forks.json) to measure the opportunities left in Screen’s idle sessions. Each hypothetical bid is an alternative. A stale purchase loses its fee. A filled purchase follows Screen’s sale logic through the first lot. Retrospective results never enter the rule.

One of the 76 idle daily approvals had no proposal. The other 75 supplied 1,283 bids across 166 hours at each delayed depth. Of these, 222 failed first on market state, three on a falling quote, 102 on access and 956 on expected cash. No idle proposal reached the forced-failure check with all earlier conditions satisfied. The archived alternatives record failure counts and final sale times but omit individual failed sale timestamps.

| Sale depth | Missed buy | Profitable close | Sold at loss | Open | Distinct profitable close hours | Profitable after a sale miss | Distinct profitable recovery hours |
| ---------- | ---------: | ---------------: | -----------: | ---: | ------------------------------: | ---------------------------: | ---------------------------------: |
| Full       |        225 |              114 |          477 |  467 |                              10 |                           15 |                                  4 |
| Half       |        225 |               74 |          495 |  489 |                               6 |                           11 |                                  3 |

The six disjoint idle approvals supplied just 88 alternatives per depth. Only one bid would have won at either depth, on August 3 at 15:00 UTC, gaining 0.036548 and 0.006489 XOR respectively. The market was in the shock state. Its estimated cash was negative at both depths, and forced recovery succeeded on only 8 and 7 of 16 paths. It had no actual sale failure. Relaxing the state filter alone would have left it ineligible.

## Robustness and decision

**Retain Screen.** The [promotion verdict](verdict.json) failed against Wait, Recheck and Screen. The separate activity and risk checks also failed because the disjoint starts gained neither activity nor cash. Using the same development panels for many studies leaves substantial selection risk. The strongest next question is how to identify a lot likely to remain open through expiry, especially after a first missed sale. Repeated fees mattered less to spendable XOR here than the inventory left at expiry.

- The [frozen comparison](rebound/summary.json) had 3,064 paired v22 controls per variant. ReboundRetry matched Screen throughout. Rebound and ReboundEntry matched each other. Only three account results changed, all on July 25 under a one-hour delay at full depth, half depth or the 25 basis point haircut. The 91 depth settings, 20 intrahour schedules and latest complete grant starting December 2 at 07:00 UTC matched Screen.
- All [337 accelerations](rebound/transitions.json) and [ten changing clocks](rebound/clocks.json) matched Screen. [Alternating speeds](switch.json) within each panel and phase changed neither disjoint result. With immediate execution first, daily fills increased from 176 to 178 and mean cash from +0.064498 to +0.065097 XOR. Failures stayed at 17 and idle approvals at 60. With slow execution first, daily results matched Screen.
- The [chronological selector](validation.json) chose the earlier ruleNone policy six times and v22 five times. All 11 folds used 502 hours of history and an embargo of at least one day. Shared sign flips covered 58 policies, ten scenarios and four metrics. Across block lengths one through four, family-adjusted cash p-values for Rebound versus v22 were at least 0.50 at delayed full depth and 0.4375 at delayed half depth. Whole-panel flips gave 1 for both.
- Each [paired bootstrap](rebound/comparison.json) used 10,000 draws within panels at each block length, against both Screen and Wait. All 95% intervals for the three main disjoint cash differences against Screen collapsed to zero because every pair tied. This describes the observed starts only. The daily increase vanished upon omitting July 25.

## Verification

Two independent runs produced 42 byte-identical files from 596 pinned inputs. The [account audit](attribution.json) reconciled 441 traces per policy. The [causality checks](../../../tests/unit/scripts/bots/fixtures/smart-rebound-causality.ts) varied future books, pending receipts and undisclosed execution conditions. All 63 new tests, 866 earlier research tests and 79 app execution and receipt tests passed. ESLint and Prettier passed on the new code. The focused TypeScript check including the patched simulator reproduced the 370 existing Substrate diagnostics byte for byte.

The two development panels ended by December 16, 2026 at 06:00 UTC. The [previous evidence](../smart-joint/evidence.sha256) verified. The [evidence manifest](evidence.sha256) covers the current report, [frozen inputs](protocol.sha256), code, tests and results.

## Reproduction

Run from the repository root with Bash, Node 26 and the pinned Yarn release. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) restores the archived practice engine and original file inventory in a temporary directory. The shared checkout is left intact.

```bash
set -e
a=docs/reports/smart-rebound
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in reboundEntry reboundRetry rebound
do
  node --import tsx "$t/smart-rebound-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-rebound-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-rebound-comparison.ts" "$out"
for tool in attribution verdict impact forecast outcomes entry forks
do
  node --import tsx "$t/smart-rebound-$tool.ts" "$out" > "$out/$tool.json"
done
for file in "$out"/*.json "$out"/{reboundEntry,reboundRetry,rebound}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-rebound-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{joint,window,passage,survival,qualified,sizing,unwind,recheck,continuation,opportunity,speed}-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{tempo,latency,wait,bid,confirm,margin,arrival,retry,expiry,regime}-*.spec.ts
cd -
```
