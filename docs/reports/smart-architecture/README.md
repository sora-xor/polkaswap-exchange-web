# What a Smart trade really costs on SORA v2, and what could change it

SORA v2 · XOR/DAI · December 22, 2026 · Source and literature review with exact calculators. No market data was read and no strategy was scored.

## Findings

1. **The charge is a flat price per submitted swap.** It is 0.0007 XOR times an on-chain multiplier of about 142.857, plus 0.0000001 XOR per encoded byte. Amount, weight and outcome do not change it. For the recorded swap that is 0.099999812589707326 + 208 × 0.0000001 = **0.100020612589707326 XOR**.
2. **A swap that misses its limit pays in full, with one exception.** If the signer holds less than one fee in spendable XOR and the swap buys XOR, the runtime checks the limit first. When the limit fails, the transaction is invalid. It cannot enter a block and costs nothing. Smart's sales qualify if a separate account holds the DAI. No runtime change is needed. The behavior is read from source and unit tests and still needs an end-to-end run on a local chain.
3. **The one-hour delay in the replays cannot happen to an order the shipped app signs.** The app refuses to broadcast after 30 seconds and signs for at most 64 blocks. The longest path from quote to inclusion is about 414 seconds. After that the order expires without a charge. Every fixed one-hour run, and 20% of the draws in the mixed profile, lie beyond this limit.
4. **Nothing available today lowers the 0.200041 XOR paid by a successful round trip.** Batching two swaps is blocked, liquidity provision costs 1.300081 XOR in and out, and pooling adds charges at one trip per session. Only a resting limit order (needs a working XOR/DAI book) or a governance change reduces it.
5. **For a 10 XOR wallet the fixed charge calls for rare trades, and pool impact rules out simply making them larger.** Without a price forecast, a half-XOR portfolio should rebalance only after XOR has moved by a multiple of its price, not by a few percent. The formula gives 3.9-fold, but at this width it shows only the order of magnitude.
6. **A larger lot barely lowers the required move in this pool.** With its own price impact, a 1.18 XOR lot needs a 20.98% fall in DAI per XOR and a 3 XOR lot needs 20.12%, at a 65 XOR pool and half sale depth. Without impact the figures are 16.36% and 8.30%. For 3 XOR the second figure is unusable, because impact is more than half of the need.

## How the charge arises

