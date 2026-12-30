/** A fabricated reserve shock contracts liquidity before the signal window. No order is settled. */
import assert from 'node:assert/strict';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import type { TempoEvent, TempoReceipt } from '../../../../../scripts/bots/smart-tempo-rule';
import { withTempoLedger } from '../../../../../scripts/bots/smart-tempo-ledger';
import { comparisonPanels, smartTenForwardObservation } from '../../../../../scripts/bots/super-smart-compare';
import {
  validationCandidate,
  boundedMarket,
  calendar,
  PRIOR,
  HOURS,
  HOUR,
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

withTempoLedger((run) => {
  /** Truncate at the first decision and inject a reserve contraction far outside the signal window. */
  function decision(bound?: bigint, fillSlippageBps = 50n, tempoReceipts?: readonly TempoReceipt[]) {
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
    const gates: TempoEvent[] = [],
      events: OpportunityEvent[] = [];
    const result = run(m, strategy, PRIOR, PRIOR + 1, rates, undefined, {
      production: { grantHours: HOURS, quoteMinute: 0, inclusionMinutes: 60 },
      opportunity: true,
      ...(tempoReceipts && { tempoReceipts }),
      impactLimit,
      exitDepthPercent: 50n,
      conservativeMarks: true,
      fillSlippageBps,
      observeOpportunity: (e) => events.push(e),
      ...{ observePatience: (e: TempoEvent) => gates.push(e) },
    });
    assert(!result.fills.length && !result.failedFills?.length);
    assert.equal(!!result.pendingSwap, !!events.length);
    return { gates, events };
  }
  const base = decision(),
    limited = decision(units('1.15')),
    tooSmall = decision(units('0.9'));
  assert.deepEqual(decision(undefined, 0n), base);
  assert.deepEqual(decision(units('1.15'), 10_000n), limited);
  // Hold inclusion fixed while the receipt moves by one millisecond across the quote boundary.
  const fast = { quotedAt: start - HOUR, includedAt: start - HOUR, knownAt: start - 1 };
  const future = { quotedAt: start, includedAt: start + HOUR, knownAt: start + HOUR };
  assert.deepEqual(decision(undefined, 50n, [{ ...fast, knownAt: start }]), base);
  assert.deepEqual(decision(undefined, 50n, [{ ...fast, knownAt: start + 1 }]), base);
  assert.deepEqual(decision(undefined, 50n, [future]), base);
  const observed = decision(undefined, 50n, [fast]);
  const seen = observed.gates[0];
  assert(seen.action === 'opening' && seen.samples === 1);
  // An instant receipt aged one hour carries 24/25 of the neutral prior's mass.
  const day = 86_400_000n;
  const mass = day + (day * day) / (day + BigInt(HOUR));
  assert.equal(BigInt(seen.estimateMs), (day * BigInt(HOUR / 2) + mass - 1n) / mass);
  assert.deepEqual(observed.events, base.events);
  assert.deepEqual(decision(undefined, 50n, [fast, future]), observed);
  assert.deepEqual(decision(undefined, 50n, [fast, { ...future, includedAt: start }]), observed);
  for (const [sample, expected] of [
    [base, units('1.179921875')],
    [limited, units('1.15')],
  ] as const) {
    assert.equal(sample.gates.length, 1);
    const gate = sample.gates[0];
    assert(gate.action === 'opening' && gate.at === start);
    assert(gate.admitted);
    assert.equal(gate.samples, 0);
    assert.equal(gate.estimateMs, HOUR / 2);
    assert.equal(sample.events.length, 1);
    const order = sample.events[0];
    assert.equal(order.action, 'submit');
    assert.equal(order.at, start);
    assert.equal(order.side, 'buy');
    assert.equal(order.input, gate.input);
    assert.equal(order.minimum, gate.minimum);
    assert.equal(order.fee, gate.fee);
    assert(gate.span >= 24 && gate.limit && gate.target);
    assert.equal(BigInt(order.input), expected);
    assert(BigInt(order.input) <= BigInt(gate.limit));
    assert(BigInt(order.minimum) >= BigInt(gate.target));
  }
  const original = base.events[0],
    smaller = limited.events[0];
  assert.equal(smaller.preferred, original.preferred);
  assert(BigInt(smaller.minimum) < BigInt(original.minimum));
  assert(BigInt(limited.gates[0].limit!) < BigInt(original.input));
  assert.deepEqual(tooSmall, { gates: [], events: [] });
});
