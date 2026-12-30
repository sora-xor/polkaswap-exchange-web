// @vitest-environment node
/** Verify pre-sign refusals, an outsider, and release after a price-induced failure. */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { it } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';

it('does not use a pending order’s eventual price when reserving either quote schedule', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-queue-causality.ts'], {
      cwd,
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
