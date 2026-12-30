/** Prefix and counterfactual checks for one grant at a time using only the fixed development panels. */
import assert from 'node:assert/strict';
import type { QuantDecisionStress, QuantReplay } from '@/features/bot-trading/quant-loop';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import { withTempoLedger } from '../../../../../scripts/bots/smart-tempo-ledger';
import type { TempoEvent, TempoReceipt } from '../../../../../scripts/bots/smart-tempo-rule';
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
  hours?: number;
  immediate?: boolean;
  fillSlippageBps?: bigint;
  silent?: boolean;
  at?: number;
  stress?: QuantDecisionStress;
  changeAfter?: number;
  tempoReceipts?: readonly TempoReceipt[];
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

withTempoLedger((run) => {
  let openings = 0,
    sales = 0;
  for (const market of [older, recent]) {
    for (const { index } of calendar(market).filter((r) => !r.phase)) {
      const review = launchReview(boundedMarket(market, index - PRIOR, index + 1), strategy, rates);
      if (review.rejection !== undefined) continue;
      const start = market.timestamps[index];
      const impactLimit = BigInt(review.impactLimit);
      for (const depth of [100n, 50n]) {
        /** Keep expiry fixed when shortening the archive. Only a later observation can reveal a receipt. */
        function replay({
          hours = HOURS,
          immediate = false,
          fillSlippageBps = 50n,
          silent = false,
          at,
          stress,
          changeAfter,
          tempoReceipts,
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
          const gates: TempoEvent[] = [];
          const receipt = run(panel, strategy, PRIOR, PRIOR + hours, rates, undefined, {
            production: {
              grantHours: HOURS,
              quoteMinute: 0,
              inclusionMinutes: immediate ? 0 : 60,
              ...(at !== undefined && stress && { byClose: new Map([[at, stress]]) }),
            },
            impactLimit,
            exitDepthPercent: depth,
            conservativeMarks: true,
            fillSlippageBps,
            opportunity: true,
            ...(tempoReceipts && { tempoReceipts }),
            ...(!silent && {
              observeOpportunity: (event: OpportunityEvent) => events.push(structuredClone(event)),
              observePatience: (event: TempoEvent) => gates.push(structuredClone(event)),
            }),
          });
          return { events, gates, receipt };
        }

        const full = replay();
        assert.deepEqual(full.receipt, replay({ silent: true }).receipt);
        const fast = replay({ immediate: true });
        assert.deepEqual(fast.receipt, replay({ immediate: true, silent: true }).receipt);
        const first = firstBid(full.events);
        assert.deepEqual(first, firstBid(fast.events));
        // Only the signed quote haircut is known before the first receipt. Include earlier deferrals.
        const throughOpening = (e: TempoEvent) => e.at <= (first?.at ?? Infinity) && e.action !== 'recovery';
        const beforeReceipt = full.gates.filter(throughOpening);
        assert.deepEqual(beforeReceipt, fast.gates.filter(throughOpening));
        const hours = first ? 1 + (first.at - start) / HOUR : HOURS;
        const noSlip = replay({ hours, fillSlippageBps: 0n });
        assert.deepEqual(firstBid(noSlip.events), first);
        assert.deepEqual(noSlip.gates, beforeReceipt);
        // A receipt learned at the decision or beyond its prefix is still unknown.
        const atQuote = first?.at ?? start + (HOURS - 1) * HOUR;
        const unseen = replay({
          hours,
          tempoReceipts: [
            { quotedAt: atQuote - HOUR, includedAt: atQuote - HOUR, knownAt: atQuote },
            { quotedAt: atQuote, includedAt: atQuote + HOUR, knownAt: atQuote + HOUR },
          ],
        });
        assert.deepEqual(firstBid(unseen.events), first);
        assert.deepEqual(unseen.gates, beforeReceipt);
        if (first) {
          openings++;
          const adverse = replay({ hours, at: first.at, stress: { inclusionMinutes: 0, fillSlippageBps: 10_000n } });
          assert.deepEqual(firstBid(adverse.events), first);
          assert.deepEqual(adverse.gates.filter(throughOpening), beforeReceipt);
          assert.equal(adverse.receipt.failedFills?.[0]?.reason, 'slippage');
          assert.equal(adverse.receipt.failedFills?.[0]?.quotedAt, first.at);
        }

        for (const gate of full.gates) {
          const { at } = gate;
          if (gate.action === 'recovery') {
            assert(full.receipt.failedFills?.some((f) => f.timestamp === at && f.side === 'buy'));
            continue;
          }
          if (gate.action === 'opening') {
            assert.equal(gate.samples, 0);
            assert.equal(gate.estimateMs, HOUR / 2);
            assert(gate.target);
            const quote = BigInt(gate.minimum),
              target = BigInt(gate.target);
            const improvement = quote > target ? (BigInt(gate.input) * (quote - target)) / quote : 0n;
            const surprise = BigInt(gate.surprise);
            assert.equal(BigInt(gate.credit), surprise < improvement ? surprise : improvement);
            const delay = BigInt(gate.estimateMs);
            const threshold = BigInt(gate.fee) * BigInt(HOUR) + BigInt(gate.credit) * (BigInt(HOUR) - delay);
            assert.equal(gate.admitted, surprise * delay <= threshold);
          }
          const order = full.events.find((e) => e.at === at && e.action === 'submit');
          assert.equal(gate.admitted, !!order);
          if (order) {
            assert.equal(order.input, gate.input);
            assert.equal(order.minimum, gate.minimum);
            assert.equal(order.fee, gate.fee);
            if (gate.action === 'opening') {
              assert.equal(order.side, 'buy');
              assert(gate.limit && BigInt(order.input) <= BigInt(gate.limit));
              assert(gate.span >= 24 && gate.target && BigInt(gate.target) > 0n);
            }
            if (gate.action === 'advance') {
              assert.equal(order.side, 'sell');
              assert(gate.floor && BigInt(gate.minimum) > BigInt(gate.floor));
            }
            continue;
          }

          // Replacing an unobserved outcome must not undo a veto.
          const hours = 1 + (at - start) / HOUR;
          const hidden = replay({ hours, at, stress: { inclusionMinutes: 0, failed: true, fillSlippageBps: 0n } });
          const prefix = full.gates.filter((e) => e.at <= at);
          assert.deepEqual(hidden.gates, prefix);
          assert.deepEqual(
            hidden.events,
            full.events.filter((e) => e.at <= at)
          );
          assert(!hidden.receipt.pendingSwap);
          assert.deepEqual(
            replay({ changeAfter: at }).gates.filter((e) => e.at <= at),
            prefix
          );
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
          // A forced immediate failure can emit its own recovery event at the quote time.
          assert.deepEqual(
            changed.gates.filter((e) => e.at !== at || e.action !== 'recovery'),
            prefix.gates
          );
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
  assert(openings > 0 && sales > 0);
});
