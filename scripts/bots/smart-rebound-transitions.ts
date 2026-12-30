/** Recompute every speed-change schedule against v22, pairing with the frozen prior study. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { executionResult } from './smart-execution';
import { executionMetrics, type ExecutionRow } from './smart-execution-metrics';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { transitionClock, type transitionStudy } from './smart-speed-switch';
import { boundedMarket, calendar, CASH, HOUR, HOURS, PRIOR, validationCandidate } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

/** Keep information about the switch inside the simulator until orders have been decided. */
export function reboundTransitions(run: OpportunityReplay) {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const prior: ReturnType<typeof transitionStudy> = JSON.parse(
    readFileSync('docs/reports/smart-speed/transitions.json', 'utf8')
  );
  assert.equal(prior.length, HOURS + 1);
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const grants = Object.entries({ older, recent }).flatMap(([panel, market]) =>
    calendar(market)
      .filter((c) => !c.phase)
      .map(({ index }) => ({
        panel,
        rebound: boundedMarket(market, index - PRIOR, index + HOURS),
        review: launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates),
      }))
  );
  assert.equal(grants.length, 14);
  return prior.map((previous, firstFast) => {
    assert.equal(previous.firstFast, firstFast);
    let fastExits = 0,
      afterSwitch = 0,
      missed = 0,
      deferred = 0;
    const rows: ExecutionRow[] = grants.map(({ panel, rebound, review }) => {
      const startMs = rebound.timestamps[PRIOR];
      const meta = { panel, startMs, phase: 0, review: review.rejection ?? 'accepted' };
      if (review.rejection !== undefined) return { ...meta, baseline: CASH, candidate: CASH };
      const options = {
        conservativeMarks: true,
        impactLimit: BigInt(review.impactLimit),
        exitDepthPercent: 100n,
        fillSlippageBps: 50n,
        production: {
          grantHours: HOURS,
          quoteMinute: 0 as const,
          byClose: transitionClock(rebound.timestamps.slice(PRIOR), firstFast),
        },
      };
      const args = [rebound, strategy, PRIOR, PRIOR + HOURS, rates, undefined] as const;
      const baseline = executionResult(replayQuantCandidate(...args, options));
      const events: OpportunityEvent[] = [];
      const replay = run(...args, { ...options, opportunity: true, observeOpportunity: (e) => events.push(e) });
      const at = startMs + firstFast * HOUR;
      for (const e of events) {
        if (!e.score || e.at < at) continue;
        assert(e.side === 'sell' && e.lagMs > 0);
        if (e.action === 'wait') {
          deferred++;
          if (e.at === at) missed++;
        }
        const sale = replay.fills.find((f) => f.side === 'sell' && f.quotedAt === e.at);
        assert.equal(sale?.timestamp, e.action === 'submit' ? e.at : undefined);
        afterSwitch++;
        if (e.at === at) fastExits++;
      }
      // This study can defer a scored, fully funded sale. Every other order must still submit.
      for (const e of events)
        if (e.action === 'wait') {
          assert(e.side === 'sell' && e.score && 'rebound' in e && e.rebound);
          assert(![...replay.fills, ...(replay.failedFills ?? [])].some((f) => f.quotedAt === e.at));
        }
      return { ...meta, baseline, candidate: executionResult(replay) };
    });
    const opening = executionMetrics(rows);
    assert.deepEqual(opening.baseline, previous.speed.baseline);
    return {
      firstFast,
      fastExits: { opening: fastExits, speed: previous.fastExits.speed },
      missed: { opening: missed, speed: previous.missed.speed },
      afterSwitch: { opening: afterSwitch, speed: previous.afterSwitch.speed },
      deferredAfterSwitch: { opening: deferred, speed: previous.deferredAfterSwitch.speed },
      opening,
      speed: previous.speed,
    };
  });
}
