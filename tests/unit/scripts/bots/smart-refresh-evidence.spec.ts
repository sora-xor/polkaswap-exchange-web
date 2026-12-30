// @vitest-environment node
/** Cross-check independent order, grant, inventory and post-failure analyses. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { refreshSales } from '../../../../scripts/bots/smart-refresh-sales';
import { refreshCalibration } from '../../../../scripts/bots/smart-refresh-calibration';
import { refreshAttribution } from '../../../../scripts/bots/smart-refresh-attribution';
import type { refreshLegs } from '../../../../scripts/bots/smart-refresh-legs';
import { refreshImpact } from '../../../../scripts/bots/smart-refresh-impact';
import type { refreshForecast } from '../../../../scripts/bots/smart-refresh-forecast';
import { refreshOutcomes } from '../../../../scripts/bots/smart-refresh-outcomes';
import { refreshVerdict } from '../../../../scripts/bots/smart-refresh-verdict';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-refresh';
const file = (name: string) => readFileSync(root + '/' + name + '.json', 'utf8');

it('balances activity, changed decisions and signed grant totals against the frozen gates', () => {
  const audit = refreshAttribution(root);
  assert.equal(JSON.stringify(audit, null, 2) + '\n', file('attribution'));
  const impact = refreshImpact(root);
  assert.equal(JSON.stringify(impact, null, 2) + '\n', file('impact'));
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
    for (const a of [r.activity.screen, r.activity.candidate]) {
      assert.equal(a.idle + a.active, r.accepted);
      assert.equal(a.active, a.firstFilled + a.firstFailed + a.firstPending);
      assert.equal(a.idle, a.noOpening + a.unsignedOnly + a.vetoedIdle);
    }
  }
  assert.equal(JSON.stringify(refreshVerdict(root), null, 2) + '\n', file('verdict'));
});
it('keeps unclosed principal separate from sale losses in every cohort and reconciles every paid failure', () => {
  const audit: ReturnType<typeof refreshAttribution> = JSON.parse(file('attribution'));
  const outcomes = refreshOutcomes(root);
  assert.equal(JSON.stringify(outcomes, null, 2) + '\n', file('outcomes'));
  assert.equal(outcomes.summary.length, 24);
  const legs: ReturnType<typeof refreshLegs> = JSON.parse(file('legs'));
  const forecast: ReturnType<typeof refreshForecast> = JSON.parse(file('forecast'));
  assert.equal(legs.length, 10);
  for (const r of outcomes.summary) {
    const g = audit.find((x) => x.scenario === r.scenario && x.daily === r.daily)!.summary[r.arm];
    assert.equal(g.cashXor, r.cashXor);
    assert.equal(g.feesXor, r.feesXor);
    assert.equal(g.markedXor, r.markedXor);
    assert.equal(r.unsold.lots, g.unsold);
    assert.equal(r.loss.lots, g.losingCycles);
    assert.equal(r.first.idle, g.idle);
    assert.equal(r.first.firstFailed, g.failedFirst);
    assert.equal(r.first.failedThenBought + r.first.failedNeverBought, r.first.firstFailed);
    assert.equal(r.first.firstFilled + r.first.failedThenBought, g.filledStarts);
    assert.equal(g.saleWaits, 0);
    if (r.scenario === 'direct') continue;
    const clocks = legs.find((t) => t.arm === r.arm && t.scenario === r.scenario)!;
    const bids = clocks.rows.filter((q) => r.daily || !q.phase);
    const predicted = forecast.rows.filter(
      (q) => q.arm === r.arm && q.scenario === r.scenario && q.signed && (r.daily || !q.phase)
    );
    assert.equal(bids.length, r.accepted - g.idle);
    assert.equal(bids.length, predicted.length);
    for (const b of bids) {
      const p = predicted.find((q) => q.start === b.start)!;
      assert.deepEqual(
        [b.at, b.hourBps, b.rapid, b.branches.both.outcome, b.branches.both.actualXor],
        [p.at, p.hourBps, p.rapid, p.outcome, p.actualXor]
      );
      assert.equal(b.branches.buy.outcome === 'stale', p.outcome === 'stale');
    }
  }
}, 120000);

it('ties the two-stage sell forecasts to first offers, retries and all failed fees', () => {
  const audit: ReturnType<typeof refreshAttribution> = JSON.parse(file('attribution'));
  const sales = refreshSales(root);
  assert.equal(JSON.stringify(sales, null, 2) + '\n', file('sales'));
  assert.equal(sales.length, 20);
  for (const r of sales) {
    const g = audit.find((x) => x.scenario === r.scenario && x.daily === r.daily)!.summary[r.arm];
    assert.equal(g.failedSales, r.all.failures);
    assert.equal(r.all.settled + r.pending, r.submitted);
    const groups = [r.first, r.retry, r.continuation];
    for (const key of ['failures', 'settled', 'changed'] as const)
      assert.equal(
        r.all[key],
        groups.reduce((sum, row) => sum + row[key], 0)
      );
    assert.equal(units(r.all.failedFeesXor), units('0.100020612589707326') * BigInt(g.failedSales));
    assert.equal(r.all.changed, r.all.adverse.refreshAll.decision.n);
    assert(r.all.failures <= r.all.changed);
  }
}, 120000);
it('reproduces fixed bids and verifies common clocks, weekly coverage and the changed-book denominator', () => {
  const c = refreshCalibration();
  assert.equal(JSON.stringify(c, null, 2) + '\n', file('calibration'));
  for (const p of [c.older, c.recent]) {
    assert.equal(
      p.weekly.reduce((n, w) => n + w.n, 0),
      p.groups.all.n
    );
    assert.equal(p.groups.all.n, p.groups.ordinary.n + p.groups.rapid.n);
  }
  assert.equal(c.pooled.groups.all.n, c.older.groups.all.n + c.recent.groups.all.n);
  assert.equal(c.intrahour.clocks.length, 4);
  for (const { groups } of c.intrahour.clocks) {
    const g = groups.all;
    assert.equal(g.n + c.intrahour.incomplete, c.intrahour.eligible);
    assert.equal(g.adverse.refreshAll.n, g.n - g.unchangedBook);
    assert.equal(g.stale + g.excess + g.fills, g.n);
    assert(g.unchangedBook <= g.fills);
  }
}, 180000);
