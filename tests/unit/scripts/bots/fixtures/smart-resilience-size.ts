/** A fabricated reserve shock changes only the opening liquidity cap. No order is settled. */
import assert from 'node:assert/strict';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import type { ResilienceEvent } from '../../../../../scripts/bots/smart-resilience-rule';
import { withResilienceLedger } from '../../../../../scripts/bots/smart-resilience-ledger';
import { comparisonPanels, smartTenForwardObservation } from '../../../../../scripts/bots/super-smart-compare';
import {
  validationCandidate,
  boundedMarket,
  calendar,
  PRIOR,
  HOURS,
  units,
} from '../../../../../scripts/bots/smart-validation-replay';
import { launchReview } from '../../../../../scripts/bots/super-smart-forward';

const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };
const { recent } = comparisonPanels('smart-ten-forward');
assert.equal(recent.timestamps.at(-1), Date.UTC(2026, 11, 16, 6));
const strategy = validationCandidate('smart-v22');
const index = calendar(recent).find((g) => !g.phase)!.index;
const review = launchReview(boundedMarket(recent, index - PRIOR, index + 1), strategy, rates);
assert(review.impactLimit && !review.rejection);
const impactLimit = BigInt(review.impactLimit);
const start = recent.timestamps[index];

withResilienceLedger((run) => {
  /** Truncate at the first decision and inject a reserve contraction far outside the signal window. */
  function decision(bound?: bigint) {
    const m = boundedMarket(recent, index - PRIOR, index + 1);
    if (bound) {
      const x = m.xorReserves[PRIOR],
        t = m.tokenReserves[PRIOR];
      const net = (bound * (10n ** 20n - units(rates.swapFeePercent))) / 10n ** 20n;
      const deposit = 38n * ((net * t) / (x + net));
      const before = m.tokenReserves[0];
      const after = (deposit * before + t - 1n) / t;
      m.xorReserves[1] = (m.xorReserves[1] * after) / m.tokenReserves[1];
      m.tokenReserves[1] = after;
      m.closeUnits[1] = (m.xorReserves[1] * 10n ** 36n) / after;
      m.closes[1] = Number(m.closeUnits[1]) / 1e36;
    }
    const gates: ResilienceEvent[] = [],
      events: OpportunityEvent[] = [];
    const result = run(m, strategy, PRIOR, PRIOR + 1, rates, undefined, {
      production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
      opportunity: true,
      impactLimit,
      exitDepthPercent: 50n,
      conservativeMarks: true,
      fillSlippageBps: 50n,
      observeOpportunity: (e) => events.push(e),
      ...{ observePatience: (e: ResilienceEvent) => gates.push(e) },
    });
    assert(!result.fills.length && !result.failedFills?.length);
    assert.equal(!!result.pendingSwap, !!events.length);
    return { gates, events };
  }
  const base = decision(),
    limited = decision(units('1.15')),
    tooSmall = decision(units('0.9'));
  const original = base.events[0],
    smaller = limited.events[0];
  assert.equal(original.at, start);
  assert.equal(smaller.at, start);
  assert.equal(BigInt(original.input), units('1.179921875'));
  assert.equal(smaller.preferred, original.preferred);
  assert.equal(BigInt(smaller.input), units('1.15'));
  assert(BigInt(smaller.minimum) < BigInt(original.minimum));
  const gate = limited.gates[0];
  assert(gate.action === 'opening' && gate.span >= 24 && gate.minimum === smaller.minimum);
  assert(BigInt(smaller.input) <= BigInt(gate.limit!) && BigInt(gate.limit!) < BigInt(original.input));
  assert(BigInt(smaller.minimum) >= BigInt(gate.target!));
  assert.deepEqual(tooSmall, { gates: [], events: [] });
});
