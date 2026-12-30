/** Run each independent retry policy against its own verified copy of the historical engine. */
import { execFile } from 'node:child_process';
import { rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { promisify } from 'node:util';
import { it, vi } from 'vitest';
import { createCalibrationSnapshot } from '../../../../../scripts/bots/smart-calibrate-snapshot';

const execute = promisify(execFile);
type Study = 'feecover' | 'lastchance' | 'balance' | 'remainder' | 'replacement' | 'resubmit' | 'retarget' | 'revisit';

/** Run independent modes with the study's original per-case deadline and a private snapshot for each child. */
export function testRetryCausality(
  study: Study,
  modes: readonly string[],
  title = 'keeps %s retry decisions unchanged when subsequent books and hidden settlement change'
): void {
  const driver = `tests/unit/scripts/bots/fixtures/smart-${study}-causality.ts`;
  const timeout = study === 'feecover' || study === 'lastchance' ? 360_000 : 240_000;
  // The benchmark reserves the machine for up to five files of three modes each.
  vi.setConfig({ maxConcurrency: Math.max(1, Math.min(modes.length, Math.floor(availableParallelism() / 4))) });
  it.concurrent.for([...modes])(title, { timeout }, async (mode, { signal }) => {
    const cwd = createCalibrationSnapshot();
    try {
      await execute(process.execPath, ['--import', 'tsx', driver, mode], { cwd, signal });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
}
