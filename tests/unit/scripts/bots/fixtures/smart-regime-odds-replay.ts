/** Exercise the actual first-watch and reservation callbacks in a private
 * developer replay. Keep one approval so routine testing stays bounded. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { admissionStudy } from '../../../../../scripts/bots/smart-admission-study';
import { cohortPanels } from '../../../../../scripts/bots/smart-cohort-panels';
import { phaseReplay } from '../../../../../scripts/bots/smart-cohort-phase';
import { oddsStudy, oddsTrial, runOdds, watchLabels } from '../../../../../scripts/bots/smart-regime-odds-study';
import { immediateCases } from '../../../../../scripts/bots/smart-requote-immediate';
import { withRequoteLedger } from '../../../../../scripts/bots/smart-requote-study';
import { HOUR, HOURS } from '../../../../../scripts/bots/smart-validation-replay';

const cases = immediateCases();
const i = cases.findIndex((c) => !c.carry && c.schedule.name === 'primary-5-mixed-100-50-17-shared');
assert(i >= 0);
assert.throws(() => runOdds('unused', 1, 1));
const [base]: ReturnType<typeof admissionStudy>[] = JSON.parse(
  gunzipSync(readFileSync('docs/reports/smart-admission/replay.ndjson.gz')).toString().split('\n')[i]
);
const first = base.checks[0];
const data = cohortPanels();
const declined = data.grants.find((g) => g.check.rejection !== undefined)!.check;
const current = data.grants.find((g) => g.startMs === first.startMs)!;
for (const g of data.grants) if (g !== current) g.check = declined;
const m = current.market;
const later = m.timestamps.findIndex((t) => t > first.at);
assert(later > 0);
withRequoteLedger((run) => {
  const trial = oddsStudy(phaseReplay, run, data, cases[i]);
  assert.deepEqual(trial.shadow.replay, trial.pooled.replay);
  assert.deepEqual(trial.shadow.replay, trial.regime.replay);
  assert.throws(() => watchLabels(trial.regime));
  const c = trial.shadow.checks[0];
  assert.equal(c.at, first.at);
  assert.equal(c.forecast.days, 0);
  assert.equal(c.forecast.model.signed, 0.5);
  const label = trial.labels[0];
  const expiring = { ...label, startMs: c.startMs - HOURS * HOUR + 1 };
  const mature = { ...label, startMs: c.startMs - HOURS * HOUR };
  const replay = (prior: typeof label) => oddsTrial(phaseReplay, run, data, cases[i], 'shadow', [prior]);
  assert.equal(replay(mature).checks[0].forecast.days, 1);
  current.market = {
    ...m,
    xorReserves: m.xorReserves.map((x, k) => (k < later ? x : 2n * x)),
    tokenReserves: m.tokenReserves.map((t, k) => (k < later ? t : 2n * t)),
  };
  const changed = replay(expiring);
  assert.deepEqual(changed.checks[0], c);
  assert.notDeepEqual(changed.replay.outcomes, trial.shadow.replay.outcomes);
});
