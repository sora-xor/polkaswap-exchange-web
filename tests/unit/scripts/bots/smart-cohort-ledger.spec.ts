// @vitest-environment node
/** Restore the private replay tree and check causal signatures under contention. */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { it } from 'vitest';
import { createCalibrationSnapshot } from '../../../../scripts/bots/smart-calibrate-snapshot';

it('keeps all five opening signatures unchanged when the next quarter-hour book changes', () => {
  const cwd = createCalibrationSnapshot();
  try {
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-cohort-causality.ts'], {
      cwd,
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
