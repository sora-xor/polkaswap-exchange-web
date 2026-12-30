// @vitest-environment node
/** Validate the price of a missed sale and each idle approval's opportunity bound. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { quotedCredit } from '../../../../scripts/bots/smart-cadence-audit';
import { units } from '../../../../scripts/bots/smart-validation-replay';
import {
  classifyIdle,
  gradeWindows,
  priceUnsigned,
  windowForecast,
} from '../../../../scripts/bots/smart-window-forecast';

const costs = { buyRate: 0n, sellRate: 0n, buyFee: units('0.1'), sellFee: units('0.1'), slip: 5n * 10n ** 17n };
const book = (x: string) => ({ x: units(x), t: units('10000') });
const offer = {
  input: String(units('1')),
  fee: String(costs.buyFee),
  minimum: String(quotedCredit('buy', units('1'), units('10000'), units('10000'), 0n, 50n)),
};
const books = (...xs: string[]) => xs.map(book);

it('charges only the network fee on a stale quote and debits a stranded over-cap lot', () => {
  const stale = priceUnsigned(offer, books('10000', '11000', '20000', '21000'), 1n, costs, units('2'));
  assert.deepEqual(stale, { status: 'stale', early: '-0.1', patient: '-0.1', foregone: '0' });
  const excess = priceUnsigned(offer, books('10000', '9000', '20000', '21000'), 1n, costs, units('1'));
  assert.equal(excess.status, 'excess');
  assert.equal(excess.early, '-1.1');
  assert.throws(() =>
    priceUnsigned({ ...offer, minimum: '1' }, books('10000', '10000', '20000', '21000'), 1n, costs, units('2'))
  );
});
it('values the extra-fee hurdle on an executable path without using a later optimal price', () => {
  const path = books('10000', '10000', '12400', '12500', '14300', '14400', '21000', '22000');
  for (const depth of [1n, 2n] as const) {
    const result = priceUnsigned(offer, path, depth, costs, units('2'));
    assert.equal(result.status, 'possible');
    assert(units(result.patient) > units(result.early) && units(result.early) > 0n);
    assert.equal(units(result.foregone), units(result.patient) - units(result.early));
    assert(units(result.patient) < units('0.3'));
    const short = priceUnsigned(offer, path.slice(0, 4), depth, costs, units('2'));
    assert.equal(short.patient, '-1.1');
    assert.equal(short.foregone, '0');
  }
});
it('allows only one strongest category for each approval', () => {
  assert.equal(classifyIdle([]), 'noQuote');
  assert.equal(classifyIdle(['stale']), 'stale');
  assert.equal(classifyIdle(['stale', 'excess']), 'excess');
  assert.equal(classifyIdle(['stale', 'belowCost']), 'belowCost');
  assert.equal(classifyIdle(['stale', 'reversed', 'belowCost']), 'reversed');
  assert.equal(classifyIdle(['reversed', 'possible', 'stale']), 'possible');
});
it('separates repeated opportunities and distinct quote hours when grading orders', () => {
  const row = {
    at: 1,
    start: 1,
    phase: 0,
    status: 'stale' as const,
    early: '-0.1',
    patient: '-0.1',
    foregone: '0',
    forecastBps: 7000,
    predicted: '0.3',
    cost: '0.1',
    signal: true,
    basic: true,
    adjusted: true,
  };
  const b = { ...row, at: 2, status: 'possible' as const, early: '0.2', patient: '0.5', foregone: '0.3' };
  const result = gradeWindows([row, { ...row, start: 2 }, b]);
  assert.equal(result.hours, 2);
  assert.equal(result.orders, 3);
  assert.equal(result.starts, 2);
  assert.equal(result.winningHours, 1);
  assert.equal(result.perQuote?.earlyXor, '0');
  assert.equal(result.perHour?.earlyXor, '0.05');
  assert.equal(result.perHour?.observedCostXor, '0.15');
  assert.equal(gradeWindows([]).perQuote, null);
});
it('reconstructs each delayed decision, including unsigned alternatives from Screen', () => {
  const root = 'docs/reports/smart-window';
  const actual = windowForecast(root);
  for (const r of actual.original) {
    assert.equal(r.disjoint.idle, 6);
    assert.equal(r.daily.idle, 76);
    assert.equal(r.daily.quotes, 1283);
    assert(
      r.daily.firstWindow.starts <= r.daily.firstExit.starts && r.daily.firstExit.starts <= r.daily.firstEntry.starts
    );
    assert.equal(
      Object.values(r.daily.eligible).reduce((n, v) => n + v, 0),
      r.daily.idle
    );
  }
  assert.equal(actual.checked.length, 3);
  for (const { tested, additions } of actual.checked) {
    assert(tested > 0);
    for (const a of additions) assert(a.at - a.start >= 24 * 3600000 && a.forecastBps >= 5000);
  }
  assert.equal(JSON.stringify(actual, null, 2) + '\n', readFileSync(root + '/forecast.json', 'utf8'));
}, 180000);
