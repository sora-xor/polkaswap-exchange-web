// @vitest-environment node
/** Check day boundaries, receipts and comparable conditional samples. */
import { expect, it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import { firstReplacementLabel, scoreReplacements } from '../../../../scripts/bots/smart-replacement-forks';
import { replacementForecast } from '../../../../scripts/bots/smart-replacement-rule';
import { xor } from '../../../../scripts/bots/smart-validation-replay';
import { at, q } from './fixtures/smart-retarget-book';

const end = at + 100 * HOUR;
const order = {
  at: at + 24 * HOUR,
  input: String(q.held),
  minimum: String(q.minimum),
  fee: String(q.fee),
  side: 'sell',
  action: 'submit',
} as const;
const receipt = { timestamp: order.at + HOUR, fee: xor(q.fee), output: xor(q.minimum) };
const stable = () => q.minimum;
const down = (h: number) => (h > 24 ? 984n : 985n);
const hit = firstReplacementLabel(at, end, q.held, q.basis, order, [receipt], stable)!;
const miss = firstReplacementLabel(at, end, q.held, q.basis, order, [{ ...receipt, reason: 'slippage' }], down)!;
const now = { hour: 0, minimum: 985n, late: 984n, impactBps: 99 };
const pair = { index: 24, now, later: { ...now, hour: 24, late: 985n } };
const replacement = replacementForecast({ ...q, lagMs: HOUR }, [pair], true);
const example = { at, first: hit, replacement, filled: false, priorBps: 5000 };

it('counts a signature at 24 hours, verifies the full amount, and charges a single failed fee', () => {
  expect(hit).toMatchObject({ hour: 24, pending: false, profit: true, filled: true, failed: false });
  expect(miss).toMatchObject({ feeXor: xor(q.fee), shortfallXor: xor(1n), failed: true, filled: false });
  expect(() => firstReplacementLabel(at, end, q.held, q.basis, order, [receipt], down)).toThrow();
  expect(() => firstReplacementLabel(at, end, q.held, q.basis, order, [{ ...receipt, fee: '0' }], stable)).toThrow();
  expect(() => firstReplacementLabel(at, end, q.held, q.basis, order, [], stable)).toThrow();
  expect(() => firstReplacementLabel(at, end, q.held, q.basis, order, [receipt], () => 984n)).toThrow();
});
it('does not pay an unresolved fee, read beyond expiry or turn a partial fill into a profit label', () => {
  const expiry = receipt.timestamp;
  const p = firstReplacementLabel(at, expiry, q.held, q.basis, order, [], (h) => {
    expect(h).toBe(24);
    return stable();
  });
  expect(p).toMatchObject({
    pending: true,
    filled: false,
    failed: false,
    profit: false,
    inclusionXor: null,
    feeXor: '0',
  });
  expect(firstReplacementLabel(at, end, q.held, q.basis, undefined, [], stable)).toBeNull();
  expect(firstReplacementLabel(at, end, q.held + 1n, q.basis, order, [receipt], stable)).toMatchObject({
    filled: true,
    partial: true,
    profit: false,
  });
});
it('compares conditional forecasts on identical orders while retaining absent and late replacements in joint scores', () => {
  const unavailable = replacementForecast(q, [{ ...pair, later: null }], true);
  const noOrigins = replacementForecast(q, [], false);
  const r = scoreReplacements([
    example,
    example,
    { ...example, first: miss, at: at + HOUR },
    { ...example, first: { ...hit, hour: 25 } },
    { ...example, first: null },
    { ...example, replacement: unavailable },
    { ...example, replacement: noOrigins },
  ]);
  expect(r).toMatchObject({
    quotes: 7,
    supported: 6,
    hours: 2,
    conditional: 3,
    never: 1,
    day: { orders: 4, filled: 3, missed: 1, failedFeesXor: xor(q.fee) },
    laterInDay: { orders: 4 },
    beyondDay: { orders: 1 },
  });
  expect(r.perHour!.conditional!.brier).toBe(0.5);
  expect(r.perOrder!.conditional!.brier).toBeCloseTo(1 / 3);
  expect(r.perOrder!.sign!.observed).toBeCloseTo(4 / 6);
  expect(r.perHour!.carryRetry!.brier).toBe(0.25);
  expect(r.byHour.map((b) => b.without!.conditional!.brier)).toEqual([1, 0]);
  expect(scoreReplacements([{ ...example, first: null }]).perHour!.conditional).toBeNull();
  expect(scoreReplacements([]).perOrder).toBeNull();
});
