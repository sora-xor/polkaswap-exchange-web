// @vitest-environment node
/** Independent purchase and sale delays, with a fixed signed bid per comparison. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { legSummary, type horizonLegs } from '../../../../scripts/bots/smart-horizon-legs';
import { createSizingSnapshot } from '../../../../scripts/bots/smart-sizing-snapshot';
import { HOUR } from '../../../../scripts/bots/smart-validation-replay';

it('caps exposure at expiry and leaves an unsuccessful first bid at its fee', () => {
  const stale = {
    bidReceipt: 2 * HOUR,
    outcome: 'stale' as const,
    closeAt: null,
    actualXor: '-0.1',
    failedSales: 0,
    failedAt: [],
    staleThenWon: true,
  };
  const filled = { ...stale, outcome: 'won' as const, actualXor: '0.2', closeAt: 4 * HOUR, staleThenWon: false };
  const open = {
    ...stale,
    outcome: 'open' as const,
    actualXor: '-1',
    failedSales: 1,
    failedAt: [5 * HOUR],
    staleThenWon: false,
  };
  const row = { at: HOUR, start: 0, branches: { both: stale, buy: stale, sale: open, neither: filled } };
  const sample = legSummary([
    row,
    { ...row, start: -HOUR },
    { ...row, at: 3 * HOUR, branches: { ...row.branches, both: open } },
  ]);
  expect(sample).toMatchObject({
    bids: 3,
    quoteHours: 2,
    both: { stale: 2, open: 1, exposureHours: 334, cashXor: '-1.2', perHourXor: '-0.55' },
    buy: { stale: 3, exposureHours: 0 },
    sale: { open: 3, failedSales: 3 },
    neither: { won: 3, exposureHours: 6 },
  });
  expect(legSummary([]).both.perHourXor).toBeNull();
});
it('replays all four clocks against matching orders and reproduces the archived diagnostic', () => {
  const root = 'docs/reports/smart-horizon';
  const cwd = createSizingSnapshot();
  try {
    const result = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-horizon-legs.ts', root], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    assert.equal(result, readFileSync(root + '/legs.json', 'utf8'));
    const data: ReturnType<typeof horizonLegs> = JSON.parse(result);
    assert.equal(data.length, 4);
    for (const s of data) {
      assert.equal(s.daily.all.bids, s.daily.added.bids + s.daily.retained.bids);
      assert.equal(s.daily.all.both.stale, s.daily.all.buy.stale);
      assert.equal(s.daily.all.sale.stale + s.daily.all.neither.stale, 0);
      assert.equal(s.disjoint.all.bids, s.rows.filter((r) => !r.phase).length);
      if (s.arm === 'screen') assert.equal(s.daily.added.bids, 0);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
