/** Synthetic size and utility comparisons using integer units only. */
import { describe, it, expect } from 'vitest';
import { anchorDecision, anchorOrder, anchorSizes } from '../../../../scripts/bots/smart-anchor-rule';
import { anchorPaths, persistence, rootPrice } from '../../../../scripts/bots/smart-anchor-model';
import { anchorCriteria } from '../../../../scripts/bots/smart-anchor-criteria';
import { recoveryPaths } from '../../../../scripts/bots/smart-recovery-model';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';

const u = 10n ** 18n;
const fee = u / 10n;
const terms: RecoveryTerms = {
  x: 99n * u,
  t: 100n * u,
  available: 2n * u,
  maximum: 3n * u,
  ceiling: (1175n * u) / 1000n,
  lotCap: 10n * u,
  opening: true,
  gain: 0n,
  limitBps: 400n,
  remainingMs: 24 * 3600000,
  costs: { buyFee: fee, sellFee: fee, buyRate: 0n, sellRate: 0n, slip: 0n },
};
const options = (q: bigint, returns: bigint[], delayed = returns, shortfall = 0n, area = 0n) => ({
  q,
  paths: returns.map((v, i) =>
    [v, v, delayed[i], delayed[i]].map((net) => ({
      net,
      area,
      shortfall,
      hours: 1,
      open: 0,
      recovered: Number(net > 0n),
      failedBuys: 0,
      failedSells: 0,
    }))
  ),
});
const xs = Array<bigint>(503).fill(terms.x);
const ts = Array<bigint>(503).fill(terms.t);
describe('conditional reserve paths', () => {
  it('floors root prices under extreme reserve ratios and clips unstable autoregressions', () => {
    for (const [x, t] of [
      [2n, 1n],
      [1n, 3n],
      [1n, u * u],
      [u ** 7n, 123456n],
    ]) {
      const y = rootPrice(x, t);
      expect(y * y * t <= x * u * u && (y + 1n) ** 2n * t > x * u * u).toBe(true);
    }
    expect(() => rootPrice(1n, 0n)).toThrow();
    expect(() => rootPrice(1n, u * u + 1n)).toThrow();
    expect(persistence([1n, 3n, 4n])).toBe(u / 2n);
    expect(persistence([1n, 2n, 1n])).toBe(0n);
    expect(persistence([1n, 2n, 4n])).toBe(u);
    expect(persistence([1n, 1n, 4n])).toBe(u);
  });
  it('reproduces the entire frozen simulation at unit persistence, including the signal warm-up', () => {
    const { rho, paths } = anchorPaths(terms, xs, ts);
    expect(rho).toBe(u);
    const original = recoveryPaths(terms, xs, ts);
    for (const [i, p] of paths.entries()) {
      expect(p.books).toEqual(original[i].books);
      for (let h = 0; h < p.books.length; h++) expect(p.signal(h)).toEqual(original[i].signal(h));
    }
    expect(() => anchorPaths(terms, xs.slice(1), ts)).toThrow();
    expect(() => anchorPaths({ ...terms, remainingMs: 3600000 }, xs, ts)).toThrow();
  });
  it('uses relative first-hour moves and then restores price without adding historical depth', () => {
    const x = xs.map((_, i) => (i % 2 ? 4n * u : u));
    const t = ts.map(() => u);
    const now = { ...terms, x: 2n * u, t: 2n * u, remainingMs: 4 * 3600000 };
    const { rho, paths } = anchorPaths(now, x, t);
    expect(rho).toBe(0n);
    const p = paths[0];
    expect(p.books.slice(0, 2)).toEqual(recoveryPaths(now, x, t)[0].books.slice(0, 2));
    expect(p.books[2]).toEqual({ x: 4n * u, t: u });
    expect(p.books[3]).toEqual({ x: u, t: u });
    expect(() => p.signal(4)).toThrow();
  });
});
describe('Smart lot screening', () => {
  it('finds the last feasible grid point including exact equality, then respects one unit less', () => {
    const q = (1125n * u) / 1000n;
    const reserve = 38n * ((q * terms.t) / (terms.x + q));
    const candidates = (low: bigint) =>
      anchorSizes(terms, 2n * u, 1600n, false, 10n * u, 10n * u, [low, ...ts.slice(1)]);
    expect(candidates(reserve)).toEqual([terms.ceiling, q, (1075n * u) / 1000n, u]);
    expect(candidates(reserve - 1n)[1]).toBe(q - u / 80n);
    expect(candidates(1n)).toEqual([terms.ceiling, (1075n * u) / 1000n, u]);
    expect(() => candidates(0n)).toThrow();
  });
  it('blocks borrowing a cost pass, marks alone and duplicated bids', () => {
    const top = options(10n, [5n, 5n], [-200n, -200n]);
    const cheap = options(9n, [-1n, -1n]);
    expect(anchorDecision([top, cheap], 0, 0, 1n, 100n).amount).toBe(10n);
    const mark = options(8n, [9n, 9n]);
    for (const p of mark.paths.flat()) {
      p.open = 1;
      p.recovered = 0;
    }
    expect(anchorDecision([cheap, mark], 0, 0, 1n, 100n).forecast).toMatchObject({ veto: true, eligible: [] });
    expect(() => anchorDecision([top, top], 0, 0, 1n, 100n)).toThrow();
    expect(anchorDecision([cheap, options(8n, [1n, 2n])], 0, 0, 1n, 100n).amount).toBe(8n);
  });
  it('pairs origins before omission and updates the clock from receipts', () => {
    const risky = options(10n, [3n, 3n, 3n], [-3n, -3n, -3n]);
    expect(anchorDecision([risky], 1, 0, 1n, 100n).amount).toBe(10n);
    expect(anchorDecision([risky], 1, 3600000, 1n, 100n).amount).toBe(0n);
    expect(anchorDecision([options(10n, [5n, -10n], [-10n, 5n])], 1, 1800000, 1n, 100n).amount).toBe(0n);
    expect(() => anchorDecision([risky], 0, 1, 1n, 100n)).toThrow();
    expect(anchorDecision([risky, options(9n, [1n, 1n, 1n])], 0, 0, 1n, 100n).amount).toBe(9n);
  });
  it('does not reuse the clock or a changed reserve history from cached simulations', () => {
    const run = (x: bigint[], count = 0) => anchorOrder(terms, [terms.ceiling], x, ts, count, count * 3600000, 10n * u);
    const flat = run(xs);
    expect(flat.amount).toBe(0n);
    expect(run(xs, 1).forecast.lagMass).toBe('5400000');
    const changed = xs.slice();
    changed[501] *= 3n;
    expect(run(changed).forecast.rho).not.toBe(flat.forecast.rho);
    expect(run(xs)).toEqual(flat);
  });
  it('cannot offset a single fee-only regression with better totals elsewhere', () => {
    const recovery = {
      filled: 5,
      idle: 5,
      fills: 10,
      cashCodec: '0',
      markedCodec: '0',
      failures: 2,
      feeOnly: 1,
      worstBps: 650,
      open: 1,
    };
    const rows = ['direct', 'delay', 'delayHalf'].flatMap((scenario) =>
      [false, true].map((daily) => ({
        scenario,
        daily,
        recovery,
        anchor: { ...recovery, filled: 6, idle: 4, fills: 12, cashCodec: '1', failures: 1, worstBps: 640 },
      }))
    );
    expect(anchorCriteria(rows).passed).toBe(true);
    rows[5].anchor.feeOnly++;
    expect(anchorCriteria(rows)).toMatchObject({ passed: false, criteria: { feeOnly: false } });
    expect(() => anchorCriteria(rows.slice(1))).toThrow();
  });
});

it('preserves relative liquidity through intermediate persistence, within two reserve floors', () => {
  const x = xs.map((_, i) => [1n, 4n, 9n, 16n, 9n, 4n][i % 6] * u);
  const t = ts.map(() => u);
  const { rho, paths } = anchorPaths(terms, x, t);
  expect(rho > 0n && rho < u).toBe(true);
  const uncorrected = recoveryPaths(terms, x, t);
  let changed = false;
  for (const [i, p] of paths.entries()) {
    const start = 502 - (p.books.length - 1) - 24 * i;
    for (const [h, b] of p.books.entries()) {
      const top = terms.x * terms.t * x[start + h] * t[start + h];
      const bottom = x[start] * t[start];
      expect(b.x * b.t * bottom <= top && top < (b.x + 1n) * (b.t + 1n) * bottom).toBe(true);
      if (h <= 1) expect(b).toEqual(uncorrected[i].books[h]);
      else if (b.x !== uncorrected[i].books[h].x) changed = true;
    }
  }
  expect(changed).toBe(true);
});
