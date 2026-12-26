import { ref, shallowRef, type InjectionKey } from 'vue';

import type { SeriesStatistics } from '@/components/shared/Chart/seriesStatistics';
import { FPNumber } from '@/lib/substrate/math';

export type Reading = { timestamp: number; value: FPNumber | null };
export type Metric = 'median' | 'p90' | 'deviation';
type Cursor = { owner: symbol; step: number; bucket: number };

/** Share only the inspected UTC interval within one mounted Statistics page. */
export function createChartLink() {
  const enabled = ref(true);
  const cursor = shallowRef<Cursor | null>(null);
  return {
    enabled,
    cursor,
    toggle() {
      cursor.value = null;
      enabled.value = !enabled.value;
    },
    select(owner: symbol, step: number, timestamp?: number) {
      if (!enabled.value) return;
      if (timestamp == null || !Number.isSafeInteger(step) || step <= 0 || !Number.isSafeInteger(timestamp)) {
        if (cursor.value?.owner === owner) cursor.value = null;
        return;
      }
      const bucket = Math.floor(timestamp / step);
      const last = cursor.value;
      if (last?.owner !== owner || last.step !== step || last.bucket !== bucket) cursor.value = { owner, step, bucket };
    },
  };
}

export const chartLinkKey: InjectionKey<ReturnType<typeof createChartLink>> = Symbol('statistics');

/** Match one unambiguous reading from the same UTC hour or day, never the nearest available reading. */
export function linkedReading(
  points: readonly Reading[],
  step: number,
  owner: symbol,
  cursor?: Cursor | null
): Reading | null {
  if (!cursor || cursor.owner === owner || cursor.step !== step) return null;
  const start = cursor.bucket * step;
  const end = start + step;
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].timestamp < start) lo = mid + 1;
    else hi = mid;
  }
  const point = points[lo];
  if (!point?.value || point.timestamp >= end || points[lo + 1]?.timestamp < end) return null;
  return point;
}

/** Classify real readings strictly above a quantile or outside the population mean ± one σ. */
export function metricGuide(metric: Metric, stats: SeriesStatistics, points: readonly Reading[]) {
  const spread = metric === 'deviation';
  const precision = Math.max(stats.mean.precision, stats.deviation.precision);
  const upper = spread ? new FPNumber(stats.mean.value.plus(stats.deviation.value), precision) : stats[metric];
  const lower = spread ? new FPNumber(stats.mean.value.minus(stats.deviation.value), precision) : null;
  const matches = new Set<number>();
  points.forEach(({ value }, i) => {
    if (value && (value.value.gt(upper.value) || (lower && value.value.lt(lower.value)))) matches.add(i);
  });
  return { metric, upper, lower, matches };
}

export type MetricGuide = ReturnType<typeof metricGuide> & { caption: string };
