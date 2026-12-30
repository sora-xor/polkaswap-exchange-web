// @vitest-environment node
/** Synthetic wallets only. No historical books, replay engine or decision rules. */
import assert from 'node:assert/strict';
import { expect, it, vi } from 'vitest';
import {
  type Participant,
  type QueueEvent,
  type TimedBook,
  priceCohortOrder,
  shareBook,
} from '../../../../scripts/bots/smart-cohort-book';

type Order = Extract<QueueEvent, { kind: 'order' }>;
type Tape = Parameters<typeof shareBook>[1];
type Clock = Parameters<typeof shareBook>[2];
type Request = { at: number; side?: Order['side']; input?: bigint; sold?: bigint; observe?: boolean };
type Views = { quotes: TimedBook[]; receipts: (TimedBook | undefined)[] };
const hour = 3_600_000,
  start = 12 * hour,
  quarter = hour / 4;
const book = Object.freeze({ x: 1_000_000n, t: 1_000_000n });
const tape: Tape = { start, step: hour, books: [book, book, book], depth: 100, haircut: 50, sellRate: 6n * 10n ** 17n };
const order: Order = { kind: 'order', at: start, side: 'buy', input: 50_000n, fee: 17n, minimum: 47_380n, sold: 0n };
const instant: Clock = (wallet) => ({ priority: wallet, delayMs: 0 });
const first = { x: 1_050_000n, t: 952_381n };
const twice = { x: 1_100_000n, t: 909_091n };

/** Independent 0.6% sell fee and 50 bp minimum. Input on buys is already net. */
function* wallet(schedule: Request[] = [{ at: start }], depth: 50 | 100 = 100): Participant<Views> {
  const quotes: TimedBook[] = [],
    receipts: (TimedBook | undefined)[] = [];
  for (const { at, side = 'buy', input = 50_000n, sold = 0n, observe } of schedule) {
    const q = yield { kind: 'quote', at };
    assert(q && q.at === at && Object.isFrozen(q));
    quotes.push(q);
    if (observe) continue;
    const x = (q.x * BigInt(depth)) / 100n,
      t = (q.t * BigInt(depth)) / 100n;
    const credit =
      side === 'buy'
        ? (input * q.t) / (q.x + input)
        : (((((x * t) / (t + sold)) * input) / (t + sold + input)) * 994n) / 1000n;
    const minimum = (credit * 995n) / 1000n;
    const r = yield { ...order, at, side, input, sold, minimum };
    assert(!r || Object.isFrozen(r));
    receipts.push(r);
  }
  return { quotes, receipts };
}

it('credits the haircut output, moves gross reserves and charges the pool fee on sales only', () => {
  const buy = { output: 47380n, gross: 47619n, after: first, filled: true };
  expect(priceCohortOrder(book, order, tape)).toEqual(buy);
  expect(priceCohortOrder(book, { ...order, fee: 300n }, { ...tape, depth: 50 })).toEqual(buy);
  expect(priceCohortOrder(book, { ...order, side: 'sell', minimum: 47096n }, tape)).toEqual({
    gross: 47619n,
    output: 47096n,
    after: { x: 952381n, t: 1050000n },
    filled: true,
  });
  expect(priceCohortOrder(book, { ...order, minimum: 47381n }, tape)).toEqual({ ...buy, filled: false, after: book });
});

it('reverses the winner with priority, preserves common quotes and leaves the pool untouched by failures', () => {
  const run = (reverse: boolean) =>
    shareBook([wallet(), wallet(), wallet()], tape, (i) => ({ priority: reverse ? 2 - i : i, delayMs: 0 }));
  for (const reverse of [false, true]) {
    const { receipts, accounts } = run(reverse);
    const ids = reverse ? [2, 1, 0] : [0, 1, 2];
    expect(receipts.map((r) => [r.wallet, r.status, r.collision, r.collisionMiss, r.output])).toEqual([
      [ids[0], 'filled', false, false, '47380'],
      [ids[1], 'failed', true, true, null],
      [ids[2], 'failed', true, true, null],
    ]);
    for (const [i, id] of ids.entries()) {
      expect(accounts[id].quotes).toEqual([{ at: start, ...book }]);
      expect(accounts[id].receipts).toEqual([{ at: start, ...(i ? first : book) }]);
      expect(receipts[i]).toMatchObject({
        minimum: '47380',
        fee: '17',
        input: '50000',
        quoteX: '1000000',
        quoteT: '1000000',
      });
    }
  }
  const tie = shareBook([wallet(), wallet()], tape, () => ({ delayMs: 0, priority: 7 }));
  expect(tie.receipts.map((r) => r.wallet)).toEqual([0, 1]);
});

