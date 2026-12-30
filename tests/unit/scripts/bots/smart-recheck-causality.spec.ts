// @vitest-environment node
/** Every entry mode receives an independent isolated engine. */
import { execFileSync } from 'node:child_process';
import { it } from 'vitest';
import { MODES } from '../../../../scripts/bots/smart-recheck-validation';
it.each(MODES)(
  'keeps %s decisions independent of later books, future receipts and subsequent sale depth',
  (mode) => {
    execFileSync(process.execPath, [
      '--import',
      'tsx',
      'tests/unit/scripts/bots/fixtures/smart-recheck-causality.ts',
      mode,
    ]);
  },
  120000
);
