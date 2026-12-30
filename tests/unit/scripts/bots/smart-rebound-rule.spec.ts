// @vitest-environment node
/** Economic and time boundaries on artificial reserve paths. */
import { expect, it } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { recheckEntry } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { reboundOpening, reboundRetry } from '../../../../scripts/bots/smart-rebound-rule';

const HOUR = 3_600_000;
const at = 1000 * HOUR;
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
  remainingMs: 336 * HOUR,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const flat = Array<bigint>(503).fill(terms.t);

const waves = flat.map((v, i) => (i % 48 < 24 ? v : v * 2n));
const clock = bidRisk(at);
const proposal = probeBid(
  {
    at,
    close: at,
    q: 1000n,
    held: 985n,
    cap: 1500n,
    target: 990n,
    floor: 980n,
    ordinary: true,
    costs: terms.costs,
    delayBps: 0n,
    limitBps: 500n,
  },
  flat,
  flat,
  clock
)!;
const watch = recheckEntry('recheck', undefined, proposal, waves, flat, terms, clock).opening;
const signed = { ...watch, admitted: true, timing: { ...watch.timing, action: 'confirmed' as const } };
it('preserves approvals and checks the price state, fee and remaining time', () => {
  expect(reboundOpening('rebound', signed, flat, flat, terms)).toBe(signed);
  expect(reboundOpening('reboundRetry', watch, flat, flat, terms)).toBe(watch);
  expect(reboundOpening('rebound', watch, flat, flat, { ...terms, remainingMs: 24 * HOUR })).toBe(watch);
  const shock = { ...watch, timing: { ...watch.timing, state: 'shock' as const } };
  expect(reboundOpening('rebound', shock, flat, flat, terms)).toBe(shock);
  expect(() => reboundOpening('rebound', { ...watch, fee: '99' }, flat, flat, terms)).toThrow();
  expect(reboundOpening('rebound', watch, flat, flat, terms)).toMatchObject({
    admitted: false,
    rebound: { add: false, full: { stressSold: 0 } },
  });
});
it('can add a supported quote without resizing or changing the minimum', () => {
  const history = flat.map((x, i) => (i < 498 ? x * 2n : x));
  for (const mode of ['reboundEntry', 'rebound'] as const) {
    expect(reboundOpening(mode, watch, history, flat, terms)).toMatchObject({
      admitted: true,
      input: watch.input,
      minimum: watch.minimum,
      rebound: { mode, add: true },
    });
  }
});
it('requires a paid failure and keeps the entry arm and previously deferred lots from waiting', () => {
  const q = {
    x: terms.x,
    t: terms.t,
    held: 985n,
    basis: 600n,
    fee: 100n,
    available: 500n,
    minimum: 970n,
    target: 850n,
    sellRate: 0n,
    lagMs: HOUR,
  };
  expect(() => reboundRetry('rebound', q, flat, flat, 25 * HOUR, 0, false)).toThrow();
  expect(reboundRetry('reboundEntry', q, flat, flat, 25 * HOUR, 1, false)).toMatchObject({
    wait: false,
    misses: 1,
    now: { soldBps: 10000 },
  });
  expect(reboundRetry('rebound', q, flat, flat, 25 * HOUR, 2, true)).toMatchObject({
    wait: false,
    waited: true,
    misses: 2,
  });
});
