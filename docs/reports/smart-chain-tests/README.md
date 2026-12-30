# Local-chain tests: results

The five tests planned in [chain-tests.md](../smart-prospect/chain-tests.md) were run on 23 December 2026 on private SORA chains on one computer. No mainnet or testnet transaction was sent and no real key was used.

**Short answer.** No falsification condition for an untipped order occurred. Four of the five main expectations hold. The fee formula is wrong for orders with a tip, which the app never sends. Test e found a defect in the app: all bots paused 60 seconds after an order that was still open. It was fixed the same day, and five more runs of test e with the fix show every bot running throughout.

Nothing here changes the result of the [research](../smart-viability/README.md): no candidate passed the gates. The tests replace guesses about costs and recovery with measurements.

## Results

| Test | Question                                               | Result                                                                                                    | Runs |
| ---- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ---: |
| a    | Does an expired order cost anything?                   | **No.** It is refused or dropped, and never included                                                      |    6 |
| b    | Is a missed sale free if the signer has almost no XOR? | **Yes.** All 11 steps as planned                                                                          |    6 |
| c    | How does the fee depend on the order's length?         | **As planned without a tip**, to the last unit. **Wrong with a tip:** a tip costs 142.86 times its amount |    6 |
| d    | Can a purchase and a sale share one fee?               | **No.** The batch is refused, and that refusal costs about 16.5 XOR here                                  |    6 |
| e    | Can the app prove expiry and carry on?                 | **Yes** with the fixes in the working tree. It found a pause after 60 s, which is now fixed               |   27 |

Every run of one test gave the same result. Of the 27 runs of test e, 20 used the working tree before the pause was fixed, 5 the working tree with that fix, and 2 commit `3ac6b9bd4`, which was the last commit when the tests began. One ordinary swap of 208 bytes cost exactly 100020612589707326 base units, as the plan requires. An order of a live bot has 209 bytes and costs 100020712589707326, which is 0.100020712589707326 XOR.

## What the tests found in the app

Finding 1 was fixed the same day, on the owner's instruction. So was the stale flag under finding 4, and a sleep check was added to the scheduler after it and, on 24 December, to the executor. Later that day the executor's check became the question whether the bot's run has ended at all, and the sleeps that still flagged a bot now pause it. Findings 2 and 3 and the other two points of finding 4 were not changed. They are decisions for the owner.

### 1. All bots paused 60 seconds after an order that stays open (fixed)

- **Seen in** every run of test e with an order open for more than 60 s, until the fix: 15 runs with the working tree and 1 with commit `3ac6b9bd4`.
- **Cause.** While an order is open, the scheduler waits for it. Blocks that arrived were only queued and did not refresh the time of the last tick. The one-second timer then saw a gap of 60 s and paused. The check exists to catch a computer that slept.
- **Who was paused.** Every bot in the tab except goal bots, paper bots included. Goal bots were not tested.
- **Extension wallet.** The bots resumed by themselves within about 2 s after the order was settled or released. No password was needed.
- **Built-in wallet.** Nothing looked at the open order while paused. In one run it was still reserved after 32 minutes, without a warning. Resume with the password released it at once. Pressing Resume 150 s after sending gave `bots.errors.pending`.
- **Commit `3ac6b9bd4` has the same pause.** There the order was also never released.
- **Why the unit tests missed it.** `controller-pending-orders.spec.ts` had no timer and no block subscription, and its order returned at once.

**The fix** is `markAwake` in `controller.ts`, uncommitted like the other app fixes. A block that arrives while the scheduler is busy now counts as a sign of life: the app makes the same 60-second check and then refreshes the time. A gap of more than 60 s still pauses the bots, whether a block or the timer notices it first.

