// @vitest-environment node
/** Economic and time boundaries on artificial reserve paths. */
import { expect, it } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { recheckEntry } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { deferOpening, deferAction } from '../../../../scripts/bots/smart-defer-rule';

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

const decline = { ...watch, admitted: false, estimateMs: HOUR };

const fast = { enter: true, wait: false },
  slow = { enter: false, wait: true };
it('requires both depths and separates increased activity from deferrals', () => {
  for (const mode of ['defer', 'deferEntry', 'deferRisk'] as const) {
    expect(deferAction(mode, false, true, true, fast, fast)).toEqual({ add: mode !== 'deferRisk', veto: false });
    expect(deferAction(mode, true, true, false, slow, slow)).toEqual({ add: false, veto: mode !== 'deferEntry' });
    for (const original of [true, false]) {
      expect(deferAction(mode, original, true, true, fast, slow)).toEqual({ add: false, veto: false });
      expect(deferAction(mode, original, false, true, slow, slow)).toEqual({ add: false, veto: false });
    }
    expect(deferAction(mode, false, true, false, fast, fast).add).toBe(false);
  }
});
it('keeps original signatures and guards on sparse, fast and final-day openings', () => {
  for (const bid of [decline, signed]) {
    const result = deferOpening('defer', bid, flat, flat, terms);
    expect(result).toMatchObject({
      ...bid,
      defer: { active: false, original: bid.admitted, days: 0, add: false, veto: false },
    });
    expect(deferOpening('defer', bid, flat, flat, { ...terms, remainingMs: 24 * HOUR })).toBe(bid);
    const alternating = flat.map((v, i) => (i % 2 ? 110000n : v));
    expect(
      deferOpening('defer', { ...bid, timing: { ...bid.timing, fast: true } }, alternating, flat, terms)
    ).toMatchObject({ admitted: bid.admitted, defer: { active: false, days: 20 } });
  }
  expect(() => deferOpening('defer', { ...signed, fee: '10' }, flat, flat, terms)).toThrow();
  expect(() => deferOpening('defer', { ...signed, limit: '999' }, flat, flat, terms)).toThrow();
  expect(() => deferOpening('defer', decline, flat, flat, { ...terms, opening: false })).toThrow();
});
