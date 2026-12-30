import { FPNumber } from '@/lib/substrate/sdk';
import { describe, expect, it } from 'vitest';

import {
  aggregateSnapshotsByInterval,
  dividePrices,
  formatAmount,
  signific,
  mergeSnapshots,
  getPrecision,
} from '@/components/shared/Widget/priceChart.utils';
import type { SnapshotItem } from '@/types/chart';

describe('priceChart.utils', () => {
  it('keeps the low and high in order on inverted markets and contains both observed endpoints', () => {
    expect(dividePrices([1, 1, 1, 1], [2, 4, 1, 8])).toEqual([0.5, 0.25, 0.125, 1]);
    expect(dividePrices([3, 6, 2, 8], [1, 2, 1, 4])).toEqual([3, 3, 2, 3]);
    expect(dividePrices([0.3, 0.3, 0.3, 0.3], [0.1, 0.1, 0.1, 0.1])).toEqual([3, 3, 3, 3]);
  });

  it('merges snapshot price arrays', () => {
    const base: SnapshotItem = {
      timestamp: 1000,
      price: [2, 4, 1, 5],
      volume: 3,
    };
    const quote: SnapshotItem = {
      timestamp: 1000,
      price: [1, 2, 1, 2],
      volume: 4,
    };

    const merged = mergeSnapshots(base, quote);

    expect(merged.price).toEqual(dividePrices(base.price, quote.price));
    expect(merged.volume).toBe(Math.min(base.volume ?? 0, quote.volume ?? 0));
  });

  it('turns zero quote divisors into finite zeroes instead of invalid prices', () => {
    const divided = dividePrices([10, 20, 30, 40], [2, 0, 5, 0]);

    expect(divided).toEqual([5, 0, 6, 0]);
    expect(divided.every(Number.isFinite)).toBe(true);
  });

  it('aggregates real snapshots into interval buckets without filling missing buckets', () => {
    const fiveMinutes = 5 * 60 * 1000;
    const thirtyMinutes = 6 * fiveMinutes;
    const baseTimestamp = Date.UTC(2026, 0, 1, 9, 0, 0);
    const snapshots: SnapshotItem[] = [
      {
        timestamp: baseTimestamp,
        price: [10, 12, 9, 13],
        volume: 4,
        baseVolume: 2n,
      },
      {
        timestamp: baseTimestamp + fiveMinutes,
        price: [12, 11, 8, 14],
        volume: 6,
        baseVolume: 3n,
      },
      {
        timestamp: baseTimestamp + 2 * thirtyMinutes,
        price: [20, 21, 19, 22],
        volume: 5,
        baseVolume: 7n,
      },
    ];

    const aggregated = aggregateSnapshotsByInterval(snapshots, thirtyMinutes);

    expect(aggregated).toHaveLength(2);
    expect(aggregated[0]).toMatchObject({
      timestamp: baseTimestamp,
      price: [10, 11, 8, 14],
      volume: 10,
      baseVolume: 5n,
    });
    expect(aggregated[1]).toMatchObject({
      timestamp: baseTimestamp + 2 * thirtyMinutes,
      price: [20, 21, 19, 22],
      volume: 5,
      baseVolume: 7n,
    });
  });

  it('does not mutate source snapshots while aggregating adversarial bucket data', () => {
    const interval = 30 * 60 * 1000;
    const baseTimestamp = Date.UTC(2026, 0, 1, 9, 0, 0);
    const firstPrice: [number, number, number, number] = [5, 7, 4, 8];
    const secondPrice: [number, number, number, number] = [7, 6, 3, 9];
    const snapshots: SnapshotItem[] = [
      // @ts-expect-error The upstream row can still omit its required volume at runtime.
      { timestamp: baseTimestamp, price: firstPrice, volume: undefined, targetVolume: 2n },
      { timestamp: baseTimestamp + 5 * 60 * 1000, price: secondPrice, volume: 4, targetVolume: 3n },
    ];

    const aggregated = aggregateSnapshotsByInterval(snapshots, interval);

    expect(aggregated).toHaveLength(1);
    expect(aggregated[0]).not.toBe(snapshots[0]);
    expect(aggregated[0].price).not.toBe(firstPrice);
    expect(aggregated[0]).toMatchObject({
      timestamp: baseTimestamp,
      price: [5, 6, 3, 9],
      volume: 4,
      targetVolume: 5n,
    });
    expect(snapshots[0].price).toEqual([5, 7, 4, 8]);
    expect(snapshots[0].volume).toBeUndefined();
    expect(snapshots[0].targetVolume).toBe(2n);
  });

  it('sorts adversarially ordered snapshots before deriving aggregate open and close prices', () => {
    const interval = 30 * 60 * 1000;
    const baseTimestamp = Date.UTC(2026, 0, 1, 9, 0, 0);
    const snapshots: SnapshotItem[] = [
      {
        timestamp: baseTimestamp + 10 * 60 * 1000,
        price: [20, 21, 19, 23],
        volume: 5,
      },
      {
        timestamp: baseTimestamp + 2 * interval,
        price: [40, 41, 39, 42],
        volume: 7,
      },
      {
        timestamp: baseTimestamp,
        price: [10, 12, 8, 13],
        volume: 3,
      },
    ];

    const aggregated = aggregateSnapshotsByInterval(snapshots, interval);

    expect(aggregated).toHaveLength(2);
    expect(aggregated[0]).toMatchObject({
      timestamp: baseTimestamp,
      price: [10, 21, 8, 23],
      volume: 8,
    });
    expect(aggregated[1]).toMatchObject({
      timestamp: baseTimestamp + 2 * interval,
      price: [40, 41, 39, 42],
      volume: 7,
    });
    expect(snapshots.map((item) => item.timestamp)).toEqual([
      baseTimestamp + 10 * 60 * 1000,
      baseTimestamp + 2 * interval,
      baseTimestamp,
    ]);
  });

  it('skips non-finite timestamps during aggregation', () => {
    const interval = 30 * 60 * 1000;
    const baseTimestamp = Date.UTC(2026, 0, 1, 9, 0, 0);
    const snapshots: SnapshotItem[] = [
      { timestamp: Number.NaN, price: [99, 100, 98, 101], volume: 100 },
      { timestamp: Number.POSITIVE_INFINITY, price: [88, 89, 87, 90], volume: 100 },
      { timestamp: baseTimestamp, price: [10, 12, 8, 13], volume: 3 },
      { timestamp: baseTimestamp + 5 * 60 * 1000, price: [12, 11, 7, 14], volume: 5 },
    ];

    const aggregated = aggregateSnapshotsByInterval(snapshots, interval);

    expect(aggregated).toEqual([
      {
        timestamp: baseTimestamp,
        price: [10, 11, 7, 14],
        volume: 8,
      },
    ]);
  });

  it('does not aggregate snapshots when the requested interval is invalid', () => {
    const snapshots: SnapshotItem[] = [
      { timestamp: 1_700_000_000_000, price: [1, 2, 1, 3], volume: 5 },
      { timestamp: 1_700_000_300_000, price: [2, 3, 2, 4], volume: 7 },
    ];

    const zeroInterval = aggregateSnapshotsByInterval(snapshots, 0);
    const nanInterval = aggregateSnapshotsByInterval(snapshots, Number.NaN);

    expect(zeroInterval).toEqual(snapshots);
    expect(nanInterval).toEqual(snapshots);
    expect(zeroInterval).not.toBe(snapshots);
    expect(nanInterval).not.toBe(snapshots);
  });

  it('does not add phantom bigint volume fields while aggregating price-only snapshots', () => {
    const snapshots: SnapshotItem[] = [
      { timestamp: 1_700_000_000_000, price: [1, 2, 1, 3], volume: 5 },
      { timestamp: 1_700_000_300_000, price: [2, 3, 2, 4], volume: 7 },
    ];

    const [aggregated] = aggregateSnapshotsByInterval(snapshots, 30 * 60 * 1000);

    expect(aggregated).toMatchObject({
      timestamp: 1_699_999_200_000,
      price: [1, 3, 1, 4],
      volume: 12,
    });
    expect(aggregated).not.toHaveProperty('baseVolume');
    expect(aggregated).not.toHaveProperty('targetVolume');
  });

  it('keeps small price precision and switches to compact labels at both extremes', () => {
    expect(getPrecision(0.00045)).toBeGreaterThan(4);
    expect(formatAmount(new FPNumber('0.0000000001'), 10)).toBe('0.0000000001');
    expect(formatAmount(new FPNumber('0.00000000001'), 10)).toBe('1.0000e-11');
    expect(formatAmount(new FPNumber('1000000000000'), 2)).toBe('1.0000e+12');
  });

  it.each([
    ['1', 'up'],
    ['-0.12', 'down'],
    ['0', 'flat'],
  ])('classifies price change %s', (value, label) => {
    expect(signific(new FPNumber(value))('up', 'down', 'flat')).toBe(label);
  });
});
