// @vitest-environment node
/** Synthetic protected orders with exact known inclusion paths. */
import { expect, it } from 'vitest';
import { extremeMove, shockAccess, shockForecast } from '../../../../scripts/bots/smart-shock-model';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const terms = {
  x: 100000n,
  t: 100000n,
  ceiling: 1000n,
  maximum: 1000n,
  opening: true,
  lotCap: 1300n,
  limitBps: 500n,
  gain: 0n,
  available: 2000n,
  remainingMs: 336 * HOUR,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const flat = Array<bigint>(503).fill(terms.x);
const run = (xs: bigint[], lag = HOUR, ms = HOUR, cap = terms.lotCap) =>
  shockAccess(1000n, 985n, { ...terms, lotCap: cap }, xs, flat, ms, lag);

it('separates update frequency from conditional adverse moves without manufacturing support', () => {
  const a = run(flat);
  expect(a.stats).toMatchObject({
    state: 'idle',
    examples: 476,
    updates: 0,
    days: 0,
    adverseBps: 5000,
    stale: 0,
    excess: 0,
    meanShortfallBps: null,
  });
  // Equal average of the smoothed state rate 1/478 and recent rate 1/26.
  expect(a.stats.updateBps).toBe(202);
  expect(a.stats.fillBps).toBe(9898);
  const jump = run(flat.with(501, 110000n));
  expect(jump.stats).toMatchObject({ state: 'extremeUp', examples: 0, days: 0, updates: 0, recentUpdates: 2 });
  expect(jump.stats.updateBps).toBe(Math.floor((10000 * (1 / 2 + 3 / 26)) / 2));
});
it('counts reserve changes even when the integer minimum stays unchanged', () => {
  const sameQuote = flat.with(501, 100001n);
  expect(run(sameQuote).stats).toMatchObject({
    state: 'ordinary',
    rapid: false,
    hourBps: 0,
    recentUpdates: 2,
    updates: 1,
    stale: 0,
  });
  expect(run(flat.with(500, 100001n)).stats.state).toBe('pause');
  expect(run(flat.with(501, 90000n)).stats.state).toBe('extremeDown');
});
it('projects historical ratios on the current book, repricing both stale and above-cap receipts', () => {
  const xs = flat.with(501, 102000n).with(29, 105000n).with(31, 110000n).with(90, 105000n).with(92, 95000n);
  // The jump at 92 exceeds the cap, then its own reversal at 93 is a second stale event.
  const a = run(xs, HOUR, HOUR, 995n);
  expect(a.stats).toMatchObject({ updates: 3, stale: 2, excess: 1, adverseBps: 8000, days: 2 });
  expect(a.stats.meanShortfallBps).toBeGreaterThan(0);
  expect(run(xs).stats).toMatchObject({ updates: 3, stale: 2, excess: 0, adverseBps: 6000 });
  const b = run(xs, HOUR / 4, HOUR, 995n);
  expect(b.stats.adverseBps).toBe(a.stats.adverseBps);
  expect(b.ordinary.missed * 4n).toEqual(a.ordinary.missed);
  expect(b.ordinary.fill + b.ordinary.missed).toEqual(a.ordinary.fill + a.ordinary.missed);
});
it('uses strict thresholds, a protection floor and no current observation in the local scale', () => {
  expect(extremeMove(-100, 0)).toBe(false);
  expect(extremeMove(101, 0)).toBe(true);
  expect(extremeMove(200, 24 * 100 ** 2)).toBe(false);
  expect(extremeMove(-201, 24 * 100 ** 2)).toBe(true);
  // A fixed pool quote, with identical endpoints but different 24h history.
  const before = flat.with(501, 102000n);
  const turbulent = before.map((v, i) => (i % 2 && i < 501 ? 105000n : v));
  const a = run(before).stats,
    b = run(turbulent).stats;
  expect(b.hourBps).toEqual(a.hourBps);
  expect(a).toMatchObject({ state: 'extremeUp', extreme: true, echo: true });
  expect(b).toMatchObject({ state: 'rapidUp', extreme: false, echo: false });
  const partial = run(flat, HOUR, HOUR / 2).stats;
  expect(partial.squares).toBe(0);
  expect(partial.extreme).toBe(false);
  // Move 477 is outside the reference, 478 is inside. The current book is never included.
  const previous = flat.map((v, i) => (i < 477 ? 105000n : v));
  expect(run(previous).stats.squares).toBe(0);
  expect(run(previous.with(477, 105000n)).stats.squares).toBeGreaterThan(0);
});
it('remembers the last extreme for one observation and stresses only new orders for a guaranteed change', () => {
  const a = run(flat.with(500, 110000n), HOUR / 4);
  expect(a.stats).toMatchObject({ state: 'echoUp', echo: true, extreme: false, rapid: false });
  expect(a.stats.previousExtremeBps).toBeGreaterThan(100);
  expect(a.stress.updateBps).toEqual(10000);
  expect(a.ordinary.updateBps).toBeLessThan(2500);
  expect(a.optimistic.updateBps).toBeLessThan(2500);
  expect(run(flat.with(500, 90000n)).stats.state).toBe('echoDown');
  const done = run(flat.with(499, 110000n));
  expect(done.stats).toMatchObject({ state: 'idle', echo: false, extreme: false });
  expect(done.stress.updateBps).toBeLessThan(10000);
});
it('matches only historical origins with a complete local scale and a complete predecessor signal', () => {
  const quote = (_x: bigint, t: bigint) => t;
  const ts = flat.with(24, 90000n).with(25, 100000n).with(501, 90000n);
  const f = (t: bigint[]) => shockForecast(flat, t, terms.x, terms.t, HOUR, HOUR, quote, terms.t);
  expect(f(ts).stats).toMatchObject({ state: 'extremeUp', examples: 0, updates: 0 });
  const earlier = ts.with(24, 100000n).with(25, 90000n).with(27, 95000n);
  expect(f(earlier).stats).toMatchObject({ state: 'extremeUp', examples: 1, updates: 1, stale: 1 });
  expect(f(earlier).stress.adverseBps).toEqual(6666);
});
it('replaces an omitted recent block with the previous full day in the update estimate', () => {
  const series = flat.map((v, i) => (i < 479 ? v : i % 2 ? 110000n : v));
  const r = run(series);
  expect(r.stats).toMatchObject({ state: 'rapidUp', days: 1, recentUpdates: 24 });
  expect(r.optimistic.updateBps).toBe(Math.floor((10000 * (1 / 2 + 1 / 26)) / 2));
  expect(r.optimistic.adverseBps).toBe(5000);
  expect(r.stats.optimisticBps).toBeGreaterThan(r.stats.fillBps);
  expect(r.stats.stressBps).toEqual(r.stats.fillBps);
});
it('scales only a visible partial move and clips extreme speeds', () => {
  const hour = run(flat.with(501, 101000n)).stats.hourBps;
  const quarter = run(flat.with(502, 101000n), HOUR, HOUR / 4).stats.hourBps;
  expect(quarter).toBeGreaterThanOrEqual(4 * hour);
  expect(quarter).toBeLessThan(4 * (hour + 1));
  expect(run(flat.with(502, 80000n), HOUR, 1).stats.hourBps).toEqual(-20000);
});
it('rejects malformed histories, clocks, limits and mismatched signed minima', () => {
  expect(() => run(flat.slice(1))).toThrow();
  expect(() => run(flat.with(14, 0n))).toThrow();
  for (const lag of [0, 1.5, HOUR + 1, Infinity]) {
    expect(() => run(flat, lag)).toThrow();
    expect(() => run(flat, HOUR, lag)).toThrow();
  }
  expect(() => run(flat, HOUR, HOUR, 984n)).toThrow();
  expect(() => shockAccess(1000n, 984n, terms, flat, flat, HOUR, HOUR)).toThrow();
});
