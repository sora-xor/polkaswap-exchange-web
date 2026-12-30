/** Event queue for independent Smart wallets. Each book is exogenous at
 * its observed time. Only included, successful orders change it until
 * the next observation. All monetary values are integer base units. */
import assert from 'node:assert/strict';
import type { cohortTime } from './smart-cohort-clock';

type Pool = Readonly<{ x: bigint; t: bigint }>;
export type TimedBook = Pool & { at: number };
type Order = {
  kind: 'order';
  at: number;
  side: 'buy' | 'sell';
  input: bigint;
  fee: bigint;
  minimum: bigint;
  sold: bigint;
};
export type QueueEvent = { kind: 'quote'; at: number } | Order;
export type Participant<T> = Generator<QueueEvent, T, TimedBook | undefined>;
type Rates = { depth: 50 | 100; haircut: 25 | 50; sellRate: bigint };
type Tape = Rates & { start: number; step: number; books: readonly Pool[] };
type Clock = (wallet: number, close: number) => Pick<ReturnType<typeof cohortTime>, 'priority' | 'delayMs'>;
type Signed = {
  wallet: number;
  order: Order;
  quoted: Pool;
  bucket: number;
  sequence: number;
  priority: number;
  due: number;
};
const HOUR = 3600000;
const RATE = 10n ** 20n;
const MAX = (1n << 128n) - 1n;

/** Mirror the ledger's sale stress and private depletion from earlier slices.
 * Net XOR enters the pool on buys. Sales remove gross XOR before pool fees.
 * At half sale depth propagate the equivalent full-book reserve change. */
export function priceCohortOrder(pool: Pool, order: Order, rates: Rates) {
  const { depth, haircut, sellRate } = rates;
  const { side, input, sold, minimum, fee } = order;
  assert((depth === 100 || depth === 50) && (haircut === 25 || haircut === 50) && sellRate >= 0n && sellRate < RATE);
  assert(pool.x > 0n && pool.x <= MAX && pool.t > 0n && pool.t <= MAX);
  assert(
    (side === 'buy' || side === 'sell') &&
      input > 0n &&
      input <= MAX &&
      minimum > 0n &&
      fee > 0n &&
      sold >= 0n &&
      sold <= MAX
  );
  const buy = side === 'buy';
  assert(!buy || sold === 0n);
  const factor = buy || depth === 100 ? 1n : 2n;
  const x = pool.x / factor,
    t = pool.t / factor;
  assert(x && t);
  const gross = buy ? (input * t) / (x + input) : (input * ((x * t) / (t + sold))) / (t + sold + input);
  const net = buy ? gross : (gross * (RATE - sellRate)) / RATE;
  const output = (net * (10000n - BigInt(haircut))) / 10000n;
  const filled = output >= minimum;
  const after = !filled
    ? pool
    : buy
      ? { x: pool.x + input, t: pool.t - gross }
      : { x: pool.x - factor * gross, t: pool.t + factor * input };
  assert(after.x > 0n && after.t > 0n && after.x <= MAX && after.t <= MAX);
  return { output, filled, gross, after };
}

/** Resolve older receipts before new quotes. All simultaneous quotes share
 * one snapshot, then same-time new submissions settle by seeded priority.
 * Return only the observed book to each wallet. No pending order can
 * observe a future price or update another wallet's fee/latency history. */
