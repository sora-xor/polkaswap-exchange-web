/** Shared development inputs. Call cohortPanels() once before comparing policies. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { smartIntrahour } from './smart-intrahour';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  validationCandidate,
} from './smart-validation-replay';
import { comparisonPanels, smartNineForwardObservation, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

/** Reproduce the pinned cadence calendar and its final quarter-hour execution tape.
 * Review each grant through its opening close only. The latest timing window is
 * already the last disjoint grant and never adds a new start to the calendar.
 */
export function cohortPanels() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const end = Date.UTC(2026, 11, 16, 6);
  const start = recent.timestamps.at(-HOURS)!;
  assert.equal(recent.timestamps.at(-1), end);
  assert.equal(start, end - (HOURS - 1) * HOUR);
  const observed = smartTenForwardObservation();
  const rates = { ...observed.fees, slippagePercent: '0.5' };
  const prior = JSON.parse(readFileSync('docs/reports/smart-execution/summary.json', 'utf8'));
  assert.deepEqual(rates, prior.rates);
  const quarter = (name: 'Timing' | 'Six' | 'Eight'): Parameters<typeof smartIntrahour>[1] =>
    JSON.parse(readFileSync('tests/fixtures/bot-trading/xorDaiSmart' + name + '20261216.json', 'utf8')).quarter;
  const intrahour = smartIntrahour(
    15,
    quarter('Timing'),
    quarter('Six'),
    quarter('Eight'),
    smartNineForwardObservation().quarter,
    observed.quarter
  );
  const pools = new Map([...intrahour.pools].filter(([t]) => t >= start && t <= end));
  for (let t = start; t <= end; t += HOUR / 4) assert(pools.has(t), 'Missing timing observation');
  const hash = createHash('sha256');
  for (const [t, [x, y]] of pools) hash.update([t, x, y].join(',') + '\n');
  assert.equal(hash.digest('hex'), prior.quarterSha256, 'Historical timing observations changed');

  const strategy = validationCandidate('smart-v22');
  const grants = Object.entries({ older, recent }).flatMap(([panel, m]) =>
    calendar(m).map(({ index, phase }) => ({
      panel,
      phase,
      startMs: m.timestamps[index],
      market: boundedMarket(m, index - PRIOR, index + HOURS),
      check: launchReview(boundedMarket(m, index - PRIOR, index + 1), strategy, rates),
    }))
  );
  const primary = grants.filter((g) => g.phase === 0);
  for (const [rows, total, accepted] of [
    [primary, 14, 10],
    [grants, 177, 117],
  ] as const) {
    assert.equal(rows.length, total);
    assert.equal(rows.filter((g) => g.check.rejection === undefined).length, accepted);
  }
  const latest = grants.at(-1)!;
  assert.equal(latest.panel, 'recent');
  assert.equal(latest.phase, 0);
  assert.equal(latest.startMs, start);
  assert.equal(latest.market.timestamps.at(-1), end);
  return { rates, strategy, pools, grants, latest };
}
