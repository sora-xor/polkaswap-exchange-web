/** Prefix and counterfactual checks for one grant at a time using only the fixed development panels. */
import assert from 'node:assert/strict';
import type { QuantDecisionStress, QuantReplay } from '@/features/bot-trading/quant-loop';
import type { OpportunityReplay } from '../../../../../scripts/bots/smart-opportunity-ledger';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withPatienceLedger } from '../../../../../scripts/bots/smart-patience-ledger';
import type { PatienceEvent } from '../../../../../scripts/bots/smart-patience-rule';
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
assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
const strategy = validationCandidate('smart-v22');
const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };

type Overrides = {
  engine?: OpportunityReplay;
  hours?: number;
  immediate?: boolean;
  silent?: boolean;
  at?: number;
  stress?: QuantDecisionStress;
  changeAfter?: number;
};

/** Compare all signed terms of a first bid without depending on the policy's diagnostic annotations. */
function firstBid(events: OpportunityEvent[]) {
  const event = events.find((e) => e.action === 'submit');
  if (!event) return;
  const { at, input, minimum, fee, side, lagMs } = event;
  assert(side === 'buy' && lagMs === 0 && BigInt(minimum) > 0n && BigInt(input) > 0n);
  return { at, input, minimum, fee, side, lagMs };
}

/** Pending swaps have no financial effects until the actual receipt. */
function settledBefore(receipt: QuantReplay, at: number) {
  return {
    fills: receipt.fills.filter((f) => f.timestamp < at),
    failed: receipt.failedFills?.filter((f) => f.timestamp < at),
  };
}