export function shareBook<T>(wallets: Participant<T>[], tape: Tape, clock: Clock) {
  const { start, step, books } = tape;
  assert(wallets.length > 0 && wallets.length <= 10 && Number.isSafeInteger(start) && start > 0 && start % HOUR === 0);
  assert((step === HOUR || step === HOUR / 4) && books.length > 0 && books.length <= 1341);
  const last = start + (books.length - 1) * step;
  assert(Number.isSafeInteger(last));
  const waits = new Map<number, number>(),
    pending = new Map<number, Signed>();
  const accounts: T[] = [];
  const receipts: {
    wallet: number;
    quotedAt: number;
    due: number;
    side: Order['side'];
    input: string;
    minimum: string;
    fee: string;
    sold: string;
    quoteX: string;
    quoteT: string;
    inclusionX: string;
    inclusionT: string;
    output: string | null;
    status: 'filled' | 'failed' | 'pending';
    collision: boolean;
    collisionMiss: boolean;
  }[] = [];
  let sequence = 0,
    bucket = -1;
  let pool: Pool = { x: 0n, t: 0n };
  const next = (wallet: number, step: IteratorResult<QueueEvent, T>, at: number) => {
    if (step.done) {
      accounts[wallet] = step.value;
      return;
    }
    const q = step.value;
    assert(q.kind === 'quote' && Number.isSafeInteger(q.at) && q.at > at && q.at <= last, 'Noncausal quote');
    waits.set(wallet, q.at);
  };
  wallets.forEach((w, i) => next(i, w.next(), start - 1));
  const settle = (s: Signed) => {
    const { order, wallet, due, quoted } = s;
    pending.delete(wallet);
    const expired = due > last;
    const current = expired ? undefined : pool;
    const result = current && priceCohortOrder(current, order, tape);
    const same = s.bucket === bucket;
    const collision = !expired && sequence > (same ? s.sequence : 0);
    const without = collision ? priceCohortOrder(same ? quoted : books[bucket], order, tape) : undefined;
    receipts.push({
      wallet,
      quotedAt: order.at,
      due,
      side: order.side,
      input: String(order.input),
      minimum: String(order.minimum),
      fee: String(order.fee),
      sold: String(order.sold),
      quoteX: String(quoted.x),
      quoteT: String(quoted.t),
      inclusionX: current ? String(current.x) : '',
      inclusionT: current ? String(current.t) : '',
      output: result?.filled ? String(result.output) : null,
      status: !result ? 'pending' : result.filled ? 'filled' : 'failed',
      collision,
      collisionMiss: !!without?.filled && !result?.filled,
    });
    if (result?.filled) {
      pool = result.after;
      sequence++;
    }
    const received = current && Object.freeze({ at: due, x: current.x, t: current.t });
    next(wallet, wallets[wallet].next(received), due);
  };
  const dueAt = (at: number) =>
    [...pending.values()].filter((s) => s.due === at).sort((a, b) => a.priority - b.priority || a.wallet - b.wallet);
  while (waits.size || pending.size) {
    const at = Math.min(...waits.values(), ...[...pending.values()].map((s) => s.due));
    const index = Math.floor((at - start) / step);
    if (index !== bucket && at <= last) {
      assert(index > bucket && books[index]?.x > 0n && books[index].t > 0n, 'Missing historical book');
      pool = books[index];
      bucket = index;
      sequence = 0;
    }
    for (const s of dueAt(at)) settle(s);
    for (const [wallet, time] of waits) {
      if (time !== at) continue;
      waits.delete(wallet);
      const decision = wallets[wallet].next(Object.freeze({ at, x: pool.x, t: pool.t }));
      if (decision.done || decision.value.kind === 'quote') {
        next(wallet, decision, at);
        continue;
      }
      const order = Object.freeze({ ...decision.value });
      assert(
        order.at === at && priceCohortOrder(pool, order, { ...tape, haircut: 50 }).output === order.minimum,
        'Inconsistent signature'
      );
      const { delayMs, priority } = clock(wallet, Math.floor(at / HOUR) * HOUR);
      assert(
        Number.isSafeInteger(delayMs) &&
          delayMs >= 0 &&
          delayMs <= HOUR &&
          Number.isSafeInteger(priority) &&
          priority >= 0
      );
      pending.set(wallet, { wallet, order, quoted: pool, bucket, sequence, priority, due: at + delayMs });
    }
    for (const s of dueAt(at)) settle(s);
  }
  assert(accounts.length === wallets.length);
  return { accounts, receipts };
}
