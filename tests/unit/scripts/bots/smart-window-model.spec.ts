// @vitest-environment node
/** Sale signatures, expiry, stale bid costs, episode removal and exact foregone proceeds. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { bidAccess, exitCost, HOUR, sellWindow, windowDepth } from '../../../../scripts/bots/smart-window-model';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';

const position = { cost: 110n, fee: 10n, held: 10n, available: 20n, sellRate: 0n, remainingMs: 24 * HOUR };
const terms = {
  x: 100000n,
  t: 100000n,
  ceiling: 2000n,
  maximum: 2000n,
  limitBps: 500n,
  available: 100n,
  gain: 0n,
  opening: true,
  lotCap: 2000n,
  remainingMs: 72 * HOUR,
  costs: { buyFee: 10n, sellFee: 10n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const flat = Array<bigint>(503).fill(terms.t);
const book = (...prices: number[]) =>
  Array.from({ length: 24 }, (_, i) => ({ out: BigInt(prices[i] ?? 0), legal: true }));
it('never signs on the buy receipt or failed sale receipt and raises the next hurdle by the paid fee', () => {
  const path = book(200, 200, 125, 124, 130, 131, 132);
  assert.deepEqual(sellWindow(path, position, 0, 24, 0n), { cash: 2n, paid: 20n, sign: 5, hours: 6 });
  assert.deepEqual(sellWindow(path, position, 0, 24, 10n), { cash: 12n, paid: 10n, sign: 5, hours: 6 });
  assert.deepEqual(sellWindow(path, { ...position, available: 10n }, 0, 24, 0n), {
    cash: -120n,
    paid: 10n,
    sign: null,
    hours: 24,
  });
});
it('requires legal impact at signing but only a matching minimum at settlement and excludes expiry', () => {
  const path = book(0, 0, 150, 155, 130, 140);
  path[2].legal = false;
  path[3].legal = false;
  path[5].legal = false;
  assert.equal(sellWindow(path, position, 0, 6, 0n).cash, 20n);
  assert.equal(sellWindow(path, position, 0, 5, 0n).cash, -110n);
  assert.throws(() => sellWindow(path, position, 0, 25, 0n));
  assert.throws(() => sellWindow(path, position, 0, 6, -1n));
});
it('isolates the gain forgone by selling early and never rewards avoiding a missed sale', () => {
  const a = exitCost(book(0, 0, 121, 123, 140, 142), position);
  assert.equal(a.cash, 3n);
  assert.equal(a.patientCash, 22n);
  assert.equal(a.upside, 19n);
  assert.equal(a.best, 0n);
  assert.equal(a.earlier, 1);
  const b = exitCost(book(0, 0, 121, 123), position);
  assert.equal(b.upside, 0n);
  assert.equal(b.best, 3n);
  assert.equal(b.patientSold, 0);
  assert.equal(b.patientCash, -110n);
});
it('removes all positive contributions from the strongest continuous stretch and retains open losses', () => {
  const day = book(0, 0, 145, 145),
    high = day.map(() => ({ out: 145n, legal: true }));
  const v = exitCost([...high, ...high, ...day, ...book()], position);
  assert.equal(v.episodes, 2);
  assert.equal(v.paths, 4);
  assert.equal(v.sold, 3);
  assert.equal(v.cash, 75n - 110n);
  assert.equal(v.best, 50n);
  const one = exitCost([...high, ...high], position);
  assert.equal(one.episodes, 1);
  assert.equal(one.cash, one.best);
  assert.throws(() => exitCost(book(), { ...position, remainingMs: 25 * HOUR }));
});
it('conditions access on closed matching hourly moves with a miss reserved for limited evidence', () => {
  const signed = trailingBid(1000n, terms.x, terms.t, terms.costs);
  const r = bidAccess(1000n, signed, terms, flat, flat, HOUR, HOUR);
  assert(r.examples > 1 && r.examples === r.landed);
  assert.equal(r.missed, BigInt(HOUR));
  const fast = bidAccess(1000n, signed, terms, flat, flat, HOUR, HOUR / 2);
  assert.equal(fast.missed * 2n, r.missed);
  assert.throws(() => bidAccess(1000n, signed + 1n, terms, flat, flat, HOUR, HOUR));
  assert.throws(() => bidAccess(1000n, signed, terms, flat, flat, HOUR, 0));
});
it('charges a lost bid without a principal debit and checks each depth at the exact impact limit', () => {
  const access = { state: 'quiet', examples: 3, landed: 3, fill: 3n, missed: 1n };
  const x = flat.map(() => 4000n),
    t = flat.map(() => 190n);
  const full = windowDepth(position, x, t, 1n, access, 10n);
  assert.equal(full.sold, full.paths);
  assert.equal(full.cash, '56');
  assert(full.entry && full.exit && !full.robust);
  const half = windowDepth(position, x, t, 2n, access, 10n);
  assert.equal(half.sold, 0);
  assert.equal(half.cash, '-85');
  assert(!half.entry);
  const missed = windowDepth(position, x, t, 1n, { ...access, fill: 0n }, 10n);
  assert.equal(missed.cash, '-10');
});
