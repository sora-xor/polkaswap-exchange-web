// @vitest-environment node
/** Order accounting and evidence checks on completed development replays only. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { attributeRevisit, revisitAttribution } from '../../../../scripts/bots/smart-revisit-attribution';
import { MODES } from '../../../../scripts/bots/smart-revisit-validation';
import { units } from '../../../../scripts/bots/smart-validation-replay';
import type { revisitForks } from '../../../../scripts/bots/smart-revisit-forks';

const root = 'docs/reports/smart-revisit';
const read = (file: string) => JSON.parse(readFileSync(root + '/' + file, 'utf8'));

it('reconciles grant totals, fee components, unsigned decisions and comparator identities', () => {
  const rows = revisitAttribution(root);
  assert.deepEqual(rows, read('attribution.json'));
  assert.equal(rows.length, 6);
  for (const r of rows) {
    const names = ['next', 'screen', ...MODES];
    assert.deepEqual(Object.keys(r.summary), [...names, 'recheck']);
    assert.deepEqual(
      r.comparisons.map((p) => [p.baseline, p.candidate]),
      names.flatMap((b, i) => names.slice(0, i).map((a) => [a, b]))
    );
    assert.deepEqual([r.recheckComparison.baseline, r.recheckComparison.candidate], ['recheck', 'revisit']);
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
    }
  }
});
it('rejects mislabeled accounting slots before translating them', () => {
  const bad = { next: { csv: 'header\ncontrol\n1,2,3,4,screen', traces: [] } } as unknown as Parameters<
    typeof attributeRevisit
  >[0];
  assert.throws(() => attributeRevisit(bad), /Unexpected grant arm/);
});
it('matches the original pre-decision fork until the first actual wait and reconciles its replacement receipt', () => {
  const forks: ReturnType<typeof revisitForks> = read('forks.json');
  const traces: Parameters<typeof attributeRevisit>[0]['revisit']['traces'] = read('revisit/fills.json');
  for (const r of forks) {
    for (const t of traces.filter((t) => t.scenario === r.scenario)) {
      const original = r.rows.filter((x) => x.startMs === t.startMs);
      const events = t.events.filter((e) => e.calibration);
      const first = original.findIndex((x) => x.allow);
      const before = first === -1 ? original : original.slice(0, first + 1);
      if (first === -1) assert.equal(events.length, before.length);
      for (const [i, x] of before.entries()) {
        const e = events[i];
        assert.equal(e.at, x.at);
        assert.equal(e.calibration?.value, x.proposal);
        assert.equal(e.action === 'wait', x.allow);
        assert.deepEqual(e.calibration?.forecast, x.forecast);
        if (x.allow && x.skip.close !== null)
          assert(t.fills.some((f) => f.side === 'sell' && f.timestamp === x.skip.close));
      }
    }
  }
});
