// @vitest-environment node
/** The TypeScript runner verifies all overlays in a private directory. */
import { execFileSync } from 'node:child_process';
import { it } from 'vitest';
it('keeps duplicate policies in the 34-policy family and rejects any changed v22 control', () => {
  execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-recheck-validation.ts']);
}, 60000);
