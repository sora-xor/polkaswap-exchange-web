// @vitest-environment node
/** A crowded profitable hour can mask otherwise unfavorable confirmation results. */
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { quoteEffect, timingEffects } from '../../../../scripts/bots/smart-recheck-hours';
const hour = 3600000;
it('removes every overlapping exposure and distinguishes a gain from a smaller loss', () => {
  const same = { at: hour, now: '-1', hour: '1' };
  expect(
    quoteEffect([
      same,
      same,
      { at: hour, now: '2', hour: '1' },
      { at: hour * 2, now: '1', hour: '-1' },
      { at: hour * 3, now: '-1', hour: '-0.8' },
    ])
  ).toEqual({
    pairs: 5,
    hours: 3,
    nowBetterHours: 1,
    hourBetterHours: 2,
    bothPositive: 1,
    onlyNowPositive: 1,
    onlyHourPositive: 2,
    neitherPositive: 1,
    sumDeltaXor: '1.2',
    equalHourMeanDeltaXor: '-0.266666666666666666',
    omitOneHourRangeXor: ['-1.8', '3.2'],
  });
});
it('leaves unsupported removals unresolved and retains single base units', () => {
  expect(quoteEffect([])).toMatchObject({ equalHourMeanDeltaXor: null, omitOneHourRangeXor: null });
  const pair = { at: hour, now: '0.000000000000000001', hour: '0' };
  expect(quoteEffect([pair])).toMatchObject({
    equalHourMeanDeltaXor: '-0.000000000000000001',
    omitOneHourRangeXor: null,
  });
  expect(() => quoteEffect([{ ...pair, at: hour + 1 }])).toThrow();
});
it('reconciles outcomes for every approved first decision against the two matched branches', () => {
  const read = (name: string) => JSON.parse(readFileSync('docs/reports/smart-recheck/' + name + '.json', 'utf8'));
  const study = read('forks');
  const rows = timingEffects(study);
  expect(rows).toEqual(read('hours'));
  expect(rows).toHaveLength(6);
  for (const [i, row] of rows.entries()) {
    const { eligible } = study.summary[i];
    expect(row.confirmed.pairs).toBe(eligible.confirmedInOneHour);
    expect(row.later.pairs).toBe(eligible.submittedLater);
    expect(row.abandoned.pairs).toBe(eligible.hour.idle);
  }
  study.trials.push(...study.trials);
  expect(() => timingEffects(study)).toThrow();
});
