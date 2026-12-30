/** Supplementary paired tests of changing latency. No clock schedule is available to the policy. */
import assert from 'node:assert/strict';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { executionResult } from './smart-execution';
import { executionMetrics, type ExecutionRow } from './smart-execution-metrics';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import { boundedMarket, calendar, CASH, HOUR, HOURS, PRIOR, validationCandidate, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

const periods = [6, 12, 24, 48, 168] as const;

/** Periodic shocks share a UTC origin. The one-off reversal is relative to each grant. */
export function latencySchedule(closes: readonly number[], period: (typeof periods)[number], invert: boolean) {
  assert(periods.includes(period) && closes.length === HOURS);
  return new Map(
    closes.map((t, i) => {
      assert(Number.isSafeInteger(t) && t % HOUR === 0 && t === closes[0] + i * HOUR);
      const clock = period === 168 ? i : t / HOUR;
      return [
        t,
        { inclusionMinutes: (Math.floor(clock / period) % 2 === 0) !== invert ? (60 as const) : (0 as const) },
      ];
    })
  );
}

/** Score each clock in both directions, preserving the rejected sessions in cash. */
export function stressClocks(run: OpportunityReplay) {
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
  return periods.flatMap((period) =>
    [false, true].map((invert) => {
      const rows: ExecutionRow[] = grants.map(({ panel, window, review }) => {
        const meta = { panel, startMs: window.timestamps[PRIOR], phase: 0, review: review.rejection ?? 'accepted' };
        if (review.rejection !== undefined) return { ...meta, baseline: CASH, candidate: CASH };
        const options = {
          conservativeMarks: true,
          impactLimit: BigInt(review.impactLimit),
          exitDepthPercent: 100n,
          fillSlippageBps: 50n,
          production: {
            grantHours: HOURS,
            quoteMinute: 0 as const,
            byClose: latencySchedule(window.timestamps.slice(PRIOR), period, invert),
          },
        };
        const args = [window, strategy, PRIOR, PRIOR + HOURS, rates, undefined] as const;
        return {
          ...meta,
          baseline: executionResult(replayQuantCandidate(...args, options)),
          candidate: executionResult(run(...args, { ...options, opportunity: true })),
        };
      });
      const metrics = executionMetrics(rows);
      const sessions = rows.map(({ startMs, review, baseline: a, candidate: b }) => ({
        start: new Date(startMs).toISOString(),
        review,
        cashDeltaXor: xor(b.cash - a.cash),
        markedDeltaXor: xor(b.marked - a.marked),
        drawdownDeltaBps: Number(b.drawdown - a.drawdown),
        failuresDelta: b.failures - a.failures,
        fillsDelta: b.fills - a.fills,
      }));
      return { period, invert, ...metrics, sessions };
    })
  );
}