withPatienceLedger((run, native) => {
  let accepted = 0,
    openings = 0,
    sales = 0,
    staleBuys = 0;
  for (const market of [older, recent]) {
    for (const { index } of calendar(market).filter((r) => !r.phase)) {
      const review = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
      if (review.rejection !== undefined) continue;
      accepted++;
      const start = market.timestamps[index];
      const impactLimit = BigInt(review.impactLimit);
      for (const depth of [100n, 50n]) {
        /** Keep expiry fixed when shortening the archive. Only a later observation can reveal a receipt. */
        function replay({
          engine = run,
          hours = HOURS,
          immediate = false,
          silent = false,
          at,
          stress,
          changeAfter,
        }: Overrides = {}) {
          const panel = boundedMarket(market, index - PRIOR, index + hours);
          if (changeAfter !== undefined) {
            for (let i = PRIOR; i < panel.timestamps.length; i++) {
              if (panel.timestamps[i] <= changeAfter) continue;
              panel.xorReserves[i] *= 2n;
              panel.tokenReserves[i] *= 3n;
              panel.closeUnits[i] = (panel.xorReserves[i] * 10n ** 36n) / panel.tokenReserves[i];
              // This approximate ranking-only series never supplies a token amount.
              panel.closes[i] = Number(panel.closeUnits[i]) / 1e36;
            }
          }
          const events: OpportunityEvent[] = [];
          const gates: PatienceEvent[] = [];
          const receipt = engine(panel, strategy, PRIOR, PRIOR + hours, rates, undefined, {
            production: {
              grantHours: HOURS,
              quoteMinute: 0,
              inclusionMinutes: immediate ? 0 : 60,
              ...(at !== undefined && stress && { byClose: new Map([[at, stress]]) }),
            },
            impactLimit,
            exitDepthPercent: depth,
            conservativeMarks: true,
            fillSlippageBps: 50n,
            opportunity: true,
            ...(!silent && {
              observeOpportunity: (event: OpportunityEvent) => events.push(structuredClone(event)),
              observePatience: (event: PatienceEvent) => gates.push(structuredClone(event)),
            }),
          });
          return { events, gates, receipt };
        }

        const full = replay();
        assert.deepEqual(full.receipt, replay({ silent: true }).receipt);
        const baseline = replay({ engine: native });
        assert.deepEqual(baseline.receipt, replay({ engine: native, silent: true }).receipt);
        const fast = replay({ immediate: true });
        assert.deepEqual(fast.receipt, replay({ engine: native, immediate: true }).receipt);
        const first = firstBid(full.events);
        assert.deepEqual(first, firstBid(baseline.events));
        assert.deepEqual(first, firstBid(fast.events));
        if (!first) continue;
        openings++;
        const openingHours = 1 + (first.at - start) / HOUR;
        const expensive = replay({ hours: openingHours, at: first.at, stress: { feeCodec: units('2') } });
        assert(!firstBid(expensive.events) && !expensive.receipt.pendingSwap);
        assert(!expensive.receipt.fills.length && !expensive.receipt.failedFills?.length);
        const forced = replay({ at: first.at, stress: { failed: true } });
        assert.deepEqual(firstBid(forced.events), first);
        assert.equal(forced.receipt.failedFills?.[0]?.reason, 'failed');
        assert.equal(forced.events.filter((e) => e.action === 'submit').length, 1);
        assert.equal(forced.receipt.failedFeesXor, rates.networkFeeXor);
        assert.equal(forced.gates.length, 1);
        assert(
          forced.gates[0].action === 'recovery' && !forced.gates[0].admitted && forced.gates[0].at === first.at + HOUR
        );

        const openingFailure = full.receipt.failedFills?.find((f) => f.quotedAt === first.at);
        if (openingFailure) {
          staleBuys++;
          assert.equal(openingFailure.reason, 'slippage');
          assert(
            full.gates[0]?.action === 'recovery' &&
              full.gates[0].admitted &&
              full.gates[0].at === openingFailure.timestamp
          );
          const untilFill = full.receipt.fills[0]?.quotedAt ?? Infinity;
          const bids = full.events.filter((e) => e.side === 'buy' && e.action === 'submit' && e.at <= untilFill);
          assert(bids.length === 1 || bids.length === 2);
          if (bids[1]) {
            assert(bids[1].at > openingFailure.timestamp);
            assert(BigInt(bids[1].input) + BigInt(bids[1].fee) <= BigInt(first.input));
            assert(BigInt(bids[1].minimum) >= BigInt(first.minimum));
          }
        }

        for (const gate of full.gates) {
          if (gate.action === 'recovery') continue;
          const { at } = gate;
          const order = full.events.find((e) => e.at === at && e.action === 'submit');
          assert.equal(gate.admitted, !!order);
          assert.equal(gate.lagMs, HOUR);
          if (order) {
            assert.equal(order.input, gate.input);
            assert.equal(order.minimum, gate.minimum);
            assert.equal(order.fee, gate.fee);
            assert(gate.prior);
            const a = BigInt(gate.prior),
              b = BigInt(gate.minimum),
              low = a < b ? a : b;
            assert((a + b - 2n * low) * 200n <= low);
          }
          const hours = 1 + (at - start) / HOUR;
          if (gate.action === 'advance' && gate.admitted) {
            // A missing or differently priced fee at the previous close breaks confirmation.
            assert(
              gate.floor &&
                gate.target &&
                BigInt(gate.minimum) > BigInt(gate.floor) &&
                BigInt(gate.minimum) < BigInt(gate.target)
            );
            for (const stress of [{ skip: true }, { sellFeeCodec: BigInt(gate.fee) + 1n }]) {
              const broken = replay({ hours, at: at - HOUR, stress });
              assert(!broken.events.some((e) => e.at === at));
              assert(!broken.receipt.pendingSwap);
            }
          }
          if (!gate.admitted) {
            // An absent order is also a decision. Changing its hypothetical receipt must not undo the veto.
            const hidden = replay({ hours, at, stress: { inclusionMinutes: 0, failed: true } });
            const prefix = full.gates.filter((e) => e.at <= at);
            assert.deepEqual(hidden.gates, prefix);
            assert(!hidden.receipt.pendingSwap);
            assert.deepEqual(
              replay({ changeAfter: at }).gates.filter((e) => e.at <= at),
              prefix
            );
          }
        }

        let lastSubmission = 0;
        for (const [i, event] of full.events.entries()) {
          const { at, action, side } = event;
          assert(at > (full.events[i - 1]?.at ?? 0));
          assert(!lastSubmission || at > lastSubmission + HOUR);
          assert.equal(event.lagMs, lastSubmission ? HOUR : 0);
          if (action === 'submit') {
            lastSubmission = at;
            if (side === 'sell') sales++;
          }
          const hours = 1 + (at - start) / HOUR;
          const decisions = full.events.slice(0, i + 1);
          const settled = settledBefore(full.receipt, at);
          const prefix = replay({ hours });
          assert.deepEqual(prefix.events, decisions);
          assert.deepEqual(
            prefix.gates,
            full.gates.filter((e) => e.at <= at)
          );
          assert.equal(prefix.receipt.pendingSwap, action === 'submit');
          assert.deepEqual({ fills: prefix.receipt.fills, failed: prefix.receipt.failedFills }, settled);

          const future = replay({ changeAfter: at });
          assert.deepEqual(
            future.gates.filter((e) => e.at <= at),
            prefix.gates
          );
          assert.deepEqual(
            future.events.filter((e) => e.at <= at),
            decisions
          );
          const changed = replay({ hours, at, stress: { failed: true, competitors: 1, inclusionMinutes: 0 } });
          assert.deepEqual(changed.events, decisions);
          assert.deepEqual(settledBefore(changed.receipt, at), settled);
          assert.equal(changed.receipt.pendingSwap, false);
          assert.equal(
            changed.receipt.failedFills?.length,
            (settled.failed?.length ?? 0) + Number(action === 'submit')
          );
          if (action === 'submit') {
            const failure = changed.receipt.failedFills?.at(-1);
            assert(
              failure?.quotedAt === at &&
                failure.timestamp === at &&
                failure.side === side &&
                failure.reason === 'failed'
            );
            assert.equal(units(failure.fee), BigInt(event.fee));
          }

          const stale = replay({ hours, at, stress: { stale: true } });
          assert.deepEqual(stale.events, decisions.slice(0, -1));
          assert.deepEqual({ fills: stale.receipt.fills, failed: stale.receipt.failedFills }, settled);
          assert(!stale.receipt.pendingSwap);
        }
      }
    }
  }
  assert(accepted === 10 && openings > 0 && sales > 0 && staleBuys > 0);
});
