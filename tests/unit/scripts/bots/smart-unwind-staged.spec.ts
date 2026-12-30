// @vitest-environment node
/** Even a partial order lacking a receipt disqualifies a whole-lot slippage assumption. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { stagedSale } from '../../../../scripts/bots/smart-unwind-ledger';

type Trace = Parameters<typeof stagedSale>[0];
const prior: Trace[] = JSON.parse(readFileSync('docs/reports/smart-recheck/recheck/fills.json', 'utf8'));
const closed = prior.find((t) => t.fills.length === 2 && t.fills[1].side === 'sell' && !t.fills[1].partial)!;
const [buy, sale] = closed.fills;
const order = closed.events!.find((e) => e.action === 'submit' && e.side === 'sell')!;
const partial = { ...order, input: String(BigInt(order.input) - 1n) };

it('preserves whole-lot eligibility when every signed sale used the original lot', () => {
  assert.equal(stagedSale(closed), false);
  assert.equal(stagedSale({ fills: [buy], events: [order] }), false);
  assert.equal(stagedSale({ fills: [buy], events: [] }), false);
});
it('recognizes partial orders before settlement and partial receipts even without a new order', () => {
  assert.equal(stagedSale({ fills: [buy], events: [partial] }), true);
  assert.equal(stagedSale({ fills: [buy, { ...sale, partial: true }], events: [] }), true);
  assert.throws(
    () => stagedSale({ fills: [buy], events: [{ ...order, at: buy.timestamp }] }),
    /Sale without an earlier purchase/
  );
});
