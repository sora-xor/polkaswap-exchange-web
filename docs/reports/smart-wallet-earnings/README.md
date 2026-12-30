# Did Smart leave users better off?

SORA v2 · XOR/DAI · Development simulation · December 21, 2026 UTC

**The median approved wallet gained zero spendable XOR and lost about 0.63% of its starting value in DAI.** This was true for all three rules under both liquidity assumptions. The one-entry reference earned more total XOR than the previous experiment that increased trading. The new expiry sale helped some wallets finish in XOR, but reduced total marked wealth. Keep both changes experimental.

## What a wallet earned

Each row covers the same 1,800 approved wallet sessions, including idle sessions. There were another 720 refusals. A session starts with **10 XOR total, including the 2 XOR fee allowance**. This corrects ambiguous wording in the [previous report](../smart-slot-value/README.md). Each starts fresh and runs for 336 hours. The simulations do not compound. The counts represent repeated allocations over ten approved market starts. No actual users participated.

| Liquidity  | Rule          | Active | Earned XOR | Lost spendable XOR | Up in both XOR and DAI | Up in DAI overall | Median active gain in XOR |
| ---------- | ------------- | -----: | ---------: | -----------------: | ---------------------: | ----------------: | ------------------------: |
| Hourly     | One entry     |    472 |        441 |                 31 |                    192 |               621 |                 +0.090575 |
| Hourly     | Earlier entry |    478 |        447 |                 31 |                    163 |               610 |                 +0.080436 |
| Hourly     | Expiry sale   |    472 |        448 |                 24 |                    198 |               620 |                 +0.091502 |
| Persistent | One entry     |    366 |        347 |                 19 |                    166 |               621 |                 +0.115533 |
| Persistent | Earlier entry |    386 |        367 |                 19 |                    150 |               609 |                 +0.071865 |
| Persistent | Expiry sale   |    366 |        354 |                 12 |                    172 |               620 |                 +0.119175 |

“Earned XOR” means more than 10 spendable XOR after all paid fees. Active means at least one submission, including failed or pending orders. A wallet with unsold DAI may have less spendable XOR while still holding valuable inventory. The engine estimates its value with a size-matched sale quote after pool costs, slippage and the sale fee, subject to execution limits. A mark does not guarantee a fill.

For the DAI comparison the [report](../../../scripts/bots/smart-wallet-earnings-report.ts) converts the starting 10 XOR and ending marked XOR into DAI at their respective historical reserve ratios. It compares exact fractions before truncating median returns to basis points. These values describe purchasing power in DAI. They exclude a further conversion trade and make no claim about fiat returns. Holding XOR passively gained in DAI in 540 of 1,800 sessions, with a median return of −0.64%. The expiry policy raised that count to 620. Only 198 hourly or 172 persistent sessions gained both spendable XOR and DAI value.

For the December 2 start under hourly replenishment, 140 of the 180 approved sessions earned XOR after fees. Only six of those finished above their starting DAI value. The median DAI return across those 180 sessions was −6.14%, compared with −6.89% for holding XOR. On June 28 the reverse happened. Twenty sessions remained short of their initial spendable XOR with DAI still held, yet all 180 gained value in DAI.

## Trading and costs

The following changes and costs in XOR are **sums across simulated allocations**. Net and marked gains already reflect paid costs. Fees are shown for attribution and must not be subtracted again. Each successful buy or sale is one fill. A completed round trip requires selling the entire position.

| Liquidity  | Rule          | Net spendable XOR | Marked gain in XOR | Paid fees in XOR | Fills | Round trips |  Idle | Paid failures | Unsold | Pending | Worst drawdown |
| ---------- | ------------- | ----------------: | -----------------: | ---------------: | ----: | ----------: | ----: | ------------: | -----: | ------: | -------------: |
| Hourly     | One entry     |        +64.970013 |         +92.465932 |       134.804906 | 1,239 |         606 | 1,328 |             9 |     27 |       8 |          7.91% |
| Hourly     | Earlier entry |        +57.142289 |         +84.638208 |       136.049959 | 1,251 |         612 | 1,322 |             9 |     27 |       8 |          7.91% |
| Hourly     | Expiry sale   |        +72.422476 |         +92.404339 |       135.554437 | 1,246 |         613 | 1,328 |             9 |     20 |       8 |          7.91% |
| Persistent | One entry     |        +67.102659 |         +85.825519 |       111.740364 | 1,029 |         505 | 1,434 |             5 |     19 |       0 |          7.91% |
| Persistent | Earlier entry |        +58.962193 |         +77.685054 |       116.861391 | 1,077 |         529 | 1,414 |             5 |     19 |       0 |          7.91% |
| Persistent | Expiry sale   |        +74.555122 |         +85.763927 |       112.489895 | 1,036 |         512 | 1,434 |             5 |     12 |       0 |          7.91% |

**Earlier entry** is the [shared slot model](../smart-slot-value/README.md). It increased activity at a cost of 7.827724 XOR under hourly replenishment and 8.140465 XOR under persistent impact. None of the previously negative sessions improved. After removing June 14 and December 2, the strongest two starts, it earned −6.130555 and +1.955287 XOR respectively. The reference earned +1.697169 and +10.095752 XOR on those same remaining starts.

