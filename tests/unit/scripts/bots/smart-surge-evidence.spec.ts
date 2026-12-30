// @vitest-environment node
/** Cross-check independent order, grant, inventory and post-failure analyses. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { surgeAttribution } from '../../../../scripts/bots/smart-surge-attribution';
import type { surgeLegs } from '../../../../scripts/bots/smart-surge-legs';
import { surgeImpact } from '../../../../scripts/bots/smart-surge-impact';
import type { surgeForecast } from '../../../../scripts/bots/smart-surge-forecast';
import { surgeOutcomes } from '../../../../scripts/bots/smart-surge-outcomes';
import { surgeVerdict } from '../../../../scripts/bots/smart-surge-verdict';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-surge';
const file = (name: string) => readFileSync(root + '/' + name + '.json', 'utf8');

it('balances activity, changed decisions and signed grant totals against the frozen gates', () => {
  const audit = surgeAttribution(root);
  assert.equal(JSON.stringify(audit, null, 2) + '\n', file('attribution'));
  const impact = surgeImpact(root);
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
  assert.equal(JSON.stringify(surgeVerdict(root), null, 2) + '\n', file('verdict'));
});
it('keeps unclosed principal separate from sale losses in every cohort and reconciles every paid failure', () => {
  const audit: ReturnType<typeof surgeAttribution> = JSON.parse(file('attribution'));
  const outcomes = surgeOutcomes(root);
  assert.equal(JSON.stringify(outcomes, null, 2) + '\n', file('outcomes'));
  assert.equal(outcomes.summary.length, 24);
  const legs: ReturnType<typeof surgeLegs> = JSON.parse(file('legs'));
  const forecast: ReturnType<typeof surgeForecast> = JSON.parse(file('forecast'));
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
