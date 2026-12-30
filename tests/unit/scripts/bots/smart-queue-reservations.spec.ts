// @vitest-environment node
/** Synthetic Smart wallets share a small integer book, without a market or a signer. */
import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { priceCohortOrder, shareBook } from '../../../../scripts/bots/smart-cohort-book';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import {
  Reservations,
  reservedWallet,
  type Draft,
  type Policy,
  type Side,
} from '../../../../scripts/bots/smart-queue-reservations';

const hour = 3600000;
const start = 12 * hour;
const pool = { x: 100000n, t: 200000n };
const rates = { depth: 100, haircut: 50, sellRate: 0n } as const;
const buy: Draft = {
  at: start,
  side: 'buy',
  input: 2500n,
  minimum: 4852n,
  fee: 3n,
  sold: 0n,
  quoteX: pool.x,
  quoteT: pool.t,
};
const sale: Draft = { ...buy, side: 'sell', sold: 2n, minimum: 1227n };

/** Quote once and yield an order only after the guard admits its exact terms. */
function actor(book: Reservations, wallet: number, at: number, side: Side = 'buy') {
  const run: WalletLedger = function* (_m, _c, _from, _to, _r, _p, _v, options) {
    const quote = yield { kind: 'quote', at };
    assert(quote && quote.at === at);
    const order = { kind: 'order', at, side, input: 2500n, fee: 3n, minimum: 1n, sold: 0n } as const;
    const minimum = priceCohortOrder(quote, order, rates).output;
    const { reserveOutput } = options as typeof options & { reserveOutput: (d: Draft) => boolean };
    const draft = {
      at,
      side,
      input: order.input,
      fee: order.fee,
      sold: order.sold,
      minimum,
      quoteX: quote.x,
      quoteT: quote.t,
    };
    if (reserveOutput(draft)) {
      const receipt = yield { ...order, minimum };
      assert(!receipt || receipt.at >= at);
    }
    return { trades: 0, fills: [], equity: [], maxImpactPercent: '0', returnPercent: '0', drawdownPercent: '0' };
  };
  const args = [{ timestamps: [start] }, {}, 0, 1, {}, undefined, undefined, {}] as unknown as Parameters<WalletLedger>;
  return reservedWallet(run, book, wallet)(...args);
}

it.each(['filled', 'failed'] as const)(
  'keeps the side occupied until a %s receipt, then allows a new quote at that instant',
  (status) => {
    const locks = new Reservations(start, 5, 'guard');
    const last = status === 'failed' ? { ...pool, x: pool.x * 2n } : pool;
    const { receipts } = shareBook(
      [actor(locks, 0, start), actor(locks, 1, start + hour - 1), actor(locks, 2, start + hour)],
      { ...rates, start, step: hour, books: [pool, last] },
      (wallet) => ({ delayMs: wallet === 0 ? hour : 0, priority: wallet })
    );
    expect(receipts.map((r) => [r.wallet, r.status, r.due])).toEqual([
      [0, status, start + hour],
      [2, 'filled', start + hour],
    ]);
    expect(locks.denied).toMatchObject([{ wallet: 1, at: start + hour - 1, holder: 0, since: start, side: 'buy' }]);
    locks.finish([]);
  }
);

it('treats same-time zero-delay quotes as one batch and allows opposite outputs concurrently', () => {
  const locks = new Reservations(start, 5, 'guard');
  const { receipts } = shareBook(
    [actor(locks, 0, start), actor(locks, 1, start), actor(locks, 2, start, 'sell'), actor(locks, 3, start, 'sell')],
    { ...rates, start, step: hour, books: [pool] },
    (wallet) => ({ delayMs: 0, priority: 5 - wallet })
  );
  expect(receipts.map((r) => [r.wallet, r.side, r.status])).toEqual([
    [2, 'sell', 'filled'],
    [0, 'buy', 'filled'],
  ]);
  expect(locks.denied.map((d) => [d.holder, d.wallet])).toEqual([
    [0, 1],
    [2, 3],
  ]);
  locks.finish([]);
});

it('does not invent a receipt or a timeout when a signature is outstanding at expiry', () => {
  const locks = new Reservations(start, 5, 'guard');
  const { receipts } = shareBook(
    [actor(locks, 0, start + 1), actor(locks, 1, start + hour)],
    { ...rates, start, step: hour, books: [pool, pool] },
    () => ({ delayMs: hour, priority: 0 })
  );
  expect(receipts).toMatchObject([{ wallet: 0, status: 'pending', output: null }]);
  expect(locks.denied).toHaveLength(1);
  expect(() => locks.finish([])).toThrow();
  locks.finish([0]);
});

