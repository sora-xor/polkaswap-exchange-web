// @vitest-environment node
/** The TypeScript runner verifies all overlays in a private directory. */
import { it } from 'vitest';
import { execFileSync } from 'node:child_process';
it('keeps duplicate policies in the 40-policy family and rejects any changed v22 control', () => {
  execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-sizing-validation.ts']);
}, 60000);
