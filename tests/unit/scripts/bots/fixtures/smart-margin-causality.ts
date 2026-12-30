/** Counterfactual receipts and truncated books on the two protocol panels. */
import assert from 'node:assert/strict';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withMarginLedger } from '../../../../../scripts/bots/smart-margin-ledger';
import type { TempoEvent } from '../../../../../scripts/bots/smart-tempo-rule';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  PRIOR,
  validationCandidate,
} from '../../../../../scripts/bots/smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from '../../../../../scripts/bots/super-smart-compare';
import { launchReview } from '../../../../../scripts/bots/super-smart-forward';

withMarginLedger((run) => {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  let accepted = 0,
    compared = 0;
  for (const market of [older, recent]) {
    for (const { index } of calendar(market).filter((g) => !g.phase)) {
      const check = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
      if (check.rejection !== undefined) continue;
      accepted++;
      const start = market.timestamps[index];
      const snapshot = (history: BidObservation[], fast: boolean, hours = HOURS) => {
        const gates: TempoEvent[] = [],
          orders: OpportunityEvent[] = [];
        run(boundedMarket(market, index - PRIOR, index + hours), strategy, PRIOR, PRIOR + hours, rates, undefined, {
          production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: fast ? 0 : 60 },
          exitDepthPercent: fast ? 100n : 50n,
          fillSlippageBps: fast ? 0n : 50n,
          impactLimit: BigInt(check.impactLimit),
          conservativeMarks: true,
          opportunity: true,
          bidObservations: history,
          observeOpportunity: (e) => orders.push(e),
          observePatience: (e) => gates.push(e),
        });
        const gate = gates.filter((e) => e.action === 'opening');
        const first = orders.find((e) => e.action === 'submit');
        return { gate, bid: first && [first.at, first.side, first.input, first.minimum, first.fee] };
      };
      const early = { headAt: start - 2 * HOUR, includedAt: start - 2 * HOUR, knownAt: start - 1, failed: false };
      const missed = { ...early, failed: true };
      const previous = snapshot([early], false);
      const failed = snapshot([missed], false);
      if (failed.gate.some((o) => 'margin' in o)) compared++;
      for (const offer of previous.gate) {
        if ('failedSamples' in offer) assert.equal(offer.failedSamples, 0);
      }
      for (const history of [[], [early], [missed]]) {
        const full = snapshot(history, false);
        assert.deepEqual(snapshot(history, true), full);
        const at = full.bid ? Number(full.bid[0]) : start + (HOURS - 1) * HOUR;
        const prefix = 1 + (at - start) / HOUR;
        assert.deepEqual(snapshot([...history, { ...missed, knownAt: at }], false, prefix), full);
        assert.deepEqual(snapshot([...history, { ...early, knownAt: at + 1 }], true, prefix), full);
      }
    }
  }
  assert.equal(accepted, 10);
  assert(compared > 0, 'Exercise at least one actual sizing comparison with a paid failure in history');
});
