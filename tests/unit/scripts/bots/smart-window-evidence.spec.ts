// @vitest-environment node
/** Cross-check independent after-score files against each other and the actual paid ledger. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { windowAttribution } from '../../../../scripts/bots/smart-window-attribution';
import { windowImpact } from '../../../../scripts/bots/smart-window-impact';
import type { windowForecast } from '../../../../scripts/bots/smart-window-forecast';
import { premiumSummary, type windowPremium } from '../../../../scripts/bots/smart-window-premium';
import { windowVerdict } from '../../../../scripts/bots/smart-window-verdict';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-window';
const read = (name: string) => readFileSync(root + '/' + name + '.json', 'utf8');
it('reproduces activation, displacement and promotion results and keeps refusal counts fixed', () => {
  const audit = windowAttribution(root);
  assert.equal(JSON.stringify(audit, null, 2) + '\n', read('attribution'));
  const impact = windowImpact(root);
  assert.equal(JSON.stringify(impact, null, 2) + '\n', read('impact'));
  assert.equal(impact.length, 18);
  for (const r of impact) {
    assert.equal(
      r.activated.starts + r.displaced.starts + r.bothIdle + r.newlyIdle.starts + r.sameOpening.starts,
      r.accepted
    );
    assert.equal(r.total.idle, r.newlyIdle.starts - r.activated.starts);
    assert.equal(
      r.byHour.reduce((n, b) => n + units(b.delta.cashDeltaXor), 0n),
      units(r.total.cashDeltaXor)
    );
  }
  assert.equal(JSON.stringify(windowVerdict(root), null, 2) + '\n', read('verdict'));
});
it('matches the actual extra purchases and Screen controls to the premium audit', () => {
  const evidence: ReturnType<typeof windowPremium> = JSON.parse(read('premium'));
  const forecast: ReturnType<typeof windowForecast> = JSON.parse(read('forecast'));
  const audit: ReturnType<typeof windowAttribution> = JSON.parse(read('attribution'));
  assert.equal(evidence.summary.length, 16);
  for (const r of evidence.summary) {
    const rows = evidence.pairs.filter((p) => p.arm === r.arm && p.scenario === r.scenario && (r.daily || !p.phase));
    assert.deepEqual(premiumSummary(rows), r.all);
    assert.deepEqual(premiumSummary(rows.filter((v) => v.firstDeferred)), r.affected);
    if (r.arm === 'screen') {
      const s = audit.find((a) => a.scenario === r.scenario && a.daily === r.daily)!.summary.screen;
      assert.equal(r.all.original.cashXor, s.cashXor);
      assert.equal(r.all.original.failures, s.failures);
      assert.equal(r.all.original.completed, s.completedCycles);
    } else {
      const extra = forecast.checked
        .find((c) => c.arm === r.arm)!
        .additions.filter((a) => a.scenario === r.scenario && (r.daily || !a.phase));
      assert.equal(rows.length, extra.length);
      for (const a of extra) {
        const pair = rows.find((p) => p.startMs === a.start)!;
        assert.equal(a.at, pair.firstBidAt);
        if (!a.stale) assert.equal(a.firstCashXor, pair.original.firstCashXor);
      }
    }
    for (const p of rows) {
      assert.equal(p.original.firstBuyAt, p.premium.firstBuyAt);
      assert.equal(units(p.premium.cashXor) - units(p.original.cashXor), units(p.cashDeltaXor));
      if (!p.deferred.length) assert.deepEqual(p.original, p.premium);
    }
  }
});
