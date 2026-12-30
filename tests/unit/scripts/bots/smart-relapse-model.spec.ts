// @vitest-environment node
/** Synthetic books with known old and current misses, with no trading history required. */
import { expect, it } from 'vitest';
import { missWeight, repeatRisk, retryBook, retryPairs } from '../../../../scripts/bots/smart-relapse-model';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const q = {
  x: 100000n,
  t: 100000n,
  held: 1000n,
  sellRate: 0n,
  minimum: 985n,
  fee: 10n,
  available: 20n,
  basis: 974n,
  target: 985n,
  lagMs: HOUR,
};
const ts = Array<bigint>(503).fill(q.t);
const at = 1000 * HOUR;
const last = { at: at - HOUR, quotedAt: at - 2 * HOUR, minimum: 985n };

it('prices the entire signed lot at the actual pool with two downward rounding steps', () => {
  expect(retryBook(q, q.x, q.t)).toEqual({ credit: 985n, legal: true });
  expect(retryBook({ ...q, sellRate: 10n ** 18n }, q.x, q.t)).toEqual({ credit: 975n, legal: true });
  expect(retryBook(q, q.x / 2n, q.t / 2n).credit).toBe(975n);
  expect(retryBook(q, 20000n, 19000n)).toEqual({ credit: 995n, legal: true });
  expect(retryBook(q, 20000n, 18999n).legal).toBe(false);
  expect(() => retryBook(q, -1n, 10n)).toThrow();
});
it('conditions on a past miss and the signed recovery before examining the one-hour receipt', () => {
  const xs = ts.slice();
  xs[51] = 90000n;
  const good = retryPairs(q, xs, ts, [last], at);
  expect(good).toEqual({ gap: 2, span: 2, cutoff: 500, indices: [52], repeat: 0, blocked: 0, impactBps: 99 });
  xs.fill(90000n, 53, 80);
  const bad = retryPairs(q, xs, ts, [last], at);
  expect(bad).toEqual({ ...good, repeat: 1 });
  const thin = ts.slice();
  thin[53] = 18000n;
  expect(retryPairs(q, xs, thin, [last], at)).toMatchObject({ indices: [52], repeat: 0, blocked: 1 });
});
it('excludes the first signed hour of the current sequence and avoids overlapping pairs', () => {
  const xs = ts.slice();
  for (const i of [51, 56, 101, 498]) xs[i] = 90000n;
  const pair = retryPairs(q, xs, ts, [last], at);
  expect(pair.indices).toEqual([102, 57]);
  const older = { ...last, at: at - 399 * HOUR, quotedAt: at - 400 * HOUR };
  expect(retryPairs(q, xs, ts, [older, last], at).indices).toEqual([57]);
  expect(retryPairs(q, xs, ts, [{ ...last, minimum: 1000n }], at).indices).toEqual([]);
  expect(() => retryPairs(q, xs, ts, [last, older], at)).toThrow();
  expect(() => retryPairs(q, xs, ts, [{ ...last, at }], at)).toThrow();
  expect(() => retryPairs({ ...q, minimum: 984n }, xs, ts, [last], at)).toThrow();
  expect(() => retryPairs(q, xs, ts.slice(1), [last], at)).toThrow();
});
it('gives each observed day only its strongest adverse vote and scales it by observed lag and age', () => {
  const half = { ...last, quotedAt: at - 1.5 * HOUR };
  const prompt = { ...last, quotedAt: last.at };
  const day = { ...last, at: at - 24 * HOUR, quotedAt: at - 25 * HOUR };
  expect(missWeight([last], at)).toBe(9600n);
  expect(missWeight([half], at)).toBe(4800n);
  expect(missWeight([prompt], at)).toBe(0n);
  expect(missWeight([day, half, last], at)).toBe(14600n);
  expect(() => missWeight([last], last.at)).toThrow();
});
it('keeps the delay mix separate from prior fill odds and the guaranteed post-fee surplus', () => {
  const full = repeatRisk(q, 5000, 2, 1, 0, 10000n);
  expect(full).toMatchObject({
    fillBps: 3750,
    expectedMissFee: '6',
    forgoneProfit: '0',
    edge: '5',
    risk: true,
    value: true,
  });
  const half = repeatRisk({ ...q, lagMs: HOUR / 2 }, 5000, 2, 1, 0, 10000n);
  expect(half).toMatchObject({ fillBps: 6875, risk: false, value: true });
  expect(repeatRisk({ ...q, basis: 900n }, 5000, 2, 1, 0, 10000n)).toMatchObject({ risk: true, value: false });
  expect(repeatRisk(q, 5000, 2, 1, 1, 10000n)).toMatchObject({ risk: true, value: false, liquidityCost: '243' });
  expect(repeatRisk({ ...q, basis: 965n }, 10000, 1, 1, 0, 0n)).toMatchObject({
    fillBps: 5000,
    risk: false,
    value: false,
  });
});
it('keeps sparse and invalid cases out of the trading decision', () => {
  for (const est of [repeatRisk(q, 0, 0, 0, 0, 10000n), repeatRisk(q, 0, 1, 1, 0, 0n)]) {
    expect(est).toMatchObject({ supported: false, risk: false, value: false });
  }
  for (const changes of [{ lagMs: 0 }, { available: 19n }, { basis: 975n }, { target: 986n }]) {
    expect(() => repeatRisk({ ...q, ...changes }, 5000, 2, 1, 0, 9000n)).toThrow();
  }
  expect(() => repeatRisk(q, 10001, 1, 0, 0, 0n)).toThrow();
  expect(() => repeatRisk(q, 5000, 1, 2, 0, 10000n)).toThrow();
});
