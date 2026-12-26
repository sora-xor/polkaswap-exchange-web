import { describe, expect, it } from 'vitest';

import { createChartLink, linkedReading, metricGuide } from '@/components/shared/Chart/chartInspection';
import { summarizeSeries } from '@/components/shared/Chart/seriesStatistics';
import { FPNumber } from '@/lib/substrate/math';

/** Build a reading offset from its UTC boundary to exercise cross-series matching. */
function reading(timestamp: number, amount: string | null = '0') {
  return { timestamp, value: amount === null ? null : new FPNumber(amount) };
}

describe('linked statistics inspection', () => {
  const source = Symbol('source');
  const follower = Symbol('follower');
  const step = 3_600_000;

  it('matches true zeros within the same UTC bucket and skips the owner, other time scales and ambiguous buckets', () => {
    const link = createChartLink();
    const observations = [reading(4000), reading(step + 7), reading(2 * step), reading(4 * step + 1)];
    link.select(source, step, 2 * step - 1);
    const cursor = link.cursor.value;
    expect(linkedReading(observations, step, follower, cursor)).toBe(observations[1]);
    expect(linkedReading(observations, step, source, cursor)).toBeNull();
    expect(linkedReading(observations, step * 24, follower, cursor)).toBeNull();
    expect(linkedReading([reading(step + 1), reading(step + 2)], step, follower, cursor)).toBeNull();
    expect(linkedReading([reading(step + 1, null)], step, follower, cursor)).toBeNull();
    link.select(source, step, 3 * step);
    expect(linkedReading(observations, step, follower, link.cursor.value)).toBeNull();
    link.select(source, step, 4 * step);
    expect(linkedReading(observations, step, follower, link.cursor.value)).toBe(observations[3]);
  });

  it('deduplicates activity within one bucket and clears only the current publisher on blur or unmount', () => {
    const link = createChartLink();
    link.select(source, step, 10);
    const first = link.cursor.value;
    link.select(source, step, 15);
    expect(link.cursor.value).toBe(first);
    link.select(follower, step, 16);
    link.select(source, 0);
    expect(link.cursor.value?.owner).toBe(follower);
    link.select(follower, step);
    expect(link.cursor.value).toBeNull();
    link.select(source, step, step);
    link.toggle();
    expect(link.cursor.value).toBeNull();
    link.select(source, step, 17);
    link.toggle();
    expect(link.cursor.value).toBeNull();
    link.select(source, 0, 17);
    expect(link.cursor.value).toBeNull();
  });
});

describe('statistic guides', () => {
  it('selects strict crossings, including non-contiguous observations, with zero and missing readings kept distinct', () => {
    const points = ['8', '0', null, '3', '3', '16'].map((value, i) => reading(i, value));
    const stats = summarizeSeries(points)!;
    expect([...metricGuide('median', stats, points).matches]).toEqual([0, 5]);
    expect([...metricGuide('p90', stats, points).matches]).toEqual([5]);
    expect([...metricGuide('deviation', stats, points).matches]).toEqual([1, 5]);
  });

  it('excludes values on the one-sigma boundaries even below the token base unit', () => {
    const points = [reading(0, '999999999999.000000000000000001'), reading(1, '999999999999.000000000000000002')];
    const stats = summarizeSeries(points)!;
    const guide = metricGuide('deviation', stats, points);
    expect(guide.lower?.eq(points[0].value!)).toBe(true);
    expect(guide.upper.eq(points[1].value!)).toBe(true);
    expect(guide.matches.size).toBe(0);
    expect([...metricGuide('median', stats, points).matches]).toEqual([1]);
  });
});
