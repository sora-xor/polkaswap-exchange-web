/** Exercise the exact temporary research ledger and reject a reused output path. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { capacitySources } from '../../../../scripts/bots/smart-capacity-ledger';
import { capacityStudy } from '../../../../scripts/bots/smart-capacity-study';

describe('isolated Smart liquidity study', () => {
  it('pins the tested sources and cannot overwrite the archived results', () => {
    const folder = 'docs/reports/smart-capacity';
    const saved = JSON.parse(readFileSync(folder + '/summary.json', 'utf8'));
    expect(capacitySources()).toEqual(saved.files);
    expect(() => capacityStudy(folder)).toThrow(/EEXIST/);
  });
  it('preserves earlier decisions and receipts under truncated and perturbed future books and clocks', () => {
    expect(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-capacity-causality.ts'],
        { encoding: 'utf8' }
      )
    ).toBe('');
  }, 20000);
});