it('settles outstanding orders before fresh quotes, then settles immediate ties from the refreshed snapshot', () => {
  const at = start + 30_000;
  const clock = vi.fn((id: number, _close: number) => ({ priority: 2 - id, delayMs: id === 0 ? 30_000 : 0 }));
  const { accounts, receipts } = shareBook([wallet(), wallet([{ at }]), wallet([{ at }])], tape, clock);
  expect(clock.mock.calls).toEqual([
    [0, start],
    [1, start],
    [2, start],
  ]);
  expect(accounts[1].quotes).toEqual([{ at, ...first }]);
  expect(accounts[2].quotes).toEqual(accounts[1].quotes);
  expect(accounts[1].receipts).toEqual([{ at, ...twice }]);
  expect(receipts.map((r) => [r.wallet, r.due, r.minimum, r.status, r.collision])).toEqual([
    [0, at, '47380', 'filled', false],
    [2, at, '43073', 'filled', false],
    [1, at, '43073', 'failed', true],
  ]);
});

it('refreshes an unsigned quote and excludes pre-signing fills from the collision count', () => {
  const at = start + 90_000;
  const clock = vi.fn(instant);
  const { accounts, receipts } = shareBook(
    [wallet([{ at: start, observe: true }, { at }]), wallet([{ at: start + 10_000 }]), wallet([])],
    tape,
    clock
  );
  expect(accounts[0].quotes).toEqual([
    { at: start, ...book },
    { at, ...first },
  ]);
  expect(accounts[2]).toEqual({ quotes: [], receipts: [] });
  expect(receipts[1]).toMatchObject({
    wallet: 0,
    status: 'filled',
    minimum: '43073',
    collision: false,
    collisionMiss: false,
  });
  expect(clock).toHaveBeenCalledTimes(2);
});

it('lets an opposing fill improve execution without changing the later signature', () => {
  const { receipts } = shareBook([wallet([{ at: start, side: 'sell' }]), wallet()], tape, instant);
  expect(receipts[1]).toMatchObject({
    minimum: '47380',
    output: '52113',
    collision: true,
    collisionMiss: false,
    status: 'filled',
  });
});

it('keeps a 50 bp signature even at 25 bp settlement, including a fill exactly on the boundary', () => {
  const small = () => wallet([{ at: start, input: 1000n }]);
  const run = (haircut: 25 | 50) => shareBook([small(), small()], { ...tape, haircut }, instant).receipts;
  expect(run(50)[1]).toMatchObject({ minimum: '994', status: 'failed', collisionMiss: true, output: null });
  const favorable = run(25);
  expect(favorable[0].output).toBe('996');
  expect(favorable[1]).toMatchObject({
    minimum: '994',
    output: '994',
    status: 'filled',
    collision: true,
    collisionMiss: false,
  });
});

it('applies previous slices once to a new half-depth snapshot, without exposing old depletion to other wallets', () => {
  const odd = { x: 1000001n, t: 2000003n };
  const at = start + hour;
  const seller = wallet(
    [
      { at: start, side: 'sell' },
      { at, side: 'sell', sold: 50000n },
    ],
    50
  );
  const observer = wallet([
    { at: start + 1, observe: true },
    { at: at + 1, observe: true },
  ]);
  const { accounts, receipts } = shareBook([seller, observer], { ...tape, depth: 50, books: [odd, odd, odd] }, instant);
  expect(receipts.map((r) => [r.sold, r.minimum, r.output, r.collision])).toEqual([
    ['0', '23547', '23547', false],
    ['50000', '21406', '21406', false],
  ]);
  expect(accounts[1].quotes).toEqual([
    { at: start + 1, x: 952383n, t: 2100003n },
    { at: at + 1, x: 956713n, t: 2100003n },
  ]);
});

it('uses the inclusion bucket for collision attribution and separates an independently stale order', () => {
  const at = start + quarter;
  const run = (second: (typeof tape.books)[number]) =>
    shareBook([wallet(), wallet([{ at }])], { ...tape, step: quarter, books: [book, second, book] }, (id) => ({
      priority: id,
      delayMs: id ? 0 : quarter + 1000,
    }));
  expect(run(book).receipts[1]).toMatchObject({ wallet: 0, status: 'failed', collision: true, collisionMiss: true });
  expect(run(first).receipts[1]).toMatchObject({ wallet: 0, status: 'failed', collision: true, collisionMiss: false });
  const late = shareBook([wallet(), wallet([{ at: start + 1000 }])], { ...tape, step: quarter }, (id) => ({
    priority: id,
    delayMs: id ? 0 : quarter,
  }));
  expect(late.receipts[1]).toMatchObject({ wallet: 0, status: 'filled', collision: false, inclusionX: '1000000' });
});

