// @vitest-environment node
/** Unsigned openings on artificial books. The future pool and actual clock are never supplied. */
import { expect, it } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { confirmsEntry, entryState, recheckEntry, type EntryMode } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';

const hour = 3_600_000;
const at = 1000 * hour;
const terms: RecoveryTerms = {
  x: 100000n,
  t: 100000n,
  opening: true,
  maximum: 3000n,
  ceiling: 1500n,
  lotCap: 2000n,
  available: 2000n,
  limitBps: 400n,
  gain: 0n,
  remainingMs: 169 * hour,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const ts = Array<bigint>(503).fill(terms.t);
const xs = ts.slice();
xs[0] = xs[1] = xs[24] = xs[25] = 150000n;
const risk = bidRisk(at);
const bid = {
  at,
  close: at,
  q: 1000n,
  held: 985n,
  cap: 1500n,
  target: 990n,
  floor: 960n,
  ordinary: true,
  costs: terms.costs,
  delayBps: 0n,
  limitBps: 500n,
};
const probe = probeBid(bid, xs, ts, risk)!;
const incumbent = { ...probe, target: '985', alternative: false, admitted: true };
const watch = { at, minimum: '1000', input: '1000', fee: '100' };
const next = { ...watch, at: at + hour };

/** Use different lag histories without changing any bid or sale price. */
function measured(lag: number, failed = false) {
  const headAt = at - 2 * hour;
  const clock = bidRisk(at, [{ headAt, includedAt: headAt + lag, knownAt: at - 1, failed }]);
  const offer = probeBid(bid, xs, ts, clock)!;
  return recheckEntry('recheck', undefined, offer, xs, ts, terms, clock).opening.timing;
}

it('accepts the exact symmetric signing band and rejects a one-unit breach', () => {
  for (const [a, b] of [
    ['1000', '1005'],
    ['1005', '1000'],
  ]) {
    expect(confirmsEntry({ ...watch, minimum: a }, { ...next, minimum: b }, terms)).toBe(true);
  }
  for (const minimum of ['994', '1006', '0']) expect(confirmsEntry(watch, { ...next, minimum }, terms)).toBe(false);
});
it('compares the actual smaller order including both fixed fees', () => {
  expect(confirmsEntry(watch, { ...next, input: '880', minimum: '900' }, terms)).toBe(true);
  expect(confirmsEntry(watch, { ...next, input: '880', minimum: '880' }, terms)).toBe(false);
  expect(confirmsEntry(watch, { ...next, input: '1001', minimum: '1001' }, terms)).toBe(false);
});
it('expires a watch on any time gap or fee change', () => {
  for (const delta of [1, -1, hour, -hour])
    expect(confirmsEntry(watch, { ...next, at: next.at + delta }, terms)).toBe(false);
  expect(confirmsEntry({ ...watch, fee: '99' }, next, terms)).toBe(false);
  expect(() => confirmsEntry(watch, { ...next, fee: '200' }, terms)).toThrow();
});
it.each([
  ['1000', '1000', '1005', hour, 'quiet'],
  ['1000', '1000', '1005', hour / 2, 'shock'],
  ['1000', '1010', '1020', hour, 'continuation'],
  ['1000', '1010', '1010', hour, 'pause'],
  ['1000', '1010', '1000', hour, 'reversal'],
] as const)('classifies %s to %s to %s over a final %d ms as %s', (earlier, prior, minimum, elapsedMs, state) => {
  expect(entryState({ ...probe, earlier, prior, minimum, elapsedMs }, terms.costs.slip)).toBe(state);
});
it('uses exactly the existing five-minute fast boundary, excludes failures and ignores future observations', () => {
  expect(measured(hour / 12)).toMatchObject({ fast: true, action: 'now' });
  for (const timing of [measured(hour / 12 + 1), measured(0, true), measured(hour)])
    expect(timing).toMatchObject({ fast: false, action: 'watch' });
  expect(bidRisk(at, [{ headAt: at - 1, includedAt: at - 1, knownAt: at, failed: false }])).toEqual(risk);
});
it('offers the same new price to all three arms but charges no attempt for a watch', () => {
  const run = (mode: EntryMode) => recheckEntry(mode, undefined, probe, xs, ts, terms, risk);
  expect(run('now')).toMatchObject({
    watch: undefined,
    opening: { admitted: true, timing: { action: 'now', incumbent: false } },
  });
  for (const mode of ['hour', 'recheck'] as const) {
    const first = run(mode);
    expect(first.opening).toMatchObject({ admitted: false, timing: { action: 'watch', incumbent: false } });
    expect(first.watch).toEqual({ ...watch, minimum: probe.minimum });
    const fresh = { ...probe, at: next.at, minimum: '984' };
    const result = recheckEntry(mode, first.watch, fresh, xs, ts, terms, risk);
    expect(result.watch).toBeUndefined();
    expect(result.opening).toMatchObject({
      at: next.at,
      minimum: '984',
      admitted: true,
      timing: { action: 'confirmed', from: at },
    });
  }
});
it('requires a fresh signal, new sale support and unexpired approval even after a watch', () => {
  const fresh = { ...probe, at: next.at, minimum: watch.minimum };
  const oneDay = [...xs];
  oneDay[25] = terms.x;
  for (const market of [ts, oneDay]) {
    const check = recheckEntry('hour', watch, fresh, market, ts, terms, risk);
    expect(check.watch).toBeUndefined();
    expect(check.opening).toMatchObject({ admitted: false, timing: { action: 'pass' } });
  }
  for (const change of [{ remainingMs: 24 * hour }, { lotCap: 999n }, { ceiling: 999n }, { opening: false }])
    expect(() => recheckEntry('hour', watch, fresh, xs, ts, { ...terms, ...change }, risk)).toThrow();
  for (const change of [{ limit: '999' }, { floor: '1001' }, { fee: '200' }])
    expect(() => recheckEntry('hour', watch, { ...fresh, ...change }, xs, ts, terms, risk)).toThrow();
});
it('replaces an unconfirmed watch and never carries stale permission to a later hour', () => {
  const fresh = { ...probe, at: next.at };
  for (const [previous, current] of [
    [watch, fresh],
    [
      { ...watch, minimum: probe.minimum },
      { ...fresh, at: at + 2 * hour },
    ],
  ] as const) {
    const result = recheckEntry('hour', previous, current, xs, ts, terms, risk);
    expect(result.opening).toMatchObject({ admitted: false, timing: { action: 'watch' } });
    expect(result.watch).toEqual({ ...watch, at: current.at, minimum: current.minimum });
  }
});
it('acts on a quiet existing admission but waits through the first pause without fast evidence', () => {
  const evaluate = (earlier: string) =>
    recheckEntry('recheck', undefined, { ...incumbent, earlier }, xs, ts, terms, risk).opening.timing;
  expect(evaluate('985')).toMatchObject({ action: 'now', incumbent: true, state: 'quiet' });
  expect(evaluate('970')).toMatchObject({ action: 'watch', incumbent: true, state: 'pause' });
});
