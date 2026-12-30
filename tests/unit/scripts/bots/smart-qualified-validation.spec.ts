// @vitest-environment node
/** Run the TypeScript validation overlays only from isolated source copies. */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { it } from 'vitest';
import { createSizingSnapshot } from '../../../../scripts/bots/smart-sizing-snapshot';

it.each([
  ['validation', 'preserves all 43 profiles and rejects changed v22 controls'],
  ['family', 'reproduces 1,720 comparisons, scorecards and paired bootstraps from the frozen ledgers'],
])(
  '%s %s',
  (name) => {
    const cwd = createSizingSnapshot();
    try {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-qualified-' + name + '.ts'],
        { cwd }
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
  120000
);
