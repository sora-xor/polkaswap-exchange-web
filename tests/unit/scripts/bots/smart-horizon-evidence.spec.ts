// @vitest-environment node
/** Cross-check independent order, grant, inventory and post-failure analyses. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { horizonAttribution } from '../../../../scripts/bots/smart-horizon-attribution';
import { horizonFailures } from '../../../../scripts/bots/smart-horizon-failure';
import { horizonImpact } from '../../../../scripts/bots/smart-horizon-impact';
import { horizonMonitor } from '../../../../scripts/bots/smart-horizon-monitor';
import { horizonOutcomes } from '../../../../scripts/bots/smart-horizon-outcomes';
import { horizonVerdict } from '../../../../scripts/bots/smart-horizon-verdict';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-horizon';
const file = (name: string) => readFileSync(root + '/' + name + '.json', 'utf8');

it('balances activity, changed decisions and signed grant totals against the frozen gates', () => {
  const audit = horizonAttribution(root);
  assert.equal(JSON.stringify(audit, null, 2) + '\n', file('attribution'));
  const impact = horizonImpact(root);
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
    assert.equal(r.advances.quotes, r.advances.filled + r.advances.failed + r.advances.pending);
  }
  assert.equal(JSON.stringify(horizonVerdict(root), null, 2) + '\n', file('verdict'));
});
it('keeps unclosed principal separate from sale losses in every cohort and reconciles every paid failure', () => {
  const audit: ReturnType<typeof horizonAttribution> = JSON.parse(file('attribution'));
  const outcomes = horizonOutcomes(root);
  assert.equal(JSON.stringify(outcomes, null, 2) + '\n', file('outcomes'));
  const failures = horizonFailures(root);
  assert.equal(JSON.stringify(failures, null, 2) + '\n', file('failure'));
  assert.equal(outcomes.summary.length, 24);
  assert.equal(failures.summary.length, 16);
  for (const r of outcomes.summary) {
    const g = audit.find((x) => x.scenario === r.scenario && x.daily === r.daily)!.summary[r.arm];
    assert.equal(g.cashXor, r.cashXor);
    assert.equal(g.feesXor, r.feesXor);
    assert.equal(g.markedXor, r.markedXor);
    assert.equal(units(r.markedXor) - units(r.cashXor), units(r.inventoryMarkXor));
    assert.equal(r.unsold.lots, g.unsold);
    assert.equal(r.loss.lots, g.losingCycles);
    assert.equal(g.saleWaits, 0);
    if (r.scenario === 'direct') continue;
    const failed = failures.summary.find((x) => x.arm === r.arm && x.scenario === r.scenario && x.daily === r.daily)!;
    assert.equal(failed.all.failures, g.failedSales);
    assert.equal(failed.all.failures, failed.first.failures + failed.repeated.failures);
    assert.equal(failed.first.open, r.unsold.afterFailedExit);
  }
}, 120000);
it('checks each review once and includes unsupported inventory in the observed totals', () => {
  const monitor = horizonMonitor(root);
  assert.equal(JSON.stringify(monitor, null, 2) + '\n', file('monitor'));
  assert.equal(monitor.summary.length, 40);
  for (const m of monitor.summary) {
    assert.equal(m.held.lots, m.calibrated.lots + m.excluded.lots);
    assert.equal(m.held.unclosed, m.calibrated.unclosed + m.excluded.unclosed);
    assert.equal(units(m.held.debitXor), units(m.calibrated.debitXor) + units(m.excluded.debitXor));
    assert(m.hours <= m.calibrated.lots);
    assert(m.expectedUnclosed >= 0 && m.expectedUnclosed <= m.calibrated.lots);
  }
}, 120000);
