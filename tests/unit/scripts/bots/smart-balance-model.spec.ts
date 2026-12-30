// @vitest-environment node
/** Deterministic books in codec units. Both policies see the same sequence. */
import { expect, it } from 'vitest';
import { balancePath, balancePaths, feeSplit, type BalanceTerms } from '../../../../scripts/bots/smart-balance-model';
import { balanceSale, compareBalances } from '../../../../scripts/bots/smart-balance-rule';
import { firstLeg, legBook, type RemainderPath } from '../../../../scripts/bots/smart-remainder-model';
import { HOUR as H } from '../../../../scripts/bots/smart-passage-model';
const pool = { x: 26000n, t: 16000n };
const q: BalanceTerms = {
  ...pool,
  at: 600 * H,
  ageMs: 8 * H,
  remainingMs: 36 * H,
  lagMs: H,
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
  ordinaryBps: 250n,
  purchaseDelay: H,
  history: { count: 1, at: 592 * H, lastMs: H, totalMs: H },
};
const leg = firstLeg(q, q.first);
const path = (book: RemainderPath['book'] = () => pool): RemainderPath => ({
  book,
  closes: () => Array(168).fill(10000n),
});
const dip = path((h) => (h === 2 || h === 3 ? { ...pool, x: 24000n } : pool));
const flat = path();

it('retains margin for a miss and another network fee without violating the 5% cap', () => {
  const next = feeSplit(q);
  expect(next).toEqual({ input: 658n, minimum: 824n, floor: 660n, credit: 1021n, count: 2n, allowed: true });
  const last = legBook(q, q, next.input, q.held - next.input);
  expect(last).toMatchObject({ legal: true, t: 16658n, credit: 499n });
  expect(last.credit).toBeGreaterThanOrEqual(291n + 2n * q.fee);
  expect(feeSplit({ ...q, available: 299n })).toEqual(leg);
  expect(() => feeSplit({ ...q, minimum: q.minimum - 1n })).toThrow();
  expect(() => feeSplit({ ...q, credit: q.credit + 1n })).toThrow();
});

it('tracks a missed first signature, a later split and a paid retry without double billing', () => {
  const later = path((h) => (h === 1 ? { ...pool, x: 24000n } : pool));
  expect(balancePath(q, later, leg, 1, false)).toMatchObject({
    firstFill: false,
    staged: true,
    firstBalance: 4,
    misses: 1n,
    balanceMisses: 0n,
    paid: 300n,
    cash: 120n,
    time: 5 * H,
    profit: true,
    recovered: false,
  });
  expect(balancePath(q, later, leg, 1, true)).toMatchObject({
    firstFill: false,
    firstBalanceMiss: true,
    misses: 2n,
    balanceMisses: 1n,
    paid: 400n,
    cash: 20n,
    time: 7 * H,
    profit: true,
    recovered: true,
  });
  const prior = { ...q, failed: 100n, minimum: 805n };
  expect(balancePath(prior, later, firstLeg(prior, prior.first), 1, true)).toMatchObject({
    paid: 400n,
    cash: -80n,
    closed: true,
    profit: false,
    recovered: false,
  });
});

it('replaces a natural miss exactly once, including after the fee budget is spent', () => {
  const miss = path((h) => (h === 3 ? { ...pool, x: 23000n } : pool));
  const natural = balancePath(q, miss, leg, 1, false);
  expect(natural).toMatchObject({
    firstFill: true,
    firstBalanceMiss: true,
    profit: true,
    recovered: true,
    time: 5 * H,
    misses: 1n,
    cash: 120n,
  });
  expect(balancePath(q, miss, leg, 1, true)).toEqual(natural);
  expect(balancePath({ ...q, available: 200n }, miss, leg, 1, true)).toMatchObject({
    held: 450n,
    paid: 200n,
    cash: -441n,
    profit: false,
    misses: 1n,
    closed: false,
  });
  expect(balancePath(q, flat, leg, 0, true)).toMatchObject({ firstBalance: 1, paid: 300n, time: 2 * H, closed: true });
});

it('follows a sale beyond one day and refuses to settle or charge at expiry', () => {
  const late = (n: number) => path((h) => (h >= 2 && h < n ? { ...pool, x: 14000n } : pool));
  expect(balancePath(q, late(30), leg, 1, true)).toMatchObject({
    time: 33 * H,
    firstBalance: 30,
    paid: 300n,
    profit: true,
    recovered: true,
  });
  expect(balancePath(q, late(34), leg, 1, true)).toMatchObject({
    time: 36 * H,
    misses: 1n,
    paid: 200n,
    held: 450n,
    cash: -441n,
    closed: false,
  });
  expect(balancePath(q, late(35), leg, 1, true)).toMatchObject({
    time: 36 * H,
    firstBalance: null,
    misses: 0n,
    pending: true,
    paid: 100n,
    held: 450n,
    cash: -341n,
  });
  const prompt = path((h) => (h > 0 && h < 35 ? { ...pool, x: 14000n } : pool));
  expect(balancePath(q, prompt, leg, 0, false)).toMatchObject({ time: 35 * H, paid: 200n, closed: true });
});

