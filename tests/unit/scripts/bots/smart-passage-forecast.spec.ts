// @vitest-environment node
/** Censor unresolved sales, reconcile cash flows and reproduce both realized actions. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { it } from 'vitest';
import { createSizingSnapshot } from '../../../../scripts/bots/smart-sizing-snapshot';
import { assessPassage, receiptCost, type passageForecast } from '../../../../scripts/bots/smart-passage-forecast';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const order = { side: 'sell', quotedAt: 10, timestamp: 12, input: '3', output: '1.2', fee: '0.1', swapFeeXor: '0.005' };
const receipt = (rows: Parameters<typeof receiptCost>[0]) => receiptCost(rows, 10, 20, units('3'), units('1'));
it('accounts for a sale at the receipt time and ignores the next round', () => {
  const r = receipt([order, { ...order, side: 'buy', quotedAt: 13, timestamp: 14 }]);
  assert(r.profitable);
  assert.equal(r.closedAt, 12);
  assert.equal(r.restrictedMs, 2);
  assert.equal(r.cash, '1.1');
  assert.equal(r.averageCash, '0.88');
  assert.equal(r.net, '0.1');
  assert.equal(r.poolFees, '0.005');
});
it('censors breakeven, loss and unpaid pending attempts without discarding costs', () => {
  const failed = { ...order, reason: 'slippage' };
  const r = receipt([failed, { ...order, quotedAt: 13, timestamp: 14 }]);
  assert(!r.profitable && r.closedAt === 14);
  assert.equal(r.net, '0');
  assert.equal(r.failedFees, '0.1');
  assert.equal(r.restrictedMs, 10);
  assert.equal(receipt([failed]).cash, '-0.1');
  assert.equal(receipt([{ ...order, output: '0.8' }]).restrictedMs, 10);
  assert.equal(receipt([]).fees, '0');
  assert.equal(receipt([]).averageCash, '0');
  assert.throws(() => receipt([{ ...order, timestamp: 20 }]));
  assert.throws(() => receipt([failed, { ...order, quotedAt: 12, timestamp: 13 }]));
});
it('credits partial proceeds but requires a complete profitable sale for the duration label', () => {
  const first = { ...order, input: '1', output: '0.5', partial: true };
  const r = receipt([first]);
  assert(!r.profitable && r.closedAt === null);
  assert.equal(r.cash, '0.4');
  const closed = receipt([first, { ...order, input: '2', output: '0.9', quotedAt: 15, timestamp: 16 }]);
  assert(closed.profitable && closed.restrictedMs === 6);
  assert.equal(closed.cash, '1.2');
  assert.equal(closed.averageCash, '0.64');
  assert.throws(() => receipt([{ ...order, input: '2' }]));
});
it('weights distinct hours equally and includes the withheld signatures, even when they never sell', () => {
  const p = {
    soldBps: 5000,
    restrictedMs: 2,
    soldMs: 2,
    fees: String(units('0.1')),
    failedFees: '0',
    cash: '0',
    averageCash: '0',
  };
  const a = { at: 1, forecast: { now: p, later: p }, now: receipt([]), later: receipt([order]) };
  const b = { ...a, at: 2, now: a.later, later: a.now };
  const v = assessPassage([a, a, b]);
  assert.equal(v.quoteHours, 2);
  assert.equal(v.perHour.now?.realizedSaleBps, 5000);
  assert.equal(v.perDecision.now?.realizedSaleBps, 3333);
  assert.equal(v.perHour.later?.realizedCashXor, '0.55');
  assert.equal(v.perHour.now?.absoluteNetworkErrorXor, '0.05');
  assert.equal(v.quicker, 2);
  assert.equal(v.cheaper, 1);
  assert.equal(assessPassage([]).perHour.now, null);
});
it('recreates every paired exit label in a clean replay and verifies the entire saved forecast', () => {
  const cwd = createSizingSnapshot();
  const root = 'docs/reports/smart-passage';
  try {
    const file = readFileSync(root + '/forecast.json', 'utf8');
    const expected: ReturnType<typeof passageForecast> = JSON.parse(file);
    assert.equal(expected.samples.length, 2);
    assert.equal(
      expected.samples.reduce((n, g) => n + g.rows.length, 0),
      116
    );
    for (const g of expected.samples) {
      assert.equal(g.daily.all.decisions, g.rows.length);
      for (const r of g.rows) {
        assert(r.forecast.indices.every((i) => i + Math.ceil(r.forecast.remainingMs / 3600000) - 1 < 502));
        for (const o of [r.now, r.later]) {
          assert(o.restrictedMs <= r.forecast.remainingMs);
          assert.equal(o.profitable, o.closedAt !== null && units(o.net) > 0n);
        }
      }
    }
    const actual = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-passage-forecast.ts', root], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    });
    assert.equal(actual, file);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 240000);
