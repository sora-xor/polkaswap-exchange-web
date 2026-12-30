# Smart entry sizing after exit approval

SORA v2 · XOR/DAI · December 19, 2026 · Development replay

**Keep Screen unchanged.** Resizing only approved orders produced zero additional completed rounds and zero additional profit from closed positions. At both delayed depths, it left 0.0246875 XOR more cash in one account because the account bought less DAI and never sold it. Omitting that quote hour erased the entire advantage. No live behavior changed. The holdout and its metadata remained untouched.

The primary evidence is 14 disjoint starts, including ten approvals. [Screen](../smart-unwind/README.md), the earlier [Sized](../smart-sizing/README.md) and all three new variants tied on the main measures. Each had six idle approvals under one-hour settlement.

| Execution       | Fills | Closed | Idle | Paid failures | Open | Mean cash XOR | Worst drawdown |
| --------------- | ----: | -----: | ---: | ------------: | ---: | ------------: | -------------: |
| Immediate       |    28 |     14 |    3 |             0 |    0 |     +0.216117 |          4.21% |
| 1 h, full depth |     8 |      4 |    6 |             1 |    0 |     +0.039878 |          3.45% |
| 1 h, half depth |     8 |      4 |    6 |             4 |    0 |     +0.045502 |          6.66% |

## Why the activity stayed flat

[Qualified](qualified/scorecard.json) uses the previous size model only after Screen approves the original bid. The [audit](audit.json) matched all 441 traced sessions per variant to Screen with identical incoming receipt histories. Each preserved the 2,550 passes, 1,053 unsigned watches, 601 vetoes and 209 first submissions, including the original submission times. Sizing can change a later position, but it cannot make the first purchase in an idle account eligible.

On the 177 overlapping daily starts, each delayed depth had 117 approvals. Of 41 submitted first purchases, two stayed outside sizing, 36 kept their original amount after checking the alternative, two lacked a qualifying smaller quote and one shrank. Both stale first buys had protected fee margins, so neither was eligible for a reduction. The proposed reductions covered only ten different quote hours.

- **June 30 at 23:00 UTC.** The combined rule reduced a confirmed bid from 1.025 to 1.0003125 XOR. The measured liquidity load was 59.50% of the impact allowance. Only 1.83% of the historical paths at the weaker depth recovered. Both lots paid for a failed sale. The smaller outstanding purchase reduced the account's drawdown from 5.27% to 5.17% at full depth and from 5.20% to 5.10% at half depth. Worst drawdown across all starts stayed unchanged. Including the remaining DAI, the improvement was just 0.001765 XOR at full depth and 0.002307 at half depth in that account.
- **July 23 at 02:00 UTC.** A 1.0375 XOR proposal could not confirm the original 1.1625 XOR watch after accounting for both fees. The earlier experiment had lowered the watch first. Preserving it recovered 0.032171 XOR of closed profit relative to Sized at full depth and gave up 0.045733 at half depth. Future sale depth was unavailable at signing.
- **Other opportunities.** Even allowing perfect sale timing and ignoring the costs of skipped failures, no smaller proposal made a profitable whole sale possible when the original could not. At full depth, 36 pairs could sell at either size, two could sell only at the original size, and one saw sale quotes reverse before inclusion at both sizes. At half depth the same two pairs fell below cost at both sizes. Six proposed reductions at each depth failed the original watch confirmation.

## Results after fees

The table uses 177 daily starts that include the 14 disjoint starts. Each simulated account begins with 10 XOR for 336 hours, with 2 XOR reserved for fees and 87.2% protected capital. Cash and marked XOR are mean changes per scheduled start, with 60 refusals included at zero. Cash includes all network fees and swap costs. The mark adds conservatively valued DAI. Fills count both sides. Closed counts completed rounds, including losses. Idle counts approvals with no submission. Fee only counts starts paying for failures without a fill. Open counts accounts ending with DAI.

