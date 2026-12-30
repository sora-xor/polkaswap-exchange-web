import { inject, shallowReactive, watchEffect, type InjectionKey, type Ref } from 'vue';

import type { Reading } from '@/components/shared/Chart/chartInspection';
import type { ChartUnit } from '@/components/shared/Chart/statisticFormat';
import type { FPNumber } from '@/lib/substrate/math';
import type { SnapshotFilter } from '@/types/filters';

export type SeriesKey = 'volume' | 'fees' | 'tvl' | 'supply';
export type Source = {
  points: readonly Reading[];
  unit: ChartUnit;
  step: number;
  requestedAt: number;
  loading: boolean;
  filter: Ref<SnapshotFilter>;
};
export type Pair = { timestamp: number; x: FPNumber; y: FPNumber };
type Sources = Partial<Record<SeriesKey, Source>>;
export type ClosedSeries = {
  first: number;
  step: number;
  slots: number;
  samples: { timestamp: number; value: FPNumber }[];
  unit: ChartUnit;
};
export const relationshipKey: InjectionKey<Sources> = Symbol('relationship');

/** One registry per page. Only the four source references need to be reactive. */
export function createRelationshipSources(): Sources {
  return shallowReactive<Sources>({});
}

/** Publish the exact series even while its canvas is off screen. Clear it when the chart leaves the page. */
export function useRelationshipSource(key: () => SeriesKey, read: () => Source) {
  const sources = inject(relationshipKey, null);
  if (!sources) return;
  watchEffect((cleanup) => {
    const name = key();
    const source = read();
    sources[name] = source;
    cleanup(() => {
      if (sources[name] === source) delete sources[name];
    });
  });
}

/** Restrict both axes to the intersection of complete UTC buckets in their original query windows. */
function bounds(source: Source) {
  const { step, requestedAt, filter, unit } = source;
  const count = filter.value.count;
  if (
    source.loading ||
    ![3_600_000, 86_400_000].includes(step) ||
    !Number.isSafeInteger(requestedAt) ||
    requestedAt < 0 ||
    requestedAt > 8_640_000_000_000_000 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 366 ||
    ('rate' in unit && (!Number.isFinite(unit.rate) || unit.rate <= 0))
  )
    return null;
  // The lower bound is exclusive, the upper bound can be a still-open indexer bucket.
  const end = Math.floor(requestedAt / step) * step;
  const first = end - (count - 1) * step;
  return { first: Math.max(0, first), end };
}

/** A duplicate, missing or clipped observation cannot stand in for a complete interval. */
function readings(source: Source, key: SeriesKey, first: number, end: number) {
  const { points, step } = source;
  const values = new Map<number, FPNumber | null>();
  const flow = key === 'volume' || key === 'fees';
  for (const { timestamp, value } of points) {
    if (!Number.isSafeInteger(timestamp) || timestamp < first || timestamp >= end) continue;
    const bucket = Math.floor(timestamp / step) * step;
    const valid = (!flow || timestamp === bucket) && !values.has(bucket) && value?.isFinity() && !value.isLtZero();
    values.set(bucket, valid ? value : null);
  }
  return values;
}

/** Retain the selected metric's full UTC coverage, independent of the other charts. */
export function closedSeries(sources: Sources, key: SeriesKey): ClosedSeries | null {
  const source = sources[key];
  if (!source) return null;
  const range = bounds(source);
  if (!range || range.first >= range.end) return null;
  const { first, end } = range;
  const { step, unit } = source;
  const byTime = readings(source, key, first, end);
  const samples: ClosedSeries['samples'] = [];
  for (let timestamp = first; timestamp < end; timestamp += step) {
    const value = byTime.get(timestamp);
    if (value) samples.push({ timestamp, value });
  }
  return { first, step, slots: (end - first) / step, samples, unit };
}

/** Join by bucket, never by row number. TVL and supply use the actual block time within each bucket. */
export function matchIntervals(sources: Sources, horizontal: SeriesKey, vertical: SeriesKey) {
  const a = sources[horizontal];
  const b = sources[vertical];
  if (!a || !b || horizontal === vertical || a.step !== b.step) return null;
  const left = bounds(a);
  const right = bounds(b);
  if (!left || !right) return null;
  const first = Math.max(left.first, right.first);
  const end = Math.min(left.end, right.end);
  if (first >= end) return null;
  const xs = readings(a, horizontal, first, end);
  const ys = readings(b, vertical, first, end);
  const pairs: Pair[] = [];
  for (let timestamp = first; timestamp < end; timestamp += a.step) {
    const x = xs.get(timestamp);
    const y = ys.get(timestamp);
    if (x && y) pairs.push({ timestamp, x, y });
  }
  return { pairs, first, step: a.step, slots: (end - first) / a.step, xUnit: a.unit, yUnit: b.unit };
}

export type MatchedSeries = NonNullable<ReturnType<typeof matchIntervals>>;
