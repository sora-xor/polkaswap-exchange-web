/** Exercise the temporary ledger with the CLI resolver. Alter only facts unavailable to an opening decision. */
import assert from 'node:assert/strict';
import type { QuantDecisionStress } from '@/features/bot-trading/quant-loop';
import { withRecoveryLedger } from '../../../../../scripts/bots/smart-recovery-ledger';
import type { RecoveryForecast } from '../../../../../scripts/bots/smart-recovery-rule';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import {
  boundedMarket,
  calendar,
  HOUR,
  HOURS,
  PRIOR,
  units,
  validationCandidate,
} from '../../../../../scripts/bots/smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from '../../../../../scripts/bots/super-smart-compare';
import { launchReview } from '../../../../../scripts/bots/super-smart-forward';

const { older, recent } = comparisonPanels('smart-ten-forward');
const strategy = validationCandidate('smart-v22');
const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };

withRecoveryLedger((run) => {
  let accepted = 0,
    openings = 0;
  for (const market of [older, recent]) {
    for (const { index } of calendar(market).filter((r) => !r.phase)) {
      const review = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
      if (review.rejection !== undefined) continue;
      accepted++;
      const start = market.timestamps[index];
      const impactLimit = BigInt(review.impactLimit);
      /** Change hidden execution conditions at the decision and perturb strictly later closes. */
      function replay(hours: number, depth: bigint, at?: number, stress?: QuantDecisionStress, observe = true) {
        const panel = boundedMarket(market, index - PRIOR, index + hours);
        const events: (OpportunityEvent & { recovery?: RecoveryForecast })[] = [];
        const forecasts: { at: number; forecast: RecoveryForecast }[] = [];
        const observer = observe
          ? {
              observeRecovery: (at: number, forecast: RecoveryForecast) => forecasts.push({ at, forecast }),
              observeOpportunity: (e: OpportunityEvent) => events.push(e),
            }
          : {};
        if (at !== undefined) {
          panel.xorReserves = panel.xorReserves.slice();
          panel.tokenReserves = panel.tokenReserves.slice();
          panel.closeUnits = panel.closeUnits.slice();
          panel.closes = panel.closes.slice();
          for (let i = PRIOR; i < panel.timestamps.length; i++) {
            if (panel.timestamps[i] <= at) continue;
            panel.xorReserves[i] *= 2n;
            panel.tokenReserves[i] *= 3n;
            panel.closeUnits[i] = (panel.xorReserves[i] * 10n ** 36n) / panel.tokenReserves[i];
            panel.closes[i] *= 2 / 3;
          }
        }
        const receipt = run(panel, strategy, PRIOR, PRIOR + hours, rates, undefined, {
          production: {
            grantHours: HOURS,
            quoteMinute: 0,
            inclusionMinutes: 60,
            ...(at !== undefined && stress && { byClose: new Map([[at, stress]]) }),
          },
          impactLimit,
          exitDepthPercent: depth,
          conservativeMarks: true,
          fillSlippageBps: 50n,
          opportunity: true,
          ...observer,
        });
        return { events, receipt, forecasts };
      }
      const full = replay(HOURS, 100n);
      assert.deepEqual(full.receipt, replay(HOURS, 100n, undefined, undefined, false).receipt);
      const first = full.events[0];
      assert.deepEqual(replay(HOURS, 50n).events[0], first);
      const decision = full.forecasts[0];
      if (decision) {
        assert.deepEqual(replay(1 + (decision.at - start) / HOUR, 100n).forecasts, [decision]);
        assert.deepEqual(replay(HOURS, 50n, decision.at, { failed: true }).forecasts[0], decision);
      }
      if (!first) continue;
      assert(first.recovery && first.recovery.origins >= 7 && !first.recovery.veto);
      assert(first.recovery.alternatives.some((a) => a.input === first.input));
      openings++;
      const { at } = first;
      const hours = 1 + (at - start) / HOUR;
      assert(
        first.side === 'buy' && first.lagMs === 0 && first.preferred && BigInt(first.input) <= BigInt(first.preferred)
      );
      const prefix = replay(hours, 100n);
      assert.deepEqual(prefix.events, [first]);
      assert.equal(prefix.receipt.pendingSwap, true);
      const immediate = replay(HOURS, 50n, at, { inclusionMinutes: 0 });
      assert.deepEqual(immediate.events[0], first);
      assert.equal(immediate.receipt.fills[0].timestamp, at);
      assert.equal(units(immediate.receipt.fills[0].input), BigInt(first.input));
      const failure = replay(HOURS, 50n, at, { failed: true });
      assert.deepEqual(failure.events[0], first);
      assert.equal(failure.receipt.failedFills?.[0].quotedAt, at);
      // New fees are visible before signing. A veto never emits an order or debits the wallet.
      const expensive = replay(hours, 100n, at, { feeCodec: units('0.5') });
      assert.equal(expensive.events.length, 0);
      assert(
        !expensive.receipt.pendingSwap && !expensive.receipt.fills.length && !expensive.receipt.failedFills?.length
      );
      const rival = replay(hours, 100n, at, { preQuoteCompetitors: 1 });
      if (rival.events.length) {
        assert(BigInt(rival.events[0].input) <= BigInt(first.preferred));
        assert.equal(rival.events[0].recovery?.alternatives.length, 1);
      }
    }
  }
  assert(accepted === 10 && openings > 0);
});
