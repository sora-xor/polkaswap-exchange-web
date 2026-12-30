/** Reprice the opening and each delayed sale using only the books and receipts visible at that decision. */
import assert from 'node:assert/strict';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withRelapseLedger } from '../../../../../scripts/bots/smart-relapse-ledger';
import { MODES } from '../../../../../scripts/bots/smart-relapse-validation';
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
withRelapseLedger((run) => {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
  const strategy = validationCandidate('smart-v22');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
  let accepted = 0,
    examined = 0;
  for (const market of [older, recent]) {
    for (const { index } of calendar(market).filter((g) => !g.phase)) {
      const check = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
      if (check.rejection !== undefined) continue;
      accepted++;
      const start = market.timestamps[index],
        end = start + (HOURS - 1) * HOUR;
      const snapshot = (
        history: BidObservation[],
        depth: bigint,
        fast: boolean,
        through = end,
        changeReceipt = false
      ) => {
        const orders: OpportunityEvent[] = [],
          decisions: TempoEvent[] = [];
        const limit = index + 1 + (through - start) / HOUR;
        const replay = (record: boolean) =>
          run(boundedMarket(market, index - PRIOR, limit), strategy, PRIOR, PRIOR + (limit - index), rates, undefined, {
            production: {
              grantHours: HOURS,
              quoteMinute: 0,
              inclusionMinutes: fast ? 0 : 60,
              ...(changeReceipt && {
                byClose: new Map([[through, { failed: true, inclusionMinutes: 0 as const, fillSlippageBps: 0n }]]),
              }),
            },
            exitDepthPercent: depth,
            fillSlippageBps: fast ? 0n : 50n,
            impactLimit: BigInt(check.impactLimit),
            conservativeMarks: true,
            opportunity: true,
            bidObservations: history,
            ...(record && {
              observeOpportunity: (e: OpportunityEvent) => orders.push(e),
              observePatience: (e: TempoEvent) => decisions.push(e),
            }),
          });
        const observed = replay(true);
        for (const e of orders) {
          if (!('calibration' in e)) continue;
          assert.equal(e.side, 'sell');
          assert(
            observed.failedFills?.some((f) => f.side === 'sell' && f.timestamp < e.at),
            'Retry before a settled failure'
          );
        }
        if (!history.length && !fast && through === end && !changeReceipt) {
          const silent = replay(false);
          assert.deepEqual(silent, observed, 'Observers changed the account result');
        }
        return {
          orders,
          decisions: decisions.filter((d) => d.action === 'opening' || d.action === 'advance'),
        };
      };
      const prefix = (trace: ReturnType<typeof snapshot>, at: number) => ({
        orders: trace.orders.filter((o) => o.at <= at),
        decisions: trace.decisions.filter((d) => d.at <= at),
      });
      const early = { headAt: start - 2 * HOUR, includedAt: start - 2 * HOUR, knownAt: start - 1, failed: false };
      const failed = { ...early, failed: true };
      const slow = { ...early, includedAt: early.headAt + HOUR };
      for (const history of [[], [early], [failed], [slow]]) {
        const delayed = snapshot(history, 50n, false);
        const first = delayed.orders.find((o) => o.action === 'submit')?.at ?? end;
        const current = prefix(delayed, first);
        assert.deepEqual(snapshot([...history, { ...early, knownAt: first + 1 }], 100n, true, first), current);
        assert.deepEqual(snapshot([...history, { ...failed, knownAt: first }], 50n, false, first, true), current);
      }
      // Preserve the visible sale book and every earlier receipt. Change only the hidden result at this hour.
      for (const depth of [50n, 100n]) {
        const trace = snapshot([], depth, false);
        const sales = trace.orders.filter((o) => o.side === 'sell');
        const openings = trace.decisions.filter((e) => e.action === 'opening');
        examined += openings.length;
        const first = openings[0];
        if (first) {
          const expected = prefix(trace, first.at);
          assert.deepEqual(snapshot([], depth, false, first.at, true), expected);
          assert.deepEqual(snapshot([], depth, true, first.at), expected);
        }
        for (const { at } of sales) {
          const expected = prefix(trace, at);
          assert.deepEqual(snapshot([], depth, false, at), expected);
          assert.deepEqual(snapshot([], depth, false, at, true), expected);
        }
      }
    }
  }
  assert.equal(accepted, 10);
  assert(examined > 0, 'Exercise opening decisions on each arm');
}, mode);
