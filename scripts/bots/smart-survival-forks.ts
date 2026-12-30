/** Post-score attribution, excluded from all policy decisions. For each eligible Screen
 * sale separately, skip only that signature. Resume Screen on the next available quote.
 * Run smart-survival-forks.ts in a private sizing snapshot. Do not sum overlapping forks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { executionResult } from './smart-execution';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { inventoryMetrics } from './smart-recovery-inventory';
import { survivalForecast } from './smart-survival-forecast';
import { withUnwindLedger } from './smart-unwind-ledger';
import { boundedMarket, HOUR, HOURS, PRIOR, units, validationCandidate, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Study = Parameters<Parameters<typeof withUnwindLedger>[0]>[1];
type Trace = ReturnType<Study>['traces'][number];
type Outcome = {
  at: number;
  cashDeltaXor: string;
  markedDeltaXor: string;
  drawdownDeltaBps: number;
  failureDelta: number;
  openDelta: number;
  closedDelta: number;
  exposedDeltaHours: number;
};

/** Report per-decision counts. More spendable XOR alone can mask unsold or devalued inventory. */
export function summarizeForks(rows: Outcome[]) {
  const clean = rows.filter(
    (r) =>
      units(r.cashDeltaXor) > 0n &&
      units(r.markedDeltaXor) >= 0n &&
      r.drawdownDeltaBps <= 0 &&
      r.openDelta <= 0 &&
      r.closedDelta >= 0 &&
      r.exposedDeltaHours <= 0 &&
      r.failureDelta < 0
  );
  return {
    decisions: rows.length,
    quoteHours: new Set(rows.map((r) => r.at)).size,
    cashHigher: rows.filter((r) => units(r.cashDeltaXor) > 0n).length,
    cashLower: rows.filter((r) => units(r.cashDeltaXor) < 0n).length,
    fewerFailures: rows.filter((r) => r.failureDelta < 0).length,
    moreFailures: rows.filter((r) => r.failureDelta > 0).length,
    lostRound: rows.filter((r) => r.closedDelta < 0).length,
    extraRound: rows.filter((r) => r.closedDelta > 0).length,
    moreOpen: rows.filter((r) => r.openDelta > 0).length,
    worseDrawdown: rows.filter((r) => r.drawdownDeltaBps > 0).length,
    jointImprovement: clean.length,
    jointHours: new Set(clean.map((r) => r.at)).size,
  };
}

/** Compare the original and changed branch to expiry with identical history before the intervention.
 * A repeat purchase can only come from a real completed exit, and the countdown is never reset.
 */
export function survivalForks() {
  const labels = survivalForecast();
  const screen = 'docs/reports/smart-unwind/screen/';
  const traces: Trace[] = JSON.parse(readFileSync(screen + 'fills.json', 'utf8'));
  const grants = new Map(
    readFileSync(screen + 'grants.csv', 'utf8')
      .trimEnd()
      .split('\n')
      .map((r) => r.split(','))
      .filter((r) => r[4] === 'screen')
      .map((r) => [[Date.parse(r[0]), r[3]].join(), r.slice(6)])
  );
  const panels = comparisonPanels('smart-ten-forward');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const strategy = validationCandidate('smart-v22');
  return withUnwindLedger(
    (run) =>
      labels.map(({ scenario, rows: examples }) => {
        const rows = traces
          .filter((t) => t.scenario === scenario)
          .flatMap((t) => {
            const opportunities = examples.filter((r) => r.startMs === t.startMs);
            if (!opportunities.length) return [];
            assert(t.panel === 'older' || t.panel === 'recent');
            const m = panels[t.panel];
            const i = m.timestamps.indexOf(t.startMs);
            assert(i >= PRIOR && i + HOURS <= m.timestamps.length);
            const window = boundedMarket(m, i - PRIOR, i + HOURS);
            const review = launchReview(boundedMarket(m, i - PRIOR, i + 1), strategy, rates);
            assert.equal(review.rejection, undefined);
            const branch = (at?: number) => {
              const events: OpportunityEvent[] = [];
              const result = run(window, strategy, PRIOR, PRIOR + HOURS, rates, undefined, {
                production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
                fillSlippageBps: 50n,
                impactLimit: BigInt(review.impactLimit),
                exitDepthPercent: scenario === 'delay' ? 100n : 50n,
                opportunity: true,
                conservativeMarks: true,
                bidObservations: t.history,
                observeOpportunity: (e) => events.push(e),
                auditFlipAt: at,
              });
              const r = executionResult(result);
              const inventory = inventoryMetrics(result, t.startMs + HOURS * HOUR);
              const closed = result.fills.filter((f) => f.side === 'sell' && !f.partial).length;
              return {
                events,
                receipts: [...result.fills, ...(result.failedFills ?? [])].sort((a, b) => a.timestamp - b.timestamp),
                r,
                closed,
                inventory,
              };
            };
            const base = branch(),
              r = base.r;
            assert.deepEqual(JSON.parse(JSON.stringify(base.events)), t.events);
            assert.deepEqual(
              [
                xor(r.cash),
                xor(r.marked),
                xor(r.fees),
                String(r.drawdown),
                String(r.fills),
                String(r.losses),
                String(r.unsold),
                String(r.failures),
                String(r.pending),
              ],
              grants.get([t.startMs, scenario].join()),
              'Changed Screen result'
            );
            return opportunities.map(({ at, quoteUtc, survived, rate, cost, combined, predictedBps }) => {
              const changed = branch(at),
                s = changed.r;
              const prefix = (b: typeof base) => b.events.filter((e) => e.at < at);
              assert.deepEqual(prefix(base), prefix(changed));
              const original = base.events.find((e) => e.at === at);
              assert(original?.side === 'sell' && original.action === 'submit');
              assert.deepEqual(
                changed.events.filter((e) => e.action === 'wait'),
                [{ ...original, action: 'wait' }]
              );
              assert.deepEqual(
                changed.receipts.filter((f) => f.timestamp < at),
                base.receipts.filter((f) => f.timestamp < at)
              );
              assert(!changed.receipts.some((f) => f.quotedAt === at));
              const next = changed.events.find((e) => e.at > at);
              if (next) assert.equal(next.side, 'sell');
              const initial = base.receipts.find((f) => f.quotedAt === at);
              assert(initial && survived === !('reason' in initial));
              return {
                phase: t.phase,
                startUtc: new Date(t.startMs).toISOString(),
                at,
                quoteUtc,
                survived,
                rate,
                cost,
                combined,
                predictedBps,
                nextSaleHours: next ? (next.at - at) / HOUR : null,
                cashDeltaXor: xor(s.cash - r.cash),
                markedDeltaXor: xor(s.marked - r.marked),
                feesDeltaXor: xor(s.fees - r.fees),
                failureDelta: s.failures - r.failures,
                openDelta: Number(s.unsold) - Number(r.unsold),
                closedDelta: changed.closed - base.closed,
                drawdownDeltaBps: Number(s.drawdown - r.drawdown),
                exposedDeltaHours: (changed.inventory.exposedMs - base.inventory.exposedMs) / HOUR,
              };
            });
          });
        assert.equal(rows.length, examples.length);
        const summarize = (sample: typeof rows) => ({
          stale: summarizeForks(sample.filter((r) => !r.survived)),
          filled: summarizeForks(sample.filter((r) => r.survived)),
        });
        return { scenario, disjoint: summarize(rows.filter((r) => !r.phase)), daily: summarize(rows), rows };
      }),
    'screen'
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(survivalForks(), null, 2) + '\n');
}
