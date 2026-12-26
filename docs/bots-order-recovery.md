# Live bot orders: late, expired and declined

A live bot keeps at most one unresolved order per account and network. This page says what happens to
that order after it is signed, and when its reservation is released. It covers ordinary live bots.
Exact-goal bots settle through [their own runtime](bots-goal-recovery.md) and are not changed by this.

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

## Checking a pending order

After 90 seconds the bot waits for finality. It checks again about every 30 seconds for the account and network, with one check in progress at a time. Until the result is known, the reservation prevents another order from spending the same funds. If no receipt or proof of expiry is available after 30 minutes, the session needs attention. Check the transaction before starting again.

Expiry requires finalized coverage of every block that could have included the order. A missing block, a failed read or a timeout is insufficient. The node client lets later reads retry failed requests, missing headers and unsuccessful runtime lookups. The subscription cache still retains unchanged balances.

When a final quote disqualifies a Smart order before broadcast, the bot skips that order and waits for its next decision. A stalled tab shows a warning after three minutes without progress. Check the connection and pending wallet prompts. The warning alone never submits another order.

## Changes in another window

A different window can pause a run or change the terms while a request is waiting. The start dialog clears its confirmation when the terms or the deadline under review change. Autopilot checks the reviewed settings again before it resumes. A late evaluation must preserve the user's newer decision. Switching between paper and live mode ends the old session, even if the user switches back.

Before closing a window, check the saved status. Pausing stops further signing, but an order already broadcast can still finalize. A frozen tab can hold a browser database transaction open. If the browser refuses a write, unsaved progress held in that tab can be lost on reload.

## Implementation and tests

The controller coordinates pending orders and tab activity. The executor checks signed quotes and receipts. The ledger compares saved settings and status within its IndexedDB transaction. See `controller.ts`, `live.ts`, `order-expiry.ts` and `storage.ts` under `src/features/bot-trading/`. The corresponding unit tests use synthetic order and block data. They do not establish that a particular real transaction has finalized.
