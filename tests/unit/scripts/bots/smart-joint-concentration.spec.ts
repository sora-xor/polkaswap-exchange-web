// @vitest-environment node
/** An apparent group of winners can depend on a single liquidation hour. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { jointConcentration } from '../../../../scripts/bots/smart-joint-concentration';

const a = {
  scenario: 'delay',
  start: 1,
  phase: 0,
  panel: 'older',
  at: 2,
  input: '100',
  minimum: '99',
  fee: '1',
  signal: false,
  barrier: 'concentration',
  outcome: 'won',
  closeAt: 100,
} as const;
const b = { ...a, scenario: 'delayHalf' } as const;
it('collapses shared exits even across different approval phases and bid hours', () => {
  const [primary, daily] = jointConcentration([
    a,
    b,
    { ...a, start: 2, at: 4, phase: 1 },
    { ...b, start: 2, at: 4, phase: 1 },
  ]);
  assert.equal(primary.all.both, 1);
  assert.equal(daily.all.wonStarts, 2);
  assert.equal(daily.all.wonBidHours, 2);
  assert.equal(daily.byBarrier.concentration.fullReceipts.length, 1);
  assert.equal(daily.byBarrier.concentration.halfReceipts[0].remainingWins, 0);
  assert.equal(jointConcentration([a, { ...b, outcome: 'lost' }])[0].all.both, 0);
  assert.throws(() => jointConcentration([a, { ...b, fee: '2' }]));
  assert.throws(() => jointConcentration([a, b, a, b]));
});
it('reconstructs cross-depth wins solely from the single-bid forks', () => {
  const root = 'docs/reports/smart-joint/';
  const rows = JSON.parse(readFileSync(root + 'forks.json', 'utf8')).rows;
  const summary = jointConcentration(rows);
  assert.equal(summary[1].all.quotes * 2, rows.length);
  assert.equal(JSON.stringify(summary, null, 2) + '\n', readFileSync(root + 'concentration.json', 'utf8'));
});
