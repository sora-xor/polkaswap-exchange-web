// @vitest-environment node
/** The restated table must weight starts equally and leave the published per-lot table alone. */
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import { correction, READINGS, startWeighted } from '../../../../scripts/bots/smart-hazard-correction';
import { compactTable, type Row } from '../../../../scripts/bots/smart-hazard-outcomes';
import { GRID, SHIPPED, type Life } from '../../../../scripts/bots/smart-hazard-paths';
import { compactNumber } from '../../../../scripts/bots/smart-hazard-report';
import { units } from '../../../../scripts/bots/smart-validation-replay';

vi.setConfig({ testTimeout: 300_000 });

const read = (name: string) => JSON.parse(readFileSync('docs/reports/smart-hazard/' + name, 'utf8'));
const life = (p: number, net: string, state: Life['state'], failures = 0): Life => ({
  p,
  state,
  failures,
  pending: false,
  exhausted: false,
  opened: 0,
  ended: 5,
  held: 0n,
  proceeds: 0n,
  charges: 0,
  expired: 0,
  net: units(net),
  marked: units(net) + units('0.5'),
  dual: false,
  spare: false,
  attempts: [],
});
const row = (startMs: number, hour: number, ...lives: Life[]): Row => ({ startMs, hour, lives });

it('gives a start with one lot the weight of a start with three', () => {
  const rows = [
    row(1, 0, life(1, '0.3', 'closed')),
    row(2, 0, life(1, '-1', 'open', 1)),
    row(2, 1, life(0.5, '0.2', 'closed', 1), life(0.5, '-0.1', 'missed')),
    row(2, 2, life(1, '-1.15', 'open')),
  ];
  const s = startWeighted(rows, GRID.minute);
  // Start 2 averages (-1 + 0.05 - 1.15) / 3 = -0.7.
  expect(s).toMatchObject({ starts: 2, startsPositive: 1, expiredPurchase: 0, meanXor: '-0.2', meanMarkedXor: '0.3' });
  expect(s.outcomes.closed0).toBeCloseTo(0.5, 12);
  expect(s.outcomes.closed1).toBeCloseTo(0.5 / 6, 12);
  expect(s.outcomes.missed).toBeCloseTo(0.5 / 6, 12);
  expect(s.outcomes.open).toBeCloseTo(1 / 3, 12);
  expect(Object.values(s.outcomes).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  // Two charges over three lots of one start, halved by the other start.
  expect(units(s.failureChargesXor)).toBe(NETWORK / 3n);
  expect(s.afterOneFailedSale.starts).toBe(1);
  expect(s.afterOneFailedSale.weight).toBe(1.5);
  expect(s.afterOneFailedSale.profitable).toBeCloseTo(1 / 3, 12);
  expect(s.afterOneFailedSale.meanXor).toBe('-0.6');
  const lots = compactTable(rows, GRID.minute);
  expect(lots.startMeanXor).toBe(s.meanXor);
  expect(lots.meanXor).toBe('-0.45');
});

it('counts a purchase that expires as a lot without a change', () => {
  const rows = [row(1, 0, life(1, '0.4', 'closed')), row(2, 0, life(1, '-0.1', 'missed'))];
  const s = startWeighted(rows, { ...GRID.minute, expires: 0.2 });
  expect(s).toMatchObject({ meanXor: '0.12', startsPositive: 1 });
  expect(s.expiredPurchase).toBeCloseTo(0.2, 12);
  expect(Object.values(s.outcomes).reduce((a, b) => a + b, 0)).toBeCloseTo(0.8, 12);
  expect(s.afterOneFailedSale).toEqual({ starts: 0, weight: 0, profitable: null, meanXor: null });
  expect(() => startWeighted([], GRID.minute)).toThrow();
});

it('regenerates the correction and reproduces the published and the independent figures', () => {
  const fresh = JSON.parse(JSON.stringify(correction(), compactNumber));
  expect(fresh).toEqual(read('correction.json'));
  const published = read('summary.json').offerDelays;
  expect(Object.keys(fresh)).toEqual(Object.keys(READINGS));
  for (const [name, groups] of Object.entries<Record<'signed' | 'all', { perLot: unknown }>>(published))
    for (const group of ['signed', 'all'] as const)
      expect(fresh[name][group].perLot, name).toEqual((groups[group] as unknown as { compact: unknown }).compact);
  expect(READINGS['shipped:minute']).toBe(SHIPPED.minute);
  // The verifier's own run, docs/reports/smart-viability/verification/minute.txt.
  expect(fresh['shipped:minute'].signed.perLot).toMatchObject({
    lots: 77,
    meanXor: '0.02967824971667203',
    startMeanXor: '0.093673366664787755',
    startMeanWithoutOneXor: ['0.053162616465613386', '0.133884736278403333'],
    startsPositive: 7,
  });
  expect(fresh['shipped:minute'].signed.perStart.meanXor).toBe('0.093673366664787755');
});
