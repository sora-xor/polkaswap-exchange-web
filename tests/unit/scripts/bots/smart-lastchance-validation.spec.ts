// @vitest-environment node
/** Run the isolated TypeScript patch chain with synthetic grants and no archive dependencies. */
import { execFileSync } from 'node:child_process';
import { it } from 'vitest';

it('preserves 106 profiles, shares sign assignments and rejects changed v22 controls', () => {
  execFileSync(process.execPath, [
    '--import',
    'tsx',
    'tests/unit/scripts/bots/fixtures/smart-lastchance-validation.ts',
  ]);
}, 120000);
