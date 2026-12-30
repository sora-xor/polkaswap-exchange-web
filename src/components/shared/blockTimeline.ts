import type { InjectionKey, Ref } from 'vue';

import { BLOCK_WINDOW_MS, type BlockArrival } from '@/composables/useBlockArrivals';

/** One shared scale and reading for the background, the form and the interval detail view. */
export const blockTimelineKey: InjectionKey<Readonly<Ref<ReturnType<typeof blockTimeline>>>> = Symbol('blockTimeline');

/** Height being inspected across the shared block trace and its detail view. */
export const blockInspectionKey: InjectionKey<Ref<number | null>> = Symbol('blockInspection');

/** Position dots backwards from the latest arrival. Each ribbon ends at the block that completed its interval. */
export function blockTimeline(arrivals: readonly BlockArrival[], language: string, label: string, description: string) {
  const latest = arrivals.at(-1);
  if (!latest) return null;

  const seconds = new Intl.NumberFormat(language, {
    style: 'unit',
    unit: 'second',
    unitDisplay: 'narrow',
    maximumFractionDigits: 2,
  });
  const milliseconds = new Intl.NumberFormat(language, {
    style: 'unit',
    unit: 'millisecond',
    unitDisplay: 'narrow',
    maximumFractionDigits: 2,
  });
  const clock = new Intl.DateTimeFormat(language, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const points = arrivals.map(({ height, at, receivedAt }, index) => {
    const elapsed = index ? at - arrivals[index - 1].at : 0;
    return {
      height,
      clock: receivedAt === undefined ? '' : clock.format(receivedAt),
      elapsedMs: elapsed,
      offset: ((at - latest.at) / BLOCK_WINDOW_MS) * 100,
      width: (elapsed / BLOCK_WINDOW_MS) * 100,
      time: elapsed >= 1000 ? seconds.format(elapsed / 1000) : elapsed ? milliseconds.format(elapsed) : '',
    };
  });

  return { label, description, points, latest: points.at(-1)! };
}
