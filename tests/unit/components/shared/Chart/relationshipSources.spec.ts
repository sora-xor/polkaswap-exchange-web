import { mount } from '@vue/test-utils';
import { computed, nextTick, ref, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import {
  closedSeries,
  createRelationshipSources,
  matchIntervals,
  relationshipKey,
  useRelationshipSource,
  type SeriesKey,
  type Source,
} from '@/components/shared/Chart/relationshipSources';
import { NETWORK_STATS_FILTERS } from '@/consts/snapshots';
import { FPNumber } from '@/lib/substrate/math';

const hour = 3_600_000;
const day = 24 * hour;
const end = Date.UTC(2026, 11, 16);

/** Keep source amounts exact, including true zeroes and explicit gaps. */
function reading(timestamp: number, amount: string | null = '1') {
  return { timestamp, value: amount === null ? null : FPNumber.fromNatural(amount) };
}

/** Default to a 1D hourly chart requested partway through the current UTC hour. */
function source(points: Source['points'] = [], overrides: Partial<Source> = {}): Source {
  return {
    points,
    unit: { currency: '$', rate: 1 },
    filter: ref({ ...NETWORK_STATS_FILTERS[0] }),
    step: hour,
    requestedAt: end + 12_345,
    loading: false,
    ...overrides,
  };
}

describe('closedSeries', () => {
  it('keeps all unambiguous closed slots in one chart even with no second chart', () => {
    const first = end - 23 * hour;
    const volume = source([
      reading(end),
      reading(end - hour, '0'),
      reading(end - 2 * hour),
      reading(end - 2 * hour),
      reading(end - 3 * hour + 1000),
      reading(end - 4 * hour, null),
      reading(first, '0.000000000000000001'),
      reading(first - hour),
    ]);
    const series = closedSeries({ volume }, 'volume')!;
    expect(series).toMatchObject({ first, slots: 23, step: hour, unit: volume.unit });
    expect(series.samples.map((r) => r.timestamp)).toEqual([first, end - hour]);
    expect(series.samples[0].value).toBe(volume.points[6].value);
    expect(series.samples[1].value.isZero()).toBe(true);
    expect(closedSeries({ tvl: volume }, 'tvl')!.samples[1].timestamp).toBe(end - 3 * hour);
    expect(closedSeries({ volume }, 'fees')).toBeNull();
    expect(closedSeries({ volume: { ...volume, loading: true } }, 'volume')).toBeNull();
    expect(closedSeries({ volume: { ...volume, step: 1000 } }, 'volume')).toBeNull();
  });
});

describe('matchIntervals', () => {
  it('intersects the two request clocks across an hour boundary and preserves raw readings in UTC order', () => {
    const first = end - 23 * hour;
    const last = end - 2 * hour;
    const volume = source(
      [
        reading(end, '33'),
        reading(end - hour, '7'),
        reading(last, '0'),
        reading(first, '0.000000000000000001'),
        reading(end - day, '22'),
      ],
      { requestedAt: end, unit: { currency: '€', rate: 2 } }
    );
    const fees = source(
      [reading(end - day), reading(first, '0'), reading(last, '6'), reading(end - hour), reading(end)],
      { requestedAt: end - 1, unit: { token: 'XOR' } }
    );
    const matched = matchIntervals({ volume, fees }, 'volume', 'fees')!;
    expect(matched.first).toBe(first);
    expect(matched.slots).toBe(22);
    expect(matched.step).toBe(hour);
    expect(matched.xUnit).toBe(volume.unit);
    expect(matched.yUnit).toBe(fees.unit);
    expect(matched.pairs.map(({ timestamp }) => timestamp)).toEqual([first, last]);
    expect(matched.pairs[0].x).toBe(volume.points[3].value);
    expect(matched.pairs[0].y.isZero()).toBe(true);
    expect(matched.pairs[1].x.isZero()).toBe(true);
    expect(matched.pairs[1].y).toBe(fees.points[2].value);
    expect(matchIntervals({ volume, fees }, 'fees', 'volume')?.pairs).toEqual(
      matched.pairs.map(({ timestamp, x, y }) => ({ timestamp, x: y, y: x }))
    );
  });

  it('joins point-in-time levels by UTC day, excluding both partial days and never filling an absent day', () => {
    const daily = { requestedAt: end + 7 * hour, step: day, filter: ref({ ...NETWORK_STATS_FILTERS[5] }) };
    const first = end - 364 * day;
    const tvl = source(
      [reading(end + 1), reading(end - 1), reading(end - 3 * day), reading(first + 12), reading(first - 1)],
      daily
    );
    const supply = source(
      [reading(first - 1), reading(first + day - 1), reading(end - 2 * day), reading(end - day + 6), reading(end)],
      daily
    );
    const matched = matchIntervals({ tvl, supply }, 'tvl', 'supply')!;
    expect(matched.first).toBe(first);
    expect(matched.slots).toBe(364);
    expect(matched.pairs.map(({ timestamp }) => timestamp)).toEqual([first, end - day]);
  });

  it('drops clipped flow starts, duplicates on either axis and missing observations without shifting later pairs', () => {
    const start = end - 8 * hour;
    const t = (i: number) => start + i * hour;
    const fees = source([
      reading(t(0) + 1000),
      reading(t(1)),
      reading(t(1)),
      reading(t(1)),
      reading(t(2)),
      reading(t(3), null),
      reading(t(4)),
      reading(t(5)),
      reading(t(7), '0'),
    ]);
    const tvl = source([
      reading(t(0) + 2000),
      reading(t(1)),
      reading(t(2) + 1),
      reading(t(2) + 2),
      reading(t(3)),
      reading(t(4), null),
      reading(t(6)),
      reading(t(7) + 5, '0'),
    ]);
    const matched = matchIntervals({ fees, tvl }, 'fees', 'tvl')!;
    expect(matched.slots).toBe(23);
    expect(matched.pairs).toEqual([{ timestamp: t(7), x: FPNumber.ZERO, y: FPNumber.ZERO }]);
  });

  it('omits negative, nonfinite and mistimed readings without confusing an empty overlap with a zero', () => {
    const points = [
      reading(end - hour, '-1'),
      reading(end - 2 * hour, 'Infinity'),
      reading(end - 3 * hour, 'NaN'),
      reading(end - 4 * hour + 0.5),
      reading(NaN),
      reading(Infinity),
    ];
    const tvl = source(points);
    const supply = source([1, 2, 3, 4].map((n) => reading(end - n * hour)));
    expect(matchIntervals({ tvl, supply }, 'tvl', 'supply')?.pairs).toEqual([]);
  });

  it('requires two distinct ready sources with supported matching steps and overlapping windows', () => {
    const fees = source();
    expect(matchIntervals({ fees }, 'volume', 'fees')).toBeNull();
    expect(matchIntervals({ fees }, 'fees', 'fees')).toBeNull();
    for (const overrides of [{ loading: true }, { step: day }, { requestedAt: end - day }]) {
      expect(matchIntervals({ fees, volume: source([], overrides) }, 'volume', 'fees')).toBeNull();
    }
    for (const step of [0, 60_000, 7 * day, Infinity]) {
      const value = source([], { step });
      expect(matchIntervals({ volume: value, fees: value }, 'volume', 'fees')).toBeNull();
    }
  });

  it('ignores uninitialized clocks and clamps the first eligible UTC bucket to the Unix epoch', () => {
    const rows = [reading(-hour), reading(0), reading(hour), reading(2 * hour)];
    const pending = source(rows, { requestedAt: 0 });
    expect(matchIntervals({ volume: pending, fees: pending }, 'volume', 'fees')).toBeNull();
    const ready = source(rows, { requestedAt: 2 * hour });
    const matched = matchIntervals({ volume: ready, fees: ready }, 'volume', 'fees')!;
    expect(matched.first).toBe(0);
    expect(matched.slots).toBe(2);
    expect(matched.pairs.map(({ timestamp }) => timestamp)).toEqual([0, hour]);
  });

  it('rejects invalid clocks, unsafe interval counts and missing exchange rates on either axis', () => {
    const valid = source();
    const invalid = [
      ...[-1, end + 0.5, Infinity, NaN, 8_640_000_000_000_001].map((requestedAt) => source([], { requestedAt })),
      ...[0, -1, 2.5, 367, Infinity, NaN].map((count) =>
        source([], { filter: ref({ ...NETWORK_STATS_FILTERS[0], count }) })
      ),
      ...[0, -1, Infinity, NaN].map((rate) => source([], { unit: { currency: '€', rate } })),
    ];
    for (const value of invalid) {
      expect(matchIntervals({ volume: value, fees: valid }, 'volume', 'fees')).toBeNull();
      expect(matchIntervals({ volume: valid, fees: value }, 'volume', 'fees')).toBeNull();
      expect(matchIntervals({ volume: value, fees: value }, 'volume', 'fees')).toBeNull();
    }
  });
});

/** Mount the publisher in its own Vue scope to exercise real injection and unmount cleanup. */
function publisher(
  registry: ReturnType<typeof createRelationshipSources> | null,
  key: () => SeriesKey,
  read: () => Source
) {
  return mount(
    {
      setup() {
        useRelationshipSource(key, read);
        return () => null;
      },
    },
    { global: { provide: registry ? { [relationshipKey]: registry } : {} } }
  );
}

describe('useRelationshipSource', () => {
  it('keeps two mounted pages independent and reacts to replacement data, filters, keys and unmounts', async () => {
    const first = createRelationshipSources();
    const second = createRelationshipSources();
    const name = ref<SeriesKey>('volume');
    const current = shallowRef(source([], { loading: true }));
    const other = source([reading(end - hour, '7')]);
    const match = computed(() => matchIntervals(first, 'volume', 'fees'));
    const a = publisher(
      first,
      () => name.value,
      () => current.value
    );
    const b = publisher(
      second,
      () => 'volume',
      () => other
    );
    const c = publisher(
      first,
      () => 'fees',
      () => source([reading(end - hour, '3')])
    );
    expect(match.value).toBeNull();
    current.value = source([reading(end - hour, '2')]);
    await nextTick();
    expect(first.volume).toBe(current.value);
    expect(second.volume).toBe(other);
    expect(match.value?.pairs[0].x).toBe(current.value.points[0].value);
    first.volume!.filter.value = { ...NETWORK_STATS_FILTERS[0], count: 4 };
    expect(match.value?.slots).toBe(3);
    expect(second.volume?.filter.value.count).toBe(24);
    name.value = 'tvl';
    await nextTick();
    expect(first.volume).toBeUndefined();
    expect(first.tvl).toBe(current.value);
    expect(match.value).toBeNull();
    a.unmount();
    c.unmount();
    expect(Object.keys(first)).toEqual([]);
    expect(second.volume).toBe(other);
    b.unmount();
    expect(Object.keys(second)).toEqual([]);
  });

  it('leaves a replacement publisher intact when the former chart unmounts', () => {
    const registry = createRelationshipSources();
    const older = publisher(
      registry,
      () => 'supply',
      () => source()
    );
    const latest = source();
    const newer = publisher(
      registry,
      () => 'supply',
      () => latest
    );
    older.unmount();
    expect(registry.supply).toBe(latest);
    newer.unmount();
    expect(registry.supply).toBeUndefined();
  });

  it('leaves a standalone chart without a page registry unsubscribed', () => {
    const read = vi.fn(() => source());
    const chart = publisher(null, () => 'tvl', read);
    expect(read).not.toHaveBeenCalled();
    chart.unmount();
  });
});
