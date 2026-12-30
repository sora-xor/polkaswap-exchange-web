// @vitest-environment node
/** Synthetic grant forks only. No market, manifest or archive files are loaded. */
import { it, expect, vi } from 'vitest';
import { continuationGrant, nextContinuations } from '../../../../scripts/bots/smart-next-continuation';
import { HOUR as h, units } from '../../../../scripts/bots/smart-validation-replay';
type Trace = Parameters<typeof continuationGrant>[0];
type Label = Parameters<typeof continuationGrant>[1][number];
type Branch = ReturnType<Parameters<typeof continuationGrant>[3]>;
const fee = String(units('0.1'));
const stale = (at: number) => ({ at, outcome: 'stale' as const, failedSales: 0, actualXor: '-0.1' });
const open = (at: number) => ({ at, outcome: 'open' as const, failedSales: 0, actualXor: '-1.1' });
const none = { at: null, outcome: 'idle' as const, actualXor: '0', failedSales: 0 };
const prices = {
  fee: BigInt(fee),
  cap: units('100'),
  quote: (at: number) => units([4 * h, 7 * h].includes(at) ? '9' : '10'),
};
const terms = (at: number) => ({ at, fee, input: String(units('1')), minimum: String(units('10')) });
const offer = (at: number, admitted: boolean) => ({
  ...terms(at),
  admitted,
  action: 'opening',
  estimateMs: h,
  elapsedMs: h,
});
const buy = (at: number) => ({ ...terms(at), side: 'buy' as const, action: 'submit' as const, lagMs: h });
const missed = (at: number) => ({
  side: 'buy' as const,
  decisionAt: at,
  quotedAt: at,
  timestamp: at + h,
  fee: '0.1',
  reason: 'slippage' as const,
});
const paid = (at: number) => ({
  side: 'buy' as const,
  decisionAt: at,
  quotedAt: at,
  timestamp: at + h,
  fee: '0.1',
  input: '1',
  output: '10',
  price: '0.1',
  pnlPercent: '0',
  impactPercent: '0.1',
});
const original: Branch = {
  decisions: [offer(h, false), offer(3 * h, true)],
  events: [buy(3 * h), buy(9 * h)],
  failed: [missed(3 * h)],
  fills: [paid(9 * h)],
};
const waiting: Branch = {
  decisions: [offer(h, false), offer(3 * h, false), offer(6 * h, true)],
  events: [buy(6 * h), buy(12 * h)],
  failed: [missed(6 * h)],
  fills: [paid(12 * h)],
};
const meta = { panel: 'older', phase: 0, scenario: 'delay' } as const;
const t: Trace = { ...meta, ...original, startMs: 0, arm: 'screen', history: [] };
const labels: Label[] = [
  { ...meta, start: 0, at: h, kind: 'earlier', fee, now: open(h), later: stale(3 * h) },
  { ...meta, start: 0, at: 3 * h, kind: 'signed', fee, now: stale(3 * h), later: stale(6 * h) },
];

it('keeps the delayed first signature when another bid eventually fills after a stale first purchase', () => {
  const replay = vi.fn((at?: number) => (at === undefined ? original : waiting));
  expect(continuationGrant(t, labels, prices, replay)).toEqual([
    { scenario: 'delay', start: 0, at: h, bidAt: 3 * h, fillAt: 10 * h },
    { scenario: 'delay', start: 0, at: 3 * h, bidAt: 6 * h, fillAt: 13 * h },
  ]);
  expect(replay.mock.calls).toEqual([[], [3 * h]]);
});

it('leaves unsigned grants at expiry and never replays them', () => {
  const idle: Trace = { ...t, events: [], failed: [], fills: [], decisions: [offer(h, false)] };
  const label = { ...labels[0], kind: 'idle', later: none };
  const replay = vi.fn(() => original);
  expect(continuationGrant(idle, [label], prices, replay)).toEqual([
    { scenario: 'delay', start: 0, at: h, bidAt: null, fillAt: null },
  ]);
  expect(replay).not.toHaveBeenCalled();
  expect(() => continuationGrant(idle, [label, label], prices, replay)).toThrow(/Duplicate label/);
  expect(() => continuationGrant(idle, [], prices, replay)).toThrow(/mismatched label/);
});

it('separates an immediate purchase, a stale bid with no recovery and an unsigned wait', () => {
  const test = (later: Label['later'], fork: Branch) =>
    continuationGrant(t, [labels[0], { ...labels[1], later }], prices, (at) => (at === undefined ? original : fork))[1];
  const prefix = waiting.decisions.slice(0, 2);
  expect(
    test(open(9 * h), {
      decisions: [...prefix, offer(9 * h, true)],
      events: [buy(9 * h)],
      fills: [paid(9 * h)],
      failed: [],
    })
  ).toMatchObject({ bidAt: 9 * h, fillAt: 10 * h });
  expect(test(stale(6 * h), { ...waiting, events: [buy(6 * h)], fills: [] })).toMatchObject({
    bidAt: 6 * h,
    fillAt: null,
  });
  expect(test(none, { decisions: prefix, events: [], fills: [], failed: [] })).toMatchObject({
    bidAt: null,
    fillAt: null,
  });
});

it('rejects altered prices, shifted signatures, changed histories and mislabeled stale or late receipts', () => {
  const run = (fork: Branch, current = labels) =>
    continuationGrant(t, current, prices, (at) => (at === undefined ? original : fork));
  const altered = structuredClone(waiting);
  altered.decisions[1].minimum = '1';
  expect(() => run(altered)).toThrow(/Changed decision prefix/);
  expect(() => run(waiting, [labels[0], { ...labels[1], later: stale(8 * h) }])).toThrow(/signature time/);
  expect(() => run(waiting, [labels[0], { ...labels[1], later: open(6 * h) }])).toThrow(/first bid label/);
  expect(() => run({ ...waiting, fills: [{ ...paid(12 * h), timestamp: 14 * h }] })).toThrow(/purchase clock/);
  expect(() => run({ ...waiting, fills: [{ ...paid(12 * h), output: '11' }] })).toThrow(/purchase credit/);
  expect(() => continuationGrant(t, labels, prices, () => waiting)).toThrow(/Screen control/);
  expect(() => continuationGrant(t, labels, { ...prices, quote: () => 1n }, () => original)).toThrow(/proposal price/);
});

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, readFileSync: vi.fn(() => Buffer.from('synthetic')) };
});
it('rejects changed forecast bytes before loading any panels or running diagnostics', async () => {
  const { readFileSync } = await import('node:fs');
  expect(() => nextContinuations()).toThrow();
  expect(readFileSync).toHaveBeenCalledWith('docs/reports/smart-defer/forecast.json');
});
