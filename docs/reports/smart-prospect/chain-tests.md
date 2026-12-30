# Local-chain tests

**Plans only. Nothing here was run.** Expected results are read from the source of [SORA 4.8.18](https://github.com/sora-xor/sora2-network/tree/4.8.18) and the Polkadot SDK. They may be wrong, and that is why the tests exist.

Use a private development chain. Never use mainnet or a public testnet, and never a key that holds real funds.

| Test                               | Question                                               | Expected                               | If confirmed                                      |
| ---------------------------------- | ------------------------------------------------------ | -------------------------------------- | ------------------------------------------------- |
| [a](#a-an-order-that-expires)      | Does an expired order cost anything?                   | No, and it can never be included       | Late orders cost 0 instead of 0.100021 XOR        |
| [b](#b-a-sale-without-xor)         | Is a missed sale free if the signer has almost no XOR? | Yes                                    | One failed sale: 0.300062 → 0.200041 XOR per trip |
| [c](#c-fee-and-length)             | How does the fee depend on the order's length?         | 0.0000001 XOR per byte                 | Shorter orders save nothing worth having          |
| [d](#d-two-swaps-in-one-batch)     | Can a purchase and a sale share one fee?               | No, the batch is refused               | Batching stays closed as a way to save fees       |
| [e](#e-releasing-an-expired-order) | Can the app prove expiry and carry on?                 | Today no. With the proposed change yes | One lost order no longer blocks every bot         |

## Common setup

1. Build SORA at the runtime version live at the time, with the `private-net` feature. Only such builds contain the `local` chain. `run_script.sh` starts six validators on it with WebSocket ports 9944 to 9949. Building instructions are missing from its README, so allow time for this.
2. **Set the fee multiplier** as root with `xorFee.updateMultiplier(142856875128153322858)`. The default of 600,000 would charge 420 XOR per swap.
3. Create an XOR/DAI pool of realistic depth from a test account. Check that both assets exist on the chain and create them if not.
4. Accounts: **T** (trader, 10 XOR), **S** (seller, 100 DAI and no XOR), **P** (peer that moves the price).
5. Record for each step: block, spendable balances in base units, nonce, transaction status events and the full error. Read balances at finalized blocks.
6. Run each test three times from a fresh chain. A single deviation is a finding.

Before the tests, one ordinary swap of 208 encoded bytes should cost exactly 100020612589707326 base units. If it does not, fix the setup first.

## a. An order that expires

**Steps**

1. T signs a purchase with `era: 64` at block `B` (the birth block) and keeps it.
2. **Late:** submit it only after block `B + 64`.
3. **Stuck:** submit a second order to a node that is cut off from all validators. Reconnect it after `B + 64`.
4. **Last chance:** submit a third order so that it can enter block `B + 63`, and a fourth one block later.
5. Watch until `B + 80`. Read every block from `B + 1` to `B + 63` for the order.

**Expected.** Late: refused at once with error 1010, probably "bad signature", because the node derives a different birth block for the expired era. Stuck: the pool drops it when its validity ends. Last chance: the third order is included, the fourth is not. No balance or nonce changes, except for the included one.

**Falsified if** an order appears after block `B + 63`, or any balance or nonce changes for an order that was not included.

**Changes.** The archived replay charged late orders. In the [hazard study](../smart-hazard/README.md) the average signed purchase lost 0.368 XOR when every order took an hour. Under the app's real rule none of those orders would exist: result 0, and also no trade. Free expiry removes a cost but adds no gain.

## b. A sale without XOR

An account that cannot pay the fee may still swap into XOR. The runtime then takes the fee from the proceeds, but only if the limit is met. Otherwise it asks for the fee at once, which S cannot pay, and the order is invalid.

**Steps**

1. **Missed at submission:** S signs a sale of DAI for XOR with a minimum above the current quote and submits it.
2. **Corrected:** S submits the same sale with a reachable minimum and the same nonce.
3. **Missed while waiting:** S submits a sale that is valid now. Before it is included, P moves the price past its limit. To make the order of events certain, submit P's swap first, in the same block interval, and repeat until both meet in one block.
4. S submits a corrected sale (a) while the first is still in the pool and (b) after it was dropped.
5. S submits the identical bytes of the dropped order again.
6. **Control:** repeat step 1 from T, who has XOR.
7. **Edge:** repeat step 1 with S holding one base unit less than the fee, exactly the fee, and one unit more.

**Expected**

| Step                              | Result                                                                                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 1                                 | Refused with error 1010 (cannot pay). Nothing charged, nonce unused                                                         |
| 2                                 | Included. Fee taken from the XOR received                                                                                   |
| 3                                 | The block author drops it as invalid. Nothing charged                                                                       |
| 4a, first order still in the pool | Refused with error 1014 (priority too low), because both orders have the same priority. S must wait until the first is gone |
| 4b, after it was dropped          | Accepted. The pool bans by transaction hash, and the new minimum changes the hash                                           |
| 5                                 | Refused as temporarily banned, for about 30 minutes                                                                         |
| 6                                 | Included, fails and pays 0.100021 XOR                                                                                       |
| 7                                 | Free below the fee. Charged from exactly the fee upwards                                                                    |

**Falsified if** S loses any DAI or XOR in steps 1, 3 or 5, or if the corrected order in 4b is refused for the old order's sake.

**Changes** ([costs](../smart-architecture/costs.json)). A round trip with one failed sale falls from 0.300062 to 0.200041 XOR, and the price move it needs, for a lot of 1.179 XOR, from 22.01% to 16.36%. A clean trip does not get cheaper. Moving the proceeds back costs another 0.1 XOR. If 4a is confirmed, a waiting order blocks its own correction, for up to 64 blocks in the worst case. A shorter era would then be worth more for sales.

## c. Fee and length

**Steps.** From T, include the same swap encoded with 8 to 10 different lengths: small and large amounts, one and two hops, different liquidity source lists, with and without a tip field above zero. Repeat one swap in an empty and in a full block. Read the fee withdrawn from the event and from the balance.

**Expected.** Fee = 99,999,812,589,707,326 + 100,000,000,000 × bytes, in base units, to the last digit:

| Encoded bytes | Fee, XOR             |
| ------------: | -------------------- |
|           208 | 0.100020612589707326 |
|           215 | 0.100021312589707326 |

The fixed part does not depend on size, route or block fullness.

**Falsified if** any fee differs by one unit. If the multiplier applied to the length as well, 208 bytes would add about 0.003 XOR.

**Changes.** Nothing useful to gain: cutting 100 bytes would save 0.00001 XOR. The test guards against a wrong fee formula in the replay.

## d. Two swaps in one batch

**Steps.** From T, submit `utility.batch`, `batchAll` and `forceBatch`, each with (1) a purchase and a sale, (2) one swap only, (3) one swap inside a nested batch, (4) one swap and one transfer.

**Expected**

- (1) and (3): the runtime's call filter rejects more than one swap or more than one level of nesting. The error should be `CallFiltered`. **It is probably still included in a block and charged by weight**, since such filters act at dispatch. Neither swap happens.
- (2) and (4): works, at 1.496 XOR or more per swap, since a batch loses the flat swap fee.

**Falsified if** (1) executes both swaps, or if any batch with a swap costs less than 0.100021 XOR.

**Changes.** If refused, a round trip keeps its two fees, 0.200041 XOR. If (1) worked at a single flat fee, it still could not serve this strategy, because the purchase and the sale happen hours or days apart.

## e. Releasing an expired order

Today an order that never lands leaves the app stuck. After 90 s the session ends, the order stays `submitted`, and every live bot of that account is refused new orders. The [lifetime study](../smart-lifetime/README.md#change-needed-in-the-app) lists the code and the change it needs.

**Setup.** A development build of the app connected only to the private chain, with two bots on T's account. Run once with today's code to record the defect, then with the proposed change on a test branch.

**Steps**

1. Stop block production just after the app broadcasts, or connect the app to a node cut off from the validators, so that the order cannot be included. Let the chain pass `B + 64` and finalize.
2. Reload the app between broadcast and expiry in one run.
3. Hide one block of the era from the app (return an error for it) in one run.
4. Let the order be included in block `B + 63` in one run, after the app's 90 s wait.
5. After release, let the second bot sign an order.

**Expected**

| Run                  | Today's code                                       | With the change                                                                           |
| -------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Never included       | `attention`, order `submitted`, second bot refused | "Expired" once all 63 possible blocks are final and read. No charge, reservation released |
| Reload               | same                                               | same result after the reload                                                              |
| One block unreadable | same                                               | **Not** released until that block has been read                                           |
| Included late        | session ended although the order filled            | settled as filled                                                                         |
| Second bot           | blocked                                            | signs with the correct nonce                                                              |

**Falsified if** an order is released and then found in a block, if a release happens with a block unread, or if any balance changes on expiry.

**Changes.** Direct cost zero, as in a. The gain is that one lost order no longer ends all trading of the account. How often that happens is unknown: the replay assumes 477 expiries in 1,800 sessions, real delays may give none.

## Sources

- Era check: Polkadot SDK `check_mortality.rs`. Pool and ban: `validated_pool.rs` and `rotator.rs`, 30 minutes per hash. I read release stable2412, while SORA 4.8.18 builds on stable2609. Compare them before relying on a detail.
- Fee, postponed payment and call filter: [sources of the architecture study](../smart-architecture/sources.md).
- The error texts in a, the order of events in b (4a) and the charge in d (1) are my inference and not taken from a test in either code base.
