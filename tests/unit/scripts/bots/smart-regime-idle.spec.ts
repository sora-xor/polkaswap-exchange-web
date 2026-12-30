// @vitest-environment node
/** The hindsight diagnostic is isolated from the opening rule. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { delayedWindow, idleWindows } from '../../../../scripts/bots/smart-regime-idle';

const order = { input: '1000', fee: '100', minimum: '985' };
const costs = { buyRate: 0n, sellRate: 0n, sellFee: 100n };
const base = { x: 100000n, t: 100000n };
const high = { ...base, x: 180000n };

it('requires a signed fill, a later profitable sale and a distinct delayed receipt', () => {
  assert.throws(() => delayedWindow({ ...order, minimum: '984' }, [base, base], 1n, costs));
  assert.deepEqual(delayedWindow(order, [base, high, high, high], 1n, costs), { status: 'stale' });
  assert.deepEqual(delayedWindow(order, [base, base, high], 1n, costs), { status: 'belowCost' });
  assert.deepEqual(delayedWindow(order, [base, base, high, base], 1n, costs), { status: 'reversed' });
  assert.deepEqual(delayedWindow(order, [base, base, high, base, high, high], 1n, costs), {
    status: 'possible',
    receipt: 5,
  });
});
it('enforces signing impact, both fees, the pool charge and the depth stress', () => {
  const thin = { x: 50000n, t: 30000n };
  assert.equal(delayedWindow(order, [base, base, thin, thin], 1n, costs).status, 'possible');
  assert.equal(delayedWindow(order, [base, base, thin, thin], 2n, costs).status, 'belowCost');
  const fees = { ...costs, sellFee: 500n, sellRate: 10n ** 19n };
  assert.equal(delayedWindow(order, [base, base, high, high], 2n, fees).status, 'belowCost');
});
it('reconciles the exclusive idle buckets against the delayed accounts', () => {
  const root = 'docs/reports/smart-regime/';
  const observed = idleWindows();
  assert.deepEqual(observed, JSON.parse(readFileSync(root + 'idle.json', 'utf8')));
  const audit = JSON.parse(readFileSync(root + 'scorecard.json', 'utf8')).wait.rows;
  for (const r of observed) {
    assert.equal(
      Object.values(r.statuses).reduce((x, y) => x + y, 0),
      r.idle
    );
    assert.equal(audit.find((v: typeof r) => v.scenario === r.scenario && v.daily === r.daily).candidate.idle, r.idle);
    assert(r.possibleBidHours <= r.uniqueBidHours && r.uniqueBidHours <= r.recorded);
  }
});
