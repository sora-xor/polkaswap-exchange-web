// @vitest-environment node
/** Verify source pins and comparator selection separately from the private replay. */
import { AssertionError } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';
import { firstControls, firstManifest, runFirstStudy } from '../../../../scripts/bots/smart-first-group-study';
import { entryCases, type secondEntry } from '../../../../scripts/bots/smart-second-entry-study';

// Only the integration subprocess loads market inputs or runs a ledger.
vi.mock('../../../../scripts/bots/smart-cohort-ledger', () => ({}));
vi.mock('../../../../scripts/bots/smart-cohort-panels', () => ({}));
vi.mock('../../../../scripts/bots/smart-execution', () => ({}));
vi.mock('../../../../scripts/bots/smart-regime-odds-study', () => ({}));
vi.mock('../../../../scripts/bots/smart-requote-study', () => ({}));
vi.mock('../../../../scripts/bots/smart-sizing-validation', () => ({}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({ HOUR: 3_600_000, HOURS: 336 }));

it('pins the model, ledger overlay and original comparator before replaying', () => {
  const manifest = firstManifest();
  expect(manifest).toBe(readFileSync('docs/reports/smart-first-group/protocol.sha256', 'utf8'));
  const paths = manifest
    .trimEnd()
    .split('\n')
    .map((line) => line.slice(66));
  expect(new Set(paths).size).toBe(paths.length);
  expect(paths).toEqual(
    expect.arrayContaining([
      'scripts/bots/smart-first-group-model.ts',
      'scripts/bots/smart-firstgroup-ledger.patch',
      'docs/reports/smart-second-entry/replay.ndjson.gz',
    ])
  );
});

it('takes only the one-entry records in the original primary, delayed and rolling schedule order', () => {
  const controls = firstControls();
  const cases = entryCases();
  expect(controls).toHaveLength(64);
  expect(controls).toHaveLength(cases.length);
  const lines = gunzipSync(readFileSync('docs/reports/smart-second-entry/replay.ndjson.gz'))
    .toString()
    .trimEnd()
    .split('\n');
  let changed = 0;
  for (const [i, trial] of controls.entries()) {
    const previous: ReturnType<typeof secondEntry> = JSON.parse(lines[i]);
    const { schedule, carry } = cases[i].design;
    expect(trial.replay.schedule).toEqual(schedule);
    expect(trial.replay.carry).toBe(carry);
    const saved = JSON.stringify(previous.control);
    expect(JSON.stringify(trial) === saved).toBe(true);
    if (JSON.stringify(previous.active) !== saved) changed++;
  }
  expect(changed).toBeGreaterThan(0);
}, 30000);

it('rejects invalid worker indices and counts before reading controls or writing output', () => {
  for (const count of [0, -1, 1.5, 65, NaN]) expect(() => runFirstStudy('unused', 0, count)).toThrow(AssertionError);
  for (const part of [-1, 0.5, 64, NaN]) expect(() => runFirstStudy('unused', part, 64)).toThrow(AssertionError);
});

it('rebuilds one complete five-wallet calendar and isolates its first orders from unfinished history', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-first-group-replay.ts'],
      { cwd }
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
