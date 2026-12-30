// @vitest-environment node
/** Cross-check independent after-score files against each other and the actual paid ledger. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { reboundAttribution } from '../../../../scripts/bots/smart-rebound-attribution';
import { reboundImpact } from '../../../../scripts/bots/smart-rebound-impact';
import { gradeRetryForks, type reboundForks } from '../../../../scripts/bots/smart-rebound-forks';
import type { reboundForecast } from '../../../../scripts/bots/smart-rebound-forecast';
import { reboundOutcomes } from '../../../../scripts/bots/smart-rebound-outcomes';
import { reboundVerdict } from '../../../../scripts/bots/smart-rebound-verdict';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-rebound';
const read = (name: string) => readFileSync(root + '/' + name + '.json', 'utf8');
it('reproduces activation, displacement and promotion results and keeps refusal counts fixed', () => {
  const audit = reboundAttribution(root);
  assert.equal(JSON.stringify(audit, null, 2) + '\n', read('attribution'));
  const impact = reboundImpact(root);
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
  assert.equal(JSON.stringify(reboundVerdict(root), null, 2) + '\n', read('verdict'));
});
it('reconstructs every paid failure and verifies the model waits against the realized sale episodes', () => {
  const outcomes = reboundOutcomes(root);
  assert.equal(JSON.stringify(outcomes, null, 2) + '\n', read('outcomes'));
  assert.equal(outcomes.summary.length, 24);
  const audit: ReturnType<typeof reboundAttribution> = JSON.parse(read('attribution'));
  const forecast: ReturnType<typeof reboundForecast> = JSON.parse(read('forecast'));
  for (const r of outcomes.summary) {
    const g = audit.find((x) => r.scenario === x.scenario && r.daily === x.daily)!.summary[r.arm];
    assert.equal(g.cashXor, r.cashXor);
    assert.equal(g.feesXor, r.feesXor);
    assert.equal(g.failedSales, r.all.failedSales);
    assert.equal(g.postFailureHours, r.all.postFailureHours);
    assert.equal(g.saleWaits, r.all.waits);
    assert.equal(g.unsold, r.open);
    assert.equal(r.all.episodes, r.all.recovered.count + r.all.soldAtLoss.count + r.all.open.count);
    if (r.scenario !== 'direct' && r.arm !== 'screen') {
      const decisions = forecast.retries.filter(
        (t) => t.arm === r.arm && t.scenario === r.scenario && (r.daily || !t.phase)
      );
      assert.equal(decisions.filter((t) => t.wait).length, r.all.waits);
      if (r.arm === 'reboundEntry') assert.equal(r.all.waits, 0);
      if (r.arm === 'reboundRetry') assert.equal(r.additions, 0);
    }
  }
});

it('ties the original branch of each single-skip comparison to an independently reconstructed failed lot', () => {
  const forks: ReturnType<typeof reboundForks> = JSON.parse(read('forks'));
  const { episodes }: ReturnType<typeof reboundOutcomes> = JSON.parse(read('outcomes'));
  const { retries }: ReturnType<typeof reboundForecast> = JSON.parse(read('forecast'));
  assert.deepEqual(
    forks.map((s) => s.scenario),
    ['delay', 'delayHalf']
  );
  for (const { scenario, daily, disjoint, rows } of forks) {
    assert(rows.length > 0);
    assert.equal(new Set(rows.map((r) => [r.start, r.at].join())).size, rows.length);
    assert.deepEqual(daily.all, gradeRetryForks(rows));
    assert.deepEqual(disjoint.all, gradeRetryForks(rows.filter((r) => !r.phase)));
    assert.deepEqual(daily.recommended, gradeRetryForks(rows.filter((r) => r.forecast.wait)));
    const recorded = retries.filter((r) => r.arm === 'reboundRetry' && r.scenario === scenario);
    // No original retry qualified for a wait here, so every subsequent retry is still comparable.
    assert.equal(daily.recommended.decisions, 0);
    assert.equal(recorded.length, rows.length);
    for (const r of rows) {
      const lots = episodes.filter(
        (e) =>
          e.arm === 'screen' && e.scenario === scenario && e.startMs === r.start && Date.parse(e.buyUtc) === r.buyAt
      );
      assert.equal(lots.length, 1);
      const [lot] = lots;
      assert.equal(lot.cashXor, r.now.netXor);
      assert.equal(lot.profit, r.now.profitable);
      assert.equal(lot.failureUtc.filter((at) => Date.parse(at) < r.at).length, r.forecast.misses);
      assert.equal(lot.failureUtc.filter((at) => Date.parse(at) >= r.at).length, r.now.failures);
      assert.equal(units(r.later.netXor) - units(r.now.netXor), units(r.netDeltaXor));
      const found = recorded.find((q) => q.at === r.at && q.start === r.start);
      assert(found);
      assert.equal(found.stale, r.now.firstFailed);
      assert.equal(found.won, r.now.profitable);
      assert.deepEqual(found.now, r.forecast.now);
      assert.deepEqual(found.later, r.forecast.later);
    }
  }
});