| Execution       | Rule             | Fills | Closed | Idle | Fee only | Failed | Open |  Cash XOR | Marked XOR | Worst drawdown |
| --------------- | ---------------- | ----: | -----: | ---: | -------: | -----: | ---: | --------: | ---------: | -------------: |
| Immediate       | Screen           |   322 |    161 |   41 |        0 |      0 |    0 | +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Sized            |   330 |    165 |   37 |        0 |      0 |    0 | +0.179309 |  +0.179309 |          4.75% |
| Immediate       | Depth only       |   322 |    161 |   41 |        0 |      0 |    0 | +0.180493 |  +0.180493 |          4.75% |
| Immediate       | Reliability only |   322 |    161 |   41 |        0 |      0 |    0 | +0.180400 |  +0.180400 |          4.75% |
| Immediate       | Qualified        |   322 |    161 |   41 |        0 |      0 |    0 | +0.180493 |  +0.180493 |          4.75% |
| 1 h             | Screen           |    77 |     38 |   76 |        2 |      7 |    1 | +0.021369 |  +0.026312 |          5.77% |
| 1 h             | Sized            |    78 |     38 |   73 |        4 |     10 |    2 | +0.013410 |  +0.023062 |          5.29% |
| 1 h             | Depth only       |    77 |     38 |   76 |        2 |      7 |    1 | +0.021452 |  +0.026318 |          5.77% |
| 1 h             | Reliability only |    77 |     38 |   76 |        2 |      7 |    1 | +0.021406 |  +0.026221 |          5.77% |
| 1 h             | Qualified        |    77 |     38 |   76 |        2 |      7 |    1 | +0.021508 |  +0.026322 |          5.77% |
| 1 h, half depth | Screen           |    72 |     33 |   76 |        2 |     50 |    6 | −0.013242 |  +0.020716 |          6.66% |
| 1 h, half depth | Sized            |    73 |     33 |   73 |        4 |     52 |    7 | −0.020762 |  +0.017845 |          6.66% |
| 1 h, half depth | Depth only       |    72 |     33 |   76 |        2 |     50 |    6 | −0.013159 |  +0.020724 |          6.66% |
| 1 h, half depth | Reliability only |    72 |     33 |   76 |        2 |     50 |    6 | −0.013189 |  +0.020644 |          6.66% |
| 1 h, half depth | Qualified        |    72 |     33 |   76 |        2 |     50 |    6 | −0.013103 |  +0.020729 |          6.66% |

Compared with Screen, Qualified had the same counts of failed purchases, failed sales, losing rounds and open positions under both delays. The total time holding DAI after a paid sale failure stayed at 335 hours at full depth and 3,063 hours at half depth. Across the daily accounts, [closed positions](attribution.json) contributed +5.207380 and +6.441342 XOR respectively. Open positions consumed 1.200354 and 8.560507 XOR and failed purchases cost another 0.200041 in each case. These sums describe separate overlapping accounts.

Compared with Sized, removing the exceptions avoided two stale purchases and one position left open. Each delayed depth had three additional idle approvals and one fewer fill. The number of completed rounds stayed unchanged. Paid failures fell by three at full depth and two at half depth. Full-depth worst drawdown rose by 0.48 percentage points. Using only reliability reduced closed profit relative to Screen at both depths. Using only liquidity reduced a single open debit by 0.014765625 XOR.

The [Smart v22 control](qualified/comparison.json) was more active. At full and half depth under delay it made 82 and 79 fills, with 130 and 131 paid failures and mean cash changes of −0.153507 and −0.182676 XOR. With immediate execution it earned +0.254726 XOR on average across 456 fills. Most of Qualified's delayed advantage against that control was already present in Screen.

## What changes when execution improves

In [the 25 bp settlement stress](headroom.json), the signed minimum still allowed a 50 bp haircut. Both purchases settled with slightly more DAI. For the June 30 order, Screen sold the following day for a net +0.003804 XOR. Qualified first attempted to sell on July 3, paid for a slippage failure and ended with −1.200354 spendable XOR and a marked change of −0.345951 XOR. Over the 177 starts, mean cash fell from +0.029930 to +0.023126 and failures rose from six to seven. A smaller purchase has to cover the same two fixed fees.

