// @vitest-environment node
/** Guard replay boundaries, first-hour rotation and expired substitute labels. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';
import { auditScores } from '../../../../scripts/bots/smart-idle-timing-audit';
import {
  runTimingStudy,
  substituteHistory,
  timingManifest,
  waitOneHour,
  type timingTrial,
} from '../../../../scripts/bots/smart-idle-timing-study';

const folder = 'docs/reports/smart-idle-timing/';
const hour = 3600000;

/** Load an individual scheduled pair without invoking market adapters. */
function record(): ReturnType<typeof timingTrial> {
  const one = gunzipSync(readFileSync(folder + 'replay.ndjson.gz'))
    .toString()
    .split('\n', 1)[0];
  return JSON.parse(one);
}

it('pins the original engine, quotes, model, benchmark, and economic criteria', () => {
  const seal = timingManifest();
  expect(seal).toEqual(readFileSync(folder + 'protocol.sha256', 'utf8'));
  const paths = seal
    .trimEnd()
    .split('\n')
    .map((line) => line.slice(66));
  expect(new Set(paths).size).toBe(paths.length);
  expect(paths).toEqual(
    expect.arrayContaining([
      'docs/reports/smart-first-group/replay.ndjson.gz',
      'scripts/bots/smart-idle-timing-model.ts',
      'scripts/bots/smart-idletiming-study.patch',
      'scripts/bots/smart-cohort-metrics.ts',
      'scripts/bots/smart-cohort-panels.ts',
    ])
  );
});

it('waits for the next signal hour regardless of minute offset and expires a missed opportunity', () => {
  const decide = waitOneHour();
  const first = 7 * hour + 600000;
  expect(decide({ startMs: 0, at: first })).toBe(false);
  expect(decide({ startMs: hour, at: first })).toBe(false);
  expect(decide({ startMs: 0, at: 8 * hour })).toBe(true);
  expect(decide({ startMs: hour, at: 9 * hour })).toBe(false);
  expect(decide({ startMs: hour, at: 10 * hour })).toBe(false);
  for (const at of [-1, 311 * hour]) expect(() => decide({ startMs: 0, at })).toThrow();
});

it('emits one replacement vote per opportunity, including unmatched grants, without outcomes', () => {
  const { wait } = record();
  const history = substituteHistory(wait);
  expect(history.length).toBe(new Set(wait.probes.map((p) => p.startMs)).size);
  expect(history.length).toBeGreaterThan(0);
  for (const grant of history) {
    expect(Object.keys(grant).sort()).toEqual(['panel', 'phase', 'replaced', 'startMs']);
    expect(grant.replaced).toBe(wait.probes.some((p) => p.startMs === grant.startMs && p.added));
  }
  for (const g of wait.trial.replay.outcomes) g.traces = [];
  expect(substituteHistory(wait)).toEqual(history);
  wait.probes[0].added = true;
  expect(() => substituteHistory(wait)).toThrow();
});

it('rejects tampering with the prior, price of waiting, decision, and order of the forecasts', () => {
  const trial = record();
  auditScores(trial);
  const score = trial.model.scores[0];
  score.odds.groups++;
  expect(() => auditScores(trial)).toThrow();
  score.odds.groups--;
  const wait = score.half.wait;
  score.half.wait = String(BigInt(wait) + 1n);
  expect(() => auditScores(trial)).toThrow();
  score.half.wait = wait;
  score.enter = !score.enter;
  expect(() => auditScores(trial)).toThrow();
  score.enter = !score.enter;
  trial.model.scores.pop();
  expect(() => auditScores(trial)).toThrow();
});

it('rejects out-of-range worker arguments before opening a market or writing files', () => {
  for (const count of [0, 65, 1.5, NaN]) expect(() => runTimingStudy('unused', 0, count)).toThrow();
  for (const i of [-1, 0.5, 64, NaN]) expect(() => runTimingStudy('unused', i, 64)).toThrow();
});

it('reproduces the old no-action calendar and both new ledgers in a private snapshot', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-idle-timing-replay.ts'],
      { cwd }
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
