/** Exercise the exact temporary research ledger and check source fingerprints. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { cadenceSources } from '../../../../scripts/bots/smart-cadence-ledger';

describe('isolated Smart timing study', () => {
  it('pins the tested sources', () => {
    const folder = 'docs/reports/smart-cadence';
    const saved = JSON.parse(readFileSync(folder + '/summary.json', 'utf8'));
    expect(cadenceSources()).toEqual(saved.files);
  });
  it('preserves earlier decisions and receipts under truncated and perturbed future books and clocks', () => {
    expect(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-cadence-causality.ts'],
        { encoding: 'utf8' }
      )
    ).toBe('');
  }, 20000);
});
