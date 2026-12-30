// @vitest-environment node
/** Distinguish the signed bid target from retrospective opportunities. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { gradeJoint, auditJoint } from '../../../../scripts/bots/smart-joint-forecast';
import { units } from '../../../../scripts/bots/smart-validation-replay';

it('gives repeated quote hours one vote and scores the conditional forecast only on actual fills with support', () => {
  const miss = {
    at: 1,
    start: 1,
    phase: 0,
    filled: false,
    won: false,
    jointFill: 5000,
    separateFill: 5000,
    joint: 5000,
    product: 2500,
    paired: 5000,
    separate: 2500,
    actualXor: '-0.1',
    expectedXor: '0.1',
    signal: false,
    possible: false,
    idle: true,
    signed: false,
    paths: 5,
    conditional: 10000,
    windowConditional: 5000,
    barrier: 'access' as const,
  };
  const win = {
    ...miss,
    at: 2,
    filled: true,
    won: true,
    possible: true,
    actualXor: '0.3',
    joint: 10000,
    jointFill: 10000,
  };
  const r = gradeJoint([miss, { ...miss, start: 2 }, win]);
  assert.equal(r.hours, 2);
  assert.equal(r.starts, 2);
  assert.equal(r.saleRate, 1);
  assert.equal(r.perHour?.success.joint.brier, 0.125);
  assert.equal(r.perQuote?.success.joint.brier, 1 / 6);
  assert.equal(r.perHour?.saleGivenFill.joint?.brier, 0);
  assert.equal(r.perHour?.saleGivenFill.window?.brier, 0.25);
  assert.equal(r.perHour?.actualXor, '0.1');
  const unsupported = gradeJoint([{ ...win, conditional: null }]);
  assert.equal(unsupported.missingConditional, 1);
  assert.equal(unsupported.perHour?.saleGivenFill.joint, null);
  assert.equal(gradeJoint([]).perQuote, null);
});
it('reconstructs all delayed forecasts and paid first bids and keeps unsubmitted opportunities separate', () => {
  const root = 'docs/reports/smart-joint';
  const audit = auditJoint(root);
  assert.equal(audit.checked.length, 3);
  for (const check of audit.checked) assert(check.tested > 0);
  for (const r of audit.original) {
    assert.equal(r.daily.idle.quotes, 1283);
    assert.equal(r.daily.signed.quotes, 41);
    assert.equal(r.disjoint.signed.quotes, 4);
    assert.equal(r.daily.unsigned.quotes + r.daily.signed.quotes, r.rows.length);
    for (const row of r.rows) {
      assert.equal(row.signed, row.possible === null);
      assert.equal(row.won, units(row.actualXor) > 0n);
      assert(!row.won || row.filled);
      if (!row.signed) assert.equal(row.signal, row.barrier === 'qualified');
      assert(row.joint <= row.jointFill && row.paired <= row.jointFill && row.separate <= row.separateFill);
    }
  }
  assert.equal(JSON.stringify(audit, null, 2) + '\n', readFileSync(root + '/forecast.json', 'utf8'));
}, 240000);