- **Five more runs of test e with the fix,** one of each kind except the reload. All 71 checks hold. The orders stayed open for 318 to 605 s, and every bot was running in every sample. The table under [test e](#e-releasing-an-expired-order) has the runs.
- **Built-in wallet.** The order was released 401 s after sending, without Resume and without the password.
- **Unit tests.** Eight cases run the controller with its one-second timer and an order that stays open, seven of them with a block subscription. A ninth checks that a goal bot is left alone. Six planted errors were each caught: the fix removed, a version that hides a real sleep, a limit of 60 s instead of more than 60 s, counting a repeated block, counting a block of an earlier connection, and pausing goal bots too.
- **What it does not change.** The bots still pause after sleep, and when no new final block arrives for more than 60 s. After a reload a bot with an open order still waits for Continue. Discovery campaigns still pause (finding 4).
- **Side effect: a wallet prompt answered late.** With an extension wallet, a signing prompt left open for more than a minute used to pause the bots through the same defect, and such a wallet resumes a paused bot by itself. Now the bots are not paused. An order approved more than 30 s after it was prepared is refused as before: nothing is sent, the reservation is released, and the bot goes to `attention` with `bots.errors.intent`. The reviewer showed this with the real executor for answers after 48 s, 90 s and 10 minutes. Between 30 and 60 s the outcome was `attention` before the fix as well.

### 2. An order that the node refuses stays reserved

- **Seen in** `e-never-included-3` and `e-reload-3`. The cause was the test: the cut-off node did not know the block the order was signed against. A real node that lags behind could do the same.
- The app sets the bot to `attention` on purpose (`live.ts`, line 1345). The order stays reserved after its era. The user reads "The action could not be completed", with no word about the reservation.
- **Not permanent.** In the reviewer's runs another live bot of the account released the order once the expiry could be proved, and so did Resume.

### 3. Commit `3ac6b9bd4` refuses most orders of a live bot

- At commit `3ac6b9bd4`, `policy.ts` computes the minimum output as `amount × (1 − slippage / 100)` and requires the quote's minimum to be equal. The two differ by one base unit for most quotes.
- A 0.5 XOR order was refused with `bots.errors.policy` (`e-never-included-1-head`). The reviewer found 99.5% of random quotes refused at 0.5% slippage.
- The working tree computes it as `amount − amount × slippage / 100`, which matched in every run.
- **The public site does not have this defect.** On 24 December the bot code served by `polkaswap.io` (root `bafybeifap2vdaawnckvvn2exywh3anytnrdu3zdvaw7q66vnlirafo4wvm`) was read. It computes the minimum as the working tree does, for every bot. The site was therefore built from a tree in which `policy.ts` was already ahead of the commit. The committed file is behind the site: a build from the commit alone would refuse most live orders. The same read found none of the order-recovery work of 23 and 24 December on the site, as expected.
- Two commits made on the branch since then, `6e14e9271` and `bd22c4f6f`, come from other work and do not touch the bot code.

### 4. Found while the fix for finding 1 was reviewed

An independent reviewer attacked the fix with 18 temporary tests against the real controller. It found no way for the fix to move money and no lost protection against sleep, an old connection or a repeated block. The orchestrator ran its tests again with the same results. Three things remained. The third was fixed the same day, on the owner's instruction. The first two were not changed.

- **A read that never returns no longer shows as a pause.** With blocks arriving, a live bot and a paper bot were still shown as running after 10 minutes, and nothing was evaluated. Before the fix the defect paused them after about 60 s. In both cases no order moves and no exit runs. The mode without a block subscription always behaved this way. Nothing in the app watches for a tick that does not end.
- **Discovery campaigns still pause on a long order.** No campaign mark is recorded while an order is open, and a gap of more than 60 s between marks pauses the campaign (`campaign.ts`, line 321). An order open for 72 s paused it, and one open for 48 s did not. This existed before the fix.
- **A Smart bot behind a slow order was flagged as stale (fixed).** The scheduler stored the time at which its tick began. The executor refuses a decision that was evaluated before the hourly close it uses (`smartDecision` in `live.ts`). When another bot's order kept the tick busy across the full hour, the Smart bot went to `attention` with `bots.errors.stale`. The reviewer's test started 15 s before the hour and showed it for waits of 24, 48 and 72 s, with the executor's rule copied into a stand-in. This existed before the fix for finding 1 for waits under 60 s. That fix extended it to longer waits, because the tab is no longer paused at 60 s.

**The fix for the stale flag** is one line in the scheduler (`controller.ts`, at `consumedClose`), uncommitted like the other app fixes. When a tick began before the hourly close that its evaluation used, the bot's record now keeps the time of the evaluation. In every other case it keeps the start of the tick as before, because that time sets the pace of the evaluations.

- **Shown with the real executor.** A new test runs the controller with the real executor and lets one tick wait 20 s across the hour. Before the fix the executor refused the purchase as stale. It also refused the sale of an open lot, so the defect could block an exit. With the fix both orders are sent and settled.
- **The reported situation.** With the real ledger, a Smart bot behind another bot's order that is final after 24 s or 72 s is now recorded as evaluated after its close.
- **Unchanged pace.** A tick that waits inside one hour, or begins exactly on the close, keeps its start time. An existing test of the block cadence fails if the time of the evaluation is always stored.
- **Unit tests.** Seven new cases: three with the real executor in `live.spec.ts` and four with the real ledger in `controller-order-ledger.spec.ts`. Four planted errors were each caught: the fix removed, always storing the time of the evaluation, storing the close itself, and changing a tick that begins exactly on the close.
- **Independent review.** A second reviewer attacked this fix with 82 temporary cases, most of them with the real executor. The orchestrator ran them again: all pass with the fix, and 65 fail on the code before it.
  - **Wider than reported.** No other bot is needed. One Smart bot whose own history read crossed the hour was refused before and trades now.
  - **Exits.** Two real Smart bots of one account behind one real executor: the first bot's order stayed open 24, 48 or 72 s, and the second bot's sale was confirmed. Before the fix that bot went to `attention` with its lot open. A staged exit of three older policies also stopped at its first late tick before the fix, and completes now.
  - **No close trades twice.** Later ticks, pause and Continue, a refused order, an old record saved by another tab, history that still ends at the old hour, and a second hour change before the executor runs: in none of them did the executor accept a close it should refuse.
  - **Pace.** A paper Smart bot reached 48 s late was valued again at the same times before and after the fix, by the timer and by blocks.
  - **Variants.** Three further wrong variants of the reviewer pass every test. They differ only in the time stored for goal bots, for rules bots that are not Smart, or for a decision to hold. The reviewer found no effect on an order, and the orchestrator confirmed that all three pass.
- **What the fix gave up.** If the computer sleeps in the middle of a tick and wakes after the full hour, the old code refused the Smart order as stale, by accident. After the fix only the one-second timer stopped it, and the timer had to run before the tick sent the order. In the reviewer's test the bot was paused and nothing was sent whenever that timer ran first. With no timer in the test, the order was sent. It was built on fresh history, a fresh quote and the current close. A sleep inside one hour behaved the same way before the fix.

**The sleep check** closes that gap up to the hand-over, also on the owner's instruction (`sleptDuringTick` in `controller.ts`, uncommitted). The scheduler now looks itself whether more than 60 s passed without a sign of life. It looks twice in a bot's turn: after the bot's reads, before anything is evaluated, and again just before it hands an order to the executor. If the computer slept, it pauses the bots exactly as a sleep between two ticks does, and nothing is handed over.

- **Shown with the real executor.** After a jump of six hours inside a tick, and after one of 40 minutes inside one hour, nothing is signed, the bot is paused and its hourly close is not used. No timer runs in these tests. Without the check both orders were sent.
- **The bot keeps its signal.** The first version looked only before the hand-over. An independent review showed what that cost: the signal was already used when the check fired. A Smart bot bought 52 minutes later, on the next close, and a moving-average bot did not act on its crossing in the five minutes the reviewer ran. The look before the evaluation was added for this. A Smart bot that slept in its own read now buys on the same close once it continues, half a minute after it in the reviewer's run, and a moving-average bot trades on its crossing after Resume.
- **A run that ended during the sleep.** The bot is paused, as the timer does it, and not flagged. The first look sits above the checks that flag an ended run or aged prices. The reviewer proposed this place when it confirmed the final version.
- **The stretch after the evaluation.** A sleep while the evaluated record is saved is caught by the second look, for a Smart bot too. The signal is used by then, and the bot waits for the next one. For an AI bot this stretch holds the request to the provider, which can take up to 120 s. After a sleep there the answer is dropped and the request still counts as used.
- **The whole tab.** A sleep noticed at one bot pauses the other live and paper bots of the tab, and a start that was in flight is refused. A goal bot keeps running, as it does after a sleep between two ticks.
- **No false pause found.** Exactly 60 s of silence is not a sleep. A read of 90 s is not one either while the page ticks each second, and a bot behind an order that is open for 72 s still trades. The reviewer ran 400 random schedules of slow reads and orders: no bot was paused unless more than 60 s had passed without a sign of life. In those schedules no order was handed over after such a silence, against 12 without the check. One existing case needed a change: a test from the stale-flag fix that jumped the clock 72 s with nothing ticking.
- **The check is not a sign of life.** It does not refresh the time. A minute without a new final block still pauses the bots, as before.
- **Paper bots** are checked before the evaluation, not before the paper fill. They move no money.
- **Unit tests.** Eighteen new cases in four spec files. Nineteen planted errors were each caught by at least one of them. Among them: either look removed or moved, pausing without skipping, skipping without pausing, a look only at the start of the bot's turn, the check counted as a sign of life, a limit of 60 s or of two minutes, and pausing too few or too many bots.

**The executor asks too.** The review of the sleep check showed what it left open. After the hand-over the executor reads again before it prepares the order, and for a Smart bot it repeats the history and price reads. After a sleep in that stretch only the timer or a new block stood between the wake-up and the signature. Since 24 December, on the owner's instruction, the scheduler hands its question to the executor together with the order (`watch` in `live.ts`, uncommitted). The executor asks it twice: once the order is prepared, and again right before the signature. After a yes the scheduler has paused the bots, and the executor signs nothing.

The table shows runs with the real controller and the real executor in which nothing else woke first. The column "before" is the earlier reviewer's probe on the code of 23 December. The column "now" is the new unit tests.

| The sleep falls                                                    | Before                                 | Now                                        |
| ------------------------------------------------------------------ | -------------------------------------- | ------------------------------------------ |
| Until the order is prepared, fixed-schedule bot                    | Sent in 6 of 6 runs                    | Nothing signed, bot paused                 |
| Until the order is prepared, Smart bot that wakes in the same hour | Sent in 8 of 8 runs                    | Nothing signed, bot paused                 |
| Until the order is prepared, Smart bot that wakes 6 hours later    | Not sent, `attention` (hour check)     | The same                                   |
| Right after the order is prepared                                  | Not sent, `attention` (30-second rule) | Nothing signed, bot paused                 |
| In the last read before the signature                              | Not sent, `attention` (30-second rule) | Nothing signed, order released, bot paused |

- **Until the order is prepared.** The first look returns before anything is reserved. The bot is paused with no order in its ledger, as when the timer notices the sleep first.
- **Right before the signature.** The order is reserved by then. It is released as an order that was never sent. The ledger logs the release as a pause, next to the bot's own pause.
- **Exactly 60 s of silence is not a sleep** here either. The order is sent.
- **Between the two looks** the rule of 30 seconds is the only protection, as before. Nothing is sent, and the bot ends in `attention`. The same holds for a Smart decision that wakes in a later hour, which the hour check refuses. Changed later the same day: see "The question became" below.
- **After the signature nothing was changed.** A wallet prompt that is answered late still ends in `attention`.
- **Goal bots** have their own runtime and are not changed.
- **Unit tests.** 32 new cases. In `live.spec.ts`, 28 run the real controller with the real executor and three run the executor alone. One case in `controller-order-ledger.spec.ts` runs two bots. Nineteen errors were planted: either look removed or moved behind the 30-second rule, an error in place of the quiet return, a reservation that is left behind, a release logged as a refused quote, an ignored or inverted answer, a first look for Smart bots only, a scheduler that passes no question, a deaf one, one that does not pause, one that pauses only the asking bot, and one for which asking counts as a sign of life. Eighteen were each caught. The one that passes moves the first look behind the Smart quote check, where nothing can be signed either.
- **Independent review.** A fourth reviewer slept at every step of the executor, with the real controller and the real executor, for both kinds of bot, for 61 s, 40 min and 6 h, with the in-memory storage and with the shipped storage over a stand-in IndexedDB.
  - **No order after a sleep.** Of 360 runs with the sleep before the signature, none was signed or sent. On the code of 23 December, 84 were signed and sent.
  - **Run again.** The orchestrator ran the four probe files on the final code: 65 tests pass. The staged sleeps give the same counts, and their records differ only in the log entry that was corrected. The storage probe ran 1,440 times with random storage delays: nothing was signed and no order stayed pending.
  - **Corrected after the review.** The release right before the signature was logged as "the quote fell short", which was not the reason. It is now logged as a pause. Two tests were added: a yes pauses every bot of the tab, and a pause that is saved late does not flag the bot.
  - **False stops.** One difference of at most a second. With blocks subscribed and a silent chain, a look can stop an order when 60.0 to 61 s have passed, where the timer would have paused the bot just after the order. A slow preparation (90 s, 10 min) on an awake page, three bots in a row and a block read of 20 s were not stopped.
  - **Left behind.** Resume and automatic continuation worked after either look. A fixed-schedule bot traded on the next tick, a Smart bot in the next hour, because its close is used.

**When the timer notices the sleep first, the bot can still be flagged.** This existed before and is not changed. The timer pauses the bots and records the sign of life, so the executor's look answers no. The executor's next session check then fails, and its error path reads the bot before the pause is saved. In the rerun with the shipped storage and random storage delays, with the sleep before the order was prepared, 83 of 180 fixed-schedule runs and 81 of 240 Smart runs ended in `attention`. Nothing was signed. The delays were in storage only, so the real share is probably much lower. The log then shows only "Session paused", and automatic continuation skips the bot. The reviewer tried a question that also answers yes when the bot's session is gone, and counted 6 of 60 and 7 of 80. That was not rerun or applied and was left as a decision for the owner. It was applied later the same day: see "The question became" below.

**A read that fails after a sleep flags the bot.** The first look comes after the reads. A read that throws never reaches it. The app's price read gives up after 5 s (`market.ts`), so a sleep inside it always ends that way: when the tick continues before the timer runs, the bot goes to `attention` with `bots.errors.stale`. When the timer runs first, it is paused. No order goes out and no signal is used in either case, but a bot in `attention` does not continue by itself. This existed before the check. A look in the error path would pause the bot instead. It would also hide the read's own error and change one existing test, which jumps the clock by an hour and expects `attention`. That was left as a decision for the owner, and the look was added later the same day: see below.

**Noted by the same review and not changed.** Both existed before. A pause that arrives while the evaluated record is saved still reaches the executor, which refuses the order. The start of a discovery campaign records a sign of life without looking at the gap, so a sleep during that start can go unnoticed. The second point was read in the code and not run. Both were changed later the same day: see below.

## The tests one by one

### a. An order that expires

Four orders share the birth block `B`, with an era of 64 blocks. `B mod 64` was 27 in runs 1 to 3 and 0, 63 and 45 in runs 4 to 6.

| Order       | Plan                                 | Observed                                                                                                                     |
| ----------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Late        | Refused with 1010, "bad signature"   | Same: `1010: Invalid Transaction: Transaction has a bad signature`                                                           |
| Stuck       | The pool drops it when validity ends | **Differs in timing.** The cut-off node still held it at chain block `B + 65`. Dropped as invalid seconds after reconnection |
| Last chance | Included in block `B + 63`           | Same, and charged one fee                                                                                                    |
| One later   | Not included                         | Same: `1010: Invalid Transaction: Transaction has an ancient birth block`                                                    |

- Blocks `B + 1` to `B + 80` were read. No order appeared after `B + 63`. No balance or nonce changed except for the included order.
- A cut-off node sees no new blocks, so it does not check its waiting orders again. This is why the stuck order stayed. It was never included.

### b. A sale without XOR

| Step                             | Observed                                                                                             |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1, minimum above the quote       | `1010: Inability to pay some fees`. Nothing charged, nonce unused                                    |
| 2, reachable minimum             | Included. 2.186620276606355415 XOR received, fee 100020712589707326 taken from it                    |
| 3, price moves while waiting     | The block holds the peer's swap and not the sale. Status: ready, broadcast, invalid. Nothing charged |
| 4a, corrected, first one waiting | `1014: Priority is too low`                                                                          |
| 4b, corrected, first one dropped | Accepted at once and included in the next block                                                      |
| 5, same bytes again              | `1012: Transaction is temporarily banned`                                                            |
| 6, control with XOR              | Included, fails with `liquidityProxy.SlippageNotTolerated`, pays 100020712589707326                  |
| 7, one unit below the fee        | Refused, nothing charged                                                                             |
| 7, exactly the fee, one above    | Included, fails, charged the whole fee                                                               |

- 4a means a waiting sale blocks its own correction until it is gone.
- The ban of step 5 lasts 1,800 s by the node's default. In the reviewer's run a ban was gone after about 33 minutes. An order sent again every 10 s stayed banned, so retries probably renew it.

### c. Fee and length

**Without a tip the plan's formula is exact:** fee = 99,999,812,589,707,326 + 100,000,000,000 × bytes, in base units.

- Twelve lengths were measured: 208 to 216, 249, 272 and 410 bytes. Small and large amounts, exact output, two hops, and source lists with up to 200 entries all follow the length alone.
- The same swap cost the same in an empty block, in a block 99.9% full by bytes and in a block 99.6% full by weight.
- Mainnet's fee multiplier, read on 23 December, gives the same fee for 208 bytes.

**With a tip the plan is wrong.** The node multiplies the tip by the fee multiplier, 142.856875128153322858.

|                   Tip, base units | Bytes | Fee paid, base units |  Above the untipped fee |
| --------------------------------: | ----: | -------------------- | ----------------------: |
|                                 1 |   209 | 100020712589707468   |                     142 |
|                             1,000 |   210 | 100020812589850182   |                 142,856 |
|                         1,000,000 |   215 | 100021312732564201   |             142,856,875 |
| 1,000,000,000,000,000 (0.001 XOR) |   216 | 242878287717860648   | 142,856,875,128,153,322 |

A tip of 0.001 XOR costs 0.142857 XOR. In the reviewer's runs it also bought no earlier place in the block. The app sends no tip, so this changes no measured cost. It is a reason never to add one.

### d. Two swaps in one batch

| Batch                         | Plan                     | Observed with `batch`, `batchAll` and `forceBatch` |
| ----------------------------- | ------------------------ | -------------------------------------------------- |
| 1. Purchase and sale          | `CallFiltered`, charged  | Same. No swap. Charged about 16.51 XOR             |
| 2. One swap                   | Works, 1.496 XOR or more | Works, about 3.38 XOR                              |
| 3. One swap in a nested batch | `CallFiltered`           | **Works**, about 3.59 XOR                          |
| 4. One swap and one transfer  | Works                    | Works, about 3.92 XOR                              |
| Extra: two swaps, nested      | not in the plan          | `CallFiltered`. No swap. Charged about 16.73 XOR   |

- No batch filled two swaps, and no batch with a swap cost less than the flat fee.
- The node first takes the fee for the largest possible weight and pays back the rest. For batch 1 that advance is about 16.51 XOR. With the plan's 10 XOR the trader cannot pay it, and the node refuses the batch with error 1010 at no cost.
- These costs follow the weight, and the weight follows the route. Here a swap was split between the pool and the bonding curve. With the pool alone the reviewer measured 15.14 XOR for batch 1 and 3.07 XOR for batch 2. They are not mainnet costs.

### e. Releasing an expired order

The app's own order code ran against the chain, bundled without changes. Replaced were only the browser's parts: storage, the wallet extension and the token list. There was no page and no indexer.

| Run                             | Passes | Observed with the working tree, before the pause was fixed                                                 |
| ------------------------------- | -----: | ---------------------------------------------------------------------------------------------------------- |
| Never included                  |      3 | Released as expired once every possible block was final and read. No fee, account unchanged, bots resume   |
| Never included, built-in wallet |      3 | Stays reserved while paused. Released at once after Resume with the password                               |
| Reload                          |      3 | App killed after sending. Released when opened again after the era                                         |
| One block unreadable            |      3 | Not released while the block was withheld, 9.6 minutes. Released 12 to 16 s after it could be read         |
| Included late                   |      3 | Included 312 s after sending, 11 blocks before the last possible one. Settled as filled. Session not ended |
| Second bot                      |      3 | After the release the first bot signed with the freed nonce 0 and the second with nonce 1. Both filled     |

- **No falsification condition occurred:** no released order was found in a block, no release happened with a block unread, no balance changed on expiry.
- The validator refused the expired bytes with error 1010.
- Reading 137 blocks took 8.1 s with 200 ms per answer, in one run. The app gives up a scan after 30 s and tries again later.
- **With commit `3ac6b9bd4`** (one run, `e-never-included-2-head`): paused after 60 s, no end of era stored, and the order was still `submitted` ten minutes later. The plan expected `attention`. A second bot was not tried.
- Two more passes show finding 2 above. They are kept as `e-never-included-3` and `e-reload-3`.

**With the fix for finding 1,** one more pass of each kind except the reload:

| Run                               | Evidence                      | Order open for | Observed                                                                        |
| --------------------------------- | ----------------------------- | -------------: | ------------------------------------------------------------------------------- |
| Never included, 200 ms per answer | `e-never-included-5`          |          421 s | Released as expired after block 148 was final. Bot running throughout           |
| Never included, built-in wallet   | `e-never-included-built-in-4` |          401 s | Released as expired after block 86 was final, without Resume or password        |
| Second bot                        | `e-second-bot-4`              |          420 s | Released. The bots then signed with nonces 0 and 1, and both orders filled      |
| Included late                     | `e-late-4`                    |          318 s | Included in block 71, 311 s after sending. Settled as filled                    |
| One block unreadable              | `e-unreadable-4`              |          605 s | Not released while the block was withheld. Released 29 s after it could be read |

- No bot was paused in any of the five runs. Before the fix, all 15 runs of these kinds paused about 60 s after sending.
- No falsification condition occurred, no fee was booked for a released order, and the validator refused each expired order with error 1010.

## How this differs from the plan's setup

| Plan                               | Done                                                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Build the runtime live at the time | Tag 4.8.15, runtime 142, transaction version 134, as mainnet reported on 23 December. The plan read 4.8.18  |
| Six validators                     | One validator and one node that can be cut off. Nothing was tested with several validators or forks         |
| Set the multiplier as root         | No chain in the build has a root key. One storage entry was added at genesis. The runtime code is unchanged |
| Pool of realistic depth            | Mainnet's reserves at block 28,834,564: 128.785 XOR and 579.924 DAI                                         |
| Three runs each                    | Six for a, b, c and d. For e, three good passes of each kind                                                |
| Trader T with 10 XOR               | 1,000 XOR for test d, because of the advance. The 10 XOR case is its first step                             |

How to build the node and run everything is in [scripts/chain-tests/README.md](../../../scripts/chain-tests/README.md).

**The question became: has this run ended?** The owner's answer to the three open cases above was to put open questions to a second model (Codex, `gpt-6.3-astra` at its highest reasoning setting). It was asked twice, each time with copies of the named files only: first about the design, then about the finished change. Its counterexamples were checked in the code before anything was changed, and its logs show commands inside its own folder only. The change is uncommitted, like the others.

The executor's question is now `watch.withdrawn`: has this bot's run ended since the order was handed over? The answer is yes after a sleep, and also when the timer, a block, Pause, Stop, a hidden tab or a new start ended the run first. The executor asks once the order is prepared, before the signature, as the wallet is asked, right before sending starts, and when any step fails before sending. After a yes it releases what it reserved and does not flag the bot.

| Case                                                   | Before                                                             | Now                                    |
| ------------------------------------------------------ | ------------------------------------------------------------------ | -------------------------------------- |
| The timer or a block notices the sleep first           | `attention` in 83 of 180 and 81 of 240 runs with storage delays    | Order released, bot paused             |
| A sleep between the executor's looks                   | `attention` (30-second rule)                                       | Order released, bot paused             |
| A read that fails after a sleep                        | `attention` with `bots.errors.stale` when the tick continued first | Bot paused                             |
| Pause or Stop while the executor works on an order     | Could end in `attention`                                           | Order released, the user's choice kept |
| A sleep while the signer reads the account's nonce     | Wallet asked or key used, then `attention` (30-second rule)        | Nothing signed, bot paused             |
| A sent order whose wait fails, with or without a sleep | `attention`, order kept                                            | The same                               |

Found on the way and fixed:

- **A sleep in the nonce read.** The signer reads the account's nonce between the executor's look and the wallet. Nothing looked after that read. The SDK then reads the chain four more times before it asks an extension wallet. The executor now asks after the nonce read and again inside the wallet's own signer, and checks there that its session is still the one that began the order and has not run out.
- **The start of a discovery campaign** recorded a sign of life without looking at the gap. A sleep during that start could go unnoticed by an order of another bot. The start is now refused like an ordinary one, also for a hidden or closed tab, and a grant that was already made is taken back.
- **Delete and Stop.** Delete on a running live bot, and Stop on a bot of a campaign, ended the bot's session before they were refused. The record stayed `running` without a session. Both are now refused first.
- **A pause that was pressed during an order could be forgotten.** The release of the order is logged as a session pause. Stored between the read and the save of the user's pause, it made the run count as interrupted, and the bot continued by itself. This existed before. The pause now reads the record again after saving and marks it once more.
- **A flagged bot had no reason in its log** when the wait for a sent order failed after a sleep. This came in with the change and was caught by the review before anything was committed. The scheduler now logs the executor's error.
- **The pause after a sleep was saved with one try.** A fill that replaced the record meanwhile left the bot `running` without a session. It is now saved by a second try on a fresh read.

One piece of the second model's advice was not followed. It advised, both times, to sort failures by origin and to drop only those that the sleep explains. The executor drops any failure before sending once the run has ended, so that the outcome does not depend on who notices the sleep first. A cause that remains shows again when the bot runs. The limits of that choice, and the other points that were left, are listed under Known limits in [bots-order-recovery.md](../../bots-order-recovery.md). They are decisions for the owner. The advice was taken up later the same day: see [Faults that a sleep does not explain](#faults-that-a-sleep-does-not-explain).

- **Unit tests.** 74 more than before in five spec files, 886 in all: the real controller with the real executor in `live.spec.ts`, the production signer with a stand-in that reads before it asks the wallet in `signer.spec.ts`, the controller on the shipped ledger in `controller-order-ledger.spec.ts`, and the campaign start in `controller-campaign-start.spec.ts`. 51 errors were planted in the executor and the scheduler, and each is caught by at least one test. Four passed at first and got a test: the first look moved behind the Smart quote check, no look in the tick's quiet Smart branch, a tick that flags a bot the user just paused, and a session pause without its second try.
- **Independent review.** A fifth reviewer ran every step of the executor against a sleep, Pause, Stop, a lost connection and a fault, for both kinds of bot, and used the real SDK for the signature. No order was sent after a run had ended, at any step. It found the missing reason, the SDK's own reads, the forgotten pause and the pause that was saved with one try, all above, and three smaller points that are listed as limits.
  - **Run again on the final code.** With the real SDK the wallet is no longer asked when the run ends during the SDK's reads (before: once in each of two cases). Of 123 presses of Pause with random storage delays none is stored as a session pause (before: 16, and 12 on the code of 23 December). With one or two failed storage writes after a sleep the bot ends `paused` (before: `running` or `attention`).
  - **One probe cannot see the fix.** The step-by-step probe replaces the production signer with its own stand-in, which asks the wallet without the new look. Its 16 failing cases are unchanged for that reason.

### Faults that a sleep does not explain

Later on 24 December the owner sent the remaining open points to the second model again. It was asked a third time, with copies of the named files only, about eight decisions. Its counterexamples were checked in the code first. Its advice was followed except on one point: it advised that a start that is refused for a silence should record the silence. Automatic continuation tries again every 30 seconds, so the bots would then be continued and paused again about once a minute for as long as a chain produces no final block. That is left as a documented limit. Everything below is uncommitted, and [bots-order-recovery.md](../../bots-order-recovery.md) describes it in full.

- **Faults are kept.** The executor now marks failures that a sleep cannot explain: a goal result or loss limit that cannot be stored, a step of the order that the ledger cannot take, a wallet answer that does not fit the order. They are stored also when the run has ended, in one ledger transaction that keeps a pause by the user and a stop. Ordinary failures before sending are still dropped when the run has ended.
- **The executor tells the scheduler what it stored.** The scheduler used to guess that from the stored status. It could attach an unrelated error to a flag that something else had set.
- **A release that fails once is tried again.** If the order is still open after two tries, the bot is flagged and the order stays reserved. Before, one failed write could leave a paused bot with a reserved order and no message.
- **A check that rejects a sent order is recorded at once,** for the order's owner. Before, it waited for the owner's next turn and could be lost.
- **Starts.** A second start of a bot that already runs in this tab is refused before anything is touched. A Pause or Stop that arrives while a start waits behind another order now refuses that start. A successful start no longer counts as a sign of life.
- **Campaigns.** The start reads the campaign once more before its bots enter the scheduler, and takes the grant back with a second try. A tab that pauses a stored campaign at start-up tells the other tabs. A campaign's bots no longer show buttons of their own, and Pause on such a bot is refused before its session ends.
- **A warning when nothing moves.** If a tick completes no step for three minutes, the Bots page says so. It only warns.

**Independent review.** A sixth reviewer read the change and ran its own probes in memory. It found no path that releases or settles an order whose sending may have begun. It found one regression: a single failed storage read during an order check was taken for a rejection of the order and flagged a healthy bot, which then no longer continued by itself. That is fixed: such a read gives no answer and the check is made again. Three narrower gaps were closed too: a fault that the executor's one write could not store, a fault lost when a pause was stored just before the save, and a start that stored `running` over a record that was flagged while the start waited. A fault about an order that another tab finished meanwhile is no longer reported. Two points that the reviewer named are left as limits: a fault flags a bot that its campaign or a completed goal paused, and a pause stored by another tab can still be overwritten when an ordinary failure flags a run that stands.

### Another tab, and a ledger that fails for a moment

Later on 24 December the owner again said to put open questions to the second model. It was asked a fourth time, in three parts, each with copies of the named files only: about the limits that were still open, for a review of the whole change before a release, and for advice on the owner's decisions. Its logs show commands inside its own folders only, and its counterexamples were checked in the code before anything was changed. Everything below is uncommitted, and [bots-order-recovery.md](../../bots-order-recovery.md) describes it in full.

**The review named three blockers. All three were confirmed in the code and are fixed.**

- **A start could store `running` over a Pause, a Stop or a flag that another tab stored while the wallet was asked.** Only Smart bots were compared. The ledger now compares, inside the transaction that allocates, the record it holds with the one that was read before the wallet was asked.
- **Continue could restore a run over a Pause that another tab stored during the reconciliation.** Start and Continue now compare the record they read first with the one they read after it.
- **An order that the scan found was booked without a second look at finality.** A node reached by a reconnect during the scan could make the app book a fill from a block that was not final there. A found order is now settled only after the finalized head, read again, is at or above its block and names the same hash.

Its advice on the owner's decisions is recorded as advice in the [Smart viability report](../smart-viability/README.md). Nothing was changed on the strength of it.

Also changed in the same work:

- **A pause is one ledger transaction.** It decides against the record as it is stored at that moment and writes only the status and one log entry. A session pause that arrives just after a Pause from another tab changes nothing; before, it made the run count as interrupted, and the bot continued by itself.
- **Who paused a bot survives a clock that was set back and a full log.** A new status entry is dated after the latest one, and every writer that cuts the log keeps the newest status entry.
- **An ordinary failure flags only a record that is still `running`,** in one transaction. A pause, a stop or a flag that another tab stored meanwhile stays.
- **The wait for a sent order.** A refused send is stored as an unresolved transaction, because the order may have reached a node all the same. A fill that is booked while the send fails stands. A receipt read that the node does not answer no longer flags the bot.
- **A campaign start** is refused when the browser goes offline or the page is closing on the way.
- **The minimum output.** A new test compares the policy check with the chain library's own value for 3,000 seeded amounts. The formula of the last commit would refuse 2,988 of them (finding 3).

**First independent review.** A seventh reviewer read the three packages and ran its own tests in memory. It found no way to send one order twice and no way to release or settle an order that may still be included. It did find ways to lose a decision or to stop a healthy bot when the ledger or the node fails for a moment, most of them older than this work. All of these are fixed:

| Found                                                                                                        | Now                                                                                                    |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Pause or Stop whose write failed twice left the record `running`; the bot was continued and sent an order    | The tab remembers the decision, does not continue the bot by itself, and tries again to store it       |
| A failure was lost when the next read of the record failed; every run of the tab ended and the bot continued | The bot is flagged without that read; the other runs stay; a flag that cannot be stored is remembered  |
| One failed read of the bot list ended every run of the tab                                                   | The bot's turn ends for that tick. Only three failures over at least 30 seconds are reported           |
| One failed read next to an open order flagged a healthy bot for good                                         | The same rule, also right after an order was handed over                                               |
| A start created a bot again that another tab had deleted                                                     | Refused before the wallet is asked                                                                     |
| A start ran with an old, higher trade limit and replaced the lower one that another tab had saved            | Refused in three places: before the reconciliation ends, before the wallet is asked, and in the ledger |
| A start dropped a reason that was logged while the wallet was asked                                          | A continued run keeps the stored log                                                                   |
| A node that was briefly behind, or had a header without its block, flagged a healthy bot                     | Both answers mean "not known". Neither can count towards the proof that an order expired               |
| One failed write of a verified receipt ended the run                                                         | The order stays open while it is still in the ledger, and the next check books it                      |
| The tick's own pause had one try; Pause reported an error although the pause was stored                      | A second try; no error                                                                                 |

The reads right after an order was handed over needed the most care, because the order may have been sent. The scheduler now notes the trade count from before the order and waits, as it does for an order that is not final. Tests fail each of these reads in turn for a recurring purchase and for a Smart bot; no second order follows from one signal.

**Second independent review.** An eighth reviewer attacked the changes that the first review led to, above all the reads right after an order was handed over. It found no second order from them, also not in 2,000 random runs of the real scheduler on the shipped ledger, with reads and writes that fail, sleep, Pause, Stop and starts at random moments: 12,082 orders were handed over and none broke a rule. It did find six other things, two of which those changes had made. All six are fixed:

| Found                                                                                                                                                                      | Now                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A campaign that was paused and resumed let a member buy twice inside one interval, because the pause kept the old cooldown bookkeeping. Older than this work               | The pause, the close and the start of a campaign clear it, and the cooldown comes from the ledger                 |
| One failed read after a Smart bot's hourly close was used up: no order for the rest of that hour, also for the sale of a held lot, and nothing shown. New with the changes | The read is tried again at once. A second failure flags the bot                                                   |
| The same read after a paid AI answer: the request was repeated at the next tick and the usage was lost. New with the changes                                               | The same second try. Usage and evaluation time are stored as soon as the read answers                             |
| An automatic start could take a fault off the tab's list while that fault was still being stored, and the bot ran on                                                       | An automatic start is refused for a listed bot, and a fault that cannot be stored ends a run that began meanwhile |
| A bot deleted in another tab ended every run of this tab. Older than this work                                                                                             | Only its own run ends                                                                                             |
| A start that worked was reported as failed when its last refresh of the page failed once. Older than this work                                                             | No error. The page keeps its list until the next tick                                                             |

The reviewer also planted errors of its own. Six of them failed no test although the code was right, and each has a test now. One more point was made consistent: a fill found by a tick without a block number, which the reviewer could not reach through the shipped wiring. Left as limits: a ledger that fails at exactly the same read in every tick is never reported, which the reviewer produced only with a constructed pattern, while failures at random were noticed; one failed ledger read inside the executor, before anything is sent, still flags the bot; and a live bot's repeated "no signal" line keeps the time it first appeared, which the last commit does too.

**No third review followed these last fixes.** The orchestrator read them and ran the reviewer's own cases again from its unchanged files, with the results in the table. It also ran 600 more random runs on the final code: 3,716 orders were handed over and none broke a rule.

### A second release review, and the three parts together

Still on 24 December the owner said once more to put open questions to the second model. It was asked a fifth time, again in three parts, each with copies of the named files only: for a second review of the whole change before a release, about the eight points that the work above had left open, and for advice on the owner's decisions. Its logs show commands inside its own folders only, and each of its counterexamples was checked in the code before anything was changed. Everything below is uncommitted, and [bots-order-recovery.md](../../bots-order-recovery.md) describes it in full.

**The second review.** Of the three blockers of its first review it called two resolved and the second look at finality partly resolved. It named four new blockers. Three were confirmed in the code and are fixed. The fourth is a boundary, which is now written down:

| Found                                                                                                                                                                                                                           | Now                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| A bot that asks an AI provider could buy again right after a purchase that became final late, when the tick had no block number. The provider's answer replaces the waiting time that the engine keeps for every other strategy | Without a block clock, a live AI bot waits one interval from the fill time in the ledger before the provider is asked                             |
| A goal's loss limit that was seen once was dropped when the next read of the ledger failed                                                                                                                                      | That read is tried again at once. If it fails twice and the price ends the goal, the bot is flagged and orders nothing                            |
| The second look at finality asked its two questions one after the other, so two nodes that answered in turn could each be right about a different chain                                                                         | The node that names the order's block must also name the finalized head at the head's own height                                                  |
| A Pause that another tab stores after the signing part's last look at the record does not stop that order                                                                                                                       | Not changed. The last look comes right after the order is marked as sent, and the order can be taken back until sending begins. Listed as a limit |

It named nine further findings. Seven were confirmed and are fixed, with two more from its answer on the open points:

| Found                                                                                                                                                                                        | Now                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Storing the cost of a paid AI answer saved the whole record. That could replace a Pause, a Stop or a deletion that another tab stored meanwhile, and two saves could lose each other's count | The cost is added by a ledger transaction that writes nothing else, and every save keeps the larger stored counters |
| A delayed strategy suggestion, or the late save of a turn, created a deleted live bot again as `running`                                                                                     | The ledger creates a missing record only as `idle` or `stopped`                                                     |
| The end of one bot's run gave the account's browser lock back while a second bot of that account was being started, so two tabs could sign for one account                                   | The lock is kept while a start or a check of open orders is in progress                                             |
| The 90-second limit ended the wait while a refused send was being judged, and the refusal was never reported                                                                                 | The ledger read that judges it decides                                                                              |
| A rejected order that could not be stored was forgotten by the next check, and one that automatic continuation met was lost                                                                  | Kept while the order is open, and handled as in a turn                                                              |
| A Continue by hand took a newer fault off the tab's list, and the bot ran on without a flag                                                                                                  | Only the fault that was held when the start began is replaced                                                       |
| After an evaluation by a tick without a block number, the old block still set the time of the next evaluation                                                                                | That block is dropped                                                                                               |

Two findings were left as they are, and the page above describes both: the wallet app is not compared when a run is authorized again, and a Pause during the nonce read of a built-in key is caught by the last look before sending.

**The eight open points.** It advised to change five now, to leave two documented and to leave one to the owner. The five: a ledger that fails at the same read in every tick now shows the no-progress warning; one failed ledger read inside the signing part is tried again; a live bot's repeated "no signal" line shows its latest time; the cost of an AI answer, as above; and the three parts were run together, as below. Left documented: a start by hand that falls into the moment a fault is being stored, and two older checks that newer ones repeat. For the owner: a decision that the tab holds because it could not be stored is lost by a reload, and keeping it needs a new stored field.

One more fault was found by the engineers on the way. A database connection that the browser had closed made every later read and write of the tab fail until the page was reloaded. The ledger now opens a new connection.

**The three parts together.** Until now the scheduler, the signing part and the ledger had each been tested against stand-ins of the other two. A new spec, `order-flow-together.spec.ts`, runs the three real parts together, with the real receipt scan, account lock and order preparation, and with stand-ins for the wallet, the chain, the AI provider, the clock and the browser's database. Its 20 tests cover nine cases that cross the parts, among them a paid answer followed by a failed read, a Smart order that is declined after signing, a receipt that cannot be booked, two bots on one account, a deleted bot, and a goal's limit that is seen once. They found no defect. Of 30 errors planted in the three parts, 28 made a case fail, and the ledger stops the other two by itself. In a probe the spec's author saw a bot stand still for ten minutes while another bot's start waited for the wallet, with nothing shown. The no-progress warning now covers that as well.

**Third independent review.** A ninth reviewer attacked the changes. It made 2,000 random runs of the real scheduler on the shipped ledger, with failing reads and writes, sleeps, clicks, and pauses and stops stored by another tab: 17,250 orders were handed over, and it found no second order inside a waiting time, no order after a stored pause or stop, no replaced pause and no double booking. The code from before this round broke a rule in 75 of 150 calm runs. It did find four things that the changes had got wrong, and three older gaps. All seven are fixed:

| Found                                                                                                                                                                                                                                               | Now                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| The new warning for an unread ledger never showed when ticks carry block numbers, as they do in the app, because the evaluation's block was noted before the read that failed. The engineer's test had ticked without a block. New with the changes | The block is noted after the turn's last read that can end it without a word                              |
| A refused send whose judging read never answers stopped the bot's turn for good. New with the changes                                                                                                                                               | The read ends after 10 seconds, and the refusal stands                                                    |
| Two failed reads within two seconds flagged a healthy bot with a goal. New with the changes                                                                                                                                                         | Only when the price that was seen ends the goal. Otherwise the turn ends, and the next one observes again |
| A kept rejection was raised although the same check had just booked its order, which refused one automatic start. New with the changes                                                                                                              | Dropped once the order is finished                                                                        |
| The cost of a paid answer was lost when a paper bot's failure was saved after three failed tries, and a suggestion's cost had one try                                                                                                               | The cost goes along with the saved record. Two tries                                                      |
| A late save undid a Stop that another tab had followed with a reset, and an order went out. Older than this work                                                                                                                                    | The ledger refuses a save that would turn an idle live record, or a paper record, into a live run         |
| A bot that had waited behind another bot's order asked its AI provider again 6 seconds after a request that had waited 54. Older than this work                                                                                                     | A bot that asks a provider counts its interval from its own evaluation                                    |

The ledger's engineer found the paper half of the sixth row, and one more thing with it: after that refusal the failed turn flagged the paper run that the other tab had started. A failed turn now flags only the run that it belonged to. The reviewer also planted 56 errors. Two of them failed no test although the code was right, and each has a test now.

**The check of those fixes.** The same reviewer then checked the fixes on the final files. It ran its earlier cases again, attacked each fix, made 2,200 more random runs and planted 40 errors. No rule was broken in 16,533 orders handed over, once it had corrected its own stand-in for the wallet's start, and every planted error fails a test. Its verdict: the fixes hold, with no regression and nothing that costs live money. It named six small points. None was changed, and all are limits in the page above:

- The cost of a paid answer is still lost when the ledger refuses it three times and then stores the flag.
- The late save of a paper bot's turn can undo a Pause, a Stop or an edit from another tab. Paper only, and the same before this work.
- A paper bot with a drawdown goal can stand still without the warning when its last read before a fill keeps failing.
- Two failed reads of about three seconds each still flag a bot with a goal, because the price is too old by then.
- A bot that asks an AI provider can ask early when many blocks arrive at once, because the block clock counts blocks.
- A start that is already waiting restores a name that another tab changed.

Also left as limits, all listed in the page above: the Pause from another tab after the last look; a ledger that never answers, which stops the tab's bots behind the warning; a deleted bot that comes back without a run; an older copy that replaces the settings of a stopped bot; another tab's newer live run that can still be flagged in three cases, which needs an identifier of the run in the ledger; a provider that is asked again too early after Pause and Continue; and a connection that alternates between a fork and the main chain at exactly the reads of the second look.

### A third release review, and two windows

On 25 December the second model reviewed the code a third time, now as it stands in the local commit `6a1450766`, and answered twelve points that the work above had left open. It ran nothing. Each claim was first shown by a failing test, or left alone where no test could show it. Commit `8952dcbaa` contains the changes described in [bots-order-recovery.md](../../bots-order-recovery.md).

**The third review.** It named five blockers. All five were reproduced and are fixed:

| Found                                                                                                                                                                                            | Now                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| A Continue of a live bot with a loss limit dropped a higher value that the start itself had just seen. The limit was then measured from the older, lower peak, with no failure and no second tab | The ledger keeps the higher of the two peaks when a start continues the same run of the goal                                             |
| A Continue that was waiting for a price brought a run back after another window had stopped the bot and reset its goal                                                                           | Every start names the run that it read. The executor and the ledger refuse a record that is idle, reset, or another run                  |
| A new peak was dropped when the two reads after it failed, and the bot could buy again below its loss limit                                                                                      | The tab keeps the peak and brings it back at the next check of the same run of the goal                                                  |
| An automatic start that saw the goal end and could not store that forgot it. The next automatic start at a better price continued the bot                                                        | The end is held in the tab and stored before anything is continued                                                                       |
| A paper bot that asks a paid AI provider came back after a Stop in another window, and went on making paid requests                                                                              | The start and every save of a paper bot name the state they expect to find. The ledger writes nothing when another tab has decided since |

It named eight further findings and answered the twelve open points. Changed with the blockers: a late save no longer sets the time of the last evaluation back, for any strategy; two checks of one account's open orders no longer publish over each other; the cost of a paid answer is written together with the fault that follows it; a start also compares the name and the AI settings; the executor's fallback no longer flags a paper record; and the read of the bot list after the signature is tried twice. Left as documented limits: a paper answer that arrives late in a new live run, a suggestion that is paid for while another cost is being stored, the wallet app of a reviewed Smart start, a Pause that another tab stores just before the wallet's prompt, and the account's lock while a prompt is open. One finding and one open point need an identifier of the run in the stored record, which is the owner's decision.

**Five independent reviews** of that work followed: three by fresh agents of this session and two by another session's. They found no order that should not have gone out. They did find that two of the blockers were closed for one path only, and one older fault that can cost money:

| Found                                                                                                                                                                       | Now                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| The kept peak was still lost when the write after it failed, and at a paper start                                                                                           | Kept on every path that sees a price                                                                                      |
| The end of a goal was held only when a start saw it, not when a turn did                                                                                                    | Held in a turn as well, for live and paper bots                                                                           |
| The ledger undid the end of a goal, or lowered a peak, that another tab had stored while a start was under way                                                              | The ledger refuses a start whose goal has ended meanwhile, and keeps the higher peak                                      |
| A page that still showed a bot as paper, or with a lower order limit, started it live with the settings that another window had saved. Older than this work, and real money | A start by hand compares what the page shows with the stored bot, and refuses when the mode or a reviewed setting differs |
| A tab went on asking the AI provider that it was connected to after another window had named another provider, model or endpoint                                            | The connection is compared with the stored bot before every question                                                      |
| A paper start stored its older copy over an edit that another window had saved                                                                                              | It reads the bot once more right before its save                                                                          |
| An edit was reported as saved although another window had just started the bot                                                                                              | An edit names the state that it read, and the ledger refuses it                                                           |
| An unreadable ledger was taken for another tab's decision, and a paper bot's failure was dropped without a word                                                             | Only a record that was read and shows another decision counts                                                             |

**The check of those fixes.** Two fresh reviewers, one for the scheduler and one for the ledger with the three files together, and a reviewer of the other session checked the second set of fixes. None found a blocker, and none found a legitimate action that the fixes had broken. They did find more. What follows was closed in a last step, and the rest is among the limits at the end of this section:

| Found                                                                                                                                                                                                                         | Now                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Autopilot's review shows a copy of the bot. After an edit in another window a user could read "1 per trade" there and confirm 9: at once when the page had read its list again, or at the second press. Older, real money | A resumed review is compared with the page's list at the press. A press whose figures differ is refused, nothing is signed, and the review then shows the bot as the list has it |
| The same for a first start whose first press the wallet refused: the second press authorized limits that another window had raised                                                                                            | A first start compares the draft of its review with the stored bot                                                                                                               |
| The page reads its list again at the end of every tick. That read could end in the middle of a start and hide the difference                                                                                                  | What the page shows is taken at the press, before the start reads anything                                                                                                       |
| A Continue by hand at a better price dropped the end of a goal that was still waiting to be stored, and a live bot went on trading past its loss limit                                                                        | A start by hand stores the held end first, and the stored record decides                                                                                                         |
| A consent that was ticked stayed ticked when the limits under it changed                                                                                                                                                      | It is cleared when a reviewed setting of that bot changes                                                                                                                        |
| "Reset goal period" gave up a run of the goal that another window had begun and that this page had never shown                                                                                                                | The reset compares the run that the page shows with the stored one                                                                                                               |
| A paper bot whose goal had ended continued by itself after an edit of that goal                                                                                                                                               | Such an edit stops the bot first                                                                                                                                                 |
| An edit that the ledger refused still cost the tab its AI connection, and a strategy suggestion compared the connection before a slow read of prices and not after                                                            | The connection is given up once the edit is stored, and compared after the prices                                                                                                |
| After a refusal the page kept its old list, so the next press was refused again or the message did not fit                                                                                                                    | Every refused start by hand, edit or reset reads the list again                                                                                                                  |

**The check of the last step.** One more fresh reviewer attacked that step, with 40 planted errors of its own and 950 random runs of two windows, both pages and the real Autopilot. It found no start by hand that runs with another limit, amount, pair or mode than the page showed at the press, no order over a limit that was consented to, no ended goal that was revived and no lock. It did find one fault that the step itself had made, and two older gaps:

| Found                                                                                                                                                                                                          | Now                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| The edit of a goal that has ended stops the paper bot first. A run that another window began right after that stop got the edited settings and a new goal period. New with the last step, paper only, no money | After the stop the bot is read again, and the edit is refused when it has to be stopped first                               |
| A Continue went on until a later end than the page showed, after another window had stopped the bot and started it again: up to one session length longer, with the limits that were shown. Older, live too    | A Continue compares the end that the page showed at the press with the stored one, and the consent is cleared when it moves |
| The consent dialog does not show the goal or the rule of a bot. When another window changes one of them, the tick is cleared and the dialog looks as before. Older                                             | Left for the owner, since it changes a page that other work shares. It is listed as a limit                                 |

The same reviewer then tried to break the two fixes, with 22 more planted errors and 1,100 more random runs. In 400 of them one window replaces a run while the other presses Continue within seconds; without the new comparison 24 of 40 such runs fail, and with it none does. Both fixes hold: no Continue went on until another end than the page showed, a Continue is refused at most once after a change elsewhere, and an automatic continuation is not compared. Three smaller things were found and left as limits: that edit still stops a paper run that another window begins between the edit's first read and its stop, which needs a slow ledger in that moment and a change of the ledger to close; the Autopilot's review names a 24-hour session whatever length the bot stores; and the dialog of a Continue prints an empty end as a date after a Stop in another window.

Left as limits, all listed in the page above: a refusal names only the session and does not say which setting changed, because no new text was added; one refusal that the user did nothing for, in five cases; the consent dialog without the goal and the rule; the settings form of the Bots page, which can be older than the list and whose Save then stores its old values; a held end that the ledger refuses, which is tried again at every check; a no-progress warning that can come up to 50 seconds early after a Pause in the middle of a turn; the three things in the paragraph above; a paper start that stores over an edit made in the same moment in one remaining case; a tab that connects to a provider with settings that another window replaces in that moment; no account lock in a browser without Web Locks; a Stop that is answered "busy" while another window's first Start waits for the wallet; a held decision that a reload loses, and a held end or pause that is stored over a run that another tab began, both of which need new stored fields.

## How the results were checked

- **Two independent reviews**, each with its own reader of the chains. Tests a to d: 0 differences in 1,779 comparisons with the nine chains kept from runs 1 to 3 of a, c and d, and fresh runs gave the same results. Test e: the 18 kept chains that were read all match, one kept chain was not read, and a rebuilt bundle was identical.
- **Runs 4 to 6** of a, c and d were added after the first review asked for more lengths, a block full by weight and birth blocks at the edges of the era. A third reader, written by the orchestrator, found no difference to their nine chains in 1,629 comparisons. It also read two chains of test e again, one never included and one included late, with the same result.
- **Runs 4 to 6 of b** were made last by the orchestrator, with the final script, because the first three chains of b had not been kept. All 11 steps came out as before, and the reader confirmed them on the three chains.
- **Unit tests** of the scripts: 105 in ten files pass. The first reviewer planted 24 errors and the tests caught 23. The missing test was added. The author then planted 25, and all were caught.
- ESLint and Prettier are clean on the 46 new TypeScript files. A type check of these files reports nothing in them. It still reports 824 older problems in app files that they import.
- **The fix for finding 1.** The ten spec files that use the controller pass, 1,007 tests. ESLint and Prettier are clean on the three changed code files, and a type check reports nothing in them. The orchestrator read two of the five new chains with its own reader: the released orders are in no block, and the accounts match the evidence. An independent reviewer then attacked the fix (finding 4). Two wrong variants it planted passed the tests at first, and a third one about goal bots had never been covered. A case was added for each.
- **The fix for the stale flag.** Thirteen spec files of the bots pass, 1,315 tests. ESLint and Prettier are clean on the three changed code files, and a type check reports nothing in them. A second independent reviewer attacked it, and the orchestrator ran that reviewer's 82 cases again with the same results (finding 4).
- **The sleep check.** The same thirteen spec files pass, 1,333 tests. ESLint and Prettier are clean on the five changed code files, and a type check reports nothing in them. A third independent reviewer attacked the first version of the check and then confirmed the final one. The orchestrator ran that reviewer's six probe files again on the final code, 213 cases. They pass, and the recorded results differ from the reviewer's only where the first look was meant to change them.
- **The run-ended question.** Eighteen spec files pass, 1,505 tests: the fifteen below, the signer and campaign specs, and the new campaign-start spec. ESLint and Prettier are clean on the seven changed files, and a type check reports nothing in them. The orchestrator ran the fifth reviewer's six probe files again on a copy of the final code and compared the records with the reviewer's.
- **The executor's looks.** Fifteen spec files pass, 1,409 tests: the thirteen above and the two goal-bot specs that call the executor. ESLint and Prettier are clean on the five changed code files, and a type check reports nothing in them. A fourth independent reviewer attacked the change. The orchestrator ran its four probe files again on the final code, 65 tests, and tabulated the records itself: 804 staged sleeps, 360 of them before the signature, none signed.
- **Faults that a sleep does not explain.** Thirty spec files of the bots pass on the final code, 2,335 tests, and the three translation checks pass. ESLint and Prettier are clean on the changed files, except one line of `BotAutopilot.vue` that the last commit already has in that form. A type check of the changed files reports nothing on the lines that changed. Planted errors, each caught by at least one test: 97 in the executor and 89 in the scheduler, run by the engineers on the final code; 43 on the page, run again by the orchestrator, and 42 more for the page's second part, run by its engineer before the review's fixes, which did not touch the page; and 42 of the earlier rounds, run again by the orchestrator on the final code after their anchors were moved to it. The guard was preloaded in every run, and its logs show no read of protected data.
- **Another tab, and a ledger that fails for a moment.** Thirty-three spec files of the bots pass on the final code, 2,923 tests, and the translation checks pass, 13 tests in four files. ESLint and Prettier are clean on the 15 changed code and spec files, and a type check reports nothing in them. Planted errors, run by the engineers on their final files: 57 in the ledger, 109 in the executor and 178 in the scheduler. All are caught except two in the ledger and seven in the scheduler. By the engineers' reading none of the nine can lead to an order or lose a decision, and the second reviewer came to the same result for the two it looked at. Three of them are the single clears of a campaign's cooldown bookkeeping: each is caught together with the clear at the start. The scheduler's large run overlapped with its engineer's last edits to two spec files, and only seven of its errors were repeated afterwards. The orchestrator's runs on the scheduler were all made on the final files. It ran 33 of the engineers' errors again as a sample, and all were caught. It ran the second reviewer's ten: nine are caught, and one no longer changes what the code does. And it ran the earlier rounds' errors that still fit the code, 191 in all: 188 are caught, and the other three each remove a check that a newer check beside it repeats. Its runs on the executor and the ledger were made before the last fixes, which changed neither file. The guard was preloaded in every run, and its logs show no read of protected data.
- **A second release review, and the three parts together.** Thirty-nine spec files of the bots pass on the final code, 3,426 tests, with the new spec of the three parts among them. The translation checks pass, 13 tests in four files, and so do the ten spec files of the chain scripts, 106 tests. ESLint and Prettier are clean on the 14 changed code and spec files, and a type check reports nothing in them. Planted errors, run by the engineers on their final files: 9 of 9 caught in the executor's last change, 18 of 18 in the ledger's, 36 of 37 in the scheduler's, where the one left changes nothing that can be observed, and 28 of 30 in the three parts together. The reviewer planted 56 in its review and 40 in its check, as described above. The orchestrator planted 17 of the engineers' errors again on the final files, and each fails a test. It also ran the eighth reviewer's cases again from that reviewer's unchanged files: all 44 pass, three of them only with a longer time limit on a busy machine, and 600 more random runs handed over 3,957 orders and broke no rule.
- **A third release review, and two windows.** Forty-five spec files of the bots pass on the final code, 4,656 tests. The translation checks pass, 13 tests in four files, and so do the 13 spec files of the chain scripts, 125 tests. ESLint and Prettier are clean on the 14 changed code and spec files. A type check of twelve of them reports nothing on the lines that changed: it lists the 793 older problems in files that they import, and 8 in older lines of `useAutopilot.spec.ts`. Planted errors, each alone, against the repository's tests. By the authors on their final files, from their own reports: 37 of 37 caught in the ledger's first change and 25 of 25 in its second, 62 of 62 in the executor's, 68 of 68 in the scheduler's first, and 30 of 30 in the Autopilot's. The second set of scheduler fixes, the page and the last two fixes were written by the orchestrator, which planted 51 errors before the last review, with 47 caught, and 11 for the last two fixes, all caught. By the reviewers: the first five planted 157 and the tests caught 128; the three of the second set planted 106 (44, 26 and 36) and the tests caught 78; the last one planted 62 in two passes and the tests caught 37. Thirteen of the 14 that had got through the scheduler's second review are caught now, most of them by tests that a separate engineer wrote; the last one only moves the no-progress warning and is listed as a limit. Three of the ledger reviewer's ten got a test, and by its reading the other seven cannot be reached or change nothing. Of the last reviewer's 25, 21 have a test now, and by its reading the other four cost a user nothing. Three of the orchestrator's four got a test, and the fourth changes nothing, because a later check repeats it. Every test that was added for a planted error was run with that error and fails with it. Random runs by the reviewers on the final code of their step: 950 and then 1,100 runs of two windows with both pages and the real Autopilot by the last reviewer, and 720 by a reviewer of the other session before the last step, one of which lost an edit to a goal reset in the same second, a listed limit. The four Smart runs on a private chain were not repeated by this work. The session that owns them repeated them on these files on 25 December and reports that all four passed; its account is under "On a private chain" in [the report on the pairs](../smart-pairs/README.md). This work did not check that result.

### Two Chromium windows on 26 December

Two pages shared a browser profile, IndexedDB and Web Locks. The harness supplied prices, orders
and AI replies locally. It exercised the controller without a wallet, chain or live service.
On the code in `8952dcbaa` the ledger passed 254 checks, including 6,000 simultaneous operations
in pairs. The separate randomized run covered 400 seeds and 16,000 steps. The harness counted
eight occurrences of documented limits separately. In particular, a paper Start can still
overwrite a simultaneous edit after its last read. These checks do not establish that every edit survives.

One scripted case reproduced an older fault even though the original harness counted that
reproduction as a pass. After the other page switched a paused paper bot to live and back, a stale
Continue restarted it. An AI bot made three simulated provider requests in three minutes. The same
case reproduced against the production bot sources from tree `79583202f000`. Clearing the deadline
on a mode change and rejecting Continue on closed records stopped those requests. A new Start worked.
Each corrected source passed all 32 focused browser checks. The combined branch also passed 712 checks
across 95 scenarios. The larger randomized run preceded this correction.

## Not tested

- Several validators, forks and a finality stall.
- Inclusion in the very last block of the era through the app. The plain test a covers that block.
- A private chain connected to a real browser with its storage, hidden tabs, sleep and a late wallet approval.
- The reload run with the fix for finding 1.
- A wallet prompt that stays open, on a chain or in a browser. The reviewer's unit test with the real executor is the only run.
- The stored faults, the start rules, the no-progress warning and the campaign note, on a chain or in a browser. The new messages were translated by a model and not reviewed.
- The fix for the stale flag, the sleep checks in the scheduler and the executor, and the run-ended question, on a chain or in a browser. Unit tests with the real executor are the only runs. No real computer was put to sleep, and no real IndexedDB or wallet extension was used.
- The work under [Another tab, and a ledger that fails for a moment](#another-tab-and-a-ledger-that-fails-for-a-moment), on a chain or in a browser. Unit tests are the only runs. No two real tabs, no real IndexedDB failure and no node that lags or forks were used, and the campaign's cooldown was tested with stand-ins for the ledger and the executor.
- The work under [A second release review, and the three parts together](#a-second-release-review-and-the-three-parts-together), on a chain or in a browser. Unit tests are the only runs. The closed database connection, the account's lock between two tabs and the 10-second limit were not tried in a browser, and the new spec's second tab only writes to the ledger.
- The work under [A third release review, and two windows](#a-third-release-review-and-two-windows), on a chain or in a browser. Unit tests are the only runs. "Another window" is a second scheduler on the same in-memory ledger. No two real windows, no real IndexedDB, no wallet and no extension were used, and some of the tests ran without the lock between windows. The consent dialog and the Autopilot's review were rendered in tests only.
- How long a ban lasts when the order is sent again.
- Costs of batches on mainnet's routes.
- How often orders are late on mainnet. The tests show what happens then, and not how often.

## Things to know about the evidence

- Each file in [evidence](evidence/) records one run: chain, node, steps, expected and observed values, checks and verdict. A step that differs from the plan is `deviates`. `falsified` is true only for the plan's own conditions.
- `c-run1` to `c-run6` are `falsified` because of the tips. All other files are not.
- The chains themselves were kept in a scratch folder that does not last. Three chains of the reload run and the first three of b were deleted before a review could read them.
- Thirteen files of test e were written again after their runs, to add notes that explain a measurement. Their author says nothing else changed. No earlier copy exists, but the review compared the final files with the chains.
- `e-never-included-1-head` is incomplete on purpose: the app refused the order (finding 3).
- The five files made with the fix name commit `bd22c4f6f`, because two commits from other work arrived on the branch in between. Each file lists the hash of every bundled source, so the code that ran can be checked.
- While the chain script's safety was tested, one connection attempt left this computer for a reserved test address, and one local discovery packet was sent. No node was running. The nodes accept WebSocket connections from any web page, so they must not run longer than needed and must never hold a real key.
- ESLint lists the folders of the whole project when it checks a file. The access logs of its runs therefore name a folder that the Smart research protects. No file in it was opened, and the guard leaves protected names out of such listings.
