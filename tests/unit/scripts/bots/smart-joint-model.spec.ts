// @vitest-environment node
/** Synthetic fixtures exercise the order path without any development observations. */
import { expect, it } from 'vitest';
import { jointOrigins, jointPath, jointDepth, jointForecast } from '../../../../scripts/bots/smart-joint-model';

const hour = 3600000;
const terms = {
  x: 100000n,
  t: 100000n,
  available: 2000n,
  opening: true,
  ceiling: 1500n,
  maximum: 2000n,
  gain: 0n,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
  lotCap: 2000n,
  limitBps: 500n,
  remainingMs: 24 * hour,
};
const quote = { input: 1000n, minimum: 985n, estimateMs: hour, elapsedMs: hour };
const pool = (x = terms.x, t = terms.t) => ({ x, t });
const flat = Array<bigint>(503).fill(terms.x);

it('ranks completed horizons newest first on ties and never joins paths less than a day apart', () => {
  const long = { ...terms, remainingMs: 336 * hour };
  expect(jointOrigins(quote, flat, flat, long)).toEqual([166, 142, 118, 94, 70, 46]);
  const altered = [...flat];
  altered[166] = 120000n;
  const origins = jointOrigins(quote, altered, flat, long);
  expect(origins[0]).toBe(165);
  expect(jointOrigins({ ...quote, elapsedMs: hour / 2 }, flat, flat, terms)[0]).toBe(478);
  expect(() => jointOrigins(quote, flat.slice(1), flat, terms)).toThrow();
  expect(() => jointOrigins({ ...quote, minimum: 980n }, flat, flat, terms)).toThrow();
  expect(() => jointForecast({ ...quote, estimateMs: 0 }, flat, flat, terms)).toThrow();
});
it('debits a missed bid once without ever looking for a sale and debits an excess lot in full', () => {
  const seen: number[] = [];
  const miss = jointPath(
    quote,
    terms,
    (h) => {
      seen.push(h);
      return pool(150000n);
    },
    1n,
    1
  );
  expect(seen).toEqual([1]);
  expect(miss).toEqual({ filled: false, cash: -100n, failedSales: 0, receipt: null });
  const excess = jointPath(quote, terms, () => pool(100000n, 300000n), 1n, 1);
  expect(excess).toEqual({ filled: true, cash: -1100n, failedSales: 0, receipt: null });
});
it('carries the better inclusion lot into an otherwise unprofitable sale and reprices half liquidity', () => {
  const better = (h: number) => (h === 1 ? pool(100000n, 150000n) : pool());
  expect(jointPath(quote, terms, better, 1n, 1)).toMatchObject({ receipt: 3, cash: 247n });
  expect(jointPath(quote, terms, better, 2n, 1)).toMatchObject({ receipt: 3, cash: 226n });
  expect(jointPath(quote, terms, () => pool(), 1n, 1)).toMatchObject({ receipt: null, cash: -1100n });
});
it('requires strict net profit, observes signature impact and charges the directional pool fee', () => {
  const tick = (h: number) => (h >= 2 ? pool(125000n) : pool());
  expect(jointPath(quote, terms, tick, 1n, 1).cash).toBe(12n);
  expect(jointPath(quote, terms, tick, 2n, 1).cash).toBe(-1100n);
  const high = { ...terms, costs: { ...terms.costs, sellRate: 2n * 10n ** 18n } };
  expect(jointPath(quote, high, tick, 1n, 1).cash).toBe(-1100n);
  expect(jointPath(quote, terms, (h) => (h >= 2 ? pool(100000n, 18000n) : pool()), 1n, 1).cash).toBe(-1100n);
});
it('pays a failed sale, skips its receipt hour and raises the next hurdle before retrying', () => {
  const series = [100000n, 100000n, 160000n, 150000n, 130000n, 150000n, 160000n];
  const tick = (h: number) => pool(series[h]);
  expect(jointPath(quote, terms, tick, 1n, 1)).toEqual({ filled: true, cash: 252n, failedSales: 1, receipt: 6 });
  expect(jointPath(quote, { ...terms, available: 299n }, tick, 1n, 1)).toMatchObject({
    failedSales: 1,
    cash: -1200n,
    receipt: null,
  });
  expect(jointPath(quote, terms, tick, 1n, 0)).toMatchObject({ cash: 352n, failedSales: 0, receipt: 2 });
});
it('allows a last-hour receipt but never signs a delayed sale settling at expiry', () => {
  const late = (at: number) => (h: number) => {
    expect(h).toBeLessThan(24);
    return pool(h >= at ? 150000n : 100000n);
  };
  expect(jointPath(quote, terms, late(22), 1n, 1)).toMatchObject({ receipt: 23, cash: 255n });
  expect(jointPath(quote, terms, late(23), 1n, 1).cash).toBe(-1100n);
  expect(jointPath(quote, terms, late(23), 1n, 0).cash).toBe(255n);
});
const row = (origin: number, cash: bigint, receipt: number | null, weight = 1n, filled = true) => ({
  origin,
  weight,
  result: { cash, receipt, failedSales: 0, filled },
});
it('distinguishes unconditional and conditional wins and removes a common exit day only once', () => {
  const stale = row(100, -10n, null, 1n, false),
    open = row(90, -100n, null);
  const a = row(200, 120n, 60, 2n),
    b = row(240, 130n, 21);
  expect(jointDepth([a, b, open, stale])).toMatchObject({
    fillBps: 8000,
    winBps: 6000,
    conditionalBps: 7500,
    openBps: 2000,
    days: 1,
    trimmed: '-22',
    strong: false,
  });
  expect(jointDepth([a, { ...b, origin: 300 }, open, stale])).toMatchObject({ days: 2, trimmed: '4', strong: true });
  expect(jointDepth([a, { ...b, origin: 300 }, open, stale, stale]).strong).toBe(false);
  expect(jointDepth([stale]).conditionalBps).toBeNull();
});
it('forgives both clock losses of the worst origin together and preserves exact signs before rounding', () => {
  const loss = row(100, -8n, null, 1n, false),
    miss = row(200, -1n, null, 1n, false);
  expect(jointDepth([loss, loss, miss])).toMatchObject({ weak: true, optimistic: '0' });
  expect(jointDepth([loss, loss, row(150, 5n, 3)])).toMatchObject({ weak: false, optimistic: '1' });
  expect(() => jointDepth([])).toThrow();
});
it('links slow fills to slow exits while a fast settlement can still win on the very same trajectories', () => {
  const xs = flat.map((v, i) => (i % 24 === 23 ? 150000n : v));
  const slow = jointForecast(quote, xs, flat, terms);
  expect(slow.full).toMatchObject({ winBps: 0, fillBps: 0, cash: '-100', weak: true });
  const mixed = jointForecast({ ...quote, estimateMs: hour / 4 }, xs, flat, terms);
  expect(mixed.full).toMatchObject({ winBps: 7500, fillBps: 7500, cash: '166', strong: true });
  expect(mixed.half).toMatchObject({ winBps: 7500, fillBps: 7500, cash: '155', strong: true });
});
