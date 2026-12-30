// @vitest-environment node
/** Economic and time boundaries on artificial reserve paths. */
import { expect, it } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { recheckEntry } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { horizonOpening, horizonSale } from '../../../../scripts/bots/smart-horizon-rule';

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

const waves = flat.map((v, i) => (i >= 496 ? v : v * 2n));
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
it('uses the same quotes for modeled additions and vetoes at both depths while preserving a fast clock', () => {
  const poor = flat.map((x, i) => (i === 502 ? x : x / 2n));
  for (const mode of ['horizon', 'horizonEntry', 'horizonExit'] as const) {
    const open = horizonOpening(mode, { ...watch, admitted: false }, waves, flat, terms);
    expect(open).toMatchObject({
      admitted: mode !== 'horizonExit',
      horizon: { add: mode !== 'horizonExit', veto: false, full: { strong: true }, half: { strong: true } },
    });
    expect(horizonOpening(mode, signed, poor, flat, terms)).toMatchObject({
      admitted: mode === 'horizonExit',
      horizon: { add: false, veto: mode !== 'horizonExit' },
    });
    expect(
      horizonOpening(mode, { ...signed, timing: { ...signed.timing, fast: true } }, poor, flat, terms).admitted
    ).toBe(true);
  }
});
it('keeps the final day, budget and signed size checks intact', () => {
  expect(horizonOpening('horizon', watch, flat, flat, { ...terms, remainingMs: 24 * HOUR })).toBe(watch);
  expect(() => horizonOpening('horizon', { ...watch, limit: '999' }, flat, flat, terms)).toThrow();
  expect(() => horizonOpening('horizon', { ...watch, fee: '50' }, flat, flat, terms)).toThrow();
  expect(() => horizonOpening('horizon', watch, flat, flat, { ...terms, available: 199n })).toThrow();
});
it('retains a discretionary sale target when waiting cannot strand the lot', () => {
  const q = {
    x: 100000n,
    t: 100000n,
    held: 1000n,
    basis: 850n,
    minimum: 985n,
    target: 1000n,
    sellRate: 0n,
    fee: 100n,
    available: 500n,
    lagMs: HOUR,
  };
  const result = horizonSale('horizon', q, flat, flat, 750n, HOUR, 48 * HOUR);
  expect(result).toMatchObject({ advance: false, now: { openBps: 0 }, later: { openBps: 0 } });
  expect(() => horizonSale('horizon', q, flat, flat, 750n, HOUR, 6 * HOUR)).toThrow();
  expect(() => horizonSale('horizon', q, flat, flat, 750n, 0, 48 * HOUR)).toThrow();
});
