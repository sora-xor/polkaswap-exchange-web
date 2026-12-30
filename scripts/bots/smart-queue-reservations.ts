/** A paper reservation for each output reserve in a single pool and grant.
 * No network service or coordination between real wallets is provided. */
import assert from 'node:assert/strict';
import type { Denial } from './smart-queue-audit';
import type { WalletLedger } from './smart-cohort-ledger';

export type Side = 'buy' | 'sell';
export type Draft = {
  at: number;
  side: Side;
  input: bigint;
  minimum: bigint;
  fee: bigint;
  sold: bigint;
  quoteX: bigint;
  quoteT: bigint;
};
export type Policy = 'guard' | 'outsider' | 'off';
type Held = { wallet: number; draft: Draft; submitted: boolean };

/** The only shared information used for admission is whether the output
 * reserve is occupied. Results and inclusion times are never forecast here. */
export class Reservations {
  private readonly active = new Map<Side, Held>();
  private now: number;
  readonly denied: Denial[] = [];
  readonly startMs: number;
  readonly users: number;
  readonly policy: Policy;

  /** Wallet zero opts out in the incomplete adoption stress. */
  constructor(startMs: number, users: number, policy: Policy) {
    assert(Number.isSafeInteger(startMs) && startMs > 0 && [5, 10].includes(users));
    assert(policy === 'guard' || policy === 'outsider' || policy === 'off');
    this.startMs = this.now = startMs;
    this.users = users;
    this.policy = policy;
  }

  /** Atomically check an eligible proposal against outstanding commitments.
   * A denial is unsigned and cannot extend the current reservation. */
  admit(wallet: number, draft: Draft) {
    const { side, at, input, minimum, fee, sold, quoteX, quoteT } = draft;
    this.check(wallet, side, at);
    assert(
      input > 0n &&
        minimum > 0n &&
        fee > 0n &&
        quoteX > 0n &&
        quoteT > 0n &&
        sold >= 0n &&
        (side === 'sell' || sold === 0n)
    );
    if (!this.participates(wallet)) return true;
    for (const hold of this.active.values()) assert(hold.wallet !== wallet, 'Already waiting for receipt');
    const hold = this.active.get(side);
    if (!hold) {
      this.active.set(side, { wallet, draft: { ...draft }, submitted: false });
      return true;
    }
    this.denied.push({
      startMs: this.startMs,
      wallet,
      at,
      side,
      holder: hold.wallet,
      since: hold.draft.at,
      input: String(input),
      minimum: String(minimum),
      fee: String(fee),
      sold: String(sold),
      quoteX: String(quoteX),
      quoteT: String(quoteT),
    });
    return false;
  }

  /** Verify that the outgoing signature is for exactly the admitted terms. */
  submit(wallet: number, order: Pick<Draft, 'at' | 'side' | 'input' | 'minimum' | 'fee' | 'sold'>) {
    this.check(wallet, order.side, order.at);
    if (!this.participates(wallet)) return;
    const hold = this.active.get(order.side);
    assert(hold && hold.wallet === wallet && !hold.submitted, 'Missing reservation');
    for (const key of ['at', 'input', 'minimum', 'fee', 'sold'] as const) assert.equal(hold.draft[key], order[key]);
    hold.submitted = true;
  }

  /** A receipt, including a paid failure, ends the commitment. An unresolved
   * transaction at the historical cutoff has no receipt and remains reserved. */
  release(wallet: number, side: Side, at: number) {
    this.check(wallet, side, at);
    if (!this.participates(wallet)) return;
    const hold = this.active.get(side);
    assert(hold && hold.wallet === wallet && hold.submitted, 'Unexpected receipt');
    this.active.delete(side);
  }

  /** Reject leaked holds and unsubmitted approvals when a grant ends. */
  finish(pending: readonly number[]) {
    const held = Array.from(this.active.values());
    assert(held.every((h) => h.submitted));
    assert.deepEqual(held.map((h) => h.wallet).sort(), pending.filter((w) => this.participates(w)).sort());
  }

  /** The opt-out is permanent for the full stress replay. */
  private participates(wallet: number) {
    return this.policy === 'guard' || (this.policy === 'outsider' && wallet !== 0);
  }

  /** Events must arrive in observed order, including equal-time quote batches. */
  private check(wallet: number, side: Side, at: number) {
    assert(Number.isInteger(wallet) && wallet >= 0 && wallet < this.users && (side === 'buy' || side === 'sell'));
    assert(Number.isSafeInteger(at) && at >= this.now, 'Noncausal reservation event');
    this.now = at;
  }
}

/** Bind a wallet to its grant's reservation book without changing the
 * transaction generator's quote, settlement, expiry or failure pathways. */
export function reservedWallet(run: WalletLedger, locks: Reservations, wallet: number): WalletLedger {
  return function* (m, c, from, to, r, p, v, opts) {
    assert.equal(m.timestamps[from], locks.startMs);
    const options = { ...opts, reserveOutput: (draft: Draft) => locks.admit(wallet, draft) };
    const actor = run(m, c, from, to, r, p, v, options);
    let step = actor.next();
    while (!step.done) {
      const event = step.value;
      if (event.kind === 'order') locks.submit(wallet, event);
      const book = yield event;
      if (event.kind === 'order' && book) locks.release(wallet, event.side, book.at);
      step = actor.next(book);
    }
    return step.value;
  };
}
