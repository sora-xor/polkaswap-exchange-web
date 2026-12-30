// @vitest-environment node
/** Paired time, cash and stability checks without touching development results. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import { passageDecision, passageQuote } from '../../../../scripts/bots/smart-passage-rule';

const q = {
  held: 10n,
  x: 4000n,
  t: 190n,
  sellRate: 0n,
  basis: 100n,
  fee: 10n,
  minimum: 199n,
  target: 140n,
  available: 20n,
  lagMs: HOUR,
};
const track = (index: number, ...prices: bigint[]) => ({
  index,
  offer: (h: number) => ({ credit: h === 0 ? q.minimum : (prices[h - 1] ?? 0n), legal: true }),
});
const first = track(1, 145n, 145n),
  second = track(4, 145n, 145n);
const ms = 10 * HOUR;
it('records censored time and network cost for both actions, with one skip allowed per position', () => {
  const r = passageDecision('passage', q, [first, second], ms, false);
  assert.deepEqual(r.now, {
    soldBps: 0,
    restrictedMs: ms,
    soldMs: null,
    fees: '10',
    failedFees: '10',
    cash: '-10',
    averageCash: '-9',
  });
  assert.deepEqual(r.later, {
    soldBps: 10000,
    restrictedMs: 2 * HOUR,
    soldMs: 2 * HOUR,
    fees: '10',
    failedFees: '0',
    cash: '135',
    averageCash: '108',
  });
  assert(r.combined && r.wait && r.time && r.cost);
  assert.equal(passageDecision('passage', q, [first, second], ms, true).wait, false);
});
it('requires a benefit after removing the best origin, separately from time or cost alone', () => {
  for (const mode of ['passageTime', 'passageCost'] as const) assert(passageDecision(mode, q, [first], ms, false).wait);
  assert(!passageDecision('passage', q, [first], ms, false).wait);
  const tie = track(7, 100n, 0n);
  const saved = passageDecision('passageCost', q, [tie, tie], ms, false);
  assert(saved.wait && !saved.time && saved.combined);
});
it('weights both clocks before division, including expiry in the unconditional mean only', () => {
  const r = passageDecision('passage', { ...q, lagMs: HOUR / 2 }, [first], ms, false);
  assert.deepEqual(r.now, {
    soldBps: 5000,
    restrictedMs: 5 * HOUR,
    soldMs: 0,
    fees: '10',
    failedFees: '5',
    cash: '89',
    averageCash: '90',
  });
  assert.equal(r.later?.soldMs, 1.5 * HOUR);
});
it('declines a favorable terminal comparison if waiting costs too much time', () => {
  const bad = track(1, 199n, 100n, 100n, 100n, 100n, 100n, 100n, 240n, 240n);
  const good = track(4, 180n, 180n, 180n);
  const r = passageDecision('passage', q, [bad, good, good], ms, false);
  assert(r.cost && !r.time && !r.combined && !r.wait);
});
it('submits on missing evidence or ties, validates eligibility before using any estimate', () => {
  const xs = Array<bigint>(503).fill(q.x),
    ts = Array<bigint>(503).fill(q.t);
  assert(!passageQuote('passage', q, xs, ts, ms, false).wait);
  assert.equal(passageQuote('passage', q, xs.with(1, 1n), ts, ms, false).now, null);
  for (const patch of [
    { fee: 0n },
    { basis: 189n },
    { available: 19n },
    { lagMs: 0 },
    { lagMs: HOUR + 1 },
    { target: 200n },
  ]) {
    assert.throws(() => passageDecision('passage', { ...q, ...patch }, [first], ms, false));
  }
});
