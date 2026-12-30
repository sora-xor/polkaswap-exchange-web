/** Post-score only. Hold the signed purchase and preceding history fixed while changing
 * the buy and sale clocks independently. Run smart-horizon-legs.ts STUDY > STUDY/legs.json
 * from the same private sizing snapshot as the ledgers.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { horizonFiles } from './smart-horizon-attribution';
import { withHorizonLedger } from './smart-horizon-ledger';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { addedReceipt } from './smart-rebound-entry';
import { withUnwindLedger } from './smart-unwind-ledger';
import {
  boundedMarket,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  units,
  validationCandidate,
  xor,
} from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

type Trace = Parameters<typeof addedReceipt>[1] & {
  panel: 'older' | 'recent';
  arm: string;
  scenario: string;
  startMs: number;
  phase: number;
  history: BidObservation[];
  events: OpportunityEvent[];
  decisions: { action: string; at: number; horizon?: { add?: boolean } }[];
};
type Branch = ReturnType<typeof addedReceipt>;
const clocks = ['both', 'buy', 'sale', 'neither'] as const;
type Pair = { start: number; at: number; branches: Record<(typeof clocks)[number], Branch> };

/** Determine the time spent at risk only for the first signed bid. A replacement
 * or a gain on a later purchase cannot repair that failed bid in this diagnostic.
 */
export function legSummary(rows: Pair[]) {
  const hours = Map.groupBy(rows, (r) => r.at);
  const summary = (clock: (typeof clocks)[number]) => {
    const values = rows.map((r) => r.branches[clock]);
    const count = (outcome: Branch['outcome']) => values.filter((r) => r.outcome === outcome).length;
    const exposureHours = rows.reduce((s, r) => {
      const v = r.branches[clock];
      return s + (v.outcome === 'stale' ? 0 : ((v.closeAt ?? r.start + HOURS * HOUR) - v.bidReceipt) / HOUR);
    }, 0);
    const cash = (g: Pair[]) => g.reduce((n, r) => n + units(r.branches[clock].actualXor), 0n);
    return {
      stale: count('stale'),
      won: count('won'),
      lost: count('lost'),
      flat: count('flat'),
      open: count('open'),
      failedSales: values.reduce((s, v) => s + v.failedSales, 0),
      exposureHours,
      cashXor: xor(cash(rows)),
      perHourXor: hours.size
        ? xor([...hours.values()].reduce((n, g) => n + cash(g) / BigInt(g.length), 0n) / BigInt(hours.size))
        : null,
    };
  };
  return {
    bids: rows.length,
    quoteHours: hours.size,
    both: summary('both'),
    buy: summary('buy'),
    sale: summary('sale'),
    neither: summary('neither'),
  };
}

/** Replay each original delayed ledger as a control. Change only the receipt time
 * on the bid and subsequent orders. All four paths must have the identical first order.
 */
export function horizonLegs(root: string) {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const serial = (value: unknown) => JSON.parse(JSON.stringify(value));
  return withUnwindLedger(
    (base) =>
      withHorizonLedger((candidate) => {
        return (['screen', 'horizon'] as const).flatMap((arm) => {
          const all: Trace[] = JSON.parse(horizonFiles(root, arm).fills);
          assert(all.length === 441 && all.every((t) => t.arm === arm));
          return ['delay', 'delayHalf'].map((scenario) => {
            const eligible = all.filter((t) => t.scenario === scenario);
            assert.equal(eligible.length, 117);
            const rows = eligible.flatMap((t) => {
              const first = t.events[0];
              if (!first) return [];
              assert(first.side === 'buy' && first.action === 'submit');
              const at = first.at;
              const market = panels[t.panel];
              const i = market.timestamps.indexOf(t.startMs);
              assert(i >= PRIOR && i + HOURS <= market.timestamps.length);
              const pool = boundedMarket(market, i - PRIOR, i + HOURS);
              const review = launchReview(boundedMarket(market, i - PRIOR, i + 1), strategy, rates);
              assert.equal(review.rejection, undefined);
              const branch = (bid: 0 | 60, after: 0 | 60) => {
                const events: OpportunityEvent[] = [];
                const r = (arm === 'screen' ? base : candidate)(
                  pool,
                  strategy,
                  PRIOR,
                  PRIOR + HOURS,
                  rates,
                  undefined,
                  {
                    production: {
                      grantHours: HOURS,
                      quoteMinute: 0,
                      inclusionMinutes: after,
                      byClose: new Map([[at, { inclusionMinutes: bid }]]),
                    },
                    fillSlippageBps: 50n,
                    exitDepthPercent: scenario === 'delay' ? 100n : 50n,
                    opportunity: true,
                    conservativeMarks: true,
                    impactLimit: BigInt(review.impactLimit),
                    bidObservations: t.history,
                    observeOpportunity: (e) => events.push(e),
                  }
                );
                assert.deepEqual(serial(events[0]), first, 'Clock changed the signed bid');
                const receipts = { fills: r.fills, failed: r.failedFills ?? [] };
                if (bid === 60 && after === 60) {
                  assert.deepEqual(serial(events), t.events);
                  assert.deepEqual(serial(receipts), { fills: t.fills, failed: t.failed });
                }
                const outcome = addedReceipt(first, receipts);
                assert.equal(outcome.bidReceipt, at + (bid ? HOUR : 0));
                return outcome;
              };
              const branches = { both: branch(60, 60), buy: branch(60, 0), sale: branch(0, 60), neither: branch(0, 0) };
              assert.equal(branches.both.outcome === 'stale', branches.buy.outcome === 'stale');
              assert(branches.sale.outcome !== 'stale' && branches.neither.outcome !== 'stale');
              const added = t.decisions.some((d) => d.action === 'opening' && d.at === at && d.horizon?.add);
              return [
                { start: t.startMs, phase: t.phase, at, added, input: first.input, minimum: first.minimum, branches },
              ];
            });
            const grade = (sample: typeof rows) => ({
              all: legSummary(sample),
              added: legSummary(sample.filter((r) => r.added)),
              retained: legSummary(sample.filter((r) => !r.added)),
            });
            return { arm, scenario, disjoint: grade(rows.filter((r) => !r.phase)), daily: grade(rows), rows };
          });
        });
      }, 'horizon'),
    'screen'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2]);
  process.stdout.write(JSON.stringify(horizonLegs(process.argv[2]), null, 2) + '\n');
}
