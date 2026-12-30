/** Enumerate every single change from one-hour inclusion to immediate inclusion on the development calendar. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { withContinuationLedger } from './smart-continuation-ledger';
import { executionResult } from './smart-execution';
import { executionMetrics, type ExecutionRow } from './smart-execution-metrics';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { withSpeedLedger } from './smart-speed-ledger';
import { boundedMarket, calendar, CASH, HOUR, HOURS, PRIOR, validationCandidate } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

/** The index is relative to the grant. A transaction already submitted keeps its original delay. */
export function transitionClock(closes: readonly number[], firstFast: number) {
  assert(Number.isSafeInteger(firstFast) && firstFast >= 0 && firstFast <= HOURS);
  assert(closes.length === HOURS && closes[0] > 0);
  const result = new Map<number, { inclusionMinutes: 0 | 60 }>();
  for (let i = 0; i < HOURS; i++) {
    const t = closes[i];
    assert(Number.isSafeInteger(t) && t % HOUR === 0 && t === closes[0] + i * HOUR);
    result.set(t, { inclusionMinutes: i < firstFast ? 60 : 0 });
  }
  return result;
}

/** Replay the same hidden change for v22, the prior timing policy and the new sizing policy. */
export function transitionStudy() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const grants = Object.entries({ older, recent }).flatMap(([panel, market]) =>
    calendar(market)
      .filter((c) => c.phase === 0)
      .map(({ index }) => ({
        panel,
        window: boundedMarket(market, index - PRIOR, index + HOURS),
        review: launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates),
      }))
  );
  assert.equal(grants.length, 14);
  return withSpeedLedger((speed) =>
    withContinuationLedger((continuation) =>
      Array.from({ length: HOURS + 1 }, (_, firstFast) => {
        const fastExits = { speed: 0, continuation: 0 },
          missed = { ...fastExits },
          afterSwitch = { ...fastExits },
          deferredAfterSwitch = { ...fastExits };
        const rows: { speed: ExecutionRow[]; continuation: ExecutionRow[] } = { speed: [], continuation: [] };
        for (const { panel, window, review } of grants) {
          const startMs = window.timestamps[PRIOR];
          const meta = { panel, startMs, phase: 0, review: review.rejection ?? 'accepted' };
          if (review.rejection !== undefined) {
            for (const group of Object.values(rows)) group.push({ ...meta, baseline: CASH, candidate: CASH });
            continue;
          }
          const at = startMs + firstFast * HOUR;
          const production = {
            grantHours: HOURS,
            quoteMinute: 0 as const,
            byClose: transitionClock(window.timestamps.slice(PRIOR), firstFast),
          };
          const options = {
            conservativeMarks: true,
            impactLimit: BigInt(review.impactLimit),
            exitDepthPercent: 100n,
            fillSlippageBps: 50n,
            production,
          };
          const args = [window, strategy, PRIOR, PRIOR + HOURS, rates, undefined] as const;
          const baseline = executionResult(replayQuantCandidate(...args, options));
          const collect = (arm: keyof typeof rows, run: OpportunityReplay) => {
            const events: OpportunityEvent[] = [];
            const replay = run(...args, { ...options, opportunity: true, observeOpportunity: (e) => events.push(e) });
            for (const e of events) {
              if (arm === 'speed') assert.equal(e.action, 'submit');
              if (!e.score || e.at < at) continue;
              // The same quote with zero delay must actually settle. A forecast alone cannot count as an exit.
              assert(e.side === 'sell' && e.lagMs > 0);
              const sale = replay.fills.find((f) => f.side === 'sell' && f.quotedAt === e.at);
              assert.equal(sale?.timestamp, e.action === 'submit' ? e.at : undefined);
              afterSwitch[arm]++;
              if (e.action === 'wait') deferredAfterSwitch[arm]++;
              if (e.at === at) {
                fastExits[arm]++;
                if (e.action === 'wait') missed[arm]++;
              }
            }
            rows[arm].push({ ...meta, baseline, candidate: executionResult(replay) });
          };
          collect('continuation', continuation);
          collect('speed', speed);
        }
        return {
          firstFast,
          fastExits,
          missed,
          afterSwitch,
          deferredAfterSwitch,
          speed: executionMetrics(rows.speed),
          continuation: executionMetrics(rows.continuation),
        };
      })
    )
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new output file');
  writeFileSync(process.argv[2], JSON.stringify(transitionStudy(), null, 2) + '\n', { flag: 'wx' });
}
