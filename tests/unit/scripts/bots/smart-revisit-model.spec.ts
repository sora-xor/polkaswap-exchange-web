// @vitest-environment node
/** Synthetic whole-lot forecasts with all balances in integer codec units. */
import { expect, it } from 'vitest';
import { HOUR, type Track } from '../../../../scripts/bots/smart-passage-model';
import { revisitForecast, revisitTracks } from '../../../../scripts/bots/smart-revisit-model';
import { revisitSale } from '../../../../scripts/bots/smart-revisit-rule';

const q = {
  x: 100000n,
  t: 100000n,
  held: 1000n,
  sellRate: 0n,
  minimum: 985n,
  target: 985n,
  basis: 974n,
  fee: 10n,
  available: 20n,
  lagMs: HOUR,
};
const at = 1000 * HOUR,
  expiry = at + 8 * HOUR;
const miss = { at: at - HOUR, quotedAt: at - 2 * HOUR, minimum: 985n };
const series = Array<bigint>(503).fill(q.x);

/** A missing later quote never generates proceeds. */
function track(index: number, prices: bigint[], blocked: number[] = []): Track {
  return { index, offer: (h) => ({ credit: prices[h] ?? 0n, legal: !blocked.includes(h) && h < prices.length }) };
}
const rescue = (i: number) => track(i, [985n, 980n, 990n, 990n]);
const enough = (i: number) => track(i, [985n, 980n, 1005n, 1005n]);
const loss = track(96, [985n, 985n, 920n]);

it('uses only complete pre-failure windows and transports both reserves to the visible depth', () => {
  const xs = series.slice(),
    ts = series.slice();
  xs[499] = 120000n;
  ts[499] = 18000n;
  const [p, ...rest] = revisitTracks(q, xs, ts, 500, 8 * HOUR);
  expect(p.index).toBe(492);
  expect(p.offer(0)).toEqual({ credit: 985n, legal: true });
  expect(p.offer(7)).toEqual({ credit: 6283n, legal: false });
  expect(() => p.offer(8)).toThrow();
  expect(rest.every((r, i) => p.index - r.index === 24 * (i + 1))).toBe(true);
  const delayed = revisitTracks(q, xs, ts, 500, 8 * HOUR + 1);
  expect(delayed[0].index).toBe(491);
  expect(revisitTracks(q, xs, ts, 30, 8 * HOUR)).toEqual([]);
  expect(() => revisitTracks(q, xs, ts, 503, 8 * HOUR)).toThrow();
  expect(() => revisitTracks(q, xs.slice(1), ts, 500, 8 * HOUR)).toThrow();
  expect(() => revisitTracks({ ...q, minimum: 986n }, xs, ts, 500, 8 * HOUR)).toThrow();
});
it('requires strict profit after each paid miss and never sells on the failed receipt hour', () => {
  const r = revisitForecast(q, [rescue(24), rescue(48)], 8 * HOUR);
  expect(r).toMatchObject({
    majority: true,
    robust: true,
    rescuedBps: 10000,
    lostBps: 0,
    trimmedGain: '985',
    now: { profitableBps: 0, msToProfitOrExpiry: 8 * HOUR, failedFees: '10', netCash: '-984' },
    later: { profitableBps: 10000, msToProfitOrExpiry: 3 * HOUR, failedFees: '0', netCash: '6', cappedCash: '1' },
  });
  const two = revisitForecast(q, [track(24, [985n, 980n, 995n, 992n, 1100n, 1100n])], 8 * HOUR);
  expect(two.now).toMatchObject({ profitableBps: 0, netCash: '-994', failedFees: '20' });
  expect(two.later).toMatchObject({ profitableBps: 10000, netCash: '106', failedFees: '10' });
});
it('charges a lost profitable exit even when the skipped retry would settle at the signed minimum', () => {
  const r = revisitForecast(q, [loss], 8 * HOUR);
  expect(r).toMatchObject({
    lostBps: 10000,
    rescuedBps: 0,
    robust: false,
    majority: false,
    now: { netCash: '1' },
    later: { netCash: '-984' },
  });
  const risk = revisitForecast({ ...q, lagMs: HOUR / 2 }, [loss], 8 * HOUR);
  expect(risk).toMatchObject({ lostBps: 5000, majority: false, later: { profitableBps: 5000, failedFees: '5' } });
});
it('allows an already signed sale to resolve on a shallow book but forbids a new signature', () => {
  const r = revisitForecast(q, [track(24, [985n, 1000n, 1000n], [1, 2])], 8 * HOUR);
  expect(r.now?.profitableBps).toBe(10000);
  expect(r.later?.profitableBps).toBe(0);
  expect(r.later?.failedFees).toBe('0');
});
it('rejects a last receipt exactly at expiry and includes one just before it', () => {
  const end = track(24, [985n, 920n, 920n, 920n, 920n, 920n, 920n, 990n, 1000n]);
  expect(revisitForecast(q, [end], 8 * HOUR).later).toMatchObject({ profitableBps: 0, failedFees: '0' });
  expect(revisitForecast(q, [end], 8 * HOUR + 1).later).toMatchObject({
    profitableBps: 10000,
    msToProfitOrExpiry: 8 * HOUR,
  });
});
it('trims the best origin, caps gross windfalls, and requires fewer expected failed fees', () => {
  const spike = track(72, [985n, 985n, 100000n]);
  const one = revisitForecast(q, [rescue(24), spike], 8 * HOUR);
  expect(one).toMatchObject({ robust: false, trimmedGain: '0', later: { cappedCash: '1' } });
  expect(revisitForecast(q, [enough(24), enough(48)], 8 * HOUR)).toMatchObject({ robust: true, trimmedGain: '10' });
  expect(revisitForecast(q, [rescue(24), rescue(48), loss], 8 * HOUR)).toMatchObject({
    majority: true,
    robust: false,
    trimmedGain: '0',
  });
});
it('keeps empty forecasts distinct from zero and rejects duplicate or unfunded evidence', () => {
  expect(revisitForecast(q, [], 8 * HOUR)).toMatchObject({
    now: null,
    later: null,
    robust: false,
    majority: false,
    lostBps: null,
    trimmedGain: null,
  });
  expect(() => revisitForecast(q, [loss, loss], 8 * HOUR)).toThrow();
  expect(() => revisitForecast(q, [loss], 6 * HOUR)).toThrow();
  for (const changes of [{ lagMs: 0 }, { lagMs: HOUR + 1 }, { available: 19n }, { basis: 975n }, { target: 986n }])
    expect(() => revisitForecast({ ...q, ...changes }, [loss], 8 * HOUR)).toThrow();
});
it('separates a simple odds check from the paired cost test and enforces one unsigned wait per lot', () => {
  const xs = series.slice();
  xs[51] = 90000n;
  xs.fill(90000n, 53, 80);
  const odds = revisitSale('revisitOdds', q, xs, series, false, [miss], at, expiry);
  expect(odds).toMatchObject({ value: true, wait: true, forecast: { majority: true, robust: false } });
  expect(revisitSale('revisitOdds', q, xs, series, true, [miss], at, expiry)).toEqual({
    ...odds,
    wait: false,
    previousWait: true,
  });
  for (const mode of ['revisitScreen', 'revisit'] as const) {
    expect(revisitSale(mode, q, xs, series, false, [miss], at, expiry)).toMatchObject({ value: true, wait: false });
    expect(revisitSale(mode, q, series, series, false, [miss], at, expiry)).toMatchObject({
      value: false,
      wait: false,
    });
  }
  expect(() => revisitSale('revisit', q, xs, series, false, [miss], at, at)).toThrow();
});
