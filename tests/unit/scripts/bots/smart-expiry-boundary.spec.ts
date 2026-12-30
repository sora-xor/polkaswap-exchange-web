// @vitest-environment node
/** The oldest quote may settle on the second historical reading without a predecessor. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { boundaryReport, completePairs } from '../../../../scripts/bots/smart-expiry-boundary';
import { adverseMass } from '../../../../scripts/bots/smart-expiry-model';

it('includes the first legal adverse response without inserting an extra hour into the holding path', () => {
  const book = [100n, 92n, 93n, 94n, 95n, 95n, 95n, 95n].map((out) => ({ out, legal: true }));
  const hour = 3600000;
  const q = { cost: 80n, held: 5n, fee: 10n, available: 30n, sellRate: 0n, remainingMs: 7 * hour };
  expect(adverseMass(book, 91n, undefined, hour)).toMatchObject({ samples: 6, stale: 0 });
  expect(completePairs(q, book, 91n, hour)).toMatchObject({ samples: 7, stale: 1, feeCoversMargin: true });
  book[0].legal = false;
  expect(completePairs(q, book, 91n, hour)).toMatchObject({ samples: 6, stale: 0, feeCoversMargin: false });
});

it('rechecks the two recorded delayed scenarios without changing the candidate', () => {
  const report = boundaryReport();
  expect(report).toHaveLength(2);
  expect(report).toEqual(JSON.parse(readFileSync('docs/reports/smart-expiry/boundary.json', 'utf8')));
});
