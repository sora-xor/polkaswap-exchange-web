// @vitest-environment node
/** Confirm every reconstructed signed quote and neighboring receipt. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { checkSurvival, type confirmOpportunities } from '../../../../scripts/bots/smart-confirm-opportunities';

it('verifies comparable signed ratios and requires a completed observation after the move', () => {
  assert.deepEqual(checkSurvival([100n, 200n, 199n, 398n, 398n, 796n]), { cleared: 1, stale: 1 });
  assert.deepEqual(checkSurvival([100n, 50n, 49n, 98n, 49n]), { cleared: 0, stale: 1 });
  assert.deepEqual(checkSurvival([100n, 110n, 122n]), { cleared: 0, stale: 0 });
  for (const prices of [
    [1n, 2n],
    [1n, 2n, 2n],
    [0n, 1n, 2n],
  ])
    assert.throws(() => checkSurvival(prices));
});

it('reconciles timing and fill outcomes for every recorded first bid at both sale depths', () => {
  const stdout = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-confirm-opportunities.ts'], {
    encoding: 'utf8',
  });
  const root = 'docs/reports/smart-confirm/';
  assert.equal(stdout, readFileSync(root + 'opportunities.json', 'utf8'));
  const report: ReturnType<typeof confirmOpportunities> = JSON.parse(stdout);
  const score = JSON.parse(readFileSync(root + 'scorecard.json', 'utf8')).margin.rows;
  for (const { scenario, starts } of report) {
    for (const daily of [true, false]) {
      const row = score.find((r: { scenario: string; daily: boolean }) => r.scenario === scenario && r.daily === daily);
      const offers = starts.filter((s) => daily || !s.phase);
      const bids = offers.flatMap((s) => s.offers.filter((o) => o.submitted));
      assert.equal(offers.length, row.accepted);
      assert.equal(bids.length, row.accepted - row.candidate.idle);
      assert.equal(bids.filter((b) => !b.wouldFill).length, row.candidate.failedFirst);
      assert.equal(bids.filter((b) => b.wouldFill).length, row.candidate.filledFirst);
    }
  }
}, 120000);
