/** Truncate a real split at the signature, then force a paid failure at either receipt.
 * Each fork has the same first proposal, history, reserves, grant limits and expiry.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import type { QuantFill } from '@/features/bot-trading/quant-loop';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withUnwindLedger } from '../../../../../scripts/bots/smart-unwind-ledger';
import {
  boundedMarket,
  CAPITAL,
  HOUR,
  HOURS,
  PRIOR,
  units,
  validationCandidate,
} from '../../../../../scripts/bots/smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from '../../../../../scripts/bots/super-smart-compare';
import { launchReview } from '../../../../../scripts/bots/super-smart-forward';

type Trace = {
  panel: 'older' | 'recent';
  startMs: number;
  scenario: string;
  history: BidObservation[];
  fills: QuantFill[];
  events: OpportunityEvent[];
  decisions: { action: string; admitted: boolean; unwind?: { reason?: string } }[];
};
const traces: Trace[] = JSON.parse(readFileSync('docs/reports/smart-unwind/split/fills.json', 'utf8'));
const markets = comparisonPanels('smart-ten-forward');
assert.equal(markets.recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
const strategy = validationCandidate('smart-v22');
const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
withUnwindLedger((run) => {
  for (const scenario of ['delay', 'delayHalf']) {
    const trace = traces.find(
      (t) =>
        t.scenario === scenario &&
        t.decisions.some((d) => d.action === 'advance' && d.admitted && d.unwind?.reason === 'split') &&
        t.fills[1]?.partial &&
        t.fills[2]?.side === 'sell' &&
        !t.fills[2].partial
    );
    assert(trace, 'Expected a completed voluntary split at ' + scenario);
    const market = markets[trace.panel];
    const index = market.timestamps.indexOf(trace.startMs);
    assert(index >= PRIOR && index + HOURS <= market.timestamps.length);
    const check = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
    assert.equal(check.rejection, undefined);
    for (const part of [1, 2]) {
      const at = trace.fills[part].quotedAt!;
      const originals = trace.events.filter((e) => e.action === 'submit' && e.at <= at);
      assert.equal(originals.length, part + 1);
      const prior = trace.fills.slice(0, part);
      const snapshot = (failed: boolean) => {
        const orders: OpportunityEvent[] = [];
        const count = 1 + (at - trace.startMs) / HOUR + Number(failed);
        const result = run(
          boundedMarket(market, index - PRIOR, index + count),
          strategy,
          PRIOR,
          PRIOR + count,
          rates,
          undefined,
          {
            production: {
              grantHours: HOURS,
              quoteMinute: 0,
              inclusionMinutes: 60,
              ...(failed && { byClose: new Map([[at, { failed: true }]]) }),
            },
            exitDepthPercent: scenario === 'delay' ? 100n : 50n,
            impactLimit: BigInt(check.impactLimit),
            conservativeMarks: true,
            fillSlippageBps: 50n,
            opportunity: true,
            bidObservations: trace.history,
            observeOpportunity: (e) => orders.push(e),
          }
        );
        assert.deepEqual(JSON.parse(JSON.stringify(orders.filter((e) => e.action === 'submit'))), originals);
        assert.deepEqual(JSON.parse(JSON.stringify(result.fills)), prior);
        assert.equal(result.pendingSwap, !failed);
        assert.equal(result.failedFills?.length, Number(failed));
        if (failed) {
          const receipt = result.failedFills![0];
          assert.equal(receipt.quotedAt, at);
          assert.equal(receipt.timestamp, at + HOUR);
          assert.equal(receipt.reason, 'failed');
          assert.equal(units(receipt.fee), BigInt(originals.at(-1)!.fee));
        }
        return units(result.xorBalance!);
      };
      const before = prior.reduce(
        (cash, r) => cash - units(r.fee) + (r.side === 'buy' ? -units(r.input) : units(r.output)),
        CAPITAL
      );
      assert.equal(snapshot(false), before);
      assert.equal(snapshot(true), before - BigInt(originals.at(-1)!.fee));
    }
  }
}, 'split');
