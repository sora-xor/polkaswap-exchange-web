/** A fabricated post-launch book exercises retry branches independent of any measured return. */
import assert from 'node:assert/strict';
import type { OpportunityEvent } from '../../../../../scripts/bots/smart-opportunity-rule';
import type { PatienceEvent } from '../../../../../scripts/bots/smart-patience-rule';
import { withPatienceLedger } from '../../../../../scripts/bots/smart-patience-ledger';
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

withPatienceLedger((run, native) => {
  /** The first bid goes stale. The new book moves sharply and then offers two matching receipts. */
  function execute(fault: 'none' | 'pending' | 'stale' | 'forced' | 'competition' | 'baseline') {
    const length = fault === 'pending' ? 4 : 36;
    const m = boundedMarket(recent, index - PRIOR, index + length);
    for (let i = 1; i < length; i++) {
      const j = PRIOR + i;
      const percent = i === 1 ? 99n : i === 4 && fault === 'stale' ? 120n : i < 24 ? 150n : 80n;
      m.xorReserves[j] = m.xorReserves[PRIOR];
      m.tokenReserves[j] = (m.tokenReserves[PRIOR] * percent) / 100n;
      m.closeUnits[j] = (m.xorReserves[j] * 10n ** 36n) / m.tokenReserves[j];
      m.closes[j] = Number(m.closeUnits[j]) / 1e36;
    }
    const gates: PatienceEvent[] = [],
      events: OpportunityEvent[] = [];
    const stress =
      fault === 'forced' ? { failed: true } : fault === 'competition' ? { preQuoteCompetitors: 1 } : undefined;
    const engine = fault === 'baseline' ? native : run;
    const receipt = engine(m, strategy, PRIOR, PRIOR + length, rates, undefined, {
      production: {
        grantHours: HOURS,
        quoteMinute: 0,
        inclusionMinutes: 60,
        ...(stress && { byClose: new Map([[start + 3 * HOUR, stress]]) }),
      },
      impactLimit,
      exitDepthPercent: 100n,
      conservativeMarks: true,
      fillSlippageBps: 50n,
      opportunity: true,
      observeOpportunity: (e) => events.push(e),
      ...{ observePatience: (e: PatienceEvent) => gates.push(e) },
    });
    return { receipt, events, gates };
  }
  const base = execute('baseline');
  assert.equal(base.events.length, 1);
  const { events, receipt, gates } = execute('none');
  assert.deepEqual(
    events.map((r) => r.side),
    ['buy', 'buy', 'sell']
  );
  assert.deepEqual(
    gates.filter((g) => g.action === 'retry').map((g) => g.admitted),
    [false, true]
  );
  const [first, retry] = events;
  assert(first.at === start && retry.at === start + 3 * HOUR);
  assert(BigInt(retry.input) + BigInt(retry.fee) <= BigInt(first.input));
  assert(BigInt(retry.minimum) >= BigInt(first.minimum));
  const [buy, sell] = receipt.fills;
  const paid = BigInt(first.fee) + units(buy.fee) + units(sell.fee);
  assert.equal(units(receipt.failedFeesXor!), BigInt(first.fee));
  assert.equal(units(sell.roundTripNetXor!), units(sell.output) - units(buy.input) - paid);
  const pending = execute('pending');
  assert.deepEqual(pending.events, events.slice(0, 2));
  assert(pending.receipt.pendingSwap && !pending.receipt.fills.length && pending.receipt.failedSwaps === 1);
  const competitive = execute('competition');
  assert(!competitive.events.some((e) => e.at === retry.at));
  for (const fault of ['forced', 'stale'] as const) {
    const failed = execute(fault);
    assert.deepEqual(failed.events, events.slice(0, 2));
    assert.equal(failed.receipt.failedSwaps, 2);
    assert.equal(failed.receipt.trades, 0);
    assert.equal(units(failed.receipt.failedFeesXor!), BigInt(first.fee) + BigInt(retry.fee));
  }
});
