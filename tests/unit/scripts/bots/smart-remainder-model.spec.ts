// @vitest-environment node
/** Synthetic codec amounts and deterministic quote paths. No market inputs. */
import { expect, it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import {
  capacitySplit,
  firstLeg,
  legBook,
  remainderPath,
  remainderPaths,
  type RemainderTerms,
  type RemainderPath,
} from '../../../../scripts/bots/smart-remainder-model';
import { compareRemainders, remainderSale } from '../../../../scripts/bots/smart-remainder-rule';

const pool = { x: 26000n, t: 16000n };
const q: RemainderTerms = {
  ...pool,
  at: 600 * HOUR,
  ageMs: 8 * HOUR,
  remainingMs: 220 * HOUR,
  lagMs: HOUR,
  held: 1000n,
  first: 550n,
  credit: 859n,
  minimum: 705n,
  wholeMinimum: 1200n,
  basis: 1100n,
  buyFee: 100n,
  maximum: 10000n,
  failed: 0n,
  fee: 100n,
  available: 500n,
  sellRate: 0n,
};
const path = (book: RemainderPath['book'] = () => pool): RemainderPath => ({
  book,
  closes: () => Array(168).fill(10000n),
});
const decline = path((h) => (h < 2 ? pool : { ...pool, x: 14000n }));
const leg = firstLeg(q, q.first);

it('depletes each reserve once and independently enforces sale capacity and floor on both legs', () => {
  expect(leg).toEqual({ input: 550n, minimum: 705n, floor: 568n, count: 2n, credit: 859n, allowed: true });
  expect(legBook(q, q, q.first, 450n)).toEqual({ credit: 661n, legal: true, t: 16550n });
  expect(legBook(q, q, 0n, 843n).legal).toBe(false);
  expect(() => legBook(q, q, 550n, 451n)).toThrow();
  const next = capacitySplit(q);
  expect(next).toEqual({ input: 826n, minimum: 1009n, floor: 803n, count: 2n, credit: 1269n, allowed: true });
  expect(next.input).toBeLessThan(q.t / 19n);
  expect(legBook(q, q, next.input, q.held - next.input).credit).toBeGreaterThanOrEqual(248n);
  expect(firstLeg({ ...q, available: 199n }, q.first).allowed).toBe(false);
  expect(() => capacitySplit({ ...q, credit: q.credit + 1n })).toThrow();
  expect(() => capacitySplit({ ...q, minimum: q.minimum - 1n })).toThrow();
});

it('requires a fresh quote strictly after each inclusion and stops on a missed first signature', () => {
  const flat = path();
  expect(remainderPath(q, flat, leg, 0)).toMatchObject({
    time: HOUR,
    paid: 200n,
    cash: 220n,
    closed: true,
    profit: true,
  });
  expect(remainderPath(q, flat, capacitySplit(q), 1)).toMatchObject({ time: 3 * HOUR, paid: 200n, cash: 220n });
  const lower = (hour: number) => path((h) => (h === hour ? { ...pool, x: 25000n } : pool));
  expect(remainderPath(q, lower(1), leg, 1)).toMatchObject({
    firstFill: false,
    closed: false,
    misses: 1n,
    held: 1000n,
    cash: -1200n,
    time: 25 * HOUR,
  });
  expect(remainderPath(q, lower(3), leg, 1)).toMatchObject({
    time: 5 * HOUR,
    misses: 1n,
    paid: 300n,
    cash: 120n,
    profit: true,
  });
  expect(remainderPath({ ...q, available: 200n }, lower(3), leg, 1)).toMatchObject({
    held: 450n,
    misses: 1n,
    paid: 200n,
    cash: -441n,
  });
  const prior = { ...q, failed: 100n, minimum: 805n };
  expect(remainderPath(prior, lower(3), firstLeg(prior, prior.first), 1)).toMatchObject({
    misses: 1n,
    paid: 300n,
    cash: 20n,
  });
});

it('charges all three sales on an initially thin book and rejects an oversized final leg', () => {
  const thin = { ...q, x: 36000n, t: 7700n, first: 390n, credit: 1726n, minimum: 529n };
  const original = firstLeg(thin, thin.first);
  expect(capacitySplit(thin)).toEqual(original);
  expect(original.count).toBe(3n);
  expect(
    remainderPath(
      thin,
      path(() => thin),
      original,
      1
    )
  ).toMatchObject({ closed: true, paid: 300n, time: 5 * HOUR, cash: 2714n });
});

it('excludes expiry receipts, keeps inventory separate from cash and restricts windfalls', () => {
  const late = path((h) => (h < 2 || h >= 6 ? pool : { ...pool, x: 14000n }));
  expect(remainderPath({ ...q, remainingMs: 7 * HOUR }, late, leg, 1)).toMatchObject({
    time: 7 * HOUR,
    paid: 100n,
    cash: -341n,
    held: 450n,
  });
  expect(remainderPath({ ...q, remainingMs: 7 * HOUR + 1 }, late, leg, 1)).toMatchObject({
    time: 7 * HOUR,
    closed: true,
  });
  expect(remainderPath(q, decline, capacitySplit(q), 1)).toMatchObject({
    cash: 69n,
    held: 174n,
    closed: false,
    profit: false,
  });
  const gain = remainderPath(
    q,
    path((h) => (h ? { ...pool, x: 52000n } : pool)),
    leg,
    1
  );
  expect(gain.capped).toBe(legBook(q, q, 0n, q.held).credit - 1300n);
  expect(gain.cash).toBeGreaterThan(gain.capped);
});

it('keeps every outcome before the purchase and preserves original prices for trend signals', () => {
  const xs = Array<bigint>(503).fill(52000n),
    ts = Array<bigint>(503).fill(32000n);
  const matches = remainderPaths(q, xs, ts);
  expect(matches[0].index).toBe(467);
  for (const [i, { path: p, index }] of matches.entries()) {
    expect(index + 25).toBeLessThan(493);
    if (i) expect(matches[i - 1].index - index).toBeGreaterThan(25);
    expect(p.book(0)).toEqual(pool);
    expect(p.closes(1).at(-1)).toBe((52000n * 10n ** 36n) / 32000n);
    expect(() => p.book(26)).toThrow();
  }
  expect(remainderSale('remainderSize', q, xs, ts).selected).toBe('826');
  for (const mode of ['remainder', 'remainderScreen'] as const)
    expect(remainderSale(mode, q, xs, ts).selected).toBe('550');
  expect(() => remainderSale('remainder', { ...q, lagMs: 0 }, xs, ts)).toThrow();
});

it('requires paired gains beyond one exceptional origin and weights prompt and delayed receipts', () => {
  const a = { index: 24, path: decline },
    b = { index: 50, path: decline };
  expect(compareRemainders(q, [])).toMatchObject({ robust: false, base: null, alternative: null, trimmedGain: null });
  expect(compareRemainders(q, [a])).toMatchObject({ robust: false, trimmedGain: null });
  expect(compareRemainders(q, [a, { ...b, path: path() }])).toMatchObject({ robust: false, trimmedGain: '0' });
  expect(compareRemainders(q, [a, b])).toMatchObject({
    robust: true,
    trimmedGain: '410',
    base: { meanOpenDai: '450' },
    alternative: { meanOpenDai: '174', profitBps: 0 },
  });
  const mixed = compareRemainders({ ...q, lagMs: HOUR / 4 }, [
    { index: 24, path: path((h) => (h === 1 ? { ...pool, x: 25000n } : pool)) },
  ]);
  expect(mixed.base).toMatchObject({ firstFillBps: 7500, failedFees: '25' });
  expect(() => compareRemainders(q, [a, { ...b, index: 49 }])).toThrow();
  expect(() => compareRemainders(q, [{ ...a, index: 468 }])).toThrow();
});
