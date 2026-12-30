// @vitest-environment node
/** Cross-check independent order, grant, inventory and post-failure analyses. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { relapseRetries } from '../../../../scripts/bots/smart-relapse-retries';
import { relapseAttribution } from '../../../../scripts/bots/smart-relapse-attribution';
import type { relapseLegs } from '../../../../scripts/bots/smart-relapse-legs';
import { relapseVerdict } from '../../../../scripts/bots/smart-relapse-verdict';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-relapse';
const file = (name: string) => readFileSync(root + '/' + name + '.json', 'utf8');

it('balances activity, changed decisions and signed grant totals against the frozen gates', () => {
  const audit = relapseAttribution(root);
  assert.equal(JSON.stringify(audit, null, 2) + '\n', file('attribution'));
  assert.equal(JSON.stringify(relapseVerdict(root), null, 2) + '\n', file('verdict'));
  const legs: ReturnType<typeof relapseLegs> = JSON.parse(file('legs'));
  assert.equal(legs.length, 10);
  for (const r of legs)
    for (const daily of [false, true]) {
      const g = audit.find((x) => x.scenario === r.scenario && x.daily === daily)!;
      const a = g.summary[r.arm];
      const bids = r.rows.filter((q) => daily || !q.phase);
      assert.equal(bids.length, g.accepted - a.idle);
      assert.equal(bids.filter((b) => b.branches.both.outcome === 'stale').length, a.failedFirst);
      if (r.arm === 'relapseScreen') assert.equal(bids.filter((b) => b.added).length, 0);
    }
}, 120000);

it('reconciles failed sale costs and terminal lots against all recorded attempts', () => {
  const audit: ReturnType<typeof relapseAttribution> = JSON.parse(file('attribution'));
  const retries = relapseRetries(root);
  assert.equal(JSON.stringify(retries, null, 2) + '\n', file('retries'));
  assert.equal(retries.summary.length, 30);
  assert.equal(retries.firstLots.length, 1170);
  for (const { arm, scenario, daily, timing } of retries.summary) {
    if (!timing) continue;
    const grants = retries.firstLots.filter((r) => r.scenario === scenario && r.arm === arm && (daily || !r.phase));
    assert.equal(grants.length, timing.starts);
    assert.equal(
      grants.length,
      timing.noOrder + timing.pendingBuy + timing.staleBuy + timing.failedBuy + timing.filled
    );
    assert.equal(timing.filled, timing.sold + timing.open);
    const { access } = timing;
    assert.equal(access.signed, timing.starts - timing.noOrder);
    assert.equal(access.firstFilled + timing.laterFill, timing.filled);
    assert.equal(access.firstFailed, grants.filter((g) => g.firstBid === 'failed').length);
    assert.equal(access.firstFilled + access.firstFailed + access.firstPending, access.signed);
    assert(access.meanHoursToSignOrExpiry! <= timing.meanHoursToFillOrExpiry!);
    for (const w of access.byHour) {
      assert(w.filled <= w.signed && w.signed <= access.signed);
      assert.equal(
        w.firstFilled,
        grants.filter((g) => g.firstBid === 'filled' && g.hoursToFillOrExpiry <= w.hours).length
      );
    }
    assert.equal(timing.meanHoursToFillOrExpiry, grants.reduce((n, g) => n + g.hoursToFillOrExpiry, 0) / grants.length);
    for (const g of grants) {
      assert(g.hoursToFillOrExpiry <= g.hoursToCloseOrExpiry && g.hoursToCloseOrExpiry <= 336);
      assert.equal(g.hoursToFillOrExpiry < 336, g.fillHoursLeft !== null);
    }
  }
  for (const r of retries.comparisons) {
    const g = audit.find((t) => t.daily === r.daily && t.scenario === r.scenario)!.summary;
    const expected = units(g[r.candidate].cashXor) - units(g[r.baseline].cashXor);
    assert.equal(
      r.changes.reduce((s, c) => s + units(c.cashDeltaXor), 0n),
      expected
    );
    assert.equal(
      r.byHour.reduce((s, c) => s + units(c.cashDeltaXor), 0n),
      expected
    );
    assert.equal(r.changes.filter((c) => c.sameOpening).length, r.byChange.laterOrders?.starts ?? 0);
    assert(r.changes.every((c) => !c.matchedWait || (c.sameOpening && c.baselineSide === 'sell')));
    assert.equal(new Set(r.changes.map((c) => c.startUtc)).size, r.changes.length);
  }
  for (const r of retries.summary) {
    const g = audit.find((t) => t.daily === r.daily && t.scenario === r.scenario)!.summary[r.arm];
    assert.equal(r.cashXor, g.cashXor);
    assert.equal(r.failedSales, g.failedSales);
    assert.equal(r.saleWaits, g.saleWaits);
    assert.equal(g.saleFirstWaits, 0);
    assert.equal(g.saleWaits, g.saleRetryWaits);
    assert.equal(r.submittedSales, g.saleSubmissions);
    assert.equal(r.feesXor, g.feesXor);
    assert.equal(r.saleWaitHours, g.saleWaitHours);
    assert.equal(r.saleRetryWaits, g.saleRetryWaits);
    assert.deepEqual(r.afterWait, g.afterWait);
    const w = r.afterWait;
    assert.equal(w.filled + w.partial + w.failed + w.pending + w.expired, r.saleWaits);
    assert.equal(
      retries.waits.filter((v) => v.scenario === r.scenario && v.arm === r.arm && (r.daily || !v.phase)).length,
      r.saleWaits
    );
    assert.equal(r.firstMisses + r.subsequentMisses, g.failedSales);
    assert.equal(r.unsold, g.unsold);
    assert.equal(r.completed, g.completedCycles);
    assert.equal(units(r.failedSaleFeesXor), units('0.100020612589707326') * BigInt(g.failedSales));
    assert.equal(units(r.retryFeesXor), units(r.retryNetworkFeesXor) + units(r.retryPoolFeesXor));
    assert.equal(units(r.winnerToLossBeforeFeesXor), units(r.winnerToLossNetXor) + units(r.winnerToLossFeesXor));
    assert(r.unsoldAfterMiss <= r.unsold && r.retryMisses <= r.retryAttempts);
  }
}, 120000);