it('logs exact unsent amounts without extending the original reservation or mutating another grant', () => {
  const locks = new Reservations(start, 10, 'guard');
  const draft = { ...sale };
  expect(locks.admit(9, draft)).toBe(true);
  draft.minimum++;
  locks.submit(9, sale);
  const denied = { ...sale, at: start + 1, input: 123456789123456789123456789n };
  expect(locks.admit(3, denied)).toBe(false);
  expect(locks.admit(4, { ...denied, at: start + 2 })).toBe(false);
  expect(locks.denied[0]).toEqual({
    wallet: 3,
    holder: 9,
    startMs: start,
    since: start,
    at: start + 1,
    side: 'sell',
    input: '123456789123456789123456789',
    minimum: '1227',
    sold: '2',
    fee: '3',
    quoteX: '100000',
    quoteT: '200000',
  });
  expect(locks.denied[1]).toMatchObject({ wallet: 4, holder: 9, since: start });
  expect(new Reservations(start, 10, 'guard').admit(3, denied)).toBe(true);
  locks.release(9, 'sell', start + 2);
  locks.finish([]);
});

it('lets exactly wallet zero bypass other commitments and leaves the enrolled owner unchanged on outsider receipt', () => {
  const locks = new Reservations(start, 5, 'outsider');
  expect(locks.admit(1, buy)).toBe(true);
  locks.submit(1, buy);
  expect(locks.admit(0, buy)).toBe(true);
  locks.submit(0, buy);
  locks.release(0, 'buy', start);
  expect(locks.admit(2, buy)).toBe(false);
  expect(locks.denied[0].holder).toBe(1);
  locks.release(1, 'buy', start);
  expect(locks.admit(0, sale)).toBe(true);
  locks.submit(0, sale);
  expect(locks.admit(3, sale)).toBe(true);
  locks.submit(3, sale);
  locks.finish([0, 3]);
});

it('passes concurrent signatures through unchanged with the guard off, including a paid collision', () => {
  const locks = new Reservations(start, 5, 'off');
  const { receipts } = shareBook(
    [actor(locks, 0, start), actor(locks, 1, start)],
    { ...rates, start, step: hour, books: [pool] },
    (wallet) => ({ delayMs: 0, priority: 1 - wallet })
  );
  expect(receipts).toMatchObject([
    { wallet: 1, status: 'filled' },
    { wallet: 0, status: 'failed', collisionMiss: true, fee: '3' },
  ]);
  expect(locks.denied).toEqual([]);
  locks.finish([]);
});

it('rejects an invalid grant, actor, side, amount or reversed clock even when the guard is off', () => {
  expect(() => new Reservations(0, 5, 'guard')).toThrow();
  expect(() => new Reservations(start, 1, 'guard')).toThrow();
  expect(() => new Reservations(start, 10, 'unknown' as Policy)).toThrow();
  const locks = new Reservations(start, 5, 'off');
  for (const w of [-1, 1.5, 5]) expect(() => locks.admit(w, buy)).toThrow();
  for (const delta of [
    { side: 'swap' as Side },
    { fee: 0n },
    { minimum: 0n },
    { input: -1n },
    { sold: 1n },
    { quoteX: 0n },
    { quoteT: 0n },
  ])
    expect(() => locks.admit(0, { ...buy, ...delta })).toThrow();
  expect(() => locks.admit(0, { ...sale, sold: -1n })).toThrow();
  for (const at of [start - 1, start + 0.5, Infinity]) expect(() => locks.release(1, 'buy', at)).toThrow();
  expect(() => actor(new Reservations(start + hour, 5, 'guard'), 0, start).next()).toThrow();
});

it('rejects different signed terms and a second order from a wallet awaiting a receipt', () => {
  for (const key of ['at', 'input', 'fee', 'minimum', 'sold'] as const) {
    const locks = new Reservations(start, 5, 'guard');
    locks.admit(0, sale);
    const alteration = key === 'at' ? { at: start + 1 } : { [key]: sale[key] + 1n };
    expect(() => locks.submit(0, { ...sale, ...alteration })).toThrow();
  }
  const locks = new Reservations(start, 5, 'guard');
  locks.admit(0, buy);
  expect(() => locks.submit(0, sale)).toThrow();
  expect(() => locks.admit(0, sale)).toThrow();
  locks.submit(0, buy);
  expect(() => locks.admit(0, buy)).toThrow();
  expect(() => locks.admit(0, sale)).toThrow();
});

it('rejects missing or duplicate signatures, unmatched receipts, leaked holds and phantom pending actors', () => {
  const locks = new Reservations(start, 5, 'guard');
  expect(() => locks.submit(1, buy)).toThrow();
  locks.admit(1, buy);
  expect(() => locks.finish([1])).toThrow();
  expect(() => locks.release(1, 'buy', start)).toThrow();
  expect(() => locks.submit(2, buy)).toThrow();
  locks.submit(1, buy);
  expect(() => locks.submit(1, buy)).toThrow();
  expect(() => locks.release(2, 'buy', start)).toThrow();
  expect(() => locks.release(1, 'sell', start)).toThrow();
  locks.release(1, 'buy', start);
  expect(() => locks.release(1, 'buy', start)).toThrow();
  expect(() => locks.finish([1])).toThrow();
  locks.finish([]);
});
