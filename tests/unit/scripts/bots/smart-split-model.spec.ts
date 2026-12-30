// @vitest-environment node
/** Artificial reserves and exact clock masses. No observed trading outcomes. */
import { expect, it } from 'vitest';
import { compareBids } from '../../../../scripts/bots/smart-defer-model';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';
import { receiptWeights, splitTiming, splitDecision, splitForecast } from '../../../../scripts/bots/smart-split-model';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const hour = BigInt(HOUR);
const terms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  ceiling: 1500n,
  maximum: 3000n,
  gain: 0n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  remainingMs: 336 * HOUR,
  costs: { buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n, buyFee: 100n, sellFee: 100n },
};
const input = 1000n,
  minimum = trailingBid(input, terms.x, terms.t, terms.costs);
const q = {
  input,
  minimum,
  admitted: false,
  watching: false,
  estimateMs: HOUR,
  elapsedMs: HOUR,
  target: minimum,
  floor: minimum - 1n,
};
const xs = Array<bigint>(503).fill(terms.x);

it('smooths only actual signatures, separating paid misses from excess DAI', () => {
  expect(receiptWeights(null, hour)).toEqual({ stale: 0n, excess: 0n });
  expect(receiptWeights({ days: 0, stale: 0, excess: 0 }, hour)).toEqual({ stale: hour / 2n, excess: 0n });
  expect(receiptWeights({ days: 4, stale: 1, excess: 2 }, hour)).toEqual({ stale: 1200000n, excess: 1200000n });
  for (const days of [0, 1, 7, 20])
    for (let misses = 0; misses <= days; misses++)
      for (const lag of [1n, 71999n, hour]) {
        const { stale, excess } = receiptWeights({ days, stale: misses, excess: days - misses }, lag);
        expect(stale + excess).toBeLessThanOrEqual(lag);
        expect(stale).toBeGreaterThan(0n);
      }
  expect(() => receiptWeights({ days: 1, stale: 1, excess: 1 }, hour)).toThrow();
  expect(() => receiptWeights(null, 0n)).toThrow();
});
it('keeps 60% signature probability apart from a two-thirds conditional fill', () => {
  const f = splitTiming(
    [
      { sign: null, weight: 4n, lag: 1, stale: false },
      { sign: 2, weight: 2n, lag: 1, stale: true },
      { sign: 3, weight: 4n, lag: 1, stale: false },
    ],
    54 * HOUR
  );
  expect(f.summary).toMatchObject({
    unsignedBps: 4000,
    staleBps: 2000,
    fillBps: 4000,
    conditionalBps: 6666,
    fillMs: 4 * HOUR,
    fillOrExpiryMs: 34 * HOUR,
  });
  expect(f.summary.byHour[1]).toEqual({ hours: 2, signBps: 2000, fillBps: 0 });
  expect(f.mass).toBe(10n);
  expect(f.restricted).toBe(340n * hour);
});
it('does not invent a receipt for a session that expires unsigned', () => {
  // With a high sale fee even terminal liquidation is unavailable.
  const result = splitForecast(q, xs, xs, { ...terms, costs: { ...terms.costs, sellRate: 5n * 10n ** 19n } });
  expect(result.later).toMatchObject({
    conditionalBps: null,
    fillBps: 0,
    unsignedBps: 10000,
    fillOrExpiryMs: 336 * HOUR,
  });
  expect(result.signedPaths).toBe(0);
  expect(result.full.later.cash).toBe('0');
  expect(result.full.enter).toBe(false);
  expect(result.now.fillBps).toBe(9545);
  expect(result.now.conditionalBps).toBe(result.now.fillBps);
  expect(result.full.now).toMatchObject({ signedBps: 10000, winBps: 0, missBps: 454, openBps: 9545 });
  expect(result.full.pairedRisk).toBe('1100');
  expect(result.full.risk).toBe('1054');
});
it('keeps the signing distribution fixed as the delayed receipt weight changes', () => {
  const admitted = { ...q, admitted: true };
  const late = splitForecast(admitted, xs, xs, terms);
  const mixed = splitForecast({ ...admitted, estimateMs: HOUR / 2 }, xs, xs, terms);
  for (const result of [late, mixed]) {
    expect(result.signedPaths).toBe(result.paths);
    expect(result.later).toMatchObject({ unsignedBps: 0, signMs: HOUR });
    expect(result.later.byHour[0].signBps).toBe(10000);
    expect(result.later.fillBps).toBe(result.later.conditionalBps);
    // The same purchases settle at the terminal discount on a flat book.
    expect(result.full.now.missBps).toBe(result.half.now.missBps);
    expect(result.full.now.openBps).toBe(0);
    expect(BigInt(result.full.now.cash)).toBeGreaterThan(BigInt(result.half.now.cash));
  }
  expect(late.later.byHour[0].fillBps).toBe(0);
  expect(mixed.later.byHour[0].fillBps).toBe(5000);
  expect(mixed.later.fillBps).toBeGreaterThan(late.later.fillBps);
  expect(splitForecast(admitted, xs, xs, { ...terms, remainingMs: 25 * HOUR }).signedPaths).toBe(0);
  expect(splitForecast(admitted, xs, xs, { ...terms, remainingMs: 25 * HOUR + 1 }).signedPaths).toBeGreaterThan(0);
  expect(() => splitForecast({ ...admitted, estimateMs: 0 }, xs, xs, terms)).toThrow();
});
it('requires positive trimmed cash and advantage on both receipt calculations', () => {
  const win = { cash: 120n, open: false, stale: false, sign: 0, retries: 0 };
  const idle = { ...win, cash: 0n, sign: null };
  const open = { ...win, cash: -1100n, open: true };
  const path = (now: typeof win, later: typeof win | typeof idle) => [{ weight: hour, pair: { now, later } }];
  const good = compareBids([path(win, idle), path(win, idle)], 100n);
  const single = compareBids([path(win, idle)], 100n);
  const waiting = compareBids([path(open, { ...win, sign: 1 }), path(open, { ...win, sign: 2 })], 100n);
  expect(splitDecision(good, good, 100n, true, false)).toEqual({ enter: true, wait: false });
  expect(splitDecision(good, single, 100n, true, false).enter).toBe(false);
  expect(splitDecision(good, good, 100n, false, false).enter).toBe(false);
  expect(splitDecision(waiting, waiting, 100n, false, true).wait).toBe(true);
  expect(splitDecision(waiting, waiting, 100n, false, false).wait).toBe(false);
  expect(splitDecision(waiting, single, 100n, false, true).wait).toBe(false);
});
