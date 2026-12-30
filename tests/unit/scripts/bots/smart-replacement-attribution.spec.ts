// @vitest-environment node
/** Reconcile the scored treatments against receipts and ensure the internal comparison slots stay private. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { attributeReplacement, replacementAttribution } from '../../../../scripts/bots/smart-replacement-attribution';
import { MODES } from '../../../../scripts/bots/smart-replacement-validation';
import { HOUR, HOURS, units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-replacement';
const read = (file: string) => JSON.parse(readFileSync(root + '/' + file, 'utf8'));

it('reconciles all signed fees, unsigned waits, inventories, activity and candidate identities', () => {
  const rows = replacementAttribution(root);
  assert.deepEqual(rows, read('attribution.json'));
  assert.equal(rows.length, 6);
  for (const r of rows) {
    const names = ['next', 'screen', ...MODES];
    assert.deepEqual(Object.keys(r.summary), [...names, 'recheck']);
    assert.deepEqual(
      r.comparisons.map((p) => [p.baseline, p.candidate]),
      names.flatMap((b, i) => names.slice(0, i).map((a) => [a, b]))
    );
    assert.deepEqual([r.recheckComparison.baseline, r.recheckComparison.candidate], ['recheck', 'replacement']);
    for (const arm of MODES) {
      const s = r.summary[arm];
      const grant = read(arm + '/summary.json')[arm].scenarios[r.scenario][r.daily ? 'daily' : 'primary'].candidate;
      assert.equal(s.saleWaits, s.saleRetryWaits);
      assert.equal(s.saleFirstWaits, 0);
      assert.equal(units(s.feesXor), units(s.networkFeesXor) + units(s.poolFeesXor));
      assert.equal(s.feesXor, grant.totalFeesXor);
      assert.equal(s.unsold, grant.open);
      assert.equal(s.fills, grant.fills);
      assert.equal(s.idle, grant.idle);
      assert.equal(s.failures, grant.failed);
      assert.equal(s.worstDrawdownBps, grant.worstDrawdownBps);
      assert.equal(units(s.cashXor) / BigInt(r.scheduled), units(grant.meanCashXor));
      assert.equal(units(s.markedXor) / BigInt(r.scheduled), units(grant.meanMarkedXor));
    }
  }
});

it('rejects altered target horizons, crossed decisions and mislabeled grants before fee accounting', () => {
  type Input = Parameters<typeof attributeReplacement>[0];
  const blank = { csv: 'header', traces: [] };
  const forecast = { remainingMs: (HOURS - 1) * HOUR, majority: true, robust: true };
  const calibration = {
    mode: 'replacementScreen',
    value: true,
    signal: true,
    forecast,
    replacement: { safer: true, worthwhile: false },
  };
  const trace = { arm: 'replacementScreen', startMs: 0, events: [{ at: HOUR, calibration }] };
  const data = { next: blank, screen: blank, replacementScreen: { ...blank, traces: [trace] } } as unknown as Input;
  assert.throws(() => attributeReplacement(data), /Inconsistent replacement decision/);
  forecast.remainingMs++;
  assert.throws(() => attributeReplacement(data), /Wrong target horizon/);
  calibration.mode = 'replacementRisk';
  assert.throws(() => attributeReplacement(data), /Wrong replacement policy/);
  data.next = { csv: 'header\ncontrol\n1,2,3,4,screen', traces: [] };
  assert.throws(() => attributeReplacement(data), /Unexpected grant arm/);
});
