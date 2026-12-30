// @vitest-environment node
/** Require the independent receipt reconstruction to match both scored accounts. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createSizingSnapshot } from '../../../../scripts/bots/smart-sizing-snapshot';

it('reproduces each changed delayed outcome with the smaller realized haircut', () => {
  const cwd = createSizingSnapshot();
  try {
    const json = execFileSync(
      process.execPath,
      ['--import', 'tsx', 'tests/unit/scripts/bots/fixtures/smart-qualified-headroom.ts'],
      { cwd, encoding: 'utf8' }
    );
    expect(json).toEqual(readFileSync('docs/reports/smart-qualified/headroom.json', 'utf8'));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 120000);
