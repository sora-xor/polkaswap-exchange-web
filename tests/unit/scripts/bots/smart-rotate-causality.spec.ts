// @vitest-environment node
/** Test all four clocks against a future reserve change in a private snapshot. */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { it } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';

it('retains every pre-inclusion signature when the next observed price changes', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-rotate-causality.ts'], {
      cwd,
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
