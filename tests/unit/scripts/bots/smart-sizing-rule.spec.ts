// @vitest-environment node
/** Synthetic reserves and receipts exercise sizing independently of the development outcomes. */
import { expect, it } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';
import { recheckEntry, type Watch } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { liquidityLoad, protectsExits, sizingTarget } from '../../../../scripts/bots/smart-sizing-model';
import { repeatableExit, sizeOpening } from '../../../../scripts/bots/smart-sizing-rule';

const hour = 3600000,
  at = 1000 * hour;
const market: RecoveryTerms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  maximum: 3000n,
  ceiling: 1500n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  gain: 0n,
  remainingMs: 48 * hour,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const flat = Array<bigint>(503).fill(market.x);
const branch = { paths: 100, sold: 75, failures: 2, episodes: 3, cash: '100', trimmed: '10' };
const depth = { ordinary: branch, retry: branch, recent: true, recentRetry: true };
const forecast = { full: depth, half: { ...depth, ordinary: { ...branch, sold: 50 } } };
const clock = bidRisk(at);

it('projects both a favorable delayed receipt and a following drain at half liquidity', () => {
  expect(liquidityLoad(1000n, market, flat, flat)).toBe(3762n);
  const receipt = flat.with(1, 50000n);
  expect(liquidityLoad(1000n, market, receipt, flat)).toBe(7448n);
  expect(liquidityLoad(1000n, market, flat, flat.with(2, 50000n))).toBe(7524n);
  expect(liquidityLoad(1000n, market, receipt, flat.with(2, 50000n))).toBe(10000n);
  expect(liquidityLoad(1000n, market, flat.with(502, 1n), flat.with(502, 1n))).toBe(3762n);
  expect(() => liquidityLoad(1501n, market, flat, flat)).toThrow();
  expect(() => liquidityLoad(1000n, market, flat.slice(1), flat)).toThrow();
  expect(() => liquidityLoad(1000n, market, flat.with(1, 0n), flat)).toThrow();
});
it('scales only discretionary principal and rounds toward the approved lower grid lot', () => {
  const target = (mode: Parameters<typeof sizingTarget>[0], lag = hour, load = 2500n) =>
    sizingTarget(mode, 1400n, 1000n, 2000n, 200n, lag, load, forecast);
  expect(target('depthCap')).toMatchObject({ target: '1300', proposed: '1300' });
  expect(target('reliable')).toMatchObject({ target: '1200', proposed: '1200' });
  expect(target('sized')).toEqual({ loadBps: 2500, reliabilityBps: 5000, target: '1150', proposed: '1150' });
  expect(target('sized', hour / 2)).toMatchObject({ target: '1275', proposed: '1270' });
  expect(target('sized', 0).proposed).toBe('1400');
  expect(target('sized', hour, 10000n).proposed).toBe('1000');
  expect(target('reliable', hour, 10000n).proposed).toBe('1200');
  expect(sizingTarget('sized', 1400n, 1001n, 2000n, 200n, hour, 10000n, forecast).proposed).toBe('1010');
  expect(sizingTarget('sized', 1005n, 1001n, 2000n, 200n, hour, 10000n, forecast).proposed).toBe('1005');
  expect(() => target('sized', hour + 1)).toThrow();
  expect(() => target('sized', hour, -1n)).toThrow();
});
it('never upscales a lot or dips below the fee and grid floor at codec precision', () => {
  const unit = 10n ** 18n;
  for (const q of [unit, unit + 1n, unit + unit / 6n]) {
    let last = q;
    for (let k = 0n; k <= 10000n; k += 125n) {
      const n = BigInt(sizingTarget('sized', q, unit, 2n * unit, 160n, hour, k, forecast).proposed);
      expect(n >= unit && n <= last && (n === q || n % (unit / 80n) === 0n)).toBe(true);
      last = n;
    }
  }
});
it('allows a strict gain only if both depths and both recovery stresses retain their protections', () => {
  const better = { ...forecast, full: { ...depth, ordinary: { ...branch, failures: 1 } } };
  expect(protectsExits(forecast, forecast)).toBe(false);
  expect(protectsExits(forecast, better)).toBe(true);
  for (const change of [{ sold: 74 }, { failures: 3 }, { trimmed: '9' }]) {
    expect(protectsExits(forecast, { ...better, half: { ...better.half, retry: { ...branch, ...change } } })).toBe(
      false
    );
  }
  expect(protectsExits(forecast, { ...better, half: { ...better.half, recentRetry: false } })).toBe(false);
  const empty = { ...depth, ordinary: { ...branch, sold: 0, trimmed: '-100' } };
  expect(
    protectsExits(
      { ...forecast, full: empty },
      { ...forecast, full: { ...empty, ordinary: { ...empty.ordinary, trimmed: '-90' } } }
    )
  ).toBe(false);
  expect(() =>
    protectsExits(forecast, { ...forecast, full: { ...depth, ordinary: { ...branch, paths: 101 } } })
  ).toThrow();
});
it('requires separate realized exit spells and a recent recovery at each depth for an extra entry', () => {
  expect(repeatableExit(forecast, true)).toBe(true);
  expect(repeatableExit(forecast, false)).toBe(false);
  expect(repeatableExit({ ...forecast, half: { ...depth, recent: false } }, true)).toBe(false);
  expect(repeatableExit({ ...forecast, full: { ...depth, ordinary: { ...branch, episodes: 1 } } }, true)).toBe(false);
});