Source: [`sora-xor/sora2-network` tag 4.8.18](https://github.com/sora-xor/sora2-network/tree/4.8.18), spec 143. Ten key files in the local checkout match that public tag by SHA-256. The fee pallet, order book and swap code are identical in the local 4.8.13, 4.8.16, 4.8.18 and 4.8.19 trees. The fee selection logic is the same from 4.8.9 on. [Exact lines](sources.md#runtime-source)

| Step        | Rule                                                                  | Evidence                                 |
| ----------- | --------------------------------------------------------------------- | ---------------------------------------- |
| Flat part   | Every direct `liquidityProxy` swap call uses `SMALL_FEE` = 0.0007 XOR | `xor_fee_impls.rs` 340–398               |
| Multiplier  | Applied to flat and weight parts. Only root can set or scale it       | `xor-fee/src/lib.rs` 701–709, 1347, 1499 |
| Length part | 0.0000001 XOR per byte, not multiplied                                | `weights.rs` 92                          |
| Actual fee  | Returns the flat part whatever the dispatch result                    | `xor_fee_impls.rs` 597–621               |
| Tip         | Gives a normal transaction no priority                                | `extension.rs` 164–182                   |

The flat and length split was checked against a second recorded charge. On September 21, 2026 the fee method returned 0.100021312589707326 XOR for a 215-byte envelope, with 0.0000215 for length. The two observations share the same flat part to the last digit. [Recorded fee details](../../bots-goal-runtime-compatibility.md)

The charge therefore does not depend on lot size, route or pool state. It depends on the call only through its fee class. Calls outside the flat list pay by weight, about 1 XOR per 10⁹ units of reference time at this multiplier.

## When a failed order costs nothing

**Included** means a block author ran the transaction and the fee was taken before the swap. **Failed** means the swap then returned `SlippageNotTolerated` inside the block. The state change is undone but the fee stays. **Invalid** or **expired** means the transaction never entered a block. It has no fee and does not use the nonce.

| Case                                                      | Included?                         |                            Charge |
| --------------------------------------------------------- | --------------------------------- | --------------------------------: |
| Limit met                                                 | yes                               |                          0.100021 |
| Limit missed, signer holds one fee or more in XOR         | yes, fails                        |                          0.100021 |
| Sale to XOR, limit missed, signer holds less than one fee | no, `InvalidTransaction::Payment` |                                 0 |
| Sale to XOR, limit met, signer holds less than one fee    | yes                               | 0.100021, taken from the proceeds |
| Purchase with XOR, limit missed                           | yes, fails                        |                          0.100021 |
| Era passed                                                | no                                |                                 0 |

The exception comes from `should_be_postponed` (`xor_fee_impls.rs` 459–532), which exists so accounts without XOR can trade into it. It quotes the swap against the block's current state. If the output meets the limit and covers the fee, payment moves to after the swap. If not, the fee is withdrawn at once, which fails for an account without XOR. Both pool validation and block building run this check. A state change between them makes the author drop the transaction. The runtime tests `fee_payment_postponed_swap`, `fee_payment_postponed_swap_transfer` and `fee_payment_should_not_postpone` cover the branches. For the sibling call `xorless_transfer`, `fee_payment_postpone_failed_xorless_transfer` asserts the exact error for a missed limit. No test asserts it for `swap`. `swap_transfer` never qualifies, so the sale must pay out to its own signer.

### Separate sale account

1. The main wallet buys with `swap_transfer`. It pays the usual 0.100021 and delivers the DAI to a trading account that holds no XOR.
2. The trading account signs each sale. Missed limits cost nothing and can be requoted at the next block.
3. A successful sale pays 0.100021 out of its proceeds. The account now holds XOR. It can reuse this protection only after it spends its XOR down below one fee, for example by an all-in purchase.
4. One final transfer returns the XOR to the main wallet for about 0.1000 XOR.

| Trips per session | Shipped, no failures | Separate account with final transfer | Shipped, one failed sale per trip |
| ----------------: | -------------------: | -----------------------------------: | --------------------------------: |
|                 1 |             0.200041 |                             0.300061 |                          0.300061 |
|       2, per trip |             0.200041 |                             0.250051 |                          0.300061 |
|       4, per trip |             0.200041 |                             0.225046 |                          0.300061 |

**The saving is conditional.** With one trip and a sweep it breaks even at one failed sale and wins from the second. It costs 0.1 XOR more when nothing fails. Leaving the proceeds in the trading account for the next session, or making it the user's permanent Smart account, removes the sweep. The one-hour July lot in [Smart affordable](../smart-affordable/README.md) paid four charges, 0.400082 XOR. Two free misses would have made it 0.200041.

The larger effect is on what a sale must cover. A free miss needs no reserve, so the required price move stays at the no-failure value: 20.98% instead of 26.42% with impact for a 1.18 XOR lot, or 16.36% instead of 22.01% without it. The limit can also sit close to the live quote, because a tight limit no longer risks a charge.

**Limits.** Partial sales leave more than one fee in the account, which ends the protection for the rest of the lot. Purchases are never covered. Anyone can end the protection by sending the account 0.1 XOR, at their own cost. Governance could change the rule. The app should send at most one order per fresh quote and treat the rejection as "not charged" only after confirming the nonce is unused.

**Custody.** The key stays in the browser. The Polkadot keyring in this repository can derive a hard child key from an unlocked internal wallet, so the account can be recovered from the same seed. It holds one lot, which is a smaller exposure than unlocking the main wallet for the session. Browser-extension wallets would need the user to create a second account.

## Where the delay comes from

| Stage                             | Shipped limit                                                                                                 | Who controls it |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------- |
| Signal                            | One decision per completed hourly close, within that hour                                                     | app             |
| Prepare, sign, requote, broadcast | Refused after 30 s from preparation. Requotes after signing                                                   | app             |
| Waiting for a block               | 6 s blocks, normally one or two                                                                               | chain, inherent |
| Longest validity                  | `era: 64`, 384 s from the finalized block used for signing                                                    | app             |
| Finality                          | `live.ts:1152` ends the session 90 s after sending if the receipt is not final, even if the order fills later | app             |

Longest quote-to-inclusion time: 30 + 384 = **414 s**. The session does not wait that long. If finality has not arrived 90 s after sending, the app stops the session and marks it for attention. The order stays pending and can still fill or fail until its era ends. A purchase that fills in that window leaves DAI that the stopped session does not sell. A later reconciliation records the result. At `era: 16` it is 126 s. A late order then expires for free instead of failing for 0.1 XOR. The minimum era is 4 blocks, but signing starts from the finalized block, which trails by a few blocks, so 16 is a safer floor. An open tab is also required. Sessions stop trading when the page is hidden or offline.

**Consequence for the evidence.** The archived timing profiles run from signing quote to inclusion and allow 10 to 60 minutes. Such orders would be uncharged expiries, not paid failures and not fills. A corrected replay should drop both the charge and the fill beyond the signed era. It must also end the session 90 s after sending when finality is missing. Results that keep trading after that point describe a changed app. It must be a new frozen experiment. This does not lift any existing gate.

**Reliability gap.** When the refreshed quote is worse than the signed limit before broadcast, `live.ts` throws, stops the session and marks it for attention. A normal price move therefore ends the session. Skipping that signal and trying again would keep it active.

## Every mechanism

Costs in XOR. "Move" is the fall in DAI per XOR needed to return the lot plus charges when both orders fill at their signed limits, for the largest current lot of 1.179979 XOR and for 3 XOR. Each cell shows the fall **without / with the lot's own price impact**. The first is `1 − a·b·h²·q/(q + n·f)` and reproduces the published 16.36% and 22.01%. The second assumes a 65 XOR pool and half sale depth, and equals the [break-even model](../../../scripts/bots/smart-breakeven-model.ts) to within 10⁻¹². Compare designs by the second. For the 3 XOR lot the first figure is unusable, because impact is more than half of the need.

| Mechanism                              | Status                                 |                                           Round trip |              Failed sale | Failed buy |       Move, 1.18 |         Move, 3 |
| -------------------------------------- | -------------------------------------- | ---------------------------------------------------: | -----------------------: | ---------: | ---------------: | --------------: |
| Shipped, two swaps                     | available today                        |                                             0.200041 |                 0.100021 |   0.100021 |  16.36% / 20.98% |  8.30% / 20.12% |
| Shipped, after one failed sale         | available today                        |                                             0.300062 |                        — |          — |  22.01% / 26.42% | 11.08% / 22.65% |
| Shorter era                            | app engineering                        |                                             0.200041 | 0 if late, else 0.100021 |       same |  16.36% / 20.98% |  8.30% / 20.12% |
| Separate sale account                  | app engineering, confirm locally       |                                     0.200041 + sweep |                        0 |   0.100021 |  16.36% / 20.98% |  8.30% / 20.12% |
| Same, 5 bp sale limit                  | app engineering, confirm locally       |                                     0.200041 + sweep |                        0 |   0.100021 |  15.98% / 20.61% |  7.88% / 19.74% |
| Swap in, 14-day limit order out        | **hypothetical**, needs a working book |                                             0.138613 |                        0 |   0.100021 |  11.49% / 13.06% |   5.46% / 9.61% |
| Two 14-day limit orders                | **hypothetical**, needs a working book |                                             0.077184 |                        0 |          0 |    6.14% / 6.14% |   2.51% / 2.51% |
| Multiplier halved                      | **hypothetical**, governance           |                                             0.100021 |                 0.050010 |   0.050010 |   9.83% / 14.68% |  5.34% / 17.42% |
| Limit check before charging, all swaps | **hypothetical**, runtime change       |                                             0.200041 |                        0 |          0 |  16.36% / 20.98% |  8.30% / 20.12% |
| `utility.batch` of a buy and sale      | not possible                           |                                              blocked |                        — |          — |                — |               — |
| `utility.batch` around one swap        | works, no use                          |                              at least 1.496 per swap |                        — |          — |                — |               — |
| `swapTransferBatch`                    | works, no use                          |                            one swap fee per receiver |         0.100021 or more |       same |          no gain |         no gain |
| Deposit and withdraw liquidity         | available today                        |                 1.100039, or 1.300081 with two swaps |                        — |          — |        see below |               — |
| Pay fees in another token              | not in production                      | `xorless_call` returns unavailable and still charges |                        — |          — |                — |               — |
| Scheduled or conditional execution     | not possible for users                 |                               scheduler is root only |                        — |          — |                — |               — |
| Sponsored fees                         | not possible                           |    no fee-payer option, no proxy or contracts pallet |                        — |          — |                — |               — |
| Referral rebate                        | available, negligible                  |             referrer gets 10/85 of the fee, 0.011767 |                        — |          — |                — |               — |
| Pooled swaps for N users               | needs a custodian                      |                 0.220045 each at N = 10 and one trip |                   shared |     shared | none at one trip |               — |
| Exact-output swaps, TBC or XST routes  | available in the runtime               |                                             0.200041 |                     same |       same |    no fee effect |               — |

**Pool depth.** 65 XOR is a cautious case. The [verification](../smart-viability/verification.md) puts the median pool at the reference's filled purchases at 75 to 81 XOR. At 81 XOR the shipped move with impact is 20.09% for 1.18 XOR, 17.95% for 3 XOR and 21.57% for 5 XOR. Resting orders are assumed to fill at their limit without impact of their own.

**Batching.** `BaseCallFilter` (`runtime/src/lib.rs` 578–583) rejects any call tree with more than one swap or more than one level of nesting. A lone batched swap loses the flat fee and pays by weight.

**Order book.** A resting order pays 2/7 of a swap fee plus 3/14 scaled by lifetime over 30 days: 0.028592 at one minute, 0.038592 at 14 days, 0.050020 at 30 days. Cancelling is free. The maker pays no fee at execution and no 0.6% pool fee. An order that crosses the spread or fails pays the full swap fee. Books quote in XOR on this exchange. Creating one for divisible tokens needs governance. A November 9 check of the public site found [18 books, and the first three rows showed zero volume and zero value](../explore-markets-2026-11-09.md). **Whether a DAI/XOR book exists is unsettled.** Any existing book is likely thin. Smart also rejects routes other than the direct pool, so it would not trade against one today.

**Other routes.** The bonding curve and synthetic pool change the price, not the network fee. Whether they beat the pool for XOR/DAI at a given time depends on chain state that was not queried. An exact-output sale has the same failure condition as an exact-input sale.

**Referral.** Setting up one's own second account as referrer costs at least 0.2 XOR and returns 0.011767 per charge. It needs 17 charges to break even and works against the purpose of the program.

**Pooling.** With one trip each, deposit and withdrawal transfers cost as much as the swaps they replace. Pooling pays only from the second trip and requires someone to hold user funds.

## Unattended exits

Because an invalid sale is free, a sale from an account without XOR can be signed in advance with its limit set to the target. Any relay could hold it and submit it when the quote reaches the limit. The relay cannot redirect funds or accept a worse price. It would act like a limit order with the tab closed.

This is a **design hypothesis**. The chain keeps 250 block hashes, so a mortal order lasts at most about 25 minutes. A longer one must be immortal, which the shipped app refuses. An immortal order stays usable until its nonce is spent or the runtime version changes. Recalling it needs XOR in the account to spend the nonce. It needs a relay service, a security review and a local chain test.

## What the fixed charge implies for strategy

[Calculator](../../../scripts/bots/smart-architecture-bands.ts) · [Values](bands.json)

|    Wallet | Band half-width | Price multiple to the edge | Minimum edge per unit of risk |
| --------: | --------------: | -------------------------: | ----------------------------: |
|    10 XOR |     29.4 points |                      3.86× |                         0.200 |
|    50 XOR |     19.7 points |                      2.30× |                         0.089 |
|   100 XOR |     16.5 points |                      1.99× |                         0.063 |
| 1,000 XOR |      9.3 points |                      1.46× |                         0.020 |

- **Band.** For a fixed cost F on wealth W, the no-trade half-width is (12/γ · w²(1−w)² · F/W)^(1/4) ([Altarovici, Muhle-Karbe and Soner](https://arxiv.org/abs/1306.2802)). The table uses log utility and a half-XOR target. The tests re-derive it by direct minimization. It is a leading-order result for a small cost and a random walk with no forecast. At a 29-point half-width it is only an order of magnitude.
- **Edge.** One round trip of share x earns x·m − x²s²/2 − 2F/W in log wealth. Its best value is positive only if m/s > 2√(F/W). A 10 XOR wallet needs a net edge of at least 0.2 standard deviations per trip, at the ideal lot.
- **Lot cap.** At 10% of the wallet, two charges alone need a 20% net gain. At 50% and 10% trip risk the formula gives 4.3%, but it leaves out price impact. In a 65 XOR pool a 5 XOR lot needs a 24.88% fall, more than the current lot. Raising the cap therefore does not cure the inactivity.

These are conditions, not evidence of an edge.

## Strategy families

| Family                    | Mechanism                                                                              | Why it could survive the charge                                                                                                                       | Main user risk                                                       | Needs                                                    | View                                                       |
| ------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------- |
| **Abstain by default**    | Trade only when a lower bound on net gain, over a set of plausible models, is positive | Avoids 0.2 XOR per weak trade                                                                                                                         | Low activity, little to report                                       | nothing new                                              | Baseline. Every other family must beat it                  |
| **Wide-band swing**       | Few lots of 2 to 3 XOR, entered after large deviations                                 | Hardly. The move with impact is 19.03% at 2 XOR and 20.12% at 3 XOR, against 20.98% now. Without impact it would be 8.30% at 3 XOR, which is unusable | A 3 XOR lot that loses 20% costs 6% of the wallet, plus price impact | new loss budget approved by the owner, and a deeper pool | Weak at this depth. Worth a test only as a rare-trade rule |
| **Free-miss exits**       | Separate sale account, tight limit, requote every block                                | Removes failure charges and the failure reserve                                                                                                       | Extra key, more moving parts                                         | local chain test, app work                               | Best structural test                                       |
| **Resting orders**        | Buy and sell limits around a slow mean                                                 | 0.077184 per trip and no pool fee                                                                                                                     | Fills arrive when price runs through the limit                       | working DAI/XOR book and takers                          | Hypothetical                                               |
| **Inventory-aware exits** | Exit target falls as holding time, inventory and drawdown rise                         | Reduces unfinished lots without an extra order                                                                                                        | Realizes losses sooner                                               | nothing new                                              | Useful as part of another family                           |
| **Liquidity provision**   | Earn pool fees on both sides of moves                                                  | Does not, for this wallet                                                                                                                             | Arbitrage loss and full market exposure                              | about 100× the wallet                                    | Reject                                                     |

**Swing.** The double-stopping models of [Leung and Li](https://arxiv.org/abs/1411.5062) give the right shape: an entry band with a floor, one exit level, and wider spacing as costs rise. They assume a known mean-reverting process. The dev panels hold only 14 disjoint starts, too few to estimate that process well. A test should fix the levels from cost arithmetic, not fit them.

**Resting orders.** For a driftless price, gross gains from a grid average zero. Profit needs real reversion or takers. The November statistics showed 53 transactions and 14 active accounts in 24 hours across the network, so fills would be slow. [Live maker experiments](https://arxiv.org/abs/2502.18625) find that likely fills tend to have worse returns afterward.

**Liquidity.** Before fees a constant-product position is worth 2√r/(1+r) of simply holding, never more than 1. Fees must cover σ²/8 plus the fixed charges ([Milionis et al.](https://arxiv.org/abs/2208.06046)). For 10 XOR over 14 days at an assumed 5% daily volatility that is 13.4% of the deposit, almost all of it network charges. At 1,000 XOR it is 0.57%. Pool fees also leave the pool. At least 40% goes to buyback and the rest is paid in PSWAP, which needs a claim and a sale.

## Priority of structural work

|   # | Change                                                                       | Cost effect                                                                                                                     | Effort                                                                                                    | Gate                                             |
| --: | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
|   1 | Make replays match the shipped order life, then shorten the era to 16 blocks | Late orders cost 0 instead of 0.100021. Exposure 414 s → 126 s                                                                  | Small. One constant and a replay rule                                                                     | New frozen replay                                |
|   2 | Skip and retry when the refreshed quote misses the limit                     | No fee change. Removes needless session stops                                                                                   | Small. One branch in `live.ts`                                                                            | Unit and paper tests                             |
|   3 | Separate sale account                                                        | Failed sale 0.100021 → 0. Trip after one failure 0.300062 → 0.200041. Move with impact 26.42% → 20.98%, without 22.01% → 16.36% | Medium. Key derivation and recovery, fund checks, rejection handling, sweep, audit                        | Local chain test                                 |
|   4 | Limit check before charging for all swaps                                    | Failed buy and sale → 0                                                                                                         | Small runtime patch, then a governance upgrade                                                            | Protocol review of unpaid quote work             |
|   5 | DAI/XOR book with maker support in Smart                                     | Trip 0.200041 → 0.138613 or 0.077184. Move with impact 20.98% → 13.06% or 6.14%, without 16.36% → 11.49% or 6.14%               | Large. Order placement, renewal, partial fills and accounting in Smart, plus governance if no book exists | Proof of taker flow                              |
|   6 | Lower fee multiplier                                                         | Halving gives 0.100021 per trip and a move of 14.68% with impact, 9.83% without                                                 | Governance only                                                                                           | Affects burn, buyback and spam cost for everyone |

Effort is a judgment from reading the code, not an estimate of time. Items 4 to 6 stay hypothetical until approved. The proposed multiplier change would move network revenue, so it is not a Smart decision.

## What remains unsettled

| Question                                                                      | Test that would settle it                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is a missed sale from an account with less than one fee uncharged end to end? | Local dev chain, never mainnet. Fund an account with DAI only. Submit a sale with an unreachable limit and expect error 1010, an unused nonce and no balance change. Then submit two competing sales so the second becomes invalid while queued. Then one that succeeds and check the fee comes from its proceeds |
| Does the transaction pool drop it cleanly or ban a corrected order?           | Same setup. Resubmit with a new limit and the same nonce                                                                                                                                                                                                                                                          |
| Does an expired mortal order leave no charge?                                 | Same setup. Hold a signed order past its era                                                                                                                                                                                                                                                                      |
| Is there a DAI/XOR book, and is it traded?                                    | A read-only chain query, approved by the owner                                                                                                                                                                                                                                                                    |
| Which runtime was live on each development date?                              | Same. It does not affect the fee conclusions                                                                                                                                                                                                                                                                      |

## Reproduce

```sh
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/smart-architecture-costs.ts
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/smart-architecture-bands.ts
```

The outputs are [costs.json](costs.json) and [bands.json](bands.json), byte for byte. XOR amounts use integer base units. The band formulas are statistics and use ordinary numbers. Twenty-two tests pass in two files. ESLint and Prettier report nothing on the four code files. A type check of them and their imports gives 370 diagnostics, all in existing files under `src/`, the same count as the project baseline.

[Sources and literature](sources.md) · [Work log](experiments.md)

## Corrections after independent verification

December 22, 2026. The [verification](../smart-viability/verification.md) led to these changes. [Old and new text](experiments.md#response-to-independent-verification)

- **Band headline.** Finding 5 now says that 3.9-fold is an order of magnitude.
- **Price impact.** Every required move now has the figure with impact beside it. This changes a conclusion. Larger lots looked like the best test available at today's costs. With impact they lower the need by less than two points in a 65 XOR pool, and 5 XOR lots raise it. That recommendation is withdrawn.
- **Session end.** The report now states that the app ends the session 90 s after sending when finality has not arrived, even if the order fills later.
- **Excluded document.** The work log now has one statement about it. It also discloses a second search that opened the document without displaying it.
- **Archived output.** `costs.json` now matches the script's output byte for byte. It also has the figures with impact.
