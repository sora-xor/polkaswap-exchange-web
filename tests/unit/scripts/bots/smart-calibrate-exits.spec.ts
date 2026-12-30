// @vitest-environment node
/** Delayed sale diagnostics separate hypothetical missed fees from paid receipts. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { calibrateExits, saleAfterWait, scoreCalibratedSales } from '../../../../scripts/bots/smart-calibrate-exits';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

const held = { at: HOUR, priorBps: 7500, fillBps: 2500, wait: true, survived: true, feeXor: '0.100020612589707326' };
const stale = { ...held, at: 2 * HOUR, survived: false };

it('weights repeated hours once and only credits a missed fee on a wait that would have gone stale', () => {
  const sample = scoreCalibratedSales([held, { ...held, wait: false }, stale]);
  expect(sample).toMatchObject({
    quotes: 3,
    quoteHours: 2,
    submittedFill: 1,
    submittedStale: 0,
    skippedStale: 1,
    skippedFill: 1,
    avoidedMissFeesXor: held.feeXor,
    perQuote: { observed: 2 / 3, prior: 0.75, calibrated: 0.25 },
    perHour: { observed: 0.5, priorBrier: 0.3125, calibratedBrier: 0.3125, noFillBrier: 0.5, certainFillBrier: 0.5 },
  });
  expect(sample.perQuote!.priorBrier).toBeCloseTo((2 * 0.25 ** 2 + 0.75 ** 2) / 3);
  expect(sample.perQuote!.calibratedBrier).toBeCloseTo((2 * 0.75 ** 2 + 0.25 ** 2) / 3);
  expect(scoreCalibratedSales([{ ...stale, wait: false }, stale, stale])).toMatchObject({
    submittedStale: 1,
    skippedStale: 2,
    avoidedMissFeesXor: '0.200041225179414652',
  });
  expect(scoreCalibratedSales([])).toMatchObject({ perHour: null, perQuote: null, avoidedMissFeesXor: '0' });
  for (const change of [{ priorBps: -1 }, { fillBps: 10001 }, { at: NaN }, { feeXor: '0' }])
    expect(() => scoreCalibratedSales([{ ...held, ...change }])).toThrow();
});

const failure = {
  side: 'sell',
  reason: 'slippage',
  fee: '0.1',
  quotedAt: 2 * HOUR,
  timestamp: 3 * HOUR,
} as const;
const close = {
  side: 'sell',
  input: '5',
  output: '1.25',
  fee: '0.1',
  quotedAt: 4 * HOUR,
  timestamp: 5 * HOUR,
} as const;
const prior = { ...close, side: 'buy', quotedAt: 0, timestamp: HOUR } as const;

it('charges each later attempt once, including a partial sale, and stops on the current lot', () => {
  const partial = { ...close, input: '2', output: '0.5', partial: true } as const;
  const final = { ...close, input: '3', output: '1', quotedAt: 6 * HOUR, timestamp: 7 * HOUR };
  const trace = {
    startMs: 0,
    fills: [prior, partial, final, { ...prior, quotedAt: 8 * HOUR, timestamp: 9 * HOUR }],
    failed: [failure],
  };
  expect(saleAfterWait(trace, HOUR, units('1'), units('5'))).toEqual({
    close: 7 * HOUR,
    hoursToCloseOrExpiry: 6,
    failures: 1,
    failedFeesXor: '0.1',
    cashXor: '0.2',
    heldDai: '0',
  });
});
it('retains the inventory debit on expiry and rejects receipts for the unsigned wait', () => {
  const trace = { startMs: 0, fills: [prior], failed: [failure] };
  expect(saleAfterWait(trace, HOUR, units('1'), units('5'))).toEqual({
    close: null,
    hoursToCloseOrExpiry: 335,
    failures: 1,
    failedFeesXor: '0.1',
    cashXor: '-1.1',
    heldDai: '5',
  });
  expect(() => saleAfterWait(trace, 2 * HOUR, units('1'), units('5'))).toThrow();
  expect(() => saleAfterWait({ ...trace, fills: [prior, close] }, HOUR, units('1'), units('4'))).toThrow();
});

it('rebuilds sale forecasts, matches receipts and reconciles held quotes across the six delayed cohorts', () => {
  const dir = 'docs/reports/smart-calibrate';
  const scores = calibrateExits(dir);
  expect(scores).toHaveLength(6);
  for (const { arm, disjoint, daily, rows } of scores) {
    expect(daily.all.quotes).toBe(rows.length);
    expect(disjoint.all.quotes).toBe(rows.filter((r) => !r.phase).length);
    expect(rows.some((r) => r.wait && r.previousWait)).toBe(false);
    if (arm === 'calibrateEntry') expect(daily.waits.quotes).toBe(0);
    for (const summary of [disjoint, daily]) {
      const { saleEvents, excluded, all, first, retry, submitted, waits, bands, recovery } = summary;
      expect(excluded + all.quotes).toBe(saleEvents);
      expect(first.quotes + retry.quotes).toBe(all.quotes);
      expect(submitted.quotes + waits.quotes).toBe(all.quotes);
      expect(submitted.submittedFill + submitted.submittedStale).toBe(submitted.quotes);
      expect(waits.skippedFill + waits.skippedStale).toBe(waits.quotes);
      expect(recovery.all.lots).toBe(waits.quotes);
      expect(recovery.all.sold + recovery.all.open).toBe(waits.quotes);
      expect(recovery.skippedStale.lots).toBe(waits.skippedStale);
      expect(recovery.skippedFill.lots).toBe(waits.skippedFill);
      expect(units(recovery.skippedFill.waitMinusSaleXor)).toBe(
        units(recovery.skippedFill.cashXor) - units(recovery.skippedFill.foregoneNetXor)
      );
      for (const bins of [bands.prior, bands.calibrated])
        expect(bins.reduce((n, b) => n + b.quotes, 0)).toBe(all.quotes);
    }
  }
  expect(JSON.stringify(scores, null, 2) + '\n').toBe(readFileSync(dir + '/exits.json', 'utf8'));
}, 120000);
