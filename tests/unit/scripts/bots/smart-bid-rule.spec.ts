// @vitest-environment node
/** Delayed and immediate clocks on synthetic quotes. No historical account fixtures. */
import { expect, it } from 'vitest';
import { bidDecision, chooseBid, probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { accessValue, bidPlan, type TimingPair } from '../../../../scripts/bots/smart-bid-model';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';
import type { WaitOpening } from '../../../../scripts/bots/smart-wait-rule';
const hour = 3_600_000;
const series = () => Array<bigint>(503).fill(100000n);
const terms: RecoveryTerms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  maximum: 3000n,
  ceiling: 1200n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  gain: 0n,
  remainingMs: 169 * hour,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const bid = {
  q: 1000n,
  held: 985n,
  cap: 1000n,
  at: 100 * hour,
  close: 100 * hour,
  target: 990n,
  floor: 980n,
  ordinary: true,
  costs: terms.costs,
  delayBps: 0n,
  limitBps: 500n,
};
const clock = bidRisk(bid.at);
const offer = probeBid(bid, series(), series(), clock)!;
const signal = { state: 'quiet', hour: 0, previous: 0, trend: 0 };
/** Build a four-day timing sample, with all successful purchases also available on a recheck. */
function plan(stale: number, lag = hour) {
  const pairs: TimingPair[] = Array.from({ length: 4 }, (_, i) =>
    i < stale
      ? { now: 'stale', later: 'skip', refresh: false, offset: 24 * (i + 1) }
      : { now: 'fill', later: 'fill', refresh: true, offset: 24 * (i + 1) }
  );
  const full = accessValue(pairs, lag, 100n, 1000n, {
    paths: 2,
    sold: 2,
    episodes: 2,
    cash: '1100',
    trimmed: '500',
    failures: 0,
  });
  return { status: 'estimated' as const, signal, pairs, full, half: full };
}
const noResize = () => {
  throw Error('Unexpected resize');
};
it('a probe cannot submit by itself and respects every hard gate', () => {
  expect(offer).toMatchObject({ input: '1000', minimum: '985', prior: '985', alternative: true, admitted: false });
  for (const change of [{ ordinary: false }, { floor: 986n }, { cap: 999n }]) {
    expect(probeBid({ ...bid, ...change }, series(), series(), clock)).toBeUndefined();
  }
  expect(() => probeBid({ ...bid, at: bid.close + hour }, series(), series(), clock)).toThrow();
  expect(() => probeBid({ ...bid, limitBps: 600n }, series(), series(), clock)).toThrow();
  expect(() =>
    chooseBid({ ...offer, minimum: '984' }, series(), series(), terms, 2000n, 0n, false, noResize)
  ).toThrow();
});
it('only reprices a partial interval against the actual last close', () => {
  const xs = series();
  xs[502] = 125000n;
  const fast = probeBid({ ...bid, at: bid.at + hour / 4 }, xs, series(), clock);
  expect(fast?.prior).toBe(String(trailingBid(bid.q, xs[502], 100000n, terms.costs)));
  expect(fast?.earlier).toBe('985');
  expect(fast?.elapsedMs).toBe(hour / 4);
});
it('retains both signed and withheld decisions when observations are sparse', () => {
  const ts = series();
  ts[500] = ts[501] = 80000n;
  for (const admitted of [true, false]) {
    const quote = { ...offer, alternative: false, target: '980', admitted };
    expect(chooseBid(quote, series(), ts, terms, 2000n, 0n, false, noResize)).toMatchObject({
      admitted,
      plan: { status: 'unknown' },
      decision: 'keep',
    });
  }
});
it('excludes the best rally as a group and requires cash and access at both depths', () => {
  const a = plan(0);
  expect(bidDecision(a, hour, false)).toBe('add');
  for (const half of [
    { ...a.half, episodes: 1 },
    { ...a.half, robust: { ...a.half.robust, cash: '0' } },
    { ...a.half, robust: { ...a.half.robust, afterBest: '-1' } },
  ]) {
    expect(bidDecision({ ...a, half }, hour, false)).toBe('keep');
    expect(bidDecision({ ...a, full: half }, hour, false)).toBe('keep');
  }
  expect(bidDecision(plan(1), hour, false)).toBe('keep');
  expect(bidDecision(plan(1, hour / 4), hour / 4, false)).toBe('add');
});
it('does not erase an existing opening on a divided vote or a positive cash forecast', () => {
  const even = plan(2);
  expect(bidDecision(even, hour, true)).toBe('keep');
  expect(bidDecision(plan(3), hour, true)).toBe('keep');
  const adverse = plan(4);
  expect(bidDecision(adverse, hour, true)).toBe('defer');
  expect(bidDecision({ ...adverse, half: plan(0).half }, hour, true)).toBe('keep');
  const fast = plan(4, hour / 2);
  expect(bidDecision(fast, hour / 2, true)).toBe('keep');
  expect(() => bidDecision(fast, hour + 1, true)).toThrow();
});
it('can protect cash when the guaranteed inventory cannot exit over any prior window', () => {
  const submitted = { ...offer, admitted: true, target: '980', alternative: false };
  expect(chooseBid(submitted, series(), series(), terms, 2000n, 0n, false, noResize)).toMatchObject({
    incumbent: true,
    decision: 'defer',
    admitted: false,
    plan: { full: { sold: 0 }, half: { sold: 0 } },
  });
});
it('a single shared exit cannot create a bid even if hundreds of paths share its profit', () => {
  const xs = series();
  xs[300] = xs[301] = 500000n;
  const checked = chooseBid(offer, xs, series(), terms, 2000n, 0n, false, noResize);
  expect(checked).toMatchObject({
    incumbent: false,
    decision: 'keep',
    admitted: false,
    plan: { half: { episodes: 1 } },
  });
  expect(checked.plan?.half?.sold).toBeGreaterThan(100);
});
it('does not chase profitable rallies when half the matched bids would go stale', () => {
  const xs = series();
  for (let i = 40; i < 502; i += 48) xs[i] = xs[i + 1] = 165000n;
  const result = chooseBid(offer, xs, series(), terms, 2000n, 0n, false, noResize);
  expect(result.admitted).toBe(false);
  const pairs = result.plan!.pairs;
  expect(pairs.filter((p) => p.now === 'stale')).toHaveLength(pairs.length / 2);
  expect(BigInt(result.plan!.half!.trimmed)).toBeGreaterThan(0n);
});
it('separate high-liquidity rallies can finance an independently eligible extra opening', () => {
  const xs = series();
  for (let i = 84; i < 502; i += 96) xs[i] = xs[i + 1] = 165000n;
  const result = chooseBid(offer, xs, series(), terms, 2000n, 0n, false, noResize);
  expect(result).toMatchObject({
    decision: 'add',
    admitted: true,
    incumbent: false,
    minimum: offer.minimum,
    input: offer.input,
  });
});
it('a negative thin forecast may request a smaller independently priced lot, but cannot manufacture approval', () => {
  const xs = series();
  xs[320] = xs[321] = 160000n;
  const propose = (q: bigint): WaitOpening => {
    const minimum = String(trailingBid(q, terms.x, terms.t, terms.costs));
    return {
      ...offer,
      admitted: true,
      alternative: false,
      input: String(q),
      target: '950',
      floor: '940',
      minimum,
      prior: minimum,
      earlier: minimum,
      limit: '1200',
    };
  };
  const initial = propose(1200n);
  const submitted: bigint[] = [];
  const keep = chooseBid(initial, xs, series(), terms, 2000n, 0n, false, (q) => {
    submitted.push(q);
    return { ...propose(q), admitted: false };
  });
  expect(submitted).toHaveLength(1);
  expect(submitted[0]).toBeLessThan(1200n);
  expect(keep).toMatchObject({ admitted: true, input: '1200', sizing: { reduced: false } });
  const result = chooseBid(initial, xs, series(), terms, 2000n, 0n, false, propose);
  expect(result.plan).toEqual(bidPlan(BigInt(result.input), BigInt(result.minimum), xs, series(), terms, hour, hour));
  expect(result.sizing?.proposed).toBe(String(submitted[0]));
});
