/** Counterfactual receipts and truncated books on the two protocol panels. */
import assert from 'node:assert/strict';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withRegimeLedger } from '../../../../../scripts/bots/smart-regime-ledger';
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

withRegimeLedger((run) => {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  let accepted = 0,
    testedSales = 0,
    testedForecasts = 0,
    compared = 0,
    timed = 0,
    matched = 0;
  for (const market of [older, recent]) {
    for (const { index } of calendar(market).filter((g) => !g.phase)) {
      const check = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
      if (check.rejection !== undefined) continue;
      accepted++;
      const start = market.timestamps[index];
      // Use the same visible book and history, then cut off all later observations
      // and change the current order's still unknown receipt. Neither may change the signature.
      for (const depth of [50n, 100n]) {
        const sales = (hours: number, changeAt?: number) => {
          const gates: TempoEvent[] = [],
            orders: OpportunityEvent[] = [];
          run(boundedMarket(market, index - PRIOR, index + hours), strategy, PRIOR, PRIOR + hours, rates, undefined, {
            production: {
              grantHours: HOURS,
              quoteMinute: 0,
              inclusionMinutes: 60,
              ...(changeAt !== undefined && {
                byClose: new Map([[changeAt, { failed: true, inclusionMinutes: 0 as const, fillSlippageBps: 0n }]]),
              }),
            },
            exitDepthPercent: depth,
            fillSlippageBps: 50n,
            impactLimit: BigInt(check.impactLimit),
            conservativeMarks: true,
            opportunity: true,
            bidObservations: [],
            observeOpportunity: (e) => orders.push(e),
            observePatience: (e) => gates.push(e),
          });
          return {
            decisions: gates.filter((e) => e.action === 'advance'),
            orders: orders.filter((e) => e.side === 'sell'),
          };
        };
        const all = sales(HOURS);
        testedSales += all.orders.length;

        for (const at of new Set([...all.orders, ...all.decisions].map((e) => e.at))) {
          const hours = 1 + (at - start) / HOUR;
          const prefix = {
            orders: all.orders.filter((e) => e.at <= at),
            decisions: all.decisions.filter((e) => e.at <= at),
          };
          assert.deepEqual(sales(hours), prefix);
          assert.deepEqual(sales(hours, at), prefix);
        }
      }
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
      const shortDelay = { ...early, includedAt: early.headAt + 300_000 };
      for (const history of [[], [early], [shortDelay], [missed]]) {
        const full = snapshot(history, false);
        assert.deepEqual(snapshot(history, true), full);
        for (const decision of full.gate) {
          if ('forecast' in decision) testedForecasts++;
          if (!('confirm' in decision) && !('forecast' in decision)) continue;
          timed++;
          if ('waiting' in decision) matched++;
          // Each veto must be reproducible with the history ending at the veto itself.
          if (decision.admitted) continue;
          const cut = 1 + (decision.at - start) / HOUR;
          const partial = snapshot([...history, { ...early, knownAt: decision.at }], true, cut);
          assert.equal(partial.bid, undefined);
          assert.deepEqual(
            partial.gate,
            full.gate.filter((o) => o.at <= decision.at)
          );
        }
        const at = full.bid ? Number(full.bid[0]) : start + (HOURS - 1) * HOUR;
        const prefix = 1 + (at - start) / HOUR;
        assert.deepEqual(snapshot([...history, { ...missed, knownAt: at }], false, prefix), full);
        assert.deepEqual(snapshot([...history, { ...early, knownAt: at + 1 }], true, prefix), full);
      }
    }
  }
  assert.equal(accepted, 10);
  assert(testedSales > 0 && testedForecasts > 0, 'Exercise delayed sales and price regime forecasts');
  assert(matched > 0, 'At least one paired comparison has to be exercised');
  assert(timed > 0, 'Exercise actual confirmation');
  assert(compared > 0, 'Exercise at least one actual sizing comparison with a paid failure in history');
});
