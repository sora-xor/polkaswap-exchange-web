// @vitest-environment node
/** Independent next-hour signing and settlement labels. */
import { expect, it } from 'vitest';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import { retargetForecast } from '../../../../scripts/bots/smart-retarget-rule';
import { scoreTargets, targetLabel } from '../../../../scripts/bots/smart-retarget-forks';
import { at, branch, lot, q, left } from './fixtures/smart-retarget-book';

const current = { at, raw: 984n, hurdle: 984n, credit: 985n, blocked: false, partial: false };
const next = { ...current, at: at + HOUR };
const forecast = retargetForecast(q, lot, [{ index: 24, path: branch([985n, 985n, 985n]) }], at, left);
const hit = targetLabel(current, next, 985n, 985n, true, true);
const miss = targetLabel(current, next, 985n, 984n, true, false);

it('distinguishes the old floor from the new target, the full signature and the delayed credit', () => {
  const rise = { ...next, raw: 1000n, hurdle: 1000n };
  expect(targetLabel(current, rise, 985n, 1000n, false, false)).toMatchObject({
    clearedOld: true,
    up: true,
    sign: false,
    fill: false,
  });
  expect(targetLabel(current, { ...rise, hurdle: 984n }, 985n, 985n, true, true)).toMatchObject({
    rawUp: true,
    up: false,
    fill: true,
  });
  expect(miss).toMatchObject({ sign: true, fill: false });
  expect(() => targetLabel(current, next, 985n, 984n, true, true)).toThrow();
  expect(() => targetLabel(current, rise, 985n, 985n, true, true)).toThrow();
  expect(() => targetLabel(current, next, 986n, 985n, true, false)).toThrow();
  expect(() => targetLabel(current, { ...next, at }, 985n, 985n, true, true)).toThrow();
});
it('keeps partial and absent targets out of threshold errors while retaining whole-lot fill labels', () => {
  const partial = targetLabel(current, { ...next, partial: true }, 982n, 995n, false, false);
  const absent = targetLabel(current, undefined, 985n, 985n, false, false);
  const r = scoreTargets([partial, absent].map((obs) => ({ at, forecast, obs })));
  expect(r).toMatchObject({
    whole: 0,
    filled: 0,
    hours: 1,
    perHour: { maeXor: { raw: null, hurdle: null }, sign: { brier: 1 }, up: { observed: null } },
  });
  expect(r.byHour[0].without).toBeNull();
  expect(scoreTargets([{ at, forecast: { ...forecast, next: null }, obs: hit }])).toMatchObject({
    quotes: 1,
    supported: 0,
    perHour: null,
  });
});
it('averages squared errors within each hour before averaging across hours and preserves codec precision', () => {
  const r = scoreTargets([
    { at, forecast, obs: hit },
    { at, forecast, obs: hit },
    { at: at + HOUR, forecast, obs: { ...miss, receipt: '981' } },
  ]);
  expect(r.perOrder?.fill.brier).toBeCloseTo(1 / 3);
  expect(r.perHour?.fill.brier).toBe(0.5);
  expect(r.byHour.map((h) => h.without?.fill.brier)).toEqual([1, 0]);
  expect(r.perHour?.maeXor).toMatchObject({
    credit: '0',
    unchangedCredit: '0',
    delayedCredit: '0.000000000000000002',
    unchangedDelayedCredit: '0.000000000000000002',
    settlementMove: '0.000000000000000002',
    zeroSettlementMove: '0.000000000000000002',
  });
});
