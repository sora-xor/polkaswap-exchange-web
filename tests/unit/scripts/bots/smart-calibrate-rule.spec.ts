// @vitest-environment node
/** First-proposal permissions, clock and training cutoff on synthetic books. */
import { afterEach, expect, it, vi } from 'vitest';
import { probeBid } from '../../../../scripts/bots/smart-bid-rule';
import * as calibration from '../../../../scripts/bots/smart-calibrate-model';
import { calibratedChoice, calibrateOpening } from '../../../../scripts/bots/smart-calibrate-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { recheckEntry } from '../../../../scripts/bots/smart-recheck-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const enter = { enter: true, wait: false };
const wait = { enter: false, wait: true };
const keep = { add: false, veto: false };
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
  remainingMs: 240 * HOUR,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
};
const flat = Array<bigint>(503).fill(terms.t);
const clock = bidRisk(at);
const bid = probeBid(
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
const offer = recheckEntry('recheck', undefined, bid, flat, flat, terms, clock).opening;

afterEach(() => {
  vi.restoreAllMocks();
});

it.each(['calibrateEntry', 'calibrateSale', 'calibrate'] as const)(
  'requires agreement at both depths and respects the %s permissions',
  (mode) => {
    const active = mode !== 'calibrateSale';
    expect(calibratedChoice(mode, false, true, true, enter, enter)).toEqual({ add: active, veto: false });
    expect(calibratedChoice(mode, true, true, false, wait, wait)).toEqual({ add: false, veto: active });
    expect(calibratedChoice(mode, false, true, false, enter, enter)).toEqual(keep);
    expect(calibratedChoice(mode, false, true, true, wait, wait)).toEqual(keep);
    expect(calibratedChoice(mode, true, true, true, enter, enter)).toEqual(keep);
    for (const admitted of [false, true]) {
      expect(calibratedChoice(mode, admitted, true, true, enter, wait)).toEqual(keep);
      expect(calibratedChoice(mode, admitted, true, true, wait, enter)).toEqual(keep);
      const preference = admitted ? wait : enter;
      expect(calibratedChoice(mode, admitted, false, true, preference, preference)).toEqual(keep);
    }
  }
);

it('cuts training off at approval, separates delayed depths and preserves the original proposal on sparse books', () => {
  vi.spyOn(calibration, 'screenExamples').mockReturnValue([]);
  const train = vi.spyOn(calibration, 'trainingBlocks');
  const start = at - 96 * HOUR;
  const cutoff = start - (502 + 24) * HOUR;
  for (const admitted of [false, true]) {
    train.mockClear();
    const proposed = { ...offer, admitted, estimateMs: HOUR };
    const result = calibrateOpening('calibrate', proposed, flat, flat, terms);
    if (!('calibrate' in result)) throw new Error('Missing first-proposal forecast');
    const { calibrate: marker, ...order } = result;
    expect(order).toEqual(proposed);
    expect(marker).toMatchObject({ ...keep, original: admitted, active: false });
    const likely = marker.raw.laterFill >= 5000;
    expect(train.mock.calls).toEqual([
      [[], start, admitted, likely, 'delay'],
      [[], start, admitted, likely, 'delayHalf'],
    ]);
    for (const depth of [marker.full, marker.half]) {
      expect(depth).toMatchObject({
        cutoff,
        through: null,
        blocks: 0,
        hours: 0,
        nowFill: marker.raw.nowFill,
        laterFill: marker.raw.laterFill,
        sign: marker.raw.sign,
      });
    }
  }
});

it('does not access training history in the last day or on a malformed proposal', () => {
  const examples = vi.spyOn(calibration, 'screenExamples').mockReturnValue([]);
  expect(calibrateOpening('calibrate', offer, flat, flat, { ...terms, remainingMs: 24 * HOUR })).toBe(offer);
  expect(() => calibrateOpening('calibrate', { ...offer, fee: '99' }, flat, flat, terms)).toThrow();
  expect(() => calibrateOpening('calibrate', { ...offer, limit: '999' }, flat, flat, terms)).toThrow();
  expect(() => calibrateOpening('calibrate', offer, flat, flat, { ...terms, opening: false })).toThrow();
  expect(examples).not.toHaveBeenCalled();
});
