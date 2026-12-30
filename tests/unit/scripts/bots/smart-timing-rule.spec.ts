/** Synthetic size and utility comparisons using integer units only. */
import { describe, it, expect } from 'vitest';
import { timingOrder, timingDecision, timingEvidence } from '../../../../scripts/bots/smart-timing-rule';
import { capacityInput, timingCapacity, timingSizes } from '../../../../scripts/bots/smart-timing-capacity';
import { timingPaths, matchingOrigins } from '../../../../scripts/bots/smart-timing-model';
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
const RATE = 10n ** 20n;
describe('hard reserve coverage', () => {
  it('inverts both floor operations, checked against exhaustive small-integer searches', () => {
    for (const x of [1n, 11n, 39n])
      for (const t of [1n, 27n, 100n])
        for (const rate of [0n, RATE / 3n, RATE - 1n])
          for (const y of [0n, 18n, 19n, 20n, 97n, 2000n]) {
            let best = 0n;
            for (let q = 0n; q <= 110n; q++) {
              const n = (q * (RATE - rate)) / RATE;
              if (19n * ((n * t) / (x + n)) <= y) best = q;
            }
            expect(capacityInput(x, t, y, rate, 110n)).toBe(best);
          }
    expect(() => capacityInput(1n, 0n, 2n, 0n, 4n)).toThrow();
    expect(() => capacityInput(1n, 1n, 2n, RATE, 4n)).toThrow();
  });
  it('limits the larger delayed receipt against the subsequent half-depth shock on the same path', () => {
    const x = xs.slice(),
      t = ts.slice();
    expect(timingCapacity(terms, x, t)).toBe(terms.ceiling);
    x[200] = 50n * u;
    t[201] = 80n * u;
    const cap = timingCapacity(terms, x, t);
    expect(cap).toBeLessThan(terms.ceiling);
    const demand = (q: bigint) => 19n * ((q * t[200]) / (x[200] + q));
    expect(demand(cap) <= t[201] / 2n && demand(cap + 1n) > t[201] / 2n).toBe(true);
    expect(timingCapacity(terms, x, t.slice().fill(terms.t))).toBe(terms.ceiling);
    t[200] = 0n;
    expect(() => timingCapacity(terms, x, t)).toThrow();
    expect(timingCapacity({ ...terms, t: 1n }, xs, [...ts.slice(0, 502), 1n])).toBe(0n);
  });
  it('rounds down on the permitted grid, retains the ceiling for audit and never adds a dust lot', () => {
    const q = (1125n * u) / 1000n;
    const bids = (v: bigint) => timingSizes(terms, 2n * u, 1600n, false, 10n * u, 10n * u, ts, v);
    expect(bids(q)).toEqual([terms.ceiling, q, (1075n * u) / 1000n, u]);
    expect(bids(q - 1n)[1]).toBe(q - u / 80n);
    expect(bids(u - 1n)).toEqual([terms.ceiling, (1075n * u) / 1000n, u]);
  });
});
describe('matching closed books', () => {
  it('keeps the newest tie and uses a separate completed origin within each block', () => {
    expect(matchingOrigins(xs, 335)).toEqual([167, 143, 119, 95, 71, 47, 23]);
    const levels = xs.slice();
    levels[502] = levels[156] = 11n * u;
    const starts = matchingOrigins(levels, 335);
    expect(starts[0]).toBe(156);
    expect(starts.every((i, j) => i >= 23 && i + 335 <= 502 && (!j || i < starts[j - 1]))).toBe(true);
    expect(() => matchingOrigins(xs, 336)).toThrow();
  });
  it('leaves the inclusion move intact and preserves the pool product within two reserve floors', () => {
    const x = xs.map((z, i) => z + BigInt(i % 25) * u);
    const { paths, starts } = timingPaths(terms, x, ts);
    for (const [i, path] of paths.entries()) {
      const s = starts[i];
      expect(path.books[0]).toEqual({ x: terms.x, t: terms.t });
      expect(path.books[1].x).toBe((terms.x * x[s + 1]) / x[s]);
      for (const [h, { x: a, t: b }] of path.books.entries()) {
        const top = terms.x * terms.t * x[s + h] * ts[s + h],
          bottom = x[s] * ts[s];
        expect(a * b * bottom <= top && top < (a + 1n) * (b + 1n) * bottom).toBe(true);
      }
      expect(path.signal(1)).toEqual(path.signal(1));
      expect(() => path.signal(24)).toThrow();
    }
  });
});
describe('cost of a stale quote', () => {
  it('distinguishes closed missed gains from open marks, with equality keeping cash', () => {
    const row = options(5n, [3n], [-2n]).paths;
    row[0][2].failedBuys = row[0][3].failedBuys = 1;
    expect(timingEvidence(row, 1n, 2n)).toMatchObject({ wait: false, stale: 1, edge: '2' });
    expect(timingEvidence(row, 3n, 5n).wait).toBe(true);
    row[0][1].open = 1;
    expect(timingEvidence(row, 1n, 2n)).toMatchObject({ wait: true, edge: '-1' });
    expect(timingEvidence(options(8n, [-1n]).paths, 1n, 2n).wait).toBe(false);
  });
  it('vetoes an uncovered ceiling and will never borrow a cost pass from an ineligible amount', () => {
    const good = options(10n, [2n, 2n]);
    const weak = options(9n, [-1n, -1n]);
    expect(timingDecision([good, weak], 9n, 0, 0, 1n, 100n).amount).toBe(0n);
    expect(timingDecision([good, options(9n, [1n, 1n])], 9n, 0, 0, 1n, 100n).amount).toBe(9n);
    const lagged = options(10n, [2n, 2n], [-5n, -5n]);
    expect(timingDecision([lagged], 10n, 1, 0, 1n, 100n).amount).toBe(10n);
    expect(timingDecision([lagged], 10n, 1, 3600000, 1n, 100n).amount).toBe(0n);
    for (const r of lagged.paths) r[2].failedBuys = r[3].failedBuys = 1;
    expect(timingDecision([lagged], 10n, 0, 0, 1n, 100n).forecast.assessments[0].wait).toBe(true);
  });
  it('never caches decisions or reuses a future clock', () => {
    const pick = (count: number, cap: bigint) =>
      timingOrder(terms, [terms.ceiling], xs, ts, count, count * 3600000, 10n * u, cap);
    const flat = pick(0, terms.ceiling);
    expect(flat.amount).toBe(0n);
    expect(pick(1, 0n).forecast).toMatchObject({ lagMass: '5400000', cap: '0' });
    expect(pick(0, terms.ceiling)).toEqual(flat);
  });
});
