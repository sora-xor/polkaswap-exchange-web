// @vitest-environment node
/** Reprice the complete archive and test economic and diagnostic identities. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { valueReport } from '../../../../scripts/bots/smart-slot-value-report';
import type { displacementReport } from '../../../../scripts/bots/smart-displacement-report';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const dir = 'docs/reports/smart-slot-value/';

it('reconstructs matched prices, every action and whole-group XOR across all schedules', () => {
  const rebuilt = execFileSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/bots/smart-slot-value-report.ts', dir + 'replay.ndjson.gz'],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
  );
  expect(rebuilt === readFileSync(dir + 'summary.json', 'utf8')).toBe(true);
  const report: ReturnType<typeof valueReport> = JSON.parse(rebuilt);
  const last: ReturnType<typeof displacementReport> = JSON.parse(
    readFileSync('docs/reports/smart-displacement/summary.json', 'utf8')
  );
  for (const key of ['ordinary', 'persistent'] as const) {
    const book = report[key];
    expect(book.matchedGrants).toBe(72);
    expect(book.realized.all.exercised).toBe(book.matchedGrants);
    expect(book.realized.byStart.reduce((n, g) => n + units(g.groupXor), 0n)).toBe(units(book.realized.all.groupXor));
    for (const g of [book.realized.all, ...book.realized.byStart, ...book.diagnostics.map((d) => d.realized)]) {
      expect(units(g.ownerXor) + units(g.peersXor)).toBe(units(g.groupXor));
      expect(g.negative + g.positive).toBeLessThanOrEqual(g.exercised);
      expect(g.ownerAlsoSignedWithoutSlot).toBeLessThanOrEqual(g.exercised);
      expect(g.filled).toBeLessThanOrEqual(g.exercised);
    }
    for (const arm of [book.model, book.rollingBid]) {
      const { before, after } = arm.economics;
      expect(before).toEqual(last[key].model.economics.before);
      expect(arm.economics.details).toHaveLength(24);
      expect(after.paths).toBe(2520);
      expect(after.accepted).toBe(1800);
      const { all, idle, trading } = arm.attribution;
      expect(all.orders).toBe(idle.orders + trading.orders);
      expect(arm.decisions.enter).toBe(all.orders);
      expect(arm.decisions.peerWatches).toBeLessThanOrEqual(arm.decisions.blockedWatches);
      expect(arm.decisions.blockedWatches).toBeLessThanOrEqual(all.orders);
      expect(arm.decisions.proposals).toBeGreaterThanOrEqual(all.orders);
      expect(all.orders).toBe(all.closed + all.open + all.pendingBuys + all.failedBuys);
      expect(units(all.deltaXor)).toBe(units(after.totalCashXor) - units(before.totalCashXor));
      expect(units(all.deltaXor)).toBe(units(all.lotXor) + units(all.otherXor) + units(all.spilloverXor));
      expect(units(arm.vsDisplacement.totalXor)).toBe(
        units(after.totalCashXor) - units(last[key].model.economics.after.totalCashXor)
      );
      const excluded = arm.starts.filter((g) => g.startMs !== arm.bestStartMs);
      expect(excluded).toHaveLength(13);
      expect(units(arm.meanDeltaWithoutBestXor)).toBe(excluded.reduce((s, g) => s + units(g.deltaXor), 0n) / 2340n);
    }
    const { all, accepted, declined, idle, trading, attempts, unmatched, byStart } = book.scores;
    expect(attempts).toBe(last[key].wait.attribution.all.orders);
    expect(all.opportunities).toBe(attempts);
    expect(book.scores.common.opportunities + unmatched).toBe(attempts);
    expect(book.scores.different.opportunities).toBe(unmatched);
    expect(all.opportunities).toBe(accepted.opportunities + declined.opportunities);
    expect(all.opportunities).toBe(idle.opportunities + trading.opportunities);
    expect(all.priced).toBeGreaterThan(0);
    expect(all.signed).toBe(accepted.priced);
    expect(all.event?.events).toBeLessThanOrEqual(all.priced);
    expect(all.priced).toBe(byStart.reduce((n, g) => n + g.priced, 0));
    expect(book.diagnostics).toHaveLength(8);
    for (const d of book.diagnostics) {
      for (const arm of [d.model, d.rollingBid]) {
        expect(arm.cash.grants).toBe(d.kind === 'rolling' ? 163 : 14);
        expect(arm.delta.totalCashXor).toBe(arm.attribution.deltaXor);
      }
    }
    for (const g of [all, idle, trading, accepted, declined, ...byStart, ...book.diagnostics.map((d) => d.scores)]) {
      expect(units(g.realizedXor) - units(g.forecastXor)).toBe(units(g.exerciseErrorXor) + units(g.payoffErrorXor));
      expect(g.timed).toBeLessThanOrEqual(g.event?.events ?? 0);
      expect(g.pricedLots).toBeLessThanOrEqual(g.priced);
      expect(g.noUseEvidence).toBeLessThanOrEqual(g.priced);
    }
  }
  expect(report.tradingImproved).toBe(
    [report.ordinary, report.persistent].every(
      (b) => b.model.economics.passed === 24 && b.model.attribution.idle.positiveLotAndGroup > 0
    )
  );
}, 240000);
