// @vitest-environment node
/** Exercise the private patched ledger with the CLI resolver, as in the historical study. */
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('isolates decisions from pending receipts, future books and hidden settlement conditions', () => {
  expect(
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-patience-causality.ts'],
      { encoding: 'utf8' }
    )
  ).toBe('');
}, 180000);

it('exercises a replacement with sufficient liquidity, stale and forced failures, and a pending receipt', () => {
  expect(
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-patience-retry.ts'], {
      encoding: 'utf8',
    })
  ).toBe('');
}, 30000);
