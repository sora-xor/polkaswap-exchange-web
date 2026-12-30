// @vitest-environment node
/** Correct the earlier 671-hour quote diagnosis using its archived development receipts only. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { recoveryAttribution } from '../../../../scripts/bots/smart-recovery-attribution';

const traces: Parameters<typeof recoveryAttribution>[0] = JSON.parse(
  readFileSync('docs/reports/smart-trapped/fills.json', 'utf8')
);
const rows = recoveryAttribution(traces);

describe('Smart one-hour hypothetical receipts after paid failed exits', () => {
  for (const scenario of ['delay', 'delayHalf']) {
    it('separates below-cost quotes from actual sales, failures and hypothetical settlements in ' + scenario, () => {
      const half = scenario === 'delayHalf';
      assert.equal(rows.length, 40);
      for (const arm of ['control', 'trapped']) {
        const cases = rows.filter((r) => r.scenario === scenario && r.arm === arm);
        assert.equal(cases.length, 10);
        const sum = (
          field:
            | 'episodes'
            | 'unresolved'
            | 'failures'
            | 'hours'
            | 'noFullCapacity'
            | 'splitHours'
            | 'insufficientFees'
            | 'actualFullSales'
            | 'actualPartialSales'
        ) => cases.reduce((n, r) => n + r[field], 0);
        assert.deepEqual([sum('episodes'), sum('unresolved'), sum('failures'), sum('hours')], [5, 3, 8, 680]);
        assert.deepEqual([sum('noFullCapacity'), sum('splitHours'), sum('insufficientFees')], [half ? 5 : 0, 0, 0]);
        assert.deepEqual([sum('actualFullSales'), sum('actualPartialSales')], [2, 0]);
        const outcomes = (bucket: 'below' | 'covered') =>
          (['hours', 'unavailableClock', 'stale', 'settlesBelow', 'settlesCovered', 'actuallySold'] as const).map(
            (field) => cases.reduce((n, r) => n + r[bucket][field], 0)
          );
        assert.deepEqual(outcomes('below'), half ? [671, 11, 146, 510, 4, 1] : [676, 11, 149, 512, 4, 1]);
        assert.deepEqual(outcomes('covered'), [4, 0, 3, 0, 1, 1]);
        for (const r of cases) {
          for (const a of [r.below, r.covered]) {
            assert.equal(a.hours, a.unavailableClock + a.stale + a.settlesBelow + a.settlesCovered);
            assert(a.actuallySold <= a.settlesBelow + a.settlesCovered);
          }
          assert.equal(r.actualFullSales, r.covered.actuallySold + r.below.actuallySold);
        }
      }
    });
  }

  it('refuses duplicate traces and a missing paired delay run', () => {
    const delay = traces.find((t) => t.scenario === 'delay')!;
    assert.throws(() => recoveryAttribution([delay, ...traces]), /Duplicate primary trace/);
    assert.throws(() => recoveryAttribution(traces.filter((t) => t !== delay)), /Missing paired delay trace/);
  });
});
