/** Check opening decisions against truncated development books and undisclosed receipts. */
import assert from 'node:assert/strict';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withRecheckLedger } from '../../../../../scripts/bots/smart-recheck-ledger';
import { MODES } from '../../../../../scripts/bots/smart-recheck-validation';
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

const mode = MODES.find((m) => m === process.argv[2]);
assert(mode);
withRecheckLedger((run) => {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  let accepted = 0,
    plans = 0;
  for (const market of [older, recent]) {
    for (const { index } of calendar(market).filter((g) => !g.phase)) {
      const check = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
      if (check.rejection !== undefined) continue;
      accepted++;
      const start = market.timestamps[index];
      // Market length, actual inclusion time, eventual slippage and sale depth are hidden at first submission.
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
        const order = orders.find((e) => e.action === 'submit');
        const decisions = gates.filter((e) => e.action === 'opening' && (!order || e.at <= order.at));
        return { decisions, order };
      };
      const early = { headAt: start - 2 * HOUR, includedAt: start - 2 * HOUR, knownAt: start - 1, failed: false };
      const missed = { ...early, failed: true };
      const slow = { ...early, includedAt: early.headAt + HOUR };
      for (const history of [[], [early], [slow], [missed]]) {
        const full = snapshot(history, false);
        assert.deepEqual(snapshot(history, true), full);
        // Include both ends of each type of timing decision, including rejected confirmations.
        const times = new Set([full.order?.at ?? start + (HOURS - 1) * HOUR]);
        const seen = new Map<string, number>();
        for (const d of full.decisions) {
          if (!('timing' in d) || !d.timing) continue;
          assert(typeof d.timing === 'object' && 'action' in d.timing && typeof d.timing.action === 'string');
          const action = d.timing.action;
          assert(['now', 'watch', 'confirmed', 'pass'].includes(action));
          if (!seen.has(action)) times.add(d.at);
          seen.set(action, d.at);
          plans++;
        }
        for (const at of seen.values()) times.add(at);
        for (const at of times) {
          const hours = 1 + (at - start) / HOUR;
          const prefix = {
            decisions: full.decisions.filter((d) => d.at <= at),
            order: full.order?.at === at ? full.order : undefined,
          };
          assert.deepEqual(snapshot([...history, { ...missed, knownAt: at }], false, hours), prefix);
          assert.deepEqual(snapshot([...history, { ...early, knownAt: at + 1 }], true, hours), prefix);
        }
      }
    }
  }
  assert.equal(accepted, 10);
  assert(plans > 0, 'Exercise the entry model on at least one decision');
}, mode);
