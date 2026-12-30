// @vitest-environment node
/** Rebuild one complete case with its pinned development dependencies. */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { it } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';

it('reproduces both sealed arms and ignores reserve changes after the first decision', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-requote-replay.ts'], {
      cwd,
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
