/** Replay matching five-wallet schedules in the pinned calibration tree.
 * Perturb only later books to detect a forecast that uses future observations. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { backlogCases } from '../../../../../scripts/bots/smart-backlog-study';
import { cohortPanels } from '../../../../../scripts/bots/smart-cohort-panels';
import { phaseReplay } from '../../../../../scripts/bots/smart-cohort-phase';
import { immediateCases, runImmediate, type immediateStudy } from '../../../../../scripts/bots/smart-requote-immediate';
import { requoteStudy, runRequote, withRequoteLedger } from '../../../../../scripts/bots/smart-requote-study';

const cases = backlogCases(),
  alternatives = immediateCases();
const name = 'primary-5-mixed-100-50-17-shared';
const i = cases.findIndex(
  (s) =>
    s.schedule.name === name && s.modeScreen === 'active' && s.policy === 'guard' && !s.carry && s.mode === 'spaced'
);
const j = alternatives.findIndex((s) => s.schedule.name === name && !s.carry);
assert(i >= 0 && j >= 0);
const dir = mkdtempSync(join(tmpdir(), 'requote-verify-'));
/** Compare the complete replay, including the exact ordered receipt stream. */
function replay(kind: string, index: number) {
  const raw = readFileSync(join(dir, kind, index + '.json'), 'utf8').trimEnd();
  const archive = gunzipSync(readFileSync('docs/reports/smart-requote/' + kind + '.ndjson.gz'))
    .toString()
    .split('\n');
  assert(raw === archive[index], 'Different ' + kind + ' replay');
  return JSON.parse(raw);
}
try {
  assert.throws(() => runRequote(dir, 1, 1));
  assert.throws(() => runImmediate(dir, 0, alternatives.length + 1));
  runRequote(join(dir, 'replay'), i, cases.length);
  runImmediate(join(dir, 'immediate'), j, alternatives.length);
  const baseline: ReturnType<typeof requoteStudy> = replay('replay', i);
  const forced: ReturnType<typeof immediateStudy> = replay('immediate', j);
  const first = baseline.checks[0];
  const { forecast, ...quote } = first;
  assert(!forecast.advance && !quote.advanced);
  assert.deepEqual(forced.checks[0], { ...quote, advanced: true });
  const data = cohortPanels();
  data.grants = data.grants.filter((g) => g.startMs <= first.startMs);
  const g = data.grants.find((grant) => grant.startMs === first.startMs)!;
  const m = g.market;
  const later = m.timestamps.findIndex((t) => t > first.at);
  assert(later > 0);
  // Change future depth while preserving the exact recorded price ratio.
  g.market = {
    ...m,
    xorReserves: m.xorReserves.map((x, k) => (k < later ? x : x * 2n)),
    tokenReserves: m.tokenReserves.map((t, k) => (k < later ? t : t * 2n)),
  };
  const altered = withRequoteLedger((run) => requoteStudy(phaseReplay, run, data, cases[i]));
  assert.deepEqual(altered.checks[0], first);
  assert.notDeepEqual(
    altered.replay.outcomes.at(-1)!.traces,
    baseline.replay.outcomes.find((a) => a.startMs === first.startMs)!.traces
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
