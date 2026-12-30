// @vitest-environment node
/** Future market books, an undisclosed bid result or a hidden stress must not change this decision. */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { it } from 'vitest';
import { createSizingSnapshot } from '../../../../scripts/bots/smart-sizing-snapshot';
import { MODES } from '../../../../scripts/bots/smart-qualified-validation';

it.each(MODES)(
  'reproduces the %s decision prefix without future books or unobserved fees and delays',
  (mode) => {
    const cwd = createSizingSnapshot();
    try {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-qualified-causality.ts', mode],
        { cwd }
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
  240000
);