it('takes two stale misses at the refreshed book without moving reserves or inventing a collision', () => {
  const { receipts } = shareBook([wallet(), wallet()], { ...tape, books: [book, first] }, (id) => ({
    priority: 1 - id,
    delayMs: hour,
  }));
  expect(receipts.map((r) => [r.wallet, r.status, r.inclusionX, r.collision, r.collisionMiss])).toEqual([
    [1, 'failed', '1050000', false, false],
    [0, 'failed', '1050000', false, false],
  ]);
});

it('distinguishes the exact cutoff from pending and never exposes a later sample to a quote', () => {
  const run = (books: Tape['books']) =>
    shareBook([wallet([{ at: start + 1 }]), wallet()], { ...tape, books }, (id) => ({ priority: id, delayMs: hour }));
  const short = run([book, book]);
  expect(short.receipts[0]).toMatchObject({ due: start + hour, status: 'filled' });
  expect(short.receipts[1]).toMatchObject({
    due: start + hour + 1,
    status: 'pending',
    output: null,
    inclusionX: '',
    inclusionT: '',
    collision: false,
    collisionMiss: false,
  });
  expect(short.accounts[0].receipts).toEqual([undefined]);
  const longer = run([book, book, twice]);
  expect(longer.accounts[0].quotes).toEqual(short.accounts[0].quotes);
  expect(longer.receipts[0]).toEqual(short.receipts[0]);
  expect(longer.receipts[1]).toMatchObject({ status: 'failed', inclusionX: '1050000', collisionMiss: true });
});

it('never looks up a later book before both wallets have signed and freezes the submitted terms', () => {
  const mutable = { ...order };
  function* signer(): Participant<Views> {
    const q = yield { kind: 'quote', at: start };
    assert(q);
    const r = yield mutable;
    return { quotes: [q], receipts: [r] };
  }
  const signed: number[] = [];
  const books = [book, book];
  Object.defineProperty(books, 1, {
    get() {
      expect(signed).toEqual([0, 1]);
      return first;
    },
  });
  const { accounts, receipts } = shareBook([signer(), wallet([{ at: start + 1 }])], { ...tape, books }, (id) => {
    signed.push(id);
    if (id === 1) mutable.minimum = 1n;
    return { priority: id, delayMs: id === 0 ? hour : 0 };
  });
  expect(accounts[1].quotes[0]).toEqual({ ...book, at: start + 1 });
  expect(receipts[1]).toMatchObject({ wallet: 0, minimum: '47380', status: 'failed', collision: false });
});

it('rejects noncausal wallet requests and any inconsistent signed terms', () => {
  expect(() => shareBook([wallet([{ at: start - 1 }])], tape, instant)).toThrow(/Noncausal/);
  expect(() =>
    shareBook([wallet([{ at: start }, { at: start + hour }])], tape, () => ({ priority: 1, delayMs: hour }))
  ).toThrow(/Noncausal/);
  function* incorrect(): Participant<void> {
    yield { kind: 'quote', at: start };
    yield { ...order, minimum: order.minimum - 1n };
  }
  expect(() => shareBook([incorrect()], tape, instant)).toThrow(/Inconsistent signature/);
  expect(() => shareBook([wallet()], tape, () => ({ priority: 1, delayMs: hour + 1 }))).toThrow();
  expect(() => shareBook([wallet()], { ...tape, step: 1 }, instant)).toThrow();
  expect(() => shareBook([wallet()], { ...tape, books: [{ x: 0n, t: 1n }] }, instant)).toThrow(/historical book/);
  expect(() =>
    shareBook(
      Array.from({ length: 11 }, () => wallet()),
      tape,
      instant
    )
  ).toThrow();
});

it('rejects impossible fees, depleted buys, zero liquidity, invalid rates and reserve overflow', () => {
  const max = (1n << 128n) - 1n;
  for (const bad of [{ fee: 0n }, { sold: 1n }, { sold: -1n }, { minimum: 0n }, { input: 0n }, { input: max + 1n }])
    expect(() => priceCohortOrder(book, { ...order, ...bad }, tape)).toThrow();
  expect(() => priceCohortOrder(book, order, { ...tape, sellRate: 10n ** 20n })).toThrow();
  expect(() => priceCohortOrder({ x: 1n, t: 10n }, { ...order, side: 'sell' }, { ...tape, depth: 50 })).toThrow();
  expect(() => priceCohortOrder({ x: max, t: max }, order, tape)).toThrow();
});
