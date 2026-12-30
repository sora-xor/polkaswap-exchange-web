// @vitest-environment node
/** Use the CLI loader so all policy overlays are applied to a separate engine. */
import { execFileSync } from 'node:child_process';
import { it } from 'vitest';

it('keeps the entry plan and signature independent of future books and unsettled orders', () => {
  execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-bid-causality.ts']);
}, 120000);