const history = flat.map((x, i) => ((i >= 450 && i <= 452) || (i >= 490 && i <= 492) ? x * 2n : x));
const quote = (q: bigint) => {
  const held = trailingBid(q, market.x, market.t, market.costs);
  return probeBid(
    {
      at,
      close: at,
      q,
      held,
      cap: market.ceiling,
      target: held + 10n,
      floor: held - 5n,
      ordinary: true,
      costs: market.costs,
      delayBps: 0n,
      limitBps: 500n,
    },
    history,
    flat,
    clock
  )!;
};
const select = (watch?: Watch, price: (q: bigint) => ReturnType<typeof quote> | undefined = quote) => {
  const original = recheckEntry('recheck', watch, quote(market.ceiling), history, flat, market, clock);
  return sizeOpening('sized', original, watch, history, flat, market, clock, 2000n, 0n, false, price);
};
it('reprices an unsigned watch once and requires fresh confirmation before a reduced release', () => {
  const proposals: bigint[] = [];
  const first = select(undefined, (q) => {
    proposals.push(q);
    return quote(q);
  });
  expect(proposals).toHaveLength(1);
  expect(proposals[0] < market.ceiling).toBe(true);
  expect(first.opening).toMatchObject({ admitted: false, sizing: { reason: 'watch' } });
  const previous = { ...first.watch!, at: at - hour };
  const next = select(previous);
  expect(next.opening).toMatchObject({
    input: previous.input,
    minimum: previous.minimum,
    admitted: true,
    timing: { action: 'confirmed' },
    sizing: { reason: 'release' },
  });
  expect(next.watch).toBeUndefined();
  expect(select({ ...previous, minimum: String(BigInt(previous.minimum) * 2n) }).opening.admitted).toBe(false);
  expect(select({ ...previous, at: at - hour - 1 }).opening.admitted).toBe(false);
  expect(select(previous, () => undefined).opening).toMatchObject({
    admitted: false,
    sizing: { reason: 'unavailable' },
  });
  expect(() => select(previous, (q) => ({ ...quote(q), fee: '0' }))).toThrow();
});
it('preserves protected or fast entries without invoking a second quote', () => {
  const choice = recheckEntry('recheck', undefined, quote(market.ceiling), history, flat, market, clock);
  choice.opening.timing = { ...choice.opening.timing, fast: true };
  const result = sizeOpening('sized', choice, undefined, history, flat, market, clock, 2000n, 0n, false, () => {
    throw Error('unexpected repricing');
  });
  expect(result.opening.input).toBe(choice.opening.input);
  expect(result.watch).toEqual(choice.watch);
});
