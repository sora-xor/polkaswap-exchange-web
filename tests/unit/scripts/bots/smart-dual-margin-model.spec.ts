// @vitest-environment node
/** Test exact dual hurdles, stress depth, delayed failures and cutoff dates. */
import { expect, it } from 'vitest';
import { ahead, dualForecast, support, NETWORK, type Bid } from '../../../../scripts/bots/smart-dual-margin-model';
import { CAPITAL, HOUR, PRIOR, units } from '../../../../scripts/bots/smart-validation-replay';

const bid: Bid = {
  cash: CAPITAL,
  available: units('2'),
  capitalX: 1n,
  capitalT: 1n,
  gross: units('1'),
  held: units('1.5'),
  timeLeftMs: 24 * HOUR,
};
const reserves = Array<bigint>(PRIOR + 1).fill(units('100'));

it('requires both gains strictly, comparing the whole wallet at exact rational rates', () => {
  expect(ahead(CAPITAL, 1n, 2n, bid)).toBe(false);
  expect(ahead(CAPITAL + 1n, 1n, 1n, bid)).toBe(true);
  expect(ahead(units('11'), 11n, 10n, bid)).toBe(false);
  expect(ahead(units('11') + 1n, 11n, 10n, bid)).toBe(true);
  expect(() => ahead(CAPITAL, 0n, 1n, bid)).toThrow();
});

it('removes a rolling best day for wins and profit independently', () => {
  const forecast = support(
    Array.from({ length: 60 }, (_, i) => ({ win: i >= 8 && i < 40, cash: i === 41 ? 1000n : -1n }))
  );
  expect(forecast).toMatchObject({ wins: 32, withoutDay: 8, trimmed: '-36', pass: false });
  expect(() => support([])).toThrow();
});

it('requires executable, fee-positive sales at both depths and independent terminal DAI gains', () => {
  const ok = dualForecast(bid, reserves, reserves);
  expect(ok.enter).toBe(true);
  expect(ok.half?.wins).toBe(PRIOR - 24);
  const adverse = dualForecast({ ...bid, capitalT: 2n }, reserves, reserves);
  expect(adverse.full?.sold).toBe(PRIOR - 24);
  expect(adverse.full?.wins).toBe(0);
  expect(adverse.enter).toBe(false);
  const fees = dualForecast({ ...bid, held: units('1.15') }, reserves, reserves);
  expect(fees.full?.sold).toBe(0);
  const thin = Array<bigint>(PRIOR + 1).fill(units('40'));
  const depth = dualForecast(bid, thin, thin);
  expect(depth.full?.pass).toBe(true);
  expect(depth.half?.pass).toBe(false);
  expect(depth.enter).toBe(false);
});

it('charges failed buys, protects the hour boundary and excludes the forming quote from paths', () => {
  const falling = reserves.map((t, i) => t - BigInt(i) * units('0.01'));
  const failed = dualForecast(bid, reserves, falling);
  expect(failed.filled).toBe(0);
  expect(failed.full?.cash).toBe(String(-NETWORK * BigInt(PRIOR - 24)));
  expect(dualForecast(bid, reserves, reserves.with(-1, 1n))).toEqual(dualForecast(bid, reserves, reserves));
  expect(dualForecast({ ...bid, timeLeftMs: 5 * HOUR - 1 }, reserves, reserves).reason).toBe('expiry');
  expect(dualForecast({ ...bid, timeLeftMs: 5 * HOUR }, reserves, reserves).enter).toBe(true);
  expect(() => dualForecast({ ...bid, available: 2n * NETWORK - 1n }, reserves, reserves)).toThrow();
  expect(() => dualForecast(bid, reserves.slice(1), reserves)).toThrow();
});

it('counts failed delayed sales and needs a fresh profitable retry within the fee budget', () => {
  const xs = reserves.map((x, i) => (i % 6 === 3 ? (x * 9n) / 10n : x));
  const risk = dualForecast(bid, xs, reserves);
  const limited = dualForecast({ ...bid, available: 2n * NETWORK }, xs, reserves);
  expect(risk.full!.failedSales).toBeGreaterThan(0);
  expect(risk.full!.sold).toBeGreaterThan(limited.full!.sold);
});
