/** Supplementary post-score stress. Run node --import tsx scripts/bots/smart-opening-depth.ts NEW_FILE.csv */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { replayQuantCandidate, type QuantMarket } from '@/features/bot-trading/quant-loop';
import { executionResult } from './smart-execution';
import { withOpeningLedger } from './smart-opening-ledger';
import type { OpportunityEvent } from './smart-opportunity-rule';
import { withSpeedLedger } from './smart-speed-ledger';
import { boundedMarket, calendar, CASH, HOURS, PRIOR, validationCandidate, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';
import { launchReview } from './super-smart-forward';

/** Apply a proportional withdrawal to executable books only. Keep pre-review history fixed and derive closes from the rounded books. */
export function visibleDepth(window: QuantMarket, depth: number): QuantMarket {
  assert(Number.isInteger(depth) && depth >= 10 && depth <= 100);
  assert(window.timestamps.length === PRIOR + HOURS);
  const reduce = (reserves: bigint[]) => {
    assert(reserves.length === window.timestamps.length);
    return reserves.map((v, i) => {
      const value = i < PRIOR ? v : (v * BigInt(depth)) / 100n;
      assert(value > 0n);
      return value;
    });
  };
  const xorReserves = reduce(window.xorReserves);
  const tokenReserves = reduce(window.tokenReserves);
  const closeUnits = window.closeUnits.map((price, i) =>
    i < PRIOR ? price : (xorReserves[i] * 10n ** 36n) / tokenReserves[i]
  );
  return { ...window, xorReserves, tokenReserves, closeUnits };
}

/** Pair every first submission and terminal outcome, with the same pre-shock approval in each arm. */
export function depthStudy() {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const rows = [
    'startUtc,depth,scenario,arm,review,firstMs,principalXor,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending',
  ];
  withOpeningLedger((opening) =>
    withSpeedLedger((speed) => {
      for (const market of [older, recent]) {
        for (const { index } of calendar(market).filter((r) => !r.phase)) {
          const review = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
          const start = new Date(market.timestamps[index]).toISOString();
          const window = boundedMarket(market, index - PRIOR, index + HOURS);
          for (let depth = 10; depth <= 100; depth++) {
            const book = visibleDepth(window, depth);
            for (const [name, inclusionMinutes, exitDepthPercent] of [
              ['direct', 0, 100n],
              ['half', 0, 50n],
              ['delay', 60, 100n],
              ['delayHalf', 60, 50n],
            ] as const) {
              for (const arm of ['control', 'speed', 'opening'] as const) {
                let first: OpportunityEvent | undefined;
                let result = CASH;
                if (review.rejection === undefined) {
                  const options = {
                    production: { grantHours: HOURS, quoteMinute: 0 as const, inclusionMinutes },
                    impactLimit: BigInt(review.impactLimit),
                    exitDepthPercent,
                    fillSlippageBps: 50n,
                    conservativeMarks: true,
                  };
                  const args = [book, strategy, PRIOR, PRIOR + HOURS, rates, undefined] as const;
                  const observeOpportunity = (e: OpportunityEvent) => {
                    assert.equal(e.action, 'submit');
                    first ??= e;
                  };
                  const replay =
                    arm === 'control'
                      ? replayQuantCandidate(...args, options)
                      : (arm === 'speed' ? speed : opening)(...args, {
                          ...options,
                          opportunity: true,
                          observeOpportunity,
                        });
                  result = executionResult(replay);
                  if (arm !== 'control') {
                    assert.equal(!!first, !!(result.fills || result.failures || result.pending));
                    if (first)
                      assert(first.side === 'buy' && first.preferred && BigInt(first.input) <= BigInt(first.preferred));
                  }
                }
                rows.push(
                  [
                    start,
                    depth,
                    name,
                    arm,
                    review.rejection ?? 'accepted',
                    first?.at ?? '',
                    first ? xor(BigInt(first.input)) : '',
                    xor(result.cash),
                    xor(result.marked),
                    xor(result.fees),
                    result.drawdown,
                    result.fills,
                    result.losses,
                    result.unsold,
                    result.failures,
                    result.pending,
                  ].join(',')
                );
              }
            }
          }
        }
      }
    })
  );
  assert.equal(rows.length, 1 + 14 * 91 * 4 * 3);
  return rows.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new CSV file');
  writeFileSync(process.argv[2], depthStudy(), { flag: 'wx' });
}
