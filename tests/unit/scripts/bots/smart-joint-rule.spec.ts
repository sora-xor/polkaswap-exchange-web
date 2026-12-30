// @vitest-environment node
/** Economic and time boundaries on artificial reserve paths. */
import { expect, it } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { recheckEntry } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { jointOpening, jointAction } from '../../../../scripts/bots/smart-joint-rule';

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
const strong = { strong: true, weak: false },
  weak = { strong: false, weak: true };
it('separates new admissions from vetoes and protects fast histories', () => {
  for (const mode of ['joint', 'jointCash', 'jointRisk'] as const) {
    expect(jointAction(mode, false, false, strong, strong)).toEqual({ add: mode !== 'jointRisk', veto: false });
    expect(jointAction(mode, true, false, weak, weak)).toEqual({ add: false, veto: mode !== 'jointCash' });
    expect(jointAction(mode, true, true, weak, weak).veto).toBe(false);
    expect(jointAction(mode, false, false, strong, weak).add).toBe(false);
    expect(jointAction(mode, true, false, strong, weak).veto).toBe(false);
  }
});
it('considers even the first hour and preserves the protected final day', () => {
  expect(jointOpening('joint', watch, flat, flat, terms, at)).toMatchObject({
    ...watch,
    admitted: false,
    joint: { mode: 'joint', add: false, veto: false },
  });
  expect(jointOpening('joint', signed, flat, flat, terms, at)).toMatchObject({
    ...signed,
    joint: { add: false, veto: false },
  });
  expect(jointOpening('joint', watch, flat, flat, { ...terms, remainingMs: 24 * HOUR }, at - HOUR)).toBe(watch);
  expect(() => jointOpening('joint', { ...watch, fee: '99' }, flat, flat, terms, at)).toThrow();
  expect(() => jointOpening('joint', { ...watch, limit: '999' }, flat, flat, terms, at)).toThrow();
  expect(() => jointOpening('joint', signed, flat, flat, terms, at + 1)).toThrow();
});
