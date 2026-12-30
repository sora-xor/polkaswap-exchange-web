// @vitest-environment node
/** Artificial prices and exact codec units for the access and timing model. */
import { expect, it } from 'vitest';
import {
  accessValue,
  bidOrigins,
  bidPlan,
  recoveryEvidence,
  timingPair,
  type TimingPair,
} from '../../../../scripts/bots/smart-bid-model';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';

const hour = 3_600_000;
const series = (n = 100000n) => Array<bigint>(503).fill(n);
const terms: RecoveryTerms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  maximum: 3000n,
  ceiling: 1200n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  gain: 0n,
  remainingMs: 169 * hour,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const base = { x: 100000n, t: 100000n };
it('separates the pre-shock day from the two latest moves and ignores prices after each timing horizon', () => {
  const ts = series();
  ts[476] = 50000n;
  ts[501] = 120000n;
  const read = (t: bigint) => bidOrigins(series(), ts, { ...base, t }, hour).signal;
  expect(read(120000n)).toEqual({ hour: 0, previous: 1818, trend: 6666, state: 'pause' });
  expect(read(130000n).state).toBe('continuation');
  expect(read(100000n).state).toBe('rebound');
  ts[501] = 100000n;
  expect(read(120000n).state).toBe('shock');
  expect(read(100000n).state).toBe('quiet');
});
it('uses the latest close for partial quotes, and cross multiplies even for very large pools', () => {
  const s = 10n ** 40n;
  const ts = series(100000n * s);
  ts[502] = 120000n * s;
  const read = (t: bigint) => bidOrigins(series(100000n * s), ts, { x: 100000n * s, t: t * s }, hour / 2).signal;
  expect(read(120000n)).toMatchObject({ hour: 0, previous: 1818, state: 'pause' });
  expect(read(120500n)).toMatchObject({ hour: 83, state: 'continuation' });
  expect(read(1000000n).hour).toBe(20000);
  expect(read(1n).hour).toBe(-20000);
});
it('keeps both responses strictly before close and separates origins by a day, preferring recent ties', () => {
  const history = bidOrigins(series(), series(), base, hour);
  expect(history.offsets).toEqual(Array.from({ length: 20 }, (_, i) => 3 + 24 * i));
  const ts = series();
  ts[500] = ts[501] = 130000n;
  expect(bidOrigins(series(), ts, { ...base, t: 150000n }, hour).offsets).toEqual([]);
});
it('compares two different signed minima, including a lost order that was fillable an hour earlier', () => {
  const better = { ...base, t: 120000n };
  const pair = (one: typeof base, two: typeof base) => timingPair(1000n, 985n, terms, one, two, 3);
  expect(pair(base, base)).toMatchObject({ refresh: true, now: 'fill', later: 'fill' });
  expect(pair(better, base)).toMatchObject({ refresh: true, now: 'fill', later: 'stale' });
  expect(pair({ ...base, t: 99900n }, base)).toMatchObject({ refresh: false, now: 'stale', later: 'skip' });
  expect(pair(better, { ...base, t: 300000n })).toMatchObject({ now: 'fill', later: 'excess' });
  expect(pair({ ...base, t: 300000n }, base)).toMatchObject({ refresh: false, now: 'excess', later: 'skip' });
});
it('a legal purchase receipt does not guarantee a legal refresh by impact, gross lot or deadline', () => {
  const check = (p: Partial<RecoveryTerms>, one = base) => timingPair(1000n, 985n, { ...terms, ...p }, one, base, 4);
  expect(check({ lotCap: 985n })).toMatchObject({ now: 'fill', refresh: false });
  expect(check({ remainingMs: 25 * hour })).toMatchObject({ now: 'fill', refresh: false });
  expect(check({ remainingMs: 25 * hour + 1 })).toMatchObject({ now: 'fill', refresh: true });
  expect(check({}, { x: 5000n, t: 6000n })).toMatchObject({ now: 'fill', refresh: false });
});
it('zeros all gains tied to one continuous profitable signing interval, even across retries', () => {
  const good = { out: 1400n, legal: true },
    flat = { out: 1200n, legal: true };
  const rows = [good, good, good, good, good, flat, good, good, good];
  const wins = [3, 3, 3, 4].map((hours, i) => ({
    hours,
    failures: i === 3 ? 1 : 0,
    cash: BigInt([32, 34, 52, 98][i]),
    sold: true,
  }));
  const loss = { hours: 4, failures: 1, cash: -1200n, sold: false };
  expect(recoveryEvidence(rows, 1200n, [...wins, loss])).toEqual({
    paths: 5,
    sold: 4,
    failures: 2,
    episodes: 2,
    cash: '-984',
    trimmed: '-1102',
  });
  rows[5] = { ...good, legal: false };
  expect(recoveryEvidence(rows, 1200n, wins).episodes).toBe(2);
  rows[5] = good;
  expect(recoveryEvidence(rows, 1200n, wins)).toMatchObject({ episodes: 1, trimmed: '0' });
});
it('weights clocks before deleting the best and worst contributions, including fee loss and locked cash', () => {
  const pairs: TimingPair[] = [
    { offset: 3, now: 'fill', refresh: true, later: 'stale' },
    { offset: 32, now: 'stale', refresh: false, later: 'skip' },
    { offset: 60, now: 'excess', refresh: false, later: 'skip' },
  ];
  const r = { paths: 2, cash: '601', trimmed: '133', sold: 2, failures: 0, episodes: 2 };
  const v = accessValue(pairs, hour / 2, 100n, 1000n, r);
  const w = BigInt(hour / 2);
  // Equal fast/slow weights. The first comparison earns the same amount under both fast actions.
  expect(v.denominator).toBe(String(12n * w));
  expect(v.ordinary).toEqual({
    cash: String((4n * 601n - 2400n) * w),
    delta: String((3n * 601n - 2200n) * w),
    afterBest: String((2n * 601n - 2400n) * w),
    afterWorst: String(2n * 601n * w),
  });
  expect(v.robust.cash).toBe(String((4n * 133n - 2400n) * w));
});
it('reports an unknown state for a novel shock instead of estimating a probability', () => {
  const ts = series(80000n);
  ts[502] = 100000n;
  expect(bidPlan(1000n, 985n, series(), ts, terms, hour, hour)).toMatchObject({
    status: 'unknown',
    pairs: [],
    signal: { state: 'shock' },
  });
});
it('never uses an incomplete book, incorrect signed output or underfunded account', () => {
  for (const bad of [
    { opening: false },
    { remainingMs: 24 * hour },
    { remainingMs: 337 * hour },
    { lotCap: 984n },
    { available: 199n },
    { ceiling: 999n },
    { limitBps: 501n },
    { costs: { ...terms.costs, slip: 0n } },
  ]) {
    expect(() => bidPlan(1000n, 985n, series(), series(), { ...terms, ...bad }, hour, hour)).toThrow();
  }
  expect(() => bidPlan(1000n, 984n, series(), series(), terms, hour, hour)).toThrow();
  expect(() => bidOrigins(series().slice(1), series(), base, hour)).toThrow();
  expect(() => bidOrigins(series(), series(), base, hour + 1)).toThrow();
  expect(() => bidOrigins(series(), series(0n), base, hour)).toThrow();
});
