// @vitest-environment node
/** Check a reduced calendar with its pinned development dependencies. */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { it } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';

it('isolates unfinished grants and later market prices from the opening regime decision', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-regime-odds-replay.ts'],
      {
        cwd,
      }
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