Under the ordinary one-hour, 50 bp stress, the same June purchase remained unsold at all [91 sale depths](depth.json) for both sizes. Only at 18% depth did the smaller lot avoid a failed sale fee. Its drawdown was lower at every tested depth for this one purchase. These are repeated stresses of one episode, so they give no estimate of the frequency of benefit.

Alternating settlement speed between successive grants in each calendar produced different signs depending on which speed came first. The [switch replay](switch.json) keeps each rule's own finalized history.

| First grant | Rule      | Fills | Idle | Failures | Open | Mean cash XOR | Worst drawdown |
| ----------- | --------- | ----: | ---: | -------: | ---: | ------------: | -------------: |
| Fast        | Screen    |   176 |   60 |       17 |    0 |     +0.064498 |          4.21% |
| Fast        | Qualified |   176 |   60 |       17 |    0 |     +0.064460 |          4.21% |
| Slow        | Screen    |   111 |   70 |       10 |    1 |     +0.041193 |          5.77% |
| Slow        | Qualified |   111 |   70 |       10 |    1 |     +0.041333 |          5.77% |

Switching speed within grants also reduced Qualified's mean cash from Screen's +0.062967 to +0.062929. Both made 148 fills with five failures and 8.49% worst drawdown. Of the 3,064 scored scenarios and starts, only seven rows differed between the combined rule and Screen. All seven belonged to the June 22 start. Their [standard disjoint depth sweep and 20 intrahour schedules](qualified/summary.json) matched. The most recent complete start, December 2 at 07:00 UTC, returned +0.763862 XOR immediately, +0.466554 after an hour and +0.442161 after an hour at half depth.

## Decision and uncertainty

The [full verdict](verdict.json) failed against Wait, Recheck and Screen. The separate risk diagnostic met each non-deterioration condition but failed its required disjoint cash gain. No component was selected after scoring. The results point to a limit on what changing principal can accomplish. A rule that preserves the first bid cannot activate a skipped session. Under half-depth delay, 48 of the 50 paid failures were sales. The clearest remaining problem is whether a profitable sale quote will survive the next hour and still cover another fee.

The [chronological evaluation](validation.json) used 11 folds, 502 hours of earlier history and at least a day of separation. It selected the earlier ruleNone policy six times and v22 five times. Joint sign flips covered 43 policies, ten scenarios and four measures. The family-adjusted cash p-values against v22 for the single-start blocks were 0.706 at full depth and 0.570 at half depth. The [paired bootstrap](qualified/comparison.json) used 10,000 within-panel draws for each block length from one through four. All disjoint cash differences against Screen were zero. Against Wait the delayed intervals included zero at every block length. Repeated use of the development panels and the small number of distinct quote hours limit what can be inferred.

## Verification

The two complete runs produced identical bytes for all 39 outputs per run. The additional [25 bp receipts](headroom.json) were independently reconstructed from both scored calendars and matched the grants. Each variant reproduced the 3,064 v22 control rows. The accounting tests rebuilt cash, inventory, pool and network fees, and time exposed after paid failures. Tests with truncated histories and altered hidden receipts preserved the decision prefixes.

All 42 new tests, 549 earlier Smart research tests and 79 app execution and receipt tests passed locally. ESLint and Prettier passed for the new code. The focused TypeScript check including the patched replay returned the same 370 existing Substrate diagnostics as the baseline, byte for byte. The [evidence manifest](evidence.sha256) includes the experiment, results, tests and this report.

## How the experiment works

The [protocol](protocol.md) and [18 additional input hashes](protocol.sha256) were fixed before the runs. The ledger verifies 497 inputs including the earlier studies, strategy code and two development panels ending by December 16, 2026 at 06:00 UTC. No holdout data or metadata were accessed. The [private replay](../../../scripts/bots/smart-qualified-ledger.ts) uses the archived practice engine and original file inventory. All changes are confined to research scripts, tests and documentation.