it('preserves third-leg funding and can switch to a native whole sale after a missed signature', () => {
  const thin = { ...q, x: 36000n, t: 7700n, first: 390n, minimum: 529n, credit: 1726n };
  const first = firstLeg(thin, thin.first);
  expect(feeSplit(thin)).toEqual(first);
  expect(
    balancePath(
      thin,
      path(() => thin),
      first,
      1,
      true
    )
  ).toMatchObject({ firstBalance: 2, parts: 3, misses: 1n, paid: 400n, time: 7 * H, cash: 2614n, recovered: true });
  const restored = path((h) => (!h ? pool : h === 1 ? { ...pool, x: 24000n } : { x: 70000n, t: 40000n }));
  const result = balancePath(q, restored, leg, 1, true);
  expect(result).toMatchObject({
    firstFill: false,
    staged: false,
    firstBalance: null,
    parts: 1,
    paid: 200n,
    closed: true,
    profit: true,
    recovered: false,
  });
  expect(result.cash).toBeGreaterThan(result.capped);
});

it('uses every complete non-overlapping pre-purchase history without wrapping', () => {
  const xs = Array<bigint>(503).fill(q.x),
    ts = Array<bigint>(503).fill(q.t);
  const blocks = balancePaths(q, xs, ts);
  expect(blocks.map((p) => p.index)).toEqual([457, 421, 385, 349, 313, 277, 241, 205, 169, 133, 97, 61, 25]);
  for (const { index, path: p } of blocks) {
    expect(index + 35).toBeLessThan(493);
    expect(p.book(0)).toEqual(pool);
    expect(() => p.book(36)).toThrow();
    expect(p.closes(35)).toHaveLength(168);
  }
  const partial = balancePaths({ ...q, remainingMs: 36 * H + 1 }, xs, ts);
  expect(partial[0].index).toBe(456);
  expect(() => partial[0].path.book(37)).toThrow();
  expect(() => balancePaths(q, xs.slice(1), ts)).toThrow();
  expect(() => compareBalances(q, [blocks[0], { ...blocks[1], index: 422 }])).toThrow();
  expect(() => compareBalances(q, [{ ...blocks[0], index: 458 }])).toThrow();
});

it('requires ordinary gains beyond the best path and profitable recovery in the independent stress', () => {
  const a = { index: 24, path: dip },
    b = { index: 60, path: dip };
  expect(compareBalances(q, [])).toMatchObject({ robust: false, ordinary: { base: null } });
  expect(compareBalances(q, [a])).toMatchObject({ robust: false });
  expect(compareBalances(q, [a, { ...b, path: flat }])).toMatchObject({
    robust: false,
    ordinary: { trimmedGain: '0' },
  });
  const ok = compareBalances(q, [a, b]);
  expect(ok).toMatchObject({
    robust: true,
    ordinary: { trimmedGain: '12', base: { cash: '169' }, alternative: { cash: '181' } },
    stress: { trimmedGain: '0', alternative: { balanceFees: '100', recoveryGivenMissBps: 10000 } },
  });
  const noRecovery = path((h) => (h >= 2 ? { ...pool, x: 24000n } : pool));
  expect(
    compareBalances(q, [
      { ...a, path: noRecovery },
      { ...b, path: noRecovery },
    ])
  ).toMatchObject({
    robust: false,
    ordinary: { pass: true },
    stress: { pass: false, base: { profitBps: 10000 }, alternative: { profitBps: 0 } },
  });
  const mixed = compareBalances({ ...q, lagMs: H / 4 }, [
    { index: 24, path: path((h) => (h === 1 ? { ...pool, x: 24000n } : pool)) },
  ]);
  expect(mixed.ordinary.base).toMatchObject({ firstFillBps: 7500, failedFees: '25' });
});
it('keeps the control unless both tests pass and restricts the fee-only rule to a legal amount', () => {
  const xs = Array<bigint>(503).fill(q.x),
    ts = Array<bigint>(503).fill(q.t);
  expect(balanceSale('balanceFees', q, xs, ts).selected).toBe('658');
  for (const m of ['balanceScreen', 'balance'] as const) expect(balanceSale(m, q, xs, ts).selected).toBe('550');
  for (const { index } of balancePaths(q, xs, ts)) xs[index + 2] = xs[index + 3] = 24000n;
  expect(balanceSale('balance', q, xs, ts)).toMatchObject({ selected: '658', forecast: { robust: true } });
  expect(() => balanceSale('balance', { ...q, lagMs: 0 }, xs, ts)).toThrow();
});
