// @vitest-environment node
/** Economic and time boundaries on artificial reserve paths. */
import { expect, it } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { recheckEntry } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { windowOpening, windowAction } from '../../../../scripts/bots/smart-window-rule';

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
const access = { examples: 4, landed: 4, fill: 4n, missed: 1n, state: 'quiet' };
const good = { entry: true, exit: true, robust: true };
it('requires evidence and a majority of fills even for the basic entry comparison', () => {
  expect(windowAction('windowEntry', { ...access, examples: 0 }, good, good)).toBe(false);
  expect(windowAction('windowEntry', { ...access, missed: 4n }, good, good)).toBe(false);
  expect(windowAction('windowEntry', access, good, { ...good, entry: false })).toBe(false);
  expect(windowAction('windowEntry', access, good, { ...good, exit: false })).toBe(true);
});
it('tests early sale cost and best episode removal separately at each depth', () => {
  expect(windowAction('windowExit', access, { ...good, exit: false }, good)).toBe(false);
  expect(windowAction('windowExit', access, good, { ...good, robust: false })).toBe(true);
  expect(windowAction('window', access, good, { ...good, robust: false })).toBe(false);
  expect(windowAction('window', access, good, good)).toBe(true);
});
it('preserves all approved proposals and ignores early and late unsigned offers', () => {
  expect(windowOpening('window', signed, flat, flat, terms, at - 24 * HOUR)).toBe(signed);
  expect(windowOpening('window', watch, flat, flat, terms, at - 24 * HOUR + 1)).toBe(watch);
  expect(windowOpening('window', watch, flat, flat, { ...terms, remainingMs: 24 * HOUR }, at - 24 * HOUR)).toBe(watch);
});
it('attaches a reproducible forecast only to an unsigned quote without changing the terms', () => {
  const r = windowOpening('window', watch, flat, flat, { ...terms, remainingMs: 312 * HOUR }, at - 24 * HOUR);
  expect(r).toMatchObject({
    ...watch,
    admitted: false,
    window: { mode: 'window', add: false, full: { sold: 0 }, half: { sold: 0 } },
  });
  expect(() => windowOpening('window', { ...watch, minimum: '999' }, flat, flat, terms, at - 25 * HOUR)).toThrow();
});
