// @vitest-environment node
/** Verify that later sale evidence stays confined to the post-score report. */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { bestExit } from '../../../../scripts/bots/smart-recheck-exits';

it('uses the furthest feasible stage across unsigned alternatives without mixing their receipts', () => {
  expect(bestExit([])).toBe('absent');
  expect(bestExit(['stale', 'stale'])).toBe('stale');
  expect(bestExit(['stale', 'belowCost'])).toBe('belowCost');
  expect(bestExit(['reversed', 'belowCost', 'stale'])).toBe('reversed');
  expect(bestExit(['reversed', 'possible', 'belowCost', 'stale'])).toBe('possible');
});

it('reproduces every delayed account and matches the new stranded orders at each sale depth', () => {
  const root = 'docs/reports/smart-recheck';
  const rows = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        "process.stdout.write(JSON.stringify(require('./scripts/bots/smart-recheck-exits.ts').recheckExits(process.argv[1])))",
        root,
      ],
      { encoding: 'utf8' }
    )
  );
  expect(rows).toEqual(JSON.parse(readFileSync(root + '/exits.json', 'utf8')));
  expect(rows).toHaveLength(2);
  for (const scenario of rows) {
    expect(scenario.rows).toHaveLength(117);
    const added = scenario.rows.filter((r: { waitIdle: boolean; choice: string }) => r.waitIdle && r.choice !== 'idle');
    expect(added).toHaveLength(6);
    const stranded = added.filter((r: { open: boolean }) => r.open);
    expect(stranded).toHaveLength(5);
    for (const row of stranded)
      expect(row).toMatchObject({
        choice: 'confirmed',
        feasible: 'reversed',
        profit: false,
        failedSaleQuotes: ['2026-07-03T10:00:00.000Z'],
      });
  }
});