The [admission rule](../../../scripts/bots/smart-qualified-rule.ts) runs [Screen](../smart-unwind/README.md) at the full proposed size first. A pass, watch or veto returns immediately. The one-hour watch continues to refer to the original quote, including the fee. A smaller order cannot create a new entry hour. Each variant keeps its own delayed receipts. A later order can change if an earlier amount changes the resulting position or receipt history.

For a qualifying first bid, the [existing sizing model](../../../scripts/bots/smart-sizing-model.ts) tests a single smaller amount. It uses the latest 502 completed hourly books, with one hour of assumed delay until finalized receipts provide better evidence. Depth only uses unused liquidity at half the lower stressed DAI reserve on receipt or one hour later. Reliability only uses the smaller fraction of prior windows reaching a profitable sale at full or half depth. Qualified multiplies those fractions to decide how much discretionary principal to keep. This is a heuristic. The windows overlap and depend on the prevailing price regime.

The original grid, principal cap, impact limits, protections for fast fills and fee margin, and whole-sale policy remain in force. Five times the two network fees sets a floor of 1.000206125897073260 XOR. Buying less increases the fraction of principal consumed by those fixed fees. The replacement must satisfy the original timing checks and pass Screen again. At both depths, with and without a first failed sale, it must preserve historical recovery counts, failed attempts, recent support and cash after removing the best recovery spell. At least one measure must improve. Otherwise the original order stands.

The [approval audit](audit.json) matches watches, vetoes, original signed terms and submission hours against Screen. It rebuilds the sizing inputs from the books available at each decision. Two additional diagnostics were kept outside the promotion decision.

- For the combined rule's approved orders with a smaller proposal, the audit compares the two amounts at the same signing and receipt books. This includes unselected proposals, even those that would have failed confirmation. A possible sale assumes perfect timing and skips failed attempts for free. This gives an optimistic bound for that specific pair of amounts.
- The [delayed depth sweep](depth.json) replays each actual reduction under one-hour settlement at every integer sale depth from 10% through 100%. The original and reduced orders must remain fixed throughout. Both scored outcomes at 50% and 100% must match exactly. These stresses repeat the same market history.

## Reproduction

Use Bash, Node 26 and the pinned Yarn release from the project root. The [snapshot helper](../../../scripts/bots/smart-sizing-snapshot.ts) creates a private working directory. The commands below compare regenerated results with the archive.

```bash
set -e
a=docs/reports/smart-qualified
t=scripts/bots
d=tests/unit/scripts/bots
y=.yarn/releases/yarn-4.18.1.cjs
shasum -a 256 -c "$a/evidence.sha256"
shasum -a 256 -c "$a/protocol.sha256"
node "$y" vitest run --project unit tests/unit/features/bot-trading/{latency-chain,latency-orders,latency-activity,live-receipt}.spec.ts
lane=$(node --import tsx "$t/smart-sizing-snapshot.ts")
out=$(mktemp -d)
cd "$lane"
for mode in qualifiedDepth qualifiedReliability qualified
do
  node --import tsx "$t/smart-qualified-ledger.ts" "$out/$mode" "$mode"
done
node --import tsx "$t/smart-qualified-switch.ts" > "$out/switch.json"
node --import tsx "$t/smart-qualified-comparison.ts" "$out"
for tool in attribution verdict audit depth
do
  node --import tsx "$t/smart-qualified-$tool.ts" "$out" > "$out/$tool.json"
done
node --import tsx "$d/fixtures/smart-qualified-headroom.ts" > "$out/headroom.json"
for file in "$out"/*.json "$out"/{qualifiedDepth,qualifiedReliability,qualified}/*
do
  cmp "$file" "$a/${file#"$out"/}"
done
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-qualified-*.spec.ts
node "$y" vitest run --project unit-scripts --testTimeout=240000 "$d"/smart-{sizing,unwind,recheck,bid,regime,expiry,retry,wait,confirm,margin,latency,tempo,arrival}-*.spec.ts
cd -
```
