// @vitest-environment node
/** Reconcile separate receipt histories against the primary replay. */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { it } from 'vitest';
import type { recheckSwitch } from '../../../../scripts/bots/smart-recheck-switch';

it('matches each constant path to the rolling replay on both calendars', () => {
  const root = 'docs/reports/smart-recheck/';
  const rows: ReturnType<typeof recheckSwitch> = JSON.parse(readFileSync(root + 'switch.json', 'utf8'));
  const study = JSON.parse(readFileSync(root + 'recheck/summary.json', 'utf8')).recheck.scenarios;
  const previous = JSON.parse(readFileSync('docs/reports/smart-wait/summary.json', 'utf8')).wait.scenarios;
  assert.deepEqual(
    rows.map((r) => r.scenario),
    ['direct', 'delay', 'delayHalf', 'fastFirst', 'slowFirst']
  );
  for (const r of rows) {
    for (const calendar of ['primary', 'daily'] as const) {
      const { baseline, candidate } = r[calendar];
      assert.equal(baseline.grants, calendar === 'daily' ? 177 : 14);
      assert.equal(candidate.refused, calendar === 'daily' ? 60 : 4);
      assert.equal(candidate.accepted, baseline.accepted);
      if (['direct', 'delay', 'delayHalf'].includes(r.scenario)) {
        assert.deepEqual(baseline, previous[r.scenario][calendar].candidate);
        assert.deepEqual(candidate, study[r.scenario][calendar].candidate);
      }
    }
  }
});
