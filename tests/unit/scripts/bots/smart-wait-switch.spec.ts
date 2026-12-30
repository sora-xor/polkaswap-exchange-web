// @vitest-environment node
/** Reconcile separate receipt histories against the primary replay. */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { it } from 'vitest';
import type { waitSwitch } from '../../../../scripts/bots/smart-wait-switch';

it('matches each constant path to the rolling replay on both calendars', () => {
  const root = 'docs/reports/smart-wait/';
  const rows: ReturnType<typeof waitSwitch> = JSON.parse(readFileSync(root + 'switch.json', 'utf8'));
  const study = JSON.parse(readFileSync(root + 'summary.json', 'utf8')).wait.scenarios;
  const previous = JSON.parse(readFileSync('docs/reports/smart-margin/summary.json', 'utf8')).margin.scenarios;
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

it('rejects hidden receipt, slippage and future book information for each opening', () => {
  execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-wait-causality.ts']);
}, 120000);
