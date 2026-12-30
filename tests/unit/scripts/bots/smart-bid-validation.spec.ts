// @vitest-environment node
/** Add a synthetic thirty-first policy to the frozen sign-flip and walk-forward checks. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';
import type { bidValidation } from '../../../../scripts/bots/smart-bid-validation';

const arms = [
  'cadence',
  'opportunity',
  'continuation',
  'speed',
  'opening',
  'opening/loss',
  'trapped',
  'recovery',
  'anchor',
  'timing',
  'nativeNow',
  'nativeBoth',
  'anchorNow',
  'anchorBoth',
  'costNone',
  'costNow',
  'costBoth',
  'ruleNone',
  'ruleNow',
  'patience',
  'resilience',
  'arrival',
  'tempo',
  'latency',
  'margin',
  'confirm',
  'wait',
  'retry',
  'expiry',
  'regime',
];
const scenarios = [
  'direct',
  'delay',
  'half',
  'quarter',
  'fees',
  'thin',
  'delayHalf',
  'failure',
  'delayHeadroom',
  'mixed',
];

/** Regime and Bid tie for five grants, then Bid gains one base unit. Include a refused launch. */
function synthetic(arm: string) {
  const rows = [
    'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending',
  ];
  for (let i = 0; i < 14; i++) {
    const utc = new Date((336 * i + (i === 13 ? 526 : 0)) * 3600000).toISOString();
    const review = i === 1 ? 'rejected' : 'accepted';
    for (const scenario of scenarios) {
      const start = [utc, i === 13 ? 'late' : 'early', 0, scenario].join();
      const cash =
        i === 1 ? '0' : arm === 'bid' && i >= 5 ? '1.000000000000000001' : ['regime', 'bid'].includes(arm) ? '1' : '0';
      rows.push([start, 'control', review, '0,0,0,0,0,0,false,0,false'].join());
      rows.push([start, arm === 'opening/loss' ? 'opening' : arm, review, cash, cash, '0,0,0,0,false,0,false'].join());
    }
  }
  return rows.join('\n') + '\n';
}

const previous = Object.fromEntries(arms.map((arm) => [arm, synthetic(arm)]));
const bid = synthetic('bid');

/** The temporary TypeScript module must use the same loader as the offline CLI. */
function validate(csv: string, supplied = previous): ReturnType<typeof bidValidation> {
  return JSON.parse(
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-bid-validation.ts'], {
      input: JSON.stringify({ csv, supplied }),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 20_000,
    })
  );
}

describe('Smart Bid chronological controls', () => {
  it('keeps the earlier policy on ties until the gain clears the embargo', () => {
    const report = validate(bid);
    assert.deepEqual(report.trials, [...arms, 'bid']);
    assert.equal(report.columns, 31 * 10 * 4);
    const { folds, separationHours, lastFour } = report.chronology;
    assert.equal(separationHours, 862);
    assert.equal(folds.at(-1)?.gapHours, 24);
    assert.deepEqual(
      folds.map((f) => f.selected),
      [...Array(5).fill('regime'), ...Array(6).fill('bid')]
    );
    assert(lastFour.every((r) => r.bid.meanCashXor === '1.000000000000000001'));
    assert.deepEqual(
      report.sensitivity.map((r) => r.length),
      [1, 2, 3, 4, 'panel']
    );
    for (const block of report.sensitivity) {
      assert.equal(block.assignments, 2 ** block.blockSizes.length);
      assert.equal(block.bid.length, 40);
      assert(block.bid.every((c) => c.raw <= c.familyMax && c.familyMax <= 1));
    }
  }, 30000);
  it('requires every comparator and all matching v22 controls', () => {
    const missing = { ...previous };
    delete missing.regime;
    assert.throws(() => validate(bid, missing), /all 30 previous comparators/);
    assert.throws(
      () => validate(bid.replace(',control,accepted,0', ',control,accepted,1')),
      /Different v22 controls for bid/
    );
    const changed = previous.regime.replace(',control,accepted,0', ',control,accepted,1');
    assert.throws(() => validate(bid, { ...previous, regime: changed }), /Different v22 controls for regime/);
    assert.throws(() => validate(bid.replace(',bid,', ',regime,')), /AssertionError/);
  }, 30000);
});
