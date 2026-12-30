/** Check the private loader and causal decision boundary on one original
 * development grant. No synthetic future reserves enter the first watch. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { admissionStudy, runAdmission, withAdmissionLedger } from '../../../../../scripts/bots/smart-admission-study';
import { backlogCases } from '../../../../../scripts/bots/smart-backlog-study';
import { cohortPanels } from '../../../../../scripts/bots/smart-cohort-panels';
import { phaseReplay } from '../../../../../scripts/bots/smart-cohort-phase';
import type { requoteStudy } from '../../../../../scripts/bots/smart-requote-study';

assert.throws(() => runAdmission('unused', 1, 1));
const cases = backlogCases();
const i = cases.findIndex(
  (s) =>
    s.mode === 'spaced' &&
    s.modeScreen === 'shadow' &&
    s.policy === 'guard' &&
    !s.carry &&
    s.schedule.name === 'primary-5-mixed-100-50-17-shared'
);
assert(i >= 0);
const base: ReturnType<typeof requoteStudy> = JSON.parse(
  gunzipSync(readFileSync('docs/reports/smart-requote/replay.ndjson.gz')).toString().split('\n')[i]
);
const first = base.checks[0];
const data = cohortPanels();
data.grants = data.grants.filter((g) => g.startMs <= first.startMs);
const current = data.grants.find((g) => g.startMs === first.startMs)!;
const m = current.market;
const later = m.timestamps.findIndex((t) => t > first.at);
assert(later > 0);
withAdmissionLedger((run) => {
  const baseline = admissionStudy(phaseReplay, run, data, cases[i]);
  const { forecast: old, ...quote } = first;
  assert(!old.advance);
  const { forecast, ...actual } = baseline.checks[0];
  assert.deepEqual(actual, quote);
  assert(forecast.paths > 0);
  assert.deepEqual(
    baseline.replay.outcomes.at(-1),
    base.replay.outcomes.find((g) => g.startMs === current.startMs)
  );
  current.market = {
    ...m,
    xorReserves: m.xorReserves.map((x, k) => (k < later ? x : 2n * x)),
    tokenReserves: m.tokenReserves.map((t, k) => (k < later ? t : 2n * t)),
  };
  // A fresh predictor prevents the cache from concealing lookahead.
  const changed = admissionStudy(phaseReplay, run, data, cases[i]);
  assert.deepEqual(changed.checks[0], baseline.checks[0]);
  assert.notDeepEqual(changed.replay.outcomes.at(-1)!.traces, baseline.replay.outcomes.at(-1)!.traces);
});
