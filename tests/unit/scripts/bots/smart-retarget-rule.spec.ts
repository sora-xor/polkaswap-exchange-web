// @vitest-environment node
/** Validate economic decisions separately from the historical grant replay. */
import { expect, it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import { retargetForecast, retargetSale } from '../../../../scripts/bots/smart-retarget-rule';
import { at, branch, left, lot, q } from './fixtures/smart-retarget-book';

const save = { index: 24, path: branch([985n, 980n, 1005n, 1005n]) };
const loss = { index: 48, path: branch([985n, 985n, 980n]) };

it('counts both execution speeds but trims the strongest paired origin only once', () => {
  const r = retargetForecast(q, lot, [save, { ...save, index: 48 }], at, left);
  expect(r).toMatchObject({
    robust: true,
    majority: true,
    trimmedGain: '9',
    now: { profitableBps: 10000, failedFees: '9' },
    later: { profitableBps: 10000, netCash: '21', cappedCash: '1', failedFees: '0' },
  });
  expect(retargetForecast(q, lot, [save], at, left)).toMatchObject({
    robust: false,
    majority: true,
    trimmedGain: null,
  });
  expect(retargetForecast(q, lot, [save, loss], at, left)).toMatchObject({
    robust: false,
    majority: true,
    lostBps: 4966,
  });
});
it('separates a profitable signature from its delayed fill and scores loss liquidations as closures', () => {
  const r = retargetForecast(q, lot, [loss], at, left);
  expect(r.next).toMatchObject({
    signBps: 10000,
    fillBps: 66,
    profitFillBps: 66,
    delayedFillBps: 0,
    meanCredit: '985',
    meanDelayedCredit: '980',
  });
  expect(r).toMatchObject({ lostBps: 9933, rescuedBps: 0, majority: false, robust: false });
  const closed = retargetForecast(q, lot, [{ index: 48, path: branch([985n, 980n, 900n, 900n]) }], at, left);
  expect(closed.later).toMatchObject({ profitableBps: 0, closedBps: 10000, msToProfitOrExpiry: left });
});
it('requires a consistent active target, supported delay and disjoint origin hours', () => {
  expect(retargetForecast(q, lot, [], at, left)).toMatchObject({
    next: null,
    now: null,
    later: null,
    robust: false,
    majority: false,
  });
  expect(() => retargetForecast(q, { ...lot, scheduled: 985n }, [save], at, left)).toThrow(/target/);
  expect(() => retargetForecast(q, lot, [save, { ...loss, index: 47 }], at, left)).toThrow();
  expect(() => retargetForecast(q, lot, [save], at, 6 * HOUR)).toThrow();
  for (const diff of [{ lagMs: HOUR }, { available: 19n }, { minimum: 984n }, { basis: 964n }])
    expect(() => retargetForecast({ ...q, ...diff }, lot, [save], at, left)).toThrow();
});
it('preserves the prior failure screen, one wait per lot and the economic veto', () => {
  const ts = Array<bigint>(503).fill(q.t),
    xs = ts.slice();
  xs[51] = 90000n;
  xs.fill(90000n, 53, 80);
  const miss = { at: at - HOUR, quotedAt: at - 2 * HOUR, minimum: 985n };
  const run = (mode: Parameters<typeof retargetSale>[0], waited = false, books = xs) =>
    retargetSale(mode, q, books, ts, waited, [miss], at, at + left, lot);
  expect(run('retargetOdds')).toMatchObject({ value: true, wait: true, forecast: { majority: true, robust: false } });
  expect(run('retargetOdds', true)).toMatchObject({ wait: false, signal: true });
  for (const mode of ['retarget', 'retargetScreen'] as const) {
    expect(run(mode)).toMatchObject({ value: true, wait: false });
    expect(run(mode, false, ts)).toMatchObject({ value: false, wait: false });
  }
});
