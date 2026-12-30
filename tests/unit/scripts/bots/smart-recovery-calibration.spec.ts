/** The forecast concerns only the projected position. Later purchases cannot repair its score. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import {
  firstOutcome,
  recoveryCalibration,
  passesOwnCostCheck,
} from '../../../../scripts/bots/smart-recovery-calibration';

const trace: Parameters<typeof firstOutcome>[0] = {
  arm: 'recovery',
  scenario: 'direct',
  startMs: 0,
  events: [
    {
      side: 'buy',
      at: 1,
      input: '1000000000000000000',
      recovery: {
        origins: 10,
        lagMass: '1',
        totalMass: '2',
        veto: false,
        alternatives: [
          {
            input: '1000000000000000000',
            branches: [
              { net: '0', bestOmission: '0', recovered: 5, open: 2, failedBuys: 2, failedSells: 0, hours: 34 },
            ],
          },
        ],
      },
    },
  ],
  failed: [{ side: 'sell', fee: '0.1', timestamp: 2, decisionAt: 2, quotedAt: 2, reason: 'slippage' }],
  fills: [
    {
      timestamp: 1,
      quotedAt: 1,
      side: 'buy',
      input: '1',
      output: '2',
      fee: '0.1',
      impactPercent: '1',
      pnlPercent: '0',
      price: '1',
    },
    {
      timestamp: 3,
      quotedAt: 3,
      side: 'sell',
      input: '1',
      output: '0.7',
      fee: '0.1',
      partial: true,
      impactPercent: '1',
      pnlPercent: '0',
      price: '1',
    },
    {
      timestamp: 4,
      quotedAt: 4,
      side: 'sell',
      input: '1',
      output: '0.7',
      fee: '0.1',
      impactPercent: '1',
      pnlPercent: '0',
      price: '1',
    },
  ],
};
it('distinguishes partial recovery, break-even and one positive unit after charging every attempt', () => {
  assert.equal(firstOutcome(trace, 0)?.profitable, 0);
  assert.equal(firstOutcome({ ...trace, fills: trace.fills.slice(0, 2) }, 0)?.profitable, 0);
  const fills = [
    ...trace.fills.slice(0, 2),
    { ...trace.fills[2], output: '0.700000000000000001' },
    { ...trace.fills[0], timestamp: 5 },
  ];
  assert.equal(firstOutcome({ ...trace, fills }, 0)?.profitable, 1);
  assert.equal(
    firstOutcome({ ...trace, fills: [], failed: [{ ...trace.failed[0], quotedAt: 1, side: 'buy' }] }, 0)?.failed,
    1
  );
  assert.equal(firstOutcome({ ...trace, fills: [], failed: [], events: [] }, 0), undefined);
});
it('reconstructs every opening calibration score from the frozen forecast and receipts', () => {
  const dir = 'docs/reports/smart-recovery/';
  const rows = recoveryCalibration(JSON.parse(readFileSync(dir + 'fills.json', 'utf8')));
  assert.deepEqual(rows, JSON.parse(readFileSync(dir + 'calibration.json', 'utf8')));
  for (const row of rows) {
    assert.equal(row.skipped + row.submitted, 10);
    for (const stats of [row.failed, row.profitable]) {
      if (!stats) {
        assert.equal(row.submitted, 0);
        continue;
      }
      assert(stats.brier >= 0 && stats.brier <= 1 && stats.observed <= row.submitted);
    }
  }
});

it('never borrows a different principal’s profitable branch for the selected lot', () => {
  const forecast = trace.events![0].recovery!;
  const prior = forecast.alternatives[0];
  const poor = { ...prior, branches: Array(4).fill(prior.branches[0]) };
  const good = {
    ...poor,
    input: '2000000000000000000',
    branches: [...poor.branches.slice(0, 3), { ...poor.branches[0], bestOmission: '1' }],
  };
  const f = { ...forecast, alternatives: [good, poor] };
  assert.equal(passesOwnCostCheck(poor.input, f), false);
  assert.equal(passesOwnCostCheck(good.input, f), true);
  assert.equal(passesOwnCostCheck(good.input, { ...f, veto: true }), false);
  assert.equal(passesOwnCostCheck('3', f), false);
});
