/** Run the isolated replay fixtures from the same checked sources used by the study. */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createUnwindSnapshot } from '../../../../../scripts/bots/smart-unwind-snapshot';

/** Discard the private view even when an invariant fails. */
export function runUnwindFixture(
  name: 'causality' | 'settlement' | 'family' | 'validation' | 'hashes',
  ...args: string[]
) {
  const cwd = createUnwindSnapshot();
  try {
    return execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-unwind-' + name + '.ts', ...args],
      { cwd, encoding: 'utf8' }
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
