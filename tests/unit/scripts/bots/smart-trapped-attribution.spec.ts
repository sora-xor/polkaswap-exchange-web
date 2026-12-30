/** Verify the post-score cost diagnosis and the independent recovery requirement. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import type { attributeStudy } from '../../../../scripts/bots/smart-trapped-attribution';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const folder = 'docs/reports/smart-trapped/';
const archive = readFileSync(folder + 'attribution.json', 'utf8');
const rows: ReturnType<typeof attributeStudy> = JSON.parse(archive);

it('replays each receipt and each hourly mark and reproduces the archived diagnosis', () => {
  assert.equal(
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-trapped-attribution.ts'], {
      encoding: 'utf8',
    }),
    archive
  );
}, 60000);

for (const scenario of ['delay', 'delayHalf']) {
  it('separates depth, price and settlement time after a paid sale failure in ' + scenario, () => {
    const joint = scenario === 'delayHalf';
    const totals = (arm: 'opening' | 'trapped' | 'control') => {
      const cases = rows.filter((r) => r.arm === arm && r.scenario === scenario);
      assert.equal(cases.length, 5);
      assert.equal(new Set(cases.map((row) => row.startUtc)).size, cases.length);
      const sum = (
        key:
          | 'hours'
          | 'failures'
          | 'zeroCredit'
          | 'noFullCapacity'
          | 'underwater'
          | 'stale'
          | 'settled'
          | 'submitted'
          | 'unavailableClock'
      ) => cases.reduce((n, r) => n + r[key], 0);
      assert.deepEqual(
        [
          sum('failures'),
          sum('noFullCapacity'),
          sum('underwater'),
          sum('unavailableClock'),
          sum('stale'),
          sum('settled'),
          sum('submitted'),
        ],
        [8, joint ? 5 : 0, joint ? 671 : 676, 0, 3, 1, 1]
      );
      const shortfall = cases.reduce((n, r) => n + units(r.shortfallXorHours), 0n);
      const recovery = [sum('hours'), sum('zeroCredit'), cases.filter((r) => r.unresolved).length];
      return { shortfall, recovery };
    };
    const prior = totals('opening');
    assert.deepEqual(prior, totals('control'));
    const current = totals('trapped');
    assert.deepEqual(current.recovery, [680, joint ? 5 : 0, 3]);
    assert.deepEqual(current.recovery, prior.recovery);
    assert(current.shortfall < prior.shortfall);
    const passes =
      current.recovery.every((n, i) => n <= prior.recovery[i]) &&
      current.recovery.some((n, i) => n < prior.recovery[i]);
    assert.equal(passes, false);
  });
}

it('shows why the post-purchase cash floor cannot also guarantee protection through two paid failures', () => {
  const { rates } = JSON.parse(readFileSync(folder + 'summary.json', 'utf8'));
  const buy = units(rates.networkFeeXor);
  const sell = units(rates.sellNetworkFeeXor);
  const minimum = 5n * (buy + sell);
  const room = units('10') - units('8.72') - buy;
  // Even before enforcing the discrete order grid, this interval is empty at the archived fee level.
  assert.equal(minimum, units('1.000206125897073260'));
  assert(room - sell >= minimum);
  assert.equal(room - 2n * sell, units('0.979938162230878022'));
  assert(room - 2n * sell < minimum);
});
