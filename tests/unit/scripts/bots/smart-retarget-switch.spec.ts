// @vitest-environment node
/** Reconcile separate receipt histories against the primary replay. */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { MODES } from '../../../../scripts/bots/smart-retarget-validation';
import type { retargetSwitch } from '../../../../scripts/bots/smart-retarget-switch';

it('matches each constant path to the rolling replay on both calendars', () => {
  const root = 'docs/reports/smart-retarget/';
  const rows: ReturnType<typeof retargetSwitch> = JSON.parse(readFileSync(root + 'switch.json', 'utf8'));
  const study = JSON.parse(readFileSync(root + 'retarget/summary.json', 'utf8')).retarget.scenarios;
  const previous = JSON.parse(readFileSync('docs/reports/smart-unwind/screen/summary.json', 'utf8')).screen.scenarios;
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

type SwitchPoint = {
  firstFast: number;
  fastExits: number;
  missed: number;
  afterSwitch: number;
  deferredAfterSwitch: number;
  baseline: ReturnType<typeof retargetSwitch>[number]['primary']['baseline'];
  candidate: ReturnType<typeof retargetSwitch>[number]['primary']['candidate'];
};
it.each(MODES)('reconciles every possible hourly acceleration for %s and counts only real missed exits', (mode) => {
  const transitions = (folder: string): SwitchPoint[] =>
    JSON.parse(readFileSync('docs/reports/smart-' + folder + '/transitions.json', 'utf8'));
  const previous = transitions('unwind/screen');
  const actual = transitions('retarget/' + mode);
  assert.equal(actual.length, 337);
  for (const [i, r] of actual.entries()) {
    assert.equal(r.firstFast, i);
    assert.deepEqual(r.baseline, previous[i].baseline);
    assert.equal(r.candidate.grants, 14);
    assert.equal(r.candidate.accepted, 10);
    assert(0 <= r.missed && r.missed <= r.fastExits && r.fastExits <= r.afterSwitch);
    assert(r.missed <= r.deferredAfterSwitch && r.deferredAfterSwitch <= r.afterSwitch);
    if (i === 336) assert.equal(r.afterSwitch, 0);
    // A wait requires both a failed sale and a later quote. No such retry
    // can occur when the account had immediate inclusion from its start.
    if (!i) assert.equal(r.deferredAfterSwitch, 0);
  }
});
