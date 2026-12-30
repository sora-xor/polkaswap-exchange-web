/** Check every eligible delayed retry on both development calendars. The known
 * grant length stays fixed as the market suffix is removed at a decision.
 */
import assert from 'node:assert/strict';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withRevisitLedger } from '../../../../../scripts/bots/smart-revisit-ledger';
import type { revisitSale } from '../../../../../scripts/bots/smart-revisit-rule';
import { MODES } from '../../../../../scripts/bots/smart-revisit-validation';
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

type Decision = OpportunityEvent & { calibration?: ReturnType<typeof revisitSale> };
const mode = MODES.find((m) => m === process.argv[2]);
assert(mode);
withRevisitLedger((run) => {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  const covered = new Set<bigint>();
  let accepted = 0;
  for (const market of [older, recent]) {
    for (const { index } of calendar(market)) {
      const check = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
      if (check.rejection !== undefined) continue;
      accepted++;
      const start = market.timestamps[index];
      const expiresAt = start + HOURS * HOUR;
      for (const depth of [50n, 100n]) {
        const prefix = (through: number, change = false, silent = false) => {
          const orders: Decision[] = [];
          const end = index + 1 + (through - start) / HOUR;
          const result = run(
            boundedMarket(market, index - PRIOR, end),
            strategy,
            PRIOR,
            PRIOR + end - index,
            rates,
            undefined,
            {
              production: {
                grantHours: HOURS,
                quoteMinute: 0,
                inclusionMinutes: 60,
                ...(change && {
                  byClose: new Map([[through, { failed: true, inclusionMinutes: 0 as const, fillSlippageBps: 0n }]]),
                }),
              },
              exitDepthPercent: depth,
              fillSlippageBps: 50n,
              impactLimit: BigInt(check.impactLimit),
              conservativeMarks: true,
              opportunity: true,
              bidObservations: [],
              ...(!silent && { observeOpportunity: (e: OpportunityEvent) => orders.push(e) }),
            }
          );
          return { orders, result };
        };
        const whole = prefix(expiresAt - HOUR);
        const eligible = whole.orders.filter((e) => e.calibration);
        if (!eligible.length) continue;
        covered.add(depth);
        assert.deepEqual(prefix(expiresAt - HOUR, false, true).result, whole.result, 'Observer affected the ledger');
        for (const e of eligible) {
          assert.equal(e.side, 'sell');
          assert(whole.result.failedFills?.some((r) => r.side === 'sell' && r.timestamp < e.at));
          assert.equal(e.calibration!.forecast.remainingMs, expiresAt - e.at);
          const expected = whole.orders.filter((order) => order.at <= e.at);
          assert.deepEqual(prefix(e.at).orders, expected, 'Forecast depended on future reserves');
          assert.deepEqual(prefix(e.at, true).orders, expected, 'Hidden receipt affected the signing decision');
        }
      }
    }
  }
  assert.equal(accepted, 117);
  assert.deepEqual(covered, new Set([50n, 100n]));
}, mode);
