# Live bot orders: late, expired and declined

A live bot keeps at most one unresolved order per account and network. This page says what happens to
that order after it is signed, and when its reservation is released. It covers ordinary live bots.
Exact-goal bots settle through [their own runtime](bots-goal-recovery.md) and are not changed by this.

Nothing here was tested on a chain. See [What is not verified](#what-is-not-verified) and
[Known limits](#known-limits).

## Outcomes after signing

| Outcome                   | What the chain shows                                 | Ledger                                 | Session                         |
| ------------------------- | ---------------------------------------------------- | -------------------------------------- | ------------------------------- |
| Final in time             | A finalized receipt within 90 seconds                | Settled from the receipt               | Continues                       |
| Declined before sending   | Nothing was sent                                     | Released. No fee, no trade             | Smart continues. Others end     |
| Sent and late             | No finalized receipt after 90 seconds                | Stays `submitted` and reserved         | Continues and waits             |
| Late but final            | A finalized receipt, found later                     | Settled from the receipt, with its fee | Continues                       |
| Expired                   | Final past the order's era, and no block contains it | Released. No fee, no trade             | Continues                       |
| Unresolved for 30 minutes | Neither a receipt nor a proof of expiry              | Stays reserved                         | Ends, bot goes to `attention`   |
| Rejected by a check       | A receipt or ledger record that fails verification   | Stays reserved                         | Ends, owner goes to `attention` |

A release without a receipt never moves a balance. Holdings, fees paid, the trade count and the open
position stay as they were. Only a finalized receipt changes them.

The activity list shows `bots.events.quoteSkipped` for a declined Smart order,
`bots.events.orderPending` while a sent order is awaited, and `bots.events.orderExpired` for an expired
one. On a paused bot these are written as `hold` entries, so they never hide the user's pause.

## Declined before sending

After signing, the executor asks for a fresh quote and runs the strategy again. If the answer no longer
supports the signed order, the order is not sent. The checks are as strict as before. Only their
consequence changed, and only for Smart: the session used to end, and now the reserved order is released
and the bot goes on.

These checks decline a Smart order:

- the strategy no longer accepts the prepared quote just before signing;
- the signed fee makes the trade fail the strategy;
- for a partial sale, the fresh full-position plan would pick a different amount;
- the fresh quote fails the Smart quote policy;
- the fresh quote's minimum output is below the signed minimum;
- the strategy no longer accepts the fresh quote, with or without the signed fee.

Smart makes one attempt per reviewed hourly close, so a declined order is tried again at the next close
at the earliest.

Other strategies end the session at the same checks, as they always did. They would retry at every
evaluation, which can be seconds apart, and an external wallet would be asked to sign each time.

Every other failure after signing still ends the session for all strategies: a changed chain or account,
an expired prepared intent, a fee above the reserved budget, missing funds, a failed quote read. If a
declined order cannot be released, the session ends as well.

## Waiting for a sent order

`execute` watches a sent order for `BOT_FINALITY_WAIT_MS` (90 seconds). If no finalized receipt has been
verified by then, it returns without an error. The order stays `submitted` and the reservation stays in
place. A receipt check that is already running at that moment is allowed to finish first, so `execute`
never writes to the ledger after it has returned.

From then on the controller holds back every live bot of that account and network before it evaluates
anything, so the hourly close that triggered the order stays available:

- at most every `PENDING_RECONCILE_MS` (30 seconds, counted from the end of the last check) it calls
  `reconcile` for each bot that owns a pending order of the account;
- a timeout, a wallet lease held by another tab, a lost connection or any raw RPC error means "no answer
  yet", and the bot keeps waiting;
- an error raised by the app's own checks on the order or the ledger sends the owner to `attention`;
- once the oldest pending order is `PENDING_ATTENTION_MS` (30 minutes) old, every waiting bot of the
  account goes to `attention` with `bots.errors.pending`.

When nothing is pending any more, the controller reads the bot again before it evaluates it. A fill
confirmed late restarts the block cooldown, so a recurring purchase is not repeated at once.

Since the third review of 24 December this also holds for a bot that asks an AI provider when the tick
has no block number. The engine holds every other strategy by the time of the last fill, but a
provider's answer replaces what the engine decides. A live AI bot now waits one interval from the fill
time in the ledger before the provider is asked. Before, it could buy again right after a purchase that
became final late.

<a id="the-cooldown-ends-with-the-session"></a>
**The cooldown bookkeeping ends with the session.** For each bot the scheduler keeps in memory the block
of its last evaluation and of its last fill (`cadence`). Every end of a session clears it
(`forgetClocks`), and the next run takes its cooldown from the fill time in the ledger. Until the second
independent review of 24 December a campaign's Pause and Close ended the members' sessions without
clearing it. A member whose order became final during the pause kept the block of the fill before that
one, and after a resume it bought again at once, inside its interval: with a 10-minute interval the
reviewer's test sent orders at blocks 1000, 1100 and 1110. The campaign's pause, its close and its start
now clear the bookkeeping. A fill that is found by a tick without a block number drops the old block in
both places where a fill is noted (`newestBlock`), so the ledger's time counts there too.

Since the third review of 24 December an evaluation by a tick without a block number drops the block of
the last evaluation as well, so the time in the ledger counts for the next one. The block of an
evaluation is noted only after the last read before its order, or before its paper fill, that can end
the turn without a word (`noteEvaluated`); see
[A warning when nothing moves](#a-warning-when-nothing-moves).

<a id="a-ledger-that-cannot-be-read"></a>
**A ledger that cannot be read.** In a bot's turn the controller reads the ledger several times: the bot's
record, the account's open orders, the owners of those orders, and both again right after an order was
handed to the executor. A read that fails says nothing about the bot. Its turn ends for that tick
(`readLedger`, `LedgerUnread`), its session stays, and nothing is flagged or written. The next tick reads
again.

Only a ledger that stays unreadable is reported. A failure is raised when it is at least the third of
its run (`ORDER_READ_ATTEMPTS`) and the first failure of that run is at least 30 seconds old
(`PENDING_RECONCILE_MS`). A read that succeeds ends the run. So does a gap of more than 60 seconds
between two failures (`UNREAD_GAP_MS`) or a clock that was set back: the later failure starts a new run.
Runs are counted for each account and network, and once for the bot list. A campaign start clears the
runs of its account. When an order list stays unreadable, the bot goes to `attention`. When the bot list
does, every session of the tab ends, as before.

<a id="a-connection-that-the-browser-closed"></a>
**A connection that the browser closed.** The ledger keeps one open connection to the browser's
database. Since the third review of 24 December it forgets a connection that the browser closed, and
when a transaction cannot begin on a closing connection (`InvalidStateError`) it opens a new one and
begins that call once more. Such a transaction never began, so nothing is done twice; a transaction that
began and then failed is never repeated. If the new connection refuses as well, the caller gets
`bots.errors.storage`. Before, every later read and write of the tab failed until the page was
reloaded. This was found by reading and tested with a stand-in database; no browser was made to close a
connection. After the site's data was cleared, the tab answers from a new, empty ledger: its sessions
end with `bots.errors.config`, and no bot is created again.

A bot that is missing from the list at the start of its turn was deleted by another tab. Only its own
session ends, and the page shows `bots.errors.config`. Until the second independent review every session
of the tab ended, live bots included.

Until the second review of 24 December one aborted read of the order list flagged a healthy waiting bot,
which then no longer continued by itself. The first version of the rule counted reads only, so three
bots on one account could reach the count in one tick. The independent review of that work showed more:
one failed read of the bot list at the start of a turn ended every session of the tab, and one failed
read next to an open order flagged its bot for good.

**Reads right after an order was handed over** need one more step, because the order may have been sent.
If the order list or the record cannot be read then, the scheduler notes the number of trades from before
the order (`awaiting`), exactly as it does for an order that is not final yet, and ends the turn. The
next tick waits while the order is open, and takes the cooldown from the fresh record once it is
settled. Tests fail each of these reads in turn, for a recurring purchase with a block and with a time
cooldown and for a Smart bot at one hourly close; no second order follows from one signal. What the
skipped rest of the turn costs: the "order pending" or "quote skipped" line and that turn's chart point
are not written.

<a id="reads-after-something-was-used-up"></a>
**Reads after something was used up** are tried again at once. Two things cannot be repeated by the next
tick: an hourly close that the ledger already holds as consumed, and a paid answer of an AI provider.
From that point until the order is handed over, a read of the record that fails is repeated once
(`findAfterUse`). If the second try fails too, the failure is raised as it is: the bot is flagged with
the storage reason, and the user is told. The second independent review showed what one failed read cost
before. A Smart bot ordered nothing for the rest of that hour, also when the signal was the sale of a
held lot, and nothing was shown. A bot that asks a provider asked again at the next tick and lost the
count of what it had used: 600 requests in ten minutes when the read after every answer failed.

Since the third review of 24 December the usage and the evaluation time of an answer are stored right
after the answer, before that read, by a ledger transaction that only adds to the stored counters
(`storeCost` in `controller.ts`, `addUsage` in the ledger; see
[Saves that arrive late](#saves-that-arrive-late)). It is tried twice. This transaction also counts the
cost for a bot that another tab paused, stopped or changed meanwhile, because the answer was paid for. A
bot that was deleted ends its run in this tab with `bots.errors.config`, and nothing is created again.
The cost of a strategy suggestion is stored the same way, with two tries, and nothing else of that copy
is saved.

A cost that the ledger did not take is tried a third time when the turn fails. If that fails too, the
cost goes along with the failure: with the record of a paper bot, which is saved whole, and since the
review of 25 December 2026 with the flag of a live bot, in the same transaction (`flagBotRecord`). There
it is counted only when the bot goes to `attention`, so a flag that is tried again counts nothing twice.
If the flag cannot be stored and the record is saved whole instead, that save counts the cost. A fault
that is held and stored later does not carry it.

<a id="a-goals-limit-that-is-seen-once"></a>
**A goal's limit that is seen once.** A bot with a goal is checked against the price of each turn, and
the record is read again between the price and that check. Since the third review of 24 December this
read is tried a second time at once (`findAfterPrice`). If it fails twice and the price ends the goal
(its loss limit, its target or the end of its period), the failure is raised: the bot is flagged with
the storage reason and orders nothing. If the price does not end the goal, the turn ends like any turn
whose ledger did not answer, and the next turn observes again. Before, one failed read dropped a loss
limit that had been seen. The first version of the fix flagged a goal bot after any two failed reads,
and its independent review showed that with a healthy bot and an outage of two seconds.

Since the review of 25 December 2026 the tab notes at once what a price says about the goal, for every
price that a turn or a start reads (`observe`). A new peak of a drawdown goal is kept together with the
value it was seen at (`unstoredPeaks`, `raisesPeak`). The end of the goal is kept with its result
(`held`). So neither is lost when the goal's own write fails twice, or when a Pause, a Stop, a lost
connection or a list that cannot be read comes between the price and its check. That holds for the later
prices of a turn as well: after a paid answer, right before a paper fill and after an order. A peak that
a Continue saw is kept too when that Continue is then refused, for example by the wallet. Before, only
the next price counted, and the loss limit could act too late or not at all.

The next check of the goal, in a turn or at a start, stores the peak before another price is read, and
the loss limit is measured from it. The peak is dropped when the ledger holds that peak or a higher one,
and when the goal has been reset, has ended or has begun a new period.

The turn that sees the end tries to store it twice (`storeGoal`), also at the check before a paper fill.
If that does not succeed, or the turn did not get that far, the check that looks for runs to continue
stores it (`storeHeld`). That check runs about every 30 seconds while the page is visible. The bot is
then `paused` with the result of the goal, also when the failure had put it into `attention`; the reason
stays in the log. A bot that was stopped meanwhile stays stopped and gets the result. Until the result
is stored, the tab does not continue the bot by itself; see
[A decision that could not be stored](#a-decision-that-could-not-be-stored). The peak and the end are
kept in memory only, so a reload loses them.

**Staying awake during the wait.** The controller pauses every bot of the tab except goal bots when
more than 60 seconds pass without a sign of life from its scheduler, because the computer has then
probably slept (`markAwake`). With a block subscription a sign of life is a new finalized block. A block
that arrives while the scheduler is busy counts as well, so the 90-second watch does not look like
sleep. Until 23 December it did not count: every such bot was paused 60 seconds after any order that
stayed open, and with the built-in wallet the order then stayed reserved until the user pressed Resume
and entered the password. Chain test e found this. Five more runs with the fix kept every bot running
while an order was open for up to 605 seconds ([results](reports/smart-chain-tests/README.md)).

**The bots behind the waiting order.** The bots of a tab are processed one after another, so a bot can
be reached long after its tick began. A slow history read of the bot itself has the same effect. The
scheduler stores the start of the tick as the bot's evaluation time, because that time sets the pace of
the evaluations. `smartDecision` in the executor refuses a Smart decision that was evaluated before the
hourly close it uses. When the wait crossed the full hour, the bot had used the new close but its record
named a time before that close: the executor refused the order with `bots.errors.stale` and the bot went
to `attention`. This held for a purchase and for the sale of an open lot. Since 23 December the record
keeps the time of the evaluation itself whenever the tick began before the close that the evaluation
used. In every other case it keeps the start of the tick.

Since the third review of 24 December a bot that asks an AI provider keeps the time of its own
evaluation as well, and on the block clock the newest block. Another bot's order can use up most of the
interval first, and the answer was then paid for again a few seconds later: in the reviewer's test the
provider was asked 6 seconds after a request that had waited 54. Every other strategy still counts from
the start of the tick.

**A sleep in the middle of a tick.** A tick can be interrupted by the computer going to sleep. The
scheduler looks itself whether more than 60 seconds passed without a sign of life (`sleptDuringTick`),
at two points of a bot's turn: after the bot's reads, before anything is evaluated, and again just
before it hands an order to the executor. If so, it pauses the bots as it does for a sleep between two
ticks, and nothing is handed over. Until 23 December only the timer looked, and an order could go out if
the tick continued before the timer ran. The first look keeps the bot's signal: a Smart bot that slept
during its reads has not used its hourly close and acts on it once it continues, and a moving-average
bot keeps its crossing. A run that ended during the sleep is paused there and not flagged. The second
look covers the stretch after the evaluation. A bot paused there has used its signal and waits for the
next one. Neither look counts as a sign of life, so a minute without a new final block still pauses the
bots. Since 24 December the scheduler looks a third time when a step of the bot's turn fails. A read that
the sleep cut off then pauses the bot like the others. Before, it flagged the bot. It looks also when the
bot's run is already over, so that the other bots are paused too. A failure that the executor stored
itself is not dropped there: see [what the executor tells the scheduler](#what-the-executor-tells-the-scheduler).
A Smart order that the executor refuses without an error after a sleep is no longer logged as a refused
quote.

The pause after a sleep is saved by a second try, on a fresh read, when the first write fails or a fill
replaced the record meanwhile. A second failure is shown as the page's error and the record stays
`running` without a session, which the app treats as an interrupted run.

**A run that ends while the executor works.** The scheduler hands a question to the executor together
with the order (`watch.withdrawn`): has this bot's run ended? The answer is yes when anything ended the
run since the hand-over: the pause after a sleep, Pause or Stop, a hidden tab for a campaign bot, a new
start of the same bot. The scheduler also ends the run itself on that call, with those of the tab's
other bots, when it finds that more than 60 seconds passed without a sign of life. Asking is no sign of
life.

The executor asks at four points: once the order is prepared, right before the signature, as the signer
turns to the wallet, and right before sending starts. The signer reads the account's nonce first, and
the SDK then reads the chain itself before it asks an extension wallet, so the executor asks after each
of the two: the second time inside the wallet's own signer (`lookingFirst`), with nothing in between.
At the wallet it also checks that its own session is still the one that began the order and has not run
out, because the executor can end a session without the scheduler. A built-in key is not asked. For it
the look after the nonce read is the last before the signature, and a signature made after that is
stopped at the last look and never sent. It asks once more when any step fails
before sending. After a yes it signs and sends nothing, releases what it reserved as an order that was
never sent, and does not flag the bot, unless the failure is a fault of the bot's own (see below). The
ledger logs the release as a pause. Whoever ended the run
stores the bot's status, so the bot ends `paused`, or `stopped` after Stop. This holds whichever of the
timer, a block, the tick or the executor notices a sleep first.

Two things did not change. A step that fails while the run still stands flags the bot with its error:
see [a failure while the run stands](#a-failure-while-the-run-stands). And once sending has started the
executor no longer asks. What happens when the wait for a sent order fails is described under
[the wait for a sent order](#the-wait-for-a-sent-order).

Until 24 December the executor did not ask at all. Its first version, of the same day, asked twice
and only about sleep. With it an order could still be signed after a sleep during the nonce read, and a
sleep that the timer noticed first, a sleep between the two looks, and Pause during an order could each
end in `attention`.

**A failure that the sleep does not explain.** Since later on 24 December the executor marks some
failures where they happen as faults of the bot's own (`BotFault` in `live.ts`). Most failures before
sending are ordinary: a read that a sleep cut off, a prepared order that grew older than 30 seconds, a
balance that changed, a reservation that the ledger refuses for an open order. In a run that has ended
they are dropped, as described above. A fault says something that a later run would not find again, and
it is stored also when the run has ended:

- a goal result or loss limit that cannot be stored (`bots.errors.storage`), or that the ledger refuses
  although the same goal period is still active and does not hold it yet (`bots.errors.stale`). A goal
  that was removed, reset or completed meanwhile, or a higher stored peak, is no fault;
- a step of the order that the ledger cannot take: the reservation, the signature or the submission
  (`bots.errors.storage`). If another tab released the order meanwhile, it is no fault;
- a wallet answer that does not fit the order: another call, no signature, another account, an era
  outside 4 to 64 blocks, bytes that are no signed transaction (`bots.errors.intent`). The same holds
  for a built call that is not a swap.

The order is released as never sent, as for any run that ended. Then the fault is written with
`flagBot`, which is one ledger transaction (`flagBotRecord` in `storage.ts`). It adds the reason to the
bot's log once and sets `attention` only for a record that is `running` or that the session paused. A
pause by the user and a stop keep their status and get the reason in the log, and the entry does not
change who paused the bot. The outcome is the same whether the timer ended the run before the failure
or the executor found the sleep because of it. A full save of the record is used only where `flagBot` is
missing or fails.

**A release that fails once.** The executor tries to release an order twice, whatever the reason for
the release: a run that ended, a quote that a Smart bot declines, an ordinary failure or a fault. It
reads the order before each try and after the last. An order that is found released is not settled
again. A submitted order is released only through the page's own right to take it back; storage gives
that right back when its write fails, unless sending began meanwhile. If the order is still open after
both tries, the reservation stays and the bot is flagged with `bots.errors.pending`, or with
`bots.errors.storage` when the order cannot be read. Before, one failed write could leave a bot `paused`
with a reserved order and no message.

The log then holds both lines, the failure's own reason and the reservation. After a fault the fault is
the newest line, and it is what the scheduler hears. After an ordinary failure the reservation is. A
Smart order that is declined and cannot be released ends the run with that flag; until the second review
of 24 December the page showed the message about trading limits there, and an ordinary failure on an
awake page had one release try. If another tab finished the order meanwhile, nothing is reported.

<a id="a-failure-while-the-run-stands"></a>
**A failure while the run stands.** An ordinary failure before sending flags the bot through `flagBot`
with its option `onlyRunning`. That is one ledger transaction, which flags only a record that is
`running` at that moment and writes the reason with it. A pause, a stop or a flag that another tab
stored meanwhile stays as it is, and nothing is added to the log. Until the second review of 24 December
the executor read the record and then saved it whole, which could replace such a decision with
`attention`. A completed goal keeps the earlier path, because the scheduler finishes the goal when it
hears of it. The full save is also used where `flagBot` is missing or fails. If that save fails as well,
the scheduler hears the failure itself and flags the running record with the real reason. Before, it
heard the error of the failed save, and a completed goal was then flagged instead of finished.
Since the review of 25 December 2026 the full save writes nothing over a paper record (`saveAttention`).
Before, it could flag a bot that another tab had stopped and switched to paper in the meantime.

<a id="the-wait-for-a-sent-order"></a>
**When the wait for a sent order fails.** The wait can fail in two ways: a receipt contradicts the
order, or the node refuses the send. The order stays reserved, the session ends, and the bot goes to
`attention` with the reason, also when the session's pause was already stored. A pause by the user or a
stop keeps its status and gets the reason. The reason is stored together with the order's ID, so an order
that was finished meanwhile flags nothing through this write.

Since the second review of 24 December:

- **A refused send** is stored as `bots.errors.pending`, "A transaction is still unresolved", because
  the order may have reached a node all the same. The node's own text is no longer stored or shown.
- **A booked fill stands.** If the send fails while the order's block is being verified, and the
  verification books the fill, the bot trades on. Before, it was flagged although its fill was booked.
- **An order that another tab finished.** After a refused send the executor reads the stored order. If
  it is the same order, is finished, and holds its evidence (a finalized receipt, or a proof of expiry
  that passes the check below), the wait ends as settled.
- **A receipt read that the node does not answer** ends the wait as for a late order. The order stays
  `submitted`, and the controller's check of open orders decides. Every failed request of the scan is
  now reported as `bots.errors.network`, whatever the node or the socket said. A receipt that contradicts
  the order (`bots.errors.receipt`) and a settlement that the ledger refuses still end the wait with a
  flag. Before, a node that was not connected at the moment a block arrived flagged the bot.
- **A subscription that cannot be closed** no longer holds back the result. Before, the wait never
  ended when closing it threw.

After the independent review of that work, on the same day:

- **A verified receipt that the ledger could not store** leaves the order open (`bookReceipt` in
  `live.ts`). The executor reads the stored order after a failed write. If it is the same order and
  still pending, the wait ends as for a late order, and the controller's next check books the receipt.
  Before, one failed write flagged a bot whose order had filled. Any other refusal of the ledger still
  ends the wait with a flag.
- **A sent order that is gone from the ledger** flags its bot. The ledger reports a missing order with
  the same key as a failed write, and answers `unchanged` when a reason is stored for an order that it
  does not hold. Such an order reserves nothing any more, so the bot would trade again while the order
  can still be included.
- **A read that fails after a booked sale** no longer raises an error. After a final sale the executor
  reads the bot list to end the session of a completed stressed exit. If that read fails, the session is
  left to the scheduler, which ends a run whose record is `stopped` at its next turn.

Since the third review of 24 December:

- **The 90-second limit no longer hides a refused send.** A refusal is judged by a read of the ledger: was
  the order finished elsewhere? When the 90 seconds ended during that read, the wait ended as for a late
  order and the refusal was never reported. Now the limit ends the wait only while nothing was refused
  and no receipt is being verified. The judging read has a limit of its own, 10 seconds
  (`LEDGER_READ_LIMIT_MS`). A read that fails or stays silent shows nothing, so the refusal stands: the
  order keeps its reservation and the bot is flagged with `bots.errors.pending`. The first version of
  this change had no such limit, and its independent review showed that a ledger that never answers then
  stopped the bot's turn for good.
- **One failed ledger read before sending is tried again at once** (`readTwice` in `live.ts`): the bot
  and campaign lists that the executor reads before each step, the read after a refused goal write, the
  lookup for the balances and, since the review of 25 December 2026, the bot list that is read after the
  signature to check the allocations. Only plain reads are repeated, and the second try has the same
  10-second limit. A second failure flags the bot with `bots.errors.storage`, as one failure did before.

<a id="what-the-executor-tells-the-scheduler"></a>
**What the executor tells the scheduler.** `execute` rejects with `BotFlagged`
(`execution-faults.ts`) when it stored something about the failure itself. With `logged` true the ledger
holds status and reason, and the scheduler writes nothing. Since the second review of 24 December this
is the usual case, also for an ordinary failure of a running record. With `logged` false the executor
stored `attention` with a full save and the scheduler adds the reason; that is left for a ledger without
`flagBot`, a transaction that fails, and a completed goal. After any other error the executor stored
nothing, because the record was no longer `running` or because no write succeeded. The scheduler used to guess this from the stored
status, which could attach an unrelated error to a flag that something else had set. A failure may end
only the session that the order belonged to, never a run that replaced it.

The scheduler follows the same rule for a failure in a bot's turn. It flags only a stored record that is
still `running`, in one transaction with `onlyRunning`. For any other record it ends the run in this
tab, shows the error on the page and writes nothing: another tab has paused, stopped or flagged the bot,
and that stays. Before, it saved `attention` over whatever the record said. A paper bot, and a ledger
without `flagBot`, still get a read and a separate save behind the same check. Since the review of 25
December 2026 the save of a paper bot names the run that it expects to find. The ledger refuses it when
another tab has decided about the bot in between, and the page then shows nothing (see
[Saves that arrive late](#saves-that-arrive-late)).

Since the third review of 24 December a failed turn also compares the stored record with the run that
the turn belonged to: its mode and the end time of its session. A record of the other mode, or a running
record with another end time, is a run that was started since, usually by another tab after it stopped
this one. It is not flagged. This tab's run ends, and the page shows the reason. A fault that the
executor reports may still flag a live run, because it can concern an order; it never flags a paper run.
The ledger's engineer found the case: another tab stopped a live bot, switched it to paper and started
it, and this tab's refused late save then flagged the paper run.

Since the independent review of that work a failure is no longer lost when the next read fails. The
scheduler used to read the record before it stored a failure. If that read failed, every session of the
tab ended, nothing was stored for any bot, the page showed a storage error and not the reason, and the
failing bot, still stored as `running`, was continued. Now a failed read there decides nothing: a live
bot is flagged without the record, by the ledger's own transaction, and the page shows the real reason.
The other bots' sessions stay. If the flag cannot be stored either, the bot is held in this tab (see
[Stop and Pause](#a-decision-that-could-not-be-stored)). A paper bot whose record cannot be read ends its
run with the reason shown and nothing written.

Three cases from the earlier independent review are covered. If the executor's single write of a fault fails
and the record is paused, the scheduler stores the fault with its own write. If a pause is stored
between the executor's last look and its save, the fault is still stored, and a failure of the release
after a fault does not replace it. And when the fault was about an order that turns out to be finished,
nothing is reported for that order.

**A check that rejects a sent order** is recorded for the order's owner at once (`reconcileOwners`),
with the order's ID, so that an order that settled meanwhile flags nothing. The owner's session in this
tab ends. Before, the rejection waited for the owner's next turn and was lost when a sleep was noticed
first, when the run had ended, or when automatic continuation made the check, which then repeated it
every 30 seconds. A rejection that cannot be stored is kept for the owner's next turn and is not
dropped there. The 30-minute age limit is not a rejection: after a sleep the bot is paused with the
others, and on an awake page it is flagged. A ledger that could not be read or written during the check
(`bots.errors.storage`) is no rejection either. It says nothing about the order, and the check is made
again. An independent review of the first version of this change found that one failed storage read
flagged a healthy bot, which then no longer continued by itself.

Since the third review of 24 December a rejection that could not be stored is kept over the following
checks for as long as its order is open (`reconcileOwners`), and automatic continuation hands a
rejection to the same handling as a turn does (`raiseFault`). Before, each check replaced the kept
rejections with its own, and one that automatic continuation met was lost. A kept rejection is dropped
once its order is finished; the first version threw it all the same, and its independent review showed
an automatic start that was refused for an order that the same check had just booked.

Since the review of 25 December 2026 the turns of an account's bots and its automatic starts share a
check that is under way (`checksInProgress`). An automatic start can begin while a tick is at work; the
one that comes second then waits for that check and uses its result. Before, both checked at the same
time, and the one that ended later put its own list of rejections in place of the other's. A rejection
that only the first had been told, and could not store, was lost. A start by hand and Stop still make a
check of their own.

**A run that the scheduler ends itself.** The scheduler ends a run in three places and then writes: a
goal that completed, a record that expired or lost its wallet, and a stressed exit that completed. If
that write fails, nobody else has stored why the run ended, so the failure is no longer dropped. The
goal result is written a second time when the first write fails.

**A campaign start** is refused like an ordinary start when it spans a sleep, whether the start itself
or the timer notices the sleep, and when the tab is hidden or closed by the time it would begin. The
new grant is then taken back, as it is when any step fails after the wallet was unlocked. A successful
start does not count as a sign of life. Until 24 December the start recorded a sign of life without
looking. That could hide a sleep from an order of another bot that was being worked on at that moment.
A failure after the unlock left the grant in place, with no bot in the scheduler to end it. The last
read of the campaign now comes before its bots enter the scheduler, and the start checks once more after
it: not closed, tab visible, no silence, no pause of a member meanwhile. Taking the grant back is tried
a second time when it fails. If it fails again the start reports `bots.errors.storage`, because the
grant may still stand. When the page starts up it pauses campaigns that are stored as running, and it
now tells the browser's other tabs, with the grant's ID, so that a tab that still holds the signer ends
its sessions. A late message cannot end a newer grant.

Since the second review of 24 December a campaign start also notices a lost connection and a closing
page. The `offline` and `pagehide` handlers count each event before they do anything else. The start is
refused when the browser is offline as it begins, and when it is offline or an event was counted before
the wallet is unlocked or by the time its bots would enter the scheduler. Before, its bots were not in
the scheduler yet at those moments, so nothing ended the start.

<a id="starts"></a>
**Starts.** A start of a bot that already runs in this tab, or is being started, is refused with
`bots.errors.busy` before anything is touched. Before, a second start that failed ended the run that
stood. A start that finds a silence of more than 60 seconds pauses the bots that need this tab and is
refused; an exact goal that already runs is left to its own runtime. A successful start no longer counts
as a sign of life. A Pause or Stop that arrives while a start waits behind another order of the account
now refuses the start. Before, the start of a bot that is not Smart could store `running` over that
pause. A start is refused in the same way when the stored record was flagged while the start waited.

<a id="the-accounts-lock"></a>
**The account's lock between tabs.** A tab that runs live bots of an account holds a browser lock for
that account and network, so a second tab cannot sign for it at the same time. Since the third review of
24 December the lock is given back only when the tab has no session of that account left and no start or
reconciliation of it in progress (`working` and `releaseLease` in `live.ts`). Before, the end of one
bot's run gave the lock back while a second bot of the same account was being started; another tab could
then take it, and both tabs signed for one account. A running bot that is started again is no longer
refused with `bots.errors.busy` by its own lock either. A start whose wallet prompt is never answered
keeps the lock until it is answered or the page closes. The prompt of an order keeps it only while a
session of the account stands in this tab (see [Known limits](#known-limits)).

Since the second review of 24 December the ledger makes this comparison itself, for every live bot and
inside the transaction that allocates (`assertLiveControl` in `storage.ts`). The start is refused with
`bots.errors.session` when the stored status differs from the record that was read before the wallet was
asked, when the user's pause appeared or went, or when the record is gone. Before, only Smart bots were
compared there. A start in one tab could store `running` over a Pause, a Stop or a flag that another tab
stored while the wallet was asked. A Pause or Stop in the same tab during the start's first read refuses
it too.

After the independent review of that work a start also gives way to an edit and to a deletion:

- **Settings that another tab changed.** The ledger compares what the user approved as well
  (`consentIdentity`: the account, the network, the assets, the strategy, the policy, the allocation and
  the mode). A lower trade limit that another tab saves while the wallet is asked refuses the start and
  stays stored. Before, the start ran with the older, higher limit and the edit was gone.
  Since the review of 25 December 2026 the ledger also compares the name, the provider, the model and
  the endpoint with the start's own copy. Before, the start stored its older ones over the edit.
- **The same before the wallet is asked.** The executor compares the stored record with the one it was
  asked to start (`sameSettings` in `live.ts`: the mode, the assets, the strategy, the policy, the goal
  and the account, and since the review of 25 December 2026 the name, the provider, the model and the
  endpoint). It leaves out what a start itself fills in: the network, the address format, a new
  allocation and the first state of a goal. A bot that was a paper bot still has no account and is
  allowed.
- **A bot that another tab deleted** is not created again. The executor refuses a start whose stored
  record is missing, before any wallet access. Every caller starts a stored bot.
- **The log of a continued run is merged.** A reason or a fill that was stored while the wallet was
  asked stays in the log. A first start of an idle or stopped bot stores the log that the page read.

Since the review of 25 December 2026 a start must also find the run, or the status, that it read:

- **A Continue continues only its own run.** The stored run must still be open (`running`, `paused` or
  `attention`) and must have the end time that the Continue read. Otherwise the executor refuses with
  `bots.errors.session` before the wallet is asked. Before, the whole check was made for Smart bots
  only. Any other bot was refused when the stored record was `stopped`, but not when another tab had
  stopped the bot and then reset its goal, for example while the Continue waited for a price. The
  Continue brought the run back, with the old state of the goal and the old end time.
- **A new start must find the status that it read.** Before, a start of a stopped bot went ahead when
  another tab reset the bot's goal in the meantime, and stored the old state of the goal again.
- **A higher peak that a start sees is kept.** A start of a live bot with a goal looks at a fresh price
  first. If that shows a higher peak than the ledger holds for the same goal period, the allocation
  stores the whole observation, the peak with the value it was seen at (`sawHigherPeak` in
  `storage.ts`). Before, the ledger kept its own older state of a continued run. A price that fell after
  the Continue was then measured from the lower peak, and the loss limit could act too late.
- **What another tab stored of the goal meanwhile counts.** Another tab can store the end or a higher
  peak of the goal after the start has read the bot. The allocation compares the two before it compares
  the status (`goalStateAtStart`). A stored end refuses the start with `bots.errors.goalComplete`, also
  for a bot that is stopped or idle, as long as the start belongs to the same goal period. A higher
  stored peak stays, also for a restart after a Stop. An open live run always goes on with its stored
  goal, so any stored end refuses it. Before, the start of a stopped or idle bot stored its own state
  over the end or the peak that the other tab had seen. After a reset or an edit of the goal a stopped
  or idle bot begins a new period with the opening state of the start, as before. A bot that is started
  again in the same period shows the last stored value of its goal until its first turn.

<a id="saves-that-arrive-late"></a>
**Saves that arrive late.** A turn, a start or a suggestion saves the record that it read earlier, and
another tab may have changed or deleted the bot in between. Since the third review of 24 December the
ledger refuses such saves with `bots.errors.stale` (`saveBotRecord` in `storage.ts`):

- **A deleted bot is not created again with a run.** A record that the ledger does not hold is created
  only as `idle` or `stopped`. Before, a delayed strategy suggestion or the late save of a turn created
  a deleted live bot again as `running`.
- **A run is not brought back.** A save of a live record with a status other than `idle` or `stopped` is
  refused when the stored record is live and `idle`, or is a paper record. A live run begins through a
  Start only (`allocate`). Before, only a stored `stopped` record was protected. A bot that another tab
  stopped and then reset, or switched to paper, came back as a live run through the turn's late save,
  with its old settings, and an order went out. Both need the other tab's two actions to fall between a
  turn's last read and its save.
- **The usage counters only grow.** The cost of an AI answer is added in a transaction of its own
  (`addUsage`, `addUsageRecord`), which changes nothing else on the record, and every full save keeps
  the larger of each stored counter. Before, the scheduler saved the whole record to store the cost.
  That replaced a Pause, a Stop or a deletion that another tab stored while the provider was answering,
  and two saves could lose each other's count.
- **The time of the last evaluation does not move back in an open live run.** A save over such a run
  keeps the later of the two times, since the review of 25 December 2026 for every strategy. Before,
  only Smart bots had this. The late save of an edit could make the next evaluation due too early, and
  one that asks an AI provider is paid for.
- **A paper bot's saves name the run that they belong to.** Since the review of 25 December 2026 the
  start of a paper bot and every full save of its turn tell the ledger what they expect to find: the
  mode, the status, whether the user paused the bot, and the end time (`BotControl`, `savePaper`). The
  ledger compares them inside the transaction that writes (`hasControl`). When one differs, or the bot
  is gone, it writes nothing.
- **A paper start looks for an edit right before its save.** Since the same review it reads the bot once
  more there. If the control state is another one, the start is dropped as described below. If the name,
  the approved settings, the provider, the model or the endpoint differ (`editedSettings`), it is
  refused with `bots.errors.session` and the edit stands. Before, the start stored the older settings
  over the edit and ran with them.
- **An edit names the state that it read.** Since the same review an edit is saved only while the mode,
  the status, the user's pause and the end time are the ones that it read (`updateBot`). If another tab
  started, stopped or deleted the bot in that moment, the edit is refused, and the page shows it. The
  list is read again. If the stored bot has to be stopped before an edit, the message is
  `bots.errors.stopToEdit`; otherwise it is the ledger's own, `bots.errors.stale` for a bot that was
  started and stopped again. Before, the ledger kept the settings of a live run while the page took the
  edit for saved, and a paper run was replaced by the edited record, which does not run.
- **An edit of a goal that has ended stops the paper bot first.** An edit of the goal removes its
  result. A paper bot whose goal had ended stayed `paused` then, and nothing told that run from one that
  a sleep had paused: the next automatic check continued it without a press on Start. Since the last
  step of the same review such an edit stops the bot first, as "Reset goal period" does, and the bot
  waits for a Start. An edit of anything else leaves the result and the pause as they are. The stop
  comes before the new settings are checked, so an edit that is then refused as invalid leaves the bot
  stopped, with its result. After the stop the bot is read again, and the edit is refused with
  `bots.errors.stopToEdit` when another tab has begun a new run in that moment; the page then shows that
  run. The review of this step found that gap: the state that the save names was the one read after the
  stop, so a paper run that another window had just started got the edited settings and a new goal
  period. One case is left, see [known limits](#known-limits): a run that the other window begins
  between the first read of the edit and its stop is stopped by it.

When the save of a paper turn or a paper start is refused, the scheduler reads the record, and once more
if that read fails. If another tab has paused, stopped, changed or deleted the bot, that decision
stands: a paper fill that was not stored yet is dropped, the run ends in this tab, and the page shows no
error. A cost that was stored before stays counted. If the record is still as expected, the save was
refused for another reason, which is handled like any failure. If neither read answers, nobody knows why
the save was refused, and the refusal is handled like any failure too. Before, the late save of a turn
or a start replaced what the other tab had stored and the paper run went on. A paper bot that asks an AI
provider then came back after a Stop and went on making paid requests.

A start by hand that is dropped this way ends without a message too, and the list on the page is
refreshed. There is one exception: when that list shows a pause that the user did not ask for, such as
the session pause after a lost connection, the page shows `bots.errors.session`. The button would
otherwise seem to do nothing. After a Pause by the user, a Stop or a deletion in another tab, and when
the list cannot be read again, nothing is shown. An automatic start never shows anything.

<a id="a-warning-when-nothing-moves"></a>
**A warning when nothing moves.** While a tick runs, the scheduler notes each completed step: a bot's
turn that begins, an order check, a price, history or AI read that returns, the hand-over to the
executor, the executor's own steps, the save. If no step completes for three minutes
(`NO_PROGRESS_MS`), the page shows a message in its error line, behind any real error. It only warns:
no session ends and nothing is sent or released again. A computer that slept does not raise it, because
the count starts again when the timer finds that it did not run for more than a minute.

Since the third review of 24 December the same warning has two more causes:

- **Turns that keep ending at an unread ledger.** When the turns of a bot end for three minutes because
  the ledger did not answer, the warning shows (`noteUnreadTurn`, `turnsUnread`). A turn reads the ledger
  several times, and a run of failed reads ends with any read that succeeds, so a ledger that failed at
  the same read in every turn was never reported. For this the block of an evaluation is noted only
  after the last read that can end a turn without a word. The first version noted it before, so on
  block ticks, which the app uses, the following turns ended at the interval check and the three minutes
  were never reached. Its independent review showed that; the engineer's test had used ticks without a
  block number. Since the review of 25 December 2026 the block of a paper bot's offer is noted after the
  last read before its fill, which for a drawdown goal comes later than the quote. Before, that read
  could fail in every turn without a warning.
- **A start that keeps the scheduler from working.** While a start or a strategy suggestion keeps the
  page busy, no tick runs. In a probe a bot with a one-minute interval stood still for ten minutes while
  another bot's start waited for the wallet, and nothing was shown. The warning now counts from the
  first tick that could not run while a bot runs in the tab, and the next tick that runs ends it.

**A campaign's bots on the page.** A bot of a campaign shows no Start, Resume, Pause, Stop, Save or
Delete of its own, on the Bots page, in the run list and in the assistant. A note says to pause or close
the campaign in Discover. Pause is now refused for such a bot before its session ends, as Stop is.

**Delete** refuses a live bot that is not idle or stopped before it ends the bot's session. Storage
refused it already, but only after the session was gone, which left a running record without a session.
**Stop** on a bot of a campaign is refused in the same way. A campaign's bots stop with their campaign.

**Stop and Pause.** Both save the user's pause before anything else (`saveUserPause`), for every live
bot that would otherwise continue by itself. Stop then reconciles the bot's order and stops the bot. If
the node cannot be reached or the order is still open, Stop fails with that error and the bot stays
paused by the user. Stop can be pressed again once the order is resolved. If a fill replaces the record
between the read and the save, the pause is saved once more on the new record. A Stop of a running live
bot therefore writes a "paused" entry just before it stops. If the pause cannot be saved at all, Stop
still goes on to stop the bot, and Pause reports the failure.

An order that is taken back because of the Pause logs its release as a session pause. If that entry is
stored between the read and the save of the user's pause, it is the newer one, and the run would count
as interrupted and continue by itself. The pause therefore reads the record once more after saving and
marks it again when it does not show the user's pause. The log then has two "paused" entries.

Since the second review of 24 December a pause is one ledger transaction (`pauseBot` and
`pauseBotRecord` in `storage.ts`). It decides against the record as it is stored at that moment and
writes only the status and one log entry, so holdings or signals stored in between are not replaced. The
user's pause is stored for a run that is still open: `running`, or paused by the session. The session's
pause is stored only for a `running` record. A session pause that arrives just after a Pause from another
tab therefore changes nothing; before, it made the run count as interrupted, and the bot continued by
itself. The scheduler uses the transaction for Pause, for Stop, for the pause after a sleep, a hidden tab
or a lost connection, and for a run that expires or loses its wallet in a tick. The read and the full
save described above remain for a ledger without the method. The second look after a Pause is kept: it
repairs a pause that a tab running older code replaces with a full save.

Who paused a bot is still read from the newest status entry of its log. Two rules protect that entry.
A new status entry gets a time at least one millisecond after the latest status entry
(`nextStatusTime` in `run-continuity.ts`), so a clock that was set back cannot sort a pause below an
older entry. And every writer that cuts the log to 200 entries keeps the newest status entry
(`boundActivity` in `storage.ts`); before, a settlement, an expiry or a merge could drop it from a full
log.

<a id="a-decision-that-could-not-be-stored"></a>
**A decision that could not be stored.** Since the independent review of that work the tab remembers the
bots that it must not continue by itself (`held` in `controller.ts`). A bot enters the list when Pause
or Stop is pressed, and leaves it when the pause, or the stop, is stored. It also enters when a fault of
its own could not be stored. Automatic continuation never starts a listed bot. Before it looks for bots
to continue, it tries once to store each held decision (`storeHeld`); when that write succeeds, or the
ledger answers that the record no longer allows it, the bot leaves the list and the stored record
decides again. A manual Start or Continue that succeeds replaces a held Pause or fault, and so does
Delete. The held end of a goal is not replaced that way: a start by hand stores it first (see below).
Before, a Pause whose two writes both failed reported an error and left the record `running`; with an
extension wallet the next automatic check continued the bot, and an order went out after the Pause.

An automatic start looks at the list once more after its last wait and is refused for a listed bot.
Only a start by hand takes a bot off the list. And when a fault cannot be stored while a run of that bot
stands again, that run ends (`raiseFault`). The second independent review showed the gap: a turn fails
and is still storing its flag; automatic continuation starts the bot, which is not listed yet; both
writes fail and the bot is listed; the start then took it off the list, and the bot ran on without a
flag. A start by hand that falls into that same moment is ended as well, and the next try flags the bot.

Since the third review of 24 December a start by hand replaces only the fault that was held when the
start began. A fault that is held while the start is still working ends that start. Before, a Continue
could take a newer fault off the list, and the bot ran on without a flag.

Since the review of 25 December 2026 the list also takes the end of a goal. The bot is listed from the
price that shows the end until the ledger has answered, in a turn as well as at a start (see
[A goal's limit that is seen once](#a-goals-limit-that-is-seen-once)). The start of a bot with a goal
looks at a fresh price before it begins. If that price ends the goal, the start is refused, with
`bots.errors.goalComplete` or, when the result cannot be stored in two tries, with the failure of the
ledger. The page shows this for a start by hand; an automatic start says nothing. `storeHeld` then
stores the result before anything is continued, for live and for paper bots. If the goal was reset, has
begun a new period or holds a higher peak by now, the ledger takes nothing and the result is given up.
Before, the result was forgotten: the next automatic start could find a better price and continue a bot
whose loss limit had been reached.

A start by hand stores a held result first, and then decides on the record as it is stored. A Continue
at a better price is therefore refused with `bots.errors.goalComplete`, and the page shows the end.
While the ledger does not answer, the start fails with the ledger's failure and the result stays held.
The ledger can also answer that this is no end of the goal (`bots.errors.goal`). A target, for one,
counts only with a final order in the stored run of the goal, and another tab may have begun the bot's
record anew since. Then the result is given up, and the start looks at a fresh price like any other.
Until the last step of the review of 25 December 2026 every start by hand looked at a price of its own
and dropped the held result when that price did not end the goal. A live bot whose loss limit had been
reached could go on trading after a Continue.

The list is kept in memory only. It is gone after a reload, and other tabs do not know it.

Two smaller points from the same review: Pause no longer reports an error when the pause is stored and
only the second look fails, and the list is refreshed in that case too. And the pause that a tick stores
for a run that expired or lost its wallet gets a second try, as the page's own pauses do; before, one
failed write flagged the bot.

Three rules keep these decisions in force:

- Stop and Pause take the bot out of the starts in progress at once, so a hidden tab or a lost connection
  during an automatic start cannot cancel them.
- The session pause that the app saves by itself, for a hidden tab, a lost connection or a long gap
  between ticks, applies only to a run that is still open. It never overwrites a pause by the user, a bot
  in `attention`, or one that is idle or stopped.
- In the ledger a pause never replaces `attention`, also when both are written in the same instant.

**Resetting a goal that has ended.** The end of a goal leaves the bot `paused`. "Reset goal period"
(`resetGoal`) clears the result, and the next Start begins a new period with the holdings as they are.
Since the review of 25 December 2026 this works for a paper bot that is paused or in `attention`: the
bot is stopped first. Before, the ledger refused it with `bots.errors.goal`, because the bot was not
stopped. A live bot still needs a Stop first (`bots.errors.stopToEdit`). If the reset cannot be stored,
the bot stays stopped with its result, and the user can press the button again.

The button is offered for the run of the goal that the page shows. Since the last step of the same
review the reset compares that run, by its start and its opening value, with the stored one. If another
tab has begun a new run since, the press is refused with `bots.errors.session`, the list is read again,
and that run stays. Before, a paper bot that the other tab had paused was stopped, and a run that the
user had never seen was given up. A reset that the ledger refuses because another tab has started the
bot now reads the list again and says `bots.errors.stopToEdit`; before, it said `bots.errors.goal`.

<a id="start-and-continue"></a>
**Start and Continue.** Both reconcile the bot's own order and, as far as possible, the pending orders
of other bots on the same account. They refuse with `bots.errors.pending` while the bot's own order is
still open, and they reload holdings, state and activity from the ledger for every live bot.

Since the second review of 24 December both also compare the record they read first with the one they
read after the reconciliation. They refuse with `bots.errors.session` when the status changed, or when
the user's pause appeared or went. Before, a Pause that another tab stored during the reconciliation was
taken for one that the Continue already knew, and the run was restored. A reconciliation that settles an
order and leaves the status as it was does not refuse the start.

Since the independent review of that work they compare the approved settings as well
(`consentIdentity`), for every live bot and not only for Smart. A lower trade limit that another tab
saved during the reconciliation refuses the start and stays stored. The executor and the ledger make
the same comparison for the later parts of a start. Since the review of 25 December 2026 both also
compare the name and the AI settings there, and the executor looks whether it is still the same run (see
[Starts](#starts)).

Since the review of 25 December 2026 a start by hand first compares the bot that the page shows with the
stored record. It refuses with `bots.errors.session` when the mode differs or a reviewed setting does
(`reviewedSettings` in `policy.ts`: the assets, the strategy, the policy with its order limits, the
mode, the goal with the start and the opening value of its run, and the initial allocation). The
account and the network are not compared: a start fills them in from the wallet and the node that are
connected then, and checks them by its own rules. What the page shows is taken at the press, before the
start reads anything, because the page reads its list again at the end of every tick and that read
could otherwise end in the middle of the start and hide the difference. The page asks for the consent
to a live run by what it shows, and its list can be half a minute old. Before, a paper bot that another
tab had turned live in that time, or a bot whose order limit it had raised, could start without that
consent. A new name and new log entries do not refuse the start. An automatic continuation is not
compared, because it asks nobody, and neither is a bot that the page does not list yet.

A Continue also compares the end of the run. The page shows until when a continued run goes on, and
another tab can stop the bot and start it again, which begins a run that ends later. If the stored end
is another one than the page showed at the press, the Continue is refused with `bots.errors.session`,
the list is read again, and the next press continues until the end that the page shows then. A bot that
was only stopped has no end, and the Continue is told that the run has ended, as before. A Start is not
compared this way: it shows a length, and begins a run of its own. The review of the last step found
this, and it was so before: a live bot could trade up to one session length longer than the page had
shown, with the limits that were shown.

Changing between paper and live mode ends the run and clears its deadline. Switching back to the
original mode does not restore the run. Continue checks for a running, paused or attention record
before asking for a provider, a lock or a wallet. An idle or stopped record with a future deadline
left by an older version gets `bots.errors.runEnded`. Use **Start** to begin a new run.

Every start by hand that is refused, for this or any other reason, reads the list again, so the next
press decides on what is stored. That includes a start that failed late, after it had stored the opening
of the goal: the page shows that opening by then. If the list cannot be read again and the page still
shows something else than is stored, the next press is refused as well.

The run of a goal is part of the comparison on purpose. A goal goes on over a Stop, and the value that
it began at decides where its loss limit ends the next run. After a run that another tab started and
stopped, a bot with a goal is therefore refused once here, and starts at the second press.

A first start from a review, the Autopilot's for one, shows the draft of that review and not the list.
So the start also compares the draft that the scheduler keeps for the review with the stored bot, in
the same settings without the run of the goal. A first press that the wallet refused has stored the
draft already. If another tab has edited the stored bot since, every later press of that review is
refused with `bots.errors.session`, and the user reviews the bot again from its card. Before, the second
press authorized the edited limits while the review still showed the draft. A Smart bot was compared as
a whole before.

The Autopilot's Resume opens a review of a copy of the bot, and that copy does not follow the list while
the review is open: new figures must not appear under a consent that was given for others. Since the
last step the press compares the bot in the page's list with the reviewed copy (`assertReviewed` in
`useAutopilot.ts`, by `reviewedSettings`), in the same instant in which the scheduler takes its own look
at the list. If they differ, or the bot is gone, the press is refused with `bots.errors.session` and
nothing is signed. After any failed press of such a review, the review shows the bot as the list has it
by then (`reviewAgain`), so the next press confirms those figures; an edit can also arrive while the
wallet is being asked, and the failure is another one then. A bot that can no longer be started from
the review, because it was deleted, was turned into a paper bot or its goal has ended, closes the
review, and the reason stays on the screen. Closing it stops nothing. Before, a user could read 1 per
trade in the review and confirm an order of 9 after an edit in another window: at once when the page
had read its list again, or at the second press when it had not. And a bot that another window had
turned into a paper bot was started from the live review without a word.

The consent dialog shows the bot from the same list, and the page reads that list again every half
minute and after each action. Since the same review a consent that was ticked is cleared when one of
these settings of the bot under review changes while the dialog is open (`reviewedTerms` in
`BotsPage.vue`, by the same `reviewedSettings`), so the user ticks again for the limits that the dialog
shows now. The same holds for the end of the run that the dialog of a Continue shows. Before, the dialog
showed the new limits and the consent stayed ticked. A new name or log entry leaves it ticked. The
dialog does not show everything that clears the tick; see
[the consent dialog does not show the goal or the rule](#known-limits).

A tab keeps the connection to an AI provider by the bot's ID. Since the same review it also keeps which
provider, model and endpoint the stored bot named when the connection was made (`providerOf`). A start,
a turn and a strategy suggestion compare them with the stored bot. If it names others by now, nothing is
asked: the connection is given up, the page shows `bots.errors.provider`, and the user can connect
again. A running bot goes to `attention`. Before, the questions went to the former provider at the cost
of its key, while the page showed the new one. A strategy suggestion reads its prices first, which can
take a while, and compares the connection with the bot as it is stored after that. An edit of the
provider, the model or the endpoint gives the connection up only once the edit is stored; before, an
edit that the ledger did not take cost the user a connection that was still the right one.

A start whose last refresh of the page fails is no longer reported as failed. The run is stored and has
begun, and the page keeps the list that it has until the next tick. Before, the session was ended and
the user saw `bots.errors.storage`, although the record said `running`.

**Automatic continuation.** A run that was interrupted, for example by a reload, is continued through
the same start. It shares the 30-second limit above and a check that is under way with the ticks, so one
pass reconciles each owner of a pending order at most once, however many bots it tries. An owner the
user paused stays paused by the user when its order is resolved, and the other bots of the account can
then continue. A bot whose Pause, Stop, fault or end of a goal could not be stored is not continued
until that is stored (see above).

## Proof that an order expired

Live orders are signed with a mortal era of 64 blocks. The chain accepts such a signature only in the
blocks after the era's first block and before its end. The executor stores the first block at which the
order can no longer be included as `BotOrder.expiresAtBlock`. It derives that block from the period and
phase inside the signature and from the chain height read before and after signing, plus
`BOT_ERA_READ_SLACK_BLOCKS` (8), so the stored value is never too early.

`receipt` returns an expiry only when all of these hold in one call:

1. The finalized height is at least `expiresAtBlock + BOT_EXPIRY_MARGIN_BLOCKS` (2).
2. Every block from `signedAtBlock − BOT_EXPIRY_SCAN_LEAD_BLOCKS` (72) to that height was read, and none
   contains the order's transaction hash.
3. Each scanned block names the previous scanned block as its parent.
4. A second read of the finalized head is at or above the last scanned block, and the hash at that height
   still equals the scanned one. Together with the parent links, this makes every scanned block finalized.
5. The connection and the network did not change during the scan.

Anything less returns "not found" and the order stays reserved. A block that does contain the order is
verified as before, wherever in the range it lies. Since the second review of 24 December it is settled
only after the same second look as in point 4: the finalized head, read again, is at or above that
block, and the hash at that height still equals the block's. Otherwise the answer is "not found" and the
order is looked for again. Before, a node reached by a reconnect during the scan could make the app book
a fill from a block that was not final on that node. A found order costs about four more requests.

Since the third review of 24 December the second look asks one question more (`stillFinal`). The node
that names the order's block at its height must also name the finalized head at the head's own height,
and when both heights are equal, the head must be the order's block. The first version read the head and
the hash at the order's height one after the other, so two nodes that answered in turn could each give a
true answer about a different chain. A connection that alternates between a node on a fork and a node on
the main chain at exactly these reads could still pass; that was found by reading and not reproduced.

A node that is briefly behind does not flag a bot. Two answers are read as "not known" since the
independent review of 24 December:

- **Another block at the hint's height, or none.** When a finality notice names a block and the node
  names another at that height, nothing is read from the block and nothing is settled. The order stays
  pending and is looked for again without the hint.
- **A block without its body.** A node that knows a header but not yet the body answers `null`, which
  the library decodes as block number 0. The scan reports that as no answer (`bots.errors.network`). It
  never counts as a block without the order, so no expiry can be proved over it.

Any other difference in a block's number or hash is still `bots.errors.receipt`. Before, both answers
ended the wait and flagged the bot.

The ledger checks the proof again, against its own copy of the order, before it releases anything
(`provesBotOrderExpired` in `order-expiry.ts`). It accepts an expiry only for a `submitted` order with a
stored hash and envelope digest, a zero fee and a zero output. The proof is kept on the order as
`BotOrder.expired`. A stored `expiresAtBlock` that is impossibly close to `signedAtBlock` makes the order
never expirable.

The 72-block lead covers any era of up to 64 blocks, whatever its phase. With the library's own signing
the era starts at the signing header, and 8 blocks would be enough. The wider range also covers a wallet
that builds the era itself. While the chain is not yet final past the era, the scan starts
`BOT_RECEIPT_SCAN_LEAD_BLOCKS` (8) below `signedAtBlock`, because an expiry cannot be proved then.

Orders signed before `expiresAtBlock` existed use `signedAtBlock + BOT_LEGACY_EXPIRY_BLOCKS` (128) as the
era's end.

**Time budget.** The scan reads 16 blocks at a time and has 30 seconds. Measured with the real
`ApiPromise` and `WsProvider` on an in-memory socket, a full scan needs 47 request rounds (59 for an
order signed before `expiresAtBlock` existed), so it completes when the node answers within about 0.64
seconds per request (0.51 seconds). A scan that runs out of time leaves the order pending. The next
attempt needs 16 to 19 rounds, because blocks already read are answered from the provider's call cache.

## Reads that fail

polkadot-js keeps the answer of every read by block hash, and the app turns that cache's expiry off.
Unpatched, it also kept a failed read, and one layer up the failed registry lookup of a block. A scan that
a dropped connection interrupted then failed again without a new request, also after the provider had
reconnected, until the page was reloaded.

Two repository patches change that for the whole app, not only for bots:
`.yarn/patches/@polkadot-rpc-provider-npm-16.5.6-subscriptions-failed-calls.patch` and
`.yarn/patches/@polkadot-rpc-core-npm-16.5.6-failed-registries.patch`.

- A failed read is shared by the callers already waiting for it and is never reused. The next call sends
  a new request.
- The same holds for a block's registry lookup, which is a header read and a runtime-version read.
- `null` for a header or a block is asked again, because a node also answers that while it does not know
  the block yet. `null` from other reads, such as an absent storage value, is a true answer and stays
  cached.

Successful reads are reused as before, so a retried scan still reads only the blocks it is missing.

The patch observes each failure itself, so a failed read that no caller handles no longer raises the
browser's `unhandledrejection` event. Callers receive the error as before, and the app has no handler for
that event.

## Known limits

- **A minute without a new final block still pauses the bots.** The 60-second check cannot tell a
  sleeping computer from a chain whose finality stalls or a node that stops sending blocks. Every bot in
  the tab except goal bots is then paused, paper bots included. With an extension wallet the bots
  resume by themselves. With the built-in wallet nothing checks a pending order while paused: it stays
  reserved, without a warning, until the user presses Resume and enters the password.
- **A wallet prompt that stays open.** With an extension wallet the scheduler waits for the answer, and
  the other bots of the tab wait behind it. The bots are no longer paused after a minute. An order
  approved more than 30 seconds after it was prepared is refused (`assertPreparedContext`): nothing is
  sent, its reservation is released, and the bot goes to `attention` with `bots.errors.intent`. Before
  the fix for the 60-second pause, a prompt open for more than a minute left the bot paused, and an
  extension wallet resumes a paused bot by itself. A reviewer's temporary test with the real executor
  showed the new outcome for answers after 48 seconds, 90 seconds and 10 minutes.
- **A Pause during a wallet prompt frees the account for another tab.** A Pause or a Stop in this tab
  while the wallet asks about an order ends the bot's session. If no other bot of the account runs in
  this tab, the account's lock goes back, although the prompt is still open and the app cannot close it.
  Another tab can then take the account, release that order as one that was never sent, and ask for a
  signature of its own. The user may see two prompts. A late answer to the first is not sent. How a
  wallet extension shows two such prompts was not checked. Found by reading; not run.
- **A tick that never ends is only warned about.** If a read inside a tick never returns, or a wallet
  prompt stays open, the bots stay shown as running and nothing is evaluated, exits included. After three
  minutes the Bots page shows a warning. Nothing is ended or repeated by it. The warning covers the bots
  of the tick, not exact goals, which have their own runtime. It is shown on the Bots page only. A
  hidden tab whose timer the browser slows to more than a minute between runs may never show it. It can
  also show although work goes on: a bot's turn that waits for a check of open orders which an automatic
  start began does not hear of that check's steps, and the warning shows when the turn waits for more
  than three minutes.
- **An ordinary failure after a sleep is put down to the sleep.** When a step fails before sending and
  the scheduler finds on that call that the computer slept, the bot is paused and the error is dropped.
  A cause that remains shows again when the bot runs again. Faults are kept (see above). One case is not
  sorted: a prepared order that no longer matches what was reviewed (`assertPrepared` in `policy.ts`)
  counts as ordinary, because it also happens to an order that simply grew old during the sleep.
- **A receipt read that fails every time shows late.** Every failed request of the order scan counts as
  no answer. That includes a failure inside the library, such as a block that it cannot decode, which
  the scan cannot tell from a dropped connection. Such an order stays reserved, and nothing is shown
  until the 30-minute limit flags the waiting bots.
- **A receipt that contradicts the order flags a running bot even if another tab finished the order
  meanwhile.** The executor stores nothing then, and the scheduler flags the run that stands. The same
  holds for a refused send whose finished order lacks its evidence. Where `flagBot` is missing or
  fails, the full save also flags a bot whose order was finished.
- **A second receipt for a finished order is not compared.** `settleOrder` returns for an order that is
  no longer pending. The ledger does not book twice, but a second receipt that names another fee,
  output or block than the first goes unnoticed.
- **A fault flags a bot that something other than the user paused.** `flagBot` keeps a pause only when
  the log says that the user pressed it. A bot that its campaign paused, or that a completed goal paused,
  goes to `attention` when a fault of its own is stored. Resuming the campaign is not blocked by this.
- **A pause stored by another tab can still be overwritten for a live bot,** by `attention`, when a step
  of its turn fails and the ledger's flag transaction fails as well: the record is then read and saved
  in two steps. The same two steps remain on a ledger without `flagBot` or `pauseBot`, which only tests
  use. For a paper bot the ledger refuses the second step since the review of 25 December 2026.
- **A paper bot's start can still replace an edit that lands at the last moment.** The start reads the
  bot once more right before its save and refuses when another tab has edited it. An edit that is stored
  between that read and the save is replaced, because the ledger compares only the mode, the status, the
  user's pause and the end time there. That is a moment of milliseconds. The bot runs with the older
  settings, and the user has to repeat the edit. Paper bots move no money. A live start compares the
  settings in the transaction itself.
- **A first start can drop a log entry.** The start of an idle or stopped live bot stores the log that
  it read. An entry that another tab adds after that read, such as a fault that is logged on a stopped
  bot, is replaced. The name, the provider, the model and the endpoint, which a start replaced as well,
  are compared since the review of 25 December 2026.
- **A receipt for an order that another tab finished in the same moment.** If the write of a verified
  receipt fails and the stored order is no longer pending, the failure is raised. The scheduler can then
  flag a bot whose order is booked.
- **A release that fails twice keeps the order reserved.** The bot is then flagged with
  `bots.errors.pending`, and cannot run again until that order is resolved. It is released once its
  expiry is proved.
- **A flagged bot gets no chart point when the executor stores the flag.** The scheduler adds a point
  of a held guarded lot only when it writes the flag itself. An ordinary failure before sending is now
  flagged by the executor, so that point is missing. The next evaluation adds one.
- **A campaign paused in another tab.** The question is answered by this tab's scheduler. A tab that
  pauses the campaign tells the others over a browser channel. Where that channel is missing or a message
  is lost, the pause is noticed only by the executor's next read of the campaign. One race remains
  between that last read and the sending.
- **A campaign's clean-up names the campaign, not the grant.** A start that fails takes its grant back
  by the campaign's ID, and so does the pause at start-up. If another tab paused the campaign and
  started it again in between, the late clean-up ends the newer grant.
- **A start can be refused until the next block.** A start that is refused for a silence does not
  record it, and neither does the timer while blocks are subscribed. A start is therefore refused until
  the next block or tick. This is kept on purpose: automatic continuation tries again every 30 seconds,
  and if the timer recorded the silence, the bots would be continued and paused again about once a minute
  for as long as a chain produces no final block.
- **Pause on a campaign's bot is checked against the page's list.** The page no longer offers Pause and
  Stop for such a bot, and any other caller is refused with the campaign note. Stop reads the record
  again before it decides. Pause does not, so a caller with a stale list could pause one member by
  itself.
- **A campaign bot's status line says less.** It no longer says that the browser is offline or that its
  run has ended, because those texts ask for a single-bot action. It shows "Paused" and the note.
- **A rejection that can never be stored.** If the ledger cannot store a rejected order check at all,
  only that bot's session ends and the page shows the reason. The record stays `running`, so the check is
  made and reported again.
- **Who paused a bot is read from its log.** The ledger has no field for it and no identifier for one
  activation of a bot. A clock that is set back no longer hides a pause, and a full log no longer drops
  it. Two cases remain: a full save of an older snapshot that carries a newer status entry of its own,
  and a delayed write from an earlier activation, can still make a pause look like the session's or the
  user's wrongly. A campaign's pause sets `paused` without a status entry. Closing this needs a change
  of the stored format.
- **Two log lines can read the same.** After a sleep the bot's pause and the release of its order are
  both logged as "Session paused".
- **A paper bot is checked before its evaluation only.** A sleep while its quote is read is noticed by
  the timer, as before. Paper bots move no money.
- **An order that the node refuses stays reserved.** `execute` sends the bot to `attention` and keeps
  the reservation, because once sending has started the app cannot tell whether the order reached a
  node. The order is released when another live bot of the account, or Resume, can prove the expiry.
  The message now says that a transaction is unresolved.
- **A flagged bot has no button that only checks its order.** A bot in `attention` with an open order is
  checked again when another live bot of the account runs, or when the user starts it. For a Smart bot
  the page offers only a new Start there, which needs a new review. Reading the code suggests that this
  Start is refused while the old order is open, because the earlier review was used up; that was not
  run. A "Check order" action that asks no wallet would close this. It needs a new button and a new
  text in 31 languages, and is left for the owner.
- **The era's end rests on the heights that this tab read.** The executor reads the chain height before
  and after the signature and allows 8 blocks on top. The library builds the era from a header of the
  same connection, so the bound holds on one node. If the connection moved to a node more than 8 blocks
  ahead for the signature and back to an older one for the second read, the stored end would be one era
  too early, and an order could be released while it can still be included. This was found by reading
  and not reproduced. Orders signed before `expiresAtBlock` existed rest on the 128-block rule alone.
- **A first start that is refused can leave a run that continues by itself.** The allocation stores
  `running` before the start's last checks. If the computer sleeps in between, the start is refused and
  the record is paused as an interrupted run. With an extension wallet the app then continues it,
  although the user saw a failed start. Found by reading; not changed.
- **A Start right after another tab was closed can be refused.** The tab that closes stores the session
  pause of its run. If that lands while a Start in this tab is under way, the start is refused with
  `bots.errors.session`, although the user decided nothing else. While a minute or more of the run is
  left, the next check continues a paper bot or a live bot with an extension wallet by itself, with the
  old end time and not the fresh one that the user asked for. A bot that asks an AI provider, or needs
  the password, waits for a second press. A reviewer's test showed this for a live bot. Nothing is lost.
- **A start can name another reason than the goal that has ended.** The end of a goal that another tab
  stores while a start waits also changes a record that was running, in `attention` or paused by the
  user. The scheduler and the executor usually compare the status before the ledger looks at the goal,
  so the page shows `bots.errors.session` and not `bots.errors.goalComplete`. A paper start whose status
  did not change is refused with `bots.errors.goal`, the message for a goal with wrong settings, also
  when the other tab stored a higher peak; the next press works then. Nothing is started in any of these
  cases, and the list shows the state of the goal at its next refresh. An engineer's test showed this
  for live bots. The paper case was found by reading and not run.
- **The refusal does not say which setting changed.** A start or a "Reset goal period" that is refused
  because the page showed other settings, another run of the goal or another end of the run than the
  ledger holds names only the session (`bots.errors.session`: "inactive, expired, or no longer matches
  this wallet"). The list is read again, and the user has to compare the limits. No new text was added,
  because the catalogs of 31 languages were being changed by other work.
- **One refusal that the user did nothing for.** The comparison with the page refuses once, and the next
  press works, in these cases that reviewers' tests showed: after a run that another tab started and
  stopped, for a bot with a goal (on purpose, see [Start and Continue](#start-and-continue));
  after a first start that was stored while the refresh of the list at its end failed; after an
  edit that was stored while the list could not be read afterwards; a "Reset goal period" after another
  tab has begun the first run of the goal or has reset it itself; and a Continue after another tab has
  stopped the bot and started it again.
- **The consent dialog does not show the goal or the rule.** For a bot that is not Smart it shows the
  pair, the capital, the amount, the pace, the fee budget, the length or the end, the order limits, the
  slippage and the price impact. The loss limit and the target of the goal, and the kind and the
  threshold of the rule, are on the page behind it. When another window changes one of them while the
  dialog is open, the tick is cleared and the dialog looks exactly as before. A user who ticks again
  starts the bot with a loss limit or a rule that the dialog never showed. The amounts and the order
  limits are shown and hold. This was so before; then the tick stayed. The last reviewer's test showed
  it. Showing the goal and the rule in the dialog changes a page that other work shares, and is left for
  the owner.
- **The settings form of the Bots page can be older than the list.** The form beside Start and Continue
  is a copy that is made when the bot is selected or saved in this window. It is kept apart from the
  list on purpose, so that a refresh does not discard what the user types. After an edit in another
  window the form can show the old limits while the list has the new ones, and the scheduler compares
  the list. A paper Start, and a Continue of a live bot with an external wallet, start at once without
  a dialog, with the stored limits and not the ones in the form. The external wallet still asks for
  each swap. A live Start, and a Continue with the built-in wallet, go through the consent dialog, which
  shows the bot from the list. A Save from such a form also stores its old values: when another window
  has lowered an order limit and this window then saves only a new name, the limit is the old, higher
  one again, without a word (see "Of two edits the later one stands" below). No order goes out unseen
  for that: a live Start shows the limit in the dialog. This was so before. Found by reading in the last
  step of the review of 25 December 2026, and shown by the last reviewer's tests. What the form should
  do is left for the owner.
- **A held end that the ledger refuses is tried again at every check.** It stays held in that tab until
  a start by hand gives it up or the page is reloaded. Each try writes nothing. A reviewer's test showed
  it for a target that this tab saw and could not store, after another tab had changed the bot's mode.
- **The no-progress warning can come early after a Pause in the middle of a turn.** A Pause clears the
  count of turns that ended without an answer from the ledger. A turn that is under way at the press
  notes itself after that, when its reads fail. If the user continues within a minute and the reads keep
  failing, the warning shows up to 50 seconds before the three minutes are over. Nothing is lost or
  ordered. An engineer's test showed it in the last step of the review of 25 December 2026; the code was
  left as it is.
- **A start can set the time of the last evaluation back.** A save over an open live run keeps the later
  time, but the allocation of a start stores the time that the start read. When another tab stores an
  evaluation in between, the next one comes a little early. A Smart bot refuses such a start. No way was
  found in which an AI bot asks twice because of it. Found by reading; not run.
- **Automatic continuation is not bound to the wallet app.** The stored run names the account and the
  network. If the same account is connected through another wallet extension later, the interrupted run
  continues with that one, and its prompts go there. This was so before. A reviewed Smart Start has a
  smaller gap of this kind. The scheduler compares the reviewed wallet app for the last time before it
  calls the executor, and the executor notes the app only when the start has its turn and holds the
  account's lock. If the user connects the same account through another extension in between, the start
  goes on with that one. The account, the network and the settings are compared all the same. Found by
  reading; not run.
- **The same account in another address format.** A Smart run compares the stored account text with the
  connected one. Reading the code suggests that the same key shown with another network prefix is
  refused as a changed review, which would leave an open lot waiting. Not run.
- **A declined Smart order can hide an order that grew too old.** When the fresh quote arrives after the
  30-second limit and is declined, the order is released as declined and the session continues, where
  the age rule would end it. Nothing is sent either way.
- **A flag written by the fallback or by the 30-minute limit does not name its order.** If another tab
  finishes the order between the read and the write, the bot is flagged all the same.
- **A prepared order that contradicts itself is an ordinary failure.** A changed digest or call inside
  the prepared order has the same message as an order that only grew old, so it is dropped when the run
  has ended. Telling them apart needs an error type of its own in `policy.ts`.
- **A read that keeps failing costs a request each time.** Before the patches described under
  [Reads that fail](#reads-that-fail), a repeated failure was answered from the cache without traffic.
  The repeats found by reading the app are slow: the bridge's Ethereum history about once every
  2 seconds, the Get TS progress about once every 10 seconds, a bot's order check up to 16 reads every
  30 seconds, and the Burn page's scan up to about 250 reads a minute, only while burns are not indexed.
- **Discovery campaigns.** Campaign marks are skipped while an order is pending, and a gap between marks
  pauses the campaign. A late order therefore still pauses a campaign bot's campaign. The fix for the
  60-second pause does not change this: in a reviewer's test an order open for 72 seconds paused the
  campaign, and one open for 48 seconds did not. A campaign also
  withholds a bot's live feedback when any of its orders has no finalized receipt
  (`discovery-live-feedback.ts`), which now includes a declined or expired order, as it always included a
  cancelled one. Both rules were left as they are.
- **An order list that only fails after the check.** A run of failed reads ends with every read that
  succeeds. If the read before the reconciliation works and the one after it keeps failing, the limit is
  never reached. The bot waits, and the 30-minute limit applies.
- **A bot list that stays unreadable ends every run of the tab.** After three failed reads over at least
  30 seconds every session ends and nothing is stored, because nothing can be. The records still say
  `running`. With an extension wallet the runs continue when the ledger answers again; with the built-in
  wallet they wait for the password.
- **A held decision lasts as long as the tab.** The list of bots that must not continue by themselves is
  not stored, and neither are the noted peaks and ends of goals. After a reload, or in another tab, a
  record that still says `running` is continued. A loss limit that was reached, or a peak, is then
  forgotten when the ledger did not take it: only a later price can end the goal, and the limit is
  measured from the last stored peak. This needs a ledger that refuses its writes, or a Pause or a lost
  connection right after the price, and a reload before the next check about half a minute later. The
  retry can also store the old pause or fault on a run that another tab started in the meantime. A held
  end of a goal does the same to a run that another tab continued in the same goal period: the run is
  paused, the goal counts as ended, and the bot starts again only after the user resets the goal. The
  price had really reached that end, but the user sees a run stop that looked healthy. Closing this
  needs a new stored field, an identifier of the run or the held decision itself, and is left for the
  owner.
- **An end or a peak that only the executor sees can be lost.** Before it signs and before it sends, the
  executor checks a drawdown goal against prices of its own, and it writes what it finds once
  (`saveTradeGoal`). If that write fails, no order goes out and the bot is flagged with
  `bots.errors.storage`. The scheduler never saw the price, so nothing is noted. After a Continue the
  loss limit is measured from the last stored peak or from the price at that time, whichever is higher,
  and an end counts only if a later price shows it again. It needs a ledger that fails at that one
  write. Found by reading; not run.
- **The run list can say that a held bot is about to continue.** It reads the stored record and does not
  know the tab's list. Not run.
- **A campaign's marks still stop on one failed read.** The check that records a campaign's marks is
  outside a bot's turn. One failed ledger read there ends that campaign's runs, as before.
- **A campaign list that cannot be read at the end of a tick** is no longer reported, when it is the only
  read that fails. The page keeps the list that it has.
- **The cost of an AI answer can still be lost** when the ledger refuses it three times and the write
  that stores the failure does not take it either. Since the review of 25 December 2026 the flag of a
  live bot carries the cost, as the record of a paper bot did before. It is lost when that write fails
  too, when another tab paused, stopped, changed or flagged the bot meanwhile, when the run had already
  ended in this tab, and when the fault is held and stored later. The time of the question is lost with
  it, so the provider is asked again soon after Continue. In a reviewer's random runs of paper bots 41
  of 3,758 answers were not counted, all of them in runs where calls of the ledger failed. Of the 540
  answers in runs without failures none was lost. The page then shows too little usage. By reading, a
  write that the ledger stored but reported as failed would count an answer twice.
- **A strategy suggestion can go uncounted next to a lost cost.** A save of the whole record keeps the
  larger of each stored counter and does not add them up. When the cost of an answer is saved that way,
  after three failed writes, and a suggestion for the same bot stores its cost between the read and that
  save, the smaller of the two is missing from each counter. Only the usage shown on the page is too
  low. Found by reading; not run.
- **A provider can be asked again too early after Pause and Continue.** The evaluation time is stored
  only for a run that is still open. When the bot is paused while the provider answers and continued at
  once, the next turn asks again. A fill time that lies in the future, after a clock was set back, holds
  a live AI bot back without a line in its log.
- **A late answer can delay the first evaluation of a new run.** The cost of an answer is stored by the
  bot's ID and does not name the run that asked. If the user pauses a bot while the provider is still
  answering, perhaps switches it from paper to live, and starts it again, the late answer marks the new
  run as just evaluated. The provider is then first asked for it up to one interval later, and a run
  that is shorter than the interval may do nothing. Found by reading; not run.
- **A clock that is set back silences a bot.** If the computer's clock was ahead and is then corrected,
  the stored time of the last evaluation lies in the future. After a new start, and in every tick
  without a block number, the bot evaluates nothing until the clock has reached that time, which can
  take as long as the clock was ahead. Exits and the loss limit are not looked at either. Stop and Start
  do not help, and nothing is shown. This was so before. A reviewer's test showed it for a live and a
  paper bot. It needs a clock that was wrong while the bot ran.
- **A start by hand in the moment a fault is being stored is ended.** See
  [A decision that could not be stored](#a-decision-that-could-not-be-stored). The fault belongs to the
  turn before the start. The bot is flagged, and the user starts it again.
- **A ledger that fails at the same read in every tick is only warned about.** A run of failed reads
  ends with any read that succeeds, and a turn reads the bot list several times. If exactly one of those
  reads fails in every tick, the bot does nothing, stays `running` and is not flagged. Since the third
  review of 24 December the no-progress warning shows after three minutes. A turn that ends before the
  failing read, at a cooldown or behind an open order, starts the three minutes again. A bot with a
  research goal notes its check before its reads, so it tries once a minute and never shows the warning.
  The check of the third review's fixes found one more silent case, a paper bot with a drawdown goal at
  the last read before its fill, which shows the warning since the review of 25 December 2026. It found
  no other among 13 kinds of bots, every read, and ticks with and without blocks.
  The second reviewer of the earlier work produced the pattern only by construction. When every read
  failed at random, the failure was noticed: at 20% in five of six runs of six hours, at 30% and more in
  every run within an hour.
- **A Pause from another tab after the executor's last look does not stop that order.** The executor
  looks at the stored record for the last time right after the order is marked as sent, and it can take
  the order back until sending begins. A Pause or Stop that another tab stores after that look does not
  reach this order: it is sent, and its fill is booked on the paused bot. Nothing further is ordered. A
  Pause in the same tab is asked for up to the moment sending starts. The third review named this as a
  blocker. It was not changed: no later look exists at which one tab can still stop what it sends.
- **A Pause from another tab can come too late to stop a wallet prompt.** The executor's last look at
  the stored record before a signature comes before the signer reads the nonce and the chain. A Pause or
  Stop that another tab stores during those reads does not keep the wallet from asking. If the user
  approves, the executor reads the record again, sends nothing and releases the order. Found by reading;
  not run.
- **A Pause can also stop a run that another tab continued.** Pause stores the user's pause and then
  does so once more on the record as it is by then (see "Stop and Pause" above). If another tab
  continues the bot between the two, the second write pauses that run as well. The user sees the bot
  paused and has to press Continue again. Found by reading; not run.
- **Stop needs the node and the account's lock, also when no order is open.** Stop of a live bot first
  checks the bot's order, and that check takes the lock and asks for a connected node before it looks
  whether there is an order. While another tab runs a live bot of the same account, Stop in this tab
  therefore fails with `bots.errors.busy`. A run that was open is stored as paused by the user and does
  not continue by itself, but the bot can be edited or deleted only once a Stop has succeeded. Stop
  works in the tab that holds the lock, and here once that tab runs no bot of the account any more.
  Found by reading; not run.
- **A deleted bot can come back without a run.** The ledger creates a record that it does not hold when
  a late save of the whole record says `idle` or `stopped` and names no state that it expects. Edits
  name one since the review of 25 December 2026 and are refused. Two rare saves of a live bot that has
  already stopped are left: the last chart value after a Smart bot's complete sale, and a reason that is
  logged on a bot that does not run after the flag transaction failed. The user has to delete the bot
  again. It cannot come back as a run.
- **A late save of a live turn can undo an edit after a Stop.** The saves of a live bot's turn do not
  name the state that they expect. Over a stored `stopped` record such a save keeps the status and the
  larger usage counters and replaces the rest: name, strategy, policy, goal and the end time of the run.
  Holdings, log and fill time are kept once an order has settled. So when another tab stops the bot and
  edits it between the last look of a turn and its save, the older settings return. Nothing runs and
  nothing is signed, but the next Start would use them, perhaps with a higher order limit than the user
  had just set. The page shows the limit before that Start. It needs two actions in a moment of
  milliseconds, after this tab has given the account's lock back. The ledger refuses such a save when
  the approved settings of a Smart bot changed, and when the goal was reset after the Stop. The logged
  reason named above is saved the same way.
- **Of two edits the later one stands.** When two tabs edit the same bot that does not run, both name
  the same state. The edit that is saved last stores every setting of its own form, and the first one is
  lost. A run is not edited: an edit is refused for a bot that has to be stopped first, also when
  another tab starts it right after the edit has stopped a paper bot whose goal had ended.
- **An edit of an ended goal can stop a paper run that another window began a moment before.** Such an
  edit stops the paper bot before it saves. If another window presses "Reset goal period" and Start
  between the first read of the edit and that stop, the stop hits the new run, and the edit is saved
  without a word; the other page shows the bot as running until it reads its list. No money is
  involved, and a live bot has to be stopped by hand before any edit. The reviewer of the last step
  showed it with a ledger that is slow in just that moment; in 161 orderings without a delay it did not
  happen. Closing it needs a stop that names the state it expects, which is a change of the ledger and
  was left.
- **The Autopilot's review names a 24-hour session whatever the bot stores.** Its text is fixed. The
  Autopilot's Resume begins a new session of the length that the bot stores, and does not continue the
  old one. For a bot that the Autopilot made the two agree. If the length was changed in the settings,
  the run ends at another time than the review says. This was so before; the reviewer of the last step
  showed it. What the review should show is left for the owner.
- **The dialog of a Continue shows a wrong date after a Stop in another window.** While the dialog is
  open, the list is read again and the stored end is empty. The line "Runs until" prints that as a
  date, 1 January. The consent is cleared by then, and a press after a new tick is told that the run has
  ended. Nothing is signed. Display only, and so before; the reviewer of the last step showed it.
- **A goal reset and an edit in the same second can lose one of the two.** The reset saves the whole
  record that it read. An edit that another tab stores in between is replaced, unless it changed the
  goal, which refuses the reset. The other way round, the edit is refused, because the reset has changed
  the status; only for a bot that was idle already does it bring the old result back, and the user
  resets the goal again. In an engineer's random test one of 200 runs lost a paper bot's edit this way.
- **Another tab's newer live run can still be flagged in four cases:** when the record cannot be read
  after a failure, when a held fault is stored later, when the other tab paused and continued the run,
  which keeps its end time, and when the new run begins after the scheduler has compared the record and
  before the flag is stored, which is a transaction of its own. The flag goes by the bot's ID there. The
  new run then stands in `attention` with a reason that is not its own, and the user has to start it
  again. A paper run is never flagged that way. Closing this needs an identifier of the run in the
  ledger, a new stored field that is left for the owner.
- **Two runs with the same end time look the same.** The app tells runs apart by the mode, the status,
  the user's pause and the end time. A Stop and a new run that ends in the same millisecond would pass
  for the old run, and an edit that is reversed exactly is not seen, which changes nothing. The last
  comparison of a live start (`assertLiveControl`) leaves out the end time. The executor has compared it
  shortly before, and the account's lock keeps other tabs from starting the bot in between. No way
  through was found by reading. Closing this needs an identifier of the run, a new stored field that is
  left for the owner.
- **A ledger that takes five seconds to answer flags a bot with a goal.** The goal's check refuses a
  price that is five seconds old. When the read after the price takes that long, also with a failed
  first try, the bot is flagged with `bots.errors.stale` although its price was harmless. The user has
  to continue it. A peak or an end that the price showed is not lost: the tab has noted it and stores it
  later. When both tries fail, the turn ends without a word, unless the price ended the goal. Quick
  failures cost nothing. It needs a ledger that hangs, for example while the computer is very busy.
- **The block clock counts blocks, not time.** When many finalized blocks arrive at once after a delay,
  or some ticks carry no block number, a bot that asks an AI provider can ask before its interval is
  over. In the reviewer's simulation the closest question came at 0.4 of the interval. With regular
  blocks or on the timer it never came early.
- **A start by hand forgets another bot's rejection that could not be stored.** Such a start also checks
  the open orders of the account's other bots. If the executor rejects one of them and the ledger cannot
  store the flag, the start drops that finding; a tick keeps it for the next one. The other bot is
  flagged when a later check rejects the order again. If none does, that bot stands without a reason,
  and its order stays open and keeps refusing starts on the account with `bots.errors.pending`. No money
  moves. It needs a rejected order and a ledger that fails at the same time. A reviewer's test showed
  it.
- **The message for a refused late save names old market data.** `bots.errors.stale` is shown when the
  ledger refuses the save of a live bot because another tab changed it, and when it refuses an edit
  because another tab started the bot and stopped it again. It is also shown, for live and paper bots, when another tab reset
  or changed the goal right before a turn stores its progress: nothing is written then, the run ends in
  this tab, and the other tab's record stands. For the other refused saves of a paper bot nothing is
  shown since the review of 25 December 2026. No new text was added.
- **A paper bot with a guarded exit and a goal** ended its goal with a loss in an engineer's debug run
  right after a purchase, because the goal's valuation counted the held lot as nothing. Seen in passing
  and not looked into.
- **Two failed ledger reads in a row inside the executor still flag the bot.** The tolerance described
  under [A ledger that cannot be read](#a-ledger-that-cannot-be-read) is the scheduler's. The executor
  repeats a failed read once before sending. A second failure flags the bot with `bots.errors.storage`.
- **A ledger that never answers stops the tab's bots.** A read that stays silent on its first try, and
  every write, wait without a limit, in the executor and in the scheduler. Only the second try of a
  repeated read and the read that judges a refused send end after 10 seconds. The bot's turn then waits,
  the bots behind it too, and the page shows the no-progress warning after three minutes. Before the
  third review of 24 December a completely silent ledger left the executor after 90 seconds and stopped
  the scheduler at its next read instead.
- **A fault about a sent order, when the order list cannot be read either.** If the check of a sent
  order fails, the ledger answers that it changed nothing, and the read that would say why fails as
  well, the executor reports the fault as stored. When another tab had in fact finished the order,
  nothing was stored: this tab's run ends, the record stays `running` without a reason, and the next
  check continues it. The bot itself is not flagged (`live.spec.ts`).
- **A repeated "quote skipped" line of a refused order keeps its first time.** The ledger keeps the
  stored copy of a log entry while a live run stands. Since the third review of 24 December a repeated
  hold line without a transaction, which belongs to no order, takes the later time
  (`mergeLiveActivity`), so a working bot's last "no signal" no longer looks old. A line that belongs to
  an order still shows the time it first appeared.
- **The 30-minute limit needs a running session.** After a reload, a bot with an open order has no
  session. It is stored as running and shown as interrupted. Continue refuses with `bots.errors.pending`
  until the order is resolved, and nothing moves the bot to `attention` by itself.
- **What the patches leave alone.** rpc-core also remembers a failed lookup of a block hash by number,
  which only `eth_*` calls use. A node that knows a header but not yet the block's body answers `null`
  for the body, and polkadot-js decodes that as block number 0 for the caller that asked; calls made
  within about two seconds can share it. The next call asks again. The order scan reads such a block as
  no answer and asks again at its next attempt. Upstream's changelog lists
  a fix to the provider's cache class in 17.0.1 (list corruption when the last entry is read); that class
  was not examined here and the patch does not touch it. Both patches must be made again when
  `@polkadot/api` is upgraded. The provider patch drops late messages of a closed subscription for five
  minutes by its ID, and clears old IDs only when another subscription closes. A node that gave the
  same ID to a new subscription after that time could lose that subscription's first message. Whether
  the node reuses IDs was not checked.
- **Cancelling and sending at once.** Storage lets a cancellation that has already begun finish after
  sending was marked as begun. The executor takes these steps one after another, so no caller in the
  app can do both. A second caller would need a ticket that knows both states.
- **One node's word.** Absence rests on the answers of the connected RPC node. Block bodies are not checked
  against the header's extrinsics root.
- **A corrupted ledger.** A stored `expiresAtBlock` that is wrong but plausible would shorten or lengthen
  the wait.

## What is not verified

- **The chain's behaviour beyond one validator.** The era arithmetic was checked against
  `@polkadot/types` as installed, in 800,000 random cases, and read against `@polkadot/api-derive`.
  Local-chain tests a and e of the [chain test plan](reports/smart-prospect/chain-tests.md) ran on
  23 December on private chains at runtime 142 ([results](reports/smart-chain-tests/README.md)). An
  expired order was refused or dropped and never included, also at the edges of the era. The app
  released an order only after every block of its era was final and read, and not while one block was
  withheld. Several validators, forks and a finality stall were not tested.
- **The nonce on a node that still holds the expired order.** The next order takes its nonce from
  `system.accountNextIndex`, as before. In chain test e the freed nonce was used again and the order
  filled. There the node that answered had never held the expired order. A node cut off from the
  validators kept such an order in its pool until it was connected again.
- **A real browser and wallet.** Unit tests use a mocked chain, wallet and clock. Chain test e ran the
  bundled order code in a Node process against a private chain, with stand-ins for storage and the
  wallet extension, and without a page. No live order was placed. Hidden tabs, sleep and a wallet prompt
  that is approved late were not tried, before or after the fix for the 60-second pause. The two patches
  were tested with the real `ApiPromise` and `WsProvider` on an in-memory socket, and the order scan
  also against the private chain.
- **Translations.** The four new messages (two order messages, the no-progress warning and the campaign
  note) were written by a model in all 31 catalogs and have had no native-speaker review. The Akkadian
  and Egyptian entries are generator filler, like the other bot messages in those two catalogs.
- **The page changes in a browser.** The warning line and the campaign note were checked in component
  tests only.
- **Two tabs.** The rules about a Pause, a Stop or a flag that another tab stores were tested with two
  storage objects over one in-memory database, not with two real tabs that share IndexedDB and the
  browser's locks. A transaction that the browser aborts was imitated by a write that fails.
- **The second look at finality** was tested against a mocked node. No node that lags or forks was used.
  A node that names no block at a height, or has a header without its body, was imitated through the
  real `ApiPromise` and `WsProvider` on an in-memory socket.
- **A ledger that fails for a moment** was imitated by reads and writes that reject once, twice or for a
  while. No real IndexedDB outage, full disk or private-mode limit was tried.
- **The cooldown after a campaign's pause** was tested with the campaign spec's stand-ins for the ledger
  and the executor, and the stored usage of an AI answer with a stand-in for the provider. Neither was
  run with the real executor, on a chain or in a browser.
- **The three parts together** run in `order-flow-together.spec.ts`: the real scheduler, executor and
  ledger with the real receipt scan, account lock and order preparation, and stand-ins for the wallet,
  the chain, the provider, the clock and the browser's database and locks. Only an extension wallet is
  used there. The second tab only writes to the ledger and has no scheduler of its own, and a write that
  is stored but reported as failed is not covered.
- **The work after the third review of 24 December** had unit tests only, like the work before it. The
  closed database connection, the account's lock between two tabs and the 10-second limit were not
  tried in a browser. The store of research results (`experiment-storage.ts`) still keeps its
  connection the old way.
- **The work after the review of 25 December 2026** had unit tests only, with an in-memory database and
  stand-ins for the wallet, the chain, the provider and the clock. In most of them the other tab only
  writes to the ledger. Some tests of the last step run a second scheduler on the same in-memory ledger,
  and the Autopilot's review is tested with the real Autopilot, scheduler, executor and ledger together.
  No two real tabs, no real IndexedDB and no wallet were used, and nothing of this review's work was run
  on a private chain or in a browser. The [known limits](#known-limits) that this review added with the
  words "found by reading" were traced through the code and not reproduced. Who reviewed the work, and
  with what numbers, is in the
  [chain-test results](reports/smart-chain-tests/README.md#a-third-release-review-and-two-windows).

## Code and tests

| File                                           | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/features/bot-trading/order-expiry.ts`     | Era end, scan window and the proof check. Pure functions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/features/bot-trading/live.ts`             | `execute` (declines, the 90-second watch, `judgeRefusal`, the `withdrawn` question, faults, `storeFailure`, `saveAttention`, `finishedElsewhere`, `bookReceipt`), `releaseUnsent`, `authorize` (which run a start may continue, `sameSettings`, `editableSettings`), `lookingFirst`, `receipt` (the scan, `stillFinal`), `readTwice`, `withinReadLimit`, `releaseLease`                                                                                                                                                                                                                                                                                                         |
| `src/features/bot-trading/execution-faults.ts` | `BotFlagged`: what the executor tells the scheduler about a failure it stored                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/features/bot-trading/storage.ts`          | `settleOrder`: expiry and declined releases. `saveBotRecord`: `attention` is kept, late saves are refused, `expected` (`BotControl`, `hasControl`). `allocate`: `goalStateAtStart`, `sawHigherPeak`, `assertLiveControl`. `flagBotRecord` (with the cost of an answer), `pauseBotRecord`, `addUsageRecord`, `boundActivity`, `mergeLiveActivity`. The ticket of a submitted order. `transact`: a closed connection                                                                                                                                                                                                                                                              |
| `src/features/bot-trading/run-continuity.ts`   | `pausedByUser`, `runWasInterrupted`, `nextStatusTime`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/features/bot-trading/controller.ts`       | `checkPendingOrders`, `checksInProgress`, `reconcileOwners`, `flagFault`, `raiseFault`, `awaitsPendingOrder`, `readLedger`, `findAfterUse`, `findAfterPrice`, `observe`, `unstoredPeaks`, `raisesPeak`, `controlOf`, `savePaper`, `DecidedElsewhere`, `storeCost`, `providerOf`, `noteEvaluated`, `noteUnreadTurn`, `forgetClocks`, `saveUserPause`, `checkGoal`, `storeGoal`, `storeHeld`, `markAwake`, `sleptDuringTick`, the start rules (`approvedSettings`, `editedSettings`), what a page shows at a press (`shownSettings`, `settingsOf`, `shownGoalRun`), a refused edit or reset (`mustStopFirst`, `refusedChange`), the no-progress watch, the count of interruptions |
| `src/features/bot-trading/policy.ts`           | `consentIdentity`, and `reviewedSettings`: the same without the account and the network                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/features/bot-trading/useAutopilot.ts`     | The review of a resumed bot: `assertReviewed`, `reviewAgain`, `resumable`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/features/bot-trading/pages/BotsPage.vue`  | `reviewedTerms`, which clears a consent when the reviewed settings change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Specs, all under `tests/unit/features/bot-trading/`: `order-expiry.spec.ts`,
`live-order-recovery.spec.ts`, `ledger-control.spec.ts` (the pause transaction, `onlyRunning`, the
comparison in `allocate`, the end and the peak of a goal at a start, the cost that goes with a flag, a
save that names the control state it expects, the time of the last evaluation and the bounded log),
`controller-pending-orders.spec.ts`, `controller-order-ledger.spec.ts` (the controller against the real
ledger, including a ledger that fails for a moment, the held decisions with the end of a goal that a
start or a turn saw, a peak that could not be stored, a paper bot that another tab decides about or
edits, an edit of a bot that another tab starts, a bot that the page shows with another mode or other
settings than the ledger, an AI connection whose bot names another provider, the reset and the edit of
a goal that has ended, a Start that is refused for something that another window stored, a held end
that the ledger does not take for one, two checks of open orders at the same time, the no-progress warning at the last read before a
paper fill, the reads after an order and after a used-up close or a paid answer),
`controller-campaign-start.spec.ts` (the cooldown after a campaign's pause and close), `ledger-connection.spec.ts`
(a connection that the browser closed), `live-balances.spec.ts` (the repeated read for the balances),
`order-flow-together.spec.ts` (the real scheduler, executor and ledger together, and since the last step of the
review of 25 December 2026 the real Autopilot with them, for the review of a resumed bot), `useAutopilot.spec.ts`
(what that review compares and shows), `policy.spec.ts` (`reviewedSettings`), `BotsPage.spec.ts` (the consent that
is cleared), and the changed cases in `live.spec.ts`, `live-receipt.spec.ts` and `controller.spec.ts` (among them a
first start from a review whose first press the wallet refused). `minimum-output-parity.spec.ts` compares
the minimum output that the policy check requires with the chain library's own, for 3,000 seeded amounts. The 60-second check is covered by two groups of
`controller-pending-orders.spec.ts`, one with the one-second timer and a block subscription and one about
a sleep in the middle of a tick, and by one case in `controller-goal.spec.ts`. The `withdrawn` question is covered with the
real scheduler and the real executor together in two groups of `live.spec.ts`, for the production signer in
`signer.spec.ts`, and for a campaign start in `controller-campaign-start.spec.ts`. The evaluation time of a late bot is covered
with the real executor in `live.spec.ts` (the group about a tick that reaches the bot late) and with the
real ledger in `controller-order-ledger.spec.ts`. Which run a start may continue, which status it must
find, the name and the AI settings, the end or the higher peak of a goal that another tab stores during
a start, the paper record that the full save leaves alone and the repeated read after the signature are
covered in `live.spec.ts`. `controller.spec.ts` checks that every save of a guarded paper lot and of a
paper start names its run, and that the next interval counts from the block of a paper offer.

The two patches are covered under `tests/unit/lib/substrate/connection/`:
`ws-provider-failed-calls.spec.ts` drives the provider on an in-memory socket, and
`api-pinned-reads.spec.ts` drives the real `ApiPromise`, including an order scan that a dropped connection
interrupts and the next attempt completes.
