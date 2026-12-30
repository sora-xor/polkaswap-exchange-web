// @vitest-environment node
/** Cross-check independent order, grant, inventory and post-failure analyses. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { deferRetries } from '../../../../scripts/bots/smart-defer-retries';
import { deferAttribution } from '../../../../scripts/bots/smart-defer-attribution';
import type { deferLegs } from '../../../../scripts/bots/smart-defer-legs';
import { deferImpact } from '../../../../scripts/bots/smart-defer-impact';
import { deferOutcomes } from '../../../../scripts/bots/smart-defer-outcomes';
import { deferVerdict } from '../../../../scripts/bots/smart-defer-verdict';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-defer';
const file = (name: string) => readFileSync(root + '/' + name + '.json', 'utf8');

it('balances activity, changed decisions and signed grant totals against the frozen gates', () => {
  const audit = deferAttribution(root);
  assert.equal(JSON.stringify(audit, null, 2) + '\n', file('attribution'));
  const impact = deferImpact(root);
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
  assert.equal(JSON.stringify(deferVerdict(root), null, 2) + '\n', file('verdict'));
});
it('keeps unclosed principal separate from sale losses in every cohort and reconciles every paid failure', () => {
  const audit: ReturnType<typeof deferAttribution> = JSON.parse(file('attribution'));
  const outcomes = deferOutcomes(root);
  assert.equal(JSON.stringify(outcomes, null, 2) + '\n', file('outcomes'));
  assert.equal(outcomes.summary.length, 24);
  const legs: ReturnType<typeof deferLegs> = JSON.parse(file('legs'));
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
    assert.equal(bids.length, r.accepted - g.idle);
    assert.equal(bids.filter((b) => b.branches.both.outcome === 'stale').length, g.failedFirst);
  }
}, 120000);

it('reconciles failed sale costs and terminal lots against all recorded attempts', () => {
  const audit: ReturnType<typeof deferAttribution> = JSON.parse(file('attribution'));
  const retries = deferRetries(root);
  assert.equal(JSON.stringify(retries, null, 2) + '\n', file('retries'));
  assert.equal(retries.summary.length, 30);
  for (const r of retries.summary) {
    const g = audit.find((t) => t.daily === r.daily && t.scenario === r.scenario)!.summary[r.arm];
    assert.equal(r.cashXor, g.cashXor);
    assert.equal(r.failedSales, g.failedSales);
    assert.equal(r.firstMisses + r.subsequentMisses, g.failedSales);
    assert.equal(r.unsold, g.unsold);
    assert.equal(r.completed, g.completedCycles);
    assert.equal(units(r.failedSaleFeesXor), units('0.100020612589707326') * BigInt(g.failedSales));
    assert.equal(units(r.retryFeesXor), units(r.retryNetworkFeesXor) + units(r.retryPoolFeesXor));
    assert.equal(units(r.winnerToLossBeforeFeesXor), units(r.winnerToLossNetXor) + units(r.winnerToLossFeesXor));
    assert(r.unsoldAfterMiss <= r.unsold && r.retryMisses <= r.retryAttempts);
  }
}, 120000);
