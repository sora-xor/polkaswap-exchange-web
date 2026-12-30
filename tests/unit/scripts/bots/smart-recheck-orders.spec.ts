// @vitest-environment node
/** Compare the archived timing chain to actual submissions, independently of the decision code. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import type { OpportunityEvent } from '../../../../scripts/bots/smart-opportunity-rule';
import type { recheckEntry } from '../../../../scripts/bots/smart-recheck-rule';
import { MODES } from '../../../../scripts/bots/smart-recheck-validation';

type Decision = ReturnType<typeof recheckEntry>['opening'];
type Trace = { decisions: Decision[]; events: OpportunityEvent[]; startMs: number };
const HOUR = 3_600_000;
it.each(MODES)('matches all %s initial orders to current signatures and expires every missed price', (mode) => {
  const inputs: Trace[] = JSON.parse(readFileSync('docs/reports/smart-recheck/' + mode + '/fills.json', 'utf8'));
  assert.equal(inputs.length, 441);
  let submitted = 0;
  for (const trace of inputs) {
    const order = trace.events.find((e) => e.action === 'submit');
    const decisions = trace.decisions.filter((d) => d.action === 'opening' && d.timing);
    let previous: Decision | undefined;
    for (const d of decisions) {
      const { action, from } = d.timing;
      assert(d.at < trace.startMs + 312 * HOUR);
      assert(!order || order.at >= d.at);
      assert(BigInt(d.input) <= BigInt(d.limit!) && BigInt(d.minimum) >= BigInt(d.floor));
      assert.equal(d.admitted, action === 'now' || action === 'confirmed');
      if (mode === 'now') assert(action === 'now' || action === 'pass');
      if (mode === 'hour') assert(action !== 'now');
      const pending = previous?.timing.action === 'watch' && d.at === previous.at + HOUR ? previous : undefined;
      assert.equal(from, pending?.at);
      if (action === 'confirmed') {
        assert(pending);
        assert(BigInt(d.input) <= BigInt(pending.input));
        assert.equal(d.fee, pending.fee);
        // On these ordinary bids the network fee is the same in both directions.
        const oldPrice = BigInt(pending.minimum) * (BigInt(d.input) + 2n * BigInt(d.fee));
        const newPrice = BigInt(d.minimum) * (BigInt(pending.input) + 2n * BigInt(d.fee));
        assert(oldPrice * 200n <= newPrice * 201n && newPrice * 200n <= oldPrice * 201n);
      }
      if (action === 'now') assert(!pending);
      if (d.admitted) {
        assert(order);
        assert.deepEqual(
          [order.side, order.at, order.input, order.minimum, order.fee],
          ['buy', d.at, d.input, d.minimum, d.fee]
        );
        submitted++;
      } else assert(order?.at !== d.at);
      previous = d;
    }
    assert.equal(!!order, !!previous?.admitted);
  }
  assert(submitted > 0);
});