**Expiry sale** adds one opportunity to the [one-entry reference](../smart-second-entry/README.md). In the final six hours, allow a lower internal target for an otherwise eligible whole sale if its signed minimum after fees would leave the session strictly ahead. Require an hour to settle before the last observation. Preserve the slippage limit, queue, impact ceiling, purchase rules and ordinary retries. A signature consumes the allowance and ends new purchases. The [protocol](protocol.md) was fixed before scoring.

- In each liquidity model the rule recovered 7.452463 spendable XOR across seven wallets. All seven finished with a gain for the session. The other 1,793 approved wallets had unchanged spendable XOR. All seven final lots lost money after fees, a combined 1.856451 XOR. Earlier trades covered those losses.
- All seven had positive marked gains already. Each finished with a lower marked balance than under the reference. Total marked gain declined by 0.061593 XOR and paid fees rose by 0.749531 XOR. These are different measurements of the same sessions. **Every change came from May 31.** Removing that date left precisely zero incremental gain. No primary schedule passed the [joint criteria](../smart-queue/protocol.md).
- Under hourly replenishment, 20 of the 24 remaining cash deficits involved unsold DAI. Eight also had pending sales. The other four lost one network fee each on a failed buy. Under persistent impact all 12 deficits involved unsold DAI. Worst end-of-session spendable changes were −1.279864 and −1.124942 XOR, versus marked changes of −0.196209 and −0.196234 XOR at their respective worst.
- The hourly expiry rule paid 125.525869 XOR in network fees and 10.028569 in pool fees. The persistent version paid 104.121458 and 8.368437 XOR respectively. One extra network charge of 0.100020612589707326 XOR would erase 216 of 448 hourly cash wins and 157 of 354 persistent wins if everything else stayed fixed. This is a sensitivity calculation. It does not simulate new orders or different fees.

## What this test can establish

The 48 main schedules span five and ten competing wallets, full and half sale depth, two settlement haircuts and three clock seeds. Common six-hour blocks mix 70% normal, 20% slow and 10% stressed delays from 12 seconds to one hour. Hourly replenishment resets simulated impact each close. Persistent impact carries it through unchanged reserve observations. Both use the same two development panels ending December 16, 2026 at 06:00 UTC. The holdout data remained untouched.

There were just 14 disjoint starts with ten approved. Wallets and clock seeds repeat those same prices. Earlier experiments informed this test and used the same history. No threshold search or retraining after removing dates was performed. The [summary](summary.json) separates the 12 single-delay-profile checks and four overlapping checks. The one-hour profiles gained nothing. The normal and slow profiles each released cash at a small marked loss. On overlapping starts aggregate marked changes were −0.016398 XOR hourly and +0.010705 XOR persistent. These checks are dependent on the same development history.

The clearest cost to investigate next is the network fee. It accounts for over 92% of the fees paid under both liquidity assumptions. A lower-cost execution test would need to rerun the decisions and receipts at fees users can actually obtain. Track the share of approved sessions with positive after-fee returns in both units alongside the median and the worst outcome. More orders and a higher average cash balance alone were poor indicators of success here. These results do not establish reliable live profitability.

## Verification

The eight-part and seven-part runs produced identical ledgers on all 64 schedules. The [report](../../../scripts/bots/smart-wallet-earnings-report.ts) audits shared reservations, reconciles each observed close to its wallet ledger and compares both earlier policies. Independent receipt repricing checked 4,936 reference and 4,960 trial receipts. All 26 extra signatures across main and diagnostic schedules filled. The second run reproduced the archived summary. All 13 new tests and 199 related regression tests passed locally. The targeted TypeScript comparison reproduced the same 370 existing diagnostics as its baseline. No app, live strategy or deployment changes were made.

From the repository root with Node 26 and the pinned Yarn release, verify the archived study and run its tests.

```sh
s=scripts/bots/smart-wallet-earnings
r=docs/reports/smart-wallet-earnings
out="$(mktemp -d)"
shasum -a 256 -c "$r/evidence.sha256"
node --import tsx "$s-study.ts" --manifest | cmp - "$r/protocol.sha256"
node --import tsx "$s-report.ts" "$r/replay.ndjson.gz" > "$out/summary.json"
cmp "$r/summary.json" "$out/summary.json"
yarn test:unit tests/unit/scripts/bots/smart-wallet-earnings-*.spec.ts
```

To regenerate the complete development ledger, run the [study](../../../scripts/bots/smart-wallet-earnings-study.ts) in a fresh private calibration snapshot. Use the same shell variables as above.

```sh
root="$(node --import tsx scripts/bots/smart-calibrate-snapshot.ts)"
(cd "$root" && node --import tsx "$s-study.ts" "$out/run")
node --import tsx "$s-report.ts" "$out/run" > "$out/repeated.json"
cmp "$r/summary.json" "$out/repeated.json"
```
